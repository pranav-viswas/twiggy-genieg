# Twiggy Genie — Project Status

**Current branch:** agent/competition-hardening  
**Main branch:** unchanged during this hardening work  
**Current focus:** Phase 6 evaluation hardening + Phase 7 release verification

## Completed foundations

- [x] Official dataset audit recorded (120 restaurants, 3,000 dishes, 40 intents).
- [x] pnpm monorepo, shared domain rules, Prisma schema/migrations and Neon database foundation.
- [x] Seed and read-only verifier.
- [x] REST commerce API and SHA-256 bearer authentication.
- [x] Streamable HTTP MCP server with exactly eight tools and official SDK client tests.
- [x] Gemini tool-calling orchestration and genuine SSE chat.
- [x] Web landing, evaluator onboarding, signup/login, chat, tool traces and cart panel.
- [x] Shared cart/order pricing, high-value approval, idempotency and lifecycle simulator.
- [x] Separate explicit confirmation guard for the web agent.
- [x] Order-based preference memory.
- [x] Live order-status SSE implementation and chat integration.
- [x] Dataset checksum and isolated PostgreSQL CI workflow.
- [x] M1–M6/G1–G3 traceability and implementation architecture.
- [x] 25+/40 official-intent evaluator with token usage and cost reporting.
- [x] Separate 30-prompt held-out suite for Hinglish, multi-constraint, negative preference, allergen, exact-name, prompt-injection and clarification scenarios.
- [x] Evaluator diagnostics for tool errors, average/p95 latency, unsafe recommendations, unsupported dish claims, usage coverage and cost per successful task.
- [x] Tool-result traces expose only bounded safe/available dish names as evidence; raw restaurant descriptions and secrets are not exposed.
- [x] Agent instructions request concise tool-grounded recommendation explanations and honest constraint-relaxation questions.

## Verification after the December 25 hardening batch

- Official dataset checksum and audit passed: 120 restaurants, 3,000 dishes, 40 official intents and 13 unique official request templates.
- `pnpm eval:test` passed, including unsupported-dish evidence checks and validation of all 30 held-out prompts across 29 categories.
- GitHub Actions runs #299 and #300 completed successfully on commit `f021a224f52b2fe0f315260ef6ca2b9e09763e6a`: Postgres 16 migration/seed, typecheck, full unit/integration tests, production builds, Chromium browser E2E and lint all passed.
- Push-run #299 additionally passed the live public Preview smoke: health, evaluation token, stateless MCP initialization, all eight tools, safe restaurant/menu discovery, cart add/view, order preview/place/track and immediate cancellation.
- The Preview Neon child branch `twiggy-genie-hardening` had a failed `20261224150000_add_confirmation_prompt_marker` migration because the application role did not own `OrderConfirmation`. The missing nullable `promptedAt` column was added and the Prisma migration record reconciled using the branch owner. The production Neon branch was not changed.
- No live Gemini benchmark has been run or scored yet. The saved Gemini key is a Production-only environment variable; the running API deployment predates that update. A fresh final deployment is still required before the runtime can read it.

## In progress / not yet claimed complete

- [x] GitHub Actions Postgres-backed migration/seed, full unit/integration tests, build, Chromium browser E2E and lint (runs #299/#300).
- [x] Public Preview health/token/stateless MCP verification and full eight-tool order lifecycle (push-run #299).
- [ ] Live Gemini browser chat, genuine natural-language multi-turn ordering and chat SSE against the freshly deployed runtime.
- [ ] G3 public SSE route verification with a real HTTP client.
- [ ] Run at least 25 official sample intents, then all 40, and all 30 held-out prompts against the freshly deployed Gemini-enabled API; commit genuine reports only.
- [ ] Verify production web/API origins, CORS, runtime environment, production database connection and latest deployment.
- [ ] Merge hardening branch to main only after green CI and user-visible flow verification.

## Phase sequence

| Phase | Focus | State |
|---|---|---|
| 0 | Brief and dataset audit | Complete |
| 1 | Monorepo, database and data seeding | Complete |
| 2 | Commerce services and REST API | Implemented; full Postgres-backed CI passed |
| 3 | Remote Streamable HTTP MCP | Public Preview eight-tool/order lifecycle smoke passed |
| 4 | Genie web agent and cart UI | Browser E2E passed; live Gemini interaction pending |
| 5 | Guardrails, adversarial hardening and end-to-end tests | CI and Preview MCP smoke passed |
| 6 | Official + held-out evaluation and honest results | Expanded harness/self-tests implemented; live runs pending |
| 7 | Deployment, docs and final submission | In progress |

## Current known deployment constraints

- MCP session state is process-local. A horizontally scaled API requires sticky routing or a shared session store.
- The web browser must use the deployed API's exact public URL and CORS allow-list.
- Runtime secrets must be set in the hosting secret store; no credential is committed.
- Any API key previously pasted into chat should be revoked and replaced before evaluation/deployment.


## Backend reliability work — December 25, 2026

- The live browser smoke exposed that the chat orchestrator's 60-second default overrode the Gemini provider timeout. The backend now uses a 180-second end-to-end chat deadline and a 25-second first-chunk deadline, with up to four retries only before any stream output. Each timed-out attempt is aborted before retrying, preventing duplicate text or tool calls.
- A streaming API regression test asserts the orchestrator passes the full 180-second deadline to the provider. Existing provider tests cover repeated 503 responses, SDK timeout errors, stalled first chunks, and abort behavior.
- The regular GitHub CI path is limited to isolated PostgreSQL, backend/API tests, builds, browser E2E and lint. Remote Vercel smoke checks are opt-in through manual workflow dispatch and are not run during backend-only work.
- Production deployment and live Gemini benchmark phases remain on hold; no new live score is claimed from the failed timeout smoke.
