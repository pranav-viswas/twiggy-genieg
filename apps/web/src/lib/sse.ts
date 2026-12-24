/**
 * Client-side types matching the exact Phase 4B SSE contract in `apps/api/CHAT_API.md`.
 */
export type ChatSseEvent =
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
      usage?: {
        inputTokens: number;
        outputTokens: number;
        thoughtTokens: number;
        cachedInputTokens: number;
      };
    }
  | { type: "error"; code: string; message: string };

/**
 * Parses complete SSE frames from a buffered text chunk and returns remaining incomplete bytes.
 */
export function parseSseBuffer(buffer: string): {
  events: ChatSseEvent[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: ChatSseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLine = block
      .split("\n")
      .find((line) => line.startsWith("data: "));
    if (!dataLine) continue;
    try {
      const parsed = JSON.parse(dataLine.slice("data: ".length)) as ChatSseEvent;
      if (parsed && typeof parsed === "object" && "type" in parsed) {
        events.push(parsed);
      }
    } catch {
      // Skip malformed partial JSON frames safely.
    }
  }

  return { events, remainder };
}
