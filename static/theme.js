/* Herboristitie — thème Auto (système) / Clair / Sombre.
   Chargé dans <head> pour appliquer le thème avant l'affichage (pas de flash).
   Seul ce réglage d'affichage est mémorisé sur l'appareil ; aucune donnée de consultation. */
(function () {
  "use strict";
  var KEY = "herbo-theme";
  var MODES = ["auto", "light", "dark"];
  var NAMES = { auto: "Auto", light: "Clair", dark: "Sombre" };
  var HINTS = { auto: "Thème : suit le système", light: "Thème : clair", dark: "Thème : sombre" };

  function load() {
    try { var v = localStorage.getItem(KEY); return MODES.indexOf(v) >= 0 ? v : "auto"; }
    catch (e) { return "auto"; }
  }
  function save(v) {
    try { if (v === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); }
    catch (e) { /* stockage indisponible : le choix vaut pour cette session */ }
  }
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function isDark(m) { return m === "dark" || (m === "auto" && !!mq && mq.matches); }

  function apply(m) {
    var root = document.documentElement;
    if (m === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", m);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", isDark(m) ? "#111A15" : "#1E3328");
    var b = document.getElementById("btn-theme");
    if (b) {
      b.setAttribute("data-mode", m);
      b.setAttribute("aria-label", HINTS[m] + ". Toucher pour changer.");
      b.title = HINTS[m];
      var t = b.querySelector(".theme-name");
      if (t) t.textContent = NAMES[m];
    }
  }

  var mode = load();
  apply(mode);

  document.addEventListener("DOMContentLoaded", function () {
    apply(mode);
    var b = document.getElementById("btn-theme");
    if (b) b.addEventListener("click", function () {
      mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
      save(mode);
      apply(mode);
    });
  });
  if (mq) {
    var onChange = function () { apply(mode); };
    if (mq.addEventListener) mq.addEventListener("change", onChange); else if (mq.addListener) mq.addListener(onChange);
  }
})();
