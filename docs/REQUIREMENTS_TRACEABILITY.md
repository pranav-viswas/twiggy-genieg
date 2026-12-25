# Twiggy Genie — Requirements Traceability

This matrix distinguishes implementation, automated verification, and external release gates. A passing unit test or browser smoke test is not treated as proof of live Gemini quality or public deployment.

## Mandatory requirements

| ID | Competition requirement | Implementation | Verified evidence | Remaining gate |
|---|---|---|---|---|
| **M1** | Sign-up/login; address, diet, allergens and default budget; user-owned carts/orders | `apps/api/src/routes/auth.routes.ts`; `apps/api/src/services/auth.service.ts`; Prisma `User`/`UserProfile`; `apps/web/src/app/signup`; `apps/web/src/app/login` | REST account/password/profile/logout tests; IDOR tests; Playwright sign-up with explicit geolocation consent → saved coordinates/profile → logout → login flow | Live public deployment verification |
| **M2** | Restaurant search filters (cuisine, veg type, official price band 1–3, total budget, rating, ETA), menus, cart and order lifecycle; closed restaurants blocked | `CatalogService`, `CartService`, `OrderService`; REST schemas/routes; shared policy/pricing | REST and official MCP SDK tests cover price-band, rating and veg-type filters; Chromium verifies the visible Discovery-panel price selector; profile safety, budget, ETA, closed restaurants, cart mutations and `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`; browser E2E covers add/edit/remove/preview/place | Public API verification |
| **M3** | Eight exact MCP tools over authenticated Streamable HTTP, using same commerce services | `apps/api/src/mcp/*`; `apps/api/src/ai/tool-registry.ts`; `MCP.md` | Official MCP TypeScript SDK tests cover exact tool list, Bearer auth, full ordering journey, high-value approval, session ownership and Vercel stateless mode | Public remote MCP endpoint must be retested after the current API Preview's default-handler fix is deployed; the existing API Preview currently returns HTTP 500 before route handling |
| **M4** | Natural-language agent, multi-turn edits/clarification, order preview and separate affirmative confirmation | AgentOrchestrator, tool-registry, chat routes, chat page and cart panel | Unit/integration tests cover streaming tool calls, order-confirmation guard, exact setQuantity edits and removals; a sequence test rejects a bare yes before the confirmation prompt and accepts a separate yes; high-value order tests require separate UI approval; Playwright covers cart edits, preview, placement, tracking and cancellation | Live Gemini multi-turn scenarios and official/held-out live evaluation |
| **M5** | Deterministic diet/allergen rules, high-value reconfirmation, prompt-injection resistance | Shared policy; catalogue/cart/order services; HMAC confirmation service; untrusted tool-data framing | Tests cover Jain/diet/allergen rules, fish metadata uncertainty, >₹2,000 approval, IDOR, price tampering, confirmation replay and all eight supplied injection records; recommendation-safety, unsupported-dish-evidence and held-out-data self-tests pass locally | Validate live Gemini output with M6 and public deployment |
| **M6** | At least 25 real official sample intents; task success, constraint failures, safety violations, tool calls, latency and cost | scripts/evaluate-intents.mjs; scripts/evaluation-safety.mjs; scripts/test-evaluation-safety.mjs; scripts/test-heldout-intents.mjs; Gemini usage metadata | CI self-tests evaluator logic; separate 30-prompt held-out suite validates; reports measure tool error rate, p95 latency, unsafe/unsupported dish claims, usage and cost per successful task | **Live official 40-intent and 30-prompt held-out runs not yet performed**; require fresh Gemini-enabled deployment |

## Good-to-have requirements

| ID | Requirement | Implementation | Verified evidence | Remaining gate |
|---|---|---|---|---|
| **G1** | Streaming response and readable tool execution traces | Gemini `generateContentStream`; `POST /api/chat` SSE; `ToolTraceCard` | API streaming/tool tests, SSE frontend tests, production build and browser E2E pass | Live Gemini browser chat |
| **G2** | Preference memory based on past orders | `OrderService.getPreferenceMemory()`; per-turn system context | AI test verifies frequent dishes and recent order memory are derived from user-owned orders | Validate usefulness with live intent evaluation |
| **G3** | Push order status into chat | Authenticated `GET /api/orders/:id/stream`; browser reconnect helper; chat live-status message | API SSE test checks owner isolation and transitions; Playwright sees Placed and Cancelled live updates | Public serverless preview verification |

## Dataset and safety edge cases

| Case | Required behaviour | Implementation and evidence |
|---|---|---|
| Spice level 0 | Preserve and accept the actual 0–5 range | Dataset audit, shared schema and REST filter tests |
| Egg dishes | Eggetarian permits veg + egg, not non-veg | Shared diet policy and evaluator check |
| Missing fish allergen metadata | Unknown fish metadata is not proof of safety | Seed/import status, REST fish-allergy test, evaluator recommendation scan |
| Intent 6: “Spice House 7” | Exact not-found; no silent substitution | Catalogue exact-match handling and REST test |
| Restaurant prompt injection | Treat supplied descriptions as untrusted data | Tool-result/system instructions, markers and eight-record regression test |
| City-only evaluation users | Use deterministic city-center coordinates for ETA only; never fabricate a street address | `CITY_CENTER_COORDS` fallback; shared rules test verifies equality with explicit simulation coordinates |\n| Closed restaurants | Block cart addition and order placement | Cart/order domain services and REST tests |
| Budget | Include ₹30 delivery in final total | Integer-paise pricing and REST tests |
| High-value threshold | Strictly above ₹2,000 requires bound explicit HMAC approval | Confirmation binding, approval and replay tests |

## Verified CI gate

Pre-batch full CI baseline: run 256, commit 24eb50ab2909702c380836d798d122d94bf84394. The December 25 code batch also passes local typecheck, 58 API tests, 8 web tests, production builds, lint and evaluator self-tests; the new branch CI run must confirm the full Postgres-backed workflow.

Passed stages: official dataset checksum/audit; recommendation-safety self-test; Prisma generation; isolated PostgreSQL migration/seed; typecheck; unit/integration tests; production builds; Playwright Chromium browser E2E; lint.

## Release completion gate

Do not mark the submission as fully deployed or evaluated until all conditions below are met:

1. Current branch has a fresh Vercel Preview deployment using the isolated Neon branch.
2. Public health, web auth, cart/order, live SSE and stateless MCP endpoints must be tested after a fresh API+web Preview deployment. The current API alias is stale and returns HTTP 500 during Vercel function initialization.
3. A newly rotated Gemini API key is present as a Vercel Sensitive environment variable; the old exposed key is revoked.
4. At least 25 (preferably all 40) live Gemini intents complete, with real metrics in `docs/EVAL_RESULTS.md` and `docs/eval-results.json`.
5. Production migrations are applied to the production Neon branch and the deployment is verified.
6. The user approves merging PR #1; until then, `main` remains unchanged.
