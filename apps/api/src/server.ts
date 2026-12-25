import Fastify, { type FastifyInstance } from "fastify";
import type { IncomingMessage, ServerResponse } from "node:http";
import cors from "@fastify/cors";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { apiEnvSchema, type ApiEnv } from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import type { LlmProvider } from "./ai/index.js";
import { registerMcpRoutes } from "./mcp/index.js";
import { createBearerAuthHook } from "./plugins/auth.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import { registerAuthRoutes } from "./routes/auth.routes.js";
import { registerCartRoutes } from "./routes/cart.routes.js";
import { registerCatalogRoutes } from "./routes/catalog.routes.js";
import { registerChatRoutes } from "./routes/chat.routes.js";
import { registerEvalRoutes } from "./routes/eval.routes.js";
import { registerOrderRoutes } from "./routes/order.routes.js";
import { isAllowedBrowserOrigin } from "./utils/cors.js";
import {
  AuthService,
  CartService,
  CatalogService,
  OrderService,
  type ClockFn,
} from "./services/index.js";

export interface BuildServerOptions {
  db: PrismaClient;
  env?: ApiEnv;
  clock?: ClockFn;
  logger?: boolean;
  /** Optional injected LLM provider for isolated chat streaming tests. */
  llmProvider?: LlmProvider;
  chatMaxIterations?: number;
}

export function buildServer(options: BuildServerOptions) {
  const env = options.env ?? apiEnvSchema.parse(process.env);
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            redact: ["req.headers.authorization", "req.headers.cookie"],
          },
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(cors, {
    origin: (origin, callback) => {
      if (isAllowedBrowserOrigin(origin, env.CORS_ORIGIN)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type", "Accept"],
    credentials: true,
    maxAge: 600,
  });

  registerErrorHandler(app);

  // Authoritative domain services (single source of truth for REST, MCP, and web app).
  const authService = new AuthService(options.db, {
    clock: options.clock,
    defaultTokenTtlHours: env.EVAL_TOKEN_TTL_HOURS,
  });
  const catalogService = new CatalogService(options.db);
  const cartService = new CartService(options.db, { clock: options.clock });
  const orderService = new OrderService(options.db, {
    approvalSecret: env.APPROVAL_SECRET,
    confirmationTtlMinutes: env.ORDER_CONFIRMATION_TTL_MINUTES,
    clock: options.clock,
  });

  const bearerAuth = createBearerAuthHook(authService);

  app.get("/health", async () => ({
    status: "ok",
    service: "twiggy-api",
    phase: "5A",
    timestamp: new Date().toISOString(),
  }));

  registerAuthRoutes(app, authService, bearerAuth);
  registerEvalRoutes(app, authService);
  registerCatalogRoutes(app, catalogService, bearerAuth);
  registerCartRoutes(app, cartService, bearerAuth);
  registerOrderRoutes(app, orderService, bearerAuth, env.CORS_ORIGIN);
  registerChatRoutes(app, {
    catalogService,
    cartService,
    orderService,
    bearerAuth,
    configuredCorsOrigin: env.CORS_ORIGIN,
    llmProvider: options.llmProvider,
    maxIterations: options.chatMaxIterations,
  });
  registerMcpRoutes(app, {
    catalogService,
    cartService,
    orderService,
    bearerAuth,
  });

  return {
    app,
    env,
    services: { authService, catalogService, cartService, orderService },
  };
}

/**
 * Vercel Node.js serverless entry point.
 *
 * Vercel invokes the default export with Node's IncomingMessage/ServerResponse.
 * Keep one Fastify instance per warm function instance so its routes, hooks and
 * MCP stateless transport can serve multiple requests without calling listen().
 */
let vercelAppPromise: Promise<FastifyInstance> | undefined;

async function getVercelApp(): Promise<FastifyInstance> {
  if (!vercelAppPromise) {
    vercelAppPromise = (async () => {
      const { prisma } = await import("@twiggy/db");
      const { app } = buildServer({ db: prisma });
      await app.ready();
      return app;
    })().catch((error) => {
      // Allow a later invocation to retry initialization after a transient failure.
      vercelAppPromise = undefined;
      throw error;
    });
  }
  return vercelAppPromise;
}

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const app = await getVercelApp();
    app.server.emit("request", request, response);
  } catch {
    if (!response.headersSent) {
      response.statusCode = 500;
      response.setHeader("content-type", "application/json; charset=utf-8");
      response.end(JSON.stringify({
        error: {
          code: "API_STARTUP_FAILED",
          message: "The API could not initialize. Please retry shortly.",
        },
      }));
    } else {
      response.destroy();
    }
  }
}

// Vercel owns the HTTP listener; never call listen() inside its function runtime.
const isVercelRuntime = process.env.VERCEL === "1";
const isMain =
  !isVercelRuntime &&
  (process.argv[1]?.endsWith("server.js") || process.argv[1]?.endsWith("server.ts"));
if (isMain) {
  import("@twiggy/db")
    .then(({ prisma }) => {
      const { app, env } = buildServer({ db: prisma });
      const port = Number.parseInt(process.env.PORT ?? String(env.API_PORT), 10);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Invalid PORT provided by the hosting runtime.");
      }
      return app.listen({ port, host: env.API_HOST }).then((address) => {
        app.log.info(`Twiggy API listening at ${address}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start Twiggy API:", err);
      process.exit(1);
    });
}
