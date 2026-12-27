/**
 * Provider-independent LLM & conversation contracts for Twiggy Genie.
 * Decouples the secure tool-calling orchestrator from any specific AI vendor.
 */

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Opaque Gemini 3 reasoning signature; must be replayed verbatim with the matching function call part. */
  thoughtSignature?: string;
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
  /** Force tool invocation only in controlled provider diagnostics; ordinary chat uses AUTO. */
  toolChoice?: "AUTO" | "ANY";
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
}

export interface LlmGenerateOutput {
  text: string | null;
  toolCalls: ToolCallRequest[];
  finishReason?: string;
  usage?: LlmUsage;
}

export type LlmStreamChunk =
  | { type: "text_delta"; delta: string }
  | { type: "tool_call"; toolCall: ToolCallRequest }
  | { type: "done"; finishReason?: string; usage?: LlmUsage };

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
      usage?: LlmUsage;
    }
  | { type: "error"; code: string; message: string; upstreamStatus?: number; upstreamCode?: string };

export type LlmProviderErrorCode =
  | "MISSING_API_KEY"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "MODEL_UNAVAILABLE"
  | "PROVIDER_ERROR"
  | "AUTHENTICATION_FAILED"
  | "INVALID_REQUEST"
  | "PROVIDER_UNAVAILABLE";

export class LlmProviderError extends Error {
  public readonly code: LlmProviderErrorCode;
  public readonly provider: string;
  public readonly retryable: boolean;
  public readonly upstreamStatus?: number;
  public readonly upstreamCode?: string;

  constructor(
    code: LlmProviderErrorCode,
    message: string,
    provider: string,
    retryable = false,
    metadata?: { upstreamStatus?: number; upstreamCode?: string },
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.code = code;
    this.provider = provider;
    this.retryable = retryable;
    this.upstreamStatus = metadata?.upstreamStatus;
    this.upstreamCode = metadata?.upstreamCode;
  }
}

export function isLlmProviderError(err: unknown): err is LlmProviderError {
  return err instanceof LlmProviderError;
}
