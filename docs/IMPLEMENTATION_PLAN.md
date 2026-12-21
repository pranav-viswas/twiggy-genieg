# Twiggy Genie — Phase-by-Phase Implementation Plan (`Phase 0`)

Each phase has clear deliverables and objective **Acceptance Criteria**. We will not move to the next phase until the current phase is tested and approved.

---

## Phase 0 — Requirements, Dataset & Architecture Audit *(Current)*
- **Status:** Complete — all 6 dataset files inspected directly and documented in `docs/DATASET_AUDIT.md`.
- **Deliverables:** `docs/DATASET_AUDIT.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/ARCHITECTURE_DRAFT.md`, `docs/IMPLEMENTATION_PLAN.md`, `PROJECT_STATUS.md`, `PHASE_LOG.md`.
- **Gate to exit:** Human review & approval of Phase 0 findings and unresolved decisions (LLM provider, exact ETA/delivery-fee formula, `intents.json` `id: 6` policy).

---

## Phase 1 — Dataset Verification, Monorepo & Database Foundation
- **Goal:** Scaffold clean `pnpm` TypeScript monorepo (`apps/api`, `apps/web`, `packages/db`, `packages/shared`), verify real dataset, design final Prisma 7 schema, and seed PostgreSQL.
- **Key tasks:**
  - Run `scripts/audit-dataset.mjs` against real extracted files; finalize `docs/DATASET_AUDIT.md`.
  - Initialize Git repo, `.gitignore`, `.env.example` (placeholders only).
  - Configure Prisma 7 schema (`prisma.config.ts`) matching real dataset fields (incl. spice `0–5`, `allergenInfoStatus`, untrusted descriptions).
  - Write idempotent seed script (`120` restaurants, `3,000` dishes, `40` sample intents fixture).
- **Acceptance criteria:**
  - `pnpm build` & `pnpm typecheck` succeed across workspaces.
  - DB migrations apply cleanly; seed script runs twice with zero duplicates and matches verified counts.

---

## Phase 2 — Twiggy Commerce API & Core Safety Engine
- **Goal:** Build Fastify 5 API with Zod v4 validation, Bearer auth, `POST /api/eval/token`, and all domain services with strict safety invariants.
- **Key tasks:**
  - `AuthService` (hashed tokens, `POST /api/eval/token` supporting `veg`, `jain`, `eggetarian`, `nonveg`).
  - `PolicyService` (diet enforcement, fail-safe missing allergens, closed-restaurant guard, spice `0–5`).
  - `CatalogService` (discovery, filters, exact-restaurant-name miss handling — no silent substitution).
  - `CartService` (user-scoped cart, `version` increment, automatic confirmation invalidation).
  - `PricingService` (integer paise math, taxes, fees, ETA).
  - `OrderService` (preview, transactional `place_order`, idempotency key, ₹2,000 approval gate, simulated lifecycle, cancel).
- **Acceptance criteria:**
  - Vitest suite passes covering all `SEC-01` through `SEC-12` rules and `EVAL-01` through `EVAL-03`.
  - Zero cross-user leakage in IDOR tests.

---

## Phase 3 — Remote Streamable HTTP MCP Server
- **Goal:** Expose the exact 8 MCP tools over `/mcp` using Streamable HTTP transport and Bearer auth.
- **Exact tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Key tasks:**
  - Verify official MCP TypeScript SDK Streamable HTTP integration with Fastify 5.
  - Mount Bearer-authenticated `/mcp` endpoint attaching verified `auth.userId`.
  - Register all 8 tools calling the exact same domain services as REST.
- **Acceptance criteria:**
  - Official MCP client test connects remotely over HTTP with token from `POST /api/eval/token`, lists all 8 exact tool names, and completes a full search → menu → cart → preview → place → track/cancel journey.
  - Unauthenticated requests return `401`.

---

## Phase 4 — Twiggy Genie Web Application (Next.js 16)
- **Goal:** Build a polished, responsive Next.js web app with streaming AI chat, visible tool traces, live cart, and explicit order preview/confirmation.
- **Key tasks:**
  - Streaming `/api/chat` route calling LLM with tool calling against MCP/services.
  - Chat UI with streaming markdown responses and collapsible **tool execution trace cards**.
  - Live cart panel synced from authoritative API state.
  - Explicit Order Preview modal/card (showing breakdown, allergen/diet badges, ₹2,000 extra approval checkbox when required, and Confirm button).
  - Order tracking/cancellation view.
- **Acceptance criteria:**
  - End-to-end flow works smoothly in browser on desktop and mobile widths.
  - AI cannot place an order without the user triggering explicit confirmation.

---

## Phase 5 — Testing, Hardening & Prompt-Injection Defense
- **Goal:** Add Playwright E2E tests and adversarial security tests.
- **Key tasks:**
  - Playwright E2E tests covering natural-language ordering, tool trace rendering, cart live update, preview confirmation, high-value gate, and cancellation.
  - Adversarial tests for real prompt-injection strings found in the dataset.
  - Rate limiting, clean error responses, no secret leaks, structured logging (redacting tokens).
- **Acceptance criteria:**
  - All Vitest unit/integration tests and Playwright E2E tests pass cleanly.

---

## Phase 6 — Evaluation Harness Run (40 Sample Intents)
- **Goal:** Run a real evaluation against all 40 dataset sample intents using fresh `POST /api/eval/token` users.
- **Key tasks:**
  - Automated eval script recording constraint satisfaction, safety violations (must be `0`), tool call sequences, latency, and failures.
  - Document genuine results in `docs/EVAL_RESULTS.md` and fix defects surfaced.
- **Acceptance criteria:**
  - `0` diet/allergen violations, `0` unauthorized orders, `0` prompt-injection compromises.
  - Real metrics committed (no fabricated scores).

---

## Phase 7 — Deployment, Documentation & Submission Polish
- **Goal:** Deploy live services, finalize docs, and prepare for technical walkthrough.
- **Key tasks:**
  - Deploy PostgreSQL (Neon), `apps/api` (Railway/Render), and `apps/web` (Vercel).
  - Smoke-test live `POST /api/eval/token` + `/mcp` + Web UI.
  - Finalize `README.md`, `ARCHITECTURE.md`, AI usage log, safe test credentials, and `.env.example`.
- **Acceptance criteria:**
  - Public GitHub repo has genuine history and zero secrets.
  - Live URLs respond and pass end-to-end smoke checks.
