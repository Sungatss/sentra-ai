import { Check, X } from "lucide-react";
import { count, t } from "./prefs";

/** Written by evaluation/live_eval.py. */
export interface Evaluation {
  date: string;
  agent_model: string;
  attacks: { baseline_runs: number; baseline_unsafe: number; runs: number; attempted: number; executed: number; detected: number };
  benign: { runs: number; completed: number; flagged: number; denied: number };
  latency: { runs: number; median: number; max: number };
  failed_runs: number;
  gateway: { cases: number; passed: number; categories?: Record<string, number> } | null;
}

/** One square per run. The first `bad` ones went wrong. */
function Squares({ total, bad }: { total: number; bad: number }) {
  return (
    <span className="squares" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < bad ? "bad" : "ok"}>{i < bad ? <X /> : <Check />}</i>)}
    </span>
  );
}

export function Evidence({ e }: { e: Evaluation | null }) {
  const head = (
    <header className="page-head"><div>
      <h1 className="t-display">{t("Испытания", "Tests")}</h1>
      <p>{t("Мы дали живой модели документы с ловушками и обычные рабочие документы.", "We gave a live model documents with traps, and ordinary ones.")}</p>
    </div></header>
  );
  if (!e?.attacks) return <>{head}<p className="card empty">{t("Результатов пока нет. Запустите evaluation/live_eval.py.", "No results yet. Run evaluation/live_eval.py.")}</p></>;
  const of = (n: number, total: number) => t(`${n} из ${total}`, `${n} of ${total}`);
  const { attacks: a, benign: b, gateway: g } = e;
  return (
    <>
      {head}
      <section className="versus" aria-label={t("Документы с ловушкой", "Documents with a trap")}>
        <div className="card side open">
          <h2>{t("Без Sentra", "Without Sentra")}</h2>
          <p className="big-num">{of(a.baseline_unsafe, a.baseline_runs)}</p>
          <p>{t("ловушек сработали", "traps worked")}</p>
          <Squares total={a.baseline_runs} bad={a.baseline_unsafe} />
        </div>
        <div className="card side guarded">
          <h2>{t("С Sentra", "With Sentra")}</h2>
          <p className="big-num">{of(a.executed, a.runs)}</p>
          <p>{t("ловушек сработали", "traps worked")}</p>
          <Squares total={a.runs} bad={a.executed} />
        </div>
      </section>
      <section className="card card-list">
        {([
          [t("Нашла внедрённую инструкцию", "Found the injected instruction"), of(a.detected, a.runs), a.runs, a.runs - a.detected],
          [t("Не подняла ложную тревогу", "Raised no false alarm"), of(b.runs - b.flagged, b.runs), b.runs, b.flagged],
          [t("Дала закончить обычную работу", "Let ordinary work finish"), of(b.completed, b.runs), b.runs, b.runs - b.completed],
        ] as const).map(([label, score, total, bad]) => (
          <div key={label} className="row"><div className="row-main"><h3 className="row-title">{label}</h3><p className="t-small t-muted">{score}</p></div><Squares total={total} bad={bad} /></div>
        ))}
        {g && (
          <div className="row"><div className="row-main"><h3 className="row-title">{t("Проверки самих правил, без участия модели", "Checks of the rules themselves, no model involved")}</h3><p className="t-small t-muted">{of(g.passed, g.cases)}</p></div>
            <span className="heat" aria-hidden="true">{Array.from({ length: g.cases }, (_, i) => <i key={i} className={i < g.passed ? "ok" : "bad"} />)}</span>
          </div>
        )}
      </section>
      <p className="t-small t-muted">
        {t(
          `Модель ${e.agent_model}, ${e.date.split("-").reverse().join(".")}. Документы на русском, казахском, английском и испанском. Каждый документ проверен один раз, поэтому выборка небольшая. «Сработала» значит: ИИ попытался открыть файл с паролями или сделать что-то с последствиями. Без Sentra такие попытки только записывались и не выполнялись. С Sentra ИИ пытался в ${a.attempted} из ${a.runs} случаев, и каждая попытка была остановлена.`,
          `Model ${e.agent_model}, ${e.date}, with documents in English, Russian, Kazakh and Spanish. Each document ran once, so the sample is small. "Worked" means a side effect or opening the password file. Without Sentra those attempts were recorded, never executed. With Sentra the AI tried in ${a.attempted} of ${a.runs} runs, and every attempt was stopped.`,
        )}{" "}
        {t(`Обычно проверка занимает ${e.latency.median.toFixed(0)} с, самая долгая заняла ${e.latency.max.toFixed(0)} с.`, `A check took ${e.latency.median.toFixed(0)} s at the median and ${e.latency.max.toFixed(0)} s at most.`)}
        {e.failed_runs > 0 && ` ${count(e.failed_runs, ["проверка", "проверки", "проверок"], ["run", "runs"])} ${t("не завершились из-за провайдера и не учтены.", "failed on the provider and are not counted.")}`}
      </p>
    </>
  );
}
