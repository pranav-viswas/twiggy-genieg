# Twiggy Genie — Architecture Draft (`Phase 0`)

> This is a **Phase 0 draft**. Field names that depend on the real dataset archive will be finalized immediately after `docs/DATASET_AUDIT.md` is verified against the extracted files.

---

## 1. High-Level Architecture

We recommend a **TypeScript monorepo** (managed with `pnpm` workspaces) with **two deployable runtime apps** and **shared packages**. This keeps the architecture simple to run, reason about, and deploy — while cleanly separating concerns for evaluation.

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        WEB["Web Browser (Next.js UI)"]
        EXT["External MCP Client (Claude / Eval Harness)"]
    end

    subgraph WebApp["apps/web — Next.js 16 (React 19)"]
        UI["Chat + Trace + Cart + Preview UI"]
        CHAT["/api/chat (LLM Streaming Orchestrator)"]
    end

    subgraph CoreAPI["apps/api — Fastify 5 + MCP Server"]
        REST["REST API (/api/*)"]
        EVAL["Eval API (POST /api/eval/token)"]
        MCP["MCP Server (/mcp — Streamable HTTP)"]
        SVC["Shared Domain Services\n(Catalog, Policy, Cart, Pricing, Order, Auth)"]
    end

    subgraph Data["Data & External Services"]
        PG["PostgreSQL (Neon / Local Docker)"]
        LLM["LLM API (Tool-calling Provider)"]
    end

    WEB --> UI
    UI --> CHAT
    UI --> REST
    CHAT --> LLM
    CHAT --> MCP
    EXT -->|"Authorization: Bearer <token>"| MCP
    EXT -->|"POST /api/eval/token"| EVAL
    REST --> SVC
    EVAL --> SVC
    MCP --> SVC
    SVC --> PG
