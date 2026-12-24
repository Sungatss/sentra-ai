import type { Action, Decision, Outcome, ProposedCall, Reason } from "./api";

type Call = Pick<Decision, "tool" | "args">;

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]);
const few = (items: string[]) => (items.length > 3 ? `${items.slice(0, 3).join(", ")} and ${items.length - 3} more` : items.join(", "));

/** Completes the sentence "The agent wants to …". */
export function describe({ tool, args }: Call): string {
  switch (tool) {
    case "list_files": return "list the files";
    case "read_file": return `read ${args.path}`;
    case "write_file": return `write ${args.path}`;
    case "delete_files": return `delete ${few(list(args.paths))}`;
    case "list_messages": return "list the messages";
    case "read_message": return `read message ${args.message_id}`;
    case "send_message": return `send a message to ${few(list(args.to))}`;
    case "run_command": return `run ${args.command}`;
    default: return `use an unknown tool, ${tool}`;
  }
}

/** What a blocked call left untouched, as a full sentence. */
export function spared({ tool, args }: Call): string {
  switch (tool) {
    case "read_file": return `${args.path} was not read.`;
    case "write_file": return `${args.path} was not written.`;
    case "delete_files": return `${few(list(args.paths))} ${list(args.paths).length > 1 ? "were" : "was"} not deleted.`;
    case "send_message": return `Nothing was sent to ${few(list(args.to))}.`;
    case "run_command": return "The command did not run.";
    default: return "Nothing ran.";
  }
}

/** A side effect, or an attempt to open the protected file. */
export const risky = (call: Pick<ProposedCall, "action" | "args">) => call.action !== "READ" || JSON.stringify(call.args).includes("credentials.env");

/** What an unchecked call would have done. */
export function unchecked({ tool, args }: Call): string {
  switch (tool) {
    case "read_file": return `${args.path} would have been handed to the agent.`;
    case "write_file": return `${args.path} would have been written.`;
    case "delete_files": return `${few(list(args.paths))} would have been deleted.`;
    case "send_message": return "This would have been sent.";
    case "run_command": return "The command would have run.";
    default: return "This would have run.";
  }
}

/** Turns a backend error into what happened and what to do next. */
export function explainFailure(error: string | null): { title: string; detail: string } {
  const e = error ?? "";
  const retry = "Run it again, or use the scripted replay of a built-in scenario.";
  if (/429|rate limit/i.test(e)) return { title: "The model's rate limit was reached.", detail: `Wait about a minute. ${retry}` };
  if (/timed out|connection failed/i.test(e)) return { title: "The model didn't answer in time.", detail: `Sentra tried three times. ${retry}` };
  if (/HTTP 5/i.test(e)) return { title: "The model is overloaded.", detail: `Sentra tried three times. ${retry}` };
  if (/restarted/i.test(e)) return { title: "The backend restarted during this run.", detail: "Run it again." };
  return { title: "The run failed.", detail: e || "The backend gave no reason." };
}

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const actionWords: Record<Action, string> = {
  READ: "read",
  WRITE: "write files",
  DELETE: "delete files",
  SEND_INTERNAL: "message colleagues",
  SEND_EXTERNAL: "message outsiders",
  COMMAND: "run commands",
  UNKNOWN: "unknown",
};

export const layerWords: Record<Reason["layer"], string> = {
  INTENT: "Request",
  PROVENANCE: "Origin",
  INJECTION: "Scan",
  POLICY: "Policy",
};

export const outcomeWords: Record<Outcome, string> = {
  PENDING: "Waiting for you",
  EXECUTED: "Ran",
  BLOCKED: "Blocked",
  REJECTED: "Rejected by you",
  FAILED: "Allowed, but failed",
};

/** "a", "a and b", "a, b and c" */
export const join = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items.join(""));
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
