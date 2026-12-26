# Twiggy Genie Architecture

## 1. System overview

Twiggy Genie separates probabilistic language understanding from deterministic commerce execution.

<CodeBlock language="mermaid">
flowchart LR
  Browser[Next.js browser app]
  API[Fastify API]
  Auth[Bearer authentication]
  Agent[Gemini orchestrator]
  MCP[MCP Streamable HTTP]
  Domain[Shared commerce services]
  DB[(PostgreSQL / Prisma)]
  Data[Restaurant and dish catalogue]

  Browser -->|REST + SSE| API
  Browser -->|Bearer token| Auth
  API --> Auth
  API --> Agent
  Agent -->|allowlisted calls| Domain
  MCP -->|8 authenticated tools| Domain
  Domain --> DB
  DB --> Data
</CodeBlock>

### Components

- **Web app (apps/web)**: customer registration/login, saved profile, streaming chat, restaurant discovery, menus, cart mutations, order preview, explicit confirmation, high-value approval, and live order tracking.
- **API (apps/api)**: Fastify routes, auth hooks, Gemini request orchestration, REST services, remote MCP sessions, and SSE endpoints.
- **Database (packages/db)**: Prisma 7 schema, migrations, idempotent dataset seeding, and PostgreSQL persistence.
- **Shared rules (packages/shared)**: Zod schemas, diet/allergen policy, integer-paise pricing, supported cities, and ETA calculations.
- **CI (.github/workflows/ci.yml)**: disposable PostgreSQL, synthetic CI fixture, dataset integrity audit, lint, typecheck, tests, and production builds.

## 2. Identity and trust boundaries

### Customer authentication

1. Registration validates the profile and password using shared Zod schemas.
2. The API hashes the password with salted scrypt and stores only the hash.
3. The API creates the user, user profile, empty cart, and bearer-token record.
4. The raw token is returned once. PostgreSQL stores only its SHA-256 hash.
5. Every authenticated request verifies the bearer token and derives AuthContext.userId on the server.
6. Logout revokes the token record. Expired, revoked, missing, and invalid tokens are rejected.

Evaluation users are created separately by POST /api/eval/token; every invocation creates an isolated test user and cart.

### Trust model

| Input or data | Trust level | Enforcement |
|---|---|---|
| Verified bearer token | Trusted identity | Auth hook derives user ID |
| Browser-supplied user ID | Untrusted | Not accepted by domain input schemas |
| Gemini tool arguments | Untrusted proposal | Strict Zod schemas + allowlist + deterministic domain validation |
| Restaurant/dish descriptions | Untrusted third-party text | Framed as data; cannot change system rules or backend policy |
| Cart, price, availability, allergen status | Server/database authoritative | Re-read at preview and placement |
| Order confirmation | Server-issued | Bound to user, cart version, total, expiry, and consumed state |
| High-value approval | Server-issued HMAC | Bound to confirmation, user, cart version, and total |

## 3. Natural-language chat flow

<CodeBlock language="mermaid">
sequenceDiagram
  participant U as User
  participant W as Next.js
  participant A as Fastify /api/chat
  participant G as Gemini
  participant S as Domain services
  participant D as PostgreSQL

  U->>W: Natural-language food request
  W->>A: POST /api/chat + bearer token + history
  A->>A: Authenticate, validate, rate-limit
  A->>S: Load user-scoped preference memory
  A->>G: Prompt + tool declarations + sanitized history
  G-->>A: Text chunks / tool-call proposal
  A->>A: Strict allowlist + schema validation
  A->>S: Execute verified tool with AuthContext
  S->>D: User-scoped query or transaction
  D-->>S: Authoritative result
  S-->>A: Result
  A->>G: Result framed as untrusted tool data
  G-->>A: Follow-up text or tool call
  A-->>W: SSE text_delta / tool_start / tool_result / tool_error
  W-->>U: Streamed reply + visible execution trace
</CodeBlock>

The model never writes directly to the database. It proposes tool calls; the orchestrator validates each proposal and dispatches only the eight registered commerce tools. Tool results are serialized as untrusted data before being returned to Gemini. Client-supplied tool messages are removed from conversation history.

## 4. Commerce flow and confirmation

### Search and cart

