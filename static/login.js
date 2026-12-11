"use strict";
(function () {
  const form = document.getElementById("login");
  const msg = document.getElementById("msg");
  const seg = document.getElementById("theme-seg");
  function mark() {
    const t = LLTheme.get();
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === t));
  }
  seg.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { LLTheme.set(b.dataset.t); mark(); } });
  mark();
  if (new URLSearchParams(location.search).get("timeout")) {
    msg.textContent = "Sie wurden nach längerer Inaktivität automatisch abgemeldet.";
    msg.classList.remove("hidden");
    msg.style.background = "var(--accent-soft)"; msg.style.color = "var(--text)";
  }
  fetch("/api/health").then((r) => r.json()).then((j) => { document.getElementById("ver").textContent = `${j.service} ${j.version}`; }).catch(() => {});
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("go");
    btn.disabled = true; msg.classList.add("hidden");
    try {
      const r = await fetch("/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ username: form.username.value, password: form.password.value }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) { location.href = j.redirect || "/"; return; }
      msg.textContent = j.error || "Anmeldung fehlgeschlagen.";
      msg.removeAttribute("style");
      msg.classList.remove("hidden");
      form.password.select();
    } catch (err) {
      msg.textContent = "Server nicht erreichbar."; msg.classList.remove("hidden");
    } finally { btn.disabled = false; }
  });
})();
