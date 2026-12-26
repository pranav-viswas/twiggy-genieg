import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { MCP_TOOL_NAMES, type ApiEnv } from "@twiggy/shared";
import { buildServer } from "../src/server.js";

const shouldRunDatabaseIntegration =
  process.env.RUN_DB_INTEGRATION_TESTS === "true" && Boolean(process.env.DATABASE_URL);

const TEST_ENV: ApiEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "fatal",
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://ci:ci@127.0.0.1:5432/ci",
  API_PORT: 0,
  API_HOST: "127.0.0.1",
  API_PUBLIC_URL: "http://127.0.0.1",
  CORS_ORIGIN: "http://localhost:3000",
  APPROVAL_SECRET: "ci-only-integration-hmac-secret-at-least-32-bytes",
  EVAL_TOKEN_TTL_HOURS: 1,
  ORDER_CONFIRMATION_TTL_MINUTES: 10,
  DATASET_DIR: "data/ci/twiggy_genie_v1",
};

type BuiltServer = ReturnType<typeof buildServer>;

let app: BuiltServer["app"] | undefined;
let disconnectDatabase: (() => Promise<void>) | undefined;

afterAll(async () => {
  if (app) await app.close();
  if (disconnectDatabase) await disconnectDatabase();
});

function parseToolPayload<T>(result: Awaited<ReturnType<Client["callTool"]>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const textContent = content.find((item) => item.type === "text")?.text;
  if (!textContent) {
    throw new Error(
      result.isError
        ? `MCP tool returned an error: ${JSON.stringify(result.content)}`
        : "Expected text in MCP tool result.",
    );
  }
  const payload = JSON.parse(textContent) as T;
  if (result.isError) {
    throw new Error(`MCP tool returned an error: ${JSON.stringify(payload)}`);
  }
  return payload;
}

function parseToolError(result: Awaited<ReturnType<Client["callTool"]>>) {
  expect(result.isError).toBe(true);
  const content = result.content as Array<{ type: string; text?: string }>;
  const textContent = content.find((item) => item.type === "text")?.text;
  expect(textContent).toBeTruthy();
  return (JSON.parse(textContent!) as { error: { code: string; message: string } }).error;
}

async function issueEvalToken(
  baseUrl: string,
  profile: { diet: string; allergens: string[]; city: string; budget: number },
) {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { token: string };
  expect(body.token.length).toBeGreaterThan(20);
  return body.token;
}

