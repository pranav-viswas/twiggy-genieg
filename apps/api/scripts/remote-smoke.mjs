import assert from "node:assert/strict";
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

async function readToolJson(result) {
  assert.notEqual(result.isError, true, "MCP tool returned an error.");
  const text = result.content?.find((part) => part.type === "text")?.text;
  assert(text, "MCP tool did not return a JSON text payload.");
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

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), expectedTools);

    const cart = await readToolJson(await client.callTool({
      name: "view_cart",
      arguments: {},
    }));
    assert.equal(cart.items.length, 0, "A newly issued evaluation user should have an empty cart.");

    const menu = await readToolJson(await client.callTool({
      name: "get_menu",
      arguments: { restaurantId: "R001" },
    }));
    assert.equal(menu.restaurant.id, "R001");
    assert(menu.dishes.length > 0, "Seeded restaurant R001 should return its menu.");

    console.log("Public Preview smoke passed: /health, evaluation token, stateless MCP initialization, all eight tools, view_cart and get_menu.");
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
