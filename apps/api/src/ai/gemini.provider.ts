import { GoogleGenAI, ThinkingLevel, type Content, type FunctionCall, type Part } from "@google/genai";
import {
  LlmProviderError,
  type ConversationMessage,
  type LlmGenerateInput,
  type LlmGenerateOutput,
  type LlmProvider,
  type LlmStreamChunk,
  type LlmTokenUsage,
  type ToolCallRequest,
} from "./types.js";

export interface GeminiStreamChunkLike {
  text?: string;
  functionCalls?: FunctionCall[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  };
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
        functionCall?: FunctionCall;
      }>;
    };
  }>;
}

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: Content[];
      config?: {
        abortSignal?: AbortSignal;
        systemInstruction?: string;
        thinkingConfig?: {
          includeThoughts?: boolean;
          thinkingLevel?: ThinkingLevel;
        };
        tools?: Array<{
          functionDeclarations: Array<{
            name: string;
            description: string;
            parametersJsonSchema: Record<string, unknown>;
          }>;
        }>;
      };
    }): Promise<{
      text?: string;
      functionCalls?: FunctionCall[];
      candidates?: Array<{ finishReason?: string }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
        cachedContentTokenCount?: number;
      };
    }>;
    generateContentStream?(params: {
      model: string;
      contents: Content[];
      config?: {
        abortSignal?: AbortSignal;
        systemInstruction?: string;
        thinkingConfig?: {
          includeThoughts?: boolean;
          thinkingLevel?: ThinkingLevel;
        };
        tools?: Array<{
          functionDeclarations: Array<{
            name: string;
            description: string;
            parametersJsonSchema: Record<string, unknown>;
          }>;
        }>;
      };
    }): Promise<AsyncIterable<GeminiStreamChunkLike>>;
  };
}

export interface GeminiProviderOptions {
  apiKey?: string;
  model?: string;
  defaultTimeoutMs?: number;
  /** Optional injected SDK client for isolated unit tests (no real API key/network needed). */
  client?: GeminiClientLike;
}

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Converts provider-independent messages into Gemini `Content[]`.
 * - Groups consecutive `tool` messages from the same tool-execution turn into ONE
 *   `{ role: "user", parts: [functionResponse, ...] }` entry.
 * - Preserves exact matching `id` when present; omits `id` completely when absent
 *   (matching @google/genai 1.52.0 `FunctionCall`/`FunctionResponse` contract).
 */
export function toGeminiContents(messages: ConversationMessage[]): Content[] {
  const contents: Content[] = [];
  let pendingToolParts: Part[] = [];

  const flushToolParts = () => {
    if (pendingToolParts.length > 0) {
      contents.push({
        role: "user",
        parts: pendingToolParts,
      });
      pendingToolParts = [];
    }
  };

  for (const msg of messages) {
    if (msg.role === "tool") {
      const id = msg.toolCallId.trim();
      pendingToolParts.push({
        functionResponse: {
          ...(id ? { id } : {}),
          name: msg.toolName,
          response: {
            isError: msg.isError,
            result: msg.result,
          },
        },
      });
      continue;
    }

    flushToolParts();

    if (msg.role === "user") {
      contents.push({
        role: "user",
        parts: [{ text: msg.text }],
      });
    } else if (msg.role === "assistant") {
      const parts: Part[] = [];
      if (msg.text) parts.push({ text: msg.text });
      for (const call of msg.toolCalls ?? []) {
        const id = call.id.trim();
        parts.push({
          functionCall: {
            ...(id ? { id } : {}),
            name: call.name,
            args: call.args,
          },
        });
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
    }
  }

  flushToolParts();
  return contents;
}

function mapUsageMetadata(usage?: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  cachedContentTokenCount?: number;
}): LlmTokenUsage | undefined {
  if (!usage) return undefined;
  return {
    inputTokens: usage.promptTokenCount ?? 0,
    outputTokens: usage.candidatesTokenCount ?? 0,
    thoughtTokens: usage.thoughtsTokenCount ?? 0,
    cachedInputTokens: usage.cachedContentTokenCount ?? 0,
  };
}

