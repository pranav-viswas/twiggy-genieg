# Twiggy Genie — Project Status

**Last updated:** 2026-12-27  
**Active priority:** Complete live Gemini evaluation baseline and verify live Web/API/MCP deployment  
**Working branch:** `fix/gemini-eval-timeout` (branched from `main`)  
**PR #2:** [MERGED — Twiggy Genie: natural-language ordering, personal accounts & verified checkout](https://github.com/pranav-viswas/twiggy-genieg/pull/2) (merged `2026-12-26`)

## Latest verified CI

Two consecutive clean pre-deployment runs passed on the hardening branch:

- [Backend checks — success, run #51952187077](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51952187077), commit 9317b492224ba76346a1e43d3ef25cdcb5e80e40.
- [Backend checks — success, run #51952128972](https://github.com/pranav-viswas/twiggy-genieg/actions/runs/51952128972), commit f6d3474d8df9c367878a21076ce89ad0b8b0f245.

The latest run applied migrations to a fresh PostgreSQL 16 database, verified migration history, seeded the CI fixture twice, verified database contents, passed typecheck and ESLint, passed 45 API tests, 7 web tests, 5 shared-package tests and 3 database offline tests (4 full-dataset checks are intentionally skipped in the offline suite), passed Chromium browser flows for normal/high-value orders and account logout/login, and built every workspace.

The browser smoke test stubs the Gemini SSE response only. Signup/login, catalog/search, menu, cart, preview, approval, placement, tracking and cancellation are real requests to Fastify backed by disposable PostgreSQL.

## The product journey Twiggy Genie must demonstrate

This is the central competition demo. It is more important than adding optional UI polish or extra technical features.

1. **Create/sign into an account.** The person saves their diet, allergens, city, budget and delivery address.
2. **Ask naturally.** Example: “Find me spicy vegetarian food under ₹300 that arrives within 30 minutes, with no peanuts.”
3. **Search real catalog data.** Twiggy Genie must turn every explicit constraint into filters and search the available restaurants/dishes. For this example, “spicy” means spice level at least 3/5, final payable price must be at most ₹300 including the ₹30 delivery fee, ETA must be at most 30 minutes, the dish must be vegetarian and peanut-free, and allergen metadata must be safe.
4. **Show actual dish choices.** Each match should show dish and restaurant, spice level, ETA, delivered total and why it fits. Do not only return a restaurant name. Do not silently relax a filter.
5. **Let the person choose.** The user clicks Add to cart on a specific safe dish. A recommendation/search request by itself does not add or order food.
6. **Show the live cart.** The cart uses real server state, allows quantity changes/removal, and displays subtotal, ₹30 delivery fee and final total.
7. **Preview before placing.** Show items, delivery address, ETA, subtotal, delivery charge and exact total. Never place an order without a clear user confirmation.
8. **Place and track.** Only after confirmation, place the order and show its ID/status, tracking and cancellation where allowed.

For explicit “order something matching these filters” requests, Genie may select a qualifying returned dish, add it and prepare the preview, but it must still wait for the user's final confirmation before placing it.

### Safety behavior visible to the customer

The screenshot issue is fixed in the web menu presentation. Restaurant descriptions now render as ordinary descriptions; the internal “Untrusted restaurant description” label is not shown. A non-vegetarian dish remains correctly blocked for a vegetarian profile, but the reason is plain language (for example, “Not suitable for your vegetarian preference”) rather than raw schema values such as `veg_type=nonveg`. Allergen blocks also use human-readable explanations. The backend checks remain authoritative.

## Implemented and verified

| Area | Current status |
|---|---|
| Personal accounts | Registration, password login, current-session endpoint, logout revocation, separate profiles and carts. Passwords use salted scrypt hashes; only SHA-256 bearer-token hashes are stored. |
| Evaluator identities | `POST /api/eval/token` remains separate from customer accounts for competition evaluation. |
| Natural-language filter enforcement | Deterministic backend guard preserves explicit spice, budget, ETA and minimum restaurant-rating constraints even if Gemini omits one from its `search_restaurants` arguments. More restrictive model filters are retained. |
| Restaurant/dish discovery | Real database search applies diet/allergen safety, open status, final budget including delivery, spice and ETA filters, and returns matching safe dishes. |
| Cart and order API | User-specific cart, quantity changes/removal, authoritative pricing, order preview, explicit high-value approval above ₹2,000, idempotent order placement, tracking and cancellation. |
| Customer-facing menu safety | Internal untrusted-data label removed; diet/allergen reasons translated into plain language; unsafe/unavailable/over-budget dishes cannot be added. |
| Remote MCP | All eight required Streamable HTTP tools are exercised against disposable PostgreSQL. |
| Gemini adapter | Documented function-response envelope and thought-signature handling are implemented; provider errors are classified; default model is `gemini-helium`. |
| Live Gemini diagnostic | `pnpm --filter @twiggy/api check:gemini` performs a harmless two-turn tool-call round trip without DB or commerce operations. It is implemented but has not yet been run with a real key in this environment. |

## Latest automated results

Latest pre-deployment run #51952187077:

- Shared package: **5 passed**.
- Web unit tests: **7 passed**.
- Database offline tests: **3 passed; 4 full-dataset checks skipped** by design in the offline suite.
- API tests: **45 passed**, including PostgreSQL-backed auth, REST/MCP, order and safety checks.
- Total Vitest results: **60 passed, 4 skipped**.
- Chromium smoke passed at mobile/desktop widths: signup/profile creation; natural-language spicy/under-₹300/within-30-minute search; dish display; peanut block; real cart and preview; normal order placement, tracking and cancellation; high-value approval and separate customer confirmation; logout/token revocation/returning login.
- Fresh migrations, migration history, idempotent seed, DB verification, TypeScript, ESLint and full workspace build: **passed**.
- The browser test stubs only the assistant SSE content. Authentication, catalog, cart, preview, approval and order APIs use the real Fastify API and disposable PostgreSQL. It is not proof of real Gemini chat.

## Remaining release gates

1. **Real Gemini baseline evaluation:** `GEMINI_API_KEY` is already configured as a GitHub Actions secret. Five live runs on `2026-12-27` are recorded in `docs/EVAL_RESULTS.md`; `gemini-helium` passed once in `#52110819727` but is currently returning intermittent HTTP 503 / `PROVIDER_UNAVAILABLE` and >45s latency, and `gemini-2.5-flash` returned `MODEL_UNAVAILABLE`. Branch `fix/gemini-eval-timeout` adds configurable `GEMINI_REQUEST_TIMEOUT_MS` (default `90_000` ms) and a workflow `model` input. Once upstream stabilizes (or another model is enabled on the key), run `limit: 2`, then `25` or `40`, fix surfaced failures, and update `docs/EVAL_RESULTS.md`.
2. **Live deployment & MCP smoke test:** Confirm the public Web/API/MCP URLs (none are recorded in repository metadata yet), run a live `POST /api/eval/token` → `/mcp` smoke test in a real MCP client, and record the verified URLs in `README.md`.

## Operational boundaries

- PR #2 (`backend-hardening-2026-12-25`) is merged into `main` (`2026-12-26`).
- Current Phase 1/3/4 timeout, eval-workflow, and documentation updates live on branch `fix/gemini-eval-timeout` (`main` untouched).
- No live Vercel/production URL is currently configured in GitHub repository metadata or deployments.
- No Neon production SQL writes, migrations, seeds or production-branch changes have been performed in this workstream.
- CI and eval workflows use disposable PostgreSQL only.
