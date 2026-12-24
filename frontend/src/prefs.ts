import { useSyncExternalStore } from "react";

export type Lang = "ru" | "en";
export type Theme = "light" | "dark" | "system";
interface Prefs { lang: Lang; theme: Theme; present: boolean; toured: boolean }

const KEY = "sentra-prefs";
const system = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

const load = (): Prefs => {
  let saved: Partial<Prefs> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { /* storage is unavailable or damaged */ }
  return {
    lang: saved.lang === "en" ? "en" : "ru",
    theme: saved.theme === "light" || saved.theme === "dark" ? saved.theme : "system",
    present: saved.present === true,
    toured: saved.toured === true,
  };
};
let prefs = load();

function apply() {
  const root = document.documentElement;
  const theme = prefs.theme === "system" ? (system.matches ? "dark" : "light") : prefs.theme;
  // Colors must switch at once instead of fading one by one.
  root.classList.add("no-transitions");
  root.dataset.theme = theme;
  root.lang = prefs.lang;
  root.toggleAttribute("data-present", prefs.present);
  void root.offsetHeight;
  requestAnimationFrame(() => root.classList.remove("no-transitions"));
}
apply();
system.addEventListener("change", apply);

export function setPrefs(part: Partial<Prefs>) {
  prefs = { ...prefs, ...part };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* the choice lasts until reload */ }
  apply();
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** App subscribes to this, so a language change re-renders the whole tree. */
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs);

/** Both languages sit side by side, so a translation can't go missing. */
export const t = (ru: string, en: string) => (prefs.lang === "ru" ? ru : en);
export const isRu = () => prefs.lang === "ru";

const rules = new Intl.PluralRules("ru");
/** Picks the word form that goes with n. */
export function plural(n: number, ru: [string, string, string], en: [string, string]) {
  const form = rules.select(n);
  return t(form === "one" ? ru[0] : form === "few" ? ru[1] : ru[2], n === 1 ? en[0] : en[1]);
}
/** The same, with the number in front. A no-break space keeps them on one line. */
export const count = (n: number, ru: [string, string, string], en: [string, string]) => `${n}\u00a0${plural(n, ru, en)}`;
