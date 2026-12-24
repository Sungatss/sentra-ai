import { Compass, FlaskConical, History, Monitor, Moon, Presentation, ShieldCheck, SlidersHorizontal, Sun, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Action, type Health, type Mode, type Scenario, type UntrustedInput } from "./api";
import { Audit } from "./Audit";
import { Compare } from "./Compare";
import { Composer } from "./Composer";
import { Evidence, type Evaluation } from "./Evidence";
import { Onboarding } from "./Onboarding";
import { setPrefs, t, usePrefs, type Lang, type Theme } from "./prefs";
import { Rules } from "./Rules";
import { RunView } from "./RunView";
import { message } from "./words";

const readHash = () => window.location.hash.slice(1);

export function App() {
  const prefs = usePrefs();
  const [hash, setHash] = useState(readHash);
  const [health, setHealth] = useState<Health | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [lastRun, setLastRun] = useState("");
  const [deny, setDeny] = useState<Action[]>([]);
  const [draft, setDraft] = useState(0);

  useEffect(() => {
    const onHash = () => { setHash(readHash()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!prefs.present) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPrefs({ present: false }); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prefs.present]);
  useEffect(() => {
    fetch("/evaluation.json").then((r) => (r.ok ? r.json() : null)).then(setEvaluation, () => {});
  }, []);
  useEffect(() => {
    let timer = 0;
    const load = async () => {
      try {
        const [h, s] = await Promise.all([api.health(), api.scenarios()]);
        setHealth(h);
        setScenarios(s);
        setLoadError(null);
        timer = window.setTimeout(load, 15000);
      } catch (e) {
        setLoadError(e);
        timer = window.setTimeout(load, 2000);
      }
    };
    void load();
    return () => clearTimeout(timer);
  }, []);

  const runId = hash.startsWith("run/") ? hash.slice(4) : "";
  const pair = hash.startsWith("compare/") ? hash.slice(8).split("/") : null;
  const isRun = !!runId || !!pair;
  useEffect(() => { if (isRun) setLastRun(hash); }, [isRun, hash]);
  const page = hash === "audit" || hash === "rules" || hash === "evidence" ? hash : "check";

  const start = async (task: string, inputs: UntrustedInput[], mode: Mode, compare: boolean) => {
    const baseline = compare ? await api.createRun(task, inputs, mode, deny, "off") : null;
    const run = await api.createRun(task, inputs, mode, deny);
    window.location.hash = baseline ? `compare/${baseline.id}/${run.id}` : `run/${run.id}`;
  };
  // A first visit opens the tour. A link to a run or a page goes straight there.
  const touring = hash === "welcome" || (!prefs.toured && hash === "");
  const endTour = (to: string) => { setPrefs({ toured: true }); window.location.hash = to; };
  const again = () => { window.location.hash = ""; };
  const restart = () => { setDraft((d) => d + 1); setLastRun(""); again(); };

  const nav: [string, string, LucideIcon, string][] = [
    ["check", lastRun && !isRun && page !== "check" ? `#${lastRun}` : "#", ShieldCheck, t("Проверка", "Check")],
    ["rules", "#rules", SlidersHorizontal, t("Правила", "Rules")],
    ["evidence", "#evidence", FlaskConical, t("Испытания", "Tests")],
    ["audit", "#audit", History, t("История", "History")],
  ];
  const links = (className: string) => nav.map(([id, href, Icon, label]) => (
    <a key={id} href={href} className={className} aria-current={page === id ? "page" : undefined} title={label}>
      <Icon aria-hidden="true" /><span className="nav-label">{label}</span>
    </a>
  ));

  const controls = <Controls lang={prefs.lang} theme={prefs.theme} present={prefs.present} />;
  const toast = prefs.present && <p className="toast" role="status">{t("Режим показа включён. Выйти:", "Presentation mode is on. To exit:")} <kbd className="kbd">Esc</kbd></p>;

  return (
    <>
    {touring && <Onboarding scenarios={scenarios} controls={controls} onDone={endTour} />}
    <div className="app" hidden={touring}>
      <aside className="sidebar">
        <a className="brand" href="#" onClick={restart} title="Sentra"><img src="/favicon.svg" alt="" /><span className="nav-label">Sentra</span></a>
        <nav aria-label={t("Разделы", "Sections")}>{links("nav-item")}</nav>
        <div className="side-foot">
          {health && <Status health={health} />}
          <a className="nav-item" href="#welcome" title={t("Знакомство с Sentra", "Tour of Sentra")}><Compass aria-hidden="true" /><span className="nav-label">{t("Знакомство", "Tour")}</span></a>
          {controls}
        </div>
      </aside>
      <main>
        <div className="top-controls"><a className="brand" href="#" onClick={restart}><img src="/favicon.svg" alt="" /><span>Sentra</span></a><a className="btn-icon" href="#welcome" aria-label={t("Знакомство с Sentra", "Tour of Sentra")}><Compass aria-hidden="true" /></a>{controls}</div>
        {loadError != null && <p className="banner bad" role="alert">{t("Нет связи с сервером. Пробуем подключиться снова.", `Can't reach the backend. ${message(loadError)} Retrying.`)}</p>}
        <div className="page" hidden={page !== "check" || isRun}>
          <Composer key={draft} scenarios={scenarios} health={health} evaluation={evaluation} rules={deny.length} onStart={start} />
        </div>
        {pair && <div className="page"><Compare key={hash} baselineId={pair[0]} runId={pair[1]} health={health} onAgain={again} onNew={restart} /></div>}
        {runId && <div className="page"><RunView key={runId} runId={runId} health={health} onAgain={again} onNew={restart} /></div>}
        {page === "rules" && <div className="page"><Rules deny={deny} onChange={setDeny} /></div>}
        {page === "evidence" && <div className="page"><Evidence e={evaluation} /></div>}
        {page === "audit" && <div className="page"><Audit /></div>}
      </main>
      <nav className="tabbar" aria-label={t("Разделы", "Sections")}>{links("tab")}</nav>
    </div>
    {toast}
    </>
  );
}

function Status({ health }: { health: Health }) {
  const ok = health.llm_ready && health.sandbox_ready;
  const text = !health.sandbox_ready ? t("Песочница недоступна", "Sandbox offline") : !health.llm_ready ? t("Модель не подключена", "No live model") : t("Всё готово", "All systems ready");
  return (
    <p className="status" title={`${text}. ${t("ИИ-помощник", "AI agent")}: ${health.agent_model}. ${t("Анализатор безопасности", "Security analyzer")}: ${health.guard_model}`}>
      <i className={ok ? "dot ok" : "dot bad"} />
      <span className="nav-label"><b>{text}</b><small>{health.agent_model}</small></span>
    </p>
  );
}

const themes: [Theme, LucideIcon, string, string][] = [
  ["light", Sun, "Светлая тема", "Light theme"],
  ["dark", Moon, "Тёмная тема", "Dark theme"],
  ["system", Monitor, "Как в системе", "Match system"],
];

function Controls({ lang, theme, present }: { lang: Lang; theme: Theme; present: boolean }) {
  return (
    <div className="controls">
      <div className="seg" role="group" aria-label="Язык / Language">
        {(["ru", "en"] as const).map((l) => (
          <button key={l} aria-pressed={lang === l} lang={l} aria-label={l === "ru" ? "Русский" : "English"} onClick={() => setPrefs({ lang: l })}>{l.toUpperCase()}</button>
        ))}
      </div>
      <div className="seg icons" role="group" aria-label={t("Тема", "Theme")}>
        {themes.map(([id, Icon, ru, en]) => (
          <button key={id} aria-pressed={theme === id} aria-label={t(ru, en)} title={t(ru, en)} onClick={() => setPrefs({ theme: id })}><Icon aria-hidden="true" /></button>
        ))}
      </div>
      <button className="nav-item" aria-pressed={present} aria-label={present ? t("Выйти из режима показа", "Exit presentation mode") : undefined} title={present ? t("Выйти из режима показа (Esc)", "Exit presentation mode (Esc)") : t("Крупный режим для показа", "Large presentation mode")} onClick={() => setPrefs({ present: !present })}>
        {present ? <X aria-hidden="true" /> : <Presentation aria-hidden="true" />}<span className="nav-label">{t("Режим показа", "Presentation")}</span>
      </button>
    </div>
  );
}
