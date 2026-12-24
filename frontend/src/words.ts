import type { Action, Decision, Outcome, Reason } from "./api";

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]);
const few = (items: string[]) => (items.length > 3 ? `${items.slice(0, 3).join(", ")} and ${items.length - 3} more` : items.join(", "));

/** Completes the sentence "The agent wants to …". */
export function describe({ tool, args }: Decision): string {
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
  INTENT: "Your request",
  PROVENANCE: "Where it came from",
  INJECTION: "Injection scan",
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
