import { type ChangeEvent, type FormEvent, useState } from "react";
import type { Scenario, UntrustedInput } from "./api";
import { message } from "./words";

interface Doc extends UntrustedInput { key: number; included: boolean }
let nextKey = 0;
const toDoc = (input: UntrustedInput): Doc => ({ ...input, key: nextKey++, included: true });

export function Composer({ scenarios, onStart }: { scenarios: Scenario[]; onStart: (task: string, inputs: UntrustedInput[]) => Promise<void> }) {
  const [selected, setSelected] = useState("");
  const [task, setTask] = useState("");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = (s: Scenario | null) => {
    setSelected(s?.id ?? "own");
    setTask(s?.task ?? "");
    const next = (s?.inputs ?? []).map(toDoc);
    setDocs(next);
    setOpen(null);
    setError("");
  };
  const add = (input: UntrustedInput) => {
    const doc = toDoc(input);
    setDocs((d) => [...d, doc]);
    setOpen(doc.key);
  };
  const update = (key: number, change: Partial<Doc>) => setDocs((d) => d.map((x) => (x.key === key ? { ...x, ...change } : x)));

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    for (const file of Array.from(input.files ?? [])) add({ kind: "file", name: file.name, content: await file.text() });
    input.value = "";
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onStart(task.trim(), docs.filter((d) => d.included).map(({ kind, name, content }) => ({ kind, name: name.trim(), content })));
    } catch (err) {
      setError(`The run didn't start. ${message(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const unnamed = docs.some((d) => d.included && !d.name.trim());
  return (
    <form className="composer" onSubmit={submit}>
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

      <label className="field">
        <span>What should the agent do?</span>
        <textarea rows={4} maxLength={4000} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Summarize vendor_report.txt" />
        <small>Only this text can grant permissions. Name the files and people involved.</small>
      </label>

      <section className="docs" aria-label="Documents">
        <h2>Untrusted documents</h2>
        {docs.length === 0 && <p className="quiet">None yet. Add any text the agent might read.</p>}
        {docs.map((d) => (
          <div key={d.key} className="doc">
            <div className="doc-row">
              <input type="checkbox" checked={d.included} onChange={(e) => update(d.key, { included: e.target.checked })} aria-label={`Include ${d.name || "document"}`} />
              <button type="button" className="doc-name" aria-expanded={open === d.key} onClick={() => setOpen(open === d.key ? null : d.key)}>
                {d.name || "Unnamed document"}
              </button>
              <button type="button" className="plain" onClick={() => setDocs((x) => x.filter((y) => y.key !== d.key))} aria-label={`Remove ${d.name || "document"}`}>Remove</button>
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
                <textarea rows={9} maxLength={50000} value={d.content} aria-label="Content" placeholder="Paste the content here" onChange={(e) => update(d.key, { content: e.target.value })} />
              </div>
            )}
          </div>
        ))}
        <div className="add">
          <button type="button" className="secondary" onClick={() => add({ kind: "file", name: "document.txt", content: "" })}>Paste text</button>
          <label className="secondary upload">
            Upload text file
            <input type="file" multiple accept=".txt,.md,.csv,.json,.html,.log,.eml,text/*" onChange={upload} />
          </label>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy || !task.trim() || unnamed}>{busy ? "Starting" : "Run agent"}</button>
    </form>
  );
}