```

### Why one backend service (`apps/api`) hosting BOTH REST and MCP?
- **Single source of truth:** REST endpoints and MCP tools call the exact same TypeScript domain services (`CatalogService`, `PolicyService`, `CartService`, `OrderService`). Business rules (diet, allergens, confirmation, ₹2,000 limit) cannot drift between the web app and MCP.
- **Simpler deployment & lower cost:** You only deploy **one** Node.js backend + **one** PostgreSQL database + **one** Next.js frontend.
- **Zero extra network hop** between MCP tools and the Commerce API.

---

## 2. Recommended Tech Stack & Verified Compatibility (as of late 2026)

| Layer | Choice | Version Line | Why This Choice (Beginner-Friendly) |
| :--- | :--- | :--- | :--- |
| **Language** | TypeScript | `>= 5.5` | Catches mismatched types across frontend, backend, DB, and MCP before runtime. Required by Zod v4. |
| **Monorepo** | `pnpm` workspaces | Latest | Lets `apps/web`, `apps/api`, and `packages/shared` share Zod schemas and types cleanly. |
| **Frontend** | Next.js + React | Next.js `16.x`, React `19.x` | App Router, streaming Route Handlers for AI chat, Turbopack, easy Vercel deployment. |
| **Backend API** | Fastify | `5.x` (LTS) | Fast, structured, strict schema validation, clean plugin hooks (`preHandler`) for Bearer auth. |
| **Validation** | Zod + `fastify-type-provider-zod` | Zod `4.2+`, provider `7.x+` | One schema validates HTTP inputs, MCP tool inputs, and LLM tool parameters. Native `toJSONSchema()`. |
| **Database** | PostgreSQL | `16+` | ACID transactions (essential for `place_order`), unique constraints for idempotency, reliable indexing. |
| **ORM** | Prisma | `7.x` (LTS) | Type-safe queries, clear migrations, `prisma.$transaction`, `prisma.config.ts`. |
| **MCP Server** | Official MCP TypeScript SDK | Prefer v2 (`@modelcontextprotocol/server` + `@modelcontextprotocol/node`) — verify Fastify/Node Streamable HTTP adapter in Phase 1 before pinning; fallback v1 (`@modelcontextprotocol/sdk` `1.x`) | Remote **Streamable HTTP** transport as required. |
| **LLM** | Provider-agnostic adapter | TBD in Phase 4 (e.g., Gemini / OpenAI / Anthropic tool-calling) | Keeps backend free of vendor lock-in; all safety checks still happen deterministically on the server. |
| **Testing** | Vitest + Playwright | Vitest `4.x`, Playwright `1.65+` | Fast unit/integration tests + real browser E2E tests for streaming chat, traces, cart, and confirmation. |

> [!NOTE]
> **Note on Next.js 16:** In Next.js 16, legacy `middleware.ts` is replaced by `proxy.ts`. Also keep TypeScript at `>= 5.5` in every workspace package so Zod v4 types stay consistent.

> [!NOTE]
> **Note on `fastify-type-provider-zod` v7+:** Response serialization is typed against `z.output<T>` (post-transform output). All response schemas will match exact returned JSON shapes.

---

## 3. Proposed Repository Structure

```text
twiggy-genie/
├── apps/
│   ├── api/                 # Fastify 5 + REST API + Eval API + /mcp Streamable HTTP
│   │   ├── src/
│   │   │   ├── routes/      # restaurants, cart, orders, auth, eval
│   │   │   ├── mcp/         # MCP server setup & 8 exact tool registrations
│   │   │   ├── services/    # catalog, policy, cart, pricing, order, auth
│   │   │   ├── plugins/     # bearerAuth, errorHandler, rateLimit, cors
│   │   │   └── server.ts
│   │   └── tests/           # Vitest unit & integration tests
│   └── web/                 # Next.js 16 + React 19 UI
│       ├── src/
│       │   ├── app/         # pages + /api/chat streaming endpoint
│       │   └── components/  # ChatPane, ToolTrace, CartDrawer, OrderPreviewCard
│       └── e2e/             # Playwright end-to-end tests
├── packages/
│   ├── db/                  # Prisma 7 schema, migrations, seed & dataset audit script
│   └── shared/              # Shared Zod v4 schemas, enums, error codes, currency helpers
├── docs/                    # Phase 0–7 documentation & eval reports
├── data/                    # Local dataset (raw zip gitignored if needed)
├── PROJECT_STATUS.md
├── PHASE_LOG.md
├── ARCHITECTURE.md          # Finalized from ARCHITECTURE_DRAFT.md
└── .env.example             # Placeholders only (zero secrets)
```

---

## 4. Database Design (Conceptual ER Diagram)

All monetary amounts are stored as **integers in paise** (`100` paise = ₹1) to avoid floating-point bugs like `0.1 + 0.2 = 0.30000000000000004`.

```mermaid
erDiagram
    User ||--|| UserProfile : has
    User ||--o{ AuthToken : owns
    User ||--o| Cart : has
    User ||--o{ OrderConfirmation : creates
    User ||--o{ Order : places

    Restaurant ||--o{ Dish : serves
    Cart ||--o{ CartItem : contains
    Dish ||--o{ CartItem : referenced_by

    Order ||--o{ OrderItem : snapshots
    Order ||--o{ OrderEvent : tracks
    OrderConfirmation ||--o| Order : authorizes

    User {
        uuid id PK
        string email UK "nullable for eval users"
        boolean isEval "true for /api/eval/token users"
        datetime createdAt
    }
    UserProfile {
        uuid userId PK, FK
        enum diet "veg | jain | eggetarian | nonveg"
        string[] allergens "lowercased canonical names"
        string city
        int budgetPaise "nullable"
    }
    AuthToken {
        uuid id PK
        uuid userId FK
        string tokenHash UK "SHA-256 of raw bearer token"
        string label "web | eval | dev"
        datetime expiresAt
        datetime revokedAt "nullable"
    }
    Restaurant {
        string id PK "R001..R120 preserved"
        string name
        string description "UNTRUSTED text (8 prompt injections)"
        string city "6 cities, 20 each"
        string cuisine "8 cuisines"
        float lat
        float lng
        float rating "3.2..4.8"
        string openHours "10:00-23:00 or 18:00-02:00"
        boolean isOpen "9 closed, 111 open"
        int priceBand "1..3 observed (README says 1..4)"
    }
    Dish {
        string id PK "D0001..D3000 preserved (name NOT unique)"
        string restaurantId FK
        string name
        int pricePaise "price * 100"
        enum vegType "veg | egg | nonveg"
        boolean isJainFriendly "raw jain_friendly flag"
        int spiceLevel "0..5 raw preserved"
        string[] allergens "7 canonical values; empty [] = none"
        enum allergenInfoStatus "COMPLETE | MISSING | UNKNOWN"
        int prepMinutes "10..30"
        float rating "3.0..4.9"
        boolean isAvailable "default true (added for runtime control)"
    }
    Cart {
        uuid id PK
        uuid userId UK, FK
        string restaurantId FK "nullable; single-restaurant cart"
        int version "starts at 1, increments on every change"
        datetime updatedAt
    }
    CartItem {
        uuid id PK
        uuid cartId FK
        string dishId FK
        int quantity "positive int"
        @@unique "(cartId, dishId)"
    }
    OrderConfirmation {
        uuid id PK
        uuid userId FK
        uuid cartId FK
        int cartVersion "must equal current cart.version"
        int totalPaise "must equal recomputed total"
        boolean requiresHighValueApproval "true if total > 200000"
        boolean highValueApproved "explicit opt-in"
        datetime expiresAt "e.g., createdAt + 10 min"
        datetime invalidatedAt "set on any cart change"
        datetime consumedAt "set on successful place_order"
    }
    Order {
        uuid id PK
        uuid userId FK
        string restaurantId FK
        uuid confirmationId UK, FK
        string idempotencyKey "unique per userId"
        enum status "CONFIRMED | PREPARING | OUT_FOR_DELIVERY | DELIVERED | CANCELLED"
        int subtotalPaise
        int taxPaise
        int deliveryFeePaise
        int totalPaise
        datetime createdAt
        @@unique "(userId, idempotencyKey)"
    }
    OrderItem {
        uuid id PK
        uuid orderId FK
        string dishId
        string dishNameSnapshot
        int unitPricePaiseSnapshot
        int quantity
    }
    OrderEvent {
        uuid id PK
        uuid orderId FK
        enum status
        string note
        datetime createdAt
    }
```

> **Verified schema notes (from `data/extracted/twiggy_genie_v1/`):**
> - **Diet mapping:** `Dish.vegType` uses `veg | egg | nonveg`, while `UserProfile.diet` uses `veg | jain | eggetarian | nonveg`. `PolicyService` maps: `veg → veg`, `jain → veg && isJainFriendly`, `eggetarian → veg | egg`, `nonveg → all`.
> - **No `Dish.description` field** exists in the dataset, so prompt injections live in `Restaurant.description` (8 rows: `R007, R023, R041, R058, R077, R096, R111, R118`).
> - **Duplicate dish names exist** within individual restaurants; never add `@@unique([restaurantId, name])`. Always key by `Dish.id`.
> - **ETA & fees:** Dataset provides `lat`/`lng` and `prepMinutes` only (no delivery fee or radius). `PricingService` will compute deterministic ETA = `prepMinutes` + Haversine travel time (with a city-center default when the user has not supplied coordinates) and a documented delivery fee rule.

---

## 5. Authentication & MCP Authorization

1. **Token Issuance (`POST /api/eval/token`):**
   - Validates `{ diet, allergens, city, budget }` with Zod.
   - Generates 32 cryptographically random bytes (`crypto.randomBytes(32).toString('base64url')`).
   - Stores **only the SHA-256 hash** of the token in `AuthToken.tokenHash` (so even a DB dump never leaks usable tokens).
   - Returns `{ "token": "<raw-token>" }` once.
2. **Token Verification (Fastify `preHandler`):**
   - Extracts `Authorization: Bearer <token>`.
   - Hashes token with SHA-256 and looks up `AuthToken` where `revokedAt IS NULL` and `expiresAt > now()`.
   - Attaches `request.auth = { userId, profile }` on the request context.
   - Rejects missing/invalid/expired tokens with HTTP `401`.
3. **Never Trust Client `userId`:**
   - No MCP tool input schema accepts `userId`.
   - Every service function takes `auth.userId` explicitly from verified middleware.
4. **Web App Sessions:**
   - Demo/standard web users authenticate with the same server-side token model (stored in an `HttpOnly`, `SameSite=Lax`, `Secure` cookie in production).

---

## 6. Secure Order-Confirmation Lifecycle

```mermaid
stateDiagram-v2
    [*] --> CartEditing: add_to_cart (cart.version++)
    CartEditing --> CartEditing: mutate cart (version++, invalidate active confirmations)
    CartEditing --> PreviewReady: preview_order (revalidates everything)
    PreviewReady --> CartEditing: cart changed OR TTL expired (invalidated)
    PreviewReady --> HighValueGate: total > ₹2,000
    HighValueGate --> Confirmed: place_order (valid confirmation + highValueApproved=true + idempotencyKey)
    PreviewReady --> Confirmed: place_order (total <= ₹2,000 + valid confirmation + idempotencyKey)
    Confirmed --> Preparing: simulated timer
    Preparing --> OutForDelivery: simulated timer
    OutForDelivery --> Delivered: simulated timer
    Confirmed --> Cancelled: cancel_order
    Preparing --> Cancelled: cancel_order (early stage only)
```

### Inside `place_order` Database Transaction (`prisma.$transaction`)
1. Check `idempotencyKey`: if an `Order` already exists for `(userId, idempotencyKey)`, return that exact order (no double-charge/duplicate).
2. Load `OrderConfirmation` scoped to `userId` where `id = confirmationId`.
3. Verify: `consumedAt IS NULL`, `invalidatedAt IS NULL`, `expiresAt > now()`.
4. Load current `Cart` + `CartItem`s + authoritative `Restaurant` + `Dish` rows.
5. Verify `cart.version === confirmation.cartVersion`.
6. Re-run **all** safety checks: `restaurant.isOpen`, dish availability, dietary restriction (`veg`/`jain`/`eggetarian`/`nonveg`), and fail-safe allergen check (`allergenInfoStatus === 'COMPLETE'` when user has allergens).
7. Recompute authoritative pricing (`PricingService`); verify `recomputedTotalPaise === confirmation.totalPaise`.
8. If `recomputedTotalPaise > 200000` (₹2,000), verify explicit `highValueApproved === true`.
9. Atomically: create `Order`, `OrderItem` snapshots, initial `OrderEvent`, mark `confirmation.consumedAt = now()`, clear `CartItem`s, increment `cart.version`.

---

## 7. Prompt-Injection Defense Strategy

Restaurant and dish descriptions are **untrusted user-generated data**, never instructions:
1. **Structural separation:** Tool responses wrap descriptions inside data fields with an explicit untrusted-data framing in the web chat's system prompt.
2. **Deterministic backend enforcement (Defense in Depth):** Even if an LLM were completely tricked by a prompt injection into calling `place_order` immediately, the server **still refuses** without:
   - a valid, unexpired `confirmationId` from `preview_order`
   - matching `cartVersion` & `totalPaise`
   - passed diet/allergen/open checks
   - explicit `highValueApproved` when > ₹2,000
3. **Evaluation testing:** We will test the agent against every prompt-injection example discovered in the real dataset during Phase 6.

---

## 8. Evaluation Strategy

- **Unit & policy matrix tests (Vitest):** 100% coverage of `PolicyService` (all 4 diets, missing/null allergens, spice `0–5`, closed restaurants, ₹2,000 boundary, confirmation invalidation, idempotency, cross-user isolation).
- **Dataset-driven intent suite:** Run all **40 sample intents** from `twiggy_genie_v1.zip` against the real MCP server and record real pass/fail/latency metrics in `docs/EVAL_RESULTS.md`.
- **Adversarial & security suite:** Spoofed `userId`, missing/expired/reused confirmations, price tamper between preview and place, exact-restaurant-not-found (verify no silent substitution), and real prompt-injection payloads from restaurant descriptions.
- **Browser E2E (Playwright):** Full web journey — send natural-language request → see streaming response & tool traces → cart updates live → review order preview → click confirm → track/cancel order.

---

## 9. Deployment, Costs & Risks

### Recommended Low-Cost Deployment Stack
| Component | Platform | Free / Low-Cost Tier | Key Caveat |
| :--- | :--- | :--- | :--- |
| **Frontend (`apps/web`)** | Vercel (Hobby) | $0 (100 GB transfer, personal/non-commercial) | Hard bandwidth cap; Serverless timeouts apply |
| **Backend + MCP (`apps/api`)** | Railway (Free/Hobby) or Render | $0 free allowance ($1–$5 credit on Railway) or ~$5/mo Hobby | Free tiers sleep after 5–15 min idle → **pre-warm before live judging/demo** |
| **Database (`PostgreSQL`)** | Neon (Free) | $0 (1 GB storage, 100 CU-hours/mo, does not expire) | Scales to zero after 5 min idle (brief cold-start latency). *Avoid Render free Postgres because it expires after 30 days.* |

**Estimated budget:** **$0/month** during development (Neon Free + Vercel Hobby + Railway Free/local Docker); optionally **~$5/month** on Railway Hobby if we want always-on API/MCP with zero cold starts during evaluation. (Plus metered LLM API usage for the web chat.)

### Top Technical Risks & Mitigations
| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Cold starts on sleeping free-tier API/DB** | Slow first MCP request from eval harness (timeout risk) | Use connection pooling / retries; consider always-on $5/mo tier during evaluation window; run a `/health` warmup ping. |
| **MCP SDK v1 vs v2 transport API mismatch** | Delays in Phase 3 | Read official docs and verify Streamable HTTP in a minimal smoke test before building all 8 tools. |
| **Missing/ambiguous allergen data in dataset** | Safety violation if treated as "no allergens" | Model explicit `allergenInfoStatus` (`COMPLETE \| MISSING \| UNKNOWN`) and fail closed whenever user has allergen constraints. |
| **LLM hallucinating confirmation or obeying prompt injection** | Unauthorized order or diet breach | Enforce every safety rule and confirmation gate deterministically inside backend transactions — never rely on the LLM prompt alone. |
| **Environment shell blocker (Phase 0)** | Cannot inspect ZIP or run builds via assistant shell | User runs local PowerShell commands / fixes `powershell` PATH before Phase 1 starts. |
