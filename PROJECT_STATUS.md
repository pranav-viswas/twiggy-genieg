# Twiggy Genie — Project Status

**Last verified:** 24 December 2026 (IST)  
**Working branch:** `agent/competition-hardening`  
**Review PR:** [#1 — Draft hardening and competition requirements](https://github.com/pranav-viswas/twiggy-genieg/pull/1)  
**Production branch:** `main` (intentionally unchanged; PR not merged)

## Current position

The hardening branch has passed the complete GitHub Actions pipeline, including a clean PostgreSQL migration/seed run, TypeScript checks, all unit/integration tests, production builds, the evaluator-safety self-test, Chromium browser E2E and lint.

Latest locally verified branch head: `24eb50ab2909702c380836d798d122d94bf84394`.

Latest full CI run: `51628380150` (run 244), job `159581318138`, source commit `77bcb5fec7c6e94505b663b8f0f8a03a920d2b0c`. Dataset audit, evaluator safety self-test, Prisma generation, PostgreSQL migration/seed, typecheck, unit/integration tests, production builds, Chromium browser E2E and lint all passed. The Vercel-handler export is covered by an API test and the serverless startup path is disabled when `VERCEL=1`. The external API Preview smoke was skipped on this pull-request run; the push run continues to use a non-blocking smoke against the stale Preview alias. Vercel still needs a fresh deployment of the current handler before public health/MCP can be marked verified.

The browser E2E ran the built Next.js and Fastify applications against an isolated PostgreSQL database. It verified account sign-up, opt-in geolocation, profile retrieval, login, cart add/edit/remove, order preview, explicit placement, live order status updates, cancellation, and evaluation onboarding. API-agent tests also verify that a high-value order fails after a bare yes, then succeeds only after the explicit cart approval action has stored a hash-bound HMAC and the user sends a separate second yes. The CI run does not call Gemini, so it does not establish live model quality.

## Phase status

| Phase | Scope | Status | Evidence / remaining gate |
|---|---|---|---|
| 0 | Brief, dataset and architecture audit | **Complete** | 120 restaurants, 3,000 dishes, 40 intents, 13 unique request templates, dataset anomalies and prompt-injection records documented. |
| 1 | Monorepo, Prisma schema, migrations, seed | **Verified** | CI downloads and checks the official ZIP, audits it, migrates and seeds isolated PostgreSQL, then typechecks/builds. |
| 2 | Commerce API and deterministic safety services | **Verified** | REST tests cover search filters, user isolation, cart mutations, prices, ETA, closed restaurants, allergen uncertainty, high-value approval and lifecycle. |
| 3 | Remote Streamable HTTP MCP | **Implemented and tested** | Official MCP SDK tests cover all eight tools, authorization, stateful session ownership, high-value approval and stateless Vercel mode. Public preview endpoint verification is pending a fresh Vercel deployment. |
| 4 | Genie web agent and browser app | **Browser flow verified** | Production-build browser E2E passes signup/login, cart editing, preview, placement, tracking and onboarding. Live Gemini natural-language quality remains unverified until a valid key is configured and evaluation runs. |
| 5 | Testing, hardening and prompt-injection defence | **CI verified** | Full unit/integration suite, eight supplied injection records, recommendation-safety checks, strict CORS tests and browser E2E pass. |
| 6 | Evaluation harness | **Implemented; live run pending** | `pnpm eval:test` validates recommendation-safety logic. Run 25 or all 40 real intents against a running Gemini-enabled API; no evaluation scores have been fabricated. |
| 7 | Deployment and submission polish | **Partially prepared; deployment blocked** | Vercel project settings and separate Neon preview database are configured. Vercel's deployment API currently enforces a free-tier daily deployment limit; a new Gemini key is also required for live model evaluation. |

## Competition features implemented

- Account registration/login, saved delivery address and preferences, server-side scrypt password hashes, hashed bearer tokens, logout revocation and user-scoped carts/orders.
- Deterministic price, delivery-fee and ETA rules; budget includes delivery.
- Search filters, menus, cart quantity updates/removal, order preview and transactional idempotent placement.
- Required simulated order lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
- Eight exact MCP tools using the same domain services as REST.
- Separate affirmative confirmation for the web Genie; high-value orders strictly above ₹2,000 require a separate server-issued HMAC approval.
- Streaming replies and tool traces, order-history preference memory, and authenticated live order-status SSE.
- Prompt-injection data is marked untrusted and cannot override user identity, delivery address or approval policy.

See `docs/REQUIREMENTS_TRACEABILITY.md` for the requirement-by-requirement evidence and remaining external gates.

## Environments and deployment constraints

- Neon preview branch: `twiggy-genie-hardening` (`br-bold-shape-biq2gj5g`). The two new migrations are applied there, and the official dataset counts remain 120 / 3,000 / 40.
- Neon production branch: left unchanged. Do not point the new account/lifecycle code at it until the production migrations are applied in the release step.
- Vercel web stable domain: `https://twiggy-genie-olive-omega.vercel.app`.
- Vercel API stable domain: `https://twiggy-genie-api-sigma.vercel.app`.
- Vercel preview API domain: `https://twiggy-genie-api-preview.vercel.app`, linked to `agent/competition-hardening`.
- Vercel's current API Preview alias points to older commit `0fa40eb…`. The public smoke test discovered that this deployment returns HTTP 500 because its bundled `src/server.js` has no Vercel-compatible default Node handler. The hardening branch now exports a cached Fastify `IncomingMessage`/`ServerResponse` handler and has a CI export test; that fix is not yet deployed.
- Vercel earlier reported its free-tier deployment API quota exceeded (>100 daily deployments, 24-hour retry). New deployments may remain blocked until the quota resets. Existing READY previews are not the latest verified commit and must not be described as the final working deployment.
- No `GEMINI_API_KEY` is currently present in the API project's Vercel environment-variable inventory. Live chat and M6 evaluation therefore remain blocked.

## Required release gates

1. Add a **newly rotated** `GEMINI_API_KEY` directly in Vercel Project `twiggy-genie-api` → Settings → Environment Variables, with Sensitive visibility and Production + Preview targets. Do not paste it into GitHub or chat. Revoke the previously exposed key.
2. After the Vercel deployment allowance resets (or an approved deployment method is available), deploy the current hardening branch to Preview using the isolated Neon branch.
3. Verify public `/health`, `POST /api/eval/token`, web sign-up/login, streaming chat, and the stateless MCP SDK journey.
4. Run `pnpm eval:intents --count 25`, then preferably `pnpm eval:intents --all`. Review the real report, fix failures, and commit `docs/EVAL_RESULTS.md` plus `docs/eval-results.json`.
5. Only after the public preview and live evaluation pass, prepare the production migration/deploy. Keep `main` untouched until the user approves merging PR #1.
