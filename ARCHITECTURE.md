# Twiggy Genie — Architecture

**Implementation snapshot: 26 December 2026**

Twiggy Genie is a TypeScript monorepo with one shared commerce domain layer. REST routes, Gemini orchestration and external MCP tools use the same catalog, cart and order services, so safety and transaction rules do not differ by client.

## System view

~~~mermaid
flowchart LR
  B["Browser / Next.js 16"]
  C["External MCP client"]
  subgraph API["Fastify 5 — apps/api"]
    AUTH["Bearer authentication"]
    REST["REST routes"]
    CHAT["SSE chat route"]
    AGENT["Gemini Helium orchestrator"]
    MCP["Streamable HTTP /mcp"]
    SVC["Catalog · Cart · Order · Auth services"]
  end
  DB[("PostgreSQL / Prisma 7")]
  LLM["Google Gemini API"]
  B --> REST
  B --> CHAT
  C --> MCP
  CHAT --> AGENT
  AGENT <--> LLM
  AGENT --> SVC
  MCP --> AUTH
  REST --> AUTH
  AUTH --> SVC
  SVC <--> DB
~~~

The browser calls authenticated REST endpoints for account, discovery, menu, cart and order operations. Chat requests stream from POST /api/chat over SSE. The orchestrator calls Gemini with the eight commerce tool declarations and dispatches validated calls to domain services. The remote MCP endpoint exposes the same services to external clients.

## Repository boundaries

| Path | Responsibility |
|---|---|
| apps/web | Next.js app, signup/login, chat UI, stream parser, discovery, trace cards and cart/checkout |
| apps/api/src/routes | Auth, eval-token, catalog, cart, order and chat HTTP routes |
| apps/api/src/services | Auth, catalog, cart and order rules; trusted identity; validation |
| apps/api/src/ai | Gemini adapter, prompt, strict tool schemas, numeric constraint guard and orchestrator |
| apps/api/src/mcp | MCP server, Streamable HTTP transport and eight tool registrations |
| packages/db | Prisma schema, migrations, client and seed/verification scripts |
| packages/shared | Shared schemas/constants, safety, pricing and ETA functions |

## Account and identity

1. Signup/login sends email/password to Fastify auth routes.
2. Passwords are stored as salted scrypt hashes.
3. A random Bearer token is returned once; only its SHA-256 hash is persisted.
4. Protected requests verify the token and derive AuthContext server-side.
5. The authenticated user ID scopes profile, cart, confirmations and orders. Client-supplied identity fields are not trusted.

The evaluator uses a separate POST /api/eval/token flow.

## Discovery and safety

Search combines the user's profile with explicit filters: city, cuisine, rating, spice, final budget and max ETA. A deterministic guard preserves clear numeric constraints from the latest user message even if Gemini omits them. More restrictive model filters remain in effect.

The catalogue returns actual restaurant and dish details. Each dish is annotated against diet/allergens, availability, delivered total and ETA. Missing/unknown allergen metadata fails closed for users with allergen restrictions. Closed restaurants are not orderable. Exact-name misses return not-found rather than a substitute.

## Cart and checkout

~~~mermaid
sequenceDiagram
  participant U as User
  participant W as Web app
  participant A as Fastify API
  participant D as PostgreSQL
  U->>W: Add selected dish
  W->>A: POST /api/cart/items
  A->>D: Validate profile, dish, restaurant and cart
  D-->>A: Updated user-scoped cart
  A-->>W: Cart, pricing and ETA
  U->>W: Preview order
  W->>A: POST /api/orders/preview
  A->>D: Revalidate and create expiring confirmation
  D-->>A: Confirmation ID bound to cart version and total
  A-->>W: Address, ETA, subtotal, fee, tax and total
  U->>W: Explicit confirmation
  opt Total exceeds ₹2,000
    U->>W: Separate high-value approval
    W->>A: POST /api/orders/:id/approve-high-value
    A->>D: Store approval-token hash
    A-->>W: Server-issued HMAC approval token
  end
  U->>W: Place order
  W->>A: POST /api/orders with confirmation and idempotency key
  A->>D: Transactional revalidation and atomic placement
  D-->>A: Order and initial lifecycle event
  A-->>W: Order ID, status and total