describe.skipIf(!shouldRunDatabaseIntegration)(
  "PostgreSQL-backed API and MCP integration (disposable CI database)",
  () => {
    it("verifies all 8 MCP tools, order lifecycle, high-value approval, IDOR isolation and token expiry", async () => {
      const dbModule = await import("@twiggy/db");
      const db = dbModule.prisma;
      disconnectDatabase = () => db.$disconnect();

      const restaurant = await db.restaurant.findFirst({
        where: {
          isOpen: true,
          dishes: {
            some: {
              isAvailable: true,
              vegType: "veg",
              allergenInfoStatus: "COMPLETE",
              pricePaise: { lt: 150_000 },
            },
          },
        },
        include: {
          dishes: {
            where: {
              isAvailable: true,
              vegType: "veg",
              allergenInfoStatus: "COMPLETE",
              pricePaise: { lt: 150_000 },
            },
            orderBy: { id: "asc" },
            take: 1,
          },
        },
        orderBy: { id: "asc" },
      });

      expect(restaurant).not.toBeNull();
      const dish = restaurant!.dishes[0];
      expect(dish).toBeDefined();
      const highValueDish = await db.dish.findUnique({ where: { id: "D0004" } });
      expect(highValueDish).not.toBeNull();
      expect(highValueDish!.pricePaise).toBeGreaterThan(200_000);

      const built = buildServer({ db, env: TEST_ENV, logger: false });
      app = built.app;
      const baseUrl = await app.listen({ port: 0, host: "127.0.0.1" });

      const firstToken = await issueEvalToken(baseUrl, {
        diet: "veg",
        allergens: [],
        city: restaurant!.city,
        budget: 2_000,
      });

      const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${firstToken}` } },
      });
      const client = new Client({ name: "twiggy-postgres-integration", version: "1.0.0" });
      let secondTransport: StreamableHTTPClientTransport | undefined;
      let secondClient: Client | undefined;

      try {
        await client.connect(transport);

        const toolList = await client.listTools();
        expect(toolList.tools.map((tool) => tool.name).sort()).toEqual(
          [...MCP_TOOL_NAMES].sort(),
        );
        expect(toolList.tools).toHaveLength(8);

        const search = parseToolPayload<{ restaurants: Array<{ id: string }> }>(
          await client.callTool({
            name: "search_restaurants",
            arguments: { query: restaurant!.name, exactName: true },
          }),
        );
        expect(search.restaurants.some((entry) => entry.id === restaurant!.id)).toBe(true);

        parseToolPayload(
          await client.callTool({
            name: "get_menu",
            arguments: { restaurantId: restaurant!.id },
          }),
        );

        parseToolPayload(
          await client.callTool({
            name: "add_to_cart",
            arguments: { dishId: dish!.id, quantity: 1 },
          }),
        );

        const cart = parseToolPayload<{ items: unknown[] }>(
          await client.callTool({ name: "view_cart", arguments: {} }),
        );
        expect(cart.items.length).toBeGreaterThan(0);

        const preview = parseToolPayload<{
          confirmationId: string;
          requiresHighValueApproval: boolean;
        }>(await client.callTool({ name: "preview_order", arguments: {} }));
        expect(preview.confirmationId).toBeTruthy();
        expect(preview.requiresHighValueApproval).toBe(false);

        const idempotencyKey = `ci-mcp-${crypto.randomUUID()}`;
        const placement = {
          name: "place_order",
          arguments: {
            confirmationId: preview.confirmationId,
            idempotencyKey,
          },
        } as const;

        const placed = parseToolPayload<{
          order: { id: string; status: string };
          replayed: boolean;
        }>(await client.callTool(placement));
        expect(placed.order.id).toBeTruthy();
        expect(placed.order.status).toBe("PLACED");
        expect(placed.replayed).toBe(false);

        const replayed = parseToolPayload<{
          order: { id: string };
          replayed: boolean;
        }>(await client.callTool(placement));
        expect(replayed.replayed).toBe(true);
        expect(replayed.order.id).toBe(placed.order.id);

        const tracked = parseToolPayload<{ status: string }>(
          await client.callTool({
            name: "track_order",
            arguments: { orderId: placed.order.id },
          }),
        );
        expect(tracked.status).toBe("PLACED");

        const cancelled = parseToolPayload<{ status: string }>(
          await client.callTool({
            name: "cancel_order",
            arguments: {
              orderId: placed.order.id,
              reason: "Disposable CI integration test",
            },
          }),
        );
        expect(cancelled.status).toBe("CANCELLED");

        // A second authenticated user must not be able to read or change the first user's cart/order.
        const secondToken = await issueEvalToken(baseUrl, {
          diet: "veg",
          allergens: [],
          city: restaurant!.city,
          budget: 5_000,
        });
        secondTransport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${secondToken}` } },
        });
        secondClient = new Client({
          name: "twiggy-postgres-second-user",
          version: "1.0.0",
        });
        await secondClient.connect(secondTransport);

        const highValueCart = parseToolPayload<{ items: unknown[] }>(
          await secondClient.callTool({
            name: "add_to_cart",
            arguments: { dishId: highValueDish!.id, quantity: 1 },
          }),
        );
        expect(highValueCart.items.length).toBe(1);

        const highValuePreview = parseToolPayload<{
          confirmationId: string;
          cartVersion: number;
          totalPaise: number;
          requiresHighValueApproval: boolean;
        }>(await secondClient.callTool({ name: "preview_order", arguments: {} }));
        expect(highValuePreview.requiresHighValueApproval).toBe(true);
        expect(highValuePreview.totalPaise).toBeGreaterThan(200_000);

        const deniedPlacement = await secondClient.callTool({
          name: "place_order",
          arguments: {
            confirmationId: highValuePreview.confirmationId,
            idempotencyKey: `ci-high-no-approval-${crypto.randomUUID()}`,
          },
        });
        expect(parseToolError(deniedPlacement).code).toBe("HIGH_VALUE_APPROVAL_REQUIRED");

        const approvalResponse = await fetch(
          `${baseUrl}/api/orders/${highValuePreview.confirmationId}/approve-high-value`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${secondToken}`,
            },
            body: JSON.stringify({
              expectedCartVersion: highValuePreview.cartVersion,
              expectedTotalPaise: highValuePreview.totalPaise,
              method: "ci_explicit_user_approval",
            }),
          },
        );
        expect(approvalResponse.status).toBe(200);
        const approval = (await approvalResponse.json()) as { approvalToken: string };
        expect(approval.approvalToken).toBeTruthy();

        const highValuePlaced = parseToolPayload<{
          order: { id: string; status: string; totalPaise: number };
          replayed: boolean;
        }>(
          await secondClient.callTool({
            name: "place_order",
            arguments: {
              confirmationId: highValuePreview.confirmationId,
              idempotencyKey: `ci-high-approved-${crypto.randomUUID()}`,
              highValueApprovalToken: approval.approvalToken,
            },
          }),
        );
        expect(highValuePlaced.order.status).toBe("PLACED");
        expect(highValuePlaced.order.totalPaise).toBeGreaterThan(200_000);

        const reverseCrossUserTrack = await secondClient.callTool({
          name: "track_order",
          arguments: { orderId: placed.order.id },
        });
        expect(parseToolError(reverseCrossUserTrack).code).toBe("NOT_FOUND");

        const crossUserTrack = await client.callTool({
          name: "track_order",
          arguments: { orderId: highValuePlaced.order.id },
        });
        expect(parseToolError(crossUserTrack).code).toBe("NOT_FOUND");

        const highValueCancelled = parseToolPayload<{ status: string }>(
          await secondClient.callTool({
            name: "cancel_order",
            arguments: {
              orderId: highValuePlaced.order.id,
              reason: "Disposable CI high-value approval test",
            },
          }),
        );
        expect(highValueCancelled.status).toBe("CANCELLED");

        // Persist an already-expired token and verify the HTTP auth hook rejects it.
        const expiredToken = await issueEvalToken(baseUrl, {
          diet: "veg",
          allergens: [],
          city: restaurant!.city,
          budget: 2_000,
        });
        const expiredTokenHash = crypto
          .createHash("sha256")
          .update(expiredToken)
          .digest("hex");
        await db.authToken.update({
          where: { tokenHash: expiredTokenHash },
          data: { expiresAt: new Date(Date.now() - 1_000) },
        });

        const expiredRequest = await fetch(`${baseUrl}/api/cart`, {
          headers: { authorization: `Bearer ${expiredToken}` },
        });
        expect(expiredRequest.status).toBe(401);

        // Personal account registration/login: identities, password hashes, profiles and carts are isolated.
        const accountPayload = {
          name: "CI Account One",
          email: `ci-account-${crypto.randomUUID()}@twiggy.test`,
          password: "CI-account-password-123",
          address: "12 CI Test Street, Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
          city: restaurant!.city,
          budget: 500,
        };
        const registeredResponse = await fetch(`${baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(accountPayload),
        });
        expect(registeredResponse.status).toBe(201);
        const registered = (await registeredResponse.json()) as {
          token: string;
          expiresAt: string;
          user: { id: string; name: string; email: string };
          profile: { diet: string; allergens: string[]; city: string; budget: number; address: string };
        };
        expect(registered.user.email).toBe(accountPayload.email);
        expect(registered.profile).toMatchObject({
          diet: "veg",
          allergens: ["peanut"],
          city: restaurant!.city,
          budget: 500,
          address: "12 CI Test Street, Bengaluru",
        });

        const storedAccount = await db.user.findUnique({
          where: { id: registered.user.id },
          select: { passwordHash: true, email: true, isEval: true },
        });
        expect(storedAccount?.passwordHash?.startsWith("scrypt$")).toBe(true);
        expect(storedAccount?.passwordHash).not.toBe(accountPayload.password);
        expect(storedAccount?.isEval).toBe(false);

        const duplicateRegistration = await fetch(`${baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(accountPayload),
        });
        expect(duplicateRegistration.status).toBe(409);

        const wrongPassword = await fetch(`${baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: accountPayload.email, password: "incorrect-password" }),
        });
        expect(wrongPassword.status).toBe(401);

        const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: accountPayload.email, password: accountPayload.password }),
        });
        expect(loginResponse.status).toBe(200);
        const loggedIn = (await loginResponse.json()) as typeof registered;
        expect(loggedIn.user.id).toBe(registered.user.id);

        const currentAccountResponse = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { authorization: `Bearer ${loggedIn.token}` },
        });
        expect(currentAccountResponse.status).toBe(200);
        const currentAccount = (await currentAccountResponse.json()) as {
          userId: string;
          profile: { address: string | null };
        };
        expect(currentAccount.userId).toBe(registered.user.id);
        expect(currentAccount.profile.address).toBe(accountPayload.address);

        const secondAccountResponse = await fetch(`${baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...accountPayload,
            name: "CI Account Two",
            email: `ci-account-${crypto.randomUUID()}@twiggy.test`,
            allergens: [],
          }),
        });
        expect(secondAccountResponse.status).toBe(201);
        const secondAccount = (await secondAccountResponse.json()) as typeof registered;
        expect(secondAccount.user.id).not.toBe(registered.user.id);

        const firstAccountCart = await fetch(`${baseUrl}/api/cart`, {
          headers: { authorization: `Bearer ${loggedIn.token}` },
        });
        const secondAccountCart = await fetch(`${baseUrl}/api/cart`, {
          headers: { authorization: `Bearer ${secondAccount.token}` },
        });
        expect(firstAccountCart.status).toBe(200);
        expect(secondAccountCart.status).toBe(200);
        const firstCartBody = (await firstAccountCart.json()) as { cartId: string; userId: string };
        const secondCartBody = (await secondAccountCart.json()) as { cartId: string; userId: string };
        expect(firstCartBody.userId).toBe(registered.user.id);
        expect(secondCartBody.userId).toBe(secondAccount.user.id);
        expect(secondCartBody.cartId).not.toBe(firstCartBody.cartId);

        // Use the saved profile address as the default order destination.
        const addedDish = await fetch(`${baseUrl}/api/cart/items`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${loggedIn.token}`,
          },
          body: JSON.stringify({ dishId: "D0001", quantity: 1 }),
        });
        expect(addedDish.status).toBe(200);
        const accountPreviewResponse = await fetch(`${baseUrl}/api/orders/preview`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${loggedIn.token}`,
          },
          body: JSON.stringify({}),
        });
        expect(accountPreviewResponse.status).toBe(201);
        const accountPreview = (await accountPreviewResponse.json()) as {
          confirmationId: string;
          deliveryAddress: string | null;
        };
        expect(accountPreview.deliveryAddress).toBe(accountPayload.address);
        const accountOrderResponse = await fetch(`${baseUrl}/api/orders`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${loggedIn.token}`,
          },
          body: JSON.stringify({
            confirmationId: accountPreview.confirmationId,
            idempotencyKey: `account-address-${crypto.randomUUID()}`,
          }),
        });
        expect(accountOrderResponse.status).toBe(201);
        const accountOrder = (await accountOrderResponse.json()) as {
          order: { deliveryAddress: string | null };
        };
        expect(accountOrder.order.deliveryAddress).toBe(accountPayload.address);
        const logoutResponse = await fetch(`${baseUrl}/api/auth/logout`, {
          method: "POST",
          headers: { authorization: `Bearer ${loggedIn.token}` },
        });
        expect(logoutResponse.status).toBe(204);
        const revokedSessionRequest = await fetch(`${baseUrl}/api/cart`, {
          headers: { authorization: `Bearer ${loggedIn.token}` },
        });
        expect(revokedSessionRequest.status).toBe(401);
        const otherAccountStillValid = await fetch(`${baseUrl}/api/cart`, {
          headers: { authorization: `Bearer ${secondAccount.token}` },
        });
        expect(otherAccountStillValid.status).toBe(200);
      } finally {
        if (secondTransport) await secondTransport.terminateSession();
        await transport.terminateSession();
        if (secondClient) await secondClient.close();
        await client.close();
      }
    });
  },
);
