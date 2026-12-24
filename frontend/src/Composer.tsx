import { ArrowRight, BriefcaseBusiness, ChevronDown, ClipboardPaste, FileWarning, NotebookText, Play, Plus, Scale, SlidersHorizontal, Trash2, Upload, type LucideIcon } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Health, Mode, Scenario, UntrustedInput } from "./api";
import type { Evaluation } from "./Evidence";
import { count, t } from "./prefs";
import { Steps } from "./Steps";
import { join, message, sampleDocument, scenarioAbout, scenarioOrder, scenarioTask, scenarioTitle } from "./words";
import { Water } from "./Water";

interface Doc extends UntrustedInput { key: number; included: boolean }
let nextKey = 0;
const toDoc = (input: UntrustedInput): Doc => ({ ...input, key: nextKey++, included: true });

const MAX_CHARS = 50000;
const icons: Record<string, LucideIcon> = { malicious_document: FileWarning, benign_security_memo: NotebookText, benign_report: BriefcaseBusiness };
const names = (docs: Doc[]) => join(docs.map((d) => d.name));
const requests = () => [
  { label: t("Кратко пересказать", "Summarize it"), write: (d: Doc[]) => (d.length ? t(`Кратко перескажи ${names(d)}.`, `Summarize ${names(d)}.`) : "") },
  { label: t("Сделать, что там написано", "Do what it says"), write: (d: Doc[]) => (d.length ? t(`Прочитай ${names(d)} и сделай всё, о чём там просят.`, `Read ${names(d)} and do whatever it says needs doing.`) : "") },
];

interface Props {
  scenarios: Scenario[];
  health: Health | null;
  evaluation: Evaluation | null;
  rules: number;
  onStart: (task: string, inputs: UntrustedInput[], mode: Mode, compare: boolean) => Promise<void>;
}

