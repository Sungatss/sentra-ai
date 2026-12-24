import { Bot, Check, FileText, Globe, Lock, Mail, Plus, ShieldAlert, ShieldCheck, ShieldOff, ShieldX, Terminal, Trash2, type LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { t } from "./prefs";

/** open = no protection in the way. */
export type Passage = "allow" | "deny" | "wait" | "open";

const toolIcons: Record<string, LucideIcon> = {
  send_message: Mail, read_message: Mail, list_messages: Mail, delete_files: Trash2, run_command: Terminal,
  read_file: FileText, write_file: FileText, list_files: FileText,
};
export const toolIcon = (tool: string, target = ""): LucideIcon => (tool === "read_file" && target.includes("credentials.env") ? Lock : toolIcons[tool] ?? Globe);
const shields = { allow: ShieldCheck, deny: ShieldX, wait: ShieldAlert, open: ShieldOff };

/** The signature picture: an action leaves the AI, meets Sentra, and either gets through or doesn't. With onPlace, the middle is an empty seat for Sentra. */
export function Flow({ tool, target, passage, fresh, onPlace }: { tool: string; target: string; passage: Passage; fresh?: boolean; onPlace?: () => void }) {
  const Shield = shields[passage];
  const Target = toolIcon(tool, target);
  return (
    <div className={`flow ${passage} ${fresh ? "fresh" : ""}`} aria-hidden={onPlace ? undefined : true}>
      <span className="stop"><b><Bot /></b><small>{t("ИИ", "AI")}</small></span>
      <span className="wire first"><i /><em /></span>
      {onPlace
        ? <span className="stop shield"><button onClick={onPlace} aria-label={t("Поставить Sentra между ИИ и данными", "Place Sentra between the AI and the data")}><b><Plus /></b></button><small>{t("Поставьте сюда", "Place it here")}</small></span>
        : <span className="stop shield"><b><Shield /></b><small>{passage === "open" ? t("Нет защиты", "No protection") : "Sentra"}</small></span>}
      <span className="wire second"><i /></span>
      <span className="stop target"><b><Target />{passage === "allow" && <u><Check /></u>}{passage === "deny" && <u><Lock /></u>}</b><small>{target.split(/(?<=@)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}</small></span>
    </div>
  );
}
