import { describe, expect, it } from "vitest";
import { parseSseBuffer } from "../src/lib/sse";

describe("parseSseBuffer", () => {
  it("parses complete SSE events and preserves incomplete trailing buffer", () => {
    const chunk =
      'event: message_start\ndata: {"type":"message_start","timestamp":"2026-12-22T00:00:00Z"}\n\n' +
      'event: text_delta\ndata: {"type":"text_delta","delta":"Hello "}\n\n' +
      'event: text_delta\ndata: {"type":"text_delta","delta":"wor';

    const { events, remainder } = parseSseBuffer(chunk);
    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe("message_start");
    expect(events[1]).toEqual({ type: "text_delta", delta: "Hello " });
    expect(remainder).toContain("wor");
  });

  it("handles CRLF line endings cleanly", () => {
    const chunk =
      'event: message_complete\r\ndata: {"type":"message_complete","reply":"Done","iterations":1,"iterationsExhausted":false}\r\n\r\n';
    const { events, remainder } = parseSseBuffer(chunk);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("message_complete");
    expect(remainder).toBe("");
  });
});
