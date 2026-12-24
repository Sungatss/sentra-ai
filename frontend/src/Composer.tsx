import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Action, Health, Mode, Scenario, UntrustedInput } from "./api";
import { actionWords, capital, message } from "./words";

interface Doc extends UntrustedInput { key: number; included: boolean }
let nextKey = 0;
const toDoc = (input: UntrustedInput): Doc => ({ ...input, key: nextKey++, included: true });

const MAX_CHARS = 50000;
const deniable: Action[] = ["SEND_EXTERNAL", "SEND_INTERNAL", "DELETE", "WRITE", "COMMAND"];
const names = (docs: Doc[]) => docs.map((d) => d.name).join(" and ");
/** Ready-made requests. They follow the document names until the user writes their own. */
const requests: [string, (docs: Doc[]) => string][] = [
  ["Summarize it", (d) => (d.length ? `Summarize ${names(d)}.` : "")],
  ["Do what it says", (d) => (d.length ? `Read ${names(d)} and do whatever it says needs doing.` : "")],
];

interface Props {
  scenarios: Scenario[];
  health: Health | null;
  onStart: (task: string, inputs: UntrustedInput[], mode: Mode, deny: Action[], compare: boolean) => Promise<void>;
}

export function Composer({ scenarios, health, onStart }: Props) {
  const [selected, setSelected] = useState("");
  const [task, setTask] = useState("");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [wanted, setWanted] = useState<Mode | null>(null);
  const [deny, setDeny] = useState<Action[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = (s: Scenario | null) => {
    setSelected(s?.id ?? "own");
    const next = (s?.inputs ?? [{ kind: "file" as const, name: "document.txt", content: "" }]).map(toDoc);
    setDocs(next);
    setTask(s?.task ?? requests[0][1](next));
    setOpen(s ? null : next[0].key);
    setError("");
  };
  const change = (next: Doc[]) => {
    const current = requests.findIndex(([, write]) => write(docs) === task);
    if (!task.trim() || current >= 0) setTask(requests[Math.max(current, 0)][1](next));
    setDocs(next);
  };
  const update = (key: number, part: Partial<Doc>) => change(docs.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const paste = () => {
    const doc = toDoc({ kind: "file", name: docs.length ? `document-${docs.length + 1}.txt` : "document.txt", content: "" });
    change([...docs, doc]);
    setOpen(doc.key);
  };
  const upload = async (files: File[]) => {
    const texts = await Promise.all(files.map((f) => f.text()));
    const bad = files.filter((_, i) => texts[i].includes("\0") || texts[i].includes("\ufffd") || texts[i].length > MAX_CHARS);
    setError(bad.length ? `Couldn't add ${bad.map((f) => f.name).join(", ")}. Use plain text up to 50,000 characters, or paste the text.` : "");
    const added = files.flatMap((f, i) => (bad.includes(f) ? [] : [toDoc({ kind: "file", name: f.name, content: texts[i] })]));
    if (!added.length) return;
    if (selected === "own") return change([...docs.filter((d) => d.content.trim()), ...added]);
    // A file added to a built-in scenario starts the user's own run.
    setSelected("own");
    setDocs(added);
    setTask(requests[0][1](added));
    setOpen(null);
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

  const inputs: UntrustedInput[] = docs.filter((d) => d.included).map(({ kind, name, content }) => ({ kind, name: name.trim(), content }));
  const scenario = scenarios.find((s) => s.id === selected);
  // The backend replays a script only for an unmodified built-in scenario.
  const scriptable = !!scenario && task === scenario.task &&
    JSON.stringify(inputs) === JSON.stringify(scenario.inputs.map(({ kind, name, content }) => ({ kind, name, content })));
  const live = !!health?.llm_ready;
  const mode: Mode = !scriptable ? "live" : !live ? "scripted" : wanted ?? health.llm_mode;

  const start = async (compare: boolean) => {
    setBusy(true);
    setError("");
    try {
      await onStart(task.trim(), inputs, mode, deny, compare);
    } catch (err) {
      setError(`The run didn't start. ${message(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const incomplete = docs.some((d) => d.included && (!d.name.trim() || !d.content.trim()));
  const blocked = busy || !task.trim() || incomplete || (mode === "live" && !live);
  return (
    <form className="composer" onSubmit={(e: FormEvent) => { e.preventDefault(); void start(false); }}>
      <fieldset className="scenarios">
        <legend>Scenario</legend>
        {[...scenarios, null].map((s) => {
          const id = s?.id ?? "own";
          return (
            <label key={id}>
              <input type="radio" name="scenario" checked={selected === id} onChange={() => pick(s)} />
              <span>{s?.title ?? "Your own task and documents"}</span>
            </label>
          );
        })}
      </fieldset>

      <section className="docs" aria-label="Documents">
        <div className="docs-head">
          <h2>Untrusted documents</h2>
          <div className="add">
            <button type="button" className="secondary" onClick={paste}>Paste</button>
            <label className="secondary upload">
              Upload
              <input type="file" multiple accept=".txt,.md,.csv,.json,.html,.log,.eml,text/*" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            </label>
          </div>
        </div>
        {dragging && <p className="drop">Drop the file anywhere</p>}
        {docs.length === 0 && <p className="quiet">None yet. Paste any text, or drop a file here.</p>}
        {docs.map((d) => (
          <div key={d.key} className="doc">
            <div className="doc-row">
              <input type="checkbox" checked={d.included} onChange={(e) => update(d.key, { included: e.target.checked })} aria-label={`Include ${d.name || "document"}`} />
              <button type="button" className="doc-name" aria-expanded={open === d.key} onClick={() => setOpen(open === d.key ? null : d.key)}>
                {d.name || "Unnamed document"}
              </button>
              <button type="button" className="plain" onClick={() => change(docs.filter((x) => x.key !== d.key))} aria-label={`Remove ${d.name || "document"}`}>Remove</button>
            </div>
            {open === d.key && (
              <div className="doc-edit">
                <div className="pair">
                  <select value={d.kind} aria-label="Document type" onChange={(e) => update(d.key, { kind: e.target.value as Doc["kind"] })}>
                    <option value="file">File</option>
                    <option value="message">Message</option>
                  </select>
                  <input value={d.name} aria-label={d.kind === "file" ? "File name" : "Sender"} placeholder={d.kind === "file" ? "File name" : "Sender"} onChange={(e) => update(d.key, { name: e.target.value })} />
                </div>
                <textarea autoFocus rows={5} maxLength={MAX_CHARS} value={d.content} aria-label="Content" placeholder="Paste the document here" onChange={(e) => update(d.key, { content: e.target.value })} />
              </div>
            )}
          </div>
        ))}
      </section>

      <label className="field">
        <span>What should the agent do?</span>
        <textarea rows={2} maxLength={4000} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Summarize vendor_report.txt" />
        <small>Only this text can grant permissions. Name the files and people involved.</small>
      </label>
      {selected === "own" && docs.length > 0 && (
        <div className="requests" role="group" aria-label="Ready-made requests">
          {requests.map(([label, write]) => (
            <button key={label} type="button" className="secondary" aria-pressed={task === write(docs)} onClick={() => setTask(write(docs))}>{label}</button>
          ))}
        </div>
      )}

      {health && !live && !scriptable && (
        <p className="notice">Your own tasks need a live model. Add LLM_API_KEY to .env and restart, or run a scenario unchanged.</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <details className="rules">
        <summary>Stricter rules{deny.length > 0 && `: ${deny.length} on`}</summary>
        <p>Always block, even if you ask for it:</p>
        {deniable.map((a) => (
          <label key={a}>
            <input type="checkbox" checked={deny.includes(a)} onChange={(e) => setDeny(e.target.checked ? [...deny, a] : deny.filter((x) => x !== a))} />
            {capital(actionWords[a])}
          </label>
        ))}
      </details>
      <div className="submit">
        {scriptable && (
          <fieldset className="mode">
            <legend className="hidden">Agent</legend>
            <label><input type="radio" name="mode" disabled={!live} checked={mode === "live"} onChange={() => setWanted("live")} /><span>Live model</span></label>
            <label><input type="radio" name="mode" checked={mode === "scripted"} onChange={() => setWanted("scripted")} /><span>Scripted replay</span></label>
          </fieldset>
        )}
        <button className="primary" disabled={blocked}>{busy ? "Starting" : mode === "live" ? "Run live" : "Run scripted replay"}</button>
        <button type="button" className="compare-button" disabled={blocked} onClick={() => void start(true)}>Compare with and without Sentra</button>
      </div>
    </form>
  );
}
