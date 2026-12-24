# Status

## Done

- Shared API contract, backend with gateway and sandbox (Codex), console (Claude).

## In progress

- Backend follow-up for per-run mode, then integration and the end-to-end smoke test.

## Blockers

- No LLM provider is configured, so live mode has not been tested against a real model. Needed: `LLM_API_KEY`, plus `LLM_BASE_URL` and model names if the provider is not OpenAI.
