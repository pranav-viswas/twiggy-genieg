import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAuth } from "../plugins/auth.js";
import { loginAccountSchema, registerAccountSchema, updateDeliveryLocationSchema } from "../schemas/auth.schemas.js";
import type { AuthService } from "../services/index.js";

const AUTH_RATE_WINDOW_MS = 60_000;
const AUTH_RATE_MAX_ATTEMPTS = 8;

function createRateLimiter() {
  const attempts = new Map<string, number[]>();
  return (request: FastifyRequest): boolean => {
    const now = Date.now();
    const cutoff = now - AUTH_RATE_WINDOW_MS;
    const key = request.ip;
    const recent = (attempts.get(key) ?? []).filter((time) => time > cutoff);
    if (recent.length >= AUTH_RATE_MAX_ATTEMPTS) {
      attempts.set(key, recent);
      return false;
    }
    recent.push(now);
    attempts.set(key, recent);
    return true;
  };
}

/** Personal email/password accounts; eval-token creation remains a separate evaluator API. */
export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const allowAttempt = createRateLimiter();

  typed.route({
    method: "POST",
    url: "/api/auth/register",
    schema: { body: registerAccountSchema },
    handler: async (request, reply) => {
      if (!allowAttempt(request)) {
        reply.code(429).send({
          error: { code: "RATE_LIMITED", message: "Too many account attempts. Please try again in a minute." },
        });
        return;
      }
      const session = await authService.registerAccount(request.body);
      reply.code(201).send(session);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/auth/login",
    schema: { body: loginAccountSchema },
    handler: async (request, reply) => {
      if (!allowAttempt(request)) {
        reply.code(429).send({
          error: { code: "RATE_LIMITED", message: "Too many account attempts. Please try again in a minute." },
        });
        return;
      }
      const session = await authService.loginAccount(request.body);
      reply.code(200).send(session);
    },
  });

  typed.route({
    method: "GET",
    url: "/api/auth/me",
    preHandler: bearerAuth,
    handler: async (request) => {
      const auth = requireAuth(request);
      return {
        userId: auth.userId,
        isEval: auth.isEval,
        profile: {
          diet: auth.profile.diet,
          allergens: auth.profile.allergens,
          city: auth.profile.city,
          address: auth.profile.address ?? null,
          budgetPaise: auth.profile.budgetPaise,
        },
      };
    },
  });

  typed.route({
    method: "PATCH",
    url: "/api/auth/location",
    preHandler: bearerAuth,
    schema: { body: updateDeliveryLocationSchema },
    handler: async (request) => {
      const auth = requireAuth(request);
      return authService.updateDeliveryLocation(auth, request.body);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/auth/logout",
    preHandler: bearerAuth,
    handler: async (request, reply) => {
      const auth = requireAuth(request);
      await authService.revokeToken(auth, auth.tokenId);
      reply.code(204).send();
    },
  });
}
