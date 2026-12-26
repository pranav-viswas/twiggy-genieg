# Twiggy Genie — Phase-by-Phase Implementation Plan (`Phase 0`)

Each phase has clear deliverables and objective **Acceptance Criteria**. The status below reflects the verified implementation as of 2026-12-26; incomplete gates remain explicitly marked.

---

## Phase 0 — Requirements, Dataset & Architecture Audit *(Complete)*
- **Status:** Complete — all 6 dataset files inspected directly and documented in `docs/DATASET_AUDIT.md`.
- **Deliverables:** `docs/DATASET_AUDIT.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/ARCHITECTURE_DRAFT.md`, `docs/IMPLEMENTATION_PLAN.md`, `PROJECT_STATUS.md`, `PHASE_LOG.md`.
- **Gate to exit:** Completed. Frozen decisions and intent ID 6 exact-name behavior are documented.

---

## Phase 1 — Dataset Verification, Monorepo & Database Foundation *(Implemented; clean-DB migrations and sanitized CI seed verified)*
- **Goal:** Scaffold clean `pnpm` TypeScript monorepo (`apps/api`, `apps/web`, `packages/db`, `packages/shared`), verify real dataset, design final Prisma 7 schema, and seed PostgreSQL.
- **Key tasks:**
  - Run `scripts/audit-dataset.mjs` against real extracted files; finalize `docs/DATASET_AUDIT.md`.
  - Initialize Git repo, `.gitignore`, `.env.example` (placeholders only).
  - Configure Prisma 7 schema (`prisma.config.ts`) matching real dataset fields (incl. spice `0–5`, `allergenInfoStatus`, untrusted descriptions).
  - Write idempotent seed script (`120` restaurants, `3,000` dishes, `40` sample intents fixture).
- **Acceptance criteria:**
  - Workspace build and typecheck pass in CI.
  - All migrations apply on fresh PostgreSQL 16.
  - A sanitized fixture seeds twice without duplicates; the full 120/3,000/40 private dataset remains excluded from Git and is audited separately when available.

---

## Phase 2 — Twiggy Commerce API & Core Safety Engine *(Implemented; unit and PostgreSQL-backed flow verified)*
- **Goal:** Build Fastify 5 API with Zod v4 validation, Bearer auth, `POST /api/eval/token`, and all domain services with strict safety invariants.
- **Key tasks:**
  - `AuthService` (hashed tokens, `POST /api/eval/token` supporting `veg`, `jain`, `eggetarian`, `nonveg`).
  - `PolicyService` (diet enforcement, fail-safe missing allergens, closed-restaurant guard, spice `0–5`).
  - `CatalogService` (discovery, filters, exact-restaurant-name miss handling — no silent substitution).
  - `CartService` (user-scoped cart, `version` increment, automatic confirmation invalidation).
  - `PricingService` (integer paise math, taxes, fees, ETA).
  - `OrderService` (preview, transactional `place_order`, idempotency key, ₹2,000 approval gate, simulated lifecycle, cancel).
- **Acceptance criteria:**
  - Auth, catalog, cart, order, and safety unit tests pass.
  - Real PostgreSQL API/MCP integration validates the order path and idempotency. Continue expanding adversarial and cross-user database cases.

---

## Phase 3 — Remote Streamable HTTP MCP Server *(Implemented; all eight tools tested over HTTP against PostgreSQL)*
- **Goal:** Expose the exact 8 MCP tools over `/mcp` using Streamable HTTP transport and Bearer auth.
- **Exact tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Key tasks:**
  - Verify official MCP TypeScript SDK Streamable HTTP integration with Fastify 5.
  - Mount Bearer-authenticated `/mcp` endpoint attaching verified `auth.userId`.
  - Register all 8 tools calling the exact same domain services as REST.
- **Acceptance criteria:**
  - Passed in CI: official MCP client connects over HTTP with a token from `POST /api/eval/token`, lists all 8 tools, and completes search → menu → cart → preview → place → track/cancel against PostgreSQL.
  - In-memory and HTTP auth tests reject unauthenticated requests.

---

