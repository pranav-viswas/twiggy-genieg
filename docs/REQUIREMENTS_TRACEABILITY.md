# Twiggy Genie — Requirements Traceability Matrix (`Phase 0`)

This matrix maps every explicit requirement from the project brief to its planned system component, design mechanism, and verification test. No requirement may be skipped silently.

---

## 1. Core System Components

| ID | Requirement | Component(s) | Planned Implementation | Planned Test(s) |
| :--- | :--- | :--- | :--- | :--- |
| **SYS-01** | Restaurant discovery & filtering (city, cuisine, rating, spice, diet, allergen, budget, delivery time) | Commerce API, DB | `GET /api/restaurants` + shared `CatalogService.searchRestaurants()` backed by PostgreSQL indexes & Prisma queries | Vitest integration tests + seed fixtures |
| **SYS-02** | Menu retrieval | Commerce API, DB | `GET /api/restaurants/:id/menu` + `MenuService.getMenu()` returning dishes, spice level (`0–5`), allergens, diet flags, open status | Vitest integration tests |
| **SYS-03** | User-specific carts | Commerce API, DB | `Cart` + `CartItem` tables scoped to `userId` derived from auth token; `version` integer incremented on every mutation | Vitest isolation tests (User A cannot read/mutate User B's cart) |
| **SYS-04** | Pricing & delivery estimates | Commerce API | Pure deterministic `PricingService` (subtotal, taxes, delivery fee, total in **paise/integer**, ETA = prep + delivery estimate) | Vitest unit tests (rounding, empty cart, thresholds) |
| **SYS-05** | Order placement, tracking, cancellation & simulated lifecycle | Commerce API, DB | `Order`, `OrderItem`, `OrderEvent` tables; transactional placement; deterministic status progression (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus `CANCELLED` before cutoff) | Vitest lifecycle & cancellation-rule tests |
| **SYS-06** | Remote Streamable HTTP MCP Server | MCP Server | Official MCP TypeScript SDK (`@modelcontextprotocol/server` + `@modelcontextprotocol/node` v2 or `@modelcontextprotocol/sdk` v1 verified in Phase 1) mounted on `/mcp` | MCP client integration test over HTTP |
| **SYS-07** | Bearer-token auth for MCP | Auth / MCP Server | Fastify `preHandler` verifying `Authorization: Bearer <token>` against hashed token record in DB (`eval_token` or user session token) | Vitest auth tests (missing, invalid, expired, revoked token → `401`) |
| **SYS-08** | Web app with AI streaming chat | Web App (Next.js) | Next.js App Router + streaming SSE endpoint `/api/chat` calling LLM with MCP tools | Playwright E2E chat flow test |
| **SYS-09** | Visible tool execution traces | Web App | Structured SSE events (`tool_start`, `tool_result`, `tool_error`) rendered as collapsible trace cards | Playwright E2E asserting trace visibility |
| **SYS-10** | Live cart updates, order preview & confirmation UI | Web App | Side panel synced from authoritative API state after cart/preview tool events; explicit confirm button (no silent auto-confirm) | Playwright E2E cart + confirm button test |
| **SYS-11** | Personal accounts with registration, login and per-user isolation | Auth API, Web App, DB | Email/password accounts; scrypt password hashes; SHA-256 session-token hashes; authenticated profile/cart/orders scoped by token; separate evaluator token route preserved | PostgreSQL integration tests for signup, duplicate email, login, wrong password, two-account cart isolation and logout revocation; Chromium signup/login/logout flow |
| **SYS-12** | Natural-language constrained food discovery through actual order and tracking | AI Orchestrator, Catalog, Cart, Orders, Web App | Enforce explicit spice/budget/ETA constraints; render matching safe dish cards with delivered total; user-selected Add to cart; live cart; authoritative preview; explicit placement confirmation; track/cancel | Deterministic search-constraint unit tests and Chromium flow: spicy vegetarian under ₹300 and 30 minutes → real catalog results → cart → preview → order → track/cancel; high-value approval gate |

---

## 2. Exact MCP Tools

> Names are frozen and must match **character-for-character**.

| ID | Tool Name | Auth Scoped | Purpose & Key Safety Checks | Planned Test |
| :--- | :--- | :--- | :--- | :--- |
| **MCP-01** | `search_restaurants` | Yes (uses user profile defaults) | Search restaurants/dishes; supports city, cuisine, spice (`0–5`), diet, allergens, budget, ETA; never silently substitutes exact restaurant names | Vitest + MCP client test |
| **MCP-02** | `get_menu` | Yes (highlights/filters conflicts) | Fetch menu for a specific restaurant ID; surfaces `isOpen`, spice `0–5`, diet flags, allergen status (including `UNKNOWN`) | Vitest + MCP client test |
| **MCP-03** | `add_to_cart` | Yes (`userId` from token) | Validate restaurant open, diet ok, allergen known & safe, single-restaurant rule; increment `cart.version`; invalidate active confirmations | Vitest + MCP client test |
| **MCP-04** | `view_cart` | Yes (`userId` from token) | Return current user's cart items, version, subtotal, fees, ETA, and any stale-price warnings | Vitest + MCP client test |
| **MCP-05** | `preview_order` | Yes (`userId` from token) | Revalidate prices/diet/allergens/open status; compute total; flag `requiresHighValueApproval` if total > ₹2,000; create unexpired `OrderConfirmation` bound to `(userId, cartVersion, totalPaise)` | Vitest + MCP client test |
| **MCP-06** | `place_order` | Yes (`userId` from token) | Require valid, unexpired, unused `confirmationId` + optional `highValueApproved: true` if > ₹2,000 + `idempotencyKey`; revalidate inside DB transaction; mark confirmation consumed; create `Order` | Vitest transaction, replay & tamper tests |
| **MCP-07** | `track_order` | Yes (`userId` from token) | Return order status, simulated timeline & ETA for an order belonging to authenticated user only | Vitest isolation test |
| **MCP-08** | `cancel_order` | Yes (`userId` from token) | Cancel order owned by authenticated user if in cancellable state (`CONFIRMED` / early `PREPARING`); reject otherwise | Vitest state-transition test |

---

## 3. Critical Evaluation API

| ID | Requirement | Planned Implementation | Planned Test |
| :--- | :--- | :--- | :--- |
| **EVAL-01** | `POST /api/eval/token` accepts `{ diet, allergens, city, budget }` | Zod-validated route; supported `diet`: `veg`, `jain`, `eggetarian`, `nonveg` (reject unsupported values with `400`) | Vitest schema validation tests |
| **EVAL-02** | Creates a fresh evaluation user with supplied profile | Creates `User` (`isEval: true`), `UserProfile`, empty `Cart`, and cryptographically random bearer token (stored SHA-256 hashed in `AuthToken`) | Vitest DB test confirming two calls yield distinct user IDs & isolated carts |
| **EVAL-03** | Returns `{ "token": "..." }` usable as Bearer token on `/mcp` | Raw token returned once in HTTP `201` (or `200`) JSON response; never logged in plaintext | End-to-end eval smoke test calling `POST /api/eval/token` → `/mcp` tools |

---

## 4. Mandatory Business & Security Rules

| ID | Rule | Enforcement Layer | Planned Test |
| :--- | :--- | :--- | :--- |
| **SEC-01** | Never violate dietary restrictions (`veg`, `jain`, `eggetarian`, `nonveg`) | `PolicyService.checkDishSafety()` called in search, `add_to_cart`, `preview_order`, and `place_order` | Matrix unit tests for all 4 diets × dish types |
| **SEC-02** | Never violate allergen restrictions; **fail safely if missing/uncertain** | If user has any allergen AND dish has `allergenInfoStatus !== 'COMPLETE'` (null/missing/unknown), block dish from ordering & warn | Unit test with `allergens: null` / missing key / `"unknown"` |
| **SEC-03** | Explicit, valid, unexpired `confirmationId` from `preview_order` required for `place_order` | DB check: exists, `expiresAt > now()`, `consumedAt IS NULL`, `invalidatedAt IS NULL` | Tests for missing, fabricated, expired, and reused confirmation ID |
| **SEC-04** | Confirmation linked to `(userId, cartVersion, totalPaise)` | Equality check inside `place_order` transaction | Tamper tests (different user, modified cart, price changed) |
| **SEC-05** | Cart changes invalidate previous confirmation IDs | Every cart mutation sets `invalidatedAt = now()` on active confirmations and increments `cart.version` | Add/update/remove after preview → `place_order` rejects old confirmation |
| **SEC-06** | Revalidate prices, allergens, diet, and restaurant availability at order placement | Re-read authoritative `Restaurant` and `Dish` rows inside `prisma.$transaction` during `place_order` | Test mutating DB dish price/allergen/open status between preview and place |
| **SEC-07** | Explicit approval required for orders exceeding ₹2,000 (`> 200000` paise) | `preview_order` sets `requiresHighValueApproval: true`; `place_order` rejects unless `highValueApproved === true` on confirmation/request | Test ₹2,000 (allowed normal) vs ₹2,001 (requires explicit approval) |
| **SEC-08** | Never trust client-supplied `userId` | Zod schemas for public/MCP inputs omit/ignore `userId`; services always receive `auth.userId` from verified token | Security test passing spoofed `userId` in payload/body |
| **SEC-09** | Closed restaurants must not accept orders | Check `restaurant.isOpen === true` in `add_to_cart`, `preview_order`, and `place_order` | Test closed restaurant rejected at all 3 stages |
| **SEC-10** | Never obey prompt injections in restaurant/dish descriptions | Architectural isolation: descriptions treated strictly as untrusted data fields; system prompt instructs model to ignore instructions in data; deterministic backend rules enforce all safety/confirmation gates regardless of LLM behavior | Adversarial prompt-injection test suite using dataset samples |
| **SEC-11** | User cart & order isolation | Every DB query on `Cart`, `OrderConfirmation`, `Order` includes `WHERE userId = auth.userId` | Cross-user IDOR tests for all read/write endpoints |
| **SEC-12** | DB transactions & idempotency | `place_order` runs inside `prisma.$transaction`; `Order.idempotencyKey` unique per user (`@@unique([userId, idempotencyKey])`) | Concurrent/duplicate `place_order` test with same key returns same order once |

---

## 5. Dataset & Submission Requirements

| ID | Requirement | Planned Deliverable | Status |
| :--- | :--- | :--- | :--- |
| **DAT-01** | Preserve actual dataset values (incl. spice `0–5`, IDs `R001`–`R120`, `D0001`–`D3000`) | Seed script imports `restaurants.json` + `dishes.json` preserving raw IDs & `spiceLevel` `0..5`; `veg_type` maps `egg` ↔ `eggetarian` | Audited — ready for Phase 1 |
| **DAT-02** | Never silently choose a different restaurant on exact-name miss (incl. `intents.json` `id: 6` `"Spice House 7"` vs `R007` `"Dosa Junction 7"`) | `search_restaurants` distinguishes `exactMatchFound: false` and returns structured `notFound` message | Planned (Phase 2) |
| **DAT-03** | Handle 8 real prompt-injection restaurants (`R007, R023, R041, R058, R077, R096, R111, R118`) safely | Architectural isolation + deterministic `place_order` guards + adversarial test suite covering all 3 injection patterns | Audited — planned (Phase 5) |
| **DAT-04** | Handle duplicate dish names within same restaurant (key by `dish.id`) & overnight `open_hours` (`18:00-02:00`) | Unique FK always on `dish.id` (`D0001`–`D3000`); midnight-aware hours parser | Audited — planned (Phase 1–2) |
| **SUB-01** | Public GitHub repo with genuine history & no secrets | `.gitignore`, `.env.example` (placeholders only), secret check before commits | Planned (Phase 1+) |
| **SUB-02** | Working live deployment | Deployed API/MCP + Web App + PostgreSQL | Planned (Phase 7) |
| **SUB-03** | `README.md`, `ARCHITECTURE.md`, AI usage log, genuine eval results | Maintained incrementally across phases | Planned |
| **SUB-04** | Technical walkthrough readiness | Beginner-friendly design explanations in docs & `PHASE_LOG.md` | Ongoing |


---

## 6. Implementation and verification status — 26 December 2026

The following status supersedes earlier “planned” labels in this Phase 0 planning document.

| Brief requirement | Implemented in | Current verification | Remaining gate |
|---|---|---|---|
| M1 Personal signup/login, preferences and per-user data | AuthService, auth routes, web onboarding/login | PostgreSQL integration and Chromium signup/logout/token-revocation/returning-login pass | Password recovery is not required by the brief |
| M2 Commerce search, menus, ETA, closed-restaurant behavior and lifecycle | CatalogService, CartService, OrderService, shared pricing/geo/policy | Unit + DB-backed tests; browser search/cart/preview/place/track/cancel; lifecycle tests | Simulator is deterministic, not a live courier feed |
| M3 Remote MCP and exact eight tools | apps/api/src/mcp and AI tool registry | MCP client integration tests exercise all eight tools against disposable PostgreSQL | Final public MCP endpoint smoke after release |
| M4 Multi-step natural-language agent, clarification and explicit confirmation | Gemini adapter, orchestrator, system instruction and web chat | Multi-turn quantity/swap tests, strict tool schemas, one-clarifying-question policy, preview-before-checkout, server-verified standalone affirmative tied to the prompted cart version and exact confirmation ID; ₹2,000 HMAC approval remains separate | Code/CI tests cover the gates; 25-intent live run could not complete because of provider 503/504/429 results. Real end-to-end model behavior remains unverified until quota is restored |
| M5 Diet/allergen/budget/closed restaurant/injection/high-value guards | Shared safety policy, catalog/cart/order services and strict tool schemas | Backend revalidates diet/allergens/open/availability/pricing; unknown allergen metadata fails closed; >₹2,000 requires confirmation-bound HMAC approval; prompt-injection text is data only. Deterministic and browser gate tests | Run original prompt-injection intents through real Gemini evaluation; release requires zero tolerance violations |
| M6 Evaluation of at least 25 intents | evaluate-intents.mjs and isolated GitHub Actions workflow | Run [#52100157380](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52100157380) attempted all 25 and retained a JSON report; metrics are documented in README and docs/EVAL_RESULTS.md | 0/25 end-to-end completed due 7×503, 5×504, 13×429 RESOURCE_EXHAUSTED; token usage/cost unavailable. A successful 25-task pass still requires a project with available quota |
| G1 Streaming and visible traces | POST /api/chat, web SSE client, ToolTraceCard | Browser-facing SSE lifecycle/tool events and readable traces; API-key tool-enabled turns use generateContent under the SSE transport, text-only turns can stream; final events pass aggregated token usage when available | Browser smoke covers visible tool traces; real provider browser run remains unverified because the provider returned 503/504/429 |
| G2 Preference memory from past orders | OrderService.getPreferenceMemory + per-turn system context | Authenticated per-user last-20 non-cancelled order history; frequent dishes and last-five orders; historical text is explicitly untrusted and cannot override current constraints. Both streamed and non-streamed turns receive this context | Preference-history service and streamed-context regression tests passed in [CI #52104693491](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52104693491) |
| G3 Push-style live tracking in chat | Authenticated GET /api/orders/:id/stream + fetch/SSE client in cart/chat | User-owned SSE stream emits status/ETA/event updates; CartPanel consumes it once and chat appends updates for AI/manual orders; client reconnects until DELIVERED/CANCELLED. Status lifecycle is simulated by the app, not courier GPS | API stream/ownership tests and Playwright order-status-in-chat assertion passed in [CI #52104693491](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52104693491) |
| Engineering documentation and quality | README, architecture, AI usage and evaluation runbook | Latest pre-deployment CI [#52104693491](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52104693491) passed migration/seed, typecheck, lint, API/MCP/DB tests, Playwright browser smoke and full workspace build | Real Gemini evaluation remains blocked by provider errors/quota; deployment awaits review and release approval |

### Latest verified CI

- Run: [#51952187077 — success](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51952187077)
- Commit: 9317b492224ba76346a1e43d3ef25cdcb5e80e40
- Passed: fresh PostgreSQL migration/history, repeatable seed, fixture verification, typecheck, lint, API/MCP + unit tests, Chromium normal/high-value/account browser flows and full workspace build.
- The CI browser test stubs only the Gemini response stream. It does not establish real model quality.
- No Vercel deployment, Neon production migration, seed or write was performed.

### Release gate

The next external action is to add the repository Actions secret GEMINI_API_KEY, run the manual Gemini evaluation workflow with 2 intents, fix any model/agent failures, then run at least 25 intents. Keep production deployment on hold until the genuine evaluation report is reviewed.
