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
import type { CartService, CatalogService, OrderService } from "../services/index.js";
import { isAllowedBrowserOrigin } from "../utils/cors.js";

const CHAT_BODY_LIMIT_BYTES = 262_144; // 256 KiB
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const MAX_CHAT_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4_000;
const CHAT_REQUEST_TIMEOUT_MS = 180_000;
const CHAT_FIRST_CHUNK_TIMEOUT_MS = 25_000;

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
  /** Optional injected provider for isolated tests; defaults lazily to GeminiProvider. */
  llmProvider?: LlmProvider;
  maxIterations?: number;
  rateLimitMaxRequests?: number;
  configuredCorsOrigin: string;
}

function isExplicitAffirmative(message: string): boolean {
  return /^(?:yes|yes please|confirm|confirm order|place it|go ahead|proceed|do it|i confirm|please place(?: the order)?)\s*[.!]*$/i.test(
    message.trim(),
  );
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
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
        provider = deps.llmProvider ?? new GeminiProvider({
          defaultTimeoutMs: CHAT_REQUEST_TIMEOUT_MS,
          firstChunkTimeoutMs: CHAT_FIRST_CHUNK_TIMEOUT_MS,
        });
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
        maxIterations: deps.maxIterations ?? 6,
        requestTimeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        requireExplicitUserConfirmation: true,
      });

      const incoming = request.body.messages;
      const lastUserMessage = incoming[incoming.length - 1]!.content;
      const confirmedOrderConfirmationId = isExplicitAffirmative(lastUserMessage)
        ? await deps.orderService.getLatestPendingConfirmationId(auth)
        : undefined;
      // High-value approval is derived only from the server-side hash written by the
      // explicit CartPanel approval action. A client/model token or boolean is never read.
      const approvedHighValueToken = confirmedOrderConfirmationId
        ? await deps.orderService.getApprovedHighValueToken(auth, confirmedOrderConfirmationId)
        : null;
      const approvedConfirmationTokens =
        confirmedOrderConfirmationId && approvedHighValueToken
          ? { [confirmedOrderConfirmationId]: approvedHighValueToken }
          : undefined;
      const history: ConversationMessage[] = incoming.slice(0, -1).map((m) => ({
        role: m.role,
        text: m.content,
      }));

      // Begin SSE response ONLY after authentication, validation, rate limit, and provider init succeed.
      reply.hijack();
      const rawRes = reply.raw;
      rawRes.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...(isAllowedBrowserOrigin(request.headers.origin, deps.configuredCorsOrigin)
          ? {
              "Access-Control-Allow-Origin": request.headers.origin!,
              "Access-Control-Allow-Credentials": "true",
              Vary: "Origin",
            }
          : {}),
      });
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

      request.raw.once("aborted", onClose);
      rawRes.once("close", onClose);

      const safeWrite = (eventType: string, payload: unknown): boolean => {
        if (closed || rawRes.writableEnded || rawRes.destroyed) {
          return false;
        }
        rawRes.write(formatSseEvent(eventType, payload));
        return true;
      };

      try {
        for await (const event of orchestrator.runTurnStream(
          auth,
          {
            userMessage: lastUserMessage,
            history,
            confirmedOrderConfirmationId: confirmedOrderConfirmationId ?? undefined,
            approvedConfirmationTokens,
          },
          { signal: abortController.signal },
        )) {
          if (!safeWrite(event.type, event)) {
            break;
          }
        }
      } catch {
        safeWrite("error", {
          type: "error",
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred during streaming.",
        });
      } finally {
        request.raw.off("aborted", onClose);
        rawRes.off("close", onClose);
        if (!rawRes.writableEnded && !rawRes.destroyed) {
          rawRes.end();
        }
      }
    },
  });
}
