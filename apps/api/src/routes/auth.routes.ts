import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAuth } from "../plugins/auth.js";
import {
  loginAccountBodySchema,
  registerAccountBodySchema,
} from "../schemas/rest.schemas.js";
import type { AuthService } from "../services/index.js";
import type { LoginAccountInput, RegisterAccountInput } from "../services/auth.service.js";

const WINDOW_MS = 60_000;
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 10;

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const attempts = new Map<string, number[]>();

  const allowAttempt = (ip: string): boolean => {
    const now = Date.now();
    const recent = (attempts.get(ip) ?? []).filter((time) => time > now - WINDOW_MS);
    if (recent.length >= MAX_AUTH_ATTEMPTS_PER_WINDOW) {
      attempts.set(ip, recent);
      return false;
    }
    recent.push(now);
    attempts.set(ip, recent);
    return true;
  };

  typed.route({
    method: "POST",
    url: "/api/auth/register",
    schema: { body: registerAccountBodySchema },
    handler: async (request, reply) => {
      if (!allowAttempt(request.ip)) {
        reply.code(429).send({
          error: {
            code: "RATE_LIMITED",
            message: "Too many sign-up or login attempts. Please wait a minute.",
          },
        });
        return;
      }

      const input = registerAccountBodySchema.parse(request.body) as RegisterAccountInput;
      const session = await authService.registerUser(input);
      reply.code(201).send(session);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/auth/login",
    schema: { body: loginAccountBodySchema },
    handler: async (request, reply) => {
      if (!allowAttempt(request.ip)) {
        reply.code(429).send({
          error: {
            code: "RATE_LIMITED",
            message: "Too many sign-up or login attempts. Please wait a minute.",
          },
        });
        return;
      }

      const input = loginAccountBodySchema.parse(request.body) as LoginAccountInput;
      const session = await authService.loginUser(input);
      reply.code(200).send(session);
    },
  });

  typed.route({
    method: "GET",
    url: "/api/profile",
    preHandler: bearerAuth,
    handler: async (request) => {
      const auth = requireAuth(request);
      return { userId: auth.userId, isEval: auth.isEval, profile: auth.profile };
    },
  });

  typed.route({
    method: "POST",
    url: "/api/auth/logout",
    preHandler: bearerAuth,
    handler: async (request) => {
      const auth = requireAuth(request);
      await authService.revokeToken(auth, auth.tokenId);
      return { success: true };
    },
  });
}
