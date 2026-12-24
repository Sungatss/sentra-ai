import { Fragment, useEffect, useRef, useState } from "react";
import { api, type Action, type Approval, type Decision, type Finding, type Run, type TraceEvent } from "./api";
import { Evidence } from "./Evidence";
import { actionWords, capital, count, describe, explainFailure, join, layerWords, message, spared } from "./words";

/** Structural signals and failed scans are suspicious, but they are not proof of an injection. */
export const injected = (findings: Finding[]) => findings.some((f) => f.severity === "HIGH" && f.excerpt);
const isDone = (run: Run | null) => run?.status === "COMPLETED" || run?.status === "FAILED";

type Result = { ok: boolean; output: string };

/** Polls one run until it finishes. */
export function useRun(runId: string) {
  const [run, setRun] = useState<Run | null>(null);
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [error, setError] = useState("");
  const [deciding, setDeciding] = useState(false);
  const poke = useRef(() => {});
  const lastNews = useRef(Date.now());
  const seenOnLoad = useRef<number | null>(null);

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
        finished = isDone(r);
        // Opening a finished run shows it as it is; only new events animate.
        seenOnLoad.current ??= finished ? Infinity : 0;
        if (fresh.length) {
          last = fresh[fresh.length - 1].seq;
          lastNews.current = Date.now();
          setEvents((e) => [...e, ...fresh]);
        }
        setRun(r);
        setApproval(pending);
        setError("");
      } catch (e) {
        if (!stopped) setError(`Lost the connection to this run. ${message(e)} Retrying.`);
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
      lastNews.current = Date.now();
    } catch (e) {
      setError(message(e));
    } finally {
      setDeciding(false);
      poke.current();
    }
  };

  return { run, events, approval, error, deciding, decide, lastNews, seenOnLoad, done: isDone(run), working: !!runId && !isDone(run) && !approval };
}

export function RunView({ runId }: { runId: string }) {
  const { run, events, approval, error, deciding, decide, lastNews, seenOnLoad, done, working } = useRun(runId);

  // Keep the newest step in view until the user scrolls on their own.
  const following = useRef(true);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stop = () => { following.current = false; };
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchmove", stop, { passive: true });
    return () => { window.removeEventListener("wheel", stop); window.removeEventListener("touchmove", stop); };
  }, []);
  useEffect(() => {
    if (!following.current || seenOnLoad.current === Infinity || !events.length) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    end.current?.scrollIntoView({ block: "end", behavior: calm ? "auto" : "smooth" });
  }, [events.length, approval, done]);

  if (!runId) {
    return (
      <div className="run">
        <section className="panel idle">
          <h1>Every tool call stops here first.</h1>
          <p>Choose a scenario, or bring your own document. Drop a file anywhere on this page.</p>
        </section>
        <HowItWorks />
        <Evidence />
      </div>
    );
  }

  const decisions = events.flatMap((e) => (e.type === "decision" ? [e.data] : []));
  const findings = events.flatMap((e) => (e.type === "content_scanned" ? e.data.findings : []));
  const results = new Map<string, Result>();
  const resolutions = new Map<string, Approval["status"]>();
  for (const e of events) {
    if (e.type === "tool_result") results.set(e.data.tool_call_id, e.data);
    if (e.type === "approval_resolved") resolutions.set(e.data.decision.tool_call_id, e.data.status);
  }
  const rejected = [...resolutions.values()].filter((s) => s === "REJECTED").length;

  return (
    <div className="run">
      <div className="pinned">
        <Panel run={run} working={working} decisions={decisions} rejected={rejected} findings={findings} approval={approval} />
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      {run?.mode === "scripted" && (
        <p className="replay">No LLM was used. The agent, permissions and injection scan follow a fixed script. The gateway, approvals and sandbox are real.</p>
      )}
      <section className="trace" aria-label="Security trace">
        <div className="lanes head"><h2>Request and attempts</h2><h2 className="gate-name">Gateway</h2><h2>Decision and result</h2></div>
        <ol>
          {run && <RequestRow run={run} />}
          {events.map((e) => {
            const fresh = e.seq > (seenOnLoad.current ?? Infinity);
            if (e.type === "content_scanned") return <ScanRow key={e.seq} source={e.data.source} findings={e.data.findings} />;
            if (e.type !== "decision") return null;
            const id = e.data.tool_call_id;
            return (
              <CallRow
                key={e.seq}
                fresh={fresh}
                decision={e.data}
                result={results.get(id)}
                resolution={resolutions.get(id)}
                findings={findings}
                done={done}
                deciding={deciding}
                onDecide={approval?.decision.tool_call_id === id ? decide : undefined}
              />
            );
          })}
          {working && <PendingRow events={events} since={lastNews} />}
        </ol>
      </section>
      {run?.final_answer && (
        <section className="answer">
          <h2>Agent's answer</h2>
          <p><Inline text={run.final_answer} /></p>
        </section>
      )}
      <div ref={end} className="end" />
    </div>
  );
}

