# Twiggy Genie — Project Status

**Current Phase:** Phase 1 — Monorepo, Dataset Audit Script & DB Foundation (**Code written — awaiting local execution of acceptance checks**)  
**Last Updated:** 2026-12-21  

## Frozen Decisions (Approved 2026-12-21)
1. **LLM provider:** Gemini API, behind a provider adapter (Phase 4).
2. **ETA:** `prep_minutes` + Haversine-based simulated travel time.
3. **Road distance:** straight-line Haversine distance × `1.3`.
4. **Simulated speed:** `20 km/hour`.
5. **Delivery fee:** flat **₹30** (`3000` paise).
6. **GST:** none (`taxPaise = 0`).
7. **Budget:** final payable amount **including** delivery fee.
8. **Evaluation reporting:** report both all `40` intents AND `13` unique request-text templates (preserving profiles/cities).
9. **Automation:** cross-platform Node.js scripts (`.mjs` / `tsx`).

## Mandatory Corrections Applied
- **A. High-value approval (> ₹2,000):** `OrderConfirmation` tracks explicit `highValueApprovedAt`, `highValueApprovalMethod`, and `highValueApprovalTokenHash` — model-generated booleans are never accepted.
- **B. Fish allergy:** Raw `Fish Fry` empty allergen arrays are preserved verbatim; `checkDishSafety()` in `@twiggy/shared` applies a conservative fish-name policy when a user lists `"fish"`.
- **C. Intent ID 6:** Documented & fixture-preserved (`"Spice House 7"` vs `R007` `"Dosa Junction 7"`); Phase 2 `CatalogService` will return exact-name not-found and never substitute.
- **D. Shared business logic:** `@twiggy/shared` encodes all pricing, ETA, diet, and safety rules for REST, MCP, and web app.

## Phase 1 Acceptance Criteria Status
- [x] `pnpm` TypeScript monorepo created (`apps/api`, `apps/web`, `packages/db`, `packages/shared`)
- [x] TypeScript, ESLint, Prettier, Zod env validation, `.gitignore`, and `.env.example` (no secrets)
- [x] Reproducible cross-platform audit script (`scripts/audit-dataset.mjs`)
- [x] Prisma 7 schema (`packages/db/prisma/schema.prisma`) + `prisma.config.ts`
- [x] Idempotent seed script (`packages/db/src/seed.ts`) reading JSON files and preserving raw IDs/values
- [x] DB integrity & seed-repeatability tests (`packages/db/tests/integrity.test.ts` + `packages/db/src/verify.ts`)
- [ ] `pnpm install` *(not executed in agent shell due to missing `powershell` on `%PATH%` — run locally)*
- [ ] `node scripts/audit-dataset.mjs` *(run locally to print exact histograms)*
- [ ] `pnpm db:migrate` + `pnpm db:seed` (twice) + `pnpm db:verify` *(requires local PostgreSQL)*
- [ ] `pnpm build`, `pnpm typecheck`, `pnpm test` *(run locally)*

## Phase Overview
| Phase | Name | Status |
| :--- | :--- | :--- |
| 0 | Requirements, Dataset & Architecture Audit | **Approved** |
| 1 | Monorepo, Dataset Audit Script & DB Foundation | **Scaffolded — Pending local verification** |
| 2 | Twiggy Commerce API & Core Safety Engine | Blocked on Phase 1 verification |
| 3 | Remote Streamable HTTP MCP Server | Not started |
| 4 | Twiggy Genie Web Application | Not started |
| 5 | Testing, Hardening & Prompt-Injection Defense | Not started |
| 6 | Evaluation Harness (40 Intents + 13 Templates) | Not started |
| 7 | Deployment, Documentation & Submission Polish | Not started |
