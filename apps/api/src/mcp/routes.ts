import crypto from "node:crypto";
import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireAuth } from "../plugins/auth.js";
import type { AuthContext, CartService, CatalogService, OrderService } from "../services/index.js";
import { createTwiggyMcpServer } from "./tools.js";

export interface McpRouteDependencies {
  catalogService: CatalogService;
  cartService: CartService;
  orderService: OrderService;
  bearerAuth: preHandlerHookHandler;
}

interface McpSessionEntry {
  sessionId: string;
  userId: string;
  currentAuth: AuthContext;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  lastActivityAt: number;
}

const MCP_BODY_LIMIT_BYTES = 1_048_576; // 1 MiB
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

function readSessionIdHeader(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim().length > 0) {
    return value[0].trim();
  }
  return undefined;
}

function isInitializeRequest(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  if (Array.isArray(body)) {
    return body.some(
      (msg) =>
        typeof msg === "object" &&
        msg !== null &&
        (msg as { method?: unknown }).method === "initialize",
    );
  }
  return (body as { method?: unknown }).method === "initialize";
}

function isStatelessDeployment(): boolean {
  return process.env.MCP_STATELESS?.trim().toLowerCase() === "true" || process.env.VERCEL === "1";
}

/**
 * Registers remote MCP Streamable HTTP endpoints (`POST`, `GET`, `DELETE /mcp`) on Fastify.
 *
 * Security guarantees:
 * - Every HTTP request (POST, GET, DELETE) runs through `bearerAuth` first.
 * - Sessions are strictly bound to the authenticated `userId` (cross-user session ID reuse -> 403).
 * - Each request updates `entry.currentAuth` from the freshly verified Bearer token.
 * - Transports and servers are cleaned up on session close, idle expiry, and Fastify shutdown.
 */
