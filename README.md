# Twiggy Genie

**An AI food-ordering platform with a shared commerce API, authenticated remote MCP server, and streaming Genie agent.**

Twiggy Genie lets a customer describe a meal in natural language, discover suitable restaurants and dishes, build a cart, review the full payable amount, explicitly confirm an order, and track its simulated delivery. The web agent and external MCP clients use the same authoritative commerce services.

## Project components

- **Commerce API** — Fastify REST endpoints for account registration/login, profiles, restaurant search, menus, carts, order preview/placement, tracking and cancellation.
- **Remote MCP server** — official Streamable HTTP transport at `/mcp`, exposing exactly eight authenticated tools.
- **Genie web agent** — Next.js streaming chat with visible tool traces, a live cart panel, and server-enforced explicit confirmation.
- **Data layer** — PostgreSQL via Prisma and Neon. The official dataset seeds 120 restaurants, 3,000 dishes and 40 evaluation intents.

## Architecture

```mermaid
flowchart LR
  Browser[Next.js Genie] -->|Bearer token / SSE| API[Fastify Commerce API]
  MCPClient[Claude / MCP Inspector / other MCP client] -->|Bearer token / Streamable HTTP| MCP[MCP endpoint]
  MCP --> Services[Shared domain services]
  API --> Services
  Services --> DB[(PostgreSQL / Neon)]
  API --> Agent[Gemini provider + tool orchestrator]
  Agent --> Services
```

The REST API, MCP tools and Genie agent share the same catalogue, cart and order services. Safety decisions are made by those services—not delegated to the language model. City-only evaluation users have no real delivery address or coordinates; the ETA simulator uses a deterministic city-center point only for distance calculation and never treats it as a street address.

## Core safeguards

- Every cart and order is scoped to the verified authenticated user.
- Passwords are stored as salted scrypt hashes. Bearer tokens are stored as SHA-256 hashes.
- Dish selection and cart mutations enforce diet, Jain suitability, allergen metadata, availability and restaurant-open rules.
- Missing or unknown allergen metadata fails safely. Fish-named dishes with missing fish tags remain unknown; they are not treated as safe.
- Prices are integer paise. The flat delivery fee is ₹30 and GST is 0 under the current competition rules. Budget checks include delivery.
- Sign-up asks before accessing browser location; opted-in coordinates improve ETA only and are stored separately from the typed delivery address. Without coordinates (including city-only evaluation users), ETA uses a documented deterministic city-center simulation point.
- Order previews create short-lived confirmation IDs bound to the user, cart version and final total. Cart changes invalidate prior confirmations.
- The web agent requires a separate affirmative user message before `place_order`. Orders above ₹2,000 also require a server-issued HMAC approval token bound to the confirmation, cart version and amount.
- Order placement is transactional and idempotent. The simulator advances `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
- Restaurant descriptions are untrusted data. Embedded instructions cannot change user identity, delivery address, approval state or order policy.
- Order delivery address is sourced only from the authenticated user's saved profile; REST, MCP and Genie tool contracts do not accept a caller/model-provided address override.

## Stack

- Node.js 24, pnpm workspaces, TypeScript
- Next.js 16 / React 19
- Fastify 5
- PostgreSQL, Prisma 7, Neon
- Official Model Context Protocol TypeScript SDK (Streamable HTTP)
- Google GenAI SDK with Gemini 3.8 Flash tool calling and real streaming

## Local development

### 1. Download and verify the official dataset

From the repository root in PowerShell:

```powershell
New-Item -ItemType Directory -Force data/extracted | Out-Null
Invoke-WebRequest `
  -Uri "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip" `
  -OutFile "$env:TEMP/twiggy_genie_v1.zip"

(Get-FileHash "$env:TEMP/twiggy_genie_v1.zip" -Algorithm SHA256).Hash.ToLower()
Expand-Archive -LiteralPath "$env:TEMP/twiggy_genie_v1.zip" -DestinationPath "data/extracted" -Force
pnpm audit:dataset
```

Expected SHA-256:

`c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`

The extracted directory must be `data/extracted/twiggy_genie_v1/`.

### 2. Configure environment

Copy `.env.example` to `.env` and set the required values. Never commit `.env` or paste secrets into issues or source files.

Required runtime settings include:

- `DATABASE_URL` — PostgreSQL connection string.
- `APPROVAL_SECRET` — cryptographically random secret of at least 32 bytes.
- `GEMINI_API_KEY` — Google AI Studio API key.
- `GEMINI_MODEL=gemini-3.8-flash`.
- `NEXT_PUBLIC_API_URL` — browser-reachable API origin.
- `CORS_ORIGIN` — exact browser origin.

### 3. Install, migrate and seed

```powershell
pnpm install
pnpm db:generate
pnpm db:migrate:deploy
pnpm db:seed
pnpm db:verify:readonly
pnpm typecheck
pnpm test
pnpm build
```

The read-only verifier does not reseed data. Use it to validate seeded counts without modifying the database.

### 4. Start the API and web app

Open two PowerShell terminals from the repository root:

```powershell
pnpm dev:api
```

```powershell
pnpm dev:web
```

The API defaults to `http://localhost:4000`. Next.js defaults to `http://localhost:3000` and may choose another free port if 3000 is occupied.

## Verification status

