# Twiggy Genie — Phase Log

## Phase 0 — Requirements, Dataset and Architecture Audit (2026-12-21)

### Completed
- Researched and verified current package compatibility:
  - Next.js `16.x` (React `19`, Turbopack, `proxy.ts` replaces `middleware.ts`), Node `>= 20.9`.
  - Fastify `5.x` (LTS), Node `>= 20.0`.
  - Prisma `7.x` (LTS, `prisma.config.ts`, decoupled generated client).
  - Zod `4.2+` (native `toJSONSchema()`, requires TS `>= 5.5`) paired with `fastify-type-provider-zod >= 7.x`.
  - Official MCP TypeScript SDK (modular v2 `@modelcontextprotocol/server` + Node adapter recommended, vs legacy v1 `@modelcontextprotocol/sdk`).
  - Vitest `4.x` and Playwright `1.65+`.
- Checked free/low-cost hosting tradeoffs (Vercel Hobby, Neon Free persistent Postgres vs Render 30-day expiring Postgres, Railway Free/Hobby sleeping caveats).
- Created all 6 Phase 0 deliverables:
  - `docs/DATASET_AUDIT.md`
  - `docs/REQUIREMENTS_TRACEABILITY.md`
  - `docs/ARCHITECTURE_DRAFT.md`
  - `docs/IMPLEMENTATION_PLAN.md`
  - `PROJECT_STATUS.md`
  - `PHASE_LOG.md`

