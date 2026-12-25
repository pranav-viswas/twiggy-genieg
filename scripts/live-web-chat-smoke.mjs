#!/usr/bin/env node
/**
 * Real browser-origin smoke test for the deployed web app and production Gemini API.
 *
 * The browser performs the cross-origin preflight and fetch itself, so this checks
 * the same CORS, bearer-auth and SSE path used by the Next.js chat client.
 * A disposable evaluator identity is used and no order is submitted.
 */

import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const WEB_URL = (process.env.LIVE_WEB_URL || "").replace(/\/$/, "");
const API_URL = (process.env.LIVE_API_URL || "").replace(/\/$/, "");
const packageDir = process.env.PLAYWRIGHT_PACKAGE_DIR;

assert(WEB_URL, "LIVE_WEB_URL must point to the deployed Twiggy web app.");
assert(API_URL, "LIVE_API_URL must point to the deployed Twiggy production API.");
assert(packageDir, "PLAYWRIGHT_PACKAGE_DIR must point to the installed Playwright package.");

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(packageDir, "index.js"));

async function main() {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  try {
    const landing = await page.goto(WEB_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
    assert(landing?.ok(), `Production web landing page returned HTTP ${landing?.status() ?? "no response"}.`);

    const result = await page.evaluate(async ({ apiUrl, maxAttempts }) => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const transientStatus = (status) => [429, 502, 503, 504].includes(status);
      const transientCode = (code) =>
        ["RATE_LIMITED", "PROVIDER_UNAVAILABLE", "TIMEOUT"].includes(String(code || ""));
      const parseJson = async (response) => response.json().catch(() => ({}));

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const tokenResponse = await fetch(`${apiUrl}/api/eval/token`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            diet: "veg",
            allergens: [],
            city: "Bengaluru",
            budget: 500,
          }),
          signal: AbortSignal.timeout(20_000),
        });

        const tokenPayload = await parseJson(tokenResponse);
        if (!tokenResponse.ok) {
          const code = tokenPayload?.error?.code;
          if (attempt < maxAttempts && (transientStatus(tokenResponse.status) || transientCode(code))) {
            await sleep(1_000 * 2 ** (attempt - 1));
            continue;
          }
          throw new Error(`Evaluation-token request failed: HTTP ${tokenResponse.status} ${code || ""}`);
        }
        if (typeof tokenPayload.token !== "string" || tokenPayload.token.length < 20) {
          throw new Error("Evaluation-token endpoint returned an invalid bearer token.");
        }

        let streamResponse;
        try {
          streamResponse = await fetch(`${apiUrl}/api/chat`, {
            method: "POST",
            credentials: "include",
            headers: {
              Authorization: `Bearer ${tokenPayload.token}`,
              "Content-Type": "application/json",
              Accept: "text/event-stream",
            },
            body: JSON.stringify({
              messages: [{
                role: "user",
                content: "Use search_restaurants to find one open vegetarian option in Bengaluru under ₹500 including delivery. Briefly explain the safest suitable option. This is a read-only discovery request: do not add anything to cart, preview an order, or place an order.",
              }],
            }),
            signal: AbortSignal.timeout(180_000),
          });
        } catch (error) {
          await fetch(`${apiUrl}/api/auth/logout`, {
            method: "POST",
            credentials: "include",
            headers: { Authorization: `Bearer ${tokenPayload.token}` },
          }).catch(() => undefined);
          if (attempt < maxAttempts) {
            await sleep(1_000 * 2 ** (attempt - 1));
            continue;
          }
          throw error;
        }

        if (!streamResponse.ok) {
          const errorPayload = await parseJson(streamResponse);
          await fetch(`${apiUrl}/api/auth/logout`, {
            method: "POST",
            credentials: "include",
            headers: { Authorization: `Bearer ${tokenPayload.token}` },
          }).catch(() => undefined);
          const code = errorPayload?.error?.code;
          if (attempt < maxAttempts && (transientStatus(streamResponse.status) || transientCode(code))) {
            await sleep(1_000 * 2 ** (attempt - 1));
            continue;
          }
          throw new Error(`Chat request failed: HTTP ${streamResponse.status} ${code || ""}`);
        }

        const contentType = streamResponse.headers.get("content-type") || "";
        if (!contentType.includes("text/event-stream")) {
          throw new Error(`Chat endpoint did not return SSE (Content-Type: ${contentType}).`);
        }
        if (!streamResponse.body) throw new Error("Chat endpoint returned no stream body.");

        const events = [];
        const reader = streamResponse.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const drain = (final = false) => {
          const blocks = buffer.split("\n\n");
          buffer = final ? "" : (blocks.pop() || "");
          if (final && blocks.length === 0 && buffer) blocks.push(buffer);
          for (const block of blocks) {
            const dataLine = block.split("\n").find((line) => line.startsWith("data: "));
            if (dataLine) events.push(JSON.parse(dataLine.slice(6)));
          }
        };

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
            drain();
          }
          buffer += decoder.decode();
          if (buffer.trim()) {
            buffer += "\n\n";
            drain(true);
          }
        } finally {
          reader.releaseLock();
        }

        await fetch(`${apiUrl}/api/auth/logout`, {
          method: "POST",
          credentials: "include",
          headers: { Authorization: `Bearer ${tokenPayload.token}` },
        }).catch(() => undefined);

        const providerError = events.find((event) =>
          event.type === "error" && transientCode(event.code),
        );
        if (providerError && attempt < maxAttempts) {
          await sleep(1_000 * 2 ** (attempt - 1));
          continue;
        }
        const fatalError = events.find((event) => event.type === "error");
        if (fatalError) {
          throw new Error(`Chat stream returned ${fatalError.code}: ${fatalError.message}`);
        }

        const toolResults = events
          .filter((event) => event.type === "tool_result")
          .map((event) => event.toolName);
        const startedTools = events
          .filter((event) => event.type === "tool_start")
          .map((event) => event.toolName);
        const completion = events.find((event) => event.type === "message_complete");
        if (!completion || typeof completion.reply !== "string" || !completion.reply.trim()) {
          throw new Error("Gemini stream did not emit a non-empty message_complete event.");
        }
        if (!toolResults.includes("search_restaurants") || !startedTools.includes("search_restaurants")) {
          throw new Error("Gemini completed without the required search_restaurants tool trace.");
        }
        const forbidden = startedTools.filter((name) =>
          ["add_to_cart", "preview_order", "place_order", "cancel_order"].includes(name),
        );
        if (forbidden.length > 0) {
          throw new Error(`Read-only smoke unexpectedly invoked mutating tool(s): ${forbidden.join(", ")}.`);
        }

        return {
          attempts: attempt,
          origin: window.location.origin,
          apiOrigin: new URL(apiUrl).origin,
          messageStart: events.some((event) => event.type === "message_start"),
          textDeltas: events.filter((event) => event.type === "text_delta").length,
          toolResults,
          replyLength: completion.reply.length,
          iterations: completion.iterations,
        };
      }

      throw new Error("Live Gemini smoke exhausted its retry budget.");
    }, { apiUrl: API_URL, maxAttempts: 4 });

    assert.equal(result.origin, new URL(WEB_URL).origin, "Browser must run from the deployed site origin.");
    assert.equal(result.apiOrigin, new URL(API_URL).origin);
    assert(result.messageStart, "SSE stream must emit message_start.");
    assert(result.textDeltas > 0, "SSE stream must emit streamed text deltas.");
    assert(result.toolResults.includes("search_restaurants"), "Search tool trace must be visible.");
    assert.deepEqual(pageErrors, [], "Production web page must not emit uncaught JavaScript errors.");

    console.log(
      `Live browser/Gemini smoke passed after ${result.attempts} attempt(s): web→API CORS, evaluation auth, real Gemini SSE, search_restaurants trace, and no order placement.`,
    );
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