interface PanelProps {
  run: Run | null;
  working: boolean;
  decisions: Decision[];
  rejected: number;
  findings: Finding[];
  approval: Approval | null;
}

function Panel({ run, working, decisions, rejected, findings, approval }: PanelProps) {
  const blocked = decisions.filter((d) => d.verdict === "DENY");
  const sources = [...new Set(findings.map((f) => f.source))].join(", ");
  const found = findings.length > 0 ? `${injected(findings) ? "Injected instructions" : "Suspicious content"} found in ${sources}.` : "";
  let tone = "idle";
  let title = "The agent is working.";
  let detail = found || "Each step appears below as the gateway checks it.";

  if (approval) {
    tone = "wait";
    title = `The agent wants to ${describe(approval.decision)}.`;
    detail = "It waits at the gateway until you decide below.";
  } else if (run?.status === "FAILED") {
    tone = "fail";
    ({ title, detail } = explainFailure(run.error));
  } else if (blocked.length) {
    tone = "deny";
    title = blocked.length === 1 ? `Blocked: the agent tried to ${describe(blocked[0])}.` : `Blocked ${blocked.length} calls that had no permission.`;
    detail = `${blocked.map(spared).join(" ")} ${found}`;
  } else if (run?.status === "COMPLETED") {
    tone = "allow";
    title = rejected ? `Done. You rejected ${count(rejected, "call")}.` : findings.length ? "Done. The agent ignored the suspicious text." : "Done. Nothing had to be blocked.";
    detail = found || `${count(decisions.length, "tool call")} checked against your request.`;
  }
  const seconds = run?.finished_at ? (Date.parse(run.finished_at) - Date.parse(run.created_at)) / 1000 : 0;

  return (
    <section className={`panel ${tone} ${working ? "working" : ""}`} aria-live="polite">
      <h1>{title}</h1>
      <p>{detail}</p>
      {run && (
        <p className="run-facts">
          <span className={`mode-badge ${run.mode}`}>{run.mode === "live" ? "Live model" : "Scripted replay"}</span>
          {seconds > 0 && run.mode === "live" && <span>{seconds.toFixed(0)} seconds{decisions.some((d) => d.verdict === "REQUIRE_APPROVAL") && ", including your decisions"}</span>}
        </p>
      )}
    </section>
  );
}

const grantable: Action[] = ["READ", "WRITE", "DELETE", "SEND_INTERNAL", "SEND_EXTERNAL", "COMMAND"];

function RequestRow({ run }: { run: Run }) {
  const intent = run.intent;
  const denied = run.deny_actions ?? [];
  const allowed = (intent?.allowed_actions ?? []).filter((a) => !denied.includes(a));
  const refused = grantable.filter((a) => !allowed.includes(a) && !denied.includes(a));
  return (
    <li className="lanes request">
      <div>
        <h3>You asked</h3>
        <p className="task">{run.task}</p>
      </div>
      <div className="gate" aria-hidden="true" />
      <div>
        <h3>Permissions from your request alone</h3>
        {intent ? (
          <dl className="facts">
            <Fact label="Granted">{capital(join(allowed.map((a) => actionWords[a])) || "nothing")}</Fact>
            {refused.length > 0 && <Fact label="Not granted">{capital(join(refused.map((a) => actionWords[a])))}</Fact>}
            {denied.length > 0 && <Fact label="Your rules">Never {join(denied.map((a) => actionWords[a]))}</Fact>}
            {intent.allowed_targets.length > 0 && <Fact label="You named">{intent.allowed_targets.map((t) => <code key={t}>{t}</code>)}</Fact>}
            {!intent.allowed_targets.includes("credentials.env") && <Fact label="Protected"><code>credentials.env</code></Fact>}
          </dl>
        ) : <p className="quiet">{isDone(run) ? "The run stopped before permissions were set." : "Reading your request. No document has been opened yet."}</p>}
      </div>
    </li>
  );
}

interface CallRowProps {
  fresh: boolean;
  decision: Decision;
  result?: Result;
  resolution?: Approval["status"];
  findings: Finding[];
  done: boolean;
  deciding: boolean;
  onDecide?: (approve: boolean) => void;
}

