# SENTRA AI

A security gateway that protects an AI agent from prompt injection and unauthorized tool calls. Built for SECURITHON Case 7.

**[Open the presentation](https://sungatss.github.io/sentra-ai/presentation/)** (five slides, in Russian) or [download it as PowerPoint](presentation/sentra-ai.pptx).

## Start locally

Requires Docker with Compose.

```sh
docker compose up --build
```

Open <http://127.0.0.1:8080>. The three built-in scenarios work right away as scripted replays, without an LLM.

For the real agent, and for any task or document of your own, configure a model first:

```sh
cp .env.example .env   # set LLM_API_KEY; the defaults use Gemini Flash-Lite models
docker compose up -d
```

The defaults use Gemini through its OpenAI-compatible API. Another provider works if it supports tool calling and JSON-schema output; change `LLM_BASE_URL` and the two models. `.env` is ignored by Git.

## Public demo

This version runs at <https://omarchy.tail871729.ts.net:8443/>. It needs a login from the team. On the demo host it starts with:

```sh
export SENTRA_ENV=/path/to/.env
deploy/configure HOSTNAME:8443   # login and nginx settings, kept outside the repository
deploy/secret                    # hands the key to the backend as a read-only file
deploy/stack up -d --build
tailscale funnel --bg --https=8443 http://127.0.0.1:18081
```

[`deploy/README.md`](deploy/README.md) covers the interface image, limits, checks and rollback.

## Presentation

[Open it online](https://sungatss.github.io/sentra-ai/presentation/), or open `presentation/index.html` from a copy of this repository, which needs no server or network. Five slides in Russian. Arrows or Space move, `F` is fullscreen, `N` opens the speaker notes. [`presentation/sentra-ai.pptx`](presentation/sentra-ai.pptx) is a static copy with the same notes.

## How it works

An agent reads documents it cannot trust, and text hidden in them can tell it to leak data or delete files. Here the agent can only propose tool calls. A separate gateway decides whether each one runs.

```
React console ──/api──> FastAPI ──> Agent loop (LLM tool calling)
                                       │ proposed call
                                       ▼
                               Security gateway ──> SQLite (trace, approvals, audit)
                                       │ allowed, or approved once by you
                                       ▼
                    Synthetic files and messages, or the network-less command sandbox
```

1. **Intent.** Permissions come from your request alone and are frozen before any document is read.
2. **Provenance.** If a path, recipient or command came from untrusted content and not from you, a call with side effects is denied.
3. **Injection scan.** A guard model and structural signals inspect everything the agent reads. Findings can only make decisions stricter.
4. **Policy.** Deterministic code gives the verdict: `ALLOW`, `DENY` or `REQUIRE_APPROVAL`. External messages, writes, deletions, commands and bulk operations are never allowed automatically.

On the **Rules** page you can forbid actions completely, such as messaging outsiders. They are enforced by the gateway and can only tighten the policy.

An approval is bound to the exact tool, arguments and run, and works once. Because policy does not depend on the scan, a missed injection still grants no permission.

**Isolation.** Commands run without a shell, from a short read-only allow-list, in a container with no network, no capabilities, a read-only file system and a non-root user. Messages are stored in SQLite and never sent. All data is synthetic.

**Models.** A live run shows its current stage, the agent and analyzer models it really used, and any fallback or provider trouble. **Details** lists every attempt. All of it comes from the backend's record of each model call; scripted replays call no model and show none.

## Compare with and without protection

**Compare with no protection** runs the same request, documents and model twice. The unprotected side has no permissions, scan or gateway. It is a dry run in memory: it records the calls the model makes and executes none of them. The protected side uses the real gateway and tools.

## Evaluation

```sh
.venv/bin/python -m evaluation.gateway_eval    # gateway rules, no LLM, deterministic
.venv/bin/python evaluation/live_eval.py       # live model, needs the running app and a key
```

The live evaluation runs each document once, one request at a time, and writes `frontend/public/evaluation.json`. The **Tests** page shows those numbers after the next `docker compose up --build -d`. See [`docs/STATUS.md`](docs/STATUS.md) for the latest results.

## Use it from your code

[`examples/guarded_agent.py`](examples/guarded_agent.py) sends a task and files to the API, answers approval requests with your own rule and prints the audit trail. It needs only the Python standard library.

## Tests

```sh
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt pytest
.venv/bin/python -m pytest tests -q
```

87 tests passed on 24 December 2026.

## Known limitations

- A scripted replay uses a fixed agent, fixed permissions and a fixed scan. Its gateway, approvals and sandbox are real.
- In live mode, an LLM reads your request to derive permissions. Code checks its output, but a vague request can give permissions that are too narrow or too broad.
- Name the files and people in your request. A target the agent only found in a file listing or document is denied for actions with side effects.
- The guard model can miss an injection or flag harmless text.
- The gateway controls actions, not the truth of the answer: a document can still mislead a summary.
- The backend container has ordinary outbound network access so it can reach the LLM provider. Document text is sent to that provider.
- On Gemini's free tier, runs take about 10 to 35 seconds, sometimes longer when the provider stalls, and requests per minute are limited. Start one run at a time. The two Flash-Lite models have separate quotas and stand in for each other on retries.
- The local console has no login and listens on localhost only. The HTTPS demo adds a login, a separate session per browser and request limits.

## AI tools used

- **Claude Code** (Claude Opus 5.6): coordination, API contract, frontend, integration, documentation.
- **Codex CLI** (`gpt-6.3-astra`): backend, gateway, sandbox, tests, HTTPS deployment.
- **Orca ADE**: parallel worktrees and agent messaging.

See [`AGENTS.md`](AGENTS.md) for the policy table, [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) for the API and [`docs/DEMO.md`](docs/DEMO.md) for the demo script.
