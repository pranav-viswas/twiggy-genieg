import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAuth } from "../plugins/auth.js";
import {
  approveHighValueBodySchema,
  approveHighValueParamsSchema,
  cancelOrderBodySchema,
  orderIdParamsSchema,
  placeOrderBodySchema,
} from "../schemas/rest.schemas.js";
import type { OrderService } from "../services/index.js";

export function registerOrderRoutes(
  app: FastifyInstance,
  orderService: OrderService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "POST",
    url: "/api/orders/preview",
    preHandler: bearerAuth,
    handler: async (request, reply) => {
      const auth = requireAuth(request);
      const preview = await orderService.previewOrder(auth);
      reply.code(201).send(preview);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/orders/:confirmationId/approve-high-value",
    preHandler: bearerAuth,
    schema: {
      params: approveHighValueParamsSchema,
      body: approveHighValueBodySchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      return orderService.approveHighValueOrder(auth, {
        confirmationId: request.params.confirmationId,
        expectedCartVersion: request.body.expectedCartVersion,
        expectedTotalPaise: request.body.expectedTotalPaise,
        method: request.body.method,
      });
    },
  });

  typed.route({
    method: "POST",
    url: "/api/orders",
    preHandler: bearerAuth,
    schema: {
      body: placeOrderBodySchema,
    },
    handler: async (request, reply) => {
      const auth = requireAuth(request);
      const result = await orderService.placeOrder(auth, request.body);
      reply.code(result.replayed ? 200 : 201).send(result);
    },
  });

  typed.route({
    method: "GET",
    url: "/api/orders/:id",
    preHandler: bearerAuth,
    schema: {
      params: orderIdParamsSchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      return orderService.trackOrder(auth, request.params.id);
    },
  });

  typed.route({
    method: "POST",
    url: "/api/orders/:id/cancel",
    preHandler: bearerAuth,
    schema: {
      params: orderIdParamsSchema,
      body: cancelOrderBodySchema,
    },
    handler: async (request) => {
      const auth = requireAuth(request);
      return orderService.cancelOrder(auth, request.params.id, request.body?.reason);
    },
  });
}
