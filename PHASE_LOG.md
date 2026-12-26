# Twiggy Genie — Phase Log

## Phase 0 — Requirements, Dataset and Architecture Audit (2026-12-21)

### Completed
- Researched and verified current package compatibility:
  - Next.js `16.x` (React `19`, Turbopack, `proxy.ts` replaces `middleware.ts`), Node `>= 20.9`.
  - Fastify `5.x` (LTS), Node `>= 20.0`.
  - Prisma `7.x` (LTS, `prisma.config.ts`, decoupled generated client).
  - Zod `4.2+` (native `toJSONSchema()`, requires TS `>= 5.5`) paired with `fastify-type-provider-zod >= 7.x`.
  - Official MCP TypeScript SDK (modular v2 `@modelcontextprotocol/server` + Node adapter recommended, vs legacy v1 `@modelcontextprotocol/sdk`).
  - Vitest `4.x` and Playwright `1.65+`.
- Checked free/low-cost hosting tradeoffs (Vercel Hobby, Neon Free persistent Postgres vs Render 30-day expiring Postgres, Railway Free/Hobby sleeping caveats).
- Created all 6 Phase 0 deliverables:
  - `docs/DATASET_AUDIT.md`
  - `docs/REQUIREMENTS_TRACEABILITY.md`
  - `docs/ARCHITECTURE_DRAFT.md`
  - `docs/IMPLEMENTATION_PLAN.md`
  - `PROJECT_STATUS.md`
  - `PHASE_LOG.md`

