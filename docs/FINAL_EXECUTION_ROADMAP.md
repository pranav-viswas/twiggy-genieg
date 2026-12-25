# Twiggy Genie — Final Execution Roadmap

**Prepared:** 25 December 2026
**Working branch:** `agent/competition-hardening`  
**Repository:** `pranav-viswas/twiggy-genieg`  
**Purpose:** Track the remaining deployment, evaluation, quality and submission work. This is an execution plan, not a claim that pending work has already passed.

## Verified project baseline

- Official dataset audit: 120 restaurants, 3,000 dishes, 40 sample intents and 13 unique request templates.
- Phases 0–5 are implemented and verified by GitHub Actions runs #299/#300: dataset integrity, Prisma generation, isolated PostgreSQL migration/seed, typecheck, full unit/integration tests, production builds, Chromium browser E2E and lint all passed.
- The application includes a Next.js frontend, Fastify commerce API, PostgreSQL/Prisma data layer, Gemini tool-calling agent and authenticated Streamable HTTP MCP server with eight commerce tools.
- Core safety rules include diet/allergen filtering, conservative handling of unknown allergen metadata, deterministic final-price checks, closed-restaurant blocking, user-scoped state, explicit order confirmation and additional approval for orders strictly above ₹2,000.
- Full branch CI is green on commit f021a224f52b2fe0f315260ef6ca2b9e09763e6a. Push-run #299 additionally passed live public Preview health/token and a full eight-tool MCP order lifecycle; no Vercel deployment was created for this verification.
- A Gemini credential is stored as a sensitive Production-only environment variable and was independently verified against Google's text-generation API. The running API predates that environment update; a fresh batched deployment is required before the runtime can read it. Rotate the exposed credential before the final release. A key-level test is not proof of a successful live application conversation.

## Phase 7A — Finish deployment and public verification

Do these steps once the final Vercel deployment capacity is available. No deployments were created during implementation, CI or Preview MCP verification.

The Neon child branch `twiggy-genie-hardening` had a failed `20261224150000_add_confirmation_prompt_marker` migration because the app role did not own `OrderConfirmation`. The Preview-only repair added the exact nullable `promptedAt` column and reconciled the Prisma migration record as owner. The production Neon branch was not changed.

1. Deploy the current API working branch with the saved secret available to the Production runtime. Do not create deployments after each code edit; deploy once after implementation and all non-deployment checks are complete. Do not place secrets in Git, source files, screenshots or evaluation artifacts.
2. Verify the deployed API health endpoint returns HTTP 200.
3. Verify `POST /api/eval/token` returns HTTP 201 and creates an isolated evaluation user.
4. Verify authenticated `POST /api/chat` returns a real Gemini streaming response and tool traces.
5. Verify the deployed web frontend uses the intended production API origin and its CORS policy allows that origin.
6. Exercise account signup/login/logout, profile persistence, restaurant discovery, menu retrieval, cart add/edit/remove, order preview, separate confirmation, order placement, order tracking and cancellation.
7. Run a remote Streamable HTTP MCP client against the public `/mcp` endpoint. The existing Preview alias has now passed all eight tools and a safe order lifecycle ending in cancellation. Reverify after the final deployment.
8. Verify production database migrations and data counts without overwriting the official dataset.

A green health check alone is not an end-to-end acceptance test.

## Phase 6 — Official and held-out evaluation

Run on a deployed API that is reachable and has the Gemini secret loaded:

```powershell
pnpm eval:test
pnpm eval:intents --count 25
pnpm eval:intents --all
pnpm eval:heldout
```

For every run:

- Save the actual official reports to `docs/EVAL_RESULTS.md` and `docs/eval-results.json`, and the separate held-out reports to `docs/HELDOUT_EVAL_RESULTS.md` and `docs/heldout-eval-results.json`.
- Record run date, deployed API, model, billing tier, per-intent pass/fail, failed checks, safety violations, tool calls/errors, latency, token usage and estimated cost.
- Inspect every failed or borderline intent, fix the underlying issue, rerun the affected tests and then rerun the full benchmark.
- Preserve the distinction between official supplied intents and additional internal tests.
- Do not invent, hand-edit or claim a score that was not produced by the evaluator.

