// Runs before the page paints so there is no flash of the wrong theme (PARSEC-T-16.1).
// Dark is the default; "light" and "auto" (follow the system) are opt-in. Kept in step with web/src/lib/theme.ts.
(function () {
  var t = "dark";
  try {
    var s = localStorage.getItem("parsec-theme");
    if (s === "light" || s === "auto") t = s;
  } catch {
    /* private mode: stay dark */
  }
  document.documentElement.dataset.theme = t;
})();
