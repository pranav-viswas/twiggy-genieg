# Twiggy Genie — AI Usage Log

**Updated:** 26 December 2026

This log records where AI is used in the submitted system and how the implementation was validated. It does not claim evaluation results that have not been measured.

## AI in the product

- **Provider:** Google Gemini through the official @google/genai TypeScript SDK.
- **Configured model:** gemini-helium.
- **Purpose:** natural-language food discovery and multi-step orchestration of the eight commerce tools.
- **Server boundary:** the API key remains in the Fastify server environment. It is not exposed to the browser or committed to the repository.
- **Tool policy:** the model proposes tool calls; strict Zod schemas and authenticated domain services validate and execute them. The backend, not the prompt, is authoritative for identity, diet, allergens, availability, budget, ETA, confirmation and high-value approval.
- **Prompt-injection policy:** restaurant descriptions and third-party content are framed as untrusted data. Instructions embedded in those fields must not change agent policy or order behavior.

## AI-assisted engineering and review

AI coding assistance helped implement and review the monorepo structure, API/domain services, MCP tool schemas, Gemini adapter/orchestrator, frontend flows, tests, evaluation harness and technical documentation. Changes were committed to a dedicated hardening branch and checked through GitHub Actions.

The implementation was not accepted on AI-generated assertions alone. Objective checks include TypeScript, ESLint, unit tests, fresh PostgreSQL migrations, idempotent seeding, API/MCP integration tests and Chromium browser automation.

## Evaluation honesty

The CI browser test uses a deterministic mock of the model SSE stream so it can repeatedly exercise real authentication, catalog, cart, preview, approval and order endpoints without consuming Gemini quota. That browser test is not evidence that real Gemini chat works.

The separate Gemini evaluation workflow is configured to download and verify the official archive, create disposable PostgreSQL, perform a real Gemini tool-call round-trip diagnostic, run 2/25/40 sample intents and record task checks, traces, violations, latency, token usage and estimated cost.

As of this update, no real Gemini result or 40-intent success rate is claimed. The result section in docs/EVAL_RESULTS.md is reserved for the genuine workflow artifact and reviewed findings.

## Data and secret handling

- The source dataset is competition-provided. The complete archive is downloaded only for isolated evaluation and is not committed.
- API keys, database credentials, passwords, approval secrets and raw Bearer tokens must never appear in this log, source control or evaluation reports.
- Evaluation writes are allowed only against a disposable database. The workflow does not use Neon production or deploy to Vercel.
