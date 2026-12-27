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
import { isCorsOriginAllowed } from "../plugins/cors.js";

export function registerOrderRoutes(
  app: FastifyInstance,
  orderService: OrderService,
  bearerAuth: preHandlerHookHandler,
  configuredCorsOrigin: string,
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

  // This read is always scoped to the authenticated account by OrderService.
  // Register the static path before /:id so "preferences" is never treated as an order ID.
  typed.route({
    method: "GET",
    url: "/api/orders/preferences",
    preHandler: bearerAuth,
    handler: async (request) => {
      const auth = requireAuth(request);
      return orderService.getPreferenceMemory(auth);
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
    method: "GET",
    url: "/api/orders/:id/stream",
    preHandler: bearerAuth,
    schema: { params: orderIdParamsSchema },
    handler: async (request, reply) => {
      const auth = requireAuth(request);
      const orderId = request.params.id;
      // Verify ownership before hijacking so unknown/cross-user IDs keep normal API errors.
      const first = await orderService.trackOrder(auth, orderId);
      reply.hijack();

      const rawRes = reply.raw;
      const origin = request.headers.origin;
      rawRes.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...(origin && isCorsOriginAllowed(origin, configuredCorsOrigin)
          ? {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Credentials": "true",
              Vary: "Origin",
            }
          : {}),
      });
      rawRes.flushHeaders?.();

      let closed = false;
      let polling = false;
      let lastStatus: string | null = null;
      const writeStatus = (order: Awaited<ReturnType<typeof orderService.trackOrder>>) => {
        if (closed || rawRes.writableEnded || rawRes.destroyed || order.status === lastStatus) return;
        lastStatus = order.status;
        rawRes.write(`event: order_status\ndata: ${JSON.stringify({
          orderId: order.id,
          status: order.status,
          etaMinutes: order.etaMinutes,
          events: order.events,
          updatedAt: order.updatedAt,
        })}\n\n`);
      };

      const finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(interval);
        clearTimeout(maxDuration);
        request.raw.off("aborted", onClose);
        rawRes.off("close", onClose);
        if (!rawRes.writableEnded && !rawRes.destroyed) rawRes.end();
      };
      const onClose = () => finish();

      // Status changes are read from the authenticated order record, never from model output.
      const interval = setInterval(async () => {
        if (closed || polling) return;
        polling = true;
        try {
          const current = await orderService.trackOrder(auth, orderId);
          writeStatus(current);
          if (current.status === "DELIVERED" || current.status === "CANCELLED") finish();
        } catch {
          if (!closed && !rawRes.writableEnded && !rawRes.destroyed) {
            rawRes.write(`event: tracking_error\ndata: ${JSON.stringify({
              code: "TRACKING_UNAVAILABLE",
              message: "Live tracking temporarily disconnected. Reopen the order to refresh its status.",
            })}\n\n`);
          }
          finish();
        } finally {
          polling = false;
        }
      }, 3_000);

      // Keep each connection below Vercel's function duration ceiling; the client reconnects.
      const maxDuration = setTimeout(finish, 270_000);
      interval.unref?.();
      maxDuration.unref?.();
      request.raw.once("aborted", onClose);
      rawRes.once("close", onClose);
      writeStatus(first);
      if (first.status === "DELIVERED" || first.status === "CANCELLED") finish();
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
