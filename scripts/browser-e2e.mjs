#!/usr/bin/env node
/**
 * Browser smoke test for the real production build.
 *
 * Requires PLAYWRIGHT_PACKAGE_DIR to point to the installed Playwright package.
 * The CI workflow installs pinned Playwright + Chromium and starts the built
 * Next.js and Fastify applications against an isolated PostgreSQL database.
 */

import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const packageDir = process.env.PLAYWRIGHT_PACKAGE_DIR;
assert(packageDir, "PLAYWRIGHT_PACKAGE_DIR must point to the installed Playwright package.");
const require = createRequire(import.meta.url);
const { chromium } = require(path.join(packageDir, "index.js"));

const WEB_URL = (process.env.E2E_WEB_URL || "http://localhost:3000").replace(/\/$/, "");
const API_URL = (process.env.E2E_API_URL || "http://localhost:4000").replace(/\/$/, "");
const SESSION_KEY = "twiggy_genie_session_v1";
const EMAIL = `twiggy-e2e-${Date.now()}@example.test`;
const PASSWORD = "correct-horse-battery-staple";

async function sessionToken(page) {
  return page.evaluate((key) => {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) throw new Error("Twiggy session was not saved in sessionStorage.");
    const session = JSON.parse(raw);
    if (!session.token) throw new Error("Twiggy session has no bearer token.");
    return session.token;
  }, SESSION_KEY);
}

async function browserApi(page, token, pathname, options = {}) {
  return page.evaluate(
    async ({ apiUrl, bearer, pathName, requestOptions }) => {
      const headers = {
        Authorization: `Bearer ${bearer}`,
        ...(requestOptions.body ? { "Content-Type": "application/json" } : {}),
        ...(requestOptions.headers || {}),
      };
      const response = await fetch(`${apiUrl}${pathName}`, {
        ...requestOptions,
        headers,
      });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, body };
    },
    { apiUrl: API_URL, bearer: token, pathName: pathname, requestOptions: options },
  );
}