function mapProviderError(err: unknown, providerName: string): LlmProviderError {
  if (err instanceof LlmProviderError) return err;

  const errorObject = typeof err === "object" && err !== null
    ? (err as { status?: unknown; statusCode?: unknown; code?: unknown })
    : undefined;
  const statusValue = errorObject?.status ?? errorObject?.statusCode;
  const status = typeof statusValue === "number" ? statusValue : Number(statusValue);
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (
    status === 503 ||
    status === 502 ||
    status === 504 ||
    lower.includes("service unavailable") ||
    lower.includes("temporarily unavailable") ||
    lower.includes("high demand") ||
    lower.includes('"status": "unavailable"') ||
    lower.includes('"status":"unavailable"')
  ) {
    return new LlmProviderError(
      "PROVIDER_UNAVAILABLE",
      "Gemini is temporarily unavailable due to high demand. Please retry shortly.",
      providerName,
      true,
    );
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
    return new LlmProviderError(
      "RATE_LIMITED",
      "Gemini rate limit exceeded. Please retry shortly.",
      providerName,
      true,
    );
  }
  if (status === 404 || lower.includes("model not found") || lower.includes("not supported") || lower.includes("not found")) {
    return new LlmProviderError(
      "MODEL_UNAVAILABLE",
      "Configured Gemini model is unavailable.",
      providerName,
      false,
    );
  }
  if (lower.includes("timeout") || lower.includes("aborted")) {
    return new LlmProviderError(
      "TIMEOUT",
      "Gemini request timed out.",
      providerName,
      true,
    );
  }

  // Never include raw provider payloads/keys in surfaced messages.
  return new LlmProviderError(
    "PROVIDER_ERROR",
    "Gemini provider request failed.",
    providerName,
    false,
  );
}

/** Logs only sanitized provider diagnostics; prompts, request bodies and credentials are never logged. */
export function sanitizeProviderErrorMessage(rawMessage: string): string {
  return rawMessage
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, "[redacted-api-key]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/([?&](?:key|api_key|token|access_token)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/(api[_-]?key|authorization|access[_-]?token)(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[redacted]")
    .replace(/https?:\/\/[^\s]+/gi, "[redacted-url]")
    .replace(/\s+/g, " ")
    .slice(0, 240);
}

/** Logs only sanitized provider diagnostics; prompts, request bodies and credentials are never logged. */
function logProviderFailure(err: unknown, model: string): void {
  if (process.env.NODE_ENV === "test") return;

  const errorObject = typeof err === "object" && err !== null
    ? (err as { name?: unknown; status?: unknown; statusCode?: unknown; code?: unknown })
    : undefined;
  const statusValue = errorObject?.status ?? errorObject?.statusCode;
  const status = typeof statusValue === "number" ? statusValue : Number(statusValue);
  const rawMessage = err instanceof Error ? err.message : String(err);

  console.error("[twiggy:gemini] provider_request_failed", {
    model,
    name: typeof errorObject?.name === "string" ? errorObject.name : (err instanceof Error ? err.name : "UnknownError"),
    status: Number.isFinite(status) ? status : null,
    code: typeof errorObject?.code === "string" || typeof errorObject?.code === "number"
      ? errorObject.code
      : null,
    message: sanitizeProviderErrorMessage(rawMessage),
  });
}
/**
 * Gemini adapter using the official `@google/genai` SDK (`ai.models.generateContent`).
 * Reads GEMINI_API_KEY and GEMINI_MODEL from options/env — never hardcoded or exposed.
 */
export class GeminiProvider implements LlmProvider {
  public readonly name = "gemini";
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly client: GeminiClientLike;

