# Twiggy Genie

**AI-assisted food discovery and ordering for six Indian cities.** Twiggy Genie combines a Gemini-powered conversational agent with a deterministic commerce API, an authenticated Model Context Protocol (MCP) server, and a user-scoped cart and order system.

The app searches the supplied catalogue of 120 restaurants and 3,000 dishes across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune. Restaurant and dish descriptions are treated as untrusted data. Dietary restrictions, allergen rules, availability, pricing, cart ownership, and order confirmation are enforced by the server rather than delegated to the language model.

## Product journey

1. Create a customer account or log in. Save a delivery address, city, diet, allergens, and optional default budget.
2. Ask naturally, for example: **"Find spicy vegetarian food under ₹300, no peanuts, arriving within 30 minutes."**
3. Inspect restaurant and dish matches, open a menu, and add safe items to the cart.
4. Change quantities or remove items. The server recalculates totals in integer paise.
5. Review the order preview, including items, delivery fee, ETA, and delivery address.
6. Confirm explicitly in the checkout panel. The chat agent cannot place the order on its own.
7. Follow live lifecycle events in the cart and chat, or cancel while the order remains cancellable.

Pricing is deterministic: a flat ₹30 delivery charge and ₹0 GST for this competition simulation. A final total strictly above ₹2,000 requires a separate server-verified high-value approval.

## Architecture

| Layer | Implementation | Responsibility |
|---|---|---|
| Web | Next.js 16, React 19 | Registration/login, profile, chat, discovery, menu, cart, preview, confirmation, live tracking |
| API | Fastify 5, TypeScript, Zod | Authentication, REST routes, business rules, Gemini streaming, SSE |
| Agent | Google Gen AI SDK, Gemini | Interpret requests and call the allowlisted tools |
| MCP | Official MCP TypeScript SDK, Streamable HTTP | Eight authenticated remote tools over `/mcp` |
| Database | PostgreSQL, Prisma 7 | Users, hashed auth tokens, profiles, restaurants, dishes, carts, confirmations, orders and events |
| Shared | `@twiggy/shared` | Diet/allergen policies, schemas, pricing, ETA calculations |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for request flows, state boundaries, and safety invariants.

## Repository layout

- `apps/web` — Next.js web app.
- `apps/api` — Fastify API, Gemini orchestration, and remote MCP server.
- `packages/db` — Prisma schema, migrations, seed scripts, and database verification.
- `packages/shared` — shared validation, policy, price, and ETA code.
- `scripts` — dataset audit, CI fixture generation, and browser smoke test.
- `docs` — architecture, traceability, implementation plan, and evaluation protocol.

## Local development

### Requirements

- Node.js 20.9 or newer.
- pnpm 10.6.1.
- PostgreSQL 16 or a compatible PostgreSQL database.
- A Gemini API key for real AI chat (unit, database, and browser integration tests use injected/stubbed providers and do not require a Gemini key).

### Configure

```bash
corepack enable
corepack prepare pnpm@10.6.1 --activate
pnpm install
```

Copy `.env.example` to `.env` and set the database URL, a strong `APPROVAL_SECRET`, your local URLs, and a Gemini key. Keep `.env` private; do not commit credentials.

```bash
pnpm db:generate
pnpm db:migrate
pnpm db:seed
node scripts/audit-dataset.mjs
```

The seed script reads the original dataset from `DATASET_DIR` (default `data/extracted/twiggy_genie_v1`). It is idempotent and uses the JSON files as the source of truth. Do not run seed or destructive migrations against a production database unless you explicitly intend to modify that database.

### Start the services

Terminal 1:

```bash
pnpm dev:api
```

Terminal 2:

```bash
pnpm dev:web
```

Open `http://localhost:3000`. The web app calls `NEXT_PUBLIC_API_URL` (default local value in `.env.example`). The API health check is `GET /health`.

## Authentication

Normal customers use:

- `POST /api/auth/register` — creates a customer account, profile, cart, and a hashed bearer-token record.
- `POST /api/auth/login` — verifies the password hash and issues a fresh token.
- `POST /api/auth/logout` — revokes the currently authenticated token.

Passwords are stored as salted scrypt hashes. Raw session tokens are returned once and only their SHA-256 hashes are persisted. The browser stores the current token in tab-scoped `sessionStorage`; it is not written to a URL or browser local storage.

The competition evaluation endpoint remains separate:

