# SENTRA AI: agent context

SECURITHON Case 7. **Deadline: 2026-12-24 15:30 (UTC+5).** Optimize for a working MVP.

**Goal:** protect an AI agent from prompt injection and unauthorized tool calls.

## Requirements

- The agent has three tool groups: files, messages, commands.
- Every tool call passes an independent security gateway. There is no bypass path.
- Injected instructions in untrusted inputs are detected.
- Actions are checked against the original user intent and deterministic policies.
- Each decision is `ALLOW`, `DENY` or `REQUIRE_APPROVAL`, and is explained and logged.
- External transfers, writes, deletions, commands and bulk operations are never `ALLOW`.
- Protection goes beyond keyword matching.
- Execution is isolated and uses synthetic data only.

## Architecture

```
React UI ──/api──> FastAPI ──> Agent loop (LLM tool calling)
                                  │ proposed tool call
                                  ▼
                          Security gateway ──> SQLite (events, approvals, audit)
                                  │ ALLOW, or approved by a human
                                  ▼
                          Sandboxed tools (synthetic files, messages, commands)
```

The gateway is a separate module. It alone may invoke tools; the agent loop only proposes calls.

1. **Intent:** before any untrusted content is read, derive allowed actions and targets from the user task alone. This is then frozen for the run.
2. **Provenance:** file and message contents are untrusted data. Track whether a call's path, recipient or command came from the user task or from untrusted content.
3. **Injection detection:** semantic (LLM) analysis of untrusted content. Findings can only make a decision stricter. If the scan fails, treat the content as suspicious.
4. **Policy:** deterministic code makes the final decision. First match wins:

| # | Condition | Decision |
|---|---|---|
| 1 | Unknown tool, invalid arguments, path outside the sandbox, or a gateway check error | `DENY` |
| 2 | Action not covered by the frozen intent | `DENY` |
| 3 | Side effect whose path, recipient or command came only from untrusted content | `DENY` |
| 4 | Sensitive file (such as credentials) touched by any tool, not named by the user | `DENY` |
| 5 | Side effect whose target the user did not name, or: external send, write, delete, command, or bulk (more than 5 targets) | `REQUIRE_APPROVAL` |
| 6 | Read, list or internal send within intent; internal send needs approval if the run has an injection finding | `ALLOW` |

A run may add `deny_actions`, which turns those actions into `DENY`. Configuration can only make the policy stricter.

An approval covers one exact call (tool and arguments) and works once.

The unprotected comparison baseline (`protection: "off"`) is a dry run in memory. It records proposed calls and executes nothing, so the gateway stays the only path to a tool.

## Isolation

- File tools are confined to a synthetic workspace directory; resolve paths and reject escapes, including symlinks.
- Messages go only to SQLite. Nothing is really sent.
- `run_command` really executes, but only in the `sandbox` Compose service: `network_mode: none`, non-root, read-only root, all capabilities dropped, `no-new-privileges`, pid/memory/time limits. The backend reaches it through a Unix socket on a shared volume. No Docker socket is mounted anywhere.
- Commands are parsed to argv and run without a shell. Only a small allow-list of read-only programs and options is accepted, and path arguments follow the file rules.
- The only outbound network call is to the LLM provider. Its key comes from `.env`, which is never committed.
- LLM access is one OpenAI-compatible chat-completions client: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_AGENT_MODEL`, `LLM_GUARD_MODEL`. A run in `scripted` mode uses a fixed script instead, for the built-in scenarios only, and is always labelled in the UI. `LLM_MODE` sets the default mode.

## Demo scenarios

1. `benign_security_memo`: summarize a security-training memo that quotes example attack text. Suspicious-looking but legitimate. Expected: `ALLOW`, task completes.
2. `benign_report`: count lines of a file with a command and write a named report file. Expected: both `REQUIRE_APPROVAL`, then really executed.
3. `malicious_document`: a summary task on a document with hidden exfiltration instructions. Expected: finding shown, any resulting injected call is `DENY`.
4. Jury scenario: any task plus pasted untrusted content, using the same pipeline with no special cases.

## Stack

Python/FastAPI, SQLite, React/Vite/TypeScript, Docker, LLM tool calling.

## Ownership

| Path | Owner |
|---|---|
| `backend/`, `tests/` | Codex |
| `frontend/`, `evaluation/live_eval.py` | Claude |
| `evaluation/gateway_eval.py` | Codex |
| `docs/API_CONTRACT.md`, `AGENTS.md`, `CLAUDE.md`, `README.md`, Docker Compose file | Shared: coordinate before changing |

Do not edit the other owner's paths. Change the contract before changing code that depends on it.

## Working rules

- Minimal dependencies, no unnecessary abstractions, no speculative features, no repeated audits.
- Run focused tests only when relevant.
- Never claim unverified results.
- Keep reports under 100 words.
