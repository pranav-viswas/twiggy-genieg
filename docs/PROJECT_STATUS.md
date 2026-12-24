# Twiggy Genie — Project Status

**Current branch:** agent/competition-hardening  
**Main branch:** unchanged during this hardening work  
**Current focus:** Phase 5 hardening + Phase 6 evaluation readiness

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
- [x] 25+/40 intent evaluation harness with provider token-usage cost reporting.

## In progress / not yet claimed complete

- [ ] Latest CI run must pass typecheck, tests, build and lint after the current changes.
- [ ] Live browser E2E for signup/login, onboarding, natural-language multi-turn ordering, preview/yes, cart edit, tracking and cancellation.
- [ ] G3 live SSE route verification with a real HTTP client.
- [ ] Public remote MCP client session and full order journey.
- [ ] Run at least 25 sample intents (preferably all 40) against a valid Gemini API key and commit real results.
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
| 6 | 25+/40 intent evaluation and honest results | Harness implemented; real run pending |
| 7 | Deployment, docs and final submission | In progress |

## Current known deployment constraints

- MCP session state is process-local. A horizontally scaled API requires sticky routing or a shared session store.
- The web browser must use the deployed API's exact public URL and CORS allow-list.
- Runtime secrets must be set in the hosting secret store; no credential is committed.
- Any API key previously pasted into chat should be revoked and replaced before evaluation/deployment.
