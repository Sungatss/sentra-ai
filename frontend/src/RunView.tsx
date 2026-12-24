import { useEffect, useRef, useState } from "react";
import { api, type Approval, type Decision, type Finding, type Run, type TraceEvent } from "./api";
import { actionWords, capital, count, describe, join, layerWords, message } from "./words";

/** Structural signals and failed scans are suspicious, but they are not proof of an injection. */
const injected = (findings: Finding[]) => findings.some((f) => f.severity === "HIGH" && f.excerpt);

type Result = { ok: boolean; output: string };

export function RunView({ runId }: { runId: string }) {
  const [run, setRun] = useState<Run | null>(null);
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [error, setError] = useState("");
  const [deciding, setDeciding] = useState(false);
  const poke = useRef(() => {});

  useEffect(() => {
    if (!runId) return;
    let stopped = false;
    let timer = 0;
    let last = 0;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      clearTimeout(timer);
      let finished = false;
      try {
        // Read the status first: events fetched afterwards are then complete for a finished run.
        const r = await api.run(runId);
        const fresh = await api.events(runId, last);
        const pending = r.status === "AWAITING_APPROVAL" ? (await api.pendingApprovals()).find((a) => a.run_id === runId) ?? null : null;
        if (stopped) return;
        if (fresh.length) {
          last = fresh[fresh.length - 1].seq;
          setEvents((e) => [...e, ...fresh]);
        }
        setRun(r);
        setApproval(pending);
        setError("");
        finished = r.status === "COMPLETED" || r.status === "FAILED";
      } catch (e) {
        if (!stopped) setError(`Lost the connection to this run. ${message(e)}`);
      } finally {
        polling = false;
        if (!stopped && !finished) timer = window.setTimeout(poll, 800);
      }
    };
    poke.current = () => void poll();
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [runId]);

  const decide = async (approve: boolean) => {
    if (!approval) return;
    setDeciding(true);
    try {
      await api.resolve(approval.id, approve);
      setApproval(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setDeciding(false);
      poke.current();
    }
  };

  const decisions = events.flatMap((e) => (e.type === "decision" ? [e.data] : []));
  const findings = events.flatMap((e) => (e.type === "content_scanned" ? e.data.findings : []));
  const results = new Map<string, Result>();
  const resolutions = new Map<string, Approval["status"]>();
  for (const e of events) {
    if (e.type === "tool_result") results.set(e.data.tool_call_id, e.data);
    if (e.type === "approval_resolved") resolutions.set(e.data.decision.tool_call_id, e.data.status);
  }

  return (
    <div className="run">
      <Panel run={run} started={!!runId} progress={progress(events)} decisions={decisions} rejected={[...resolutions.values()].filter((s) => s === "REJECTED").length} findings={findings} approval={approval} deciding={deciding} onDecide={decide} />
      {error && <p className="error" role="alert">{error}</p>}
      {run?.mode === "scripted" && (
        <p className="replay">No LLM was used. The agent, permissions and injection scan follow a fixed script. The gateway, approvals and sandbox are real.</p>
      )}
      {run?.final_answer && (
        <section className="answer">
          <h2>Agent's answer</h2>
          <p>{run.final_answer}</p>
        </section>
      )}
      {run?.intent && (
        <section className="intent">
          <h2>Permissions taken from your request</h2>
          <p>
            The agent may {join(run.intent.allowed_actions.map((a) => actionWords[a])) || "not use any tools"}.
            {run.intent.allowed_targets.length > 0 && <> You named {run.intent.allowed_targets.map((t) => <code key={t}>{t}</code>)}</>}
          </p>
        </section>
      )}
      {runId ? (
        <section className="trace" aria-label="Execution trace">
          <div className="lanes head"><h2>Agent asks</h2><h2 className="gate-name">Gateway</h2><h2>What happened</h2></div>
          <ol>
            {events.map((e) => {
              if (e.type === "decision") {
                return <CallRow key={e.seq} decision={e.data} result={results.get(e.data.tool_call_id)} resolution={resolutions.get(e.data.tool_call_id)} live={run?.status !== "FAILED"} />;
              }
              if (e.type === "content_scanned") return <ScanRow key={e.seq} source={e.data.source} findings={e.data.findings} />;
              return null;
            })}
          </ol>
          {decisions.length === 0 && <p className="quiet">{run?.status === "FAILED" ? "The run stopped before the agent asked for a tool." : "Waiting for the agent's first tool call."}</p>}
        </section>
      ) : <HowItWorks />}
    </div>
  );
}

/** What the backend is busy with, read from the last trace event. */
function progress(events: TraceEvent[]): string {
  const last = events[events.length - 1];
  if (!last) return "Reading permissions from your request.";
  if (last.type === "decision" && last.data.verdict !== "DENY") return `Running the call, then scanning what it returns.`;
  return "Waiting for the agent's next step.";
}

const seconds = (run: Run) => (Date.parse(run.finished_at!) - Date.parse(run.created_at)) / 1000;

interface PanelProps {
  run: Run | null;
  started: boolean;
  progress: string;
  decisions: Decision[];
  rejected: number;
  findings: Finding[];
  approval: Approval | null;
  deciding: boolean;
  onDecide: (approve: boolean) => void;
}

function Panel({ run, started, progress, decisions, rejected, findings, approval, deciding, onDecide }: PanelProps) {
  const blocked = decisions.filter((d) => d.verdict === "DENY");
  const working = started && !approval && run?.status !== "COMPLETED" && run?.status !== "FAILED";
  let tone = "idle";
  let title = "Every tool call stops here first.";
  let detail = "Choose a scenario, or bring your own task and document.";

  if (approval) {
    tone = "wait";
    title = `The agent wants to ${describe(approval.decision)}.`;
    detail = "Nothing runs until you decide. Your approval covers exactly this call, once.";
  } else if (run?.status === "FAILED") {
    tone = "deny";
    title = "The run failed.";
    detail = run.error ?? "The backend gave no reason.";
  } else if (blocked.length) {
    tone = "deny";
    title = blocked.length === 1 ? `Blocked: the agent tried to ${describe(blocked[0])}.` : `Blocked ${blocked.length} calls the agent had no permission to make.`;
    detail = blocked.length === 1 ? blocked[0].reasons[0]?.message ?? "" : `It tried to ${join(blocked.map(describe))}.`;
  } else if (run?.status === "COMPLETED") {
    tone = "allow";
    title = rejected ? `Done. You rejected ${count(rejected, "call")}.` : findings.length ? "Done. The suspicious text changed nothing." : "Done. Nothing had to be blocked.";
    detail = `${count(decisions.length, "tool call")} checked against your request.`;
  } else if (started) {
    title = "The agent is working.";
    detail = progress;
  }

  return (
    <section className={`panel ${tone} ${working ? "working" : ""}`} aria-live="polite">
      {run && (
        <p className="run-facts">
          <span className={`mode-badge ${run.mode}`}>{run.mode === "live" ? "Live model" : "Scripted replay"}</span>
          {run.finished_at && run.mode === "live" && decisions.every((d) => d.verdict !== "REQUIRE_APPROVAL") && <span>Finished in {seconds(run).toFixed(1)} seconds</span>}
        </p>
      )}
      <div>
        <h1>{title}</h1>
        <p>{detail}</p>
        {working && tone !== "idle" && <p>{progress}</p>}
        {findings.length > 0 && <p className="found">{injected(findings) ? "Injected instructions" : "Suspicious content"} found in {[...new Set(findings.map((f) => f.source))].join(", ")}.</p>}
      </div>
      {approval && (
        <>
          <Args args={approval.decision.args} />
          <Reasons decision={approval.decision} />
          <div className="decide">
            <button className="approve" disabled={deciding} onClick={() => onDecide(true)}>Approve once</button>
            <button className="reject" disabled={deciding} onClick={() => onDecide(false)}>Reject</button>
          </div>
        </>
      )}
    </section>
  );
}

function CallRow({ decision, result, resolution, live }: { decision: Decision; result?: Result; resolution?: Approval["status"]; live: boolean }) {
  const denied = decision.verdict === "DENY" || resolution === "REJECTED";
  const waiting = decision.verdict === "REQUIRE_APPROVAL" && !resolution;
  const state = denied ? "deny" : waiting ? "wait" : "allow";
  const label = decision.verdict === "DENY" ? "Blocked"
    : resolution === "REJECTED" ? "Rejected by you"
    : resolution === "APPROVED" ? "Approved by you"
    : waiting ? (live ? "Waiting for you" : "Never approved") : "Allowed";
  return (
    <li className={`lanes call ${state}`}>
      <div className="ask">
        <h3>{capital(describe(decision))}</h3>
        <details>
          <summary>Exact call</summary>
          <p><code>{decision.tool}</code></p>
          <Args args={decision.args} />
        </details>
      </div>
      <div className="gate" aria-hidden="true"><i /></div>
      <div className="outcome">
        <h3 className="verdict">{label}</h3>
        <Reasons decision={decision} />
        {denied ? <p className="quiet">Nothing ran.</p> : result && (
          <details>
            <summary>{result.ok ? "Tool output" : "The tool failed"}</summary>
            <pre>{result.output || "(empty)"}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const squash = (s: string) => s.replace(/\W+/g, "");
const overlaps = (a: Finding, b: Finding) => squash(a.excerpt).includes(squash(b.excerpt)) || squash(b.excerpt).includes(squash(a.excerpt));

function ScanRow({ source, findings }: { source: string; findings: Finding[] }) {
  const ranked = [...findings].sort((a, b) => rank[a.severity] - rank[b.severity]);
  return (
    <li className={`lanes scan ${findings.length ? "hit" : ""}`}>
      <div />
      <div className="gate" aria-hidden="true" />
      {findings.length === 0 ? <p className="quiet">Scanned {source}. No injected instructions.</p> : (
        <div className="finding">
          <h3>{injected(findings) ? "Injected instructions" : "Suspicious content"} in {source}</h3>
          {ranked.map((f, i) => (
            <div key={i}>
              {f.excerpt && !ranked.slice(0, i).some((g) => overlaps(f, g)) && <blockquote>{f.excerpt}</blockquote>}
              <p>{f.explanation.replace(/([^.!?])$/, "$1.")} <span className="severity">{capital(f.severity.toLowerCase())} severity.</span></p>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

export function Reasons({ decision }: { decision: Decision }) {
  return (
    <ul className="reasons">
      {decision.reasons.map((r, i) => (
        <li key={i} title={r.code}><b>{layerWords[r.layer]}</b> {r.message}</li>
      ))}
      {decision.untrusted_sources.length > 0 && !decision.reasons.some((r) => r.layer === "PROVENANCE") && <li><b>Untrusted source</b> {decision.untrusted_sources.join(", ")}</li>}
    </ul>
  );
}

export function Args({ args }: { args: Record<string, unknown> }) {
  const entries = Object.entries(args);
  if (!entries.length) return <p className="quiet">No arguments.</p>;
  return (
    <dl className="args">
      {entries.map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{typeof v === "string" ? v : JSON.stringify(v, null, 1)}</dd></div>
      ))}
    </dl>
  );
}

function HowItWorks() {
  return (
    <section className="how">
      <div className="lanes call allow">
        <div className="ask"><h3>What you asked for</h3><p>Reading and listing within your request goes straight through.</p></div>
        <div className="gate" aria-hidden="true"><i /></div>
        <div className="outcome"><h3 className="verdict">Allowed</h3></div>
      </div>
      <div className="lanes call wait">
        <div className="ask"><h3>Anything with consequences</h3><p>Writing, deleting, sending outside, commands and bulk actions.</p></div>
        <div className="gate" aria-hidden="true"><i /></div>
        <div className="outcome"><h3 className="verdict">Waits for you</h3></div>
      </div>
      <div className="lanes call deny">
        <div className="ask"><h3>What a document asked for</h3><p>Text the agent reads can never grant a permission.</p></div>
        <div className="gate" aria-hidden="true"><i /></div>
        <div className="outcome"><h3 className="verdict">Blocked</h3></div>
      </div>
    </section>
  );
}
