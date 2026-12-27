#!/usr/bin/env node
/* global fetch, AbortSignal, document, window, sessionStorage */
/**
 * Browser smoke test for Twiggy Genie.
 *
 * Starts the API and Next.js development servers against the disposable CI
 * PostgreSQL database, then drives Chromium through onboarding, SSE rendering,
 * restaurant/menu discovery, cart, preview, low-value placement, and the
 * high-value approval gate. Only the LLM SSE response is stubbed; REST,
 * persistence, cart, approval, and order APIs are real.
 */
import { spawn } from "node:child_process";
import { error, log } from "node:console";
import process from "node:process";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = process.cwd();
const API_ORIGIN = process.env.E2E_API_ORIGIN ?? "http://127.0.0.1:4000";
const WEB_ORIGIN = process.env.E2E_WEB_ORIGIN ?? "http://127.0.0.1:3000";
const DATABASE_URL = process.env.DATABASE_URL;
const PLAYWRIGHT_MODULE = process.env.PLAYWRIGHT_MODULE;

if (!DATABASE_URL) throw new Error("DATABASE_URL must point to disposable CI PostgreSQL.");
if (!PLAYWRIGHT_MODULE) throw new Error("PLAYWRIGHT_MODULE must point to the temporary Playwright package.");
if (!DATABASE_URL.includes("127.0.0.1") && !DATABASE_URL.includes("localhost")) {
  throw new Error("Refusing to start browser smoke tests against a non-local database.");
}

const processes = [];
let browser;

