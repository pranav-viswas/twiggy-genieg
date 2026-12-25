# Twiggy Genie — Implementation Architecture

**Status:** implementation architecture for the competition submission  
**Runtime shape:** one Next.js web app, one Fastify API process, one PostgreSQL database

## 1. System overview

\`\`\`mermaid
flowchart TB
  subgraph Clients
    Browser[Browser / Next.js UI]
    External[MCP client]
    Evaluator[40-intent evaluator]
  end

  subgraph API["apps/api — Fastify 5"]
    REST[REST routes]
    Chat[POST /api/chat — SSE]
    MCP["/mcp — Streamable HTTP"]
    Agent[AgentOrchestrator]
    Registry[Eight-tool registry]
    Auth[AuthService]
    Catalog[CatalogService]
    Cart[CartService]
    Order[OrderService]
  end

  DB[(PostgreSQL / Neon)]
  Gemini[Gemini 3.8 Flash]

  Browser --> REST
  Browser --> Chat
  External --> MCP
  Evaluator --> REST
  Evaluator --> Chat
  Chat --> Agent
  Agent --> Gemini
  Agent --> Registry
  MCP --> Registry
  REST --> Auth
  REST --> Catalog
  REST --> Cart
  REST --> Order
  Registry --> Catalog
  Registry --> Cart
  Registry --> Order
  Auth --> DB
  Catalog --> DB
  Cart --> DB
  Order --> DB
\`\`\`

The REST API, Genie agent and MCP tools share the same domain services. There is no separate LLM-only implementation of pricing, cart ownership, allergen checks or order placement.

## 2. Workspace boundaries

| Workspace | Responsibility |
|---|---|
| apps/web | Next.js landing page, signup/login, evaluator onboarding, streaming chat, tool traces, cart/order UI, live order updates |
| apps/api | Fastify REST routes, bearer authentication, Gemini adapter/orchestrator, MCP Streamable HTTP |
| packages/shared | Shared Zod schemas, profile/diet types, money, allergen safety, pricing and ETA rules |
| packages/db | Prisma schema, migrations, dataset importer/seeder and database verifiers |

## 3. Authentication and user isolation

1. Sign-up normalizes email and stores a salted scrypt password hash.
2. Login verifies the password with constant-time hash comparison and returns a fresh random bearer token.
3. The raw bearer token is returned once. PostgreSQL stores only its SHA-256 hash.
4. REST and MCP resolve the token into a trusted AuthContext. Client-supplied userId, isEval, approval booleans and tool-role history are not trusted.
5. Cart, order, confirmation and token queries are scoped to AuthContext.userId.
6. Logout revokes the server-side token before the browser clears local session state.

Evaluation users are created through the competition-compatible POST /api/eval/token contract. This route remains separate from customer signup and does not require a real delivery address.

## 4. Catalogue and safety pipeline

For every candidate dish, catalogue results are annotated with diet compatibility (veg, jain, eggetarian, nonveg), explicit Jain suitability, canonical allergen list and allergenInfoStatus, availability, spice level, price, delivery ETA and budget result.

Missing allergen metadata is not treated as an empty safe list. Fish-named dishes with missing fish metadata are imported with UNKNOWN status and fail closed for fish-allergic users.

Restaurant descriptions are marked as untrusted third-party data. Tool schemas and the domain layer—not descriptions—control user identity, addresses, approvals, prices and order policy.

## 5. Pricing and ETA

Money is stored in integer paise. Current competition assumptions:

- Flat delivery fee: ₹30.
- GST: 0%.
- Budget comparisons include delivery.
- High-value approval applies when the final payable total is strictly greater than ₹2,000.

ETA uses the shared deterministic formula:

ETA = prepMinutes + ceil((HaversineDistanceKm × 1.3 / 20) × 60)

The road-distance multiplier is 1.3 and assumed average travel speed is 20 km/h. Evaluation profiles without coordinates use a deterministic city fallback; customer signup can save coordinates with the address.

## 6. Cart and order consistency

- A user has one active cart; all items in it belong to one restaurant.
- Cart mutations run through a transaction, increment cart.version and invalidate active confirmations.
- Preview recomputes dish safety, open status, prices, delivery fee, budget and ETA, then issues an expiring confirmation ID bound to user, cart ID/version and total.
- Placement re-reads the authoritative cart, restaurant and dishes inside a transaction. It rejects stale, expired or consumed confirmations; changed prices; closed restaurants; unavailable dishes; diet/allergen violations; and missing high-value approval.
- Placement is idempotent per user and idempotency key.
- The simulator progresses through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Cancellation is allowed only while the order is cancellable.

## 7. Agent turn and explicit confirmation

1. POST /api/chat accepts only user/assistant history and requires the last message to be from the user.
2. The server verifies the bearer token, rejects untrusted client tool history, bounds history length and rate-limits requests.
3. The provider receives the system instruction, sanitized conversation, exact tool declarations and server-resolved user context.
4. Every function call is validated against a strict tool schema and executed by the shared registry.
5. Tool start/result/error events are streamed as SSE and shown in the browser.
6. For web-agent orders, place_order is rejected unless the current turn is an exact affirmative reply and the server resolves a still-valid pending confirmation for the user's unchanged cart.
7. The order service independently checks the confirmation and high-value HMAC approval. The LLM cannot authorize those checks.

## 8. MCP server and sessions

The MCP endpoint uses the official TypeScript SDK and Streamable HTTP. It exposes exactly: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order and cancel_order.

Each request has bearer authentication. MCP sessions are bound to one authenticated user; a session ID from another user is rejected. Current session storage is process-local, so a horizontally scaled deployment requires sticky routing or external shared session storage. This is a deployment constraint, not a hidden assumption.

## 9. Streaming and tracking

- Gemini generateContentStream provides incremental text and function-call events.
- The API emits message_start, text_delta, tool trace events and message_complete.
- The final completion includes provider-reported prompt, response, thought and cached-input token counts for evaluation costing.
- Authenticated GET /api/orders/:id/stream emits order status updates over SSE. The browser reconnects if a proxy closes the connection and aborts tracking on logout/unmount.

## 10. Data model

Prisma models include user, profile, token, restaurant, dish, cart, cart item, order, order item, order confirmation and order event, plus migration bookkeeping. User-owned tables have foreign keys and indexes for ownership, idempotency, active confirmations and order tracking. All original restaurant and dish IDs are preserved.

## 11. Test and evaluation strategy

- Unit tests: shared safety/pricing/ETA, services, provider conversion and SSE parser.
- REST tests: authentication, profile, catalogue filters, cart, order preview/placement, high-value approval, IDOR, idempotency, cancellation and lifecycle simulation.
- MCP tests: official SDK client, exact tool list, bearer authentication and tool journeys.
- Chat tests: auth/schema rejection, SSE streaming, tool traces, iteration bounds, provider failure and order-consent guard.
- Clean CI: download and checksum the official dataset, audit it, migrate/seed an isolated PostgreSQL service, typecheck, test, build and lint.
- M6 evaluation: run at least 25 sample intents against the actual API/provider, report task success, constraint violations, average tool calls, latency and token-based cost. A report is valid only after the run completes; no sample results are fabricated.

## 12. Deployment constraints and secrets

The web app and API may be deployed separately. The API requires PostgreSQL, a dedicated restricted DB role, APPROVAL_SECRET, GEMINI_API_KEY, a CORS allow-list and a correct public API origin. MCP's in-memory session map requires single-instance/sticky routing until shared session storage is added.