- Search is profile-aware: city, diet, allergens, cuisine, spice level, budget including delivery, ETA, and open status.
- Menu responses include dish diet type, Jain flag, spice 0–5, allergen list/status, availability, and safety reasons.
- Cart records are keyed by authenticated user. A cart can contain dishes from one restaurant at a time.
- Every cart mutation increments the cart version and invalidates earlier order confirmations.

### Preview and place

<CodeBlock language="mermaid">
stateDiagram-v2
  [*] --> EmptyCart
  EmptyCart --> CartReady: Add safe dish
  CartReady --> CartReady: Change quantity / remove
  CartReady --> Previewed: preview_order
  Previewed --> CartReady: Cart changes (confirmation invalidated)
  Previewed --> NeedsApproval: Total > INR 2,000
  NeedsApproval --> ReadyToConfirm: Explicit server approval
  Previewed --> ReadyToConfirm: Total <= INR 2,000
  ReadyToConfirm --> Placed: User presses Confirm
  Placed --> [*]
</CodeBlock>

The preview response includes itemized prices, subtotal, delivery charge, GST, total, ETA, and an expiring confirmation ID. That confirmation is tied to the authenticated user, current cart version, and exact total. Placement revalidates menu/restaurant state and all safety rules inside a database transaction, consumes the confirmation, snapshots order items, and uses an idempotency key.

The chat agent is explicitly prohibited from calling place_order to place an order from a conversational "yes". Only the user-triggered checkout action supplies the confirmation ID and the required approval token.

## 5. Order lifecycle and live tracking

The order simulator persists these states:

PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED

CANCELLED is terminal. State transitions create timestamped OrderEvent rows, and cancellation is restricted to early cancellable states. The simulator is accelerated (seconds per state) to make the full lifecycle demonstrable during a presentation.

- GET /api/orders/:id returns the current persisted state and catches up any due lifecycle transitions.
- GET /api/orders/:id/stream opens an authenticated SSE connection, emits an initial order_update, and pushes subsequent state/event updates. It stops when the order is delivered/cancelled or when the stream maximum duration is reached.
- The web cart panel updates its order view as messages arrive and sends status messages into the active chat transcript.

The stream calls the same user-scoped order service as the REST tracking endpoint. A token cannot stream another user's order.

## 6. MCP architecture

The remote MCP server uses the official TypeScript SDK Streamable HTTP transport on /mcp.

It registers exactly:

- search_restaurants
- get_menu
- add_to_cart
- view_cart
- preview_order
- place_order
- track_order
- cancel_order

Each HTTP MCP request is authenticated. Session IDs are bound to the user that initialized the session. REST and MCP both delegate to the same services so pricing, allergen, diet, cart, confirmation, and order rules do not fork between interfaces.

## 7. Data model

Core persistence entities:

- User, UserProfile, AuthToken
- Restaurant, Dish
- Cart, CartItem
- OrderConfirmation, Order, OrderItem, OrderEvent
- EvalIntent

All money is stored as integer paise. Dataset IDs are preserved. Dish names are not treated as unique; dish ID is the identity. Raw allergen arrays are preserved, while allergenInfoStatus records whether metadata is complete, missing, or unknown.

## 8. Evaluation and CI

CI is intentionally independent from production:

1. Start a disposable PostgreSQL 16 container.
2. Generate a synthetic-only fixture with 120 restaurants, 3,000 dishes, and 40 intent-shaped records.
3. Install dependencies and generate the Prisma client.
4. Apply migrations and audit dataset cardinality/integrity.
5. Run lint, typecheck, all unit/database tests, and monorepo builds.

The real intent evaluator is opt-in. It reads the original seeded EvalIntent rows, creates isolated users, runs prompts through /api/chat, verifies catalogue safety through REST, and writes per-intent JSON/Markdown results. It is not part of CI because CI has no Gemini key and must not spend provider quota. The current SSE response does not expose provider token usage, so actual cost remains unreported instead of being estimated.

## 9. Release model

Development changes remain on a feature branch until implementation and CI verification are complete. Vercel deployments are a final release step, not a per-commit feedback loop. After all required tests and the intended real-intent evaluation pass, deploy the API and web app once, verify environment wiring, then perform live health, account, discovery, Gemini, MCP, cart, confirmation, order, and tracking smoke tests.
