import type { FastifyRequest, preHandlerHookHandler } from "fastify";
import { DomainError, type AuthContext, type AuthService } from "../services/index.js";

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

/**
 * Fastify preHandler that verifies `Authorization: Bearer <token>` via AuthService
 * and populates `request.auth`. Never trusts any client-supplied userId.
 */
export function createBearerAuthHook(authService: AuthService): preHandlerHookHandler {
  return async (request: FastifyRequest) => {
    const auth = await authService.authenticateHeader(request.headers.authorization);
    request.auth = auth;
  };
}

/** Strongly typed accessor guaranteeing `request.auth` was populated by the auth hook. */
export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) {
    throw new DomainError("UNAUTHORIZED", "Authentication required.", 401);
  }
  return request.auth;
}
