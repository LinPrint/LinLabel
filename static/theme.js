/* Darstellung (auto/hell/dunkel) früh setzen, damit die Seite nicht aufblitzt. */
(function () {
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function get() { try { return localStorage.getItem("ll_theme") || "auto"; } catch (e) { return "auto"; } }
  function apply(t) {
    var dark = t === "dark" || (t === "auto" && mq && mq.matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme-pref", t);
  }
  window.LLTheme = {
    get: get,
    set: function (t) { try { localStorage.setItem("ll_theme", t); } catch (e) {} apply(t); },
    apply: apply,
  };
  apply(get());
  if (mq && mq.addEventListener) mq.addEventListener("change", function () { apply(get()); });
})();