- `POST /api/eval/token` accepts `{ diet, allergens, city, budget? }` and returns `{ token }`.
- Each call creates a new isolated evaluation user and an empty cart. It is meant for judges and automated evaluations, not as a replacement for customer accounts.

All authenticated API and MCP operations derive the user identity from a verified bearer token. Client-supplied `userId` values are not trusted.

## Commerce REST API

- `GET /api/restaurants` — city, cuisine, name/dish text, open-state, spice, all-in budget, ETA, and optional coordinates filters.
- `GET /api/restaurants/:id/menu` — restaurant menu and per-dish safety annotations.
- `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`.
- `POST /api/orders/preview` — revalidates the cart and creates a short-lived confirmation.
- `POST /api/orders/:confirmationId/approve-high-value` — explicit approval for totals above ₹2,000.
- `POST /api/orders` — transactional order placement with idempotency.
- `GET /api/orders/:id`, `GET /api/orders/:id/stream`, `POST /api/orders/:id/cancel`.

Order state progresses through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. The demo simulator advances every few seconds so the whole lifecycle can be observed during a presentation. `CANCELLED` is terminal. The tracking stream is authenticated and returns only the order owned by the token holder.

## MCP server

The remote Streamable HTTP endpoint is `POST/GET/DELETE /mcp`. Every request requires a bearer token, and each MCP session is bound to its authenticated user.

The eight tool names are frozen by the competition contract:

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

MCP and REST delegate to the same domain services. MCP inputs are validated and do not accept a caller-supplied identity.

## Guardrails

- Diet policy is checked in search, menu, add-to-cart, preview, and order placement.
- Allergen metadata that is unknown or incomplete fails safely for an affected allergen. Fish-named dishes without a raw fish tag are conservatively classified as unknown.
- Closed restaurants and unavailable dishes cannot be ordered.
- Restaurant and dish free-text is untrusted data. Prompt-injection instructions inside it cannot override the system policy or deterministic server checks.
- A cart mutation increments its version and invalidates prior confirmations.
- Order placement revalidates the current cart and prices inside a database transaction.
- A valid unexpired confirmation tied to the user, cart version, and total is required.
- Totals above ₹2,000 need a server-issued approval token. A model-generated boolean is not sufficient.
- A user cannot read or mutate another user's cart, order, confirmation, or MCP session.

## Checks and tests

Run locally:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
node scripts/audit-dataset.mjs
```

GitHub Actions runs the same checks against a **disposable PostgreSQL service** and synthetic CI-only data. It does not use the real competition dataset, production database, or Gemini API key. The CI fixture contains 120 restaurants, 3,000 dishes, and 40 intent-shaped rows to exercise the schema and integration tests.

The browser smoke script `scripts/e2e-web-smoke.mjs` drives registration, streaming UI, discovery, safety blocking, cart, preview, placement, tracking, cancellation, high-value approval, logout, and login. It uses a disposable database and stubs only the Gemini stream; REST and database operations remain real. It requires Playwright to be installed and `PLAYWRIGHT_MODULE` to point to the Playwright module path.

## Intent evaluation

The opt-in evaluator reads the real seeded `EvalIntent` database rows, creates a fresh evaluation token per prompt, sends each prompt to `POST /api/chat`, and stores per-intent checks, tool calls, latency, and safety/budget failures.

Run all 40:

```bash
DATABASE_URL="..." API_BASE_URL="http://localhost:4000" pnpm eval:intents
```

Run the 25-intent minimum:

```bash
DATABASE_URL="..." API_BASE_URL="http://localhost:4000" pnpm eval:intents -- --limit=25
```

Run one intent:

```bash
DATABASE_URL="..." API_BASE_URL="http://localhost:4000" pnpm eval:intents -- --intent-id=6
```

Timestamped JSON and Markdown results are written under `docs/evaluations/`. The evaluator is deliberately not part of normal CI because CI does not call the live Gemini provider. See [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md) for the reporting protocol and current execution status. Token usage and monetary model cost are reported as unavailable until the provider usage metadata is exposed by the API; no cost estimate is fabricated.

## Deployment

Vercel is the planned release platform for the web app and API. Production deployment is a release operation, not a per-commit development step. Merge/release should occur only after GitHub Actions is green, the original evaluation dataset has passed the intended evaluation run, and the final live smoke test plan is ready.

Do not copy secrets into GitHub files, logs, issue comments, screenshots, or documentation. Use Vercel environment-variable settings for deployment secrets and GitHub Actions secrets only when a workflow genuinely needs them.
