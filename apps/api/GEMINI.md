# Twiggy Genie — Gemini Provider Adapter & Tool-Calling Engine (`Phase 4A`)

This module (`apps/api/src/ai/`) connects Twiggy Genie's authoritative Phase 2A domain services to Gemini through a **provider-independent adapter** and a **strict, fail-closed tool-calling orchestrator**.

---

## SDK & API Choice

- **Package:** Official Google Gen AI TypeScript SDK (`@google/genai`, `^1.20.0`).
- **API:** `ai.models.generateContent()` (stateless, GA multi-turn function calling).
  - *Why?* Our orchestrator owns the sanitized conversation history, strictly validates every tool call with Zod v4, frames tool results as untrusted data, and enforces deterministic security checks — keeping the server provider-agnostic without storing sensitive state on the model vendor side.

## Architecture

| File | Responsibility |
| :--- | :--- |
| `src/ai/types.ts` | Provider-independent `LlmProvider`, `ConversationMessage`, `ToolCallRequest`, `ToolDeclaration`, and `LlmProviderError`. |
| `src/ai/system-instruction.ts` | Concise system instruction (no hardcoded restaurant claims or secrets). |
| `src/ai/tool-registry.ts` | Exact 8 registered tools with `.strict()` Zod v4 schemas and native `z.toJSONSchema()` declarations dispatching to `CatalogService`, `CartService`, and `OrderService`. |
| `src/ai/gemini.provider.ts` | `GeminiProvider` adapter behind `LlmProvider` with timeout, rate-limit, and model-unavailable mapping plus DI `client` support for testing. |
| `src/ai/orchestrator.ts` | `AgentOrchestrator` enforcing allowlist dispatch, argument validation, client-tool-history stripping, untrusted-data framing, `maxIterations` bound, and trace emission. |

## Security Measures

1. **Identity Isolation:** `AgentOrchestrator.runTurn()` requires a verified `AuthContext` from the server. Every tool schema uses `.strict()`, rejecting spoofed keys like `userId` or `highValueApproved`.
2. **Untrusted History Sanitization:** Any `role: "tool"` messages supplied by a client are stripped before reaching the LLM.
3. **Prompt-Injection Defense:** Every tool result sent back to Gemini is wrapped with an explicit `UNTRUSTED_TOOL_DATA` notice alongside `descriptionIsUntrustedData: true`.
4. **High-Value Approval (> ₹2,000):** Boolean approval arguments are rejected. `place_order` only accepts a genuine server-issued HMAC-SHA256 `highValueApprovalToken` verified inside `OrderService.placeOrder()`, failing closed otherwise.
5. **Loop Protection:** `maxIterations` (default `6`) stops runaway tool-call chains cleanly.
6. **Secret Safety:** `GEMINI_API_KEY` is read server-side only, never exposed to the browser, and never logged on errors.

## Local Configuration

In your local `.env` (never committed):

```env
GEMINI_API_KEY=<your-real-gemini-api-key>
GEMINI_MODEL=gemini-helium
```

## Real Gemini Diagnostic (Uses API quota; no database or commerce writes)\n\nAfter copying the repository-root `.env.example` to `.env` and setting `GEMINI_API_KEY`, run:\n\n```powershell\npnpm --filter @twiggy/api check:gemini\n```\n\nThis sends a harmless two-turn function-calling request to Gemini and confirms that the model accepts the tool result and returns a final answer. The key is never printed. The API's local development command loads the root `.env` automatically. The current default is `gemini-helium`; `GEMINI_MODEL` can override it in the server environment.\n\n## Running Mock Tests (No API Key / No Neon Writes)

```powershell
pnpm install
pnpm typecheck
pnpm --filter @twiggy/api test
pnpm build
```