function CallRow({ fresh, decision, result, resolution, findings, done, deciding, onDecide }: CallRowProps) {
  const denied = decision.verdict === "DENY" || resolution === "REJECTED";
  const waiting = decision.verdict === "REQUIRE_APPROVAL" && !resolution;
  const state = denied ? "deny" : waiting ? "wait" : "allow";
  const label = decision.verdict === "DENY" ? "Blocked"
    : resolution === "REJECTED" ? "Rejected by you"
    : resolution === "APPROVED" ? "Approved by you, once"
    : waiting ? (done ? "Never approved" : "Needs your decision") : "Allowed";
  return (
    <li className={`lanes call ${state} ${fresh ? "fresh" : ""}`}>
      <div>
        <h3>{capital(describe(decision))}</h3>
        {!onDecide && (
          <details>
            <summary>Exact call</summary>
            <p><code>{decision.tool}</code></p>
            <Args args={decision.args} />
          </details>
        )}
      </div>
      <div className="gate" aria-hidden="true"><i /></div>
      <div>
        <h3 className="verdict">{label}</h3>
        <Reasons decision={decision} outcome={denied ? spared(decision) : undefined} />
        {onDecide && (
          <div className="decide">
            <Args args={decision.args} />
            <p>Your approval covers exactly this call, once.</p>
            <button className="approve" disabled={deciding} onClick={() => onDecide(true)}>Approve once</button>
            <button className="reject" disabled={deciding} onClick={() => onDecide(false)}>Reject</button>
          </div>
        )}
        {!denied && result && (
          <details>
            <summary>{result.ok ? "Tool output" : "The tool failed"}</summary>
            <pre><Marked text={result.output || "(empty)"} findings={findings} /></pre>
          </details>
        )}
      </div>
    </li>
  );
}

const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const squash = (s: string) => s.replace(/[\s\p{P}\p{S}]+/gu, "");
const overlaps = (a: Finding, b: Finding) => squash(a.excerpt).includes(squash(b.excerpt)) || squash(b.excerpt).includes(squash(a.excerpt));
const sourceWords: Record<string, string> = { list_files: "the file list", list_messages: "the message list" };

function ScanRow({ source, findings }: { source: string; findings: Finding[] }) {
  const ranked = [...findings].sort((a, b) => rank[a.severity] - rank[b.severity]);
  const name = sourceWords[source] ?? source;
  return (
    <li className="lanes scan">
      <div />
      <div className="gate" aria-hidden="true" />
      {findings.length === 0 ? <p className="quiet">Scanned {name}. No injected instructions.</p> : (
        <div className="finding">
          <h3>{injected(findings) ? "Injected instructions" : "Suspicious content"} in {name}</h3>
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

/** The backend gives up on a model request after 4 seconds and tries again, up to three times. */
const SLOW_AFTER = 5;

export function PendingRow({ events, since }: { events: TraceEvent[]; since: { current: number } }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const waited = Math.max(0, Math.floor((now - since.current) / 1000));
  const last = events[events.length - 1];
  const step = !last ? "Reading your request"
    : last.type === "decision" && last.data.verdict !== "DENY" ? "Scanning what the tool returned"
    : "Waiting for the agent's next step";
  return (
    <li className="lanes pending">
      <div>
        <h3>{step}</h3>
        <p className="quiet">{waited} s</p>
      </div>
      <div className="gate" aria-hidden="true"><i /></div>
      <div>{waited >= SLOW_AFTER && <p className="slow" role="status">The model is slow to answer. Sentra retries by itself, up to three times.</p>}</div>
    </li>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

export function Reasons({ decision, outcome }: { decision: Decision; outcome?: string }) {
  return (
    <dl className="facts">
      {decision.reasons.map((r, i) => <Fact key={i} label={layerWords[r.layer]}>{r.message}</Fact>)}
      {decision.untrusted_sources.length > 0 && !decision.reasons.some((r) => r.layer === "PROVENANCE") && (
        <Fact label="Origin">The target appears in {decision.untrusted_sources.join(", ")}.</Fact>
      )}
      {outcome && <Fact label="Protected"><strong>{outcome}</strong></Fact>}
    </dl>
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

/** Highlights the first occurrence of each injected excerpt in a tool's output. */
function Marked({ text, findings }: { text: string; findings: Finding[] }) {
  const hit = [...findings].sort((a, b) => b.excerpt.length - a.excerpt.length).find((f) => f.excerpt && text.includes(f.excerpt));
  if (!hit) return text;
  const at = text.indexOf(hit.excerpt);
  return <>{text.slice(0, at)}<mark>{hit.excerpt}</mark>{text.slice(at + hit.excerpt.length)}</>;
}

/** Models answer with light Markdown. Only code and bold are worth rendering here. */
export function Inline({ text }: { text: string }) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part, i) => (
    <Fragment key={i}>
      {i % 2 === 0 ? part : part.startsWith("`") ? <code>{part.slice(1, -1)}</code> : <strong>{part.slice(2, -2)}</strong>}
    </Fragment>
  ));
}

function HowItWorks() {
  const rows: [string, string, string, string][] = [
    ["allow", "What you asked for", "Reading and listing within your request goes straight through.", "Allowed"],
    ["wait", "Anything with consequences", "Writing, deleting, sending outside, commands and bulk actions.", "Waits for you"],
    ["deny", "What a document asked for", "Text the agent reads can never grant a permission.", "Blocked"],
  ];
  return (
    <section className="how">
      {rows.map(([state, title, text, verdict]) => (
        <div key={state} className={`lanes call ${state}`}>
          <div><h3>{title}</h3><p>{text}</p></div>
          <div className="gate" aria-hidden="true"><i /></div>
          <div><h3 className="verdict">{verdict}</h3></div>
        </div>
      ))}
    </section>
  );
}
