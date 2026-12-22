import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { evalTokenRequestSchema, evalTokenResponseSchema } from "@twiggy/shared";
import type { AuthService } from "../services/index.js";

/**
 * Critical evaluation endpoint:
 *   POST /api/eval/token
 * Creates a fresh isolated eval user + hashed Bearer token.
 * Returns the raw token ONCE; never logs tokens or exposes hashes.
 */
export function registerEvalRoutes(app: FastifyInstance, authService: AuthService): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: "/api/eval/token",
    schema: {
      body: evalTokenRequestSchema,
      response: {
        201: evalTokenResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const created = await authService.createEvalUserAndToken(request.body);
      reply.code(201).send({ token: created.token });
    },
  });
}
