import type { IncomingMessage, ServerResponse } from "node:http";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { apiEnvSchema, type ApiEnv } from "@twiggy/shared";
import type { PrismaClient } from "@twiggy/db";
import type { LlmProvider } from "./ai/index.js";
import { registerMcpRoutes } from "./mcp/index.js";
import { createBearerAuthHook } from "./plugins/auth.js";
import { isCorsOriginAllowed } from "./plugins/cors.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import { registerAuthRoutes } from "./routes/auth.routes.js";
import { registerCartRoutes } from "./routes/cart.routes.js";
import { registerCatalogRoutes } from "./routes/catalog.routes.js";
import { registerChatRoutes } from "./routes/chat.routes.js";
import { registerEvalRoutes } from "./routes/eval.routes.js";
import { registerOrderRoutes } from "./routes/order.routes.js";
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
      callback(null, isCorsOriginAllowed(origin, env.CORS_ORIGIN));
    },
    credentials: true,
    // @fastify/cors defaults to GET,HEAD,POST, which blocks PATCH/DELETE preflights
    // for cart quantity updates, item removal, cart clear, and location updates.
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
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
    phase: "4B",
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
    corsOrigin: env.CORS_ORIGIN,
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

// Vercel's Node.js runtime loads this file as a serverless function entrypoint.
// It requires a default handler export; a named Fastify factory alone is not runnable.
let serverlessAppPromise:
  | Promise<{ app: ReturnType<typeof buildServer>["app"] }>
  | undefined;

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  // Wrap Fastify in an object: Fastify instances are thenable, so returning one
  // directly from Promise.then() makes JavaScript await its ready lifecycle.
  const initialized = await (serverlessAppPromise ??= import("@twiggy/db").then(
    ({ prisma }) => ({ app: buildServer({ db: prisma }).app }),
  ));

  await initialized.app.ready();
  initialized.app.server.emit("request", request, response);
}

// Local development keeps the normal long-lived Fastify listener. Vercel invokes
// the default serverless handler above and must never open its own listening port.
const isMain =
  process.env.VERCEL !== "1" &&
  (process.argv[1]?.endsWith("server.js") || process.argv[1]?.endsWith("server.ts"));
if (isMain) {
  import("@twiggy/db")
    .then(({ prisma }) => {
      const { app, env } = buildServer({ db: prisma });
      return app.listen({ port: env.API_PORT, host: env.API_HOST }).then((address) => {
        app.log.info(`Twiggy API listening at ${address}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start Twiggy API:", err);
      process.exit(1);
    });
}
