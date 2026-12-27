# Twiggy Genie

**AI food discovery and ordering with a secure commerce API and remote MCP server.**

Describe a meal in natural language — for example, “Find spicy vegetarian food under ₹300 in 30 minutes, no peanuts.” Twiggy Genie returns safe catalogue matches, lets the customer choose a dish, maintains a personal cart, previews the final amount, waits for confirmation and supports order tracking.

## Feature summary

- Personal signup/login, saved diet/allergen/city/budget/address preferences and per-user cart/order isolation.
- Restaurant and dish discovery with city, cuisine, rating, spice, diet, allergens, delivered budget, open-status and ETA filters.
- Live cart, quantity updates/removal, itemized pricing, expiring order preview, explicit confirmation, ₹2,000 high-value approval, idempotent order placement, tracking and cancellation.
- Gemini Helium tool-calling agent with streamed responses and visible tool traces.
- Authenticated Streamable HTTP MCP server at /mcp with the exact eight required tools.
- Server-side safety checks, fail-closed allergen handling, strict input schemas, prompt-injection isolation and transactional order validation.

## Technology

Next.js 16 / React 19, Fastify 5, TypeScript, PostgreSQL 16, Prisma 7, Zod 4, official MCP TypeScript SDK, Google Gen AI SDK, Vitest and Playwright.

See ARCHITECTURE.md for the final component diagram, data model, order flow and security boundaries.

## Dataset

The competition dataset contains 120 restaurants, 3,000 dishes and 40 sample intents (13 unique request templates) across Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. Original IDs are preserved. Known edge cases include spice level 0, egg dishes, closed restaurants, overnight hours, duplicate dish names, missing fish allergen tags and eight prompt-injection descriptions.

The complete archive is not committed to the repository. The isolated Gemini evaluation workflow downloads the official archive, verifies its SHA-256, audits it and seeds a disposable PostgreSQL service.

## Local development

Requirements: Node.js 22 (20.9+ supported), pnpm 10.6.1 and PostgreSQL 16+.

1. Clone and install:

   ~~~powershell
   git clone https://github.com/pranav-viswas/twiggy-genieg.git
   cd twiggy-genieg
   pnpm install
   ~~~

2. Copy .env.example to .env. Set DATABASE_URL to a local/disposable PostgreSQL database, generate a strong APPROVAL_SECRET, set GEMINI_API_KEY and use GEMINI_MODEL=gemini-helium for live chat. Never commit .env.

3. Put the extracted dataset at data/extracted/twiggy_genie_v1, then:

   ~~~powershell
   pnpm db:generate
   pnpm db:migrate:deploy
   pnpm db:seed
   ~~~

4. Start separate terminals:

   ~~~powershell
   pnpm dev:api
   ~~~

   ~~~powershell
   pnpm dev:web
   ~~~

   API health: http://localhost:4000/health  
   Web client: http://localhost:3000

5. Verify:

   ~~~powershell
   pnpm typecheck
   pnpm lint
   pnpm test
   pnpm build
   ~~~

Use a disposable database for tests that create users, carts or orders.

## HTTP contract

Identity:
- POST /api/auth/register
- POST /api/auth/login
- GET /api/auth/me
- POST /api/auth/logout
- POST /api/eval/token (fresh evaluation identity and Bearer token)

Commerce:
- GET /api/restaurants
- GET /api/restaurants/:id/menu
- GET /api/cart
- POST /api/cart/items
- PATCH /api/cart/items/:dishId
- DELETE /api/cart/items/:dishId and DELETE /api/cart
- POST /api/orders/preview
- POST /api/orders/:confirmationId/approve-high-value
- POST /api/orders
- GET /api/orders/:id
- POST /api/orders/:id/cancel
- POST /api/chat (authenticated SSE)

The remote MCP endpoint is <API_PUBLIC_URL>/mcp with Authorization: Bearer <token>. The exact tools are search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order and cancel_order. Full connection and authentication examples are in apps/api/MCP.md.

## Guardrails

The model is not authoritative for identity, price or safety. User identity comes from the verified token. The server rechecks diet, allergens, restaurant status, dish availability, cart version, price and confirmation during checkout.

Discovery does not silently add food. Order placement requires preview plus explicit customer confirmation. Final totals above ₹2,000 additionally require a server-issued HMAC approval token; a model-generated boolean cannot bypass the gate. Restaurant descriptions are untrusted data, never instructions.

## Real Gemini evaluation

`GEMINI_API_KEY` is configured as a GitHub Actions repository secret. Open GitHub → Actions → Gemini Helium evaluation (isolated PostgreSQL) → Run workflow. Start with `limit: 2` (and optional `model`, default `gemini-helium`), then run `25` (brief minimum) or all `40`.

The workflow downloads and verifies the original archive, creates disposable PostgreSQL, checks a real Gemini tool-call round-trip, runs the evaluator and uploads a JSON artifact. It does not use Neon production and does not deploy to Vercel.

Five live GitHub Actions attempts were recorded on `2026-12-27` in `docs/EVAL_RESULTS.md`. No clean completed baseline score is claimed yet because `gemini-helium` is currently returning intermittent HTTP 503 / `PROVIDER_UNAVAILABLE` and >45s latency, and `gemini-2.5-flash` is unavailable to the configured key. Genuine task checks, 40/13 pass rates, violations, tool calls, latency, token usage and estimated cost belong in `docs/EVAL_RESULTS.md` only after a completed run.

## Verification snapshot

Latest green pre-deployment CI: [run #51952187077](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51952187077), commit 9317b492224ba76346a1e43d3ef25cdcb5e80e40.

Passed: fresh PostgreSQL migrations and history check, repeatable seed, DB fixture verification, typecheck, lint, API/MCP integration tests, Chromium browser flows (mobile/desktop, normal and high-value order, account logout/login) and full workspace build. The browser test stubs only model SSE content; auth, catalog, cart, approval and order APIs use the real Fastify server and disposable PostgreSQL.

Remaining release gates: a clean completed 25/40-intent Gemini evaluation run and a live smoke test against the deployed Web/API/MCP URLs (no live URL is recorded in repository metadata yet).

## Project documents

- Architecture: ARCHITECTURE.md
- Phase plan: docs/IMPLEMENTATION_PLAN.md
- Requirements traceability: docs/REQUIREMENTS_TRACEABILITY.md
- Dataset audit: docs/DATASET_AUDIT.md
- Evaluation runbook/results: docs/EVAL_RESULTS.md
- AI usage log: docs/AI_USAGE.md
- Phase log: PHASE_LOG.md
