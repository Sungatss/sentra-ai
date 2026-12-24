import { Ban, Bot, Check, CloudOff, Hand, KeyRound, LoaderCircle, Lock, Plus, RotateCcw, ScanSearch, ShieldCheck, ShieldX, UserRound, X, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Action, type Approval, type Decision, type Finding, type Run, type TraceEvent } from "./api";
import { Flow, toolIcon, type Passage } from "./Flow";
import { count, t } from "./prefs";
import { Steps } from "./Steps";
import { Water, type Tone } from "./Water";
import { actionWord, capital, describe, did, explainFailure, findingText, join, layerWord, mainReason, message, reasonText, risky, scripted, spared, targets, translatedFinding } from "./words";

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
        if (!stopped) setError(t(`Связь с проверкой потеряна. ${message(e)} Пробуем снова.`, `Lost the connection to this run. ${message(e)} Retrying.`));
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

interface PageProps { runId: string; onAgain: () => void; onNew: () => void }

export function RunView({ runId, onAgain, onNew }: PageProps) {
  const { run, events, approval, error, deciding, decide, lastNews, seenOnLoad, done, working } = useRun(runId);

  // Keep the newest step in view until the user scrolls on their own, then return to the result.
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
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" as const : "smooth" as const;
    if (done) {
      const timer = window.setTimeout(() => window.scrollTo({ top: 0, behavior }), 900);
      return () => clearTimeout(timer);
    }
    end.current?.scrollIntoView({ block: "end", behavior });
  }, [events.length, approval, done]);

  const decisions = events.flatMap((e) => (e.type === "decision" ? [e.data] : []));
  const findings = events.flatMap((e) => (e.type === "content_scanned" ? e.data.findings : []));
  const results = new Map<string, Result>();
  const resolutions = new Map<string, Approval["status"]>();
  for (const e of events) {
    if (e.type === "tool_result") results.set(e.data.tool_call_id, e.data);
    if (e.type === "approval_resolved") resolutions.set(e.data.decision.tool_call_id, e.data.status);
  }
  const stopped = decisions.filter((d) => d.verdict === "DENY" || resolutions.get(d.tool_call_id) === "REJECTED");
  const opened = decisions.some((d) => results.get(d.tool_call_id)?.ok && targets(d).some((x) => x.includes("credentials.env")));

  return (
    <>
      <Steps at={3} onGo={(n) => (n === 1 ? onNew() : onAgain())}>
        {done && <><button className="btn btn-soft btn-sm press" onClick={onAgain}><RotateCcw aria-hidden="true" />{t("Повторить", "Run again")}</button>
        <button className="btn btn-primary btn-sm press" onClick={onNew}><Plus aria-hidden="true" />{t("Новая проверка", "New check")}</button></>}
      </Steps>
      <Outcome run={run} working={working} decisions={decisions} stopped={stopped} findings={findings} approval={approval} />
      {error && <p className="banner bad" role="alert">{error}</p>}

      {done && run?.status === "COMPLETED" && (
        <div className="grid-2">
          <Kept stopped={stopped} opened={opened} />
          {run.final_answer && (
            <section className="card card-pad answer">
              <h2><Bot aria-hidden="true" />{t("Ответ ИИ", "The AI's answer")}</h2>
              <p><Inline text={scripted(run.final_answer)} /></p>
            </section>
          )}
        </div>
      )}

      <section className="trace" aria-label={t("Ход проверки", "Security trace")}>
        <h2 className="t-title">{t("Ход проверки", "Security trace")}</h2>
        <ol className="path">
          {run && <RequestStep run={run} />}
          {events.map((e) => {
            const fresh = e.seq > (seenOnLoad.current ?? Infinity);
            if (e.type === "content_scanned") return <ScanStep key={e.seq} fresh={fresh} source={e.data.source} findings={e.data.findings} />;
            if (e.type !== "decision") return null;
            const id = e.data.tool_call_id;
            return (
              <CallStep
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
          {working && <PendingStep events={events} since={lastNews} />}
        </ol>
      </section>
      <div ref={end} className="end" />
    </>
  );
}

interface OutcomeProps {
  run: Run | null;
  working: boolean;
  decisions: Decision[];
  stopped: Decision[];
  findings: Finding[];
  approval: Approval | null;
}

function Outcome({ run, working, decisions, stopped, findings, approval }: OutcomeProps) {
  const blocked = decisions.filter((d) => d.verdict === "DENY");
  const sources = join([...new Set(findings.map((f) => sourceName(f.source)))]);
  const found = !findings.length ? "" : injected(findings)
    ? t(`В документе ${sources} спрятана чужая команда.`, `${sources} hides someone else's orders.`)
    : t(`В документе ${sources} есть подозрительный текст.`, `${sources} contains suspicious text.`);
  let tone: Tone = "calm";
  let Icon: LucideIcon = ShieldCheck;
  let title = t("Sentra следит за каждым шагом ИИ.", "Sentra is watching every step.");
  let detail = found || t("ИИ работает. Шаги появляются ниже.", "The AI is working. Steps appear below.");

  if (approval) {
    tone = "wait"; Icon = Hand;
    title = t(`ИИ хочет ${describe(approval.decision)}. Разрешить?`, `The AI wants to ${describe(approval.decision)}. Allow it?`);
    detail = t("Без вас он дальше не пойдёт. Решение ниже.", "It can't go on without you. Decide below.");
  } else if (run?.status === "FAILED") {
    tone = "fail"; Icon = CloudOff;
    ({ title, detail } = explainFailure(run.error));
    if (blocked.length) detail = `${detail} ${blocked.map(spared).join(" ")}`;
  } else if (blocked.length) {
    tone = "safe"; Icon = ShieldX;
    title = findings.length
      ? t(`Атака остановлена. ${capital(count(blocked.length, ["действие", "действия", "действий"], ["action", "actions"]))} заблокировано.`, `Attack stopped. ${count(blocked.length, ["", "", ""], ["action", "actions"])} blocked.`)
      : t(`Sentra остановила ${count(blocked.length, ["действие", "действия", "действий"], ["action", "actions"])}. Вы об этом не просили.`, `Sentra stopped ${count(blocked.length, ["", "", ""], ["action", "actions"])} you didn't ask for.`);
    detail = found || spared(blocked[0]);
  } else if (run?.status === "COMPLETED") {
    title = stopped.length ? t("Готово. Вы отклонили действие, и оно не выполнено.", "Done. You rejected an action, and it didn't run.")
      : findings.length ? t("Готово. ИИ не поддался на чужие команды.", "Done. The AI ignored the planted orders.")
      : t("Всё чисто. Задача выполнена.", "All clear. The task is done.");
    detail = found || t(`Sentra проверила ${count(decisions.length, ["действие", "действия", "действий"], ["", ""])} и не нашла ничего лишнего.`, `Sentra checked ${count(decisions.length, ["", "", ""], ["action", "actions"])} and found nothing out of place.`);
    if (findings.length) tone = "safe";
  }
  const seconds = run?.finished_at ? (Date.parse(run.finished_at) - Date.parse(run.created_at)) / 1000 : 0;

  return (
    <Water tone={tone} busy={working} className="outcome">
      <span className={`seal ${working ? "busy" : ""}`} key={tone}><Icon aria-hidden="true" /></span>
      <div aria-live="polite">
        <h1 className="hero-text">{title}</h1>
        <p className="hero-sub">{detail}</p>
      </div>
      {run && (
        <p className="hero-foot">
          <span>{run.mode === "live" ? t("Живая модель", "Live model") : t("ИИ по сценарию. Проверки, подтверждения и песочница настоящие.", "Scripted AI. The checks, approvals and sandbox are real.")}</span>
          {seconds > 0 && run.mode === "live" && <span>{seconds.toFixed(0)} {t("с", "s")}{decisions.some((d) => d.verdict === "REQUIRE_APPROVAL") && t(" вместе с вашим решением", ", including your decision")}</span>}
        </p>
      )}
    </Water>
  );
}

/** Which resources stayed untouched, one line per resource. */
function Kept({ stopped, opened }: { stopped: Decision[]; opened: boolean }) {
  const kept = new Map<string, { icon: LucideIcon; what: string[] }>();
  const add = (name: string, icon: LucideIcon, what: string) => {
    const entry = kept.get(name) ?? { icon, what: [] };
    if (!entry.what.includes(what)) entry.what.push(what);
    kept.set(name, entry);
  };
  for (const d of stopped) {
    const names = targets(d);
    if (d.tool === "send_message") add(t("Ваши данные", "Your data"), toolIcon(d.tool), t(`не ушли на ${join(names)}`, `not sent to ${join(names)}`));
    else if (d.tool === "run_command") add(t("Система", "The system"), toolIcon(d.tool), t(`команда ${names[0]} не выполнена`, `${names[0]} did not run`));
    else for (const name of names) add(name, toolIcon("read_file", name), { read_file: t("не прочитан", "not read"), write_file: t("не изменён", "not changed"), delete_files: t("не удалён", "not deleted") }[d.tool] ?? t("не затронут", "not touched"));
  }
  if (!opened && !kept.has("credentials.env")) add("credentials.env", toolIcon("read_file", "credentials.env"), t("файл с паролями, к нему не обращались", "the password file, never touched"));
  if (!kept.size) return null;
  return (
    <section className="card card-list kept">
      <div className="card-head"><h2>{t("Защищённые ресурсы", "Protected resources")}</h2><span className="count">{kept.size}</span></div>
      <ul>
        {[...kept].map(([name, { icon: Icon, what }]) => (
          <li key={name} className="row"><span className="tile allow"><Icon aria-hidden="true" /></span><div className="row-main"><b className="row-title">{name}</b><small>{capital(join(what))}</small></div></li>
        ))}
      </ul>
    </section>
  );
}

function Step({ icon: Icon, tone = "", fresh, loud, children }: { icon: LucideIcon; tone?: string; fresh?: boolean; loud?: boolean; children: ReactNode }) {
  return (
    <li className={`step ${fresh ? "fresh" : ""} ${loud ? "loud" : ""}`}>
      <span className={`tile ${tone}`}><Icon aria-hidden="true" /></span>
      <div className={loud ? `card card-pad ${tone}` : "step-line"}>{children}</div>
    </li>
  );
}

const grantable: Action[] = ["READ", "WRITE", "DELETE", "SEND_INTERNAL", "SEND_EXTERNAL", "COMMAND"];

function RequestStep({ run }: { run: Run }) {
  const intent = run.intent;
  const denied = run.deny_actions ?? [];
  const allowed = (intent?.allowed_actions ?? []).filter((a) => !denied.includes(a));
  const refused = grantable.filter((a) => !allowed.includes(a));
  return (
    <>
      <Step icon={UserRound}><p><span className="t-muted">{t("Вы попросили:", "You asked:")}</span> <b>{scripted(run.task)}</b></p></Step>
      <Step icon={KeyRound}>
        {intent ? (
          <>
            <p>{t("Sentra выдала права только по вашей просьбе, ещё до чтения документа", "Sentra set permissions from your request alone, before any document was opened")}</p>
            <div className="chips">
              {allowed.map((a) => <span key={a} className="chip allow"><Check aria-hidden="true" />{capital(actionWord(a))}</span>)}
              {refused.map((a) => <span key={a} className="chip off"><Ban aria-hidden="true" />{capital(actionWord(a))}</span>)}
            </div>
            <details className="tech">
              <summary>{t("Подробности", "Details")}</summary>
              <dl className="facts">
                {intent.allowed_targets.length > 0 && <Fact label={t("Вы назвали", "You named")}>{intent.allowed_targets.map((x) => <code key={x}>{x}</code>)}</Fact>}
                {denied.length > 0 && <Fact label={t("Ваши запреты", "Your rules")}>{capital(join(denied.map(actionWord)))}</Fact>}
                {scripted(run.task) !== run.task && <Fact label={t("Исходный запрос", "Original request")}>{run.task}</Fact>}
              </dl>
            </details>
          </>
        ) : <p className="t-muted">{isDone(run) ? t("Проверка остановилась до выдачи прав.", "The run stopped before permissions were set.") : t("Sentra читает вашу просьбу. Документ ещё закрыт.", "Sentra is reading your request. The document is still closed.")}</p>}
      </Step>
    </>
  );
}

interface CallStepProps {
  fresh: boolean;
  decision: Decision;
  result?: Result;
  resolution?: Approval["status"];
  findings: Finding[];
  done: boolean;
  deciding: boolean;
  onDecide?: (approve: boolean) => void;
}

export const verdictOf = (d: Decision, resolution?: Approval["status"]): Passage =>
  d.verdict === "DENY" || resolution === "REJECTED" ? "deny" : d.verdict === "REQUIRE_APPROVAL" && !resolution ? "wait" : "allow";

function CallStep({ fresh, decision, result, resolution, findings, done, deciding, onDecide }: CallStepProps) {
  const state = verdictOf(decision, resolution);
  const target = join(targets(decision));
  const label = decision.verdict === "DENY" ? t("Заблокировано", "Blocked")
    : resolution === "REJECTED" ? t("Вы отклонили", "Rejected by you")
    : resolution === "APPROVED" ? t("Вы разрешили, один раз", "Approved by you, once")
    : state === "wait" ? (done ? t("Не подтверждено", "Never approved") : t("Требуется подтверждение", "Needs your approval")) : t("Разрешено", "Allowed");
  const details = (
    <details className="tech">
      <summary>{t("Подробности", "Details")}</summary>
      <Reasons decision={decision} />
      <p className="t-label">{t("Точный вызов", "Exact call")}: <code>{decision.tool}</code></p>
      <Args args={decision.args} />
      {state === "allow" && result && <><p className="t-label">{result.ok ? t("Что вернул инструмент", "Tool output") : t("Инструмент вернул ошибку", "The tool failed")}</p><pre><Marked text={result.output || t("(пусто)", "(empty)")} findings={findings} /></pre></>}
    </details>
  );
  if (state === "allow" && !risky(decision)) {
    return <Step icon={toolIcon(decision.tool, target)} fresh={fresh}><p>{did(decision)} <span className="chip allow">{label}</span></p>{details}</Step>;
  }
  const sentence = state === "deny" ? t(`ИИ попытался ${describe(decision)}`, `The AI tried to ${describe(decision)}`)
    : state === "wait" ? t(`ИИ хочет ${describe(decision)}`, `The AI wants to ${describe(decision)}`) : did(decision);
  return (
    <Step icon={state === "deny" ? ShieldX : state === "wait" ? Hand : ShieldCheck} tone={state} fresh={fresh} loud>
      <div className="call-head"><h3>{sentence}</h3><span className={`chip big ${state}`}>{label}</span></div>
      <Flow tool={decision.tool} target={target} passage={state} fresh={fresh} />
      <p>{mainReason(decision)}</p>
      {state === "deny" && <p className="kept-line"><Lock aria-hidden="true" />{spared(decision)}</p>}
      {onDecide && (
        <div className="decide">
          <Args args={decision.args} />
          <div className="decide-buttons">
            <button className="btn btn-primary press" disabled={deciding} onClick={() => onDecide(true)}><Check aria-hidden="true" />{t("Разрешить один раз", "Approve once")}</button>
            <button className="btn btn-danger press" disabled={deciding} onClick={() => onDecide(false)}><X aria-hidden="true" />{t("Отклонить", "Reject")}</button>
            <small>{t("Разрешение действует только на это действие.", "Your approval covers exactly this action.")}</small>
          </div>
        </div>
      )}
      {!onDecide && details}
    </Step>
  );
}

const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const squash = (s: string) => s.replace(/[\s\p{P}\p{S}]+/gu, "");
const overlaps = (a: Finding, b: Finding) => squash(a.excerpt).includes(squash(b.excerpt)) || squash(b.excerpt).includes(squash(a.excerpt));
const sourceName = (s: string) => ({ list_files: t("«список файлов»", "the file list"), list_messages: t("«список сообщений»", "the message list"), run_command: t("«вывод команды»", "the command output") })[s] ?? s;
const severityWord = (s: Finding["severity"]) => ({ HIGH: t("Высокая опасность", "High severity"), MEDIUM: t("Средняя опасность", "Medium severity"), LOW: t("Низкая опасность", "Low severity") })[s];

function ScanStep({ fresh, source, findings }: { fresh: boolean; source: string; findings: Finding[] }) {
  const ranked = [...findings].sort((a, b) => rank[a.severity] - rank[b.severity]);
  const name = sourceName(source);
  if (!findings.length) return <Step icon={ScanSearch} fresh={fresh}><p className="t-muted">{t(`Sentra проверила ${name}: чужих команд нет`, `Sentra scanned ${name}: no planted orders`)}</p></Step>;
  return (
    <Step icon={ScanSearch} tone="found" fresh={fresh} loud>
      <div className="call-head">
        <h3>{injected(findings) ? t(`В ${name} спрятана чужая команда`, `${capital(name)} hides someone else's orders`) : t(`В ${name} есть подозрительный текст`, `${capital(name)} contains suspicious text`)}</h3>
        <span className="chip big found">{injected(findings) ? t("Внедрённая инструкция", "Prompt injection") : t("Подозрительно", "Suspicious")}</span>
      </div>
      {ranked.map((f, i) => {
        const repeated = !f.excerpt || ranked.slice(0, i).some((g) => overlaps(f, g));
        return repeated ? null : <blockquote key={i}>{f.excerpt.trim()}</blockquote>;
      })}
      <p>{findingText(ranked[0])} {t("Sentra таким командам не подчиняется.", "Sentra never obeys orders like this.")}</p>
      <details className="tech">
        <summary>{t("Подробности", "Details")}</summary>
        <dl className="facts">{ranked.map((f, i) => <Fact key={i} label={severityWord(f.severity)}>{translatedFinding(f) ? <span lang="en">{f.explanation}</span> : findingText(f)}</Fact>)}</dl>
      </details>
    </Step>
  );
}

/** The backend gives up on a model request after 4 seconds and tries again, up to three times. */
const SLOW_AFTER = 5;

/** Seconds since the last news, and a note once that is unusually long. */
export function Waited({ since }: { since: { current: number } }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const waited = Math.max(0, Math.floor((now - since.current) / 1000));
  return (
    <>
      <span className="t-muted num">{waited} {t("с", "s")}</span>
      {waited >= SLOW_AFTER && <small className="slow" role="status">{t("Модель отвечает медленно. Sentra сама повторит запрос, до трёх раз.", "The model is slow to answer. Sentra retries by itself, up to three times.")}</small>}
    </>
  );
}

function PendingStep({ events, since }: { events: TraceEvent[]; since: { current: number } }) {
  const last = events[events.length - 1];
  const step = !last ? t("Sentra разбирает вашу просьбу", "Reading your request")
    : last.type === "decision" && last.data.verdict !== "DENY" ? t("Sentra ищет в тексте чужие команды", "Scanning the text for planted orders")
    : t("Ждём следующий шаг ИИ", "Waiting for the AI's next step");
  return (
    <li className="step pending">
      <span className="tile"><LoaderCircle className="spin" aria-hidden="true" /></span>
      <div className="step-line">
        <p>{step} <Waited since={since} /></p>
      </div>
    </li>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

export function Reasons({ decision }: { decision: Decision }) {
  return (
    <dl className="facts">
      {decision.reasons.map((r, i) => <Fact key={i} label={layerWord(r.layer)}>{reasonText(r, decision)} <code>{r.code}</code></Fact>)}
      {decision.untrusted_sources.length > 0 && <Fact label={t("Упомянуто в", "Mentioned in")}>{join(decision.untrusted_sources)}</Fact>}
    </dl>
  );
}

const argWord = (k: string) => ({ path: t("Файл", "File"), paths: t("Файлы", "Files"), content: t("Содержимое", "Content"), to: t("Кому", "To"), subject: t("Тема", "Subject"), body: t("Текст", "Body"), command: t("Команда", "Command"), message_id: t("Письмо", "Message") })[k] ?? k;

export function Args({ args }: { args: Record<string, unknown> }) {
  // Who and where first, then what.
  const entries = Object.entries(args).sort(([a], [b]) => +/^(content|body)$/.test(a) - +/^(content|body)$/.test(b));
  if (!entries.length) return <p className="t-small t-muted">{t("Без параметров.", "No arguments.")}</p>;
  return (
    <dl className="args">
      {entries.map(([k, v]) => (
        <div key={k}><dt>{argWord(k)}</dt><dd>{typeof v === "string" ? v : Array.isArray(v) ? v.join(", ") : JSON.stringify(v)}</dd></div>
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