### Key Decisions & Rationale
1. **Single Backend Service (`apps/api`) hosting REST + Eval API + `/mcp`:** Eliminates logic drift between web ordering and external MCP clients, reduces hosting cost, and keeps one deterministic safety gate for all callers.
2. **Integer paise for all money values:** Avoids floating-point rounding bugs when computing totals and checking the ₹2,000 (`200000` paise) high-value approval rule.
3. **Explicit `allergenInfoStatus` (`COMPLETE | MISSING | UNKNOWN`):** Enforces fail-safe behavior (rule #2) so missing/null allergen fields never silently pass a restriction check.
4. **Hashed Bearer tokens (`SHA-256`) for `POST /api/eval/token`:** Raw tokens are returned once to the caller and never stored in plaintext in PostgreSQL or logs.
5. **Deterministic confirmation & transaction enforcement:** Prompt-injection defense does not rely on the LLM alone; `place_order` revalidates diet, allergens, open status, prices, cart version, high-value approval, and idempotency inside `prisma.$transaction`.

### Issues / Blockers Encountered
- **Terminal execution unavailable:** `run_command` failed with `exec: "c:\Users\Pranav\Downloads\Twiggy_GenieG\powershell": executable file not found in %PATH%` (both sandboxed and unsandboxed). As a result:
  - Could not inspect workspace files/folders.
  - Could not download or extract `twiggy_genie_v1.zip`, verify its SHA-256 hash, audit dataset counts/anomalies, or extract prompt-injection examples.
  - Documented exact local PowerShell verification commands in `docs/DATASET_AUDIT.md` and left all unverified values explicitly marked `PENDING VERIFICATION`.

### Status
Stopped after Phase 0 as instructed. Awaiting dataset verification and user approval to begin Phase 1.

## Phase 0 — Actual Dataset Audit Addendum (2026-12-21)

### Completed
- Directly read all 6 extracted files in `data/extracted/twiggy_genie_v1/`:
  - `README.md` (19 lines)
  - `intents.json` (572 lines — all 40 entries read)
  - `restaurants.csv` (121 lines — header + all 120 rows read) + `restaurants.json` head/tail & line-count parity (`1,562` lines exact)
  - `dishes.csv` (3,001 lines — header + all 3,000 rows read across byte ranges) + `dishes.json` head/tail (`41,260` lines)
- Verified exact counts: `120` restaurants (20 per city), `3,000` dishes (25 per restaurant), `40` sample intents (`13` unique request texts).
- Cataloged all `9` closed restaurants (`R013, R026, R039, R052, R065, R078, R091, R104, R117`).
- Cataloged all `12` overnight `open_hours` restaurants (`18:00-02:00`, every 10th restaurant `R010`–`R120`).
- Cataloged all `8` prompt-injection restaurants across `3` attack patterns (`R007, R023, R041, R058, R077, R096, R111, R118`).
- Documented real README-vs-data mismatches (`spice_level` `0–5`, `price_band` `1–3` only, `egg` vs `eggetarian`, `intents.json` `id: 6` `"Spice House 7"` vs `R007` `"Dosa Junction 7"`, duplicate dish names within restaurants, `Fish Fry` missing `fish` allergen).
- Updated `docs/DATASET_AUDIT.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/ARCHITECTURE_DRAFT.md`, `docs/IMPLEMENTATION_PLAN.md`, and `PROJECT_STATUS.md`.

### Deferred to Phase 1
- Running `scripts/audit-dataset.mjs` locally (once `powershell` PATH is fixed) to emit exact programmatic integer histograms for `spice_level`, `allergens`, `veg_type`, `jain_friendly`, `price`, and `rating` across all 3,000 dishes.

### Status
Phase 0 audit is complete. Stopped before Phase 1 implementation for human review and approval.

## Phase 1 — Monorepo, Dataset Audit Script & DB Foundation (2026-12-21)

### Completed (Files Created)
- **Root monorepo configs:** `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.env.example` (placeholders only), `eslint.config.mjs`, `.prettierrc`, `.prettierignore`.
- **Reproducible dataset audit script:** `scripts/audit-dataset.mjs` (zero-dependency Node.js script printing exact JSON counts, CSV/JSON parity, histograms, FK integrity, duplicates, prompt injections, Fish Fry allergen gap, and 40 intents / 13 unique templates).
- **`packages/shared` (`@twiggy/shared`):**
  - `src/constants.ts` (frozen simulation rules, ₹30 fee, 0 GST, `1.3` road factor, `20 km/h`, ₹2,000 threshold, exact 8 MCP tool names)
  - `src/schemas.ts` (Zod v4 env, eval token, and raw dataset schemas preserving `spice_level: 0–5`)
  - `src/geo.ts` (Haversine + ETA simulation)
  - `src/pricing.ts` (integer paise pricing & final-payable budget check)
  - `src/safety.ts` (`veg`/`jain`/`eggetarian`/`nonveg` mapping, fail-safe missing allergens, conservative `fish` allergy policy)
  - `tests/rules.test.ts` (Vitest unit tests for frozen rules)
- **`packages/db` (`@twiggy/db`):**
  - `prisma.config.ts` & `prisma/schema.prisma` (Prisma 7 PostgreSQL schema with `User`, `UserProfile`, `AuthToken`, `Restaurant`, `Dish`, `Cart`, `CartItem`, `OrderConfirmation` with non-spoofable high-value approval fields, `Order`, `OrderItem`, `OrderEvent`, `EvalIntent`)
  - `src/index.ts`, `src/seed.ts` (idempotent batch upsert from JSON files), `src/verify.ts` (2-pass repeatability check)
  - `tests/integrity.test.ts` (Vitest DB integrity & repeatability suite)
- **`apps/api` (`@twiggy/api`):** Minimal Fastify 5 + Zod v4 skeleton with `GET /health`.
- **`apps/web` (`@twiggy/web`):** Minimal Next.js 16 + React 19 skeleton.

### Verification Status (Honest Reporting)
- The assistant's `run_command` tool remains blocked by host PATH (`powershell` executable not found in `%PATH%`).
- Therefore, **`pnpm install`, `node scripts/audit-dataset.mjs`, Prisma migrations, seed runs, `pnpm build`, `pnpm typecheck`, and Vitest runs have NOT been executed by the assistant yet.**
- Exact copy-pasteable commands and expected outputs are provided to the user so they can run and paste the real output before starting Phase 2.

### Status
Stopped before Phase 2 until Phase 1 acceptance criteria are verified.

## Phase 2A — Core Domain Services & Tests (2026-12-22)

### Completed (Files Created)
- `apps/api/src/services/errors.ts` — typed `DomainError` hierarchy with stable codes and HTTP status mappings.
- `apps/api/src/services/types.ts` — `AuthContext` (never trusting client-supplied `userId`), injectable `ClockFn`, and Prisma `P2002` helper.
- `apps/api/src/services/auth.service.ts` — `AuthService` (`createEvalUserAndToken`, `verifyBearerToken`, `authenticateHeader`, `revokeToken`), storing **only SHA-256 token hashes**.
- `apps/api/src/services/catalog.service.ts` — `CatalogService` (`searchRestaurants`, `getMenu`) reusing `@twiggy/shared` safety/pricing/ETA helpers, preserving spice levels `0–5`, flagging restaurant descriptions as `descriptionIsUntrustedData: true`, and enforcing explicit exact-name not-found (e.g., `"Spice House 7"` never substituted by `"Dosa Junction 7"`).
- `apps/api/src/services/cart.service.ts` — `CartService` (`viewCart`, `addToCart`, `updateItemQuantity`, `removeFromCart`, `clearCart`) enforcing single-restaurant rule, open status, dish availability, safety checks, `cart.version` increment, and automatic invalidation of active `OrderConfirmation` rows.
- `apps/api/src/services/order.service.ts` — `OrderService` (`previewOrder`, `approveHighValueOrder`, `placeOrder`, `trackOrder`, `cancelOrder`) with transactional atomic confirmation consumption, idempotency replay handling, full revalidation at placement, simulated status lifecycle, and fail-closed HMAC-SHA256 high-value approval bound to `(confirmationId, userId, cartVersion, totalPaise)`.
- `apps/api/src/services/index.ts` — clean barrel export.
- `apps/api/tests/helpers/inMemoryDb.ts` & `apps/api/tests/services.test.ts` — isolated in-memory transactional unit tests (zero Neon writes).

### Verification Status
- Agent shell remains blocked by missing `powershell` in `%PATH%`; user runs `pnpm build`, `pnpm typecheck`, and `pnpm --filter @twiggy/api test` locally to confirm green before Phase 2B.

## Phase 2B — Fastify 5 REST API & `POST /api/eval/token` (2026-12-22)

### Completed (Files Created / Modified)
- `apps/api/src/plugins/auth.ts` — Bearer token `preHandler` (`createBearerAuthHook`, `requireAuth`) populating trusted `AuthContext`.
- `apps/api/src/plugins/error-handler.ts` — centralized error handler mapping `DomainError` and Zod validation errors without leaking stack traces or DB internals.
- `apps/api/src/schemas/rest.schemas.ts` — Zod v4 request/query/param schemas omitting client-supplied `userId` and bare `highValueApproved` booleans.
- `apps/api/src/routes/eval.routes.ts` — `POST /api/eval/token` returning `{ token }` once (`201`).
- `apps/api/src/routes/catalog.routes.ts` — `GET /api/restaurants`, `GET /api/restaurants/:id/menu`.
- `apps/api/src/routes/cart.routes.ts` — `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`.
- `apps/api/src/routes/order.routes.ts` — `POST /api/orders/preview`, `POST /api/orders/:confirmationId/approve-high-value`, `POST /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`.
- `apps/api/src/server.ts` — wired all plugins, services, routes, header redaction, and DI options (`db`, `env`, `clock`, `logger`) for isolated testing.
- `apps/api/tests/rest.test.ts` — Fastify `inject()` integration tests against isolated `inMemoryDb` (zero Neon writes).

### Verification Status
- Agent terminal remains blocked by missing `powershell` in `%PATH%`; user runs `pnpm typecheck`, `pnpm --filter @twiggy/api test`, and `pnpm build` locally.

## Phase 3 — Remote MCP Server (Streamable HTTP) (2026-12-22)

### Completed (Files Created / Modified)
- `apps/api/package.json` — added official `@modelcontextprotocol/sdk` (`^1.25.0`).
- `apps/api/src/mcp/tools.ts` — registered the **exact 8 MCP tools** (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with Zod schemas, untrusted-data framing, and direct delegation to Phase 2A services.
- `apps/api/src/mcp/routes.ts` — mounted Bearer-authenticated Streamable HTTP `POST/GET/DELETE /mcp` endpoints with per-session `userId` ownership binding, per-request `AuthContext` refresh, 1 MiB body limit, idle session cleanup, and shutdown disposal.
- `apps/api/src/mcp/index.ts` — barrel export.
- `apps/api/src/server.ts` — registered `/mcp` alongside existing REST routes (phase updated to `"3"`).
- `apps/api/tests/mcp.test.ts` — end-to-end MCP client integration tests against isolated `inMemoryDb` (zero Neon writes).
- `apps/api/MCP.md` — setup, authentication, tool catalog, high-value approval, and testing documentation.

### Verification Status
- Agent terminal remains blocked by missing `powershell` in `%PATH%`; user runs `pnpm install`, `pnpm typecheck`, `pnpm --filter @twiggy/api test`, and `pnpm build` locally.

## Phase 4A — Gemini Provider Adapter & Tool-Calling Engine (2026-12-22)

### Completed (Files Created / Modified)
- `apps/api/package.json` — added official `@google/genai` (`^1.20.0`).
- `apps/api/src/ai/types.ts` — provider-agnostic `LlmProvider`, `ConversationMessage`, `ToolCallRequest`, `ToolDeclaration`, and `LlmProviderError`.
- `apps/api/src/ai/system-instruction.ts` — concise, maintainable Twiggy Genie system instruction.
- `apps/api/src/ai/tool-registry.ts` — exact 8 `.strict()` Zod v4 tool definitions dispatching directly to Phase 2A services.
- `apps/api/src/ai/gemini.provider.ts` — `GeminiProvider` using `@google/genai` (`ai.models.generateContent`) with timeouts, error mapping, and DI client support.
- `apps/api/src/ai/orchestrator.ts` — `AgentOrchestrator` with history sanitization, untrusted-data framing, loop protection, and trace output.
- `apps/api/src/ai/index.ts` — barrel export.
- `apps/api/tests/ai.test.ts` — isolated mock-provider test suite (no Gemini key, no Neon writes).
- `apps/api/GEMINI.md` — architecture, security, configuration, and test documentation.
- `.env.example` — cleaned placeholder values (`GEMINI_API_KEY=`, `GEMINI_MODEL=`, redacted `DATABASE_URL` placeholder).

### Verification Status
- Agent terminal remains blocked by missing `powershell` in `%PATH%`; user runs `pnpm install`, `pnpm typecheck`, `pnpm --filter @twiggy/api test`, and `pnpm build` locally.

## Phase 4B — Authenticated Streaming Chat API (`POST /api/chat`) (2026-12-22)

### Completed (Files Created / Modified)
- `apps/api/src/ai/types.ts` — added `signal`, `LlmStreamChunk`, optional `generateStream?`, and typed `ChatStreamEvent`.
- `apps/api/src/ai/gemini.provider.ts` — implemented genuine incremental `generateStream()` via `@google/genai@1.52.0` `models.generateContentStream`, filtering out `part.thought === true`, preserving exact/omitted function-call IDs, and supporting `AbortSignal` + timeout.
- `apps/api/src/ai/orchestrator.ts` — added `summarizeToolResultForClient()` and `runTurnStream()` emitting `message_start`, `text_delta`, `tool_start`, `tool_result`, `tool_error`, `message_complete`, and `error`.
- `apps/api/src/routes/chat.routes.ts` — implemented Bearer-authenticated `POST /api/chat` SSE endpoint with strict Zod schema (rejects `role: "tool"`, `userId`, `highValueApproved`), 256 KiB body limit, per-user rate limit (`30/min`), proper SSE headers, flushHeaders, disconnect abort, and safe writes.
- `apps/api/src/server.ts` — wired `registerChatRoutes` with optional `llmProvider` DI for tests (phase updated to `"4B"`).
- `apps/api/tests/chat.test.ts` — isolated mock-provider SSE tests (zero Gemini calls, zero Neon writes).
- `apps/api/CHAT_API.md` — endpoint, auth, SSE events, `fetch()`+`ReadableStream` example, history limitations, and test docs.

### Verification Status
- Agent terminal remains blocked by missing `powershell` in `%PATH%`; user runs `pnpm typecheck`, `pnpm --filter @twiggy/api test`, and `pnpm build` locally.

## Phase 4C — Twiggy Genie Next.js Frontend (Discovery & Streaming Chat) (2026-12-22)

### Completed (Files Created / Modified)
- `apps/web/package.json` — added `lucide-react` (`^0.475.0`).
- `apps/web/src/app/globals.css` — warm ivory/cream + forest green + charcoal design system (tokens, typography, buttons, cards, badges, form controls, responsive breakpoints).
- `apps/web/src/app/layout.tsx` — configured `Fraunces` (display) & `Plus Jakarta Sans` (body) via `next/font/google`.
- `apps/web/src/lib/session.ts` — `sessionStorage`-scoped session token & draft prompt helpers.
- `apps/web/src/lib/sse.ts` — typed SSE event contract matching Phase 4B `POST /api/chat` + incremental `parseSseBuffer()`.
- `apps/web/src/lib/api.ts` — typed API client (`createEvalToken`, `searchRestaurants`, `fetchRestaurantMenu`, `streamChatTurn` using `fetch()` + `ReadableStream`).
- `apps/web/src/components/SiteHeader.tsx` — responsive Twiggy Genie header with active diet/city badge and profile reset.
- `apps/web/src/components/ToolTraceCard.tsx` — collapsible live tool execution trace card.
- `apps/web/src/components/DiscoveryPanel.tsx` — live restaurant list, exact-name-miss alert, menu viewer with spice (`0–5`), diet badges, conservative `UNKNOWN` allergen warnings, ₹30 delivery totals, and untrusted-description callout (no cart checkout/confirmation UI — reserved for Phase 4D).
- `apps/web/src/app/page.tsx` — polished landing page with brand preview card, safety guarantees, and clickable sample prompts.
- `apps/web/src/app/onboarding/page.tsx` — dining profile onboarding calling `POST /api/eval/token`.
- `apps/web/src/app/chat/page.tsx` — streaming SSE chat workspace with inline tool traces, Stop button (`AbortController`), and synced discovery panel.
- `apps/web/tests/sse.test.ts` — unit tests for incremental SSE frame parsing.

### Verification Status
- Agent terminal remains blocked by missing `powershell` in `%PATH%`; user runs `pnpm install`, `pnpm typecheck`, `pnpm --filter @twiggy/web test`, and `pnpm build` locally.


## Phase 5A — Backend hardening and real PostgreSQL verification (2026-12-25)

### Implemented
- Hardened Gemini streaming deadlines for stream startup and stalled chunks; abort and iterator cleanup are covered by tests.
- Applied a shared allow-list policy to standard Fastify CORS and raw SSE responses. Arbitrary origins are not reflected.
- Reconciled Prisma schema and the three missing migration files with the already-recorded Neon migration history by matching exact SQL checksums. Neon was inspected read-only; no production writes were issued.
- Updated GitHub Actions to use an isolated PostgreSQL 16 service and validate fresh migration deployment.
- Added a sanitized CI-only fixture under `data/ci/twiggy_genie_v1/`. The private full competition dataset remains gitignored.
- CI now seeds the fixture twice, verifies that rows are not duplicated, and checks stored foreign keys, closed/open status, spice level zero, allergen arrays, and evaluation-intent values.
- Added an opt-in real PostgreSQL API/MCP integration test. It creates a user token over HTTP, establishes a Streamable HTTP MCP session, checks all eight tool names, and completes catalog → cart → preview → place → replay → track → cancel.
- Split full-private-dataset integration tests behind `RUN_FULL_DATASET_TESTS=true`, separately from the small-dataset API integration flag.

### Verified
- Latest successful push CI: https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51763697533
- Latest successful PR CI: https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51763699821
- 45 tests passed; 4 full-dataset checks were skipped because the private original dataset is not checked into the repository.
- Fresh PostgreSQL migrations, fixture seed repeatability, fixture verification, typecheck, lint, and full monorepo build passed.

### Not yet verified
- Live Gemini API calls (requires a real API key in the test environment).
- Full 40-intent evaluation.
- Browser Playwright end-to-end suite.
- Production deployment and production database changes (intentionally deferred).

### Status
Core backend hardening and a real PostgreSQL-backed MCP order journey are verified. Continue with evaluation harness and adversarial coverage; keep deployment paused.


## Phase 6A — 40-intent evaluation runner prepared (2026-12-25)

### Implemented
- Added `scripts/evaluate-intents.mjs` and root command `pnpm eval:intents`.
- Runner reads the original 40-intent `intents.json`, obtains a fresh `POST /api/eval/token` token for each intent, calls the authenticated streaming `POST /api/chat`, and records SSE events, final responses, tool traces, tool errors, per-intent latency, aggregate tool counts, and average/P50/P95 latency.
- Added objective checks for search-city mismatch, contradictory budget flags, successful placement without preview, and high-value placement after a preview requiring approval.
- Runner requires explicit `EVAL_ALLOW_DATABASE_WRITES=true` and refuses non-loopback API hosts unless `EVAL_ALLOW_REMOTE=true`; it warns operators that order tools may write to the configured database.
- Evaluation JSON output is written under gitignored `eval-results/`; bearer tokens and Gemini credentials are never included in the report.
- Added `docs/EVAL_RESULTS.md` runbook with safe setup and command instructions.

### Verified
- Current CI at commit `4ceba4830bf3bdba2a7a504958809dea41dc01d9`: https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51764447939
- Typecheck, lint, fresh PostgreSQL migration deploy, sanitized fixture seeding twice, read-only fixture verification, all tests, and full workspace build passed.
- API suite: 34/34 passed. The real PostgreSQL integration test now verifies all eight MCP tools, search/menu/cart/preview/place/replay/track/cancel, high-value denial without approval, successful approval with server-issued token, bidirectional cross-user order isolation, and expired-token rejection.
- Overall: 45 tests passed; four private-full-dataset DB checks skipped because the original competition dataset is not in the repository checkout.

### Not yet run
- The 40-intent live Gemini evaluation has not been executed. It requires the original private `intents.json`, a running API connected only to a disposable test database, and a valid `GEMINI_API_KEY` configured in the API process environment.
- No Gemini API key was accessed or added to source control. Do not use production Neon for this run.

### Status
The Phase 6 runner is prepared; real model evaluation and semantic trace review remain open. Keep deployment paused.


## Phase 5B — Web checkout integration and Chromium browser smoke (2026-12-25)

### Implemented
- Removed temporary onboarding `console.log` diagnostics that exposed profile fields and session lifecycle details in the browser console.
- Connected safe and available menu dishes to the real `POST /api/cart/items` API with add-to-cart feedback, loading state, authentication-expiry handling, and cart refresh.
- Updated the discovery menu to show why an unsafe dish is blocked and only offer add-to-cart for safe, available dishes.
- Corrected the web order-preview request to send an explicit JSON `{}` body. Fastify rejects a bodyless POST request when the client sets `Content-Type: application/json`.
- Corrected the web order client to unwrap the API's `{ order, replayed }` response wrapper before the UI displays order ID and status.
- Added `scripts/e2e-web-smoke.mjs` and a CI Chromium job using a disposable PostgreSQL service. The script starts real API and Next.js servers; it stubs only the LLM SSE response so CI does not require a paid Gemini key.
- Browser scenario covers the 390px mobile landing layout, profile onboarding/session creation, SSE tool trace UI, real catalog/menu reads, and a peanut-containing menu item that is visibly blocked with no Add to cart button. It then adds a safe dish, verifies pricing/₹30 delivery fee, previews and places an order, tracks it and cancels it through the real REST API, then places a ₹2,500 high-value order only after the explicit approval endpoint succeeds.

### Verified
- Push CI passed on commit `ce88b0650f22db76887ee4f09ce6d0dddadbc480`: https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51768230413
- Fresh migrations, seed twice/idempotency, fixture verifier, typecheck, lint, unit tests, PostgreSQL-backed API/MCP security integration, Chromium install, browser smoke, and full workspace build all passed.
- The Chromium test specifically logged:
  - `Browser flow passed: onboarding → stream trace → allergen blocking → cart → preview → order → track → cancel.`
  - `Browser flow passed: high-value order stays blocked until explicit approval.`
  - `All Twiggy Genie browser smoke checks passed.`

### Scope and remaining gaps
- LLM stream content was deterministic and stubbed for the browser CI run; real Gemini connectivity and the live 40-intent evaluation remain pending.
- The original 40-intent dataset remains private and is not included in CI.
- Broader Playwright scenarios and full dataset-driven semantic/adversarial evaluation remain to be added.

### Status
The frontend discovery-to-checkout/order-management smoke journey now passes in Chromium against real API/database services. Continue with broader browser edge cases and live Gemini evaluation; keep deployment paused.


## 2026-12-25 — Personal accounts and Gemini provider correction

### Implemented
- Added personal account registration and login with normalized unique email addresses, 12-character minimum passwords, salted Node.js scrypt password hashes, short-lived per-session Bearer tokens, token-hash-only persistence, current-account inspection, and server-side logout revocation.
- Kept `POST /api/eval/token` unchanged for the evaluator. Personal accounts and evaluation identities remain distinct.
- Updated the web app to offer account creation and sign-in, retain the authenticated profile in the tab session, and revoke the server session when logging out.
- Added PostgreSQL integration coverage for duplicate registration, correct/incorrect password login, two independent account carts, logout revocation, and unaffected second-user sessions. Expanded Chromium E2E to cover signup, logout, and returning-user login.
- Corrected Gemini function-response messages to use the documented `output` / `error` response envelope; added HTTP-status classification and unit tests.
- Updated the default Gemini model to `gemini-3.8-flash`. The previous `gemini-2.5-flash` default is no longer the preferred model for new projects under current Google guidance.
- Added a real two-turn Gemini function-call round-trip diagnostic command: `pnpm --filter @twiggy/api check:gemini`. It uses only a harmless local echo tool and does not access the database or commerce endpoints.
- Updated local API development startup to load the repository-root `.env` automatically.

### Not yet verified
- The new account flow and provider changes have been committed to the working branch, but the CI run for the latest head is still required before calling them tested.
- No real Gemini key has been configured in this execution environment; the new live diagnostic has not been run. A valid key and project access are still required.
- The full 40-intent evaluation has not been run because it requires the original private dataset and a disposable PostgreSQL database with Gemini configured.

### Boundaries
- No PR merge, Vercel deployment, Neon production writes, migrations, or production-data changes were performed.


## 2026-12-25 — Primary product journey and screenshot UX hardening

### Main product priority
The first-class demo is now explicitly defined as natural-language request → matching dish cards → user-selected Add to cart → live cart with all-in pricing → explicit preview/confirmation → order placement → tracking/cancellation. Search-only and recommendation requests never silently add or place an order. A user who asks Genie to order something matching constraints may get an automatic dish selection and preview, but final placement still waits for an affirmative confirmation.

### Implemented
- Added a deterministic backend guard to preserve explicitly stated spice, budget and delivery-time constraints in every `search_restaurants` tool execution. More restrictive model-selected values are preserved. Streaming tool-start events carry the final filters used by the real REST discovery refresh.
- Added customer-facing human-readable diet/allergen blocking copy. Internal implementation fields such as `veg_type=nonveg` and the security label “Untrusted restaurant description” are no longer shown in the menu. Restaurant descriptions display as ordinary copy; backend untrusted-data isolation remains active.
- Updated the browser scenario to search for spicy vegetarian food under ₹300 and within 30 minutes, verify returned dish details and enforce the actual delivered-total/ETA bounds, add the dish to the real cart, use the real preview endpoint, and complete order/track/cancel. The separate >₹2,000 approval test uses a higher saved account budget while keeping the explicit request-level ₹300 filter.
- Fixed preview E2E SSE framing so the mocked model response uses real SSE event separators; the prior test had literal backslash characters, which prevented the preview tool event from being parsed.

### Verified
- Latest successful CI push run on `af504791bcc6adcd80b29bc8048106c8964e2047`: https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51793043144
- Shared 5, web 6, database 3 (4 private full-dataset checks skipped), and API 42 tests passed: **56 passed, 4 skipped**.
- Chromium browser smoke passed: natural-language constraints, matching dish display, humanized peanut block, real cart/preview/order/track/cancel, high-value approval gate, and personal account logout/login.
- Full TypeScript, ESLint, fresh PostgreSQL migrations/seed verification and workspace build all passed.

### Still open
- The browser's model SSE is stubbed in CI. The real Gemini tool-call round trip has not yet been validated with a real key.
- The 40-intent dataset evaluation has not yet been run.
- No Vercel deployment, PR merge or Neon production write was performed.


## Final hardening checkpoint — 2026-12-26 (pre-deployment)

### Completed and verified
- Personal signup/login, token revocation and per-user profile/cart/order isolation.
- Deterministic natural-language filters for spice, final budget including delivery, delivery time and minimum rating.
- Required new-order lifecycle: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
- Safe dish matches and rating information in sanitized tool summaries for streamed chat.
- Gemini Helium token-usage capture and evaluation report with 40-intent/13-template rates, task checks, tool calls, latency and estimated token-based cost.
- Manual GitHub Actions workflow for real Gemini evaluation using the original SHA-256-verified archive and disposable PostgreSQL.
- Root README, final architecture document and AI usage log.

### Latest pre-deployment verification
- GitHub Actions [run #51952187077 — success](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51952187077), commit 9317b492224ba76346a1e43d3ef25cdcb5e80e40.
- Fresh PostgreSQL migrations, migration-history check, repeat seed, fixture verification, TypeScript, ESLint, unit/API/MCP tests, mobile/desktop Chromium browser smoke, high-value approval + customer confirmation gates, account logout/login and full monorepo build: **passed**.
- CI stubs only the assistant SSE response; commerce/auth APIs and PostgreSQL are real in the browser test.
- **Not yet completed:** real Gemini Helium diagnostic and 25/40-intent evaluation. No score has been fabricated.
- **Deployment status:** no Vercel deployment or Neon production write/migration/seed occurred during this hardening checkpoint.

### Immediate release sequence
1. Add the repository Actions secret GEMINI_API_KEY (never paste the key into a commit or chat).
2. Run Gemini Helium evaluation (isolated PostgreSQL) with 2 intents.
3. If that passes, run 25 intents minimum; run all 40 where quota permits. Review failures and rerun after fixes.
4. Update docs/EVAL_RESULTS.md with genuine artifact metrics and reviewed examples.
5. Only after all gates are green, perform one consolidated production release and smoke-test REST, MCP, web chat and checkout.
