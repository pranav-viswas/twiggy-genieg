# Twiggy Genie — Requirements Traceability Matrix (`Phase 0`)

This matrix maps every explicit requirement from the project brief to its planned system component, design mechanism, and verification test. No requirement may be skipped silently.

---

## 1. Core System Components

| ID | Requirement | Component(s) | Planned Implementation | Planned Test(s) |
| :--- | :--- | :--- | :--- | :--- |
| **SYS-01** | Restaurant discovery & filtering (city, cuisine, rating, spice, diet, allergen, budget, delivery time) | Commerce API, DB | `GET /api/restaurants` + shared `RestaurantService.search()` backed by PostgreSQL indexes & Prisma queries | Vitest integration tests + seed fixtures |
| **SYS-02** | Menu retrieval | Commerce API, DB | `GET /api/restaurants/:id/menu` + `MenuService.getMenu()` returning dishes, spice level (`0–5`), allergens, diet flags, open status | Vitest integration tests |
| **SYS-03** | User-specific carts | Commerce API, DB | `Cart` + `CartItem` tables scoped to `userId` derived from auth token; `version` integer incremented on every mutation | Vitest isolation tests (User A cannot read/mutate User B's cart) |
| **SYS-04** | Pricing & delivery estimates | Commerce API | Pure deterministic `PricingService` (subtotal, taxes, delivery fee, total in **paise/integer**, ETA = prep + delivery estimate) | Vitest unit tests (rounding, empty cart, thresholds) |
| **SYS-05** | Order placement, tracking, cancellation & simulated lifecycle | Commerce API, DB | `Order`, `OrderItem`, `OrderEvent` tables; transactional placement; deterministic status progression (`CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus `CANCELLED` before cutoff) | Vitest lifecycle & cancellation-rule tests |
| **SYS-06** | Remote Streamable HTTP MCP Server | MCP Server | Official MCP TypeScript SDK (`@modelcontextprotocol/server` + `@modelcontextprotocol/node` v2 or `@modelcontextprotocol/sdk` v1 verified in Phase 1) mounted on `/mcp` | MCP client integration test over HTTP |
| **SYS-07** | Bearer-token auth for MCP | Auth / MCP Server | Fastify `preHandler` verifying `Authorization: Bearer <token>` against hashed token record in DB (`eval_token` or user session token) | Vitest auth tests (missing, invalid, expired, revoked token → `401`) |
| **SYS-08** | Web app with AI streaming chat | Web App (Next.js) | Next.js App Router + streaming SSE endpoint `/api/chat` calling LLM with MCP tools | Playwright E2E chat flow test |
| **SYS-09** | Visible tool execution traces | Web App | Structured SSE events (`tool_start`, `tool_result`, `tool_error`) rendered as collapsible trace cards | Playwright E2E asserting trace visibility |
| **SYS-10** | Live cart updates, order preview & confirmation UI | Web App | Side panel synced from authoritative API state after cart/preview tool events; explicit confirm button (no silent auto-confirm) | Playwright E2E cart + confirm button test |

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
