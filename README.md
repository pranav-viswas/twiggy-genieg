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

The isolated evaluation workflow uses the repository Actions secret `GEMINI_API_KEY`, verifies the original dataset archive, and runs against disposable PostgreSQL. It does not write to Neon production or deploy to Vercel.

Tool-enabled turns authenticated with an AI Studio API key use `generateContent` because the Gemini Developer API does not support streaming function calls. Twiggy Genie still streams its response lifecycle and tool traces to the browser over SSE; text-only model turns can use token streaming.

**Real smoke result:** run [#52098481637](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52098481637) passed the Gemini tool-call round-trip diagnostic, then attempted 2 competition intents. Neither intent completed: one upstream 503 after the restaurant-search tool, and one upstream 504 before a tool call. Task pass rate was 0/2. One safe candidate met the first intent's vegetarian, no-peanut, spice, budget and ETA checks, but the model failed before producing a final reply. No safety violations were observed in the partial traces; this is not a complete safety certification.

The evaluator reports attempted latency for failed requests and will mark model cost unavailable when usage metadata is missing. A 25-intent run is the required M6 gate; all 40 may be run if provider availability and quota permit. Do not claim 25/40 pass rates until the corresponding JSON artifact is inspected and the measured results are recorded in `docs/EVAL_RESULTS.md`.

## Verification snapshot

The latest hardening-branch backend checks [run #52099371033](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52099371033) passed workspace typecheck, lint, API/MCP/database integration tests, browser smoke and full workspace build. The browser regression clicked the cart `+` and `−` controls and verified the actual payable total changed and returned.

The real Gemini 2-intent smoke [run #52098481637](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/52098481637) passed the function-call diagnostic but its agent turns returned upstream 503 and 504 errors. It produced no completed intent or usable token/cost metadata. The 25-intent evaluation remains the M6 release gate.

The hardening work is on draft PR #4 and has not been merged or deployed. Production `main` and its Vercel deployment remain unchanged.

## Project documents

- Architecture: ARCHITECTURE.md
- Phase plan: docs/IMPLEMENTATION_PLAN.md
- Requirements traceability: docs/REQUIREMENTS_TRACEABILITY.md
- Dataset audit: docs/DATASET_AUDIT.md
- Evaluation runbook/results: docs/EVAL_RESULTS.md
- AI usage log: docs/AI_USAGE.md
- Phase log: PHASE_LOG.md