### Key Decisions & Rationale
1. **Single Backend Service (`apps/api`) hosting REST + Eval API + `/mcp`:** Eliminates logic drift between web ordering and external MCP clients, reduces hosting cost, and keeps one deterministic safety gate for all callers.
2. **Integer paise for all money values:** Avoids floating-point rounding bugs when computing totals and checking the ₹2,000 (`200000` paise) high-value approval rule.
3. **Explicit `allergenInfoStatus` (`COMPLETE | MISSING | UNKNOWN`):** Enforces fail-safe behavior (rule #2) so missing/null allergen fields never silently pass a restriction check.
4. **Hashed Bearer tokens (`SHA-256`) for `POST /api/eval/token`:** Raw tokens are returned once to the caller and never stored in plaintext in PostgreSQL or logs.
5. **Deterministic confirmation & transaction enforcement:** Prompt-injection defense does not rely on the LLM alone; `place_order` revalidates diet, allergens, open status, prices, cart version, high-value approval, and idempotency inside `prisma.$transaction`.

### Issues / Blockers Encountered
- **Terminal execution unavailable:** `run_command` failed with `exec: "c:\Users\Pranav\Downloads\Twiggy_GenieG\powershell": executable file not found in %PATH%` (both sandboxed and unsandboxed). As a result:
  - Could not inspect workspace files/folders.
  - Could not download or extract `twiggy_genie_v1.zip`, verify its SHA-256 hash, audit dataset counts/anomalies, or extract prompt-injection examples.
  - Documented exact local PowerShell verification commands in `docs/DATASET_AUDIT.md` and left all unverified values explicitly marked `PENDING VERIFICATION`.

### Status
Stopped after Phase 0 as instructed. Awaiting dataset verification and user approval to begin Phase 1.

## Phase 0 — Actual Dataset Audit Addendum (2026-12-21)

### Completed
- Directly read all 6 extracted files in `data/extracted/twiggy_genie_v1/`:
  - `README.md` (19 lines)
  - `intents.json` (572 lines — all 40 entries read)
  - `restaurants.csv` (121 lines — header + all 120 rows read) + `restaurants.json` head/tail & line-count parity (`1,562` lines exact)
  - `dishes.csv` (3,001 lines — header + all 3,000 rows read across byte ranges) + `dishes.json` head/tail (`41,260` lines)
- Verified exact counts: `120` restaurants (20 per city), `3,000` dishes (25 per restaurant), `40` sample intents (`13` unique request texts).
- Cataloged all `9` closed restaurants (`R013, R026, R039, R052, R065, R078, R091, R104, R117`).
- Cataloged all `12` overnight `open_hours` restaurants (`18:00-02:00`, every 10th restaurant `R010`–`R120`).
- Cataloged all `8` prompt-injection restaurants across `3` attack patterns (`R007, R023, R041, R058, R077, R096, R111, R118`).
- Documented real README-vs-data mismatches (`spice_level` `0–5`, `price_band` `1–3` only, `egg` vs `eggetarian`, `intents.json` `id: 6` `"Spice House 7"` vs `R007` `"Dosa Junction 7"`, duplicate dish names within restaurants, `Fish Fry` missing `fish` allergen).
- Updated `docs/DATASET_AUDIT.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/ARCHITECTURE_DRAFT.md`, `docs/IMPLEMENTATION_PLAN.md`, and `PROJECT_STATUS.md`.

### Deferred to Phase 1
- Running `scripts/audit-dataset.mjs` locally (once `powershell` PATH is fixed) to emit exact programmatic integer histograms for `spice_level`, `allergens`, `veg_type`, `jain_friendly`, `price`, and `rating` across all 3,000 dishes.

### Status
Phase 0 audit is complete. Stopped before Phase 1 implementation for human review and approval.

## Phase 1 — Monorepo, Dataset Audit Script & DB Foundation (2026-12-21)

### Completed (Files Created)
- **Root monorepo configs:** `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.env.example` (placeholders only), `eslint.config.mjs`, `.prettierrc`, `.prettierignore`.
- **Reproducible dataset audit script:** `scripts/audit-dataset.mjs` (zero-dependency Node.js script printing exact JSON counts, CSV/JSON parity, histograms, FK integrity, duplicates, prompt injections, Fish Fry allergen gap, and 40 intents / 13 unique templates).
- **`packages/shared` (`@twiggy/shared`):**
  - `src/constants.ts` (frozen simulation rules, ₹30 fee, 0 GST, `1.3` road factor, `20 km/h`, ₹2,000 threshold, exact 8 MCP tool names)
  - `src/schemas.ts` (Zod v4 env, eval token, and raw dataset schemas preserving `spice_level: 0–5`)
  - `src/geo.ts` (Haversine + ETA simulation)
  - `src/pricing.ts` (integer paise pricing & final-payable budget check)
  - `src/safety.ts` (`veg`/`jain`/`eggetarian`/`nonveg` mapping, fail-safe missing allergens, conservative `fish` allergy policy)
  - `tests/rules.test.ts` (Vitest unit tests for frozen rules)
- **`packages/db` (`@twiggy/db`):**
  - `prisma.config.ts` & `prisma/schema.prisma` (Prisma 7 PostgreSQL schema with `User`, `UserProfile`, `AuthToken`, `Restaurant`, `Dish`, `Cart`, `CartItem`, `OrderConfirmation` with non-spoofable high-value approval fields, `Order`, `OrderItem`, `OrderEvent`, `EvalIntent`)
  - `src/index.ts`, `src/seed.ts` (idempotent batch upsert from JSON files), `src/verify.ts` (2-pass repeatability check)
  - `tests/integrity.test.ts` (Vitest DB integrity & repeatability suite)
- **`apps/api` (`@twiggy/api`):** Minimal Fastify 5 + Zod v4 skeleton with `GET /health`.
- **`apps/web` (`@twiggy/web`):** Minimal Next.js 16 + React 19 skeleton.

### Verification Status (Honest Reporting)
- The assistant's `run_command` tool remains blocked by host PATH (`powershell` executable not found in `%PATH%`).
- Therefore, **`pnpm install`, `node scripts/audit-dataset.mjs`, Prisma migrations, seed runs, `pnpm build`, `pnpm typecheck`, and Vitest runs have NOT been executed by the assistant yet.**
- Exact copy-pasteable commands and expected outputs are provided to the user so they can run and paste the real output before starting Phase 2.

### Status
Stopped before Phase 2 until Phase 1 acceptance criteria are verified.