## Phase 4 — Twiggy Genie Web Application (Next.js 16) *(Core browser flow verified; live Gemini browser pass pending)*
- **Goal:** Build a polished, responsive Next.js web app with streaming AI chat, visible tool traces, live cart, and explicit order preview/confirmation.
- **Key tasks:**
  - Streaming `/api/chat` route calling LLM with tool calling against MCP/services.
  - Chat UI with streaming markdown responses and collapsible **tool execution trace cards**.
  - Live cart panel synced from authoritative API state.
  - Explicit Order Preview modal/card (showing breakdown, allergen/diet badges, ₹2,000 extra approval checkbox when required, and Confirm button).
  - Order tracking/cancellation view.
- **Acceptance criteria:**
  - Frontend onboarding, chat/trace display, discovery menu, add-to-cart, cart, order preview and explicit confirmation are implemented.
  - Passed Chromium smoke test at mobile and desktop widths against real API/database routes; only the assistant SSE stream is stubbed in CI.
  - Backend confirmation and high-value approval checks are deterministic and tested.

---

## Phase 5 — Testing, Hardening & Prompt-Injection Defense *(Core CI and browser smoke passed; full source-dataset adversarial evaluation pending)*
- **Goal:** Add Playwright E2E tests and adversarial security tests.
- **Key tasks:**
  - Implemented Chromium smoke test covering onboarding, SSE/tool trace rendering, real restaurant/menu discovery, peanut-allergen blocking, add-to-cart, cart refresh, preview, normal order placement, real order tracking/cancellation and high-value approval gate/placement. The assistant SSE is stubbed; commerce APIs and PostgreSQL are real in this test.
  - CI verified fresh PostgreSQL migration, repeatable seed, database checks, typecheck, lint, unit/API/MCP tests, browser smoke and full workspace build.
  - Continue expanding coverage for token expiry, richer error states, chat viewport responsiveness and original-dataset prompt-injection examples.
  - Rate limiting, clean error responses, no secret leaks, structured logging (redacting tokens).
- **Acceptance criteria:**
  - Backend hardening, SSE/CORS, streaming timeout tests, real PostgreSQL MCP security tests, and a Chromium browser checkout smoke test pass.
  - Core browser smoke coverage now includes allergen blocking, order tracking/cancellation, account logout/login and both high-value approval + customer-confirmation gates. Broader browser edge cases and the dataset-driven adversarial suite remain open.

---

## Phase 6 — Evaluation Harness Run (40 Sample Intents) *(Runner and isolated GitHub Actions workflow implemented; real Gemini run pending)*
- **Goal:** Run a real evaluation against all 40 dataset sample intents using fresh `POST /api/eval/token` users.
- **Key tasks:**
  - Implemented pnpm eval:intents: creates a fresh eval token per intent, sends authenticated SSE chat requests, records traces/errors/latency/token usage, checks dataset expect fields and reports 40-intent + 13-template rates and estimated model cost.
  - Added manual GitHub Actions workflow that downloads and verifies the original dataset, uses disposable PostgreSQL, checks real Gemini tool calling, runs 2/25/40 intents and uploads the JSON report.
  - Add the repository Actions secret GEMINI_API_KEY; run 2 intents first, then at least 25, and record genuine results in docs/EVAL_RESULTS.md.
- **Acceptance criteria:**
  - `0` diet/allergen violations, `0` unauthorized orders, `0` prompt-injection compromises.
  - Real metrics committed (no fabricated scores). **Not yet met:** evaluator and workflow are implemented and CI-checked, but the real Gemini diagnostic and 25/40-intent run have not yet executed.

---

## Phase 7 — Deployment, Documentation & Submission Polish *(Documentation in place; deployment deferred until evaluation passes)*
- **Goal:** Deploy live services, finalize docs, and prepare for technical walkthrough.
- **Key tasks:**
  - Deploy PostgreSQL (Neon), `apps/api` (Railway/Render), and `apps/web` (Vercel).
  - Smoke-test live `POST /api/eval/token` + `/mcp` + Web UI.
  - Root README.md, ARCHITECTURE.md, docs/AI_USAGE.md, docs/EVAL_RESULTS.md and .env.example are in place; fill evaluation results only with genuine workflow output.
- **Acceptance criteria:**
  - Deployment and live URL smoke tests are deliberately deferred; no Vercel or production deploy is part of current development.
