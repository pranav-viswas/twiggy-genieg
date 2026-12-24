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

function isAllowedBrowserOrigin(origin: string | undefined, configuredOrigin: string): boolean {
  if (!origin) return false;
  if (origin === configuredOrigin) return true;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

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
      // Validate ownership before hijacking the response so normal API error handling
      // is retained for unknown or cross-user order IDs.
      const first = await orderService.trackOrder(auth, orderId);
      reply.hijack();

      const rawRes = reply.raw;
      rawRes.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...(isAllowedBrowserOrigin(request.headers.origin, configuredCorsOrigin)
          ? {
              "Access-Control-Allow-Origin": request.headers.origin!,
              "Access-Control-Allow-Credentials": "true",
              Vary: "Origin",
            }
          : {}),
      });
      rawRes.flushHeaders?.();

      let closed = false;
      let lastStatus: string | null = null;
      let polling = false;
      let interval: ReturnType<typeof setInterval> | undefined;
      let maxDuration: ReturnType<typeof setTimeout> | undefined;
      const writeStatus = (order: Awaited<ReturnType<typeof orderService.trackOrder>>) => {
        if (closed || rawRes.writableEnded || rawRes.destroyed) return;
        if (order.status === lastStatus) return;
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
        if (interval) clearInterval(interval);
        if (maxDuration) clearTimeout(maxDuration);
        request.raw.off("aborted", onClose);
        rawRes.off("close", onClose);
        if (!rawRes.writableEnded && !rawRes.destroyed) rawRes.end();
      };
      const onClose = () => finish();

      request.raw.once("aborted", onClose);
      rawRes.once("close", onClose);
      writeStatus(first);

      if (first.status === "DELIVERED" || first.status === "CANCELLED") {
        finish();
        return;
      }

      interval = setInterval(async () => {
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
              message: "Live tracking temporarily disconnected. Reconnect to refresh the order.",
            })}\n\n`);
          }
          finish();
        } finally {
          polling = false;
        }
      }, 3_000);

      // Stay below the Vercel Function maximum duration and let clients reconnect.
      maxDuration = setTimeout(finish, 270_000);
      interval.unref?.();
      maxDuration.unref?.();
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
