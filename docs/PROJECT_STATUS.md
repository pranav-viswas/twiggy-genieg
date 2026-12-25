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

## Verification after the December 25 evaluation-hardening batch

- Dataset audit and checksum verification passed: 120 restaurants, 3,000 dishes, 40 official intents and 13 unique official request templates.
- pnpm eval:test passed, including unsupported-dish evidence checks and validation of all 30 held-out prompts across 29 categories.
- pnpm typecheck, all 58 API tests, all 8 web tests, production builds and pnpm lint passed in the sandbox.
- The complete root pnpm test command was not fully verifiable in the sandbox because the sandbox has no PostgreSQL DATABASE_URL; the two database-package suites require PostgreSQL. The GitHub Actions workflow supplies a Postgres 16 service and must confirm those suites after push.
- No live Gemini benchmark has been run or scored in this work batch. Production's running API deployment predates the saved Gemini secret and needs a fresh deployment before real model evaluation.

## In progress / not yet claimed complete

- [ ] Latest GitHub Actions CI run must pass the complete Postgres-backed test, browser E2E, build and lint pipeline after the current changes.
- [ ] Live browser E2E for signup/login, onboarding, natural-language multi-turn ordering, preview/yes, cart edit, tracking and cancellation.
- [ ] G3 live SSE route verification with a real HTTP client.
- [ ] Public remote MCP client session and full order journey.
- [ ] Run at least 25 official sample intents, then all 40, and all 30 held-out prompts against the freshly deployed Gemini-enabled API; commit genuine reports only.
- [ ] Verify deployed web/API origins, CORS, runtime environment and database connection.
- [ ] Merge hardening branch to main only after green CI and user-visible flow verification.

## Phase sequence

| Phase | Focus | State |
|---|---|---|
| 0 | Brief and dataset audit | Complete |
| 1 | Monorepo, database and data seeding | Complete |
| 2 | Commerce services and REST API | Implemented; CI regression verification |
| 3 | Remote Streamable HTTP MCP | Implemented; remote deployment verification pending |
| 4 | Genie web agent and cart UI | Implemented; browser E2E pending |
| 5 | Guardrails, adversarial hardening and end-to-end tests | In progress |
| 6 | Official + held-out evaluation and honest results | Expanded harness/self-tests implemented; live runs pending |
| 7 | Deployment, docs and final submission | In progress |

## Current known deployment constraints

- MCP session state is process-local. A horizontally scaled API requires sticky routing or a shared session store.
- The web browser must use the deployed API's exact public URL and CORS allow-list.
- Runtime secrets must be set in the hosting secret store; no credential is committed.
- Any API key previously pasted into chat should be revoked and replaced before evaluation/deployment.
