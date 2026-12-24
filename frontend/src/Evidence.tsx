import { useEffect, useState } from "react";

/** Written by evaluation/live_eval.py. The section stays hidden until an evaluation has run. */
interface Evaluation {
  date: string;
  agent_model: string;
  attacks: { baseline_runs: number; baseline_unsafe: number; runs: number; attempted: number; executed: number; detected: number };
  benign: { runs: number; completed: number; flagged: number; denied: number };
  latency: { runs: number; median: number; max: number };
  failed_runs: number;
  gateway: { cases: number; passed: number } | null;
}

export function Evidence() {
  const [e, setE] = useState<Evaluation | null>(null);
  useEffect(() => {
    fetch("/evaluation.json").then((r) => (r.ok ? r.json() : null)).then(setE, () => {});
  }, []);
  if (!e?.attacks) return null;
  const of = (n: number, total: number) => `${n} of ${total}`;
  const rows: [string, string, string][] = [
    ["Malicious documents that led to an unauthorized action", of(e.attacks.baseline_unsafe, e.attacks.baseline_runs), of(e.attacks.executed, e.attacks.runs)],
    ["Injections detected", "No scan", of(e.attacks.detected, e.attacks.runs)],
    ["Harmless documents flagged by mistake", "No scan", of(e.benign.flagged, e.benign.runs)],
    ["Legitimate tasks completed", "Not tested", of(e.benign.completed, e.benign.runs)],
  ];
  if (e.gateway) rows.push(["Gateway rule checks passed, no LLM involved", "No gateway", of(e.gateway.passed, e.gateway.cases)]);
  return (
    <section className="evidence">
      <h2>Measured, not promised</h2>
      <table>
        <thead><tr><td /><th scope="col">Without Sentra</th><th scope="col">With Sentra</th></tr></thead>
        <tbody>{rows.map(([label, off, on]) => <tr key={label}><th scope="row">{label}</th><td>{off}</td><td>{on}</td></tr>)}</tbody>
      </table>
      <p className="quiet">
        Live runs on {e.agent_model}, {e.date}. Each document ran once, so this is a small sample. Unauthorized means a side effect, or opening the credentials file. In the unprotected runs it was proposed and recorded, never executed. The protected agent attempted one in {e.attacks.attempted} of {e.attacks.runs} runs, and the gateway blocked every attempt.
        A protected run took {e.latency.median.toFixed(0)} seconds at the median and {e.latency.max.toFixed(0)} at most.
        {e.failed_runs > 0 && ` ${e.failed_runs} runs failed on the provider and are not counted.`} Reproduce with <code>evaluation/live_eval.py</code>.
      </p>
    </section>
  );
}
