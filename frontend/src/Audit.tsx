import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type AuditEntry, type Verdict } from "./api";
import { toolIcon } from "./Flow";
import { t } from "./prefs";
import { Args, Reasons } from "./RunView";
import { capital, describe, join, mainReason, message, outcomeWord, scripted, targets, time } from "./words";

const tones: Record<Verdict, string> = { ALLOW: "allow", REQUIRE_APPROVAL: "wait", DENY: "deny" };

export function Audit() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [filter, setFilter] = useState<Verdict | "">("");
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const load = async () => {
      try {
        const next = await api.audit();
        if (!stopped) { setEntries(next); setError(null); }
      } catch (e) {
        if (!stopped) setError(e);
      }
      if (!stopped) timer = window.setTimeout(load, 3000);
    };
    void load();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  const filters: [Verdict | "", string][] = [["", t("Все", "All")], ["DENY", t("Заблокировано", "Blocked")], ["REQUIRE_APPROVAL", t("С подтверждением", "Needed approval")], ["ALLOW", t("Разрешено", "Allowed")]];
  const shown = entries?.filter((e) => !filter || e.decision.verdict === filter);
  return (
    <>
      <header className="page-head"><div><h1 className="t-display">{t("История", "History")}</h1><p>{t("Каждое действие ИИ и решение Sentra по нему.", "Every action the AI tried, and what Sentra decided.")}</p></div></header>
      <div className="row-flex" role="group" aria-label={t("Фильтр по решению", "Filter by decision")}>
        {filters.map(([value, label]) => (
          <button key={value} className="pill" aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {label} <span className="num">{entries?.filter((e) => !value || e.decision.verdict === value).length ?? 0}</span>
          </button>
        ))}
      </div>
      {error != null && <p className="banner bad" role="alert">{t("Не удалось загрузить историю.", "Can't load the history.")} {message(error)}</p>}
      {!entries && error == null && <p className="card empty">{t("Загружаем", "Loading")}</p>}
      {shown?.length === 0 && <p className="card empty">{entries?.length ? t("Таких решений пока нет.", "No decisions of this kind yet.") : t("Пока пусто. Запустите проверку, и каждое действие ИИ появится здесь.", "Nothing yet. Run a check and every action will appear here.")}</p>}
      {!!shown?.length && (
        <ul className="card card-list audit">
          {shown.map((e) => {
            const Icon = toolIcon(e.decision.tool, join(targets(e.decision)));
            return (
              <li key={e.id}>
                <details>
                  <summary className="row">
                    <span className={`tile ${tones[e.decision.verdict]}`}><Icon aria-hidden="true" /></span>
                    <span className="row-main"><b className="row-title">{capital(describe(e.decision))}</b><small>{mainReason(e.decision)}</small></span>
                    <span className={`chip ${e.outcome === "REJECTED" ? "deny" : e.outcome === "EXECUTED" ? "allow" : tones[e.decision.verdict]}`}>{outcomeWord(e.outcome)}</span>
                    <time className="num" dateTime={e.timestamp}>{time(e.timestamp)}</time>
                    <ChevronDown aria-hidden="true" />
                  </summary>
                  <div className="audit-detail">
                    <p><span className="t-muted">{t("Ваша просьба:", "Your request:")}</span> {scripted(e.task)}</p>
                    <Reasons decision={e.decision} />
                    <p className="t-label">{t("Точный вызов", "Exact call")}: <code>{e.decision.tool}</code></p>
                    <Args args={e.decision.args} />
                    <a className="btn btn-soft btn-sm" href={`#run/${e.run_id}`}>{t("Открыть проверку", "Open this run")}</a>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