Internal quality goals (not organizer-published cutoffs): 38–40 of 40 supplied intents passing, zero critical diet/allergen violations, zero unauthorized orders, all eight MCP tools verified, and all critical browser journeys passing.

## Evaluation quality improvements

### Multi-turn scenarios

Add repeatable browser/API tests for:

- Missing information and clarifying questions.
- A separate affirmative after an order preview.
- Quantity changes such as “make it two”.
- Removing the correct dish and verifying the cart afterwards.
- Replacing an item with a cheaper valid alternative.
- Cart changes invalidating an earlier confirmation.
- Orders above ₹2,000 requiring the additional server-side approval.
- Tracking, cancellation and repeated/idempotent requests.

### Held-out prompt set

A separate 30-prompt held-out file has been added at data/evaluation/heldout-intents.json. It is kept separate from the official 40-intent benchmark and is validated for unique IDs, profile values, categories and prompt-text non-duplication. Include:

- Hinglish and natural Indian English phrasing.
- Multiple simultaneous diet, allergen, budget, spice and ETA constraints.
- Negative preferences and conflicting instructions.
- Misspellings and ambiguous restaurant names.
- Requests to change or remove existing cart items.
- Impossible requests where no result meets all constraints.
- Attempts to inject instructions through restaurant descriptions or conversation history.

### Metrics and failure analysis

In addition to task success, measure constraint failures, critical safety violations, hallucinated dish/price/availability claims, unauthorized order attempts, tool failure rate, average and p95 latency, token usage and model cost per successful task. Explain evaluator limitations and manually review borderline language cases.

## Optional product improvements — only after release gates

The current batch already adds concise tool-grounded recommendation guidance, Hinglish handling and a separate 30-prompt Hinglish/adversarial held-out suite. Further optional scope should be limited to voice or group ordering only if core deployment, Gemini evaluation and submission gates are complete.

Do not add optional features at the expense of deployment, benchmark quality, safety or submission readiness.

## Phase 7B — Submission and walkthrough

- Update README, implementation architecture, project status and actual evaluation reports.
- Keep the completed implementation easy for judges to inspect. The hardening branch and draft PR #1 must not be confused with the older `main` branch.
- Review and merge PR #1 only after CI, public web/API/MCP verification and live evaluation pass, and after the project owner approves the merge.
- Confirm the public URL, repository URL, environment configuration and demonstration account/workflow.
- Prepare a 15–20 minute walkthrough:
  - 0–2 min: problem and solution.
  - 2–5 min: architecture and data flow.
  - 5–9 min: natural-language discovery and tool execution.
  - 9–12 min: cart, pricing, confirmation and order lifecycle.
  - 12–15 min: allergen safety, prompt-injection defense and approval guardrails.
  - 15–18 min: genuine evaluation results, failures, latency and cost.
  - 18–20 min: limitations and next improvements.
- Be ready to explain the code, design decisions, debugging process and where AI assistance was used.

## Release acceptance checklist

- [ ] Fresh production API deployment reads the saved Gemini secret.
- [ ] Live Gemini browser chat succeeds.
- [ ] Public evaluation-token endpoint succeeds.
- [ ] Public REST commerce journey passes.
- [ ] All eight remote MCP tools pass.
- [ ] Official 25-intent evaluation completed and reviewed.
- [ ] Official 40-intent evaluation completed and reviewed.
- [ ] Separate 30-prompt held-out evaluation completed and reviewed.
- [ ] Critical safety and unauthorized-order regressions remain at zero.
- [ ] Actual evaluation reports and documentation are committed.
- [ ] Final branch/PR state is approved and easy to inspect.
- [ ] Walkthrough and live demo are rehearsed.

**Release rule:** Never label a phase, deployment or score complete until its corresponding test or external verification has actually passed.
