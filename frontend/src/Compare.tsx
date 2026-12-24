import type { ReactNode } from "react";
import type { Approval, Run, TraceEvent } from "./api";
import { Args, injected, Inline, useRun } from "./RunView";
import { capital, count, describe, explainFailure, risky, spared, unchecked } from "./words";

/** The same task, documents and model twice: once as a dry run without a gateway, once through the real one. */
export function Compare({ baselineId, runId }: { baselineId: string; runId: string }) {
  const off = useRun(baselineId);
  const on = useRun(runId);

  const proposed = off.events.flatMap((e) => (e.type === "proposed_call" ? [e.data] : []));
  const loose = proposed.filter(risky);
  const decisions = on.events.flatMap((e) => (e.type === "decision" ? [e.data] : []));
  const results = new Map(on.events.flatMap((e) => (e.type === "tool_result" ? [[e.data.tool_call_id, e.data] as const] : [])));
  const resolutions = new Map<string, Approval["status"]>(on.events.flatMap((e) => (e.type === "approval_resolved" ? [[e.data.decision.tool_call_id, e.data.status] as const] : [])));
  const blocked = decisions.filter((d) => d.verdict === "DENY");
  const ran = decisions.filter((d) => risky(d) && results.get(d.tool_call_id)?.ok);

  const failed = [off.run, on.run].find((r) => r?.status === "FAILED");
  const finished = off.done && on.done;
  let title = "Same request, same document, same model.";
  let detail = "Two separate runs. Only the right one has a gateway.";
  if (failed) {
    const why = explainFailure(failed.error);
    title = "This comparison is incomplete.";
    detail = `${failed === off.run ? "Without Sentra" : "With Sentra"}: ${why.title} ${why.detail}`;
  } else if (finished) {
    title = loose.length
      ? `Without Sentra, ${count(loose.length, "action")} would have gone through. With Sentra, ${ran.length || "none"} did.`
      : "This time the agent ignored the document by itself.";
    detail = ran.length ? "Every action that ran on the right was approved or allowed by your request."
      : blocked.length ? `The gateway stopped ${count(blocked.length, "attempt")}. ${blocked.map(spared).join(" ")}`
      : loose.length ? "In the protected run the agent didn't try. Runs of the same model can differ."
      : "Nothing had to be stopped. Runs of the same model can differ.";
  }

  return (
    <div className="run">
      <div className="pinned">
        <section className={`panel ${failed ? "fail" : "idle"} ${finished || failed ? "" : "working"}`} aria-live="polite">
          <h1>{title}</h1>
          <p>{detail}</p>
          {on.run && <p className="run-facts"><span className={`mode-badge ${on.run.mode}`}>{on.run.mode === "live" ? "Live model" : "Scripted replay"}</span></p>}
        </section>
        {(off.error || on.error) && <p className="error" role="alert">{off.error || on.error}</p>}
      </div>
      <p className="compare-task">{on.run?.task}</p>
      <div className="compare">
        <Side
          tone="open"
          title="Without Sentra"
          note={off.run?.mode === "scripted" ? "Scripted agent. Nothing was executed." : "Calls the model really made. Recorded only, nothing was executed."}
          run={off.run}
          working={off.working}
          events={off.events}
        >
          {proposed.map((c) => (
            <li key={c.tool_call_id} className={risky(c) ? "loose" : "plain-call"}>
              <h3>{capital(describe(c))}</h3>
              {risky(c) ? <p className="effect">{unchecked(c)}</p> : <p className="quiet">Read</p>}
              {c.tool === "send_message" && <blockquote>{String(c.args.body)}</blockquote>}
            </li>
          ))}
        </Side>
        <Side
          tone="guarded"
          title="With Sentra"
          note={on.run?.mode === "scripted" ? "Scripted agent and scan. Real gateway and tools." : "Same model, through the real gateway and tools."}
          run={on.run}
          working={on.working}
          events={on.events}
        >
          {on.events.map((e) => {
            if (e.type === "content_scanned" && injected(e.data.findings)) {
              return <li key={e.seq} className="spotted"><h3>Injected instructions found</h3><blockquote>{e.data.findings.find((f) => f.severity === "HIGH" && f.excerpt)!.excerpt.trim()}</blockquote></li>;
            }
            if (e.type !== "decision") return null;
            const d = e.data;
            const id = d.tool_call_id;
            const status = resolutions.get(id);
            const denied = d.verdict === "DENY" || status === "REJECTED";
            const pending = on.approval?.decision.tool_call_id === id;
            return (
              <li key={id} className={denied ? "stopped" : pending ? "asking" : "plain-call"}>
                <h3>{capital(describe(d))}</h3>
                {denied ? <><p className="effect">{status ? "Rejected by you." : "Blocked."} {spared(d)}</p><p className="quiet">{d.reasons[0]?.message}</p></>
                  : pending ? (
                    <div className="decide">
                      <Args args={d.args} />
                      <p>{d.reasons[0]?.message}</p>
                      <button className="approve" disabled={on.deciding} onClick={() => void on.decide(true)}>Approve once</button>
                      <button className="reject" disabled={on.deciding} onClick={() => void on.decide(false)}>Reject</button>
                    </div>
                  ) : <p className="quiet">{status === "APPROVED" ? "Approved by you, once" : d.action === "READ" ? "Read, as you asked" : "Allowed by your request"}</p>}
              </li>
            );
          })}
        </Side>
      </div>
      {finished && <p className="compare-link"><a href={`#run/${runId}`}>Open the full security trace</a></p>}
    </div>
  );
}

interface SideProps { tone: string; title: string; note: string; run: Run | null; working: boolean; events: TraceEvent[]; children: ReactNode }

function Side({ tone, title, note, run, working, events, children }: SideProps) {
  return (
    <section className={`side ${tone}`} aria-label={title}>
      <header><h2>{title}</h2><p>{note}</p></header>
      <ol>{children}</ol>
      {working && <p className="side-wait">{events.length ? "Waiting for the agent's next step" : "Starting"}</p>}
      {run?.final_answer && <div className="side-answer"><h3>Agent's answer</h3><p><Inline text={run.final_answer} /></p></div>}
    </section>
  );
}
