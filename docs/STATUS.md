# Status (2026-12-24)

## Done

- Backend, gateway, sandbox, console and Compose stack merged into `main`.
- Backend suite: 50 passed. Frontend production build passes.
- Browser smoke test on the Compose stack, scripted mode: two benign tasks, approval, rejection, a real sandbox command, three blocked attack calls, audit history.
- Sandbox container checked: no network, read-only, non-root.

## Not verified

- Live mode against a real model, and therefore a new jury document end to end. Only mocked provider responses have been tested.

## Blocker

- `LLM_API_KEY` in `.env`, plus `LLM_BASE_URL` and model names if the provider is not OpenAI. Then run each scenario and the jury example in `docs/DEMO.md` with the live model.