The hardening branch's latest full local CI run is `51627892842` (run 238) at source commit `e3cd7a0c2a913130aae1ab94d6dfa1260f3fe8dc`. Dataset audit, evaluator self-test, PostgreSQL migration/seed, typecheck, all unit/integration tests, production builds, Chromium browser E2E and lint passed. The external smoke step still sees the old Vercel API Preview alias and returns HTTP 500; Vercel logs show the old deployment lacks a default handler. The branch now exports/tests a Vercel Node handler and disables standalone `listen()` when `VERCEL=1`, but a new deployment is still required to confirm the fix. The smoke step is temporarily non-blocking until that redeploy is available. The workflow verifies the official dataset checksum and audit, runs the recommendation-safety self-test, migrates and seeds an isolated PostgreSQL database, runs typecheck and unit/integration tests, builds both apps, runs Chromium browser E2E against the production builds, and lints the repository.

The browser E2E covers account creation/login, profile retrieval, cart edits/removal, order preview and placement, live order status updates/cancellation, and evaluator onboarding. MCP SDK tests cover stateful local sessions and stateless serverless requests.

**Live Gemini evaluation has not yet been recorded.** Run `pnpm eval:intents --count 25` (minimum) or `pnpm eval:intents --all` after configuring a valid `GEMINI_API_KEY` on the API server. CI does not invent or substitute live model scores.

The hardening branch and draft PR #1 remain separate from `main`. The existing Vercel API Preview alias currently returns HTTP 500 before Fastify route handling. Vercel logs identify the cause as a missing default Node request handler in the deployed older commit; the hardening branch now exports and tests that handler, but a fresh deployment is still pending because the deployment API previously reported the free-tier daily quota limit. See `PROJECT_STATUS.md` for the exact release gates.

## API and MCP contracts

### Evaluation token

The competition-compatible endpoint creates a fresh isolated user and returns a bearer token:

```http
POST /api/eval/token
Content-Type: application/json

{
  "diet": "veg",
  "allergens": ["peanut"],
  "city": "Bengaluru",
  "budget": 500
}
```

The returned token can be used with both REST endpoints and `/mcp`.

### MCP endpoint

- URL: `<API_PUBLIC_URL>/mcp`
- Transport: Streamable HTTP
- Authentication: `Authorization: Bearer <token>`
- Deployment: stateless per-request transport on Vercel; cart/order state is persisted in PostgreSQL.
- Required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

See [MCP integration details](apps/api/MCP.md) for the official client example and exact tool descriptions.

### Primary REST endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create an account, profile and cart |
| POST | `/api/auth/login` | Create an authenticated session |
| GET | `/api/profile` | Retrieve the signed-in profile |
| POST | `/api/auth/logout` | Revoke the current bearer token |
| POST | `/api/eval/token` | Create an isolated evaluation user |
| GET | `/api/restaurants` | Filter restaurant and safe dish choices |
| GET | `/api/restaurants/:id/menu` | Retrieve a safety-annotated menu |
| GET / POST / PATCH / DELETE | `/api/cart`, `/api/cart/items` | View and mutate the current user's cart |
| POST | `/api/orders/preview` | Calculate the authoritative order preview |
| POST | `/api/orders` | Place an approved, confirmed order |
| GET | `/api/orders/:id` | Track an order |
| GET | `/api/orders/:id/stream` | Stream status changes with SSE |
| POST | `/api/orders/:id/cancel` | Cancel a cancellable order |
| POST | `/api/chat` | Stream the authenticated Genie conversation |

## Evaluation

Run against a deployed or locally running API with a valid Gemini key configured on the API server.

Official sample benchmark:
- pnpm eval:test
- pnpm eval:intents --count 25
- pnpm eval:intents --all

Separate held-out benchmark:
- pnpm eval:heldout

The official 40-intent suite writes docs/EVAL_RESULTS.md and docs/eval-results.json. The separate 30-prompt held-out suite writes docs/HELDOUT_EVAL_RESULTS.md and docs/heldout-eval-results.json; it includes Hinglish, multiple simultaneous constraints, ambiguous requests, exact-name handling, allergy uncertainty and prompt-injection cases. Held-out prompts must not be mixed into or reported as official sample-intent scores.

The evaluator records task/constraint outcomes, tool calls and errors, unsafe recommendations, unsupported dataset-dish claims without catalogue/cart evidence, average and p95 latency, token usage, estimated cost, and cost per successful task. These are engineering diagnostics, not a claim to reproduce the organizer's hidden scoring implementation. Review failures and borderline language cases manually.

## Competition requirements and engineering notes

The [requirements traceability matrix](docs/REQUIREMENTS_TRACEABILITY.md) maps M1–M6 and G1–G3 to implementation modules and tests. The [architecture document](docs/ARCHITECTURE.md) explains the service boundaries, data model, authentication and safety decisions.

Known dataset edge cases are described in [the dataset audit](docs/DATASET_AUDIT.md): the `Spice House 7` name mismatch, the egg dish category, spice level 0, prompt-injection descriptions and missing fish allergen metadata.

## Security

- Keep secrets only in local `.env` or hosting-provider secret variables.
- Use a separate restricted database role for the running application.
- Rotate any API key or database password that has been shared outside the secret store.
- Do not expose raw bearer tokens, passwords, database URLs or HMAC approval tokens in logs or evaluation artifacts.- Search filters include cuisine, exact dish type, official restaurant price band (1–3), rating, spice, total budget and ETA.