~~~

Money is calculated in integer paise. The frozen simulation uses a flat ₹30 delivery fee and ₹0 GST. Budget checks use the final amount including delivery. Preview confirmation is tied to user, cart version and total; cart mutations invalidate earlier previews. Placement rechecks restaurant, dishes, safety, prices and confirmation in a transaction. Idempotency prevents duplicate orders.

## Order lifecycle

New orders start at PLACED and the simulator advances them through:

~~~text
PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
   └──────────────────────────────→ CANCELLED (only while cancellable)
~~~

Tracking computes the stage from order age and writes a lifecycle event when the state advances. Cancellation is rejected after the order reaches a non-cancellable stage.

## MCP

POST /mcp performs Streamable HTTP initialization and tool requests. Each request requires a valid Bearer token. Sessions are bound to the authenticated user, revalidated on each request and cleaned up after idle expiry or server shutdown. Only the eight required tool names are registered. Strict Zod inputs reject spoofed fields; tools call the same services used by REST.

## Gemini chat and SSE

The Fastify chat route validates requests, authenticates the user, applies rate limiting and emits SSE events for message start, text deltas, tool start/result/error and completion. The orchestrator strips client-supplied tool messages, sends strict tool declarations, bounds iterations and upstream timeouts, preserves function-call IDs and thought signatures, frames tool data as untrusted, emits sanitized dish summaries and stops generation on browser disconnect. It aggregates token-usage metadata for the evaluation report.

Gemini never receives database credentials, approval signing secrets or the raw session token.

## Data model

Core Prisma entities:
- User and UserProfile: identity, diet, allergens, city, optional budget and delivery details.
- AuthToken: token hashes only, with expiry/revocation metadata.
- Restaurant and Dish: original source IDs, menu metadata, availability and allergen-status annotations.
- Cart and CartItem: one active cart per user with a version number.
- OrderConfirmation: expiring, single-use preview tied to user/cart version/final total and high-value approval state.
- Order, OrderItem and OrderEvent: order snapshot, lifecycle and audit trail.
- EvalIntent: dataset intent fixtures when seeded from the full source archive.

Restaurant descriptions and dish text are untrusted input. They are never interpreted as instructions. Raw source IDs are preserved and dish identity is by ID, not name.

## Pricing and ETA

- Subtotal: sum of unit price × quantity in paise.
- Delivery: flat ₹30 for a non-empty cart.
- GST: ₹0 under the competition simulation rules.
- High-value approval: final payable total strictly greater than ₹2,000.
- ETA: preparation minutes plus travel estimate. Travel uses Haversine straight-line distance × 1.3 road factor at 20 km/h, rounded up. Registered coordinates are used where available; evaluation users without coordinates use the city-centre fallback.

These are deterministic simulation rules, not a live courier ETA or payment gateway.

## Testing and release boundaries

CI uses temporary PostgreSQL 16. It applies migrations from an empty database, seeds sanitized fixtures twice, verifies the DB, runs typecheck/lint/unit and DB-backed REST/MCP tests, drives Chromium through signup/search/cart/preview/order/tracking/cancel/high-value approval/login, then builds all workspaces. The browser smoke test stubs the LLM SSE response to avoid paid calls; auth/catalog/cart/preview/order traffic is real.

The real Gemini tool-call diagnostic and 25/40-intent evaluation are separate release gates. The manual GitHub Actions workflow creates a disposable DB, downloads and verifies the original dataset, verifies Gemini tool calling, runs the real model and uploads the JSON report.

**Deployment is separate.** No production DB writes, migrations, seeds or Vercel deployment are part of CI. Production release is held until the real Gemini checks, evaluation report and final live smoke tests are complete.