  constructor(options: GeminiProviderOptions = {}) {
    this.model = options.model?.trim() || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (options.client) {
      this.client = options.client;
      return;
    }

    const apiKey = options.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new LlmProviderError(
        "MISSING_API_KEY",
        "GEMINI_API_KEY is not configured.",
        this.name,
        false,
      );
    }

    this.client = new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike;
  }

  async generate(input: LlmGenerateInput): Promise<LlmGenerateOutput> {
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const contents = toGeminiContents(input.messages);

    const abortController = new AbortController();
    const onAbort = () => abortController.abort(input.signal?.reason);
    if (input.signal?.aborted) {
      throw new LlmProviderError("TIMEOUT", "Gemini request was cancelled.", this.name, true);
    }
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const requestPromise = this.client.models.generateContent({
      model: this.model,
      contents,
      config: {
        abortSignal: abortController.signal,
        systemInstruction: input.systemInstruction,
        thinkingConfig: {
          includeThoughts: false,
          thinkingLevel: ThinkingLevel.LOW,
        },
        tools:
          input.tools.length > 0
            ? [
                {
                  functionDeclarations: input.tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    parametersJsonSchema: tool.parametersJsonSchema,
                  })),
                },
              ]
            : undefined,
      },
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        requestPromise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            abortController.abort();
            reject(
              new LlmProviderError(
                "TIMEOUT",
                `Gemini request timed out after ${timeoutMs}ms.`,
                this.name,
                true,
              ),
            );
          }, timeoutMs);
        }),
      ]);

      const toolCalls: ToolCallRequest[] = (response.functionCalls ?? []).map((fc) => ({
        id: fc.id?.trim() ?? "",
        name: fc.name ?? "",
        args:
          typeof fc.args === "object" && fc.args !== null && !Array.isArray(fc.args)
            ? (fc.args as Record<string, unknown>)
            : {},
      }));

      return {
        text: response.text ?? null,
        toolCalls,
        finishReason: response.candidates?.[0]?.finishReason,
        usage: mapUsageMetadata(response.usageMetadata),
      };
    } catch (err) {
      logProviderFailure(err, this.model);
      throw mapProviderError(err, this.name);
    } finally {
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Genuine incremental streaming via `@google/genai` 1.52.0 `models.generateContentStream`.
   * - Filters out internal thought/reasoning parts (`part.thought === true`).
   * - Preserves exact function-call IDs (omitted when Gemini omits them; no synthetic IDs).
   * - Stops cleanly on AbortSignal cancellation or timeout.
   */
  async *generateStream(input: LlmGenerateInput): AsyncGenerator<LlmStreamChunk> {
    if (!this.client.models.generateContentStream) {
      const output = await this.generate(input);
      if (output.text) {
        yield { type: "text_delta", delta: output.text };
      }
      for (const toolCall of output.toolCalls) {
        yield { type: "tool_call", toolCall };
      }
      yield { type: "done", finishReason: output.finishReason };
      return;
    }

    if (input.signal?.aborted) {
      return;
    }

    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const contents = toGeminiContents(input.messages);
    const abortController = new AbortController();
    let timeoutError: LlmProviderError | undefined;
    let rejectTimeout: (reason?: unknown) => void = () => undefined;
    let rejectAbort: (reason?: unknown) => void = () => undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      rejectTimeout = reject;
    });
    const abortPromise = new Promise<never>((_resolve, reject) => {
      rejectAbort = reject;
    });
    const onAbort = () => {
      abortController.abort(input.signal?.reason);
      rejectAbort(input.signal?.reason ?? new Error("Gemini stream was cancelled."));
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      timeoutError = new LlmProviderError(
        "TIMEOUT",
        "Gemini stream timed out after " + timeoutMs + "ms.",
        this.name,
        true,
      );
      abortController.abort(timeoutError);
      rejectTimeout(timeoutError);
    }, timeoutMs);

    let iterator: AsyncIterator<GeminiStreamChunkLike> | undefined;
    let completed = false;
    try {
      // Retry only while the provider has not emitted any stream chunk. Once
      // generation begins, never restart it: that prevents duplicate user text
      // or repeated tool calls (including order/cart actions).
      let stream: AsyncIterable<GeminiStreamChunkLike> | undefined;
      let retryCount = 0;
      while (!stream) {
        try {
          stream = await Promise.race([
            this.client.models.generateContentStream({
              model: this.model,
              contents,
              config: {
                abortSignal: abortController.signal,
                systemInstruction: input.systemInstruction,
                thinkingConfig: {
                  includeThoughts: false,
                  thinkingLevel: ThinkingLevel.LOW,
                },
                tools:
                  input.tools.length > 0
                    ? [
                        {
                          functionDeclarations: input.tools.map((tool) => ({
                            name: tool.name,
                            description: tool.description,
                            parametersJsonSchema: tool.parametersJsonSchema,
                          })),
                        },
                      ]
                    : undefined,
              },
            }),
            timeoutPromise,
            abortPromise,
          ]);
        } catch (err) {
          if (input.signal?.aborted) return;
          if (timeoutError) throw timeoutError;

          const providerError = mapProviderError(err, this.name);
          const isTransient = providerError.code === "PROVIDER_UNAVAILABLE" ||
            providerError.code === "RATE_LIMITED";
          if (!isTransient || retryCount >= 4) {
            throw providerError;
          }

          const backoffMs = 500 * 2 ** retryCount + Math.floor(Math.random() * 250);
          retryCount += 1;
          await Promise.race([
            new Promise<void>((resolve) => setTimeout(resolve, backoffMs)),
            timeoutPromise,
            abortPromise,
          ]);
        }
      }

      iterator = stream[Symbol.asyncIterator]();
      let finishReason: string | undefined;
      let usage: LlmTokenUsage | undefined;

      while (true) {
        const next = await Promise.race([
          iterator.next(),
          timeoutPromise,
          abortPromise,
        ]);
        if (input.signal?.aborted) return;
        if (next.done) {
          completed = true;
          break;
        }

        const chunk = next.value;
        const candidate = chunk.candidates?.[0];
        const chunkUsage = mapUsageMetadata(chunk.usageMetadata);
        if (chunkUsage) usage = chunkUsage;
        if (candidate?.finishReason) {
          finishReason = candidate.finishReason;
        }

        const parts = candidate?.content?.parts;
        if (parts && parts.length > 0) {
          for (const part of parts) {
            if (part.thought === true) continue;
            if (typeof part.text === "string" && part.text.length > 0) {
              yield { type: "text_delta", delta: part.text };
            }
            if (part.functionCall) {
              yield {
                type: "tool_call",
                toolCall: {
                  id: part.functionCall.id?.trim() ?? "",
                  name: part.functionCall.name ?? "",
                  args:
                    typeof part.functionCall.args === "object" &&
                    part.functionCall.args !== null &&
                    !Array.isArray(part.functionCall.args)
                      ? (part.functionCall.args as Record<string, unknown>)
                      : {},
                },
              };
            }
          }
          continue;
        }

        if (typeof chunk.text === "string" && chunk.text.length > 0) {
          yield { type: "text_delta", delta: chunk.text };
        }
        for (const fc of chunk.functionCalls ?? []) {
          yield {
            type: "tool_call",
            toolCall: {
              id: fc.id?.trim() ?? "",
              name: fc.name ?? "",
              args:
                typeof fc.args === "object" && fc.args !== null && !Array.isArray(fc.args)
                  ? (fc.args as Record<string, unknown>)
                  : {},
            },
          };
        }
      }

      yield { type: "done", finishReason, ...(usage ? { usage } : {}) };
    } catch (err) {
      if (input.signal?.aborted) return;
      if (timeoutError) throw timeoutError;
      throw mapProviderError(err, this.name);
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      if (!completed) {
        abortController.abort();
        if (iterator?.return) {
          void Promise.resolve(iterator.return()).catch(() => undefined);
        }
      }
    }
  }

}
