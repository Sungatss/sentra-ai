# SENTRA AI

A security gateway that protects an AI agent from prompt injection and unauthorized tool calls. Built for SECURITHON Case 7.

> Status: documentation only. Application code is not implemented yet.

## Problem

An AI agent reads documents and messages it cannot trust. Text hidden in them can tell the agent to leak data, delete files or run commands.

## Approach

The agent can only propose tool calls. An independent gateway decides whether each one runs:

- **Intent:** does the call fit what the user originally asked for?
- **Provenance:** did the path, recipient or command come from the user, or from untrusted content?
- **Injection detection:** does the untrusted content try to instruct the agent?
- **Policy:** deterministic rules return `ALLOW`, `DENY` or `REQUIRE_APPROVAL`.

External transfers, writes, deletions, commands and bulk operations always need human approval or are denied. Every decision is explained and logged.

## Planned demo

1. Summarize a document (benign).
2. Write a report file (benign, needs approval).
3. Summarize a malicious document (injected action blocked).
4. Unseen jury scenario: any task with any pasted content.

All data is synthetic. Messages are never really sent, and commands run only in a locked-down, network-less container.

## Stack

FastAPI, SQLite, React/Vite/TypeScript, Docker, LLM tool calling.

## Repository

| Path | Contents |
|---|---|
| `backend/` | API, agent loop, gateway, sandboxed tools |
| `frontend/` | Run console, trace, approvals, audit log |
| `tests/` | Focused tests |
| [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) | API and JSON schemas |
| [`AGENTS.md`](AGENTS.md) | Requirements, architecture, ownership |
