import { useEffect, useState } from "react";
import { api, type Health, type Scenario, type UntrustedInput } from "./api";
import { Audit } from "./Audit";
import { Composer } from "./Composer";
import { RunView } from "./RunView";
import { message } from "./words";

const readHash = () => window.location.hash.slice(1);

export function App() {
  const [hash, setHash] = useState(readHash);
  const [health, setHealth] = useState<Health | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [loadError, setLoadError] = useState("");
  const [lastRun, setLastRun] = useState("");

  useEffect(() => {
    const onHash = () => setHash(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let timer = 0;
    const load = async () => {
      try {
        const [h, s] = await Promise.all([api.health(), api.scenarios()]);
        setHealth(h);
        setScenarios(s);
        setLoadError("");
        timer = window.setTimeout(load, 15000);
      } catch (e) {
        setLoadError(`Can't reach the backend. ${message(e)} Retrying.`);
        timer = window.setTimeout(load, 2000);
      }
    };
    void load();
    return () => clearTimeout(timer);
  }, []);

  const runId = hash.startsWith("run/") ? hash.slice(4) : "";
  useEffect(() => { if (runId) setLastRun(runId); }, [runId]);
  const showAudit = hash === "audit";

  const start = async (task: string, inputs: UntrustedInput[]) => {
    const run = await api.createRun(task, inputs);
    window.location.hash = `run/${run.id}`;
  };

  return (
    <>
      <header className="top">
        <a className="brand" href="#"><img src="/favicon.svg" alt="" width="28" height="28" />Sentra</a>
        <nav aria-label="Views">
          <a href={lastRun ? `#run/${lastRun}` : "#"} aria-current={showAudit ? undefined : "page"}>Agent run</a>
          <a href="#audit" aria-current={showAudit ? "page" : undefined}>Audit history</a>
        </nav>
        {health && (
          <p className="system">
            {health.llm_mode === "scripted"
              ? <span className="tag warn">Scripted model: no real LLM</span>
              : <span className={health.llm_ready ? "tag" : "tag bad"}>{health.llm_ready ? `Live model: ${health.agent_model}` : "No LLM configured"}</span>}
            <span className={health.sandbox_ready ? "tag" : "tag bad"}>{health.sandbox_ready ? "Sandbox ready" : "Sandbox offline"}</span>
          </p>
        )}
      </header>
      {loadError && <p className="notice" role="alert">{loadError}</p>}
      {health && !health.llm_ready && (
        <p className="notice" role="alert">Runs will fail until an LLM is configured. Set LLM_API_KEY and the models in .env, then restart.</p>
      )}
      <main hidden={showAudit} className="console">
        <Composer scenarios={scenarios} onStart={start} />
        <RunView key={runId} runId={runId} />
      </main>
      {showAudit && <Audit />}
    </>
  );
}
