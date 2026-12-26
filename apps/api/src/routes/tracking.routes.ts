import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireAuth } from "../plugins/auth.js";
import { orderIdParamsSchema } from "../schemas/rest.schemas.js";
import type { OrderService } from "../services/index.js";

const TRACKING_POLL_MS = 1_000;
const TRACKING_MAX_DURATION_MS = 45_000;

function writeEvent(reply: { write: (chunk: string) => boolean; writableEnded?: boolean; destroyed?: boolean }, event: string, data: unknown) {
  if (reply.writableEnded || reply.destroyed) return false;
  reply.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  return true;
}

/**
 * Authenticated SSE order tracking. Every update is fetched through OrderService,
 * which scopes the query to the verified bearer-token user and advances the simulator.
 */
export function registerTrackingRoutes(
  app: FastifyInstance,
  orderService: OrderService,
  bearerAuth: preHandlerHookHandler,
): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.route({
    method: "GET",
    url: "/api/orders/:id/stream",
    preHandler: bearerAuth,
    schema: { params: orderIdParamsSchema },
    handler: async (request, reply) => {
      const auth = requireAuth(request);
      const orderId = request.params.id;

      // Validate ownership before hijacking the HTTP response.
      let current = await orderService.trackOrder(auth, orderId);
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": request.headers.origin ?? "*",
        "Access-Control-Allow-Credentials": "true",
      });
      raw.flushHeaders?.();

      let closed = false;
      const onClose = () => {
        closed = true;
      };
      raw.once("close", onClose);

      const startedAt = Date.now();
      let lastStatus = "";
      let lastEventCount = -1;

      try {
        while (!closed && Date.now() - startedAt <= TRACKING_MAX_DURATION_MS) {
          const eventCount = current.events.length;
          if (current.status !== lastStatus || eventCount !== lastEventCount) {
            if (!writeEvent(raw, "order_update", {
              type: "order_update",
              order: current,
              emittedAt: new Date().toISOString(),
            })) break;
            lastStatus = current.status;
            lastEventCount = eventCount;
          }

          if (current.status === "DELIVERED" || current.status === "CANCELLED") break;

          await new Promise((resolve) => setTimeout(resolve, TRACKING_POLL_MS));
          if (closed) break;
          current = await orderService.trackOrder(auth, orderId);
        }

        if (!closed) {
          writeEvent(raw, "order_stream_complete", {
            type: "order_stream_complete",
            orderId,
            finalStatus: current.status,
          });
        }
      } catch {
        if (!closed) {
          writeEvent(raw, "order_stream_error", {
            type: "order_stream_error",
            code: "TRACKING_FAILED",
            message: "Live tracking was interrupted. Refresh the order to get its latest status.",
          });
        }
      } finally {
        raw.off("close", onClose);
        if (!raw.writableEnded && !raw.destroyed) raw.end();
      }
    },
  });
}
