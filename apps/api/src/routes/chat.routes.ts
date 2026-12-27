import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  AgentOrchestrator,
  GeminiProvider,
  isLlmProviderError,
  type ConversationMessage,
  type LlmProvider,
} from "../ai/index.js";
import { requireAuth } from "../plugins/auth.js";
import { isCorsOriginAllowed } from "../plugins/cors.js";
import type { CartService, CatalogService, OrderService } from "../services/index.js";

const CHAT_BODY_LIMIT_BYTES = 262_144; // 256 KiB
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const MAX_CHAT_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4_000;

/**
 * Strict request schema for POST /api/chat.
 * - Accepts ONLY `user` and `assistant` roles (rejects forged `tool` or `system` messages).
 * - Uses `.strict()` to reject spoofed `userId`, `auth`, `highValueApproved`, or `approvalToken`.
 * - Requires the final message to come from the user.
 */
export const chatRequestSchema = z
  .object({
    messages: z
      .array(
        z
          .object({
            role: z.enum(["user", "assistant"]),
            content: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_CHAT_MESSAGES)
      .refine((msgs) => msgs[msgs.length - 1]?.role === "user", {
        message: "The last message must have role 'user'.",
      }),
  })
  .strict();

export interface ChatRouteDependencies {
  catalogService: CatalogService;
  cartService: CartService;
  orderService: OrderService;
  bearerAuth: preHandlerHookHandler;
  corsOrigin: string;
  /** Optional injected provider for isolated tests; defaults lazily to GeminiProvider. */
  llmProvider?: LlmProvider;
  maxIterations?: number;
  requestTimeoutMs?: number;
  rateLimitMaxRequests?: number;
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Accept only a short, standalone affirmative as a checkout confirmation. */
function isExplicitCheckoutAffirmative(value: string): boolean {
  return /^(?:yes|yes please|yes, please|yep|yeah|confirm|confirm order|place it|place the order|go ahead|proceed)[.!]*$/i.test(
    value.trim(),
  );
}

export function registerChatRoutes(app: FastifyInstance, deps: ChatRouteDependencies): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const rateBuckets = new Map<string, number[]>();
  const maxRequests = deps.rateLimitMaxRequests ?? RATE_LIMIT_MAX_REQUESTS;

  const checkRateLimit = (userId: string): boolean => {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const timestamps = (rateBuckets.get(userId) ?? []).filter((t) => t > cutoff);
    if (timestamps.length >= maxRequests) {
      rateBuckets.set(userId, timestamps);
      return false;
    }
    timestamps.push(now);
    rateBuckets.set(userId, timestamps);
    return true;
  };

  typed.route({
    method: "POST",
    url: "/api/chat",
    preHandler: deps.bearerAuth,
    bodyLimit: CHAT_BODY_LIMIT_BYTES,
    schema: {
      body: chatRequestSchema,
    },
    handler: async (request, reply) => {
      const auth = requireAuth(request);

      if (!checkRateLimit(auth.userId)) {
        reply.code(429).send({
          error: {
            code: "RATE_LIMITED",
            message: "Too many chat requests. Please wait a minute and retry.",
          },
        });
        return;
      }

      let provider: LlmProvider;
      try {
        provider = deps.llmProvider ?? new GeminiProvider();
      } catch (err) {
        if (isLlmProviderError(err)) {
          reply.code(503).send({
            error: {
              code: err.code,
              message: err.message,
            },
          });
          return;
        }
        throw err;
      }

      const orchestrator = new AgentOrchestrator({
        provider,
        catalogService: deps.catalogService,
        cartService: deps.cartService,
        orderService: deps.orderService,
        maxIterations: deps.maxIterations ?? 5,
        requestTimeoutMs: deps.requestTimeoutMs ?? 50_000,
      });

      const incoming = request.body.messages;
      const lastUserMessage = incoming[incoming.length - 1]!.content;
      const history: ConversationMessage[] = incoming.slice(0, -1).map((m) => ({
        role: m.role,
        text: m.content,
      }));

      // A separate affirmative can only confirm a preview that the server previously
      // marked as shown for this user's unchanged, unexpired cart.
      let confirmedOrderConfirmationId: string | undefined;
      let approvedConfirmationTokens: Record<string, string> | undefined;
      if (isExplicitCheckoutAffirmative(lastUserMessage)) {
        const pendingId = await deps.orderService.getLatestPendingConfirmationId(auth);
        if (pendingId) {
          confirmedOrderConfirmationId = pendingId;
          const authorization = await deps.orderService.getChatConfirmationAuthorization(auth, pendingId);
          if (authorization) approvedConfirmationTokens = { [pendingId]: authorization };
        }
      }

      // Begin SSE response ONLY after authentication, validation, rate limit, provider init and
      // server-side checkout confirmation resolution succeed.
      reply.hijack();
      const rawRes = reply.raw;
      const sseHeaders: Record<string, string> = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      };
      const requestOrigin = request.headers.origin;
      if (requestOrigin && isCorsOriginAllowed(requestOrigin, deps.corsOrigin)) {
        sseHeaders["Access-Control-Allow-Origin"] = requestOrigin;
        sseHeaders["Access-Control-Allow-Credentials"] = "true";
        sseHeaders.Vary = "Origin";
      }
      rawRes.writeHead(200, sseHeaders);
      if (typeof rawRes.flushHeaders === "function") {
        rawRes.flushHeaders();
      }

      const abortController = new AbortController();
      let closed = false;

      const onClose = () => {
        closed = true;
        if (!abortController.signal.aborted) {
          abortController.abort();
        }
      };

      request.raw.once("close", onClose);
      rawRes.once("close", onClose);

      const safeWrite = (eventType: string, payload: unknown): boolean => {
        if (closed || rawRes.writableEnded || rawRes.destroyed) {
          return false;
        }
        rawRes.write(formatSseEvent(eventType, payload));
        return true;
      };

      try {
        let previewConfirmationIdToMark: string | null = null;
        for await (const event of orchestrator.runTurnStream(
          auth,
          {
            userMessage: lastUserMessage,
            history,
            ...(confirmedOrderConfirmationId ? { confirmedOrderConfirmationId } : {}),
            ...(approvedConfirmationTokens ? { approvedConfirmationTokens } : {}),
          },
          { signal: abortController.signal },
        )) {
          if (event.type === "tool_result" && event.toolName === "preview_order") {
            const candidate = event.summary.confirmationId;
            previewConfirmationIdToMark = typeof candidate === "string" ? candidate : null;
          }
          if (!safeWrite(event.type, event)) {
            break;
          }
          if (
            event.type === "message_complete" &&
            previewConfirmationIdToMark &&
            event.reply.includes(previewConfirmationIdToMark) &&
            /\\b(?:yes|confirm)\\b/i.test(event.reply)
          ) {
            // Persist only after the client-facing preview and affirmative prompt were emitted.
            await deps.orderService.markPreviewPrompted(auth, previewConfirmationIdToMark).catch(() => false);
            previewConfirmationIdToMark = null;
          }
        }
      } catch {
        safeWrite("error", {
          type: "error",
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred during streaming.",
        });
      } finally {
        request.raw.off("close", onClose);
        rawRes.off("close", onClose);
        if (!rawRes.writableEnded && !rawRes.destroyed) {
          rawRes.end();
        }
      }
    },
  });
}