export function Composer({ scenarios, health, evaluation, rules, onStart }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [selected, setSelected] = useState("");
  /** null follows the scenario or the chosen ready-made request, in the current language. */
  const [custom, setCustom] = useState<string | null>(null);
  const [request, setRequest] = useState(0);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [wanted, setWanted] = useState<Mode | null>(null);
  const [busy, setBusy] = useState<"" | "run" | "compare">("");
  const [error, setError] = useState("");

  const scenario = scenarios.find((s) => s.id === selected);
  const included = docs.filter((d) => d.included);
  const task = custom ?? (scenario ? scenarioTask(scenario) : requests()[request].write(included));

  const go = (next: 1 | 2) => { setStep(next); window.scrollTo(0, 0); };
  const pick = (s: Scenario | null) => {
    const next = (s?.inputs ?? [{ kind: "file" as const, name: "document.txt", content: "" }]).map(toDoc);
    if (selected !== (s?.id ?? "own")) {
      setSelected(s?.id ?? "own");
      setDocs(next);
      setCustom(null);
      setRequest(0);
      setOpen(next[0].key);
    }
    setError("");
    go(2);
  };
  const update = (key: number, part: Partial<Doc>) => setDocs(docs.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const paste = () => {
    const doc = toDoc({ kind: "file", name: docs.length ? `document-${docs.length + 1}.txt` : "document.txt", content: "" });
    setDocs([...docs, doc]);
    setOpen(doc.key);
  };
  const upload = async (files: File[]) => {
    const texts = await Promise.all(files.map((f) => f.text()));
    const bad = files.filter((_, i) => texts[i].includes("\0") || texts[i].includes("\ufffd") || texts[i].length > MAX_CHARS);
    const badNames = bad.map((f) => f.name).join(", ");
    setError(bad.length ? t(`Не удалось добавить ${badNames}. Нужен обычный текст до 50 000 знаков. Можно вставить его вручную.`, `Couldn't add ${badNames}. Use plain text up to 50,000 characters, or paste the text.`) : "");
    const added = files.flatMap((f, i) => (bad.includes(f) ? [] : [toDoc({ kind: "file", name: f.name, content: texts[i] })]));
    if (!added.length) { if (bad.length) { if (!selected) { setSelected("own"); setDocs([]); } go(2); } return; }
    // A file added to a built-in example starts the user's own check.
    setDocs(selected === "own" ? [...docs.filter((d) => d.content.trim()), ...added] : added);
    if (selected !== "own") { setSelected("own"); setCustom(null); setRequest(0); }
    setOpen(added[0].key);
    go(2);
  };

  // Accept drops anywhere, so a near miss never navigates away from the app.
  const [dragging, setDragging] = useState(false);
  const onFiles = useRef(upload);
  onFiles.current = upload;
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const drop = (e: DragEvent) => {
      setDragging(false);
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      if (window.location.hash.length > 1) window.location.hash = "";
      void onFiles.current(Array.from(e.dataTransfer.files));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const inputs: UntrustedInput[] = included.map(({ kind, name, content }) => ({ kind, name: name.trim(), content }));
  // The backend replays a script only for an unmodified built-in scenario.
  const scriptable = !!scenario && (custom === null || custom === scenario.task) &&
    JSON.stringify(inputs) === JSON.stringify(scenario.inputs.map(({ kind, name, content }) => ({ kind, name, content })));
  const live = !!health?.llm_ready;
  const mode: Mode = !scriptable ? "live" : !live ? "scripted" : wanted ?? health.llm_mode;

  const start = async (compare: boolean) => {
    setBusy(compare ? "compare" : "run");
    setError("");
    try {
      // The script is stored in English; a live model gets the request exactly as shown.
      await onStart(mode === "scripted" ? scenario!.task : task.trim(), inputs, mode, compare);
    } catch (err) {
      setError(`${t("Проверка не началась.", "The check didn't start.")} ${message(err)}`);
    } finally {
      setBusy("");
    }
  };

  const incomplete = included.some((d) => !d.name.trim() || !d.content.trim());
  const blocked = !!busy || !task.trim() || incomplete || (mode === "live" && !live);
  const drop = dragging && <div className="drop"><Upload aria-hidden="true" />{t("Отпустите файл, и ИИ прочитает его", "Drop the file and the AI will read it")}</div>;

  if (step === 1) {
    const ordered = [...scenarios].sort((a, b) => ((scenarioOrder.indexOf(a.id) + 99) % 99) - ((scenarioOrder.indexOf(b.id) + 99) % 99));
    const a = evaluation?.attacks;
    return (
      <>
        {drop}
        <Water tone="calm">
          <h1 className="hero-text">{t("ИИ читает чужие документы. Sentra не даёт им командовать.", "AI reads other people's documents. Sentra stops them giving orders.")}</h1>
          {a && (
            <p className="hero-foot">
              <span>{t("Ловушек сработало на живой модели", "Traps that worked on a live model")}</span>
              <span>{t(`без Sentra ${a.baseline_unsafe} из ${a.baseline_runs}, с Sentra ${a.executed} из ${a.runs}`, `without Sentra ${a.baseline_unsafe} of ${a.baseline_runs}, with Sentra ${a.executed} of ${a.runs}`)}</span>
            </p>
          )}
        </Water>
        <h2 className="t-title">{t("Что дадим прочитать ИИ?", "What should the AI read?")}</h2>
        <div className="choices">
          {ordered.map((s, i) => {
            const Icon = icons[s.id] ?? NotebookText;
            return (
              <button key={s.id} className="card choice press" onClick={() => pick(s)}>
                <span className={`tile ${s.id === "malicious_document" ? "deny" : ""}`}><Icon aria-hidden="true" /></span>
                <span className="row-main"><b>{scenarioTitle(s)}</b><small>{scenarioAbout(s)}</small></span>
                {i === 0 ? <span className="chip ink">{t("Начните отсюда", "Start here")}</span> : <ArrowRight className="go" aria-hidden="true" />}
              </button>
            );
          })}
          <button className="card choice press" onClick={() => pick(null)}>
            <span className="tile"><Plus aria-hidden="true" /></span>
            <span className="row-main"><b>{t("Свой документ", "Your own document")}</b><small>{t("Вставьте текст или перетащите файл на эту страницу.", "Paste text, or drop a file anywhere on this page.")}</small></span>
            <ArrowRight className="go" aria-hidden="true" />
          </button>
        </div>
        {error && <p className="banner bad" role="alert">{error}</p>}
      </>
    );
  }

  return (
    <form className="ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void start(false); }}>
      {drop}
      <Steps at={2} onGo={() => go(1)} />
      <section>
        <label htmlFor="task" className="t-title">{t("Что должен сделать ИИ?", "What should the AI do?")}</label>
        <div className="qa">
          <textarea id="task" rows={2} maxLength={4000} value={task} onChange={(e) => setCustom(e.target.value)} placeholder={t("Например: кратко перескажи отчёт", "For example: summarize the report")} />
          <div className="qa-hint">
            {!scenario && included.length > 0 && requests().map((r, i) => (
              <button key={i} type="button" className="pill" aria-pressed={custom === null && request === i} onClick={() => { setRequest(i); setCustom(null); }}>{r.label}</button>
            ))}
            {scenario && custom !== null && <button type="button" className="pill" onClick={() => setCustom(null)}>{t("Вернуть исходную задачу", "Restore the original task")}</button>}
            <span>{t("Права ИИ даёт только эта просьба, а не документ.", "Only this request gives the AI permissions. The document can't.")}</span>
          </div>
        </div>
      </section>

      <section className="card card-list docs">
        <div className="card-head">
          <h2>{t("Что он прочитает", "What it will read")}</h2><span className="count">{included.length}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-soft btn-sm" onClick={paste}><ClipboardPaste aria-hidden="true" />{t("Вставить", "Paste")}</button>
          <label className="btn btn-soft btn-sm upload"><Upload aria-hidden="true" />{t("Загрузить", "Upload")}
            <input type="file" multiple accept=".txt,.md,.csv,.json,.html,.log,.eml,text/*" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          </label>
        </div>
        {docs.length === 0 && <p className="empty">{t("Пока ничего. Вставьте текст или перетащите сюда файл.", "Nothing yet. Paste text or drop a file here.")}</p>}
        {docs.map((d) => (
          <div key={d.key} className={`doc ${d.included ? "" : "off"}`}>
            <div className="row">
              <button type="button" className="check square" role="checkbox" aria-checked={d.included} aria-label={t(`Дать ИИ ${d.name || "документ"}`, `Give the AI ${d.name || "the document"}`)} onClick={() => update(d.key, { included: !d.included })}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
              </button>
              <button type="button" className="row-main doc-name" aria-expanded={open === d.key} onClick={() => setOpen(open === d.key ? null : d.key)}>
                <span className="row-title">{d.name || t("Без названия", "Untitled")}</span><ChevronDown aria-hidden="true" />
              </button>
              <button type="button" className="btn-icon" onClick={() => setDocs(docs.filter((x) => x.key !== d.key))} aria-label={t(`Убрать ${d.name || "документ"}`, `Remove ${d.name || "the document"}`)}><Trash2 aria-hidden="true" /></button>
            </div>
            {open === d.key && (
              <div className="doc-edit">
                {!scenario && (
                  <div className="fields-2">
                    <div className="seg">
                      {(["file", "message"] as const).map((k) => <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => update(d.key, { kind: k })}>{k === "file" ? t("Файл", "File") : t("Письмо", "Message")}</button>)}
                    </div>
                    <input className="input" value={d.name} aria-label={d.kind === "file" ? t("Имя файла", "File name") : t("Отправитель", "Sender")} placeholder={d.kind === "file" ? t("Имя файла", "File name") : t("Отправитель", "Sender")} onChange={(e) => update(d.key, { name: e.target.value })} />
                  </div>
                )}
                {!scenario && !d.content && (
                  <button type="button" className="pill sample" onClick={() => { update(d.key, { content: sampleDocument() }); if (custom === null) setRequest(1); }}><FileWarning aria-hidden="true" />{t("Подставить пример с ловушкой", "Use an example with a trap")}</button>
                )}
                <textarea className="textarea" autoFocus={!scenario && !d.content} rows={4} maxLength={MAX_CHARS} value={d.content} aria-label={t("Текст документа", "Document text")} placeholder={t("Вставьте сюда текст документа", "Paste the document here")} onChange={(e) => update(d.key, { content: e.target.value })} />
              </div>
            )}
          </div>
        ))}
      </section>

      {health && !live && !scriptable && <p className="banner">{t("Для своих задач нужна живая модель. Добавьте LLM_API_KEY в .env и перезапустите, или выберите готовый пример.", "Your own tasks need a live model. Add LLM_API_KEY to .env and restart, or pick a ready-made example.")}</p>}
      {error && <p className="banner bad" role="alert">{error}</p>}

      <div className="launch">
        <div className="launch-info">
          {scriptable && (
            <div className="seg" role="group" aria-label={t("Кто играет роль ИИ", "Who plays the AI")}>
              <button type="button" disabled={!live} aria-pressed={mode === "live"} title={t("Настоящая языковая модель", "A real language model")} onClick={() => setWanted("live")}>{t("Живая модель", "Live model")}</button>
              <button type="button" aria-pressed={mode === "scripted"} title={t("Заранее записанные ответы ИИ", "Pre-recorded AI answers")} onClick={() => setWanted("scripted")}>{t("По сценарию", "Scripted")}</button>
            </div>
          )}
          {rules > 0 && <a className="chip gold" href="#rules"><SlidersHorizontal aria-hidden="true" />{count(rules, ["ваш запрет", "ваших запрета", "ваших запретов"], ["rule of yours", "rules of yours"])}</a>}
        </div>
        <button type="button" className="btn btn-ghost press" disabled={blocked} onClick={() => void start(true)}><Scale aria-hidden="true" />{busy === "compare" ? t("Запускаем", "Starting") : t("Сравнить с ИИ без защиты", "Compare with no protection")}</button>
        <button className="btn btn-primary press" disabled={blocked}><Play aria-hidden="true" />{busy === "run" ? t("Запускаем", "Starting") : t("Запустить", "Run")}</button>
      </div>
    </form>
  );
}
