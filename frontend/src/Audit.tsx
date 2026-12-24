import { useEffect, useState } from "react";
import { api, type AuditEntry, type Verdict } from "./api";
import { Args, Reasons } from "./RunView";
import { capital, describe, message, outcomeWords, time } from "./words";

const filters: [Verdict | "", string][] = [["", "All"], ["ALLOW", "Allowed"], ["REQUIRE_APPROVAL", "Needed approval"], ["DENY", "Blocked"]];
const tones: Record<Verdict, string> = { ALLOW: "allow", REQUIRE_APPROVAL: "wait", DENY: "deny" };

export function Audit() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [filter, setFilter] = useState<Verdict | "">("");
  const [error, setError] = useState("");

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const load = async () => {
      try {
        const next = await api.audit();
        if (!stopped) { setEntries(next); setError(""); }
      } catch (e) {
        if (!stopped) setError(`Can't load the audit history. ${message(e)}`);
      }
      if (!stopped) timer = window.setTimeout(load, 3000);
    };
    void load();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  const shown = entries?.filter((e) => !filter || e.decision.verdict === filter);
  return (
    <main className="audit">
      <div className="audit-head">
        <h1>Audit history</h1>
        <div className="filters" role="group" aria-label="Filter by decision">
          {filters.map(([value, label]) => (
            <button key={label} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {label} <span>{entries?.filter((e) => !value || e.decision.verdict === value).length ?? 0}</span>
            </button>
          ))}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {shown?.length === 0 && <p className="quiet">{entries?.length ? "No decisions of this kind yet." : "No decisions yet. Run a scenario and each tool call will be recorded here."}</p>}
      <ul>
        {shown?.map((e) => (
          <li key={e.id}>
            <details>
              <summary>
                <time dateTime={e.timestamp}>{time(e.timestamp)}</time>
                <i className={`mark ${tones[e.decision.verdict]}`} aria-hidden="true" />
                <span className="what">{capital(describe(e.decision))}</span>
                <span className="result">{outcomeWords[e.outcome]}</span>
              </summary>
              <div className="audit-detail">
                <div><h2>Original request</h2><p>{e.task}</p><p><a href={`#run/${e.run_id}`}>Open this run</a></p></div>
                <div><h2>Why</h2><Reasons decision={e.decision} /></div>
                <div><h2>Exact call</h2><p><code>{e.decision.tool}</code></p><Args args={e.decision.args} /></div>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </main>
  );
}
