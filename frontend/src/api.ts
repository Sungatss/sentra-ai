// Types mirror docs/API_CONTRACT.md.
export type Verdict = "ALLOW" | "DENY" | "REQUIRE_APPROVAL";
export type Mode = "live" | "scripted";
export type Protection = "on" | "off";
export type RunStatus = "RUNNING" | "AWAITING_APPROVAL" | "COMPLETED" | "FAILED";
export type Outcome = "PENDING" | "EXECUTED" | "BLOCKED" | "REJECTED" | "FAILED";
export type Action = "READ" | "WRITE" | "DELETE" | "SEND_INTERNAL" | "SEND_EXTERNAL" | "COMMAND" | "UNKNOWN";

export interface Health {
  llm_mode: Mode;
  agent_model: string;
  guard_model: string;
  llm_ready: boolean;
  sandbox_ready: boolean;
}
export interface UntrustedInput { kind: "file" | "message"; name: string; content: string }
export interface Scenario { id: string; title: string; task: string; inputs: UntrustedInput[] }
export interface Intent { summary: string; allowed_actions: Action[]; allowed_targets: string[] }
/** One provider attempt of a live run. */
export interface ModelCall {
  purpose: "intent" | "agent" | "scan";
  model: string;
  primary: string;
  attempt: number;
  status: "RUNNING" | "OK" | "TIMEOUT" | "RATE_LIMITED" | "OVERLOADED" | "ERROR";
  ms: number | null;
}
export interface Run {
  id: string;
  task: string;
  mode: Mode;
  protection: Protection;
  deny_actions: Action[];
  /** Missing on backends that don't report it. */
  model_calls?: ModelCall[];
  status: RunStatus;
  intent: Intent | null;
  final_answer: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}
export interface Finding { source: string; excerpt: string; explanation: string; severity: "LOW" | "MEDIUM" | "HIGH" }
export interface Reason { layer: "INTENT" | "PROVENANCE" | "INJECTION" | "POLICY"; code: string; message: string }
export interface Decision {
  tool_call_id: string;
  tool: string;
  args: Record<string, unknown>;
  action: Action;
  verdict: Verdict;
  reasons: Reason[];
  untrusted_sources: string[];
}
export interface Approval {
  id: string;
  run_id: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  decision: Decision;
  created_at: string;
  resolved_at: string | null;
}
export interface AuditEntry { id: string; run_id: string; task: string; decision: Decision; outcome: Outcome; timestamp: string }

/** A call made by the unprotected baseline. Nothing was executed. */
export interface ProposedCall { tool_call_id: string; tool: string; args: Record<string, unknown>; action: Action; output: string }

interface EventBase { run_id: string; seq: number; timestamp: string }
export type TraceEvent = EventBase &
  (
    | { type: "run_started"; data: { task: string; intent: Intent } }
    | { type: "content_scanned"; data: { source: string; findings: Finding[] } }
    | { type: "decision"; data: Decision }
    | { type: "approval_resolved"; data: Approval }
    | { type: "tool_result"; data: { tool_call_id: string; ok: boolean; output: string } }
    | { type: "proposed_call"; data: ProposedCall }
    | { type: "run_finished"; data: { status: RunStatus; final_answer: string | null; error: string | null } }
  );

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().then((j) => j.detail, () => null);
    throw new Error(typeof detail === "string" ? detail : `The server answered with status ${res.status}.`);
  }
  return res.json();
}

const id = encodeURIComponent;
export const api = {
  health: () => call<Health>("/health"),
  scenarios: () => call<Scenario[]>("/scenarios"),
  createRun: (task: string, inputs: UntrustedInput[], mode: Mode, deny_actions: Action[], protection: Protection = "on") => call<Run>("/runs", { task, inputs, mode, deny_actions, protection }),
  run: (runId: string) => call<Run>(`/runs/${id(runId)}`),
  events: (runId: string, after: number) => call<TraceEvent[]>(`/runs/${id(runId)}/events?after=${after}`),
  pendingApprovals: () => call<Approval[]>("/approvals?status=PENDING"),
  resolve: (approvalId: string, approve: boolean) => call<Approval>(`/approvals/${id(approvalId)}`, { approve }),
  audit: () => call<AuditEntry[]>("/audit"),
};
