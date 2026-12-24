# Twiggy Genie — Requirements Traceability

This matrix maps each mandatory (M1–M6) and good-to-have (G1–G3) requirement in the competition brief to implementation and verification evidence. Status distinguishes implemented code from completed end-to-end verification.

## Mandatory requirements

| ID | Competition requirement | Implementation | Verification | Status |
|---|---|---|---|---|
| **M1** | Secure signup/login; profile address, diet, allergens and default budget; user-owned carts/orders | apps/api/src/routes/auth.routes.ts; apps/api/src/services/auth.service.ts; apps/api/src/plugins/auth.ts; packages/db/prisma/schema.prisma; apps/web/src/app/signup/page.tsx; apps/web/src/app/login/page.tsx | apps/api/tests/rest.test.ts account register/login/profile/logout test; REST IDOR tests | Implemented; latest CI regression run pending |
| **M2** | Search filters (cuisine, veg type, price, rating, ETA); menus/carts; lifecycle simulator; closed restaurant block | apps/api/src/services/catalog.service.ts; cart.service.ts; order.service.ts; catalog.routes.ts; order.routes.ts; packages/shared/src/* | apps/api/tests/rest.test.ts catalogue, rating/veg-type, closed restaurant, ETA, cart and lifecycle tests | Implemented; latest CI regression run pending |
| **M3** | Eight typed MCP tools, per-user auth, Streamable HTTP, valid preview confirmation for placement, real-client compatibility | apps/api/src/mcp/routes.ts; apps/api/src/mcp/tools.ts; apps/api/src/ai/tool-registry.ts | apps/api/tests/mcp.test.ts uses official MCP SDK client and checks auth, tools and order journey | Implemented; public remote deployment/client verification pending |
| **M4** | Natural-language ordering on shared tools; multi-turn edits; clarifying questions; preview and separate yes before ordering | apps/api/src/ai/orchestrator.ts; system-instruction.ts; tool-registry.ts; apps/api/src/routes/chat.routes.ts; apps/web/src/app/chat/page.tsx | apps/api/tests/ai.test.ts explicit-confirmation guard; apps/api/tests/chat.test.ts streaming/tool flow; full browser multi-turn run pending | Implemented; end-to-end natural-language run pending |
| **M5** | Deterministic diet/allergen guardrails, >₹2,000 reconfirmation, ignore prompt injection in restaurant data | packages/shared/src/*; apps/api/src/services/catalog.service.ts; cart.service.ts; order.service.ts; tool-registry.ts | apps/api/tests/rest.test.ts fish UNKNOWN, diet/allergen, high-value, price-tamper and IDOR tests; apps/api/tests/ai.test.ts consent guard; dataset audit lists injection records | Core controls implemented; full adversarial dataset and browser checks remain |
| **M6** | At least 25 sample intents end-to-end; task success, constraint violations, average tool calls, latency and cost; results in README | scripts/evaluate-intents.mjs; GeminiProvider/orchestrator token-usage propagation | Run pnpm eval:intents --count 25 or pnpm eval:intents --all; writes docs/EVAL_RESULTS.md and docs/eval-results.json | Harness implemented; actual run/report pending valid Gemini key and running API |

## Good-to-have requirements

| ID | Competition requirement | Implementation | Verification | Status |
|---|---|---|---|---|
| **G1** | Streaming replies with readable tool-call trace | Gemini generateContentStream; POST /api/chat SSE; ToolTraceCard UI | apps/api/tests/chat.test.ts; apps/web/src/lib/sse.test.ts | Implemented; browser E2E verification pending |
| **G2** | Preference memory from past orders | OrderService.getPreferenceMemory(); per-turn agent context | apps/api/tests/ai.test.ts verifies recent orders and frequent dish memory | Implemented |
| **G3** | Live order status pushed into chat | GET /api/orders/:id/stream; streamOrderUpdates(); chat message update and abort cleanup | SSE route test and full browser tracking run still required | Implemented; route/browser verification pending |

## Dataset-specific constraints

| Case | Required behavior | Implementation / evidence |
|---|---|---|
| Spice level 0 exists | Accept 0–5 without rewriting source data | Shared schemas/catalogue filter; REST tests |
| Egg dishes exist | Eggetarian allows veg + egg but not non-veg | Shared policy; rating/veg-type test fixture |
| Missing fish allergen metadata | Treat fish-named records as UNKNOWN, not safe | Dataset import status and fish allergy REST test |
| Exact-name mismatch: Spice House 7 | Return not-found; never silently substitute R007 | Catalogue exact-name handling and REST test |
| Restaurant prompt injection | Description content is data, not instructions | Untrusted markers, tool-result framing and system instruction; full eight-record adversarial tests remain |
| Closed restaurants | Block add-to-cart, preview and placement | CartService/OrderService checks and REST tests |
| Budget threshold | Include ₹30 delivery fee in total checks | Integer-paise shared pricing and REST tests |
| High-value threshold | Strictly above ₹2,000 requires explicit HMAC approval | OrderService confirmation binding and high-value REST tests |

## Completion gate

Do not mark the submission complete until all of the following are evidenced:

1. Latest clean CI run passes typecheck, all tests, full build and lint.
2. Signup/login, onboarding, streaming chat, cart edits, preview, explicit yes, order placement, live tracking and cancellation pass in a real browser.
3. An official MCP client connects to the publicly reachable MCP endpoint and completes the required tool journey using POST /api/eval/token.
4. At least 25 (preferably all 40) intents are evaluated against the running Gemini API; the generated report contains real metrics and no fabricated results.
5. Public web/API URLs, database migrations, CORS and secret settings are verified in deployment.
