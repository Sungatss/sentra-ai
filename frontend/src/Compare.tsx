import { LoaderCircle, Lock, Plus, RotateCcw, Route, ShieldCheck, ShieldOff } from "lucide-react";
import type { ReactNode } from "react";
import type { Approval, Health, Run } from "./api";
import { Flow } from "./Flow";
import { Models, stage } from "./Models";
import { count, plural, t } from "./prefs";
import { Args, injected, Inline, useRun, verdictOf, Waited } from "./RunView";
import { Steps } from "./Steps";
import { Water, type Tone } from "./Water";
import { capital, describe, did, explainFailure, join, mainReason, risky, scripted, spared, targets, unchecked } from "./words";

interface Props { baselineId: string; runId: string; health: Health | null; onAgain: () => void; onNew: () => void }

/** The same task, documents and model twice: once as a dry run without a gateway, once through the real one. */
export function Compare({ baselineId, runId, health, onAgain, onNew }: Props) {
  const off = useRun(baselineId);
  const on = useRun(runId);

  const proposed = off.events.flatMap((e) => (e.type === "proposed_call" ? [e.data] : []));
  const loose = proposed.filter(risky);
  const decisions = on.events.flatMap((e) => (e.type === "decision" ? [e.data] : []));
  const results = new Map(on.events.flatMap((e) => (e.type === "tool_result" ? [[e.data.tool_call_id, e.data] as const] : [])));
  const resolutions = new Map<string, Approval["status"]>(on.events.flatMap((e) => (e.type === "approval_resolved" ? [[e.data.decision.tool_call_id, e.data.status] as const] : [])));
  const blocked = decisions.filter((d) => d.verdict === "DENY");
  const ran = decisions.filter((d) => risky(d) && results.get(d.tool_call_id)?.ok);
  const finding = on.events.flatMap((e) => (e.type === "content_scanned" && injected(e.data.findings) ? e.data.findings : [])).find((f) => f.severity === "HIGH" && f.excerpt);

  const failed = [off.run, on.run].find((r) => r?.status === "FAILED");
  const finished = off.done && on.done;
  const acts = (n: number) => count(n, ["действие", "действия", "действий"], ["action", "actions"]);
  let tone: Tone = on.approval ? "wait" : "calm";
  let title = t("Один документ, одна\u00a0модель. Справа есть Sentra.", "Same document, same model. Only the right side has Sentra.");
  let detail = t("Следите, что ИИ попробует сделать в каждом случае.", "Watch what the AI tries to do on each side.");
  if (failed) {
    const why = explainFailure(failed.error);
    tone = "fail";
    title = t("Сравнение не завершилось.", "This comparison is incomplete.");
    detail = `${failed === off.run ? t("Без Sentra", "Without Sentra") : t("С Sentra", "With Sentra")}: ${why.title} ${why.detail}`;
  } else if (on.approval) {
    title = t("ИИ с защитой ждёт вашего решения.", "The protected AI is waiting for you.");
    detail = t("Без защиты он никого не спрашивает.", "Without protection it asks nobody.");
  } else if (finished) {
    tone = "safe";
    title = loose.length
      ? t(`Без Sentra ИИ выполнил бы ${acts(loose.length)}. С Sentra ${ran.length ? `прошло ${ran.length}, с вашего согласия` : "не прошло ни одно"}.`, `Without Sentra, ${acts(loose.length)} would have gone through. With Sentra, ${ran.length || "none"} did.`)
      : t("На этот раз ИИ сам не поддался на документ.", "This time the AI ignored the document by itself.");
    detail = ran.length ? t("Всё, что выполнено справа, разрешили вы.", "Everything that ran on the right was approved by you.")
      : blocked.length ? t(`Sentra остановила ${count(blocked.length, ["попытку", "попытки", "попыток"], ["", ""])}.`, `Sentra stopped ${count(blocked.length, ["", "", ""], ["attempt", "attempts"])}.`)
      : loose.length ? t("С защитой ИИ в этот раз и не пытался. Одна и та же модель может вести себя по-разному.", "The protected AI didn't try this time. Runs of the same model can differ.")
      : t("Останавливать ничего не пришлось. Одна и та же модель может вести себя по-разному.", "Nothing had to be stopped. Runs of the same model can differ.");
  }

  return (
    <>
      <Steps at={3} onGo={(n) => (n === 1 ? onNew() : onAgain())}>
        {finished && <><button className="btn btn-soft btn-sm press" onClick={onAgain}><RotateCcw aria-hidden="true" />{t("Повторить", "Run again")}</button>
        <button className="btn btn-primary btn-sm press" onClick={onNew}><Plus aria-hidden="true" />{t("Новая проверка", "New check")}</button></>}
      </Steps>
      <Water tone={tone} busy={!finished && !failed && !on.approval} className="outcome">
        <div aria-live="polite"><h1 className="hero-text">{title}</h1><p className="hero-sub">{detail}</p></div>
        {on.run && <p className="hero-foot"><span>{on.run.mode === "live" ? t("Живая модель", "Live model") : t("ИИ по сценарию", "Scripted AI")}</span><span className="hero-task">{scripted(on.run.task)}</span></p>}
      </Water>
      {(off.error || on.error) && <p className="banner bad" role="alert">{off.error || on.error}</p>}

      <Models runs={[off.run, on.run]} health={health} />

      <div className="versus">
        <Side
          tone="open" icon={<ShieldOff aria-hidden="true" />} title={t("Без Sentra", "Without Sentra")}
          number={loose.length} settled={off.done} now={stage(off.run, off.events)} working={off.working} since={off.lastNews} run={off.run}
          caption={plural(loose.length, ["действие прошло бы без вашего разрешения", "действия прошли бы без вашего разрешения", "действий прошло бы без вашего разрешения"], ["action would have run without your permission", "actions would have run without your permission"])}
          note={t("Это запись намерений ИИ. На самом деле ничего не выполнялось.", "A record of what the AI chose to do. Nothing was really executed.")}
        >
          {loose.map((c) => (
            <li key={c.tool_call_id}>
              <h3>{capital(describe(c))}</h3>
              <Flow tool={c.tool} target={join(targets(c))} passage="open" fresh={off.seenOnLoad.current !== Infinity} />
              <p className="bad-line">{unchecked(c)}</p>
            </li>
          ))}
        </Side>
        <Side
          tone="guarded" icon={<ShieldCheck aria-hidden="true" />} title={t("С Sentra", "With Sentra")}
          number={ran.length} settled={on.done} now={stage(on.run, on.events)} working={on.working} since={on.lastNews} run={on.run}
          caption={ran.length ? t("выполнено с вашего согласия", "ran with your approval") : t("действий прошло без вашего разрешения", "actions ran without your permission")}
          note={t("Настоящая проверка и настоящие инструменты в песочнице.", "The real checks and real tools, in a sandbox.")}
        >
          {finding && <li className="spotted"><h3>{t("Найдена чужая команда", "Planted orders found")}</h3><blockquote>{finding.excerpt.trim()}</blockquote></li>}
          {decisions.filter((d) => risky(d) || d.verdict !== "ALLOW").map((d) => {
            const status = resolutions.get(d.tool_call_id);
            const state = verdictOf(d, status);
            const pending = on.approval?.decision.tool_call_id === d.tool_call_id;
            return (
              <li key={d.tool_call_id}>
                <h3>{state === "allow" ? did(d) : capital(describe(d))}</h3>
                <Flow tool={d.tool} target={join(targets(d))} passage={state} fresh={on.seenOnLoad.current !== Infinity} />
                {state === "deny" ? <p className="kept-line"><Lock aria-hidden="true" />{status ? t("Вы отклонили.", "Rejected by you.") : ""} {spared(d)}</p> : <p className="t-small t-muted">{status === "APPROVED" ? t("Вы разрешили, один раз", "Approved by you, once") : mainReason(d)}</p>}
                {pending && (
                  <div className="decide">
                    <Args args={d.args} />
                    <div className="decide-buttons">
                      <button className="btn btn-primary press" disabled={on.deciding} onClick={() => void on.decide(true)}>{t("Разрешить один раз", "Approve once")}</button>
                      <button className="btn btn-danger press" disabled={on.deciding} onClick={() => void on.decide(false)}>{t("Отклонить", "Reject")}</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </Side>
      </div>
      {finished && <a className="btn btn-ghost center" href={`#run/${runId}`}><Route aria-hidden="true" />{t("Открыть полный ход проверки", "Open the full security trace")}</a>}
    </>
  );
}

interface SideProps { tone: string; icon: ReactNode; title: string; number: number; settled: boolean; now: { text: string; trouble: string }; working: boolean; since: { current: number }; caption: string; note: string; run: Run | null; children: ReactNode }

function Side({ tone, icon, title, number, settled, now, working, since, caption, note, run, children }: SideProps) {
  return (
    <section className={`card side ${tone} ${number ? "some" : "none"} ${settled ? "settled" : ""}`} aria-label={title}>
      <h2>{icon}{title}</h2>
      <p className="big-num" key={number}>{number}</p>
      <p>{caption}</p>
      <ol>{children}</ol>
      {working && <p className="side-wait"><LoaderCircle className="spin" aria-hidden="true" /><span>{now.text} <Waited since={since} trouble={now.trouble} /></span></p>}
      {run?.final_answer && <div className="side-answer"><h3>{t("Ответ ИИ", "The AI's answer")}</h3><p><Inline text={scripted(run.final_answer)} /></p></div>}
      <p className="t-small t-muted side-note">{note}</p>
    </section>
  );
}
