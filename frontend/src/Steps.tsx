import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "./prefs";

/** The whole journey in one line. Finished steps can be reopened. */
export function Steps({ at, onGo, children }: { at: 1 | 2 | 3; onGo?: (step: 1 | 2) => void; children?: ReactNode }) {
  const names = [t("Документ", "Document"), t("Задача", "Task"), t("Проверка", "Check")];
  return (
    <div className="steps">
      <ol>
        {names.map((name, i) => {
          const n = i + 1;
          const label = <><b>{n < at ? <Check aria-hidden="true" /> : n}</b><span>{name}</span></>;
          return (
            <li key={n} className={n < at ? "done" : n === at ? "now" : ""} aria-current={n === at ? "step" : undefined}>
              {n < at && onGo ? <button type="button" onClick={() => onGo(n as 1 | 2)}>{label}</button> : <span>{label}</span>}
            </li>
          );
        })}
      </ol>
      {children && <div className="steps-end">{children}</div>}
    </div>
  );
}
