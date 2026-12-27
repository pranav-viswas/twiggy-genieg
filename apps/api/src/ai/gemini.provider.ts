import { GoogleGenAI, type Content, type FunctionCall, type Part } from "@google/genai";
import {
  LlmProviderError,
  type ConversationMessage,
  type LlmGenerateInput,
  type LlmGenerateOutput,
  type LlmProvider,
  type LlmStreamChunk,
  type LlmUsage,
  type ToolCallRequest,
} from "./types.js";

export interface GeminiUsageMetadataLike {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  cachedContentTokenCount?: number;
  toolUsePromptTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiStreamChunkLike {
  text?: string;
  functionCalls?: FunctionCall[];
  usageMetadata?: GeminiUsageMetadataLike;
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
        thoughtSignature?: string;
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
        systemInstruction?: string;
        httpOptions?: { timeout?: number };
        tools?: Array<{
          functionDeclarations: Array<{
            name: string;
            description: string;
            parametersJsonSchema: Record<string, unknown>;
          }>;
        }>;
        toolConfig?: {
          functionCallingConfig?: {
            mode?: "AUTO" | "ANY" | "NONE";
            allowedFunctionNames?: string[];
          };
        };
      };
    }): Promise<{
      text?: string;
      functionCalls?: FunctionCall[];
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Part[] };
      }>;
      usageMetadata?: GeminiUsageMetadataLike;
    }>;
    generateContentStream?(params: {
      model: string;
      contents: Content[];
      config?: {
        systemInstruction?: string;
        httpOptions?: { timeout?: number };
        tools?: Array<{
          functionDeclarations: Array<{
            name: string;
            description: string;
            parametersJsonSchema: Record<string, unknown>;
          }>;
        }>;
        toolConfig?: {
          functionCallingConfig?: {
            mode?: "AUTO" | "ANY" | "NONE";
            allowedFunctionNames?: string[];
          };
        };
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

const DEFAULT_GEMINI_MODEL = "gemini-helium";
const DEFAULT_TIMEOUT_MS = 30_000;

function mapGeminiUsage(metadata?: GeminiUsageMetadataLike): LlmUsage | undefined {
  if (!metadata) return undefined;
  const promptTokens = metadata.promptTokenCount ?? 0;
  const toolPromptTokens = metadata.toolUsePromptTokenCount ?? 0;
  const outputTokens = metadata.candidatesTokenCount ?? 0;
  const thoughtsTokens = metadata.thoughtsTokenCount ?? 0;
  return {
    inputTokens: promptTokens + toolPromptTokens,
    outputTokens,
    thoughtsTokens,
    cachedInputTokens: metadata.cachedContentTokenCount ?? 0,
    totalTokens: metadata.totalTokenCount ?? promptTokens + toolPromptTokens + outputTokens + thoughtsTokens,
  };
}

type FunctionCallPartLike = {
  functionCall?: FunctionCall;
  thoughtSignature?: string;
};

/** Matches the opaque signature to the exact function call part returned by Gemini. */
function findThoughtSignature(
  call: FunctionCall,
  parts: readonly FunctionCallPartLike[] | undefined,
): string | undefined {
  const matchingPart = parts?.find((part) => {
    if (!part.functionCall) return false;
    if (call.id && part.functionCall.id) return call.id === part.functionCall.id;
    return call.name === part.functionCall.name;
  });
  return matchingPart?.thoughtSignature;
}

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
          // Gemini's FunctionResponse contract uses an explicit output or error member.
          // See https://googleapis.github.io/js-genai/release_docs/classes/types.FunctionResponse.html
          response: msg.isError ? { error: msg.result } : { output: msg.result },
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
          ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {}),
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

function mapProviderError(err: unknown, providerName: string): LlmProviderError {
  if (err instanceof LlmProviderError) return err;

  const errorRecord =
    typeof err === "object" && err !== null ? (err as Record<string, unknown>) : {};
  const statusValue = errorRecord.status ?? errorRecord.statusCode;
  const statusFromField =
    typeof statusValue === "number"
      ? statusValue
      : typeof statusValue === "string" && /^\d{3}$/.test(statusValue)
        ? Number(statusValue)
        : undefined;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();
  const messageStatus = lower.match(/\b(400|401|403|404|408|413|429|500|502|503|504)\b/);
  const httpStatus = statusFromField ?? (messageStatus ? Number(messageStatus[1]) : undefined);
  const errorCode = typeof errorRecord.code === "string" ? errorRecord.code.toLowerCase() : "";

  if (
    httpStatus === 429 ||
    errorCode.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("resource_exhausted")
  ) {
    const upstreamCode =
      errorCode.includes("resource_exhausted") || lower.includes("resource_exhausted")
        ? "RESOURCE_EXHAUSTED"
        : typeof errorRecord.code === "string" && /^[A-Z0-9_]{1,64}$/i.test(errorRecord.code)
          ? errorRecord.code.toUpperCase()
          : undefined;
    return new LlmProviderError(
      "RATE_LIMITED",
      "Gemini rate limit or quota was reached. Check the Google AI Studio quota and retry later.",
      providerName,
      true,
      {
        ...(httpStatus ? { upstreamStatus: httpStatus } : {}),
        ...(upstreamCode ? { upstreamCode } : {}),
      },
    );
  }
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    errorCode.includes("permission_denied") ||
    errorCode.includes("unauthenticated") ||
    lower.includes("api key not valid") ||
    lower.includes("api_key_invalid") ||
    lower.includes("unauthenticated") ||
    lower.includes("permission_denied")
  ) {
    return new LlmProviderError(
      "AUTHENTICATION_FAILED",
      "Gemini rejected the API key or this key is not permitted to use the configured model. Check the server-side key and its Google project/API restrictions.",
      providerName,
      false,
    );
  }
  if (httpStatus === 404 || lower.includes("model not found") || lower.includes("not supported")) {
    return new LlmProviderError(
      "MODEL_UNAVAILABLE",
      "The configured Gemini model is unavailable to this API key. Check GEMINI_MODEL and model access.",
      providerName,
      false,
    );
  }
  if (
    (httpStatus === 400 || httpStatus === 413 || errorCode.includes("invalid_argument") || lower.includes("invalid_argument")) &&
    (lower.includes("thought_signature") || lower.includes("thought signature"))
  ) {
    return new LlmProviderError(
      "INVALID_REQUEST",
      "Gemini rejected the tool continuation because a required thought signature was missing or changed. The backend must preserve the original signature on the matching function-call part.",
      providerName,
      false,
    );
  }
  if (httpStatus === 400 || httpStatus === 413 || errorCode.includes("invalid_argument") || lower.includes("invalid_argument")) {
    return new LlmProviderError(
      "INVALID_REQUEST",
      "Gemini rejected the request or tool-response format. Check the Gemini tool declaration and function-response history.",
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
  if (httpStatus !== undefined && httpStatus >= 500) {
    const upstreamCode =
      typeof errorRecord.code === "string" && /^[A-Z0-9_]{1,64}$/i.test(errorRecord.code)
        ? errorRecord.code.toUpperCase()
        : undefined;
    return new LlmProviderError(
      "PROVIDER_UNAVAILABLE",
      "Gemini is temporarily unavailable. Please retry shortly.",
      providerName,
      true,
      { upstreamStatus: httpStatus, ...(upstreamCode ? { upstreamCode } : {}) },
    );
  }

  // Never include raw provider payloads, project identifiers, or keys in surfaced messages.
  return new LlmProviderError(
    "PROVIDER_ERROR",
    "Gemini provider request failed. Check the API server logs and upstream status for details.",
    providerName,
    false,
  );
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

    const requestPromise = this.client.models.generateContent({
      model: this.model,
      contents,
      config: {
        systemInstruction: input.systemInstruction,
        httpOptions: { timeout: timeoutMs },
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
        toolConfig: input.toolChoice
          ? { functionCallingConfig: { mode: input.toolChoice } }
          : undefined,
      },
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        requestPromise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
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

      const responseParts = response.candidates?.[0]?.content?.parts;
      const toolCalls: ToolCallRequest[] = (response.functionCalls ?? []).map((fc) => {
        const thoughtSignature = findThoughtSignature(fc, responseParts);
        return {
          id: fc.id?.trim() ?? "",
          name: fc.name ?? "",
          args:
            typeof fc.args === "object" && fc.args !== null && !Array.isArray(fc.args)
              ? (fc.args as Record<string, unknown>)
              : {},
          ...(thoughtSignature ? { thoughtSignature } : {}),
        };
      });

      return {
        text: response.text ?? null,
        toolCalls,
        finishReason: response.candidates?.[0]?.finishReason,
        usage: mapGeminiUsage(response.usageMetadata),
      };
    } catch (err) {
      throw mapProviderError(err, this.name);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Genuine incremental streaming via `@google/genai` 1.52.0 `models.generateContentStream`.
   * - Filters out internal thought/reasoning parts (`part.thought === true`).
   * - Preserves exact function-call IDs (omitted when Gemini omits them; no synthetic IDs).
   * - Stops cleanly on AbortSignal cancellation or timeout.
   */
  async *generateStream(input: LlmGenerateInput): AsyncGenerator<LlmStreamChunk> {
    if (input.signal?.aborted) return;

    // The Gemini Developer API (AI Studio API-key auth) supports function calling
    // through generateContent, but does not support streaming function calling.
    // Keep browser SSE/tool traces while using a normal model response for any
    // turn that declares tools. Text-only turns can still use true token streaming.
    if (input.tools.length > 0) {
      const output = await this.generate(input);
      if (input.signal?.aborted) return;
      if (output.text) yield { type: "text_delta", delta: output.text };
      for (const toolCall of output.toolCalls) {
        if (input.signal?.aborted) return;
        yield { type: "tool_call", toolCall };
      }
      yield { type: "done", finishReason: output.finishReason, usage: output.usage };
      return;
    }

    yield* this.generateStreamAttempt(input, 0);
  }

  private async *generateStreamAttempt(
    input: LlmGenerateInput,
    retryAttempt: number,
  ): AsyncGenerator<LlmStreamChunk> {
    if (!this.client.models.generateContentStream) {
      const output = await this.generate(input);
      if (output.text) {
        yield { type: "text_delta", delta: output.text };
      }
      for (const toolCall of output.toolCalls) {
        yield { type: "tool_call", toolCall };
      }
      yield { type: "done", finishReason: output.finishReason, usage: output.usage };
      return;
    }

    if (input.signal?.aborted) {
      return;
    }

    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const contents = toGeminiContents(input.messages);
    const ABORTED = Symbol("aborted");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abortHandler: (() => void) | undefined;
    let iterator: AsyncIterator<GeminiStreamChunkLike> | undefined;
    let streamFinished = false;
    let emittedOutput = false;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(
          new LlmProviderError(
            "TIMEOUT",
            `Gemini stream timed out after ${timeoutMs}ms.`,
            this.name,
            true,
          ),
        );
      }, timeoutMs);
    });

    const abortPromise = input.signal
      ? new Promise<typeof ABORTED>((resolve) => {
          if (input.signal?.aborted) {
            resolve(ABORTED);
            return;
          }
          abortHandler = () => resolve(ABORTED);
          input.signal?.addEventListener("abort", abortHandler, { once: true });
        })
      : new Promise<typeof ABORTED>(() => {});

    const waitFor = <T>(operation: Promise<T>): Promise<T | typeof ABORTED> =>
      Promise.race([operation, timeoutPromise, abortPromise]);

    try {
      const stream = await waitFor(
        this.client.models.generateContentStream({
          model: this.model,
          contents,
          config: {
            systemInstruction: input.systemInstruction,
            httpOptions: { timeout: timeoutMs },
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
            toolConfig: input.toolChoice
              ? { functionCallingConfig: { mode: input.toolChoice } }
              : undefined,
          },
        }),
      );

      if (stream === ABORTED) {
        return;
      }

      iterator = stream[Symbol.asyncIterator]();
      let finishReason: string | undefined;
      let usage: LlmUsage | undefined;

      while (true) {
        const next = await waitFor(Promise.resolve(iterator.next()));
        if (next === ABORTED) {
          return;
        }
        if (next.done) {
          streamFinished = true;
          break;
        }

        const chunk = next.value;
        if (chunk.usageMetadata) usage = mapGeminiUsage(chunk.usageMetadata);
        const candidate = chunk.candidates?.[0];
        if (candidate?.finishReason) {
          finishReason = candidate.finishReason;
        }

        const parts = candidate?.content?.parts;
        if (parts && parts.length > 0) {
          for (const part of parts) {
            if (part.thought === true) continue;
            if (typeof part.text === "string" && part.text.length > 0) {
              emittedOutput = true;
              yield { type: "text_delta", delta: part.text };
            }
            if (part.functionCall) {
              emittedOutput = true;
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
                  ...(part.thoughtSignature
                    ? { thoughtSignature: part.thoughtSignature }
                    : {}),
                },
              };
            }
          }
          continue;
        }

        if (typeof chunk.text === "string" && chunk.text.length > 0) {
          emittedOutput = true;
          yield { type: "text_delta", delta: chunk.text };
        }
        for (const fc of chunk.functionCalls ?? []) {
          emittedOutput = true;
          yield {
            type: "tool_call",
            toolCall: {
              id: fc.id?.trim() ?? "",
              name: fc.name ?? "",
              args:
                typeof fc.args === "object" && fc.args !== null && !Array.isArray(fc.args)
                  ? (fc.args as Record<string, unknown>)
                  : {},
              ...(findThoughtSignature(fc, candidate?.content?.parts)
                ? { thoughtSignature: findThoughtSignature(fc, candidate?.content?.parts) }
                : {}),
            },
          };
        }
      }

      yield { type: "done", finishReason, usage };
    } catch (err) {
      if (input.signal?.aborted) return;
      const providerError = mapProviderError(err, this.name);
      const transientServerError =
        providerError.upstreamStatus !== undefined &&
        [500, 502, 503, 504].includes(providerError.upstreamStatus);

      // Retry at most once only when Gemini failed before emitting any model output.
      // Retrying after a text delta or tool call could duplicate user-visible output or tool work.
      if (retryAttempt === 0 && !emittedOutput && transientServerError) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (!input.signal?.aborted) {
          yield* this.generateStreamAttempt(input, retryAttempt + 1);
          return;
        }
      }
      throw providerError;
    } finally {
      if (timer) clearTimeout(timer);
      if (abortHandler && input.signal) {
        input.signal.removeEventListener("abort", abortHandler);
      }
      if (!streamFinished && iterator?.return) {
        try {
          void Promise.resolve(iterator.return()).catch(() => {
            // Ignore errors while closing a timed-out or aborted upstream stream.
          });
        } catch {
          // Ignore synchronous errors while closing an upstream stream.
        }
      }
    }
  }
}