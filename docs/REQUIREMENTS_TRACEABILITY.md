# Twiggy Genie — Requirements Traceability

This matrix distinguishes implementation, automated verification, and external release gates. A passing unit test or browser smoke test is not treated as proof of live Gemini quality or public deployment.

## Mandatory requirements

| ID | Competition requirement | Implementation | Verified evidence | Remaining gate |
|---|---|---|---|---|
| **M1** | Sign-up/login; address, diet, allergens and default budget; user-owned carts/orders | `apps/api/src/routes/auth.routes.ts`; `apps/api/src/services/auth.service.ts`; Prisma `User`/`UserProfile`; `apps/web/src/app/signup`; `apps/web/src/app/login` | REST account/password/profile/logout tests; IDOR tests; Playwright sign-up with explicit geolocation consent → saved coordinates/profile → logout → login flow | Live public deployment verification |
| **M2** | Restaurant search filters (cuisine, veg type, official price band 1–3, total budget, rating, ETA), menus, cart and order lifecycle; closed restaurants blocked | `CatalogService`, `CartService`, `OrderService`; REST schemas/routes; shared policy/pricing | REST and official MCP SDK tests cover price-band, rating and veg-type filters; Chromium verifies the visible Discovery-panel price selector; profile safety, budget, ETA, closed restaurants, cart mutations and `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`; browser E2E covers add/edit/remove/preview/place | Public API verification |
| **M3** | Eight exact MCP tools over authenticated Streamable HTTP, using same commerce services | `apps/api/src/mcp/*`; `apps/api/src/ai/tool-registry.ts`; `MCP.md` | Official SDK tests cover exact tool list, Bearer auth, full ordering journey, high-value approval, session ownership and stateless mode; push-run #299 passed public Preview health/token/MCP initialization and the complete safe search→menu→cart→preview→place→track→cancel lifecycle | Rerun after the single final deployment to verify the latest API build/environment; Preview database migration has been repaired |
| **M4** | Natural-language agent, multi-turn edits/clarification, order preview and separate affirmative confirmation | AgentOrchestrator, tool-registry, chat routes, chat page and cart panel | Unit/integration tests cover streaming tool calls, order-confirmation guard, exact setQuantity edits and removals; a sequence test rejects a bare yes before the confirmation prompt and accepts a separate yes; Playwright browser E2E passes signup, profile, login, cart edit/remove, preview/place, tracking, cancellation and evaluator onboarding | Live Gemini multi-turn scenarios and official/held-out live evaluation |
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

December 25 full CI: runs #299 and #300, commit f021a224f52b2fe0f315260ef6ca2b9e09763e6a — both completed successfully. Push-run #299 also passed the public Preview stateless MCP full-order smoke; PR-run #300 skips that deployment-dependent step by workflow design.

Passed stages: official dataset checksum/audit; evaluator and held-out validation; Prisma generation; isolated PostgreSQL migration/seed; typecheck; full unit/integration tests; production builds; Playwright Chromium browser E2E; lint; public Preview health/token/MCP tool discovery and full order lifecycle.

## Release completion gate

Do not mark the submission as fully deployed or evaluated until all conditions below are met:

1. Current branch has a fresh Vercel Preview deployment using the isolated Neon branch.
2. Public Preview health, evaluation-token, stateless MCP and all eight tools including the full order lifecycle have passed against the current Preview alias after repairing its Neon child-branch migration. Reverify the latest API build and test public web auth/live SSE after the one final API+web deployment.
3. A newly rotated Gemini API key is present as a Vercel Sensitive environment variable; the old exposed key is revoked.
4. All 40 official and 30 separate held-out live Gemini intents complete, with genuine metrics in `docs/EVAL_RESULTS.md`, `docs/eval-results.json`, `docs/HELDOUT_EVAL_RESULTS.md` and `docs/heldout-eval-results.json`.
5. Production migrations are applied to the production Neon branch and the deployment is verified. The December 25 migration repair was limited to the Neon child Preview branch; production was not modified.
6. The user approves merging PR #1; until then, `main` remains unchanged.
