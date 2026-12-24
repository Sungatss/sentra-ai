// Applies saved appearance before the first paint, so there is no flash.
try {
  var p = JSON.parse(localStorage.getItem("sentra-prefs") || "{}");
  var d = document.documentElement;
  var dark = p.theme === "dark" || (p.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  d.dataset.theme = dark ? "dark" : "light";
  d.lang = p.lang === "en" ? "en" : "ru";
  if (p.present) d.dataset.present = "";
} catch (e) {}
