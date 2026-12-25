/**
 * Provider-independent LLM & conversation contracts for Twiggy Genie.
 * Decouples the secure tool-calling orchestrator from any specific AI vendor.
 */

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type ConversationMessage =
  | {
      role: "user";
      text: string;
    }
  | {
      role: "assistant";
      text: string;
      toolCalls?: ToolCallRequest[];
    }
  | {
      role: "tool";
      toolCallId: string;
      toolName: string;
      result: unknown;
      isError: boolean;
    };

export interface ToolDeclaration {
  name: string;
  description: string;
  parametersJsonSchema: Record<string, unknown>;
}

export interface LlmGenerateInput {
  systemInstruction: string;
  messages: ConversationMessage[];
  tools: ToolDeclaration[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LlmTokenUsage {
  /** Billable prompt tokens; cached input tokens are a subset of this count. */
  inputTokens: number;
  /** Billable generated response tokens, excluding thought tokens. */
  outputTokens: number;
  /** Gemini reasoning/thought tokens, billed at output rates. */
  thoughtTokens: number;
  /** Cached prompt tokens, included in inputTokens. */
  cachedInputTokens: number;
}

export interface LlmGenerateOutput {
  text: string | null;
  toolCalls: ToolCallRequest[];
  finishReason?: string;
  usage?: LlmTokenUsage;
}

export type LlmStreamChunk =
  | { type: "text_delta"; delta: string }
  | { type: "tool_call"; toolCall: ToolCallRequest }
  | { type: "done"; finishReason?: string; usage?: LlmTokenUsage };

export interface LlmProvider {
  readonly name: string;
  generate(input: LlmGenerateInput): Promise<LlmGenerateOutput>;
  generateStream?(input: LlmGenerateInput): AsyncIterable<LlmStreamChunk>;
}

/** Typed Server-Sent Events emitted by AgentOrchestrator.runTurnStream & POST /api/chat. */
export type ChatStreamEvent =
  | { type: "message_start"; timestamp: string }
  | { type: "text_delta"; delta: string }
  | {
      type: "tool_start";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool_result";
      toolCallId: string;
      toolName: string;
      summary: Record<string, unknown>;
      durationMs: number;
    }
  | {
      type: "tool_error";
      toolCallId: string;
      toolName: string;
      errorCode: string;
      message: string;
      durationMs: number;
    }
  | {
      type: "message_complete";
      reply: string;
      iterations: number;
      iterationsExhausted: boolean;
      usage?: LlmTokenUsage;
    }
  | { type: "error"; code: string; message: string };

export type LlmProviderErrorCode =
  | "MISSING_API_KEY"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "MODEL_UNAVAILABLE"
  | "PROVIDER_ERROR";

export class LlmProviderError extends Error {
  public readonly code: LlmProviderErrorCode;
  public readonly provider: string;
  public readonly retryable: boolean;

  constructor(
    code: LlmProviderErrorCode,
    message: string,
    provider: string,
    retryable = false,
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.code = code;
    this.provider = provider;
    this.retryable = retryable;
  }
}

export function isLlmProviderError(err: unknown): err is LlmProviderError {
  return err instanceof LlmProviderError;
}
