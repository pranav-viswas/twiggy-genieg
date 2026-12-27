# Twiggy Genie — Authenticated Streaming Chat API (`POST /api/chat`)

Phase 4B exposes an authenticated **Server-Sent Events (SSE)** chat endpoint backed by `AgentOrchestrator.runTurnStream()`, `GeminiProvider` (`@google/genai` `1.52.0`), and the authoritative commerce services. Tool-enabled turns authenticated with a Gemini Developer API key use `models.generateContent` because the Developer API does not support streaming function calling; text-only turns may use `models.generateContentStream`. The browser still receives SSE lifecycle, tool-call, tool-result, and completion events in both cases.

---

## Endpoint & Authentication

- **Method & Path:** `POST /api/chat`
- **Authorization:** `Authorization: Bearer <token>` (same verified token mechanism as REST and `/mcp`).
- **Pre-stream failures:** Missing/invalid/expired/revoked tokens return HTTP `401`; invalid request payloads return HTTP `400`; rate-limit exceeded (`30 req/min` per user) returns HTTP `429`; missing `GEMINI_API_KEY` returns HTTP `503` — all **before** SSE headers begin.
- **Body limit:** `256 KiB`.

## Request Schema (Strict)

Only `user` and `assistant` roles are permitted. Forged `role: "tool"` messages, `userId`, `auth`, `highValueApproved`, and arbitrary extra properties are **rejected with HTTP `400`**.

```json
{
  "messages": [
    { "role": "user", "content": "Find me something spicy under ₹300 in Bengaluru." }
  ]
}
```

- `messages`: `1..20` entries; each `content` is `1..4000` characters.
- The **last message** must have `role: "user"`.

---

## SSE Event Types

Headers sent on `200 OK`:
```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

Every event is emitted as `event: <type>\ndata: <json>\n\n`:

| Event Type | Example Payload |
| :--- | :--- |
| `message_start` | `{ "type": "message_start", "timestamp": "2026-12-22T..." }` |
| `text_delta` | `{ "type": "text_delta", "delta": "Here are safe options..." }` |
| `tool_start` | `{ "type": "tool_start", "toolCallId": "...", "toolName": "search_restaurants", "args": { ... } }` |
| `tool_result` | `{ "type": "tool_result", "toolCallId": "...", "toolName": "search_restaurants", "summary": { ... }, "durationMs": 12 }` |
| `tool_error` | `{ "type": "tool_error", "toolCallId": "...", "toolName": "place_order", "errorCode": "HIGH_VALUE_APPROVAL_REQUIRED", "message": "...", "durationMs": 4 }` |
| `message_complete` | `{ "type": "message_complete", "reply": "...", "iterations": 2, "iterationsExhausted": false }` |
| `error` | `{ "type": "error", "code": "RATE_LIMITED", "message": "..." }` |

No event IDs are emitted because the endpoint does not offer server-side replay/resumption. Successful `message_complete` events include aggregated token-usage metadata when the provider returns it. Raw Bearer tokens, HMAC approval tokens, API keys, stack traces, and internal DB errors are never emitted.

---

## Browser Integration (`fetch()` + `ReadableStream`)

Use `fetch()` with `ReadableStream` rather than `EventSource`, because `EventSource` only supports `GET` and cannot attach `Authorization: Bearer <token>` headers:

```ts
const res = await fetch("http://localhost:4000/api/chat", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({ messages }),
});

const reader = res.body!.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  // Split SSE frames on "\n\n", parse "event:" and "data:" lines
}
```

---

## History Limitations

- Conversation history is **not** persisted in PostgreSQL yet (no new migrations or fake conversation IDs).
- The client resends the permitted `user` / `assistant` conversational history (capped at 20 messages).
- Client-supplied `tool` messages are always rejected.

## Local Testing (No Gemini API Key / No Neon Writes)

```powershell
pnpm typecheck
pnpm --filter @twiggy/api test
pnpm build
```
