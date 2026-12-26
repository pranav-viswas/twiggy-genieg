import { GoogleGenAI, type Content, type FunctionCall, type Part } from "@google/genai";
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
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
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
        systemInstruction?: string;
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
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
    }>;
    generateContentStream?(params: {
      model: string;
      contents: Content[];
      config?: {
        systemInstruction?: string;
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

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_TIMEOUT_MS = 30_000;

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

function mapProviderError(err: unknown, providerName: string): LlmProviderError {
  if (err instanceof LlmProviderError) return err;

  const status =
    typeof err === "object" && err !== null && "status" in err
      ? (err as { status?: unknown }).status
      : undefined;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (status === 429 || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
    return new LlmProviderError(
      "RATE_LIMITED",
      "Gemini rate limit exceeded. Please retry shortly.",
      providerName,
      true,
    );
  }
  if (status === 404 || lower.includes("model not found") || lower.includes("not supported")) {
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

function normalizeUsage(value: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
} | undefined): LlmTokenUsage | undefined {
  if (!value) return undefined;
  const promptTokens = Number(value.promptTokenCount ?? 0);
  const completionTokens = Number(value.candidatesTokenCount ?? 0);
  const totalTokens = Number(value.totalTokenCount ?? promptTokens + completionTokens);
  if (![promptTokens, completionTokens, totalTokens].every(Number.isFinite)) return undefined;
  return { promptTokens, completionTokens, totalTokens };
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
        usage: normalizeUsage(response.usageMetadata),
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

    if (input.signal?.aborted) return;

    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const contents = toGeminiContents(input.messages);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let abortHandler: (() => void) | undefined;
    let iterator: AsyncIterator<GeminiStreamChunkLike> | undefined;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        reject(
          new LlmProviderError(
            "TIMEOUT",
            "Gemini stream timed out after " + timeoutMs + "ms.",
            this.name,
            true,
          ),
        );
      }, timeoutMs);
    });

    const abortPromise: Promise<never> = input.signal
      ? new Promise<never>((_resolve, reject) => {
          abortHandler = () => reject(new Error("Gemini request aborted."));
          if (input.signal?.aborted) {
            abortHandler();
          } else {
            input.signal?.addEventListener("abort", abortHandler, { once: true });
          }
        })
      : new Promise<never>(() => undefined);

    try {
      const stream = await Promise.race([
        this.client.models.generateContentStream!({
          model: this.model,
          contents,
          config: {
            systemInstruction: input.systemInstruction,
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

      iterator = stream[Symbol.asyncIterator]();
      let finishReason: string | undefined;
      let usage: LlmTokenUsage | undefined;

      while (true) {
        const next = await Promise.race([iterator.next(), timeoutPromise, abortPromise]);
        if (next.done) break;

        const chunk = next.value;
        usage = normalizeUsage(chunk.usageMetadata) ?? usage;

        const candidate = chunk.candidates?.[0];
        if (candidate?.finishReason) finishReason = candidate.finishReason;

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

      yield { type: "done", finishReason, usage };
    } catch (err) {
      if (input.signal?.aborted) return;
      throw mapProviderError(err, this.name);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (input.signal && abortHandler) {
        input.signal.removeEventListener("abort", abortHandler);
      }
      if (iterator?.return) {
        void Promise.resolve(iterator.return()).catch(() => undefined);
      }
    }
  }
}
