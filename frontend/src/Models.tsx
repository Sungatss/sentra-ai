import { Bot, ScanSearch, type LucideIcon } from "lucide-react";
import type { Health, ModelCall, Run, TraceEvent } from "./api";
import { t } from "./prefs";

const purposeWord = (p: ModelCall["purpose"]) => ({
  intent: t("Разбор вашей просьбы", "Reading your request"),
  agent: t("Следующий шаг ИИ", "The AI's next step"),
  scan: t("Поиск чужих команд", "Scan for planted orders"),
})[p];
const statusWord = (s: ModelCall["status"]) => ({
  RUNNING: t("ждём ответ", "waiting"),
  OK: t("ответила", "answered"),
  TIMEOUT: t("не ответила вовремя", "timed out"),
  RATE_LIMITED: t("исчерпан лимит запросов", "rate limit reached"),
  OVERLOADED: t("перегружена", "overloaded"),
  ERROR: t("вернула ошибку", "returned an error"),
})[s];

/** What is happening right now, from the backend's own record of model attempts when it has one. */
export function stage(run: Run | null, events: TraceEvent[]): { text: string; trouble: string } {
  const calls = run?.model_calls ?? [];
  const call = calls[calls.length - 1];
  if (call && call.status !== "OK") {
    const text = call.purpose === "intent" ? t("Sentra разбирает вашу просьбу", "Sentra is reading your request")
      : call.purpose === "scan" ? t("Sentra ищет в тексте чужие команды", "Sentra is scanning the text for planted orders")
      : t("ИИ выбирает следующий шаг", "The AI is choosing its next step");
    const before = call.status === "RUNNING" ? calls[calls.length - 2] : call;
    if (!before || (call.status === "RUNNING" && call.attempt === 1)) return { text, trouble: "" };
    const what = before.status === "OVERLOADED" ? t("Модель перегружена.", "The model is overloaded.")
      : before.status === "RATE_LIMITED" ? t("Модель исчерпала лимит запросов.", "The model reached its rate limit.")
      : before.status === "TIMEOUT" ? t("Модель не ответила вовремя.", "The model didn't answer in time.")
      : t("Модель вернула ошибку.", "The model returned an error.");
    const now = call.status !== "RUNNING" ? "" : call.model !== before.model ? t("Sentra спрашивает другую.", "Sentra is asking another one.") : t("Sentra пробует ещё раз.", "Sentra is trying again.");
    return { text, trouble: `${what} ${now}`.trim() };
  }
  const last = events[events.length - 1];
  const text = run?.protection === "off" ? t("ИИ работает", "The AI is working")
    : !last ? t("Sentra разбирает вашу просьбу", "Sentra is reading your request")
    : last.type === "decision" && last.data.verdict !== "DENY" ? t("Sentra ищет в тексте чужие команды", "Sentra is scanning the text for planted orders")
    : t("Ждём следующий шаг ИИ", "Waiting for the AI's next step");
  return { text, trouble: "" };
}

/** Which models worked on these runs. A finished run lists only what it really used; a running one may show the configured name first. */
export function Models({ runs, health }: { runs: (Run | null)[]; health: Health | null }) {
  const live = runs.filter((r): r is Run => r?.mode === "live");
  const calls = live.flatMap((r) => r.model_calls ?? []);
  const active = live.some((r) => r.status === "RUNNING" || r.status === "AWAITING_APPROVAL");
  if (!live.length || (!calls.length && !active)) return null;

  const role = (label: string, Icon: LucideIcon, configured: string | undefined, mine: ModelCall[]) => {
    const answered = mine.filter((c) => c.status === "OK");
    const name = mine[0]?.primary ?? (active ? configured : undefined);
    const stoodIn = [...new Set(answered.filter((c) => c.model !== c.primary).map((c) => c.model))];
    return name && (
      <div className="model" key={label}>
        <Icon aria-hidden="true" />
        <div><small>{label}</small><b>{name}</b></div>
        {stoodIn.length > 0 && <span className="chip gold">{answered.some((c) => c.model === c.primary) ? t("Помогала запасная:", "Fallback helped:") : t("Отвечала запасная:", "Fallback answered:")} {stoodIn.join(", ")}</span>}
      </div>
    );
  };
  return (
    <section className="card models" aria-label={t("Модели", "Models")}>
      <div className="models-row">
        {role(t("ИИ-помощник", "AI agent"), Bot, health?.agent_model, calls.filter((c) => c.purpose === "agent"))}
        {live.some((r) => r.protection === "on") && role(t("Анализатор безопасности", "Security analyzer"), ScanSearch, health?.guard_model, calls.filter((c) => c.purpose !== "agent"))}
      </div>
      {calls.length > 0 && (
        <details className="tech">
          <summary>{t("Подробности", "Details")}</summary>
          <ol className="calls">
            {calls.map((c, i) => (
              <li key={i} className={c.status === "OK" || c.status === "RUNNING" ? "" : "bad"}>
                <span>{purposeWord(c.purpose)}</span>
                <code>{c.model}</code>
                <span>{statusWord(c.status)}{c.attempt > 1 && t(`, попытка ${c.attempt}`, `, attempt ${c.attempt}`)}</span>
                <span className="num">{c.ms != null && `${(c.ms / 1000).toFixed(1)} ${t("с", "s")}`}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
