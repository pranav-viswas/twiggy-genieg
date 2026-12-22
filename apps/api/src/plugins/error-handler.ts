import type { FastifyInstance } from "fastify";
import { isDomainError } from "../services/index.js";

/**
 * Centralized error handler producing structured JSON errors with no leaked
 * stack traces, credentials, or internal database details.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (isDomainError(error)) {
      reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      });
      return;
    }

    const fastifyErr = error as {
      statusCode?: number;
      code?: string;
      validation?: unknown;
      message?: string;
    };

    if (fastifyErr.validation || fastifyErr.statusCode === 400) {
      reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request parameters, query string, or body.",
        },
      });
      return;
    }

    request.log.error(
      { errName: error instanceof Error ? error.name : "UnknownError", statusCode: 500 },
      "Unhandled API error",
    );

    reply.code(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
      },
    });
  });
}
