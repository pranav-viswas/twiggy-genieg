# Twiggy Genie — Phase-by-Phase Implementation Plan

This plan is the active delivery checklist for the 2026 competition brief. Status is updated from CI, integration tests and browser evidence—not from code being written alone.

## Phase 0 — Requirements and dataset audit
**Status: Complete.**

Deliverables:
- Official dataset integrity and record inventory.
- Dataset anomaly and prompt-injection audit.
- Architecture and requirements traceability.

Exit evidence: 120 restaurants, 3,000 dishes, 40 intents and 13 unique request templates documented; SHA-256 dataset integrity check runs in CI.

## Phase 1 — Monorepo, Prisma schema and database foundation
**Status: Verified.**

Deliverables:
- pnpm workspace, TypeScript, lint and formatting configuration.
- Prisma schema/migrations, seed and read-only verifier.
- Shared domain schemas and pricing/ETA/safety functions.

Exit evidence: clean CI migrates and seeds an isolated PostgreSQL service, checks type safety, tests and builds the workspaces.

## Phase 2 — Commerce API and deterministic safety engine
**Status: Verified.**

Deliverables:
- Auth/evaluation-token endpoints, catalogue, menus, cart and orders.
- Rating, cuisine, official restaurant price band (1–3), dish-type, spice, budget and ETA filtering, exposed in REST, MCP and the Discovery panel.
- User isolation, unknown-allergen fail-safe, closed-restaurant block.
- Integer-paise totals, ₹30 delivery, cart-version confirmations, idempotent placement and >₹2,000 HMAC approval.
- Required simulated order status lifecycle.

Exit evidence: REST and domain integration tests pass in CI, including cart tampering/IDOR/high-value/lifecycle cases.

## Phase 3 — Remote MCP server
**Status: Public Preview verified by the full eight-tool order lifecycle smoke (run #299).**

Deliverables:
- Official Streamable HTTP server on `/mcp`.
- Exact tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Bearer authentication and user-bound stateful sessions.
- Stateless per-request mode for Vercel with PostgreSQL-persisted commerce state.

Exit evidence: official MCP SDK tests cover stateful and stateless client flows, all tools, auth, ownership and high-value approval.

Remaining: rerun after the single final deployment so the latest branch code and environment are loaded; the existing Preview alias passed health, token, stateless MCP and a full search-to-cancel journey after the Preview database migration repair.

## Phase 4 — Genie web app and agent
**Status: CI browser E2E passed; model guidance and evaluation diagnostics hardened; live Gemini chat/evaluation pending.**

Deliverables:
- Next.js responsive landing, sign-up, login, onboarding and chat.
- Gemini streaming and visible tool traces.
- Cart add, exact quantity edits/removal, preview, confirmation, order placement.
- Separate affirmative turn for agent-driven placement.
- Order-history preference memory and live tracking updates.

Exit evidence: Playwright production-build E2E passes account, cart, preview/place, tracking/cancellation and evaluation onboarding. API/chat tests pass.

Remaining: live Gemini browser chat and multi-turn scenarios require the rotated API key.

## Phase 5 — Security, adversarial tests and browser hardening
**Status: Verified in GitHub Actions runs #299/#300: Postgres migration/seed, unit/integration tests, builds, browser E2E and lint passed.**

Deliverables:
- Dataset prompt-injection regression tests.
- Recommendation-level and cart-level safety checks.
- Strict CORS allowlist for the web production host and this project's Vercel previews.
- Password hashing, bearer-token hashing/revocation, log redaction, rate limits.
- Production-build Chromium E2E.

Exit evidence: latest full CI passed all unit/integration, browser E2E and lint stages.

## Phase 6 — Evaluation on sample intents
**Status: Expanded harness and self-tests complete; live official and held-out runs pending.**

Deliverables:
- Run `pnpm eval:intents --count 25`, then `pnpm eval:intents --all` for the official 40-intent suite.
- Run `pnpm eval:heldout` for the separate 30-prompt Hinglish/adversarial/constraint suite.
- Task success, failed expectation checks, safety violations, unsupported dish claims, tool calls/errors, average/p95 latency, token usage, estimated cost and cost per successful task.
- Per-intent and unique-template metrics, saved to `docs/EVAL_RESULTS.md` and `docs/eval-results.json`.

Exit gate:
- A real Gemini-backed run against the deployed API.
- At least 25 intents; preferably all 40.
- Zero unsafe recommendations, diet/allergen violations and unauthorized orders.
- Fix failures and rerun; do not fabricate scores.

## Phase 7 — Deployment and competition submission
**Status: Preview migration and public MCP lifecycle verified; one batched production/preview deployment and live Gemini evaluation remain.**

Deliverables:
- Vercel web/API Preview deployments backed by the isolated Neon preview branch.
- Public health/auth/MCP/chat smoke tests.
- Production database migration and deployment.
- README, architecture, run instructions and actual evaluation results.
- Technical walkthrough/demo path.

Current external blockers:
- Vercel previously reported its free-tier daily deployment limit exceeded. No deployments were created during code changes or verification; deployment is intentionally batched once.
- The Gemini key is present as a sensitive Production-only environment variable and was independently validated against Google's API. The running API predates that environment update; the final deployment must load it. Rotate the exposed key before the final release and never place it in Git or logs.
- Live Gemini browser chat/streaming, official 40-intent evaluation, the separate 30-prompt held-out run and production deployment verification remain release gates.
- The Preview Neon child branch is repaired; production database schema and `main` remain unchanged.

## Release discipline

The hardening work stays on `agent/competition-hardening` and PR #1 remains draft. Do not merge into `main` or change production database schema until preview deployment, MCP verification and live evaluation have passed and the user approves the release.
