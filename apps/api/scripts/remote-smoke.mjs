import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const baseUrl = (process.env.API_PUBLIC_URL || "").replace(/\/$/, "");
assert(baseUrl, "API_PUBLIC_URL must point to the deployed Twiggy API Preview.");

const expectedTools = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
].sort();

async function readToolJson(result, toolName) {
  assert.notEqual(result.isError, true, `${toolName} returned an MCP error: ${result.content?.[0]?.text ?? "unknown error"}`);
  const text = result.content?.find((part) => part.type === "text")?.text;
  assert(text, `${toolName} did not return a JSON text payload.`);
  return JSON.parse(text);
}

async function main() {
  const health = await fetch(`${baseUrl}/health`, { headers: { Accept: "application/json" } });
  assert.equal(health.status, 200, "Public API health endpoint must return HTTP 200.");
  const healthBody = await health.json();
  assert.equal(healthBody.status, "ok");

  const tokenResponse = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    }),
  });
  assert.equal(tokenResponse.status, 201, "Public evaluation token endpoint must return HTTP 201.");
  const tokenPayload = await tokenResponse.json();
  assert.equal(typeof tokenPayload.token, "string");
  assert(tokenPayload.token.length >= 20);

  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { authorization: `Bearer ${tokenPayload.token}` },
    },
  });
  const client = new Client({ name: "twiggy-public-preview-smoke", version: "1.0.0" });
  let createdOrderId = null;

  async function callTool(name, args = {}) {
    return readToolJson(await client.callTool({ name, arguments: args }), name);
  }

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), expectedTools);

    const initialCart = await callTool("view_cart");
    assert.equal(initialCart.items.length, 0, "A newly issued evaluation user should have an empty cart.");

    const search = await callTool("search_restaurants", {
      city: "Bengaluru",
      onlyOpen: true,
      maxBudgetRupees: 500,
    });
    const candidates = (search.restaurants ?? []).flatMap((restaurant) =>
      (restaurant.sampleSafeDishes ?? [])
        .filter((dish) =>
          dish.safety?.safe === true &&
          dish.isAvailable === true &&
          dish.withinBudget === true &&
          dish.totalWithDeliveryPaise <= 50_000,
        )
        .map((dish) => ({ restaurantId: restaurant.id, dish })),
    );
    assert(candidates.length > 0, "Search should return a safe vegetarian dish within the test budget.");

    const selected = candidates[0];
    const menu = await callTool("get_menu", {
      restaurantId: selected.restaurantId,
      maxBudgetRupees: 500,
    });
    const dish = (menu.dishes ?? []).find((item) =>
      item.id === selected.dish.id &&
      item.safety?.safe === true &&
      item.isAvailable === true &&
      item.withinBudget === true,
    );
    assert(dish, "Selected dish must remain safe and available in the authoritative menu.");

    const added = await callTool("add_to_cart", {
      dishId: dish.id,
      quantity: 1,
      replaceCart: true,
    });
    assert.equal(added.items?.length, 1, "add_to_cart must place exactly one item in the cart.");

    const cart = await callTool("view_cart");
    assert.equal(cart.items?.length, 1, "view_cart must return the newly added item.");
    assert(cart.pricing?.totalPaise > 0 && cart.pricing.totalPaise <= 50_000,
      "The authoritative cart total must remain within the ₹500 test budget.");

    const preview = await callTool("preview_order");
    assert(preview.confirmationId, "preview_order must issue a confirmation ID.");
    assert(preview.totalPaise <= 50_000, "Preview total must remain within the test budget.");

    const placed = await callTool("place_order", {
      confirmationId: preview.confirmationId,
      idempotencyKey: `preview-smoke-${randomUUID()}`,
    });
    assert(placed.order?.id, "place_order must return the created order.");
    createdOrderId = placed.order.id;

    const tracked = await callTool("track_order", { orderId: createdOrderId });
    assert.equal(tracked.id, createdOrderId, "track_order must return the order created in this smoke test.");

    const cancelled = await callTool("cancel_order", {
      orderId: createdOrderId,
      reason: "Automated Preview MCP lifecycle smoke test",
    });
    assert.equal(cancelled.id, createdOrderId);
    assert.equal(cancelled.status, "CANCELLED", "Smoke-test orders must be cancelled immediately.");

    const finalTracking = await callTool("track_order", { orderId: createdOrderId });
    assert.equal(finalTracking.status, "CANCELLED", "Tracking must report the cancelled state.");

    console.log(
      `Public Preview smoke passed: health, token, stateless MCP, all 8 tools, safe search/menu, cart, preview, place, track and cancel (${selected.restaurantId}/${dish.id}).`,
    );
  } catch (error) {
    if (createdOrderId) {
      await callTool("cancel_order", {
        orderId: createdOrderId,
        reason: "Cleanup after failed automated Preview MCP smoke test",
      }).catch(() => undefined);
    }
    throw error;
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
