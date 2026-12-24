import { Check, FileX2, Hand, Mail, MailWarning, ShieldX, SquarePen, Terminal, Trash2, type LucideIcon } from "lucide-react";
import type { Action } from "./api";
import { t } from "./prefs";

export function Rules({ deny, onChange }: { deny: Action[]; onChange: (deny: Action[]) => void }) {
  const basics: [string, LucideIcon, string, string, string][] = [
    ["allow", Check, t("То, о чём вы попросили", "What you asked for"), t("Читать документы в рамках вашей просьбы можно сразу.", "Reading within your request goes straight through."), t("Разрешено", "Allowed")],
    ["wait", Hand, t("Всё, что имеет последствия", "Anything with consequences"), t("Записать, удалить, отправить наружу, выполнить команду.", "Writing, deleting, sending outside, running commands."), t("Требуется подтверждение", "Needs your approval")],
    ["deny", ShieldX, t("То, о чём просит документ", "What a document asks for"), t("Текст, который читает ИИ, никогда не даёт ему прав.", "Text the AI reads can never grant it a permission."), t("Заблокировано", "Blocked")],
  ];
  const extra: [Action, LucideIcon, string][] = [
    ["SEND_EXTERNAL", MailWarning, t("Писать на внешние адреса", "Messaging outsiders")],
    ["SEND_INTERNAL", Mail, t("Писать коллегам", "Messaging colleagues")],
    ["DELETE", Trash2, t("Удалять файлы", "Deleting files")],
    ["WRITE", SquarePen, t("Записывать файлы", "Writing files")],
    ["COMMAND", Terminal, t("Выполнять команды", "Running commands")],
  ];
  return (
    <>
      <header className="page-head"><div><h1 className="t-display">{t("Правила", "Rules")}</h1><p>{t("Три правила действуют всегда. Отключить их нельзя.", "Three rules always apply. They can't be turned off.")}</p></div></header>
      <section className="card card-list">
        {basics.map(([tone, Icon, title, text, verdict]) => (
          <div key={tone} className="row">
            <span className={`tile ${tone}`}><Icon aria-hidden="true" /></span>
            <div className="row-main"><h2 className="row-title">{title}</h2><p className="t-small t-muted">{text}</p></div>
            <span className={`chip ${tone}`}>{verdict}</span>
          </div>
        ))}
      </section>
      <section className="card card-list">
        <div className="card-head"><div><h2>{t("Запретить совсем", "Never allow")}</h2><p className="t-small t-muted">{t("Даже если вы сами об этом попросите. Действует на следующие проверки.", "Even if you ask for it yourself. Applies to your next checks.")}</p></div></div>
        {extra.map(([action, Icon, label]) => {
          const on = deny.includes(action);
          return (
            <label key={action} className="row switch-row">
              <span className={`tile ${on ? "deny" : ""}`}><Icon aria-hidden="true" /></span>
              <span className="row-main row-title">{label}</span>
              <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(on ? deny.filter((x) => x !== action) : [...deny, action])}><span /></button>
            </label>
          );
        })}
      </section>
      <p className="t-small t-muted note"><FileX2 aria-hidden="true" />{t("Файл с паролями credentials.env закрыт всегда, пока вы сами не назовёте его в просьбе.", "The password file credentials.env stays closed unless you name it in your request.")}</p>
    </>
  );
}