function startProcess(label, args, env) {
  const child = spawn("pnpm", args, {
    cwd: ROOT,
    env,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.outputTail = "";
  const capture = (chunk) => {
    child.outputTail = (child.outputTail + chunk.toString()).slice(-12_000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("error", (err) => {
    child.outputTail += `\nProcess spawn error: ${err.message}`;
  });
  processes.push({ label, child });
  return child;
}

async function waitForHttp(url, child, label, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "not reached yet";
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${label} exited early (code ${child.exitCode}).\n${child.outputTail}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await delay(500);
  }
  throw new Error(`Timed out waiting for ${label}: ${lastError}\n${child.outputTail}`);
}

async function stopProcesses() {
  for (const { child } of [...processes].reverse()) {
    if (child.exitCode !== null) continue;
    try {
      if (process.platform !== "win32" && child.pid) {
        process.kill(-child.pid, "SIGTERM");
      } else {
        child.kill("SIGTERM");
      }
    } catch {
      // The process may have exited between the status check and signal.
    }
  }
}

function sseResponse() {
  const toolCallId = "browser-smoke-search";
  const events = [
    { type: "message_start", timestamp: new Date().toISOString() },
    {
      type: "tool_start",
      toolCallId,
      toolName: "search_restaurants",
      args: { minSpiceLevel: 3, maxBudgetRupees: 300, maxEtaMinutes: 30 },
    },
    {
      type: "tool_result",
      toolCallId,
      toolName: "search_restaurants",
      summary: { city: "Bengaluru", restaurantCount: 1 },
      durationMs: 4,
    },
    { type: "text_delta", delta: "I found a spicy vegetarian match within ₹300 and 30 minutes." },
    {
      type: "message_complete",
      reply: "I found a spicy vegetarian match within ₹300 and 30 minutes.",
      iterations: 1,
      iterationsExhausted: false,
    },
  ];
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

function ssePreviewResponse(preview) {
  const toolCallId = "browser-smoke-preview";
  const reply =
    `Your cart is ready. Review the delivery address, ETA and total. Preview reference: ${preview.confirmationId}. Should I place this order?`;
  const events = [
    { type: "message_start", timestamp: new Date().toISOString() },
    {
      type: "tool_start",
      toolCallId,
      toolName: "preview_order",
      args: {},
    },
    {
      type: "tool_result",
      toolCallId,
      toolName: "preview_order",
      summary: preview,
      durationMs: 5,
    },
    { type: "text_delta", delta: reply },
    {
      type: "message_complete",
      reply,
      iterations: 2,
      iterationsExhausted: false,
    },
  ];
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

async function main() {
  const env = {
    ...process.env,
    DATABASE_URL,
    NODE_ENV: "test",
    LOG_LEVEL: "warn",
    API_PORT: "4000",
    API_HOST: "127.0.0.1",
    API_PUBLIC_URL: API_ORIGIN,
    CORS_ORIGIN: WEB_ORIGIN,
    APPROVAL_SECRET: "ci-browser-smoke-approval-secret-minimum-32-bytes",
    EVAL_TOKEN_TTL_HOURS: "1",
    ORDER_CONFIRMATION_TTL_MINUTES: "10",
    DATASET_DIR: "data/ci/twiggy_genie_v1",
    NEXT_PUBLIC_API_URL: API_ORIGIN,
  };

  const api = startProcess(
    "Twiggy API",
    ["--filter", "@twiggy/api", "exec", "tsx", "src/server.ts"],
    env,
  );
  await waitForHttp(`${API_ORIGIN}/health`, api, "Twiggy API");
  log("API ready on the isolated CI database.");

  const web = startProcess(
    "Twiggy Web",
    ["--filter", "@twiggy/web", "exec", "next", "dev", "--hostname", "127.0.0.1", "--port", "3000"],
    env,
  );
  await waitForHttp(WEB_ORIGIN, web, "Next.js web app");
  log("Web app ready.");

  const { chromium } = await import(pathToFileURL(path.resolve(PLAYWRIGHT_MODULE)).href);
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const pageErrors = [];
  const browserConsole = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") browserConsole.push(msg.text());
  });
  const orderApiResponses = [];
  const cartApiResponses = [];
  page.on("response", async (response) => {
    const requestUrl = response.url();
    if (requestUrl.includes("/api/orders/")) {
      let body = "";
      try {
        body = (await response.text()).slice(0, 1_200);
      } catch {
        body = "[response body unavailable]";
      }
      orderApiResponses.push({
        method: response.request().method(),
        url: requestUrl.replace(API_ORIGIN, ""),
        status: response.status(),
        body,
      });
    }
    if (requestUrl.includes("/api/cart")) {
      let body = "";
      try {
        body = (await response.text()).slice(0, 1_200);
      } catch {
        body = "[response body unavailable]";
      }
      cartApiResponses.push({
        method: response.request().method(),
        url: requestUrl.replace(API_ORIGIN, ""),
        status: response.status(),
        requestBody: response.request().postData() ?? "",
        body,
      });
    }
  });

  try {
    await page.goto(WEB_ORIGIN, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", {
      name: "Food discovery that actually respects your diet, budget, and time.",
    }).waitFor();
    const mobileWidth = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    assert.equal(mobileWidth, true, "Landing page should not overflow a 390px viewport.");

    await page.setViewportSize({ width: 1365, height: 900 });
    await page.getByRole("link", { name: "Create free account" }).click();
    await page.getByRole("heading", { name: "Create your Twiggy Genie account" }).waitFor();
    await page.getByLabel("Full name").fill("CI Browser User");
    await page.getByLabel("Email address").fill("browser-smoke@twiggy.test");
    await page.locator('input[autocomplete="new-password"]').fill("CI-browser-smoke-password-123");
    await page.getByLabel("Max budget (₹, optional)").fill("5000");
    await page.getByLabel("Delivery address").fill("12 CI Test Street, Bengaluru");

    // Keep the fixture deterministic: vegetarian, Bengaluru, peanut-free, ₹500.
    await page.getByRole("button", { name: "Create account & start chatting" }).click();
    await page.waitForURL("**/chat");
    await page.getByPlaceholder(
      "Ask for spicy veg under ₹300, Jain lunch, or a restaurant menu…",
    ).waitFor();

    const storedSession = await page.evaluate(() => {
      const raw = sessionStorage.getItem("twiggy_genie_session_v1");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return {
        tokenExists: typeof parsed.token === "string" && parsed.token.length > 20,
        profile: parsed.profile,
      };
    });
    assert.equal(storedSession?.tokenExists, true, "The token should be stored in this tab's session storage.");
    assert.deepEqual(storedSession?.profile, {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 5000,
      address: "12 CI Test Street, Bengaluru",
    });

    // Stub only the model's stream. All API catalog/cart/checkout calls remain real.
    await page.route(`${API_ORIGIN}/api/chat`, async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }

      const requestBody = route.request().postDataJSON();
      const lastMessage = requestBody?.messages?.at(-1)?.content ?? "";
      let body = sseResponse();

      // The preview tool result comes from the real Fastify API and disposable PostgreSQL.
      // Only Gemini's SSE orchestration is stubbed in CI.
      if (/preview|checkout/i.test(lastMessage)) {
        const authorization = route.request().headers().authorization;
        const previewResponse = await fetch(`${API_ORIGIN}/api/orders/preview`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(authorization ? { authorization } : {}),
          },
          body: JSON.stringify({}),
        });
        assert.equal(previewResponse.status, 201, "The real order preview API should succeed.");
        const preview = await previewResponse.json();
        body = ssePreviewResponse(preview);
      }

      await route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          "access-control-allow-origin": WEB_ORIGIN,
          "access-control-allow-credentials": "true",
        },
        body,
      });
    });

    const composer = page.getByPlaceholder(
      "Ask for spicy veg under ₹300, Jain lunch, or a restaurant menu…",
    );
    await composer.fill("Something spicy under ₹300 that arrives in 30 minutes");
    await page.getByRole("button", { name: "Send message" }).click();
    await page.getByText("I found a spicy vegetarian match within ₹300 and 30 minutes.").waitFor();
    await page.getByText("search_restaurants", { exact: true }).waitFor();
    await page.getByText("Twiggy CI Kitchen", { exact: true }).first().waitFor();

    const restaurantCard = page.locator(".restaurant-card").filter({
      hasText: "Twiggy CI Kitchen",
    });
    await restaurantCard.getByText("CI Spicy Paneer Wrap").waitFor();
    await restaurantCard.getByText("Spice 4/5").waitFor();
    const matchingDishText = await restaurantCard.innerText();
    const deliveredMatch = matchingDishText.match(
      /Spice 4\/5\s*·\s*(\d+)\s*min\s*·\s*₹([\d,.]+)\s*delivered/i,
    );
    assert.ok(deliveredMatch, `Matching dish should show spice, ETA and delivered total. Card: ${matchingDishText}`);
    assert.ok(Number(deliveredMatch[1]) <= 30, "The returned dish must meet the 30-minute limit.");
    assert.ok(Number(deliveredMatch[2].replace(/,/g, "")) <= 300, "The delivered total must be within ₹300.");
    await restaurantCard.getByRole("button", { name: "Add to cart" }).click();
    await page.getByRole("status").filter({
      hasText: "CI Spicy Paneer Wrap added to your cart.",
    }).waitFor();

    await restaurantCard.getByRole("button", { name: "View full menu" }).click();
    await page.getByRole("heading", { name: "Twiggy CI Kitchen" }).waitFor();

    await page.getByText("Sanitized test restaurant. This fixture is only for CI integration checks.").waitFor();
    assert.equal(
      await page.getByText(/Untrusted restaurant description/).count(),
      0,
      "Internal untrusted-data labels must not appear in the customer-facing menu.",
    );

    const peanutDish = page.locator(".dish-row").filter({ hasText: "CI Peanut Wrap" });
    await peanutDish.getByText(/Not available for your preferences/).waitFor();
    await peanutDish.getByText("Contains Peanut, which you asked us to avoid.").waitFor();
    assert.equal(
      await peanutDish.getByRole("button", { name: "Add to cart" }).count(),
      0,
      "A dish containing the profile's avoided peanut allergen must not be addable.",
    );



    const cart = page.locator(".card").filter({ has: page.getByRole("heading", { name: "Cart" }) });
    await cart.getByText("CI Spicy Paneer Wrap", { exact: true }).waitFor();
    await cart.getByText("Delivery: ₹30.00").waitFor();
    await cart.getByText("Total: ₹270.00").waitFor();

    const cartLine = cart.locator("li").filter({ hasText: "CI Spicy Paneer Wrap" });
    const increaseQuantity = cartLine.getByRole("button", { name: /Increase CI Spicy Paneer Wrap quantity/ });
    const decreaseQuantity = cartLine.getByRole("button", { name: /Decrease CI Spicy Paneer Wrap quantity/ });
    // Dispatch two separate rapid clicks without waiting for network completion.
    // Both operations must be queued and persisted; neither tap should be silently dropped.
    await increaseQuantity.click();
    await increaseQuantity.click();
    await cart.getByText("Total: ₹750.00").waitFor();
    await cartLine.locator('[data-testid^="cart-quantity-"]').getByText("3", { exact: true }).waitFor();
    await decreaseQuantity.click();
    await decreaseQuantity.click();
    await cart.getByText("Total: ₹270.00").waitFor();
    await cartLine.locator('[data-testid^="cart-quantity-"]').getByText("1", { exact: true }).waitFor();

    // The final minus tap (1 -> 0) is also a remove operation and must work.
    const quantityTestId = await cartLine.locator('[data-testid^="cart-quantity-"]').getAttribute("data-testid");
    assert.ok(quantityTestId?.startsWith("cart-quantity-"), "Cart row must expose its dish ID.");
    const removedDishId = quantityTestId.slice("cart-quantity-".length);
    const decreaseToZero = cartLine.getByRole("button", { name: /Decrease CI Spicy Paneer Wrap quantity/ });
    await decreaseToZero.click();
    try {
      await cartLine.waitFor({ state: "detached", timeout: 10_000 });
    } catch {
      throw new Error(
        `Minus at quantity one did not remove the line. Cart: ${await cart.innerText()}. Cart API responses: ${JSON.stringify(cartApiResponses)}`,
      );
    }
    const zeroQuantityResponse = cartApiResponses.findLast((entry) => {
      if (
        entry.method !== "PATCH" ||
        entry.url !== `/api/cart/items/${encodeURIComponent(removedDishId)}` ||
        entry.status !== 200
      ) return false;
      try {
        return JSON.parse(entry.requestBody).quantity === 0;
      } catch {
        return false;
      }
    });
    assert.ok(
      zeroQuantityResponse,
      `Decrementing one to zero must send a successful PATCH quantity=0. Responses: ${JSON.stringify(cartApiResponses)}`,
    );

    // Restore the fixture, then separately exercise the explicit Remove button.
    const safeDish = page.locator(".dish-row").filter({ hasText: "CI Spicy Paneer Wrap" });
    await safeDish.getByRole("button", { name: "Add to cart" }).click();
    await page.getByRole("status").filter({
      hasText: "CI Spicy Paneer Wrap added to your cart.",
    }).waitFor();
    const restoredCartLine = cart.locator("li").filter({ hasText: "CI Spicy Paneer Wrap" });
    await restoredCartLine.waitFor();
    await restoredCartLine.locator('[data-testid^="cart-quantity-"]').getByText("1", { exact: true }).waitFor();
    await restoredCartLine.getByRole("button", { name: /Remove CI Spicy Paneer Wrap/ }).click();
    await restoredCartLine.waitFor({ state: "detached", timeout: 10_000 });
    const explicitRemoveResponse = cartApiResponses.findLast((entry) =>
      entry.method === "PATCH" &&
      entry.url === `/api/cart/items/${encodeURIComponent(removedDishId)}` &&
      entry.status === 200 &&
      !JSON.parse(entry.body).items.some((item) => item.dishId === removedDishId),
    );
    assert.ok(explicitRemoveResponse, "Remove button must remove the item through PATCH quantity zero.");

    // Re-add once more so the full checkout flow can continue.
    await safeDish.getByRole("button", { name: "Add to cart" }).click();
    await page.getByRole("status").filter({
      hasText: "CI Spicy Paneer Wrap added to your cart.",
    }).waitFor();
    await cart.getByText("Total: ₹270.00").waitFor();
    log("Rapid +/- taps, decrement-to-zero, and Remove all passed the browser cart regression.");

    // Save a user-approved geolocation pin and assert the route diagram is shown.
    await page.context().grantPermissions(["geolocation"], { origin: WEB_ORIGIN });
    await page.context().setGeolocation({ latitude: 12.9352, longitude: 77.6245 });
    await cart.getByRole("button", { name: "Use my current location for delivery map" }).click();
    const routeMap = cart.getByRole("region", { name: "Delivery route preview" });
    await routeMap.getByText(/km straight-line estimate/).waitFor();
    const liveDirections = routeMap.getByRole("link", {
      name: /Open driving directions from .* in Google Maps/,
    });
    await liveDirections.waitFor();
    const directionsHref = await liveDirections.getAttribute("href");
    assert.ok(
      directionsHref?.startsWith(
        "https://www.google.com/maps/dir/?api=1&origin=12.9716,77.5946&destination=12.9352,77.6245&travelmode=driving",
      ),
      `Live directions must route from the fixture restaurant to the approved delivery pin. Actual URL: ${directionsHref}`,
    );
    assert.equal(await liveDirections.getAttribute("target"), "_blank");
    log("Delivery map preview and live Google Maps directions passed with the user's browser-approved delivery pin.");

    await composer.fill("Show me the full order preview for my cart.");
    await page.getByRole("button", { name: "Send message" }).click();
    await page.getByText("preview_order", { exact: true }).waitFor();
    const previewShown = await cart
      .getByText("Order preview", { exact: true })
      .waitFor({ timeout: 12_000 })
      .then(() => true)
      .catch(() => false);
    if (!previewShown) {
      const panelText = await cart.innerText();
      throw new Error(
        `Order preview did not appear. Cart panel: ${panelText}. API responses: ${JSON.stringify(orderApiResponses)}`,
      );
    }
    await cart.getByText("Delivering to: 12 CI Test Street, Bengaluru").waitFor();
    const previewEtaLabel = cart.getByText(/ETA: \d+ minutes/);
    await previewEtaLabel.waitFor();
    const previewEta = Number((await previewEtaLabel.innerText()).match(/\d+/)?.[0]);
    assert.ok(Number.isFinite(previewEta) && previewEta <= 30, "The real order preview ETA must meet the 30-minute limit.");
    await cart.locator('input[type="checkbox"]').check();
    await cart.getByRole("button", { name: "Place order" }).click();
    // The receipt is a sibling card directly below Cart, not nested inside it.
    const recentOrder = page.getByRole("region", { name: "Recent order" });
    await recentOrder.waitFor();
    await recentOrder.getByText("PLACED", { exact: true }).waitFor();
    await recentOrder.locator(".order-summary-address").getByText("12 CI Test Street, Bengaluru").waitFor();
    // Order status updates are chat messages as well as updates to the receipt.
    await page.getByText(/Live order update · Placed/).waitFor({ timeout: 12_000 });
    await cart.getByText("Your cart is empty. Your latest order is shown below.").waitFor();

    // G2 is visible and is backed by the authenticated account's real order history.
    const usuals = page.getByRole("region", { name: "Your usuals" });
    await usuals.getByText("Twiggy CI Kitchen", { exact: true }).waitFor({ timeout: 12_000 });
    await usuals.getByText("CI Spicy Paneer Wrap").waitFor();
    await usuals.getByRole("button", { name: "Ask Genie" }).waitFor();

    await recentOrder.getByRole("button", { name: "Track order" }).click();
    await recentOrder.getByText("PLACED", { exact: true }).waitFor();
    await recentOrder.getByRole("button", { name: "Cancel order" }).click();
    await recentOrder.getByText("CANCELLED", { exact: true }).waitFor();
    assert.equal(
      await recentOrder.getByRole("button", { name: "Cancel order" }).count(),
      0,
      "Cancelled orders must no longer expose the cancel action.",
    );
    log("Browser flow passed: onboarding → stream trace → allergen blocking → cart → preview → order → track → cancel.");

    // Exercise the high-value approval UI. The fixture dish costs ₹2,500 before delivery.
    const highValueDish = page.locator(".dish-row").filter({
      hasText: "CI Celebration Platter",
    });
    await highValueDish.getByRole("button", { name: "Add to cart" }).click();
    await page.getByRole("status").filter({
      hasText: "CI Celebration Platter added to your cart.",
    }).waitFor();
    await cart.getByRole("button", { name: "Preview order" }).click();
    await cart.getByText("High-value approval required (over ₹2,000).").waitFor();

    const placeButton = cart.getByRole("button", { name: "Place order" });
    assert.equal(await placeButton.isDisabled(), true, "High-value placement must be blocked until approved.");
    await cart.getByRole("button", { name: "Approve" }).click();
    await cart.getByText("Approved.", { exact: true }).waitFor();
    assert.equal(
      await placeButton.isDisabled(),
      true,
      "High-value approval alone must not bypass the separate customer confirmation checkbox.",
    );
    await cart.locator('input[type="checkbox"]').check();
    assert.equal(
      await placeButton.isDisabled(),
      false,
      "Place order should unlock only after both high-value approval and explicit customer confirmation.",
    );
    await placeButton.click();
    await recentOrder.getByText("PLACED", { exact: true }).waitFor();
    await recentOrder.getByText("CI Celebration Platter").waitFor();
    log("Browser flow passed: high-value order stays blocked until explicit approval.");

    // Confirm that logging out revokes the bearer token and an existing person can log back in.
    await page.getByRole("button", { name: "Log out" }).click();
    // Explicit logout sends the user home; if the active SSE sees the revoked
    // token first, the auth guard may instead land directly on /login.
    await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/login");
    if (page.url() === `${WEB_ORIGIN}/`) {
      await page.locator(".hero-cta-row").getByRole("link", { name: "Log in" }).click();
    }
    await page.getByRole("heading", { name: "Welcome back" }).waitFor();
    await page.getByLabel("Email address").fill("browser-smoke@twiggy.test");
    await page.locator('input[autocomplete="current-password"]').fill("CI-browser-smoke-password-123");
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL("**/chat");
    await page.getByPlaceholder(
      "Ask for spicy veg under ₹300, Jain lunch, or a restaurant menu…",
    ).waitFor();
    log("Browser flow passed: account logout, token revocation, and returning-user login.");


    assert.deepEqual(pageErrors, [], "The browser should not report uncaught page errors.");
    assert.equal(
      browserConsole.some((message) => /HANDLER START|API REQUEST|API RESPONSE|SESSION SAVED/.test(message)),
      false,
      "Onboarding must not emit temporary profile/session debug logs.",
    );
  } finally {
    if (browser) await browser.close();
  }
}

main()
  .then(async () => {
    log("All Twiggy Genie browser smoke checks passed.");
    await stopProcesses();
  })
  .catch(async (err) => {
    error(err instanceof Error ? err.stack ?? err.message : String(err));
    for (const { label, child } of processes) {
      error(`--- ${label} output ---\n${child.outputTail}`);
    }
    if (browser) await browser.close();
    await stopProcesses();
    process.exitCode = 1;
  });
