import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { accountLoginSchema, accountRegistrationSchema } from "@twiggy/shared";
import { requireAuth } from "../plugins/auth.js";
import type { AuthService } from "../services/index.js";

/** Customer account endpoints. Eval token issuance remains separate and unchanged. */
export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: "/api/auth/register",
    schema: { body: accountRegistrationSchema },
    handler: async (request, reply) => {
      const session = await authService.registerAccount(request.body);
      reply.code(201).send(session);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/auth/login",
    schema: { body: accountLoginSchema },
    handler: async (request) => authService.loginAccount(request.body),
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