async function main() {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    permissions: ["geolocation"],
    geolocation: { latitude: 12.9716, longitude: 77.5946 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  try {
    // M1: account signup, persisted profile and authenticated workspace.
    await page.goto(`${WEB_URL}/signup`, { waitUntil: "domcontentloaded" });
    await page.getByLabel("Full name").fill("Twiggy Browser Test");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByLabel("Delivery address").fill("Flat 4, 12 MG Road, Bengaluru");
    // Location is not requested on page load; it is captured only after this explicit click.
    await page.getByRole("button", { name: "Use my current location" }).click();
    await page.getByText(/Location saved for ETA calculation/).waitFor({ timeout: 5_000 });
    await page.getByLabel("City").selectOption("Bengaluru");
    await page.getByLabel("Dietary preference").selectOption("veg");
    await page.getByLabel("Default budget (₹)").fill("");

    await page.getByRole("button", { name: /Create account/ }).click();
    await page.waitForURL("**/chat", { timeout: 15_000 });
    await page.getByRole("heading", { name: "Cart" }).waitFor({ timeout: 15_000 });

    let token = await sessionToken(page);
    let profile = await browserApi(page, token, "/api/profile");
    assert.equal(profile.status, 200, "New account profile endpoint should succeed.");
    assert.equal(profile.body.profile.address, "Flat 4, 12 MG Road, Bengaluru");
    assert.equal(profile.body.profile.diet, "veg");
    assert.equal(profile.body.profile.lat, 12.9716, "Opt-in geolocation should be saved to the profile.");
    assert.equal(profile.body.profile.lng, 77.5946, "Opt-in geolocation should be saved to the profile.");

    // M1: login produces a new usable session and restores the profile.
    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForURL(`${WEB_URL}/`, { timeout: 10_000 });
    await page.goto(`${WEB_URL}/login`, { waitUntil: "domcontentloaded" });
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: /Log in/ }).click();
    await page.waitForURL("**/chat", { timeout: 15_000 });
    await page.getByRole("heading", { name: "Cart" }).waitFor();
    token = await sessionToken(page);
    profile = await browserApi(page, token, "/api/profile");

    // M2: the visible discovery filter must constrain real results to the chosen dataset price band.
    const priceBandSelect = page.getByLabel("Restaurant price band");
    await priceBandSelect.selectOption("2");
    const bandTwoRestaurant = page.locator(".restaurant-card").filter({ hasText: "Chaat Hub 1" });
    await bandTwoRestaurant.waitFor({ timeout: 10_000 });
    assert.match(await bandTwoRestaurant.innerText(), /Price band 2/);
    await priceBandSelect.selectOption("all");
    assert.equal(profile.status, 200, "Login should restore a valid profile session.");

    // M2/M4: add, edit and remove a real seeded dish using the authenticated cart API
    // and the actual CartPanel UI.
    let added = await browserApi(page, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dishId: "D0001", quantity: 1 }),
    });
    assert.equal(added.status, 200, `A safe seeded dish should be addable to the user's cart. Response: ${JSON.stringify(added.body)}`);
    let authoritativeCart = await browserApi(page, token, "/api/cart");
    assert.equal(authoritativeCart.status, 200, `The user's cart should be readable after add. Response: ${JSON.stringify(authoritativeCart.body)}`);
    const seededDish = authoritativeCart.body.items?.find(
      (item) => item.dishId === "D0001" && item.quantity === 1,
    );
    assert(
      seededDish,
      `The API cart should contain D0001 after add. Cart: ${JSON.stringify(authoritativeCart.body)}`,
    );
    const seededDishName = seededDish.name;
    assert(typeof seededDishName === "string" && seededDishName.length > 0, "Seeded dish must have a display name.");

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Cart" }).waitFor({ timeout: 10_000 });
    const itemRow = page.locator("li").filter({ hasText: seededDishName });
    await itemRow.waitFor({ timeout: 10_000 });
    await itemRow.getByRole("button", { name: "+" }).click();
    await itemRow.getByText("2", { exact: true }).waitFor({ timeout: 5_000 });
    await itemRow.getByRole("button", { name: "Remove" }).click();
    await itemRow.waitFor({ state: "detached", timeout: 5_000 });
    await page.getByText("Your cart is empty.").waitFor({ timeout: 5_000 });

    // M2/M4/G3: preview, explicit Place order click, initial live status and cancellation update.
    added = await browserApi(page, token, "/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dishId: "D0001", quantity: 1 }),
    });
    assert.equal(added.status, 200);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText(seededDishName, { exact: true }).waitFor({ timeout: 10_000 });

    await page.getByRole("button", { name: "Preview order" }).click();
    await page.getByText("Order preview", { exact: true }).waitFor({ timeout: 10_000 });
    const placeResponsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/orders" &&
      response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Place order" }).click();
    const placeResponse = await placeResponsePromise;
    assert.equal(placeResponse.status(), 201, "Explicit cart confirmation should place the order.");
    const placedPayload = await placeResponse.json();
    const orderId = placedPayload.order?.id;
    assert(orderId, "Order API should return the created order ID.");

    await page.getByText(/Order placed:/).waitFor({ timeout: 10_000 });
    await page.getByText(/Live order update · Placed/i).waitFor({ timeout: 10_000 });

    const cancelled = await browserApi(page, token, `/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "Automated browser smoke test" }),
    });
    assert.equal(cancelled.status, 200, "The owner should be able to cancel a newly placed order.");
    await page.getByText(/Live order update · Cancelled/i).waitFor({ timeout: 10_000 });

    // Evaluator onboarding: token creation, browser session save and navigation must work.
    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForURL(`${WEB_URL}/`, { timeout: 10_000 });
    await page.goto(`${WEB_URL}/onboarding`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Start chatting" }).click();
    await page.waitForURL("**/chat", { timeout: 15_000 });
    const evalToken = await sessionToken(page);
    assert(evalToken.length > 20, "Evaluator onboarding should save the returned bearer token.");
    await page.getByRole("heading", { name: "Cart" }).waitFor();

    assert.deepEqual(pageErrors, [], "Browser must not emit uncaught JavaScript errors.");
    console.log("Browser E2E passed: signup, opt-in geolocation, profile, login, cart add/edit/remove, preview, placement, live tracking, cancellation and evaluator onboarding.");
  } catch (error) {
    await page.screenshot({ path: "/tmp/twiggy-browser-e2e-failure.png", fullPage: true }).catch(() => undefined);
    throw error;
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
