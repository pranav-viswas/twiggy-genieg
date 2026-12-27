# Twiggy Genie

**AI food discovery and ordering with a secure commerce API and remote MCP server.**

Describe a meal in natural language — for example, “Find spicy vegetarian food under ₹300 in 30 minutes, no peanuts.” Twiggy Genie returns safe catalogue matches, lets the customer choose a dish, maintains a personal cart, previews the final amount, waits for confirmation and supports order tracking.

## Feature summary

- Personal signup/login, saved diet/allergen/city/budget/address preferences, optional user-approved delivery coordinates and per-user cart/order isolation.
- Restaurant and dish discovery with city, cuisine, rating, spice, diet, allergens, delivered budget, open-status and ETA filters.
- Live cart with responsive +/− quantity controls, duplicate-dish merging, removal, itemized pricing, expiring order preview, explicit confirmation, ₹2,000 high-value approval, idempotent order placement, tracking and cancellation.
- Delivery route preview from a user-approved location pin, with restaurant and delivery markers, straight-line distance and ETA. It is an illustrative preview, not turn-by-turn navigation or courier GPS.
- Gemini Helium tool-calling agent with multi-turn context, quantity edits, safe same-restaurant dish swaps, one-question ambiguity handling, cart preview before checkout, and visible tool traces.
- Account-scoped preference memory based on the user's prior non-cancelled orders, plus SSE order-status updates written into the chat.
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

Add the API key as a GitHub repository Actions secret named GEMINI_API_KEY (do not paste it into chat or commit it). Open GitHub → Actions → Gemini Helium evaluation (isolated PostgreSQL) → Run workflow. Start with 2 intents, then run 25 (minimum requested) or all 40.

The workflow downloads and verifies the original archive, creates disposable PostgreSQL, checks a real Gemini function-call round-trip, runs the evaluator and uploads a JSON artifact. It does not use Neon production and does not deploy to Vercel. The evaluator records completed/task-passed intents, safety findings, tool errors and counts, average tool calls, average/P50/P95 latency, token usage and estimated cost.

Tool-enabled Gemini turns with an AI Studio/API key use `generateContent` (function calling is not supported by the Gemini Developer API's streaming endpoint); the application still streams SSE events and visible tool traces to the browser. Text-only turns can use provider token streaming.

The live 2-intent smoke and 25-intent evaluation are release gates; do not claim their scores until the corresponding JSON artifact exists. Real metrics must be copied to docs/EVAL_RESULTS.md and summarised here only after inspection. The hardening branch is not yet production-ready until those gates and the browser/backend CI all pass.

## Verification snapshot

Baseline production release remains at the saved checkpoint branch `checkpoint/submission-stable-2026-12-26`. The isolated M4 hardening branch validation [run #344](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52061206540) passed on 27 December 2026, including PostgreSQL migrations/seeding, typecheck, lint, unit and DB-backed API/MCP tests, browser smoke tests, and full workspace build.

The browser smoke test stubs the model SSE stream; auth, catalog, cart, order approval and commerce operations use the real Fastify server and disposable PostgreSQL. The separate real Gemini evaluation did not start because the GitHub Actions secret `GEMINI_API_KEY` was missing; no live-model score is claimed. The evaluation branch has not been merged or deployed to Vercel.

## Project documents

- Architecture: ARCHITECTURE.md
- Phase plan: docs/IMPLEMENTATION_PLAN.md
- Requirements traceability: docs/REQUIREMENTS_TRACEABILITY.md
- Dataset audit: docs/DATASET_AUDIT.md
- Evaluation runbook/results: docs/EVAL_RESULTS.md
- AI usage log: docs/AI_USAGE.md
- Phase log: PHASE_LOG.md