export function registerMcpRoutes(app: FastifyInstance, deps: McpRouteDependencies): void {
  const sessions = new Map<string, McpSessionEntry>();

  const closeSession = async (sessionId: string): Promise<void> => {
    const entry = sessions.get(sessionId);
    if (!entry) return;
    sessions.delete(sessionId);
    try {
      await entry.transport.close();
    } catch {
      // Ignore double-close errors during shutdown.
    }
    try {
      await entry.server.close();
    } catch {
      // Ignore close errors during shutdown.
    }
  };

  // Periodic idle session cleanup (unref so it never blocks Node exit).
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - SESSION_IDLE_TIMEOUT_MS;
    for (const [sessionId, entry] of sessions.entries()) {
      if (entry.lastActivityAt < cutoff) {
        void closeSession(sessionId);
      }
    }
  }, CLEANUP_INTERVAL_MS);
  cleanupTimer.unref?.();

  app.addHook("onClose", async () => {
    clearInterval(cleanupTimer);
    await Promise.all([...sessions.keys()].map((id) => closeSession(id)));
  });

  app.post(
    "/mcp",
    {
      preHandler: deps.bearerAuth,
      bodyLimit: MCP_BODY_LIMIT_BYTES,
    },
    async (request, reply) => {
      const auth = requireAuth(request);

      if (isStatelessDeployment()) {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        const server = createTwiggyMcpServer({
          catalogService: deps.catalogService,
          cartService: deps.cartService,
          orderService: deps.orderService,
          getAuth: () => auth,
        });

        await server.connect(transport);
        reply.hijack();
        try {
          await transport.handleRequest(request.raw, reply.raw, request.body);
        } catch {
          if (!reply.raw.headersSent) {
            reply.raw.writeHead(500, { "content-type": "application/json" });
            reply.raw.end(
              JSON.stringify({
                jsonrpc: "2.0",
                error: { code: -32603, message: "Internal MCP transport error." },
                id: null,
              }),
            );
          }
        } finally {
          await transport.close().catch(() => undefined);
          await server.close().catch(() => undefined);
        }
        return;
      }

      const sessionId = readSessionIdHeader(request.headers["mcp-session-id"]);

      if (sessionId) {
        const existing = sessions.get(sessionId);
        if (!existing) {
          reply.code(404).send({
            jsonrpc: "2.0",
            error: { code: -32001, message: "MCP session not found." },
            id: null,
          });
          return;
        }
        if (existing.userId !== auth.userId) {
          reply.code(403).send({
            jsonrpc: "2.0",
            error: { code: -32003, message: "Session belongs to a different authenticated user." },
            id: null,
          });
          return;
        }

        existing.currentAuth = auth;
        existing.lastActivityAt = Date.now();
        reply.hijack();
        try {
          await existing.transport.handleRequest(request.raw, reply.raw, request.body);
        } catch {
          if (!reply.raw.headersSent) {
            reply.raw.writeHead(500, { "content-type": "application/json" });
            reply.raw.end(
              JSON.stringify({
                jsonrpc: "2.0",
                error: { code: -32603, message: "Internal MCP transport error." },
                id: null,
              }),
            );
          }
        }
        return;
      }

      if (!isInitializeRequest(request.body)) {
        reply.code(400).send({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Bad Request: Missing mcp-session-id header for non-initialization request.",
          },
          id: null,
        });
        return;
      }

      const sessionEntry: McpSessionEntry = { sessionId: "", userId: auth.userId, currentAuth: auth } as McpSessionEntry;

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (initializedSessionId: string) => {
          if (sessionEntry) {
            sessionEntry.sessionId = initializedSessionId;
            sessions.set(initializedSessionId, sessionEntry);
          }
        },
      });

      const server = createTwiggyMcpServer({
        catalogService: deps.catalogService,
        cartService: deps.cartService,
        orderService: deps.orderService,
        getAuth: () => sessionEntry?.currentAuth ?? auth,
      });

      Object.assign(sessionEntry, {
        server,
        transport,
        lastActivityAt: Date.now(),
      });

      transport.onclose = () => {
        if (sessionEntry && sessionEntry.sessionId) {
          sessions.delete(sessionEntry.sessionId);
        }
      };

      await server.connect(transport);

      reply.hijack();
      try {
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } catch {
        if (sessionEntry.sessionId) {
          await closeSession(sessionEntry.sessionId);
        }
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { "content-type": "application/json" });
          reply.raw.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32603, message: "Internal MCP transport error." },
              id: null,
            }),
          );
        }
      }
    },
  );

  const handleSessionMethod = async (
    request: Parameters<preHandlerHookHandler>[0],
    reply: Parameters<preHandlerHookHandler>[1],
  ) => {
    const auth = requireAuth(request);
    if (isStatelessDeployment()) {
      reply.code(405).header("Allow", "POST").send({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Stateless MCP supports POST tool requests only." },
        id: null,
      });
      return;
    }
    const sessionId = readSessionIdHeader(request.headers["mcp-session-id"]);
    if (!sessionId) {
      reply.code(400).send({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Bad Request: Missing mcp-session-id header." },
        id: null,
      });
      return;
    }

    const existing = sessions.get(sessionId);
    if (!existing) {
      reply.code(404).send({
        jsonrpc: "2.0",
        error: { code: -32001, message: "MCP session not found." },
        id: null,
      });
      return;
    }

    if (existing.userId !== auth.userId) {
      reply.code(403).send({
        jsonrpc: "2.0",
        error: { code: -32003, message: "Session belongs to a different authenticated user." },
        id: null,
      });
      return;
    }

    existing.currentAuth = auth;
    existing.lastActivityAt = Date.now();
    reply.hijack();
    try {
      await existing.transport.handleRequest(request.raw, reply.raw);
    } catch {
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { "content-type": "application/json" });
        reply.raw.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal MCP transport error." },
            id: null,
          }),
        );
      }
    }
  };

  app.get("/mcp", { preHandler: deps.bearerAuth }, handleSessionMethod);
  app.delete("/mcp", { preHandler: deps.bearerAuth }, handleSessionMethod);
}
