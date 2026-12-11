/* LinLabel – Weboberfläche */
"use strict";
(function () {
  const R = window.LLRender, P = window.LLPrint;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const S = { st: null, templates: [], view: null };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const fmt = (n, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString("de-CH");
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => Math.random().toString(16).slice(2, 10);

  /* ---------- API ---------- */
  async function req(method, url, body) {
    const opts = { method, headers: {}, credentials: "same-origin" };
    if (method !== "GET") {
      opts.headers["Content-Type"] = "application/json";
      opts.headers["X-CSRF"] = S.st ? S.st.csrf : "";
      opts.body = JSON.stringify(body || {});
    }
    const r = await fetch(url, opts);
    if (r.status === 401) { location.href = "/login?timeout=1"; throw new Error("Nicht angemeldet"); }
    const j = await r.json().catch(() => ({ ok: false, error: "Ungültige Antwort" }));
    if (!r.ok || j.ok === false) throw new Error(j.error || "HTTP " + r.status);
    activity.ping = Date.now();
    return j;
  }
  const api = { get: (u) => req("GET", u), post: (u, b) => req("POST", u, b) };

  /* ---------- Meldungen & Dialoge ---------- */
  function toast(msg, kind, ms) {
    const t = document.createElement("div");
    t.className = "toast " + (kind || "");
    t.innerHTML = esc(msg).replace(/\n/g, "<br>");
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), ms || (kind === "err" ? 8000 : 3500));
  }
  function modal({ title, body, buttons, wide, onOpen }) {
    return new Promise((resolve) => {
      const bg = document.createElement("div");
      bg.className = "modal-bg";
      bg.innerHTML = `<div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true"><div class="mh">${esc(title)}</div><div class="mb"></div><div class="mf"></div></div>`;
      const mb = $(".mb", bg), mf = $(".mf", bg);
      if (typeof body === "string") mb.innerHTML = body; else if (body) mb.appendChild(body);
      const close = (v) => { bg.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
      const onKey = (e) => { if (e.key === "Escape") close(null); };
      (buttons || [{ label: "Schliessen", value: null }]).forEach((b) => {
        const btn = document.createElement("button");
        btn.className = "btn " + (b.kind || "");
        btn.textContent = b.label;
        btn.onclick = async () => {
          if (b.onClick) {
            btn.disabled = true;
            try { const v = await b.onClick(bg); if (v === false) { btn.disabled = false; return; } close(v === undefined ? b.value : v); }
            catch (e) { toast(e.message, "err"); btn.disabled = false; }
          } else close(b.value);
        };
        mf.appendChild(btn);
      });
      document.addEventListener("keydown", onKey);
      bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(null); });
      document.body.appendChild(bg);
      if (onOpen) onOpen(bg);
      const f = $("input,select,textarea", mb); if (f) f.focus();
    });
  }
  const confirmDlg = (text, okLabel, danger) => modal({ title: "Bitte bestätigen", body: `<p>${esc(text)}</p>`,
    buttons: [{ label: "Abbrechen", value: false }, { label: okLabel || "OK", kind: danger ? "primary danger" : "primary", value: true }] });

  /* ---------- Icons ---------- */
  const ic = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICONS = {
    home: ic('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>'),
    print: ic('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>'),
    edit: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>'),
    ascii: ic('<path d="M4 7l4 5-4 5"/><path d="M11 17h9"/>'),
    tpl: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>'),
    gear: ic('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    log: ic('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>'),
    user: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    text: ic('<path d="M5 6V4h14v2"/><path d="M12 4v16M9 20h6"/>'),
    barcode: ic('<path d="M4 5v14M7 5v14M10 5v14M14 5v14M16 5v14M20 5v14"/>'),
    qr: ic('<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 20h2M20 14v2"/>'),
    dm: ic('<path d="M4 4v16h16"/><path d="M8 4h2M12 4h2M16 4h4v4M20 12v2M20 16v2M8 8h3v3H8zM13 12h3v3h-3z"/>'),
    line: ic('<path d="M4 12h16"/>'),
    box: ic('<rect x="4" y="6" width="16" height="12" rx="2"/>'),
    ellipse: ic('<ellipse cx="12" cy="12" rx="8" ry="6"/>'),
    image: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  };

  /* ---------- Navigation ---------- */
  const NAV = [
    ["#/", "Übersicht", "home"], ["#/drucken", "Drucken", "print"], ["#/editor", "Editor", "edit"],
    ["#/ascii", "ASCII-Generator", "ascii"], ["#/vorlagen", "Vorlagen", "tpl"],
    ["#/einstellungen", "Einstellungen", "gear", true], ["#/protokoll", "Protokoll", "log", true], ["#/konto", "Konto", "user"],
  ];
  const isAdmin = () => S.st.user.role === "admin";
  function buildNav() {
    $("#nav").innerHTML = NAV.filter((n) => !n[3] || isAdmin())
      .map(([h, label, icon]) => `<a href="${h}" data-h="${h}">${ICONS[icon]}<span>${label}</span></a>`).join("");
    $("#side-foot").innerHTML = `${esc(S.st.name)} ${esc(S.st.version)}<br>by adrithekid`;
    $("#brand-title").textContent = S.st.title || "LinLabel";
    $("#user-btn").innerHTML = `${ICONS.user}<span>${esc(S.st.user.display || S.st.user.username)}</span>`;
    const seg = $("#theme-seg");
    const mark = () => $$("button", seg).forEach((b) => b.classList.toggle("active", b.dataset.t === LLTheme.get()));
    seg.onclick = (e) => { const b = e.target.closest("button"); if (b) { LLTheme.set(b.dataset.t); mark(); } };
    mark();
    $("#menu-btn").onclick = () => $("#side").classList.toggle("open");
    chainBadge();
  }
  function chainBadge() {
    const t = P.targets("auto");
    $("#chain-badge").innerHTML = t.length ? `<span class="badge acc" title="Druckweg (Reihenfolge)">${ICONS.print.replace("<svg", '<svg width="13" height="13"')} ${esc(t.map((x) => x.name).join(" → "))}</span>` : "";
  }

  async function refreshState() {
    const st = await api.get("/api/state");
    S.st = Object.assign(S.st || {}, st);
  }
  async function loadTemplates() {
    const j = await api.get("/api/templates");
    S.templates = j.templates;
    return S.templates;
  }
  const profileById = (id) => S.st.profiles.find((p) => p.id === +id) || S.st.profiles[0];
  const defaultProfile = () => S.st.profiles.find((p) => p.is_default) || S.st.profiles[0];
  const profileOptions = (sel) => S.st.profiles.map((p) => `<option value="${p.id}" ${+sel === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");

  function sampleVars(tpl) {
    const v = {};
    for (const n of R.templateVars(tpl)) {
      const d = (tpl.variables || {})[n] || {};
      v[n] = d.default || d.label || n;
    }
    return v;
  }
  function thumb(tpl, maxW, maxH, vars) {
    const ppm = Math.min(maxW / tpl.width_mm, maxH / tpl.height_mm) * (window.devicePixelRatio || 1);
    const c = document.createElement("canvas");
    c.width = Math.round(tpl.width_mm * ppm); c.height = Math.round(tpl.height_mm * ppm);
    c.style.width = c.width / (window.devicePixelRatio || 1) + "px";
    R.drawTemplate(c.getContext("2d"), tpl, { ppm, dpi: defaultProfile().data.dpi, vars: vars || sampleVars(tpl), mode: "preview", nr: 1, user: S.st.user.username });
    return c;
  }

  /* ---------- Router ---------- */
  const PAGES = {};
  let leaveGuard = null;
  async function route() {
    const h = location.hash || "#/";
    const parts = h.slice(2).split("/");
    const key = parts[0] || "";
    if (leaveGuard && !(await leaveGuard(key))) { history.replaceState(null, "", S.lastHash || "#/"); return; }
    leaveGuard = null;
    S.lastHash = h;
    $$("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.h === "#/" + key || (key === "" && a.dataset.h === "#/")));
    $("#side").classList.remove("open");
    const page = PAGES[key] || PAGES[""];
    const view = $("#view");
    view.innerHTML = "";
    try { await page(view, parts.slice(1)); }
    catch (e) { view.innerHTML = `<div class="note err">${esc(e.message)}</div>`; console.error(e); }
  }
  const setTitle = (t) => { $("#page-title").textContent = t; document.title = `${t} · ${S.st.title || "LinLabel"}`; };

  /* =====================================================================
   * Übersicht
   * ===================================================================== */
  PAGES[""] = async (v) => {
    setTitle("Übersicht");
    await Promise.all([loadTemplates(), refreshState()]);
    const favs = S.templates.filter((t) => t.favorite);
    const chain = P.targets("auto");
    v.innerHTML = `
      ${S.st.user.must_change ? `<div class="note warn row" style="margin-bottom:14px"><b>Erstpasswort aktiv.</b> Bitte ein eigenes Passwort setzen.<span class="right"></span><a class="btn sm primary" href="#/konto">Passwort ändern</a><button class="btn sm ghost" id="dismiss">Später</button></div>` : ""}
      <div class="page-head"><h1>Guten Tag, ${esc(S.st.user.display || S.st.user.username)}</h1><span class="right"></span>
        <a class="btn" href="#/editor/neu">${ICONS.edit} Neues Etikett</a><a class="btn primary" href="#/drucken">${ICONS.print} Etikett drucken</a></div>
      <div class="grid g4">
        <div class="card kpi"><span>Vorlagen</span><b>${S.st.counts.templates}</b><span>${favs.length} Favoriten</span></div>
        <div class="card kpi"><span>Heute gedruckt</span><b>${S.st.counts.prints_today}</b><span>Etiketten</span></div>
        <div class="card kpi"><span>Druckerprofile</span><b>${S.st.profiles.length}</b><span>Standard: ${esc(defaultProfile().name)}</span></div>
        <div class="card kpi"><span>Version</span><b>${esc(S.st.version)}</b><span>LinLabel</span></div>
      </div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card"><div class="row"><h2 style="margin:0">Druckweg</h2><span class="right"></span><button class="btn sm" id="check-all">Alle prüfen</button></div>
          <p class="muted small">LinLabel versucht die Ausgabewege in dieser Reihenfolge. Fällt einer aus, springt der nächste ein.</p>
          <div id="chain-list" class="stack">${chain.map((t, i) => `
            <div class="row" data-key="${esc(t.key)}"><span class="badge">${i + 1}</span><b>${esc(t.name)}</b>
              <span class="muted small">${esc(typeLabel(t))}</span><span class="right st"><span class="badge">nicht geprüft</span></span></div>`).join("") || '<div class="empty">Kein Druckweg eingerichtet.</div>'}
          </div>
          ${isAdmin() ? '<div style="margin-top:12px"><a class="btn sm" href="#/einstellungen/druckwege">Druckwege einrichten</a></div>' : ""}
        </div>
        <div class="card"><h2>Zuletzt</h2><div id="recent" class="muted small">${isAdmin() ? "Lade…" : "Das Protokoll sehen Administratoren."}</div></div>
      </div>
      <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Favoriten</h2><span class="right"></span><a class="btn sm ghost" href="#/vorlagen">Alle Vorlagen</a></div>
        <div class="tpl-grid" id="favs" style="margin-top:12px"></div></div>`;
    const d = $("#dismiss", v);
    if (d) d.onclick = async () => { await api.post("/api/account/dismiss"); S.st.user.must_change = false; d.closest(".note").remove(); };
    const favWrap = $("#favs", v);
    (favs.length ? favs : S.templates.slice(0, 4)).forEach((t) => favWrap.appendChild(tplCard(t, () => (location.hash = "#/drucken/" + t.id))));
    if (!S.templates.length) favWrap.innerHTML = '<div class="empty">Noch keine Vorlagen.</div>';
    $("#check-all", v).onclick = () => checkChain(v);
    if (isAdmin()) {
      api.get("/api/audit?limit=8").then((j) => {
        $("#recent", v).innerHTML = j.entries.length ? `<table class="t">${j.entries.map((e) => `<tr><td class="muted">${esc(e.ts.slice(5, 16))}</td><td>${e.ok ? "" : '<span class="badge err">Fehler</span> '}${esc(e.area)}: ${esc(e.action)}</td><td class="muted">${esc(e.user)}</td></tr>`).join("")}</table>` : "Noch keine Einträge.";
      }).catch(() => {});
    }
    checkChain(v);
  };
  function typeLabel(t) {
    return { linprint: "LinPrint · " + ((t.data || {}).mode === "server" ? "über den Server" : "aus dem Browser"), browserprint: "Zebra Browser Print (dieser PC)",
      generic: "Druckdienst-URL", raw9100: "TCP 9100 über den Server", download: "Datei herunterladen" }[t.type] || t.type;
  }
  async function checkChain(v) {
    for (const row of $$("#chain-list [data-key]", v)) {
      const t = P.targets("auto").find((x) => x.key === row.dataset.key);
      const st = $(".st", row);
      st.innerHTML = '<span class="badge">prüfe…</span>';
      try { const r = await P.check(t); st.innerHTML = `<span class="badge ok" title="${esc(r.message)}"><span class="dot"></span> bereit</span>`; }
      catch (e) { st.innerHTML = `<span class="badge err" title="${esc(e.message)}"><span class="dot"></span> nicht erreichbar</span>`; }
    }
  }
  function tplCard(t, onClick) {
    const d = document.createElement("div");
    d.className = "tpl";
    d.innerHTML = `<div class="thumb"></div><div class="meta"><b>${t.favorite ? '<span class="star">★</span> ' : ""}${esc(t.name)}</b><span>${esc(t.category || "Ohne Kategorie")} · ${fmt(t.data.width_mm)} × ${fmt(t.data.height_mm)} mm</span></div>`;
    $(".thumb", d).appendChild(thumb(t.data, 180, 96));
    d.onclick = onClick;
    return d;
  }

  /* =====================================================================
   * Drucken (Schnelldruck + Stapeldruck)
   * ===================================================================== */
  const QP = { tid: null, vars: {}, copies: 1, profile: null, output: "auto", printer: "", scale: 100, tab: "single", csv: null, map: {}, startNr: 1, showAll: false };
  PAGES.drucken = async (v, args) => {
    setTitle("Drucken");
    await loadTemplates();
    if (args[0]) QP.tid = +args[0];
    const list = () => S.templates.filter((t) => QP.showAll || t.quick || t.id === QP.tid);
    if (!QP.tid || !S.templates.find((t) => t.id === QP.tid)) QP.tid = (list()[0] || S.templates[0] || {}).id;
    QP.profile = QP.profile || defaultProfile().id;
    v.innerHTML = `
      <div class="page-head"><h1>Drucken</h1><span class="right"></span><a class="btn" id="to-editor">${ICONS.edit} Im Editor öffnen</a></div>
      <div class="qp">
        <div class="card" style="padding:10px"><input type="search" id="q" placeholder="Vorlage suchen…"><label class="chk small muted" style="margin:8px 4px"><input type="checkbox" id="all" ${QP.showAll ? "checked" : ""}> auch Vorlagen ausserhalb des Schnelldrucks</label><div class="tpl-list" id="tl"></div></div>
        <div><div class="preview-stage" id="stage"></div><div class="preview-info" id="pinfo"></div></div>
        <div class="card qp-side"><div class="tabs"><button data-tab="single">Einzeln</button><button data-tab="batch">Stapel (CSV)</button></div><div id="form"></div></div>
      </div>`;
    const renderList = () => {
      const q = $("#q", v).value.toLowerCase();
      const items = list().filter((t) => !q || (t.name + " " + t.category).toLowerCase().includes(q));
      const cats = {};
      items.forEach((t) => (cats[t.category || "Ohne Kategorie"] = cats[t.category || "Ohne Kategorie"] || []).push(t));
      $("#tl", v).innerHTML = Object.entries(cats).map(([c, ts]) => `<div class="cat">${esc(c)}</div>` + ts.map((t) =>
        `<button data-id="${t.id}" class="${t.id === QP.tid ? "active" : ""}">${t.favorite ? '<span class="star">★</span>' : ""}<span>${esc(t.name)}</span><span class="right muted small">${fmt(t.data.width_mm, 0)}×${fmt(t.data.height_mm, 0)}</span></button>`).join("")).join("") || '<div class="empty">Keine Vorlage gefunden.</div>';
    };
    $("#q", v).oninput = renderList;
    $("#all", v).onchange = (e) => { QP.showAll = e.target.checked; renderList(); };
    $("#tl", v).onclick = (e) => { const b = e.target.closest("button[data-id]"); if (b) { location.hash = "#/drucken/" + b.dataset.id; } };
    $("#to-editor", v).onclick = () => { if (QP.tid) location.hash = "#/editor/" + QP.tid; };
    $$(".tabs button", v).forEach((b) => { b.classList.toggle("active", b.dataset.tab === QP.tab); b.onclick = () => { QP.tab = b.dataset.tab; $$(".tabs button", v).forEach((x) => x.classList.toggle("active", x === b)); renderForm(); }; });
    renderList();
    const tpl = () => S.templates.find((t) => t.id === QP.tid);
    if (!tpl()) { $("#form", v).innerHTML = '<div class="empty">Noch keine Vorlage – im Editor eine erstellen.</div>'; return; }

    const drawPreview = () => {
      const t = tpl();
      const prof = profileById(QP.profile);
      const dpi = prof.data.dpi;
      const vars = QP.tab === "batch" && QP.csv && QP.csv.rows.length ? rowVars(QP.csv.rows[0]) : QP.vars;
      const c = R.printCanvas(t.data, dpi, vars, QP.startNr, S.st.user.username);
      const stage = $("#stage", v);
      const cssW = Math.min(stage.clientWidth - 52, t.data.width_mm * 7.5);
      c.style.width = Math.max(120, cssW) + "px";
      stage.innerHTML = ""; stage.appendChild(c);
      const dots = [c.width, c.height];
      const warn = t.data.width_mm > prof.data.max_width_mm + 2 ? `<span class="badge warn">breiter als die Druckbreite (${fmt(prof.data.max_width_mm, 0)} mm)</span>` : "";
      $("#pinfo", v).innerHTML = `<span class="badge acc">${esc(t.name)}</span><span class="badge">${fmt(t.data.width_mm)} × ${fmt(t.data.height_mm)} mm</span>
        <span class="badge">${dpi} dpi · ${dots[0]} × ${dots[1]} Punkte</span>${QP.scale !== 100 ? `<span class="badge warn">Skalierung ${QP.scale} %</span>` : ""}${warn}
        <span class="right"></span><button class="btn sm" id="show-zpl">ZPL anzeigen</button>`;
      $("#show-zpl", v).onclick = () => showZpl(job());
    };
    const rowVars = (row) => { const o = {}; for (const [k, col] of Object.entries(QP.map)) if (col !== "") o[k] = row[+col] ?? ""; return o; };
    const job = () => {
      const t = tpl();
      const j = { template_id: t.id, template_name: t.name, copies: QP.copies, profile_id: QP.profile, scale: QP.scale / 100, start_nr: QP.startNr };
      if (QP.tab === "batch" && QP.csv) j.rows = QP.csv.rows.map(rowVars); else j.vars = QP.vars;
      return j;
    };
    const preview = debounce(drawPreview, 120);

    const renderForm = () => {
      const t = tpl();
      const names = R.templateVars(t.data);
      const usesNr = JSON.stringify(t.data.elements).includes("{{nr}}");
      for (const n of names) if (QP.vars[n] === undefined) QP.vars[n] = "";
      const outOpts = `<option value="auto">Automatisch (${esc(P.targets("auto").map((x) => x.name).join(" → ") || "–")})</option>` +
        S.st.services.filter((s) => s.enabled).map((s) => `<option value="service:${s.id}" ${QP.output === "service:" + s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("") +
        `<option value="download" ${QP.output === "download" ? "selected" : ""}>Nur herunterladen (.zpl)</option>`;
      const common = `
        <div class="fields" style="margin-top:12px">
          <label class="f">Druckerprofil<select id="prof">${profileOptions(QP.profile)}</select></label>
          <label class="f">Kopien<input type="number" id="copies" min="1" max="999" value="${QP.copies}"></label>
          <label class="f">Skalierung (%)<input type="number" id="scale" min="10" max="400" step="5" value="${QP.scale}"></label>
          ${usesNr ? `<label class="f">Startnummer {{nr}}<input type="number" id="startnr" min="0" value="${QP.startNr}"></label>` : "<div></div>"}
          <label class="f full">Ausgabe<select id="output">${outOpts}</select></label>
          <div class="full" id="printer-row"></div>
        </div>
        <div class="row" style="margin-top:14px"><button class="btn primary" id="go" style="flex:1;min-height:42px">${ICONS.print} <span id="go-label">Drucken</span></button><button class="btn" id="dl" title="Als .zpl herunterladen">.zpl</button></div>
        <div id="result" style="margin-top:10px"></div>`;
      let html;
      if (QP.tab === "single") {
        html = names.length ? `<div class="fields">${names.map((n) => {
          const d = (t.data.variables || {})[n] || {};
          return `<label class="f full">${esc(d.label || n)}${d.required ? " *" : ""}<input type="text" data-var="${esc(n)}" value="${esc(QP.vars[n] || "")}" placeholder="${esc(d.default || "")}"></label>`;
        }).join("")}</div>` : '<p class="muted small">Diese Vorlage hat keine Felder zum Ausfüllen.</p>';
      } else {
        html = `<p class="muted small" style="margin-top:0">CSV-Datei wählen oder einfügen (Trennzeichen ; oder , – erste Zeile = Spaltennamen). Daten bleiben nur im Browser.</p>
          <input type="file" id="csvfile" accept=".csv,.txt,text/csv"><textarea id="csvtext" class="mono" style="margin-top:8px" placeholder="name;strasse;plz_ort&#10;Muster Hans;Bahnhofstrasse 1;7000 Chur">${esc(QP.csvText || "")}</textarea>
          <div id="mapping"></div>`;
      }
      $("#form", v).innerHTML = html + common;
      $$("[data-var]", v).forEach((i) => (i.oninput = () => { QP.vars[i.dataset.var] = i.value; preview(); }));
      $("#prof", v).onchange = (e) => { QP.profile = +e.target.value; preview(); };
      $("#copies", v).oninput = (e) => { QP.copies = Math.max(1, Math.min(999, +e.target.value || 1)); updateLabel(); };
      $("#scale", v).oninput = (e) => { QP.scale = Math.max(10, Math.min(400, +e.target.value || 100)); preview(); };
      if ($("#startnr", v)) $("#startnr", v).oninput = (e) => { QP.startNr = +e.target.value || 0; preview(); };
      $("#output", v).onchange = (e) => { QP.output = e.target.value; QP.printer = ""; printerRow(); };
      $("#go", v).onclick = () => doPrint(false);
      $("#dl", v).onclick = () => doPrint(true);
      if (QP.tab === "batch") setupCsv();
      printerRow(); updateLabel();
    };
    const updateLabel = () => {
      const n = QP.tab === "batch" ? (QP.csv ? QP.csv.rows.length : 0) * QP.copies : QP.copies;
      $("#go-label", v).textContent = n > 1 ? `${n} Etiketten drucken` : "Drucken";
    };
    const printerRow = () => {
      const row = $("#printer-row", v);
      const key = QP.output === "auto" ? (P.targets("auto")[0] || {}).key : QP.output;
      const svc = S.st.services.find((s) => "service:" + s.id === key);
      if (!svc || !["linprint", "browserprint"].includes(svc.type)) { row.innerHTML = ""; return; }
      row.innerHTML = `<label class="f">${svc.type === "linprint" ? "Drucker in LinPrint" : "Gerät in Browser Print"}<div class="row" style="flex-wrap:nowrap"><select id="printer"><option value="">${svc.type === "linprint" ? "Standard-Etikettendrucker" : "Standarddrucker"}${(svc.data.printer || svc.data.device) ? " (" + esc(svc.data.printer || svc.data.device) + ")" : ""}</option></select><button class="btn sm" id="load-pr">Laden</button></div></label><div class="small muted" id="pr-msg"></div>`;
      $("#printer", v).onchange = (e) => {
        QP.printer = e.target.value;
        const dpi = +(e.target.selectedOptions[0] || {}).dataset?.dpi;
        if (dpi) {   // Profil passend zur Auflösung des Druckers wählen
          const cur = profileById(QP.profile);
          if (cur.data.dpi !== dpi) {
            const m = S.st.profiles.find((p) => p.data.dpi === dpi && p.data.model === cur.data.model) || S.st.profiles.find((p) => p.data.dpi === dpi);
            if (m) { QP.profile = m.id; $("#prof", v).value = m.id; preview(); toast(`Profil an ${dpi} dpi angepasst: ${m.name}`); }
          }
        }
      };
      $("#load-pr", v).onclick = async () => {
        $("#pr-msg", v).textContent = "Suche Drucker…";
        try {
          const list = svc.type === "linprint" ? (await P.lpPrinters(svc)).printers : (await P.bpDevices()).printers.map((d) => ({ name: d.name, model: d.connection }));
          const sel = $("#printer", v);
          sel.innerHTML = sel.options[0].outerHTML + list.map((p) => `<option value="${esc(p.name)}" data-dpi="${p.dpi || ""}">${esc(p.name)}${p.dpi ? " · " + p.dpi + " dpi" : ""}${p.model ? " · " + esc(p.model) : ""}</option>`).join("");
          $("#pr-msg", v).textContent = `${list.length} Drucker gefunden`;
        } catch (e) { $("#pr-msg", v).textContent = e.message; }
      };
    };
    const setupCsv = () => {
      const t = tpl();
      const names = R.templateVars(t.data);
      const parse = (text) => {
        QP.csvText = text;
        QP.csv = parseCsv(text);
        QP.map = {};
        if (QP.csv) names.forEach((n) => { const i = QP.csv.head.findIndex((h) => h.toLowerCase().trim() === n.toLowerCase()); QP.map[n] = i >= 0 ? String(i) : ""; });
        renderMap(); preview(); updateLabel();
      };
      const renderMap = () => {
        const m = $("#mapping", v);
        if (!QP.csv) { m.innerHTML = ""; return; }
        m.innerHTML = `<div class="note" style="margin:10px 0">${QP.csv.rows.length} Zeilen · ${QP.csv.head.length} Spalten (Trennzeichen „${esc(QP.csv.sep)}“)</div>
          <div class="fields">${names.map((n) => `<label class="f">${esc(((t.data.variables || {})[n] || {}).label || n)}<select data-map="${esc(n)}"><option value="">– leer / Vorgabe –</option>${QP.csv.head.map((h, i) => `<option value="${i}" ${QP.map[n] === String(i) ? "selected" : ""}>${esc(h)}</option>`).join("")}</select></label>`).join("")}</div>
          <div style="overflow:auto;margin-top:10px"><table class="t small"><tr>${QP.csv.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${QP.csv.rows.slice(0, 4).map((r) => `<tr>${QP.csv.head.map((_, i) => `<td>${esc(r[i] ?? "")}</td>`).join("")}</tr>`).join("")}</table></div>`;
        $$("[data-map]", m).forEach((s) => (s.onchange = () => { QP.map[s.dataset.map] = s.value; preview(); }));
      };
      $("#csvtext", v).oninput = debounce((e) => parse(e.target.value), 250);
      $("#csvfile", v).onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        let text = await f.text();
        if (text.includes("�")) text = new TextDecoder("windows-1252").decode(await f.arrayBuffer());   // Excel-CSV (ANSI)
        $("#csvtext", v).value = text; parse(text);
      };
      if (QP.csvText) parse(QP.csvText);
    };
    const doPrint = async (dlOnly) => {
      const t = tpl();
      if (!dlOnly) {
        const missing = R.templateVars(t.data).filter((n) => ((t.data.variables || {})[n] || {}).required && !(QP.vars[n] || ((t.data.variables || {})[n] || {}).default));
        if (QP.tab === "single" && missing.length) { toast("Bitte ausfüllen: " + missing.map((n) => (t.data.variables[n] || {}).label || n).join(", "), "warn"); return; }
        if (QP.tab === "batch" && (!QP.csv || !QP.csv.rows.length)) { toast("Keine CSV-Daten", "warn"); return; }
        const n = QP.tab === "batch" ? QP.csv.rows.length * QP.copies : QP.copies;
        if (n > 50 && !(await confirmDlg(`${n} Etiketten drucken?`, "Drucken"))) return;
      }
      const btn = $("#go", v); btn.disabled = true;
      const res = $("#result", v);
      res.innerHTML = '<div class="note">Wird gesendet…</div>';
      try {
        const r = await P.run(job(), { output: dlOnly ? "download" : QP.output, printer: QP.printer, device: QP.printer });
        res.innerHTML = `<div class="note" style="background:var(--ok-soft)"><b>✓ ${esc(r.labels)} Etikett${r.labels === 1 ? "" : "en"}</b> – ${esc(r.message)} <span class="muted">(${esc(r.via)})</span>${r.fallback ? `<div class="small muted" style="margin-top:4px">Ersatzweg verwendet:<br>${r.errors.map(esc).join("<br>")}</div>` : ""}${(r.warnings || []).map((w) => `<div class="small" style="color:var(--warn)">⚠ ${esc(w)}</div>`).join("")}</div>`;
        toast(`Gedruckt über ${r.via}`, "ok");
      } catch (e) {
        res.innerHTML = `<div class="note err"><b>Nicht gedruckt.</b><div class="small" style="margin-top:4px">${(e.errors || [e.message]).map(esc).join("<br>")}</div><button class="btn sm" id="fallback-dl" style="margin-top:8px">Stattdessen .zpl herunterladen</button></div>`;
        $("#fallback-dl", v).onclick = () => P.run(job(), { output: "download" });
      } finally { btn.disabled = false; }
    };
    renderForm();
    drawPreview();
    window.addEventListener("resize", preview, { once: true });
  };

  function parseCsv(text) {
    text = String(text || "").replace(/^﻿/, "");
    if (!text.trim()) return null;
    const first = text.split(/\r?\n/)[0];
    const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? (first.includes(";") ? ";" : (first.includes("\t") ? "\t" : ",")) : ",";
    const rows = []; let row = [], cur = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some((x) => x !== "")) rows.push(row); row = []; }
      else cur += c;
    }
    row.push(cur); if (row.some((x) => x !== "")) rows.push(row);
    if (!rows.length) return null;
    return { sep: sep === "\t" ? "Tab" : sep, head: rows[0].map((h) => h.trim()), rows: rows.slice(1, 5001) };
  }

  async function showZpl(job) {
    try {
      const r = await api.post("/api/render", job);
      await modal({ title: `ZPL · ${r.labels} Etikett(en) · ${r.dpi} dpi`, wide: true,
        body: `${(r.warnings || []).map((w) => `<div class="note warn" style="margin-bottom:8px">${esc(w)}</div>`).join("")}<pre class="zpl-view mono">${esc(r.zpl.length > 200000 ? r.zpl.slice(0, 200000) + "\n…" : r.zpl)}</pre>`,
        buttons: [{ label: "Kopieren", onClick: async () => { await navigator.clipboard.writeText(r.zpl); toast("ZPL kopiert", "ok"); return false; } },
          { label: "Herunterladen", onClick: () => { P.download(r.zpl, job.template_name); return false; } }, { label: "Schliessen", kind: "primary" }] });
    } catch (e) { toast(e.message, "err"); }
  }

  /* =====================================================================
   * Editor
   * ===================================================================== */
  const PRESETS = [[57, 32], [56, 25], [51, 25], [50, 25], [50, 30], [57, 19], [40, 20], [38, 25], [32, 25], [25, 13], [56, 100]];
  const E = { tpl: null, id: null, name: "", category: "", favorite: false, quick: true, sel: null, zoom: 1.4, grid: true, snap: 0.5,
    view: "design", undo: [], redo: [], dirty: false, profile: null, cursor: null };
  const newTemplate = () => ({ width_mm: 57, height_mm: 32, orientation: 0, variables: {}, elements: [] });
  const snapshot = () => JSON.stringify({ t: E.tpl, n: E.name, c: E.category });
  function pushUndo() { E.undo.push(E._last || snapshot()); if (E.undo.length > 100) E.undo.shift(); E.redo = []; E._last = snapshot(); E.dirty = true; }
  function restore(s) { const o = JSON.parse(s); E.tpl = o.t; E.name = o.n; E.category = o.c; E._last = s; if (E.sel && !selEl()) E.sel = null; E.dirty = true; }
  const selEl = () => E.tpl && E.tpl.elements.find((e) => e.id === E.sel);
  const cleanTpl = (t) => { const c = clone(t); c.elements.forEach((e) => { delete e._dw; delete e._dh; }); return c; };

  PAGES.editor = async (v, args) => {
    setTitle("Editor");
    E.profile = E.profile || defaultProfile().id;
    if (args[0] === "neu") { if (E.dirty && !(await confirmDlg("Ungespeicherte Änderungen verwerfen?", "Verwerfen", true))) { location.hash = "#/editor"; return; } openTemplate(null); history.replaceState(null, "", "#/editor"); }
    else if (args[0] && +args[0] !== E.id) {
      if (E.dirty && !(await confirmDlg("Ungespeicherte Änderungen verwerfen?", "Verwerfen", true))) { location.hash = "#/editor"; return; }
      const j = await api.get("/api/templates/" + args[0]);
      openTemplate(j.template);
    } else if (!E.tpl) openTemplate(null);
    const ins = sessionStorage.getItem("ll_ascii_insert");
    if (ins) {
      sessionStorage.removeItem("ll_ascii_insert");
      const o = JSON.parse(ins), dpi = profileById(E.profile).data.dpi, sc = +o.scale || 1;
      const c = R.asciiCanvas(o.text, o.font || "terminus16", sc, !!o.invert);
      pushUndo();
      addElement({ type: "ascii", text: o.text, font: o.font || "terminus16", scale: sc, invert: !!o.invert, x: 1, y: 1,
        w: +(c.width * 25.4 / dpi).toFixed(2), h: +(c.height * 25.4 / dpi).toFixed(2) });
      if (c.width * 25.4 / dpi > E.tpl.width_mm) toast("Die ASCII-Grafik ist breiter als das Etikett – Vergrösserung oder Schrift verkleinern.", "warn", 6000);
    }

    v.innerHTML = `
      <div class="toolbar">
        <button class="btn sm" id="t-new">Neu</button><button class="btn sm" id="t-open">Öffnen…</button>
        <button class="btn sm primary" id="t-save">Speichern</button><button class="btn sm" id="t-saveas">Speichern unter…</button>
        <span class="sep"></span><button class="btn sm icon" id="t-undo" title="Rückgängig (Strg+Z)">↶</button><button class="btn sm icon" id="t-redo" title="Wiederholen (Strg+Y)">↷</button>
        <span class="sep"></span><button class="btn sm icon" id="z-out">−</button><span class="small mono" id="z-val" style="min-width:42px;text-align:center"></span><button class="btn sm icon" id="z-in">+</button><button class="btn sm" id="z-fit">Einpassen</button>
        <span class="sep"></span><label class="chk small"><input type="checkbox" id="t-grid" ${E.grid ? "checked" : ""}> Raster</label>
        <select id="t-snap" style="width:auto;min-height:28px;padding:2px 6px"><option value="0">Fang aus</option><option value="0.5">Fang 0,5 mm</option><option value="1">Fang 1 mm</option></select>
        <div class="seg" id="t-view"><button data-v="design">Entwurf</button><button data-v="print">Druckpunkte</button></div>
        <select id="t-prof" style="width:auto;min-height:28px;padding:2px 6px">${profileOptions(E.profile)}</select>
        <span class="right"></span><button class="btn sm" id="t-zpl">ZPL</button><button class="btn sm primary" id="t-print">${ICONS.print} Testdruck</button>
      </div>
      <div class="ed">
        <div class="panel"><div class="ph">Einfügen</div>
          <div class="palette" id="palette">
            <button data-add="text">${ICONS.text}Text</button><button data-add="code128">${ICONS.barcode}Barcode</button>
            <button data-add="qr">${ICONS.qr}QR-Code</button><button data-add="datamatrix">${ICONS.dm}DataMatrix</button>
            <button data-add="line">${ICONS.line}Linie</button><button data-add="box">${ICONS.box}Rahmen</button>
            <button data-add="ellipse">${ICONS.ellipse}Ellipse</button><button data-add="ascii">${ICONS.ascii}ASCII</button>
            <button data-add="image">${ICONS.image}Bild</button><button data-add="var">{{…}}<span>Feld</span></button>
          </div>
          <div class="ph">Ebenen</div><div class="layers" id="layers"></div>
        </div>
        <div class="canvas-wrap"><div class="stage" id="stage"><canvas id="cv"></canvas></div><div class="statusbar" id="sbar"></div></div>
        <div class="panel props"><div class="ph" id="props-h"></div><div class="pb" id="props"></div></div>
      </div>
      <input type="file" id="imgfile" accept="image/*" class="hidden">`;
    $("#t-snap", v).value = String(E.snap);
    const cv = $("#cv", v), stage = $("#stage", v);
    const MARGIN = 28;
    const ppm = () => E.zoom * 8;
    const dpr = window.devicePixelRatio || 1;

    function layout() {
      const W = E.tpl.width_mm * ppm() + MARGIN * 2, H = E.tpl.height_mm * ppm() + MARGIN * 2;
      const sw = Math.max(W, stage.clientWidth), sh = Math.max(H, stage.clientHeight);
      cv.width = sw * dpr; cv.height = sh * dpr; cv.style.width = sw + "px"; cv.style.height = sh + "px";
      E.ox = Math.max(MARGIN, (sw - E.tpl.width_mm * ppm()) / 2); E.oy = Math.max(MARGIN, (sh - E.tpl.height_mm * ppm()) / 2);
    }
    function draw() {
      layout();
      const ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      const k = ppm(), t = E.tpl;
      const prof = profileById(E.profile);
      ctx.save(); ctx.translate(E.ox, E.oy);
      ctx.shadowColor = "rgba(0,0,0,.25)"; ctx.shadowBlur = 10; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, t.width_mm * k, t.height_mm * k); ctx.shadowBlur = 0;
      if (E.view === "print") {
        const pc = R.printCanvas(t, prof.data.dpi, sampleVars(t), 1, S.st.user.username);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(pc, 0, 0, t.width_mm * k, t.height_mm * k);
      } else {
        R.drawTemplate(ctx, t, { ppm: k, dpi: prof.data.dpi, vars: {}, mode: "design", nr: 1, user: S.st.user.username });
      }
      if (E.grid) {
        ctx.save();
        for (let x = 0; x <= t.width_mm; x++) { ctx.strokeStyle = x % 5 ? "rgba(14,111,119,.10)" : "rgba(14,111,119,.25)"; ctx.beginPath(); ctx.moveTo(x * k + .5, 0); ctx.lineTo(x * k + .5, t.height_mm * k); ctx.stroke(); }
        for (let y = 0; y <= t.height_mm; y++) { ctx.strokeStyle = y % 5 ? "rgba(14,111,119,.10)" : "rgba(14,111,119,.25)"; ctx.beginPath(); ctx.moveTo(0, y * k + .5); ctx.lineTo(t.width_mm * k, y * k + .5); ctx.stroke(); }
        ctx.restore();
      }
      // Druckbreite des Profils
      if (t.width_mm > prof.data.max_width_mm) {
        ctx.fillStyle = "rgba(192,57,43,.12)"; ctx.fillRect(prof.data.max_width_mm * k, 0, (t.width_mm - prof.data.max_width_mm) * k, t.height_mm * k);
      }
      ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.lineWidth = 1; ctx.strokeRect(-.5, -.5, t.width_mm * k + 1, t.height_mm * k + 1);
      // Auswahl
      for (const el of t.elements) {
        if (el.hidden) continue;
        const b = bbox(el);
        if (el.id === E.sel) {
          ctx.setLineDash([4, 3]); ctx.strokeStyle = "#0e6f77"; ctx.lineWidth = 1.5; ctx.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k); ctx.setLineDash([]);
          if (!el.locked) handles(b).forEach(([hx, hy]) => { ctx.fillStyle = "#fff"; ctx.strokeStyle = "#0e6f77"; ctx.fillRect(hx * k - 4, hy * k - 4, 8, 8); ctx.strokeRect(hx * k - 4, hy * k - 4, 8, 8); });
        } else if (el.id === E.hover) { ctx.strokeStyle = "rgba(14,111,119,.55)"; ctx.lineWidth = 1; ctx.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k); }
      }
      ctx.restore();
      status();
    }
    const bbox = (el) => ({ x: +el.x, y: +el.y, w: Math.max(+el.w || 0, el._dw || 0, 0.8), h: Math.max(el.type === "line" && el.orient === "h" ? Math.max(+el.thickness_mm || .3, .8) : +el.h || 0, el._dh || 0, 0.8) });
    const handles = (b) => [[b.x, b.y], [b.x + b.w / 2, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w, b.y + b.h], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y + b.h / 2]];
    const HDIR = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
    const toMm = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - E.ox) / ppm(), y: (e.clientY - r.top - E.oy) / ppm() }; };
    const snap = (val) => (E.snap ? Math.round(val / E.snap) * E.snap : Math.round(val * 10) / 10);
    function hit(m) {
      const s = selEl();
      if (s && !s.locked) {
        const hs = handles(bbox(s));
        for (let i = 0; i < hs.length; i++) if (Math.abs(hs[i][0] - m.x) * ppm() < 7 && Math.abs(hs[i][1] - m.y) * ppm() < 7) return { el: s, handle: HDIR[i] };
      }
      for (let i = E.tpl.elements.length - 1; i >= 0; i--) {
        const el = E.tpl.elements[i]; if (el.hidden) continue;
        const b = bbox(el), tol = 1.2 / E.zoom;
        if (m.x >= b.x - tol && m.x <= b.x + b.w + tol && m.y >= b.y - tol && m.y <= b.y + b.h + tol) return { el };
      }
      return null;
    }
    let drag = null;
    cv.onpointerdown = (e) => {
      const m = toMm(e), h = hit(m);
      if (!h) { E.sel = null; draw(); renderProps(); renderLayers(); return; }
      E.sel = h.el.id;
      if (!h.el.locked) { drag = { m, el: h.el, orig: clone(h.el), handle: h.handle, moved: false }; cv.setPointerCapture(e.pointerId); }
      draw(); renderProps(); renderLayers();
    };
    cv.onpointermove = (e) => {
      const m = toMm(e);
      E.cursor = m;
      if (!drag) {
        const h = hit(m);
        cv.style.cursor = h ? (h.handle ? h.handle + "-resize" : (h.el.locked ? "default" : "move")) : "default";
        const hv = h ? h.el.id : null;
        if (hv !== E.hover) { E.hover = hv; draw(); } else status();
        return;
      }
      const dx = m.x - drag.m.x, dy = m.y - drag.m.y;
      if (!drag.moved && Math.hypot(dx, dy) * ppm() < 2) return;
      if (!drag.moved) { pushUndo(); drag.moved = true; }
      const el = drag.el, o = drag.orig;
      if (!drag.handle) { el.x = snap(o.x + dx); el.y = snap(o.y + dy); }
      else {
        const hd = drag.handle;
        let x = o.x, y = o.y, w = o.w, hh = o.h;
        if (hd.includes("e")) w = Math.max(1, snap(o.x + o.w + dx) - o.x);
        if (hd.includes("s")) hh = Math.max(0.3, snap(o.y + o.h + dy) - o.y);
        if (hd.includes("w")) { x = Math.min(snap(o.x + dx), o.x + o.w - 1); w = o.x + o.w - x; }
        if (hd.includes("n")) { y = Math.min(snap(o.y + dy), o.y + o.h - .3); hh = o.y + o.h - y; }
        if (el.type === "barcode" && (el.symbology === "qr" || el.symbology === "datamatrix")) { const s = Math.max(w, hh); w = hh = s; }
        Object.assign(el, { x: +x.toFixed(2), y: +y.toFixed(2), w: +w.toFixed(2), h: +hh.toFixed(2) });
      }
      draw(); renderPropsValues();
    };
    cv.onpointerup = () => { if (drag && drag.moved) { E._last = snapshot(); renderProps(); } drag = null; };
    cv.ondblclick = () => { const t = $("#props [data-k=text], #props [data-k=data]"); if (t) { t.focus(); t.select && t.select(); } };
    cv.onpointerleave = () => { E.cursor = null; if (E.hover) { E.hover = null; draw(); } };

    function status() {
      const t = E.tpl, prof = profileById(E.profile), d = prof.data.dpi / 25.4;
      const s = selEl();
      const issues = [];
      for (const el of t.elements) {
        const b = bbox(el);
        if (!el.hidden && (b.x < -0.05 || b.y < -0.05 || b.x + b.w > t.width_mm + 0.05 || b.y + b.h > t.height_mm + 0.05)) issues.push(elLabel(el));
      }
      $("#sbar", v).innerHTML = `<span>${esc(E.name || "Unbenannt")}${E.dirty ? " •" : ""}</span><span>${fmt(t.width_mm)} × ${fmt(t.height_mm)} mm</span><span>${prof.data.dpi} dpi = ${Math.round(t.width_mm * d)} × ${Math.round(t.height_mm * d)} Punkte</span>`
        + (E.cursor ? `<span class="mono">x ${fmt(E.cursor.x)} · y ${fmt(E.cursor.y)} mm</span>` : "")
        + (s ? `<span>Auswahl: ${esc(elLabel(s))}</span>` : "")
        + (issues.length ? `<span style="color:var(--warn)">⚠ ausserhalb des Etiketts: ${esc(issues.join(", "))}</span>` : "");
      $("#z-val", v).textContent = Math.round(E.zoom * 100) + "%";
      $("#t-undo", v).disabled = !E.undo.length; $("#t-redo", v).disabled = !E.redo.length;
    }
    const TYPE_NAMES = { text: "Text", barcode: "Barcode", box: "Rahmen", line: "Linie", ellipse: "Ellipse", ascii: "ASCII", image: "Bild" };
    function elLabel(el) {
      if (el.type === "text") return "Text: " + String(el.text || "").split("\n")[0].slice(0, 24);
      if (el.type === "barcode") return ({ code128: "Code128", code39: "Code39", ean13: "EAN-13", qr: "QR", datamatrix: "DataMatrix" }[el.symbology] || "Barcode") + ": " + String(el.data || "").slice(0, 18);
      if (el.type === "ascii") return "ASCII: " + String(el.text || "").replace(/\s+/g, " ").trim().slice(0, 18);
      return TYPE_NAMES[el.type] || el.type;
    }
    function renderLayers() {
      const L = $("#layers", v);
      L.innerHTML = E.tpl.elements.slice().reverse().map((el) => `<div class="ly ${el.id === E.sel ? "sel" : ""}" data-id="${el.id}"><span>${esc(elLabel(el))}</span>
        <button data-act="hide" title="${el.hidden ? "Einblenden" : "Ausblenden"}">${el.hidden ? "◌" : "●"}</button><button data-act="lock" title="${el.locked ? "Entsperren" : "Sperren"}">${el.locked ? "🔒" : "🔓"}</button></div>`).join("") || '<div class="empty small">Noch leer – links ein Element einfügen.</div>';
      L.onclick = (e) => {
        const row = e.target.closest(".ly"); if (!row) return;
        const el = E.tpl.elements.find((x) => x.id === row.dataset.id);
        const act = e.target.dataset.act;
        if (act === "hide") { pushUndo(); el.hidden = !el.hidden; } else if (act === "lock") { pushUndo(); el.locked = !el.locked; } else E.sel = el.id;
        draw(); renderLayers(); renderProps();
      };
    }

    /* ----- Eigenschaften ----- */
    const num = (k, label, step, extra) => `<label class="f">${label}<input type="number" step="${step || 0.1}" data-k="${k}" data-num="1" ${extra || ""}></label>`;
    const sel = (k, label, opts) => `<label class="f">${label}<select data-k="${k}">${opts.map(([val, l]) => `<option value="${esc(val)}">${esc(l)}</option>`).join("")}</select></label>`;
    const chk = (k, label) => `<label class="chk small"><input type="checkbox" data-k="${k}" data-bool="1"> ${label}</label>`;
    function renderProps() {
      const P_ = $("#props", v), H = $("#props-h", v);
      const el = selEl();
      if (!el) { H.textContent = "Etikett"; P_.innerHTML = labelProps(); bindLabelProps(); return; }
      H.innerHTML = esc(TYPE_NAMES[el.type] || el.type) + '<span class="right"></span>';
      const prof = profileById(E.profile), dpi = prof.data.dpi;
      let html = `<div class="fields">${num("x", "X (mm)")}${num("y", "Y (mm)")}${num("w", "Breite (mm)")}${el.type === "line" && el.orient === "h" ? "<div></div>" : num("h", "Höhe (mm)")}
        ${el.type === "barcode" && el.symbology === "qr" ? "" : sel("rotate", "Drehung", [["0", "0°"], ["90", "90°"], ["180", "180°"], ["270", "270°"]])}</div>`;
      if (el.type === "text") {
        html += `<h4>Text</h4><label class="f">Inhalt<textarea data-k="text" rows="3"></textarea></label>${varButtons()}
          <div class="fields" style="margin-top:8px">${num("size_mm", "Schriftgrösse (mm)", 0.1, 'min="1"')}${num("width_pct", "Breite (%)", 5, 'min="30" max="300"')}
          ${num("lines", "Max. Zeilen (0 = auto)", 1, 'min="0" max="20"')}${sel("align", "Ausrichtung", [["L", "Links"], ["C", "Mitte"], ["R", "Rechts"], ["J", "Blocksatz"]])}</div>
          <div style="margin-top:8px">${chk("invert", "Weiss auf Schwarz")}</div>
          <p class="small muted">Druckerschrift 0 (skalierbar). Die Vorschau ist sehr ähnlich, aber nicht pixelgenau.</p>`;
      } else if (el.type === "barcode") {
        const md = Math.max(1, Math.round((el.module_mm || .25) * dpi / 25.4));
        const two = el.symbology === "qr" || el.symbology === "datamatrix";
        html += `<h4>Barcode</h4><div class="fields">${sel("symbology", "Typ", [["code128", "Code 128"], ["code39", "Code 39"], ["ean13", "EAN-13"], ["qr", "QR-Code"], ["datamatrix", "DataMatrix"]])}
          ${num("module_mm", two ? "Punktgrösse (mm)" : "Modulbreite (mm)", 0.05, 'min="0.05"')}</div>
          <label class="f" style="margin-top:8px">Daten<input type="text" data-k="data"></label>${varButtons()}
          <div class="fields" style="margin-top:8px">${el.symbology === "qr" ? sel("ecc", "Fehlerkorrektur", [["L", "L · 7 %"], ["M", "M · 15 %"], ["Q", "Q · 25 %"], ["H", "H · 30 %"]]) : ""}
          ${!two ? `<div>${chk("hri", "Klartext unter dem Code")}</div>` : ""}</div>
          <p class="small muted">${md} Druckerpunkt(e) pro Modul bei ${dpi} dpi${el._dw ? ` · tatsächlich ${fmt(el._dw)} × ${fmt(el._dh)} mm` : ""}.${two ? " Die Grösse ergibt sich aus Datenmenge × Punktgrösse." : ""}</p>`;
      } else if (el.type === "box" || el.type === "ellipse") {
        html += `<h4>Form</h4><div class="fields">${num("thickness_mm", "Linienstärke (mm)", 0.1, 'min="0.1"')}${el.type === "box" ? num("radius", "Eckenradius (0–8)", 1, 'min="0" max="8"') : "<div></div>"}</div><div style="margin-top:8px">${chk("fill", "Gefüllt")}</div>`;
      } else if (el.type === "line") {
        html += `<h4>Linie</h4><div class="fields">${sel("orient", "Richtung", [["h", "Waagrecht"], ["v", "Senkrecht"], ["d", "Diagonal ↘"], ["u", "Diagonal ↗"]])}${num("thickness_mm", "Stärke (mm)", 0.1, 'min="0.1"')}</div>`;
      } else if (el.type === "ascii") {
        const f = R.FONTS[el.font || "terminus16"];
        const info = [203, 300].map((d) => { const c = R.asciiCanvas(R.subst(el.text, E.tpl, {}, 1, "", true), el.font || "terminus16", R.asciiScale(el, d), !!el.invert); return `${d} dpi: ${fmt(c.width * 25.4 / d)} × ${fmt(c.height * 25.4 / d)} mm`; }).join(" · ");
        html += `<h4>ASCII</h4><label class="f">Text<textarea data-k="text" class="mono" rows="6"></textarea></label>
          <div class="fields" style="margin-top:8px">${sel("font", "Bitmap-Schrift", Object.entries(S.st.fonts))}${sel("scale", "Vergrösserung", [["auto", "Automatisch (Box füllen)"], ...[1, 2, 3, 4, 5, 6, 8].map((n) => [String(n), n + "×"])])}</div>
          <div style="margin-top:8px">${chk("invert", "Weiss auf Schwarz")}</div>
          <p class="small muted">Pixelgenau als Grafik (^GF), Zeichen ${f ? f.w + "×" + f.h : ""} Punkte. Grösse: ${info}.</p>
          <a class="btn sm" href="#/ascii">ASCII-Generator öffnen</a>`;
      } else if (el.type === "image") {
        html += `<h4>Bild</h4><label class="f">Schwelle (Helligkeit)<input type="range" min="20" max="235" data-k="threshold" data-num="1"></label>
          <div class="stack" style="margin-top:8px">${chk("dither", "Rastern (Graustufen als Punktmuster)")}${chk("invert", "Invertieren")}</div>
          <div class="row" style="margin-top:8px"><button class="btn sm" id="img-ratio">Seitenverhältnis</button><button class="btn sm" id="img-replace">Bild ersetzen</button></div>`;
      }
      html += `<h4>Element</h4><div class="row"><button class="btn sm" id="el-dup">Duplizieren</button><button class="btn sm" id="el-up" title="Nach vorne">▲</button><button class="btn sm" id="el-down" title="Nach hinten">▼</button><span class="right"></span><button class="btn sm danger" id="el-del">Löschen</button></div>`;
      P_.innerHTML = html;
      renderPropsValues();
      $$("[data-k]", P_).forEach((inp) => {
        const ev = inp.tagName === "SELECT" || inp.type === "checkbox" || inp.type === "range" ? "change" : "input";
        let started = false;
        inp.addEventListener("focus", () => (started = false));
        inp.addEventListener(ev, () => {
          if (!started || ev === "change") { pushUndo(); started = true; }
          const k = inp.dataset.k;
          let val = inp.dataset.bool ? inp.checked : inp.dataset.num ? (inp.value === "" ? 0 : +inp.value) : inp.value;
          if (k === "rotate") val = +val;
          if (k === "scale" && val !== "auto") val = +val;
          el[k] = val;
          if (k === "symbology") { if (val === "qr" || val === "datamatrix") { el.module_mm = val === "qr" ? 0.75 : 0.5; el.w = el.h = Math.min(el.w, el.h, 22); el.rotate = val === "qr" ? 0 : el.rotate; } else if (el.module_mm > 0.5) el.module_mm = 0.25; renderProps(); }
          if (k === "orient") { if (val === "h") el.h = el.thickness_mm || 0.3; if (val === "v") { el.w = el.thickness_mm || 0.3; el.h = Math.max(el.h, 10); } renderProps(); }
          if (k === "rotate") { const ow = el.w; el.w = el.h; el.h = ow; renderPropsValues(); }
          draw(); renderLayers();
          if (["font", "scale", "invert", "module_mm"].includes(k) && el.type !== "text") renderProps();
        });
      });
      $$("[data-var-insert]", P_).forEach((b) => (b.onclick = () => {
        const ta = $("[data-k=text],[data-k=data]", P_);
        const ins = `{{${b.dataset.varInsert}}}`;
        pushUndo();
        const s = ta.selectionStart ?? ta.value.length;
        ta.value = ta.value.slice(0, s) + ins + ta.value.slice(ta.selectionEnd ?? s);
        el[ta.dataset.k] = ta.value; draw(); renderLayers();
      }));
      $("#el-dup", P_).onclick = duplicate;
      $("#el-del", P_).onclick = removeSel;
      $("#el-up", P_).onclick = () => moveZ(1);
      $("#el-down", P_).onclick = () => moveZ(-1);
      if ($("#img-ratio", P_)) $("#img-ratio", P_).onclick = () => { pushUndo(); el.h = +(el.w * el.image.h / el.image.w).toFixed(2); draw(); renderPropsValues(); };
      if ($("#img-replace", P_)) $("#img-replace", P_).onclick = () => pickImage(el);
    }
    function renderPropsValues() {
      const el = selEl(); if (!el) return;
      $$("#props [data-k]").forEach((inp) => {
        if (document.activeElement === inp && inp.type !== "checkbox") return;
        const val = el[inp.dataset.k];
        if (inp.dataset.bool) inp.checked = !!val;
        else if (inp.dataset.num) inp.value = val === undefined ? "" : +(+val).toFixed(2);
        else inp.value = val === undefined ? (inp.dataset.k === "threshold" ? 128 : "") : val;
      });
      if (el.type === "image" && $("#props [data-k=dither]") && el.dither === undefined) $("#props [data-k=dither]").checked = true;
    }
    function varButtons() {
      const names = [...new Set([...R.templateVars(E.tpl), ...Object.keys(E.tpl.variables || {})])];
      return `<div class="row small" style="gap:4px;margin-top:6px">${names.concat(S.st.builtin_vars.filter((b) => b !== "datum_iso")).map((n) => `<button class="btn sm ghost" style="padding:1px 6px;min-height:22px" data-var-insert="${esc(n)}">{{${esc(n)}}}</button>`).join("")}</div>`;
    }
    function labelProps() {
      const t = E.tpl, names = R.templateVars(t);
      return `<div class="fields"><label class="f full">Name<input type="text" id="lp-name" value="${esc(E.name)}" placeholder="z.B. Adressetikett"></label>
        <label class="f full">Kategorie<input type="text" id="lp-cat" value="${esc(E.category)}" list="cats"><datalist id="cats">${[...new Set(S.templates.map((x) => x.category).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
        <label class="f">Breite (mm)<input type="number" step="0.5" min="5" id="lp-w" value="${t.width_mm}"></label><label class="f">Höhe (mm)<input type="number" step="0.5" min="5" id="lp-h" value="${t.height_mm}"></label>
        <label class="f full">Vorgabe (Zebra ZD410/ZD411)<select id="lp-preset"><option value="">– Grösse wählen –</option>${PRESETS.map(([w, h]) => `<option value="${w}x${h}">${w} × ${h} mm</option>`).join("")}</select></label>
        <label class="f full">Druckrichtung<select id="lp-or"><option value="0">Normal</option><option value="180" ${+t.orientation === 180 ? "selected" : ""}>Um 180° gedreht</option></select></label></div>
        <div class="stack" style="margin-top:10px"><label class="chk small"><input type="checkbox" id="lp-fav" ${E.favorite ? "checked" : ""}> Favorit</label><label class="chk small"><input type="checkbox" id="lp-quick" ${E.quick ? "checked" : ""}> Im Schnelldruck anzeigen</label></div>
        <h4>Felder zum Ausfüllen</h4>
        ${names.length ? names.map((n) => { const d = (t.variables || {})[n] || {}; return `<div class="var-row" data-var="${esc(n)}"><label class="f">{{${esc(n)}}}<input type="text" data-vk="label" value="${esc(d.label || "")}" placeholder="Beschriftung"></label><label class="f">Vorgabe<input type="text" data-vk="default" value="${esc(d.default || "")}"></label><label class="chk small" title="Pflichtfeld"><input type="checkbox" data-vk="required" ${d.required ? "checked" : ""}>Pflicht</label></div>`; }).join("")
          : '<p class="small muted">Felder entstehen automatisch, wenn ein Text {{name}} enthält. Eingebaut: {{datum}}, {{zeit}}, {{jahr}}, {{nr}} (Zähler im Stapeldruck), {{benutzer}}.</p>'}
        ${E.id ? `<h4>Versionen</h4><button class="btn sm" id="lp-versions">Versionsverlauf…</button>` : ""}`;
    }
    function bindLabelProps() {
      const t = E.tpl;
      const on = (id, fn, ev) => { const n = $(id, v); if (n) n.addEventListener(ev || "input", fn); };
      on("#lp-name", (e) => { E.name = e.target.value; E.dirty = true; status(); });
      on("#lp-cat", (e) => { E.category = e.target.value; E.dirty = true; });
      on("#lp-w", (e) => { pushUndo(); t.width_mm = Math.max(5, +e.target.value || 5); draw(); }, "change");
      on("#lp-h", (e) => { pushUndo(); t.height_mm = Math.max(5, +e.target.value || 5); draw(); }, "change");
      on("#lp-preset", (e) => { if (!e.target.value) return; pushUndo(); const [w, h] = e.target.value.split("x").map(Number); t.width_mm = w; t.height_mm = h; draw(); renderProps(); fit(); }, "change");
      on("#lp-or", (e) => { pushUndo(); t.orientation = +e.target.value; draw(); }, "change");
      on("#lp-fav", (e) => { E.favorite = e.target.checked; E.dirty = true; }, "change");
      on("#lp-quick", (e) => { E.quick = e.target.checked; E.dirty = true; }, "change");
      $$(".var-row", v).forEach((row) => $$("[data-vk]", row).forEach((inp) => inp.addEventListener(inp.type === "checkbox" ? "change" : "input", () => {
        t.variables = t.variables || {};
        const d = t.variables[row.dataset.var] = t.variables[row.dataset.var] || {};
        d[inp.dataset.vk] = inp.type === "checkbox" ? inp.checked : inp.value; E.dirty = true;
      })));
      on("#lp-versions", () => versionsDlg(E.id, async () => { const j = await api.get("/api/templates/" + E.id); openTemplate(j.template); draw(); renderLayers(); renderProps(); }), "click");
    }

    /* ----- Aktionen ----- */
    function addElement(o) {
      const t = E.tpl;
      const base = { id: uid(), rotate: 0, x: 3, y: 3 };
      const el = Object.assign(base, o);
      if (el.w === undefined) el.w = Math.min(40, t.width_mm - 6);
      if (el.h === undefined) el.h = 6;
      // in den sichtbaren Bereich legen, leicht versetzt
      const n = t.elements.length % 5;
      el.x = Math.max(0, Math.min(el.x + n * 1.5, t.width_mm - Math.min(el.w, t.width_mm)));
      el.y = Math.max(0, Math.min(el.y + n * 1.5, t.height_mm - Math.min(el.h, t.height_mm)));
      t.elements.push(el); E.sel = el.id; E._last = snapshot();
      return el;
    }
    const ADD = {
      text: () => ({ type: "text", text: "Text", size_mm: 4, align: "L", w: Math.min(40, E.tpl.width_mm - 6), h: 6 }),
      code128: () => ({ type: "barcode", symbology: "code128", data: "123456789", module_mm: 0.25, hri: true, w: 30, h: 12 }),
      qr: () => ({ type: "barcode", symbology: "qr", data: "https://example.ch", module_mm: 0.75, ecc: "M", w: 20, h: 20 }),
      datamatrix: () => ({ type: "barcode", symbology: "datamatrix", data: "ABC-123", module_mm: 0.5, w: 12, h: 12 }),
      line: () => ({ type: "line", orient: "h", thickness_mm: 0.3, w: Math.min(40, E.tpl.width_mm - 6), h: 0.3 }),
      box: () => ({ type: "box", thickness_mm: 0.4, radius: 0, w: 30, h: 14 }),
      ellipse: () => ({ type: "ellipse", thickness_mm: 0.4, w: 20, h: 12 }),
      ascii: () => ({ type: "ascii", text: "[ LinLabel ]", font: "terminus16b", scale: "auto", w: 40, h: 8 }),
      var: () => ({ type: "text", text: "{{feld}}", size_mm: 4, align: "L", w: Math.min(40, E.tpl.width_mm - 6), h: 6 }),
    };
    $("#palette", v).onclick = (e) => {
      const b = e.target.closest("[data-add]"); if (!b) return;
      if (b.dataset.add === "image") { pickImage(null); return; }
      pushUndo(); addElement(ADD[b.dataset.add]()); draw(); renderLayers(); renderProps();
    };
    function pickImage(target) {
      const f = $("#imgfile", v);
      f.value = "";
      f.onchange = async () => {
        const file = f.files[0]; if (!file) return;
        try {
          const img = await loadImage(file);
          pushUndo();
          if (target) { target.image = img; target.h = +(target.w * img.h / img.w).toFixed(2); }
          else { const w = Math.min(25, E.tpl.width_mm - 6); addElement({ type: "image", image: img, w, h: +(w * img.h / img.w).toFixed(2), threshold: 128, dither: true }); }
          draw(); renderLayers(); renderProps();
        } catch (e) { toast(e.message, "err"); }
      };
      f.click();
    }
    function duplicate() { const el = selEl(); if (!el) return; pushUndo(); const c = clone(el); c.id = uid(); c.x += 2; c.y += 2; E.tpl.elements.push(c); E.sel = c.id; E._last = snapshot(); draw(); renderLayers(); renderProps(); }
    function removeSel() { const el = selEl(); if (!el) return; pushUndo(); E.tpl.elements = E.tpl.elements.filter((x) => x !== el); E.sel = null; E._last = snapshot(); draw(); renderLayers(); renderProps(); }
    function moveZ(d) { const a = E.tpl.elements, i = a.indexOf(selEl()); const j = i + d; if (i < 0 || j < 0 || j >= a.length) return; pushUndo(); [a[i], a[j]] = [a[j], a[i]]; E._last = snapshot(); draw(); renderLayers(); }
    function undo() { if (!E.undo.length) return; E.redo.push(snapshot()); restore(E.undo.pop()); draw(); renderLayers(); renderProps(); }
    function redo() { if (!E.redo.length) return; E.undo.push(snapshot()); restore(E.redo.pop()); draw(); renderLayers(); renderProps(); }
    function fit() { E.zoom = Math.max(0.4, Math.min(6, Math.min((stage.clientWidth - 80) / (E.tpl.width_mm * 8), (stage.clientHeight - 80) / (E.tpl.height_mm * 8)))); draw(); }
    async function save(asNew) {
      let name = E.name.trim();
      if (asNew || !name) {
        const body = document.createElement("div");
        body.innerHTML = `<label class="f">Name<input type="text" id="sv-name" value="${esc(asNew ? (name ? name + " (Kopie)" : "") : name)}"></label><label class="f" style="margin-top:10px">Kategorie<input type="text" id="sv-cat" value="${esc(E.category)}"></label>`;
        const r = await modal({ title: asNew ? "Speichern unter" : "Vorlage speichern", body,
          buttons: [{ label: "Abbrechen", value: null }, { label: "Speichern", kind: "primary", onClick: (bg) => ({ n: $("#sv-name", bg).value.trim(), c: $("#sv-cat", bg).value.trim() }) }] });
        if (!r || !r.n) return false;
        name = r.n; E.category = r.c;
      }
      const vars = {};
      for (const n of R.templateVars(E.tpl)) if ((E.tpl.variables || {})[n]) vars[n] = E.tpl.variables[n];
      E.tpl.variables = vars;
      try {
        const j = await api.post("/api/templates", { id: asNew ? null : E.id, name, category: E.category, favorite: E.favorite, quick: E.quick, data: cleanTpl(E.tpl) });
        E.id = j.template.id; E.name = name; E.dirty = false;
        history.replaceState(null, "", "#/editor/" + E.id); S.lastHash = location.hash;
        toast(`„${name}“ gespeichert (Version ${j.template.version})`, "ok");
        loadTemplates(); status(); renderProps();
        return true;
      } catch (e) { toast(e.message, "err"); return false; }
    }
    function draftJob() { return { template: cleanTpl(E.tpl), template_name: E.name || "Entwurf", vars: sampleVarsForPrint(E.tpl), copies: 1, profile_id: E.profile }; }
    function sampleVarsForPrint(t) { const o = {}; for (const n of R.templateVars(t)) { const d = (t.variables || {})[n] || {}; o[n] = d.default || ""; } return o; }

    $("#t-new", v).onclick = async () => { if (E.dirty && !(await confirmDlg("Ungespeicherte Änderungen verwerfen?", "Verwerfen", true))) return; openTemplate(null); history.replaceState(null, "", "#/editor"); draw(); renderLayers(); renderProps(); fit(); };
    $("#t-open", v).onclick = async () => {
      await loadTemplates();
      const body = document.createElement("div");
      body.className = "tpl-grid";
      const r = modal({ title: "Vorlage öffnen", body, wide: true, buttons: [{ label: "Abbrechen", value: null }] });
      S.templates.forEach((t) => body.appendChild(tplCard(t, async () => {
        document.querySelector(".modal-bg").remove();
        location.hash = "#/editor/" + t.id;
      })));
      await r;
    };
    $("#t-save", v).onclick = () => save(false);
    $("#t-saveas", v).onclick = () => save(true);
    $("#t-undo", v).onclick = undo; $("#t-redo", v).onclick = redo;
    $("#z-in", v).onclick = () => { E.zoom = Math.min(6, E.zoom * 1.25); draw(); };
    $("#z-out", v).onclick = () => { E.zoom = Math.max(0.4, E.zoom / 1.25); draw(); };
    $("#z-fit", v).onclick = fit;
    $("#t-grid", v).onchange = (e) => { E.grid = e.target.checked; draw(); };
    $("#t-snap", v).onchange = (e) => { E.snap = +e.target.value; };
    $("#t-prof", v).onchange = (e) => { E.profile = +e.target.value; draw(); renderProps(); };
    $$("#t-view button", v).forEach((b) => { b.classList.toggle("active", b.dataset.v === E.view); b.onclick = () => { E.view = b.dataset.v; $$("#t-view button", v).forEach((x) => x.classList.toggle("active", x === b)); stage.classList.toggle("print", E.view === "print"); draw(); }; });
    $("#t-zpl", v).onclick = () => showZpl(draftJob());
    $("#t-print", v).onclick = () => quickPrintDlg(draftJob());
    stage.addEventListener("wheel", (e) => { if (!e.ctrlKey) return; e.preventDefault(); E.zoom = Math.max(0.4, Math.min(6, E.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); draw(); }, { passive: false });

    const onKey = (e) => {
      if (!document.body.contains(cv)) { document.removeEventListener("keydown", onKey); return; }
      if (document.querySelector(".modal-bg")) return;
      const inField = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(false); return; }
      if (inField) return;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicate(); return; }
      const el = selEl(); if (!el) return;
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSel(); return; }
      if (e.key === "Escape") { E.sel = null; draw(); renderProps(); renderLayers(); return; }
      const st = e.shiftKey ? 1 : 0.1;
      const mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
      if (mv && !el.locked) { e.preventDefault(); pushUndo(); el.x = +(el.x + mv[0]).toFixed(2); el.y = +(el.y + mv[1]).toFixed(2); E._last = snapshot(); draw(); renderPropsValues(); }
    };
    document.addEventListener("keydown", onKey);
    leaveGuard = async () => !E.dirty || confirmDlg("Ungespeicherte Änderungen im Editor. Trotzdem wechseln? (Die Änderungen bleiben bis zum Neuladen erhalten.)", "Wechseln");
    stage.classList.toggle("print", E.view === "print");
    const ro = new ResizeObserver(() => { if (document.body.contains(cv)) draw(); else ro.disconnect(); });
    ro.observe(stage);
    renderLayers(); renderProps();
    if (!E._fitted) { E._fitted = true; fit(); } else draw();
  };
  function openTemplate(t) {
    E.tpl = t ? clone(t.data) : newTemplate();
    E.tpl.elements.forEach((e) => { if (!e.id) e.id = uid(); });
    E.id = t ? t.id : null; E.name = t ? t.name : ""; E.category = t ? t.category : ""; E.favorite = t ? !!t.favorite : false; E.quick = t ? !!t.quick : true;
    E.sel = null; E.undo = []; E.redo = []; E.dirty = false; E._last = snapshot(); E._fitted = false;
  }
  async function loadImage(file) {
    if (file.size > 15e6) throw new Error("Bild zu gross (max. 15 MB)");
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Bild kann nicht gelesen werden")); i.src = url; });
      const k = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      let bin = "";
      for (let i = 0; i < w * h; i++) bin += String.fromCharCode(Math.round(d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11));
      return { w, h, gray: btoa(bin) };
    } finally { URL.revokeObjectURL(url); }
  }
  async function quickPrintDlg(job) {
    const outs = `<option value="auto">Automatisch (${esc(P.targets("auto").map((x) => x.name).join(" → "))})</option>` + S.st.services.filter((s) => s.enabled).map((s) => `<option value="service:${s.id}">${esc(s.name)}</option>`).join("") + '<option value="download">Herunterladen (.zpl)</option>';
    const names = R.templateVars(job.template);
    const body = document.createElement("div");
    body.innerHTML = `${names.length ? `<div class="fields">${names.map((n) => `<label class="f">${esc(((job.template.variables || {})[n] || {}).label || n)}<input type="text" data-v="${esc(n)}" value="${esc(job.vars[n] || "")}"></label>`).join("")}</div>` : ""}
      <div class="fields" style="margin-top:10px"><label class="f">Profil<select id="qd-prof">${profileOptions(job.profile_id)}</select></label><label class="f">Kopien<input type="number" id="qd-copies" min="1" max="999" value="1"></label><label class="f full">Ausgabe<select id="qd-out">${outs}</select></label></div><div id="qd-res" style="margin-top:10px"></div>`;
    await modal({ title: "Testdruck: " + job.template_name, body, buttons: [{ label: "Schliessen", value: null }, { label: "Drucken", kind: "primary", onClick: async (bg) => {
      $$("[data-v]", bg).forEach((i) => (job.vars[i.dataset.v] = i.value));
      job.profile_id = +$("#qd-prof", bg).value; job.copies = +$("#qd-copies", bg).value || 1;
      try { const r = await P.run(job, { output: $("#qd-out", bg).value }); $("#qd-res", bg).innerHTML = `<div class="note" style="background:var(--ok-soft)">✓ ${esc(r.message)} (${esc(r.via)})</div>`; }
      catch (e) { $("#qd-res", bg).innerHTML = `<div class="note err">${(e.errors || [e.message]).map(esc).join("<br>")}</div>`; }
      return false;
    } }] });
  }
  async function versionsDlg(id, after) {
    const j = await api.get(`/api/templates/${id}/versions`);
    const body = document.createElement("div");
    body.innerHTML = j.versions.length ? `<table class="t"><tr><th>Version</th><th>Gespeichert</th><th>von</th><th></th></tr>${j.versions.map((x) => `<tr><td>${x.version}</td><td>${esc(x.created)}</td><td>${esc(x.user)}</td><td><button class="btn sm" data-ver="${x.version}">Wiederherstellen</button></td></tr>`).join("")}</table>` : '<div class="empty">Noch keine älteren Versionen.</div>';
    const p = modal({ title: "Versionsverlauf", body });
    body.onclick = async (e) => {
      const b = e.target.closest("[data-ver]"); if (!b) return;
      try { await api.post(`/api/templates/${id}/restore`, { version: +b.dataset.ver }); toast(`Version ${b.dataset.ver} wiederhergestellt`, "ok"); document.querySelector(".modal-bg").remove(); if (after) after(); }
      catch (er) { toast(er.message, "err"); }
    };
    return p;
  }

  /* =====================================================================
   * ASCII-Generator
   * ===================================================================== */
  const AG = { mode: "figlet", text: "LinLabel", font: "standard", width: 0, style: "single", frame: "", align: "C", bfont: "terminus16", scale: "1", invert: false, out: "" };
  PAGES.ascii = async (v) => {
    setTitle("ASCII-Generator");
    const IDEAS = [
      { l: "FRAGIL", o: { mode: "figlet", text: "FRAGIL", font: "big", frame: "" } },
      { l: "Kühl lagern", o: { mode: "box", text: "KÜHL LAGERN\n2 – 8 °C", style: "double", align: "C" } },
      { l: "Trenner Labor", o: { mode: "separator", text: "Labor", style: "dot", width: 30 } },
      { l: "EILT-Badge", o: { mode: "badge", text: "EILT", style: "diamonds", frame: "double" } },
      { l: "Retro-Logo", o: { mode: "figlet", text: "LinLabel", font: "small", frame: "round" } },
      { l: "Schatten", o: { mode: "figlet", text: "Praxis", font: "shadow", frame: "" } },
    ];
    const styleOpts = () => {
      if (AG.mode === "box") return [["single", "Einfach ┌─┐"], ["double", "Doppelt ╔═╗"], ["round", "Rund ╭─╮"], ["bold", "Fett ┏━┓"], ["ascii", "ASCII +-+"], ["stars", "Sterne ***"], ["hash", "Raute ###"]];
      if (AG.mode === "separator") return [["single", "──────"], ["double", "══════"], ["bold", "━━━━━━"], ["dash", "------"], ["equal", "======"], ["star", "******"], ["tilde", "~~~~~~"], ["dot", "••••••"], ["wave", "~-~-~-"], ["zigzag", "/\\/\\/\\"], ["arrows", "<><><>"], ["block", "██████"], ["shade", "░▒▓▒░▒"]];
      if (AG.mode === "badge") return [["brackets", "[ TEXT ]"], ["angle", "<< TEXT >>"], ["stars", "* TEXT *"], ["diamonds", "♦ TEXT ♦"], ["arrows", "→ TEXT ←"], ["blocks", "▌TEXT▐"], ["dots", "• TEXT •"], ["hash", "## TEXT ##"]];
      return [];
    };
    v.innerHTML = `<div class="page-head"><h1>ASCII-Generator</h1><span class="muted">Schriftzüge, Rahmen, Trennlinien und Badges – pixelgenau aufs Etikett</span></div>
      <div class="grid g2">
        <div class="card"><div class="seg" id="ag-mode"><button data-m="figlet">FIGlet-Schrift</button><button data-m="box">Rahmen</button><button data-m="separator">Trennlinie</button><button data-m="badge">Badge</button></div>
          <div class="fields" style="margin-top:14px" id="ag-fields"></div>
          <h3 style="margin-top:18px">Ideen</h3><div class="row" id="ag-ideas">${IDEAS.map((x, i) => `<button class="btn sm" data-i="${i}">${esc(x.l)}</button>`).join("")}</div></div>
        <div class="card"><div class="row"><h2 style="margin:0">Ergebnis</h2><span class="muted small" id="ag-size"></span><span class="right"></span><button class="btn sm" id="ag-copy">Kopieren</button><button class="btn sm primary" id="ag-insert">In den Editor einfügen</button></div>
          <pre class="ascii-out" id="ag-out" style="margin-top:10px"></pre></div>
      </div>
      <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">So kommt es aufs Etikett</h2><span class="right"></span>
        <label class="f" style="width:190px">Bitmap-Schrift<select id="ag-bfont">${Object.entries(S.st.fonts).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
        <label class="f" style="width:120px">Vergrösserung<select id="ag-scale">${[1, 2, 3, 4].map((n) => `<option value="${n}">${n}×</option>`).join("")}</select></label>
        <label class="chk small" style="margin-top:18px"><input type="checkbox" id="ag-inv"> Weiss auf Schwarz</label></div>
        <div class="preview-stage" style="margin-top:12px;min-height:160px" id="ag-stage"></div><div class="preview-info" id="ag-info"></div></div>`;
    const fields = () => {
      const f = $("#ag-fields", v);
      const so = styleOpts();
      f.innerHTML = `<label class="f full">Text${AG.mode === "box" ? `<textarea id="ag-text" rows="3">${esc(AG.text)}</textarea>` : `<input type="text" id="ag-text" value="${esc(AG.text)}">`}</label>
        ${AG.mode === "figlet" ? `<label class="f">Schrift<select id="ag-font">${S.st.figlet.map((n) => `<option ${n === AG.font ? "selected" : ""}>${n}</option>`).join("")}</select></label>` : ""}
        ${so.length ? `<label class="f">Stil<select id="ag-style">${so.map(([k, l]) => `<option value="${k}" ${k === AG.style ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>` : ""}
        ${AG.mode !== "badge" ? `<label class="f">Breite (Zeichen, 0 = auto)<input type="number" id="ag-width" min="0" max="120" value="${AG.width}"></label>` : ""}
        ${AG.mode === "box" ? `<label class="f">Ausrichtung<select id="ag-align"><option value="L">Links</option><option value="C" ${AG.align === "C" ? "selected" : ""}>Mitte</option><option value="R" ${AG.align === "R" ? "selected" : ""}>Rechts</option></select></label>` : ""}
        ${AG.mode === "figlet" || AG.mode === "badge" ? `<label class="f">Rahmen<select id="ag-frame"><option value="">ohne</option>${[["single", "Einfach"], ["double", "Doppelt"], ["round", "Rund"], ["bold", "Fett"], ["ascii", "ASCII"]].map(([k, l]) => `<option value="${k}" ${AG.frame === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}`;
      $$("#ag-mode button", v).forEach((b) => b.classList.toggle("active", b.dataset.m === AG.mode));
      const bind = (id, key, num) => { const n = $(id, v); if (n) n.oninput = n.onchange = () => { AG[key] = num ? +n.value || 0 : n.value; gen(); }; };
      bind("#ag-text", "text"); bind("#ag-font", "font"); bind("#ag-style", "style"); bind("#ag-width", "width", true); bind("#ag-align", "align"); bind("#ag-frame", "frame");
    };
    const genNow = async () => {
      try {
        const j = await api.post("/api/ascii", { mode: AG.mode, text: AG.text, font: AG.font, width: AG.width, style: AG.style, frame: AG.frame, align: AG.align });
        AG.out = j.text;
        $("#ag-out", v).textContent = j.text || " ";
        $("#ag-size", v).textContent = `${j.cols} × ${j.rows} Zeichen`;
        bitmap();
      } catch (e) { toast(e.message, "err"); }
    };
    const gen = debounce(genNow, 180);
    const bitmap = () => {
      const sc = +AG.scale || 1;
      const c = R.asciiCanvas(AG.out || " ", AG.bfont, sc, AG.invert);
      const disp = document.createElement("canvas");
      const k = Math.max(1, Math.min(4, Math.floor(900 / c.width)));
      disp.width = c.width * k; disp.height = c.height * k;
      const ctx = disp.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, disp.width, disp.height); ctx.imageSmoothingEnabled = false; ctx.drawImage(c, 0, 0, disp.width, disp.height);
      const st = $("#ag-stage", v); st.innerHTML = ""; st.appendChild(disp);
      $("#ag-info", v).innerHTML = [203, 300].map((d) => `<span class="badge ${c.width * 25.4 / d > 56 ? "warn" : ""}">${d} dpi: ${fmt(c.width * 25.4 / d)} × ${fmt(c.height * 25.4 / d)} mm</span>`).join("") + `<span class="badge">${c.width} × ${c.height} Druckerpunkte</span>${c.width * 25.4 / 203 > 56 ? '<span class="badge warn">breiter als 56 mm Druckbreite (ZD410/ZD411) – kleinere Schrift oder Breite wählen</span>' : ""}`;
    };
    $("#ag-mode", v).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; AG.mode = b.dataset.m; AG.style = (styleOpts()[0] || [""])[0]; fields(); gen(); };
    $("#ag-ideas", v).onclick = (e) => { const b = e.target.closest("[data-i]"); if (!b) return; Object.assign(AG, { width: 0, frame: "", align: "C" }, IDEAS[+b.dataset.i].o); fields(); genNow(); };
    $("#ag-bfont", v).value = AG.bfont; $("#ag-scale", v).value = AG.scale === "auto" ? "1" : AG.scale; $("#ag-inv", v).checked = AG.invert;
    $("#ag-bfont", v).onchange = (e) => { AG.bfont = e.target.value; bitmap(); };
    $("#ag-scale", v).onchange = (e) => { AG.scale = e.target.value; bitmap(); };
    $("#ag-inv", v).onchange = (e) => { AG.invert = e.target.checked; bitmap(); };
    $("#ag-copy", v).onclick = async () => { try { await navigator.clipboard.writeText(AG.out); toast("Kopiert", "ok"); } catch (e) { toast("Kopieren nicht möglich", "warn"); } };
    $("#ag-insert", v).onclick = () => { sessionStorage.setItem("ll_ascii_insert", JSON.stringify({ text: AG.out, font: AG.bfont, scale: +AG.scale || 1, invert: AG.invert })); location.hash = "#/editor"; };
    fields(); genNow();
  };

  /* =====================================================================
   * Vorlagen
   * ===================================================================== */
  PAGES.vorlagen = async (v) => {
    setTitle("Vorlagen");
    await loadTemplates();
    const sel = new Set();
    v.innerHTML = `<div class="page-head"><h1>Vorlagen</h1><span class="right"></span>
        <label class="btn">Importieren<input type="file" id="imp" accept=".json,application/json" class="hidden"></label>
        <button class="btn" id="exp">Exportieren</button><a class="btn primary" href="#/editor/neu">+ Neue Vorlage</a></div>
      <div class="card"><div class="row" style="margin-bottom:10px"><input type="search" id="q" placeholder="Suchen…" style="max-width:320px"><select id="cat" style="max-width:220px"><option value="">Alle Kategorien</option>${[...new Set(S.templates.map((t) => t.category).filter(Boolean))].map((c) => `<option>${esc(c)}</option>`).join("")}</select><span class="muted small right" id="cnt"></span></div>
      <div style="overflow:auto"><table class="t" id="tbl"></table></div></div>`;
    const render = () => {
      const q = $("#q", v).value.toLowerCase(), cat = $("#cat", v).value;
      const items = S.templates.filter((t) => (!q || (t.name + " " + t.category).toLowerCase().includes(q)) && (!cat || t.category === cat));
      $("#cnt", v).textContent = `${items.length} Vorlage(n)${sel.size ? ` · ${sel.size} ausgewählt` : ""}`;
      $("#tbl", v).innerHTML = `<tr><th style="width:28px"><input type="checkbox" id="all"></th><th>Vorschau</th><th>Name</th><th>Kategorie</th><th>Grösse</th><th>Version</th><th>Geändert</th><th></th></tr>` +
        items.map((t) => `<tr data-id="${t.id}"><td><input type="checkbox" data-sel="${t.id}" ${sel.has(t.id) ? "checked" : ""}></td><td class="th"></td>
          <td><button class="btn ghost sm" data-act="fav" title="Favorit">${t.favorite ? '<span class="star">★</span>' : '<span class="muted">☆</span>'}</button> <b>${esc(t.name)}</b>${t.quick ? "" : ' <span class="badge">nicht im Schnelldruck</span>'}</td>
          <td>${esc(t.category || "–")}</td><td>${fmt(t.data.width_mm)} × ${fmt(t.data.height_mm)} mm</td><td>${t.version}</td><td class="small muted">${esc((t.updated || "").slice(0, 16))}<br>${esc(t.updated_by || "")}</td>
          <td style="white-space:nowrap"><a class="btn sm" href="#/drucken/${t.id}">Drucken</a> <a class="btn sm" href="#/editor/${t.id}">Bearbeiten</a> <button class="btn sm" data-act="dup">Duplizieren</button> <button class="btn sm" data-act="ver">Versionen</button> <button class="btn sm danger" data-act="del">Löschen</button></td></tr>`).join("");
      $$("tr[data-id]", v).forEach((tr) => { const t = S.templates.find((x) => x.id === +tr.dataset.id); $(".th", tr).appendChild(thumb(t.data, 90, 44)); });
      if (!items.length) $("#tbl", v).innerHTML += '<tr><td colspan="8" class="empty">Keine Vorlagen gefunden.</td></tr>';
      $("#all", v).onchange = (e) => { items.forEach((t) => (e.target.checked ? sel.add(t.id) : sel.delete(t.id))); render(); };
    };
    $("#q", v).oninput = render; $("#cat", v).onchange = render;
    $("#tbl", v).onclick = async (e) => {
      const cb = e.target.closest("[data-sel]");
      if (cb) { cb.checked ? sel.add(+cb.dataset.sel) : sel.delete(+cb.dataset.sel); $("#cnt", v).textContent = `${sel.size} ausgewählt`; return; }
      const b = e.target.closest("[data-act]"); if (!b) return;
      const id = +b.closest("tr").dataset.id, t = S.templates.find((x) => x.id === id);
      try {
        if (b.dataset.act === "fav") await api.post(`/api/templates/${id}/favorite`);
        if (b.dataset.act === "dup") { await api.post(`/api/templates/${id}/duplicate`); toast("Dupliziert", "ok"); }
        if (b.dataset.act === "ver") { await versionsDlg(id); }
        if (b.dataset.act === "del") { if (!(await confirmDlg(`Vorlage „${t.name}“ löschen? Alle Versionen gehen verloren.`, "Löschen", true))) return; await api.post(`/api/templates/${id}/delete`); toast("Gelöscht", "ok"); if (E.id === id) { E.id = null; E.dirty = true; } }
        await loadTemplates(); render();
      } catch (er) { toast(er.message, "err"); }
    };
    $("#exp", v).onclick = () => { const ids = [...sel].join(","); location.href = "/api/export" + (ids ? "?ids=" + ids : ""); };
    $("#imp", v).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (data.format !== "linlabel-templates") throw new Error("Keine LinLabel-Exportdatei");
        let cfg = false;
        if ((data.profiles || data.services) && isAdmin()) cfg = await confirmDlg(`Die Datei enthält auch ${(data.profiles || []).length} Druckerprofile und ${(data.services || []).length} Druckwege. Diese ebenfalls importieren?`, "Mit importieren");
        const r = await api.post("/api/import", Object.assign({}, data, { import_config: cfg }));
        toast(`${r.imported} Vorlage(n) importiert${r.config ? `, ${r.config} Einstellungen` : ""}`, "ok");
        await refreshState(); await loadTemplates(); render();
      } catch (er) { toast("Import fehlgeschlagen: " + er.message, "err"); }
      e.target.value = "";
    };
    render();
  };

  /* =====================================================================
   * Einstellungen (Administratoren)
   * ===================================================================== */
  PAGES.einstellungen = async (v, args) => {
    setTitle("Einstellungen");
    if (!isAdmin()) { v.innerHTML = '<div class="note warn">Nur für Administratoren.</div>'; return; }
    await refreshState();
    const tab = args[0] || "druckwege";
    const TABS = [["druckwege", "Druckwege"], ["profile", "Druckerprofile"], ["benutzer", "Benutzer"], ["allgemein", "Allgemein"], ["system", "System"]];
    v.innerHTML = `<div class="page-head"><h1>Einstellungen</h1></div><div class="tabs">${TABS.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? "active" : ""}">${l}</button>`).join("")}</div><div id="tab"></div>`;
    $$(".tabs button", v).forEach((b) => (b.onclick = () => (location.hash = "#/einstellungen/" + b.dataset.t)));
    const T = $("#tab", v);
    if (tab === "druckwege") return settingsServices(T);
    if (tab === "profile") return settingsProfiles(T);
    if (tab === "benutzer") return settingsUsers(T);
    if (tab === "allgemein") return settingsGeneral(T);
    if (tab === "system") return settingsSystem(T);
  };

  function settingsServices(T) {
    const st = S.st;
    const chainNames = (k) => (k === "download" ? "Download (.zpl)" : (st.services.find((s) => "service:" + s.id === k) || {}).name || k);
    T.innerHTML = `<div class="grid g2">
      <div class="card"><h2>Reihenfolge (Fallback)</h2><p class="muted small">Beim Drucken mit „Automatisch“ wird der erste Weg versucht, bei einem Fehler der nächste – wie im Befundportal: Druckdienst-URL oder Browser Print.</p>
        <div id="chain" class="stack"></div><div class="row" style="margin-top:12px"><select id="chain-add" style="max-width:260px"></select><button class="btn sm" id="chain-add-btn">Hinzufügen</button></div></div>
      <div class="card"><h2>So drucken die Arbeitsplätze</h2><ul class="small" style="padding-left:18px;margin:0">
        <li><b>LinPrint aus dem Browser</b> (empfohlen): Der Browser des PCs schickt das ZPL direkt an <code>https://&lt;pi&gt;:33599/printZPL</code>. Das HTTPS-Zertifikat von LinPrint muss im Browser einmal akzeptiert sein (Adresse öffnen → „Trotzdem fortfahren“).</li>
        <li><b>LinPrint über den Server</b>: LinLabel sendet selbst – nur wenn der LinLabel-Server LinPrint erreicht.</li>
        <li><b>Zebra Browser Print</b>: muss auf jedem PC installiert sein; beim ersten Druck die Anfrage von LinLabel in Browser Print erlauben.</li>
        <li><b>Download</b> funktioniert immer (z.B. für den Zebra Setup Utilities oder als Notlösung).</li></ul></div></div>
      <div class="card"><div class="row"><h2 style="margin:0">Druckdienste</h2><span class="right"></span>
        <select id="new-type" style="width:auto"><option value="linprint">LinPrint</option><option value="browserprint">Zebra Browser Print</option><option value="generic">Druckdienst (URL)</option><option value="raw9100">Direkt (TCP 9100)</option></select><button class="btn primary sm" id="new-svc">+ Hinzufügen</button></div>
        <table class="t" style="margin-top:10px" id="svc"></table></div>`;
    const renderChain = () => {
      $("#chain", T).innerHTML = st.chain.map((k, i) => `<div class="row" data-i="${i}"><span class="badge">${i + 1}</span><b>${esc(chainNames(k))}</b><span class="right"></span><button class="btn sm" data-a="up" ${i ? "" : "disabled"}>▲</button><button class="btn sm" data-a="down" ${i < st.chain.length - 1 ? "" : "disabled"}>▼</button><button class="btn sm danger" data-a="rm" ${st.chain.length > 1 ? "" : "disabled"}>Entfernen</button></div>`).join("");
      const avail = st.services.filter((s) => s.enabled && !st.chain.includes("service:" + s.id)).map((s) => ["service:" + s.id, s.name]);
      if (!st.chain.includes("download")) avail.push(["download", "Download (.zpl)"]);
      $("#chain-add", T).innerHTML = avail.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("") || "<option value=''>– alles eingereiht –</option>";
      chainBadge();
    };
    const saveChain = async () => { await api.post("/api/settings", { chain: st.chain }); renderChain(); };
    $("#chain", T).onclick = async (e) => {
      const b = e.target.closest("[data-a]"); if (!b) return;
      const i = +b.closest("[data-i]").dataset.i, c = st.chain;
      if (b.dataset.a === "up") [c[i - 1], c[i]] = [c[i], c[i - 1]];
      if (b.dataset.a === "down") [c[i + 1], c[i]] = [c[i], c[i + 1]];
      if (b.dataset.a === "rm") c.splice(i, 1);
      await saveChain();
    };
    $("#chain-add-btn", T).onclick = async () => { const k = $("#chain-add", T).value; if (k) { st.chain.push(k); await saveChain(); } };
    const renderSvc = () => {
      $("#svc", T).innerHTML = `<tr><th>Name</th><th>Typ</th><th>Ziel</th><th>Status</th><th></th></tr>` + st.services.map((s) => `<tr data-id="${s.id}">
        <td><b>${esc(s.name)}</b> ${s.enabled ? "" : '<span class="badge">aus</span>'}</td><td>${esc(typeLabel(s))}</td>
        <td class="small mono">${esc(s.type === "linprint" || s.type === "generic" ? s.data.url : s.type === "raw9100" ? `${s.data.host}:${s.data.port}` : s.data.device || "Standardgerät")}${s.data.printer ? " · " + esc(s.data.printer) : ""}</td>
        <td class="st"><span class="badge">–</span></td>
        <td style="white-space:nowrap"><button class="btn sm" data-a="test">Prüfen</button> <button class="btn sm" data-a="edit">Bearbeiten</button> <button class="btn sm danger" data-a="del">Löschen</button></td></tr>`).join("");
    };
    $("#svc", T).onclick = async (e) => {
      const b = e.target.closest("[data-a]"); if (!b) return;
      const s = st.services.find((x) => x.id === +b.closest("tr").dataset.id);
      if (b.dataset.a === "edit") return editService(s.type, s, () => { renderSvc(); renderChain(); });
      if (b.dataset.a === "del") { if (!(await confirmDlg(`Druckdienst „${s.name}“ löschen?`, "Löschen", true))) return; const j = await api.post(`/api/services/${s.id}/delete`); st.services = j.services; await refreshState(); renderSvc(); renderChain(); return; }
      const cell = $(".st", b.closest("tr")); cell.innerHTML = '<span class="badge">prüfe…</span>';
      try { const r = await P.check(s); cell.innerHTML = `<span class="badge ok" title="${esc(r.message)}">✓ ${esc(r.message.slice(0, 60))}</span>`; }
      catch (er) { cell.innerHTML = `<span class="badge err" title="${esc(er.message)}">✗ ${esc(er.message.slice(0, 70))}</span>`; }
    };
    $("#new-svc", T).onclick = () => editService($("#new-type", T).value, null, () => { renderSvc(); renderChain(); });
    renderChain(); renderSvc();
  }
  async function editService(type, s, after) {
    const d = s ? s.data : { mode: "browser", port: 9100 };
    const body = document.createElement("div");
    const modeSel = `<label class="f full">Senden von<select id="sv-mode"><option value="browser">dem Browser des Arbeitsplatzes (wie das Befundportal)</option><option value="server" ${d.mode === "server" ? "selected" : ""}>dem LinLabel-Server</option></select></label>`;
    body.innerHTML = `<div class="fields"><label class="f full">Name<input type="text" id="sv-name" value="${esc(s ? s.name : { linprint: "LinPrint", browserprint: "Zebra Browser Print", generic: "Druckdienst", raw9100: "Zebra direkt" }[type])}"></label>
      ${type === "linprint" ? `<label class="f full">Adresse der Druck-API<input type="url" id="sv-url" value="${esc(d.url || "https://linprint.local:33599")}" placeholder="https://linprint.local:33599"></label>
        <label class="f">API-Token (X-Api-Key)<input type="password" id="sv-key" placeholder="${d.api_key ? "gespeichert – leer lassen" : "optional"}" autocomplete="new-password"></label>
        <label class="f">Drucker (leer = Standard)<div class="row" style="flex-wrap:nowrap"><input type="text" id="sv-printer" value="${esc(d.printer || "")}" list="sv-pl"><button class="btn sm" id="sv-load" type="button">Laden</button></div><datalist id="sv-pl"></datalist></label>${modeSel}
        <label class="chk small full"><input type="checkbox" id="sv-tls" ${d.verify_tls ? "checked" : ""}> TLS-Zertifikat prüfen (Server; bei selbstsigniertem LinPrint-Zertifikat aus lassen)</label>` : ""}
      ${type === "browserprint" ? `<label class="f full">Gerät (leer = Standarddrucker in Browser Print)<div class="row" style="flex-wrap:nowrap"><input type="text" id="sv-device" value="${esc(d.device || "")}" list="sv-pl"><button class="btn sm" id="sv-load" type="button">Auf diesem PC suchen</button></div><datalist id="sv-pl"></datalist></label>
        <div class="note full small">Browser Print läuft auf jedem Arbeitsplatz (localhost:9100/9101). Der Name gilt für alle PCs – leer lassen, wenn die PCs verschiedene Drucker haben.</div>` : ""}
      ${type === "generic" ? `<label class="f full">URL (POST, Inhalt = ZPL)<input type="url" id="sv-url" value="${esc(d.url || "")}" placeholder="https://druckserver:8080/print"></label>
        <label class="f">Content-Type<input type="text" id="sv-ct" value="${esc(d.content_type || "text/plain; charset=utf-8")}"></label><label class="f">Zusätzliche Header (JSON)<input type="text" id="sv-hdr" value="${esc(d.headers || "")}" placeholder='{"Authorization":"Bearer …"}'></label>${modeSel}
        <label class="chk small full"><input type="checkbox" id="sv-tls" ${d.verify_tls ? "checked" : ""}> TLS-Zertifikat prüfen</label>` : ""}
      ${type === "raw9100" ? `<label class="f">Drucker-IP / Hostname<input type="text" id="sv-host" value="${esc(d.host || "")}" placeholder="192.168.1.40"></label><label class="f">Port<input type="number" id="sv-port" value="${d.port || 9100}"></label>
        <div class="note full small">Der LinLabel-Server verbindet sich direkt mit dem Drucker (ohne Warteschlange). Für Praxen ist LinPrint der bessere Weg.</div>` : ""}
      <label class="chk small full"><input type="checkbox" id="sv-en" ${!s || s.enabled ? "checked" : ""}> Aktiv</label></div><div id="sv-res" style="margin-top:8px"></div>`;
    const collect = (bg) => {
      const g = (id) => ($(id, bg) || {}).value;
      const data = { mode: g("#sv-mode") || "browser" };
      if (type === "linprint") Object.assign(data, { url: g("#sv-url"), api_key: g("#sv-key"), printer: g("#sv-printer"), verify_tls: $("#sv-tls", bg).checked });
      if (type === "browserprint") data.device = g("#sv-device");
      if (type === "generic") Object.assign(data, { url: g("#sv-url"), content_type: g("#sv-ct"), headers: g("#sv-hdr"), verify_tls: $("#sv-tls", bg).checked });
      if (type === "raw9100") Object.assign(data, { host: g("#sv-host"), port: +g("#sv-port") || 9100 });
      return { id: s ? s.id : null, type, name: g("#sv-name"), data, enabled: $("#sv-en", bg).checked };
    };
    await modal({ title: (s ? "Druckdienst bearbeiten" : "Druckdienst hinzufügen") + " · " + ({ linprint: "LinPrint", browserprint: "Zebra Browser Print", generic: "Druckdienst (URL)", raw9100: "TCP 9100" }[type]), body,
      onOpen: (bg) => {
        const lb = $("#sv-load", bg);
        if (lb) lb.onclick = async () => {
          const res = $("#sv-res", bg); res.innerHTML = '<div class="note small">Suche…</div>';
          try {
            const tmp = Object.assign({ id: s ? s.id : 0, name: "Test" }, collect(bg));
            if (s && !tmp.data.api_key) tmp.data.api_key = s.data.api_key;
            const list = type === "linprint" ? (await P.lpPrinters(tmp)).printers : (await P.bpDevices()).printers;
            $("#sv-pl", bg).innerHTML = list.map((p) => `<option value="${esc(p.name)}">`).join("");
            res.innerHTML = `<div class="note small" style="background:var(--ok-soft)">✓ ${list.length} Drucker: ${esc(list.map((p) => p.name + (p.dpi ? ` (${p.dpi} dpi)` : "")).join(", ") || "–")}</div>`;
          } catch (e) { res.innerHTML = `<div class="note err small">${esc(e.message)}</div>`; }
        };
      },
      buttons: [{ label: "Abbrechen", value: null }, { label: "Speichern", kind: "primary", onClick: async (bg) => {
        const j = await api.post("/api/services", collect(bg));
        S.st.services = j.services;
        if (!s) { S.st.chain.splice(Math.max(0, S.st.chain.indexOf("download")), 0, "service:" + j.id); await api.post("/api/settings", { chain: S.st.chain }); }
        toast("Gespeichert", "ok");
      } }] });
    await refreshState();
    after && after();
  }

  function settingsProfiles(T) {
    const render = () => {
      T.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Druckerprofile</h2><span class="right"></span><button class="btn primary sm" id="np">+ Profil</button></div>
        <p class="muted small">Ein Profil beschreibt den Drucker: Auflösung (dpi), Druckbreite und optionale Druckeinstellungen. Vorlagen werden in mm gestaltet und beim Drucken in die Punkte des Profils umgerechnet – dieselbe Vorlage passt so auf 203 und 300 dpi.</p>
        <table class="t"><tr><th>Name</th><th>Modell</th><th>Auflösung</th><th>Druckbreite</th><th>Geschw.</th><th>Dichte</th><th>Versatz</th><th></th></tr>
        ${S.st.profiles.map((p) => `<tr data-id="${p.id}"><td><b>${esc(p.name)}</b> ${p.is_default ? '<span class="badge acc">Standard</span>' : ""}</td><td>${esc(p.data.model)}</td><td>${p.data.dpi} dpi</td><td>${fmt(p.data.max_width_mm)} mm</td>
          <td>${p.data.speed} ips</td><td>${p.data.darkness}${p.data.send_settings ? "" : ' <span class="muted small">(nicht gesendet)</span>'}</td><td class="small">${fmt(p.data.offset_x_mm)} / ${fmt(p.data.offset_y_mm)} mm</td>
          <td style="white-space:nowrap"><button class="btn sm" data-a="cal">Kalibrier-Etikett</button> <button class="btn sm" data-a="edit">Bearbeiten</button> <button class="btn sm danger" data-a="del">Löschen</button></td></tr>`).join("")}</table></div>`;
      $("#np", T).onclick = () => editProfile(null, render);
      $("table", T).onclick = async (e) => {
        const b = e.target.closest("[data-a]"); if (!b) return;
        const p = S.st.profiles.find((x) => x.id === +b.closest("tr").dataset.id);
        if (b.dataset.a === "edit") editProfile(p, render);
        if (b.dataset.a === "del") { if (!(await confirmDlg(`Profil „${p.name}“ löschen?`, "Löschen", true))) return; try { const j = await api.post(`/api/profiles/${p.id}/delete`); S.st.profiles = j.profiles; render(); } catch (er) { toast(er.message, "err"); } }
        if (b.dataset.a === "cal") calibration(p);
      };
    };
    render();
  }
  function calibration(p) {
    const body = document.createElement("div");
    body.innerHTML = `<p class="small muted">Druckt Rahmen, Mittelkreuz und Massstab. Liegt der Rahmen nicht genau am Rand, den Versatz im Profil anpassen.</p><div class="fields"><label class="f">Breite (mm)<input type="number" id="cw" value="57"></label><label class="f">Höhe (mm)<input type="number" id="ch" value="32"></label></div>`;
    modal({ title: "Kalibrier-Etikett · " + p.name, body, buttons: [{ label: "Abbrechen", value: null }, { label: "Drucken…", kind: "primary", onClick: (bg) => {
      const w = Math.max(10, +$("#cw", bg).value || 57), h = Math.max(10, +$("#ch", bg).value || 32);
      const els = [{ type: "box", x: 0, y: 0, w, h, thickness_mm: 0.3 }, { type: "line", orient: "h", x: w / 2 - 4, y: h / 2, w: 8, h: 0.25, thickness_mm: 0.25 }, { type: "line", orient: "v", x: w / 2, y: h / 2 - 4, w: 0.25, h: 8, thickness_mm: 0.25 },
        { type: "text", x: 2, y: h / 2 + 2, w: w - 4, h: 4, text: `${w}×${h} mm · ${p.data.dpi} dpi · {{datum}}`, size_mm: 2.4, align: "C" }];
      for (let x = 5; x < w; x += 5) els.push({ type: "line", orient: "v", x, y: 0, w: 0.25, h: x % 10 ? 1.5 : 3, thickness_mm: 0.25 });
      for (let y = 5; y < h; y += 5) els.push({ type: "line", orient: "h", x: 0, y, w: y % 10 ? 1.5 : 3, h: 0.25, thickness_mm: 0.25 });
      els.forEach((e) => { e.id = uid(); e.rotate = 0; });
      setTimeout(() => quickPrintDlg({ template: { width_mm: w, height_mm: h, orientation: 0, variables: {}, elements: els }, template_name: "Kalibrierung", vars: {}, copies: 1, profile_id: p.id }), 50);
    } }] });
  }
  async function editProfile(p, after) {
    const d = p ? p.data : { model: "ZD411", dpi: 203, max_width_mm: 56, speed: 4, max_speed: 6, darkness: 15, media: "gap", method: "DT", offset_x_mm: 0, offset_y_mm: 0, send_settings: false };
    const body = document.createElement("div");
    body.innerHTML = `<div class="fields"><label class="f full">Name<input type="text" id="p-name" value="${esc(p ? p.name : "Neues Profil")}"></label>
      <label class="f">Modell<select id="p-model">${["ZD411", "ZD410", "ZD421", "ZD621", "ZT", "ZPL"].map((m) => `<option ${m === d.model ? "selected" : ""}>${m}</option>`).join("")}</select></label>
      <label class="f">Auflösung<select id="p-dpi">${[203, 300, 600].map((x) => `<option value="${x}" ${x === d.dpi ? "selected" : ""}>${x} dpi (${fmt(x / 25.4)} Punkte/mm)</option>`).join("")}</select></label>
      <label class="f">Max. Druckbreite (mm)<input type="number" step="0.5" id="p-w" value="${d.max_width_mm}"></label>
      <label class="f">Geschwindigkeit (ips)<input type="number" id="p-speed" min="1" max="14" value="${d.speed}"></label>
      <label class="f">Druckdichte (0–30)<input type="number" id="p-dark" min="0" max="30" value="${d.darkness}"></label>
      <label class="f">Medium<select id="p-media"><option value="gap">Etiketten mit Lücke</option><option value="mark" ${d.media === "mark" ? "selected" : ""}>Schwarze Markierung</option><option value="continuous" ${d.media === "continuous" ? "selected" : ""}>Endlos</option></select></label>
      <label class="f">Verfahren<select id="p-method"><option value="DT">Thermodirekt</option><option value="TT" ${d.method === "TT" ? "selected" : ""}>Thermotransfer</option></select></label>
      <label class="f">Versatz X (mm)<input type="number" step="0.1" id="p-ox" value="${d.offset_x_mm}"></label><label class="f">Versatz Y (mm)<input type="number" step="0.1" id="p-oy" value="${d.offset_y_mm}"></label>
      <label class="chk small full"><input type="checkbox" id="p-send" ${d.send_settings ? "checked" : ""}> Druckdichte, Geschwindigkeit, Medium und Verfahren mit jedem Etikett senden (sonst gelten die Einstellungen im Drucker bzw. in LinPrint)</label>
      <label class="chk small full"><input type="checkbox" id="p-def" ${p && p.is_default ? "checked" : ""}> Standardprofil</label></div>
      <p class="small muted">ZD410: 203 dpi bis 4 ips, 300 dpi bis 3 ips · ZD411: 203 dpi bis 6 ips, 300 dpi bis 4 ips · Druckbreite je 56 mm.</p>`;
    await modal({ title: p ? "Profil bearbeiten" : "Neues Profil", body, buttons: [{ label: "Abbrechen", value: null }, { label: "Speichern", kind: "primary", onClick: async (bg) => {
      const g = (id) => $(id, bg).value;
      const j = await api.post("/api/profiles", { id: p ? p.id : null, name: g("#p-name"), is_default: $("#p-def", bg).checked,
        data: { model: g("#p-model"), dpi: +g("#p-dpi"), max_width_mm: +g("#p-w"), speed: +g("#p-speed"), max_speed: d.max_speed || 6, darkness: +g("#p-dark"), media: g("#p-media"), method: g("#p-method"), offset_x_mm: +g("#p-ox"), offset_y_mm: +g("#p-oy"), send_settings: $("#p-send", bg).checked } });
      S.st.profiles = j.profiles; toast("Profil gespeichert", "ok");
    } }] });
    after && after();
  }

  async function settingsUsers(T) {
    const j = await api.get("/api/users");
    T.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Benutzer</h2><span class="right"></span><button class="btn primary sm" id="nu">+ Benutzer</button></div>
      <p class="muted small"><b>Administrator</b>: alles. <b>Benutzer</b>: Vorlagen drucken, bearbeiten und ASCII erzeugen – ohne Einstellungen, Benutzer und Protokoll.</p>
      <table class="t"><tr><th>Benutzer</th><th>Anzeigename</th><th>Rolle</th><th>Zuletzt angemeldet</th><th></th></tr>${j.users.map((u) => `<tr data-id="${u.id}"><td><b>${esc(u.username)}</b>${u.must_change ? ' <span class="badge warn">Erstpasswort</span>' : ""}</td><td>${esc(u.display || "")}</td><td>${u.role === "admin" ? '<span class="badge acc">Administrator</span>' : '<span class="badge">Benutzer</span>'}</td><td class="small muted">${esc(u.last_login || "–")}</td>
      <td style="white-space:nowrap"><button class="btn sm" data-a="edit">Bearbeiten</button> <button class="btn sm" data-a="reset">Passwort zurücksetzen</button> <button class="btn sm danger" data-a="del" ${u.id === S.st.user.id ? "disabled" : ""}>Löschen</button></td></tr>`).join("")}</table></div>`;
    const showPw = (pw, name) => modal({ title: "Neues Passwort", body: `<p>Passwort für <b>${esc(name)}</b> (wird nur jetzt angezeigt):</p><pre class="zpl-view mono" style="font-size:16px">${esc(pw)}</pre>`, buttons: [{ label: "OK", kind: "primary" }] });
    $("#nu", T).onclick = async () => {
      const body = document.createElement("div");
      body.innerHTML = `<div class="fields"><label class="f">Benutzername<input type="text" id="u-name"></label><label class="f">Anzeigename<input type="text" id="u-disp"></label><label class="f">Rolle<select id="u-role"><option value="user">Benutzer</option><option value="admin">Administrator</option></select></label><label class="f">Passwort (leer = zufällig)<input type="password" id="u-pw" autocomplete="new-password"></label></div>`;
      await modal({ title: "Benutzer anlegen", body, buttons: [{ label: "Abbrechen", value: null }, { label: "Anlegen", kind: "primary", onClick: async (bg) => {
        const name = $("#u-name", bg).value;
        const r = await api.post("/api/users", { username: name, display: $("#u-disp", bg).value, role: $("#u-role", bg).value, password: $("#u-pw", bg).value });
        if (r.password) setTimeout(() => showPw(r.password, name), 50);
        toast("Benutzer angelegt", "ok");
      } }] });
      settingsUsers(T);
    };
    $("table", T).onclick = async (e) => {
      const b = e.target.closest("[data-a]"); if (!b) return;
      const u = j.users.find((x) => x.id === +b.closest("tr").dataset.id);
      try {
        if (b.dataset.a === "del") { if (!(await confirmDlg(`Benutzer „${u.username}“ löschen?`, "Löschen", true))) return; await api.post(`/api/users/${u.id}/delete`); }
        if (b.dataset.a === "reset") { if (!(await confirmDlg(`Neues zufälliges Passwort für „${u.username}“ erzeugen?`, "Zurücksetzen"))) return; const r = await api.post("/api/users", { id: u.id, role: u.role, display: u.display, reset_password: true }); await showPw(r.password, u.username); }
        if (b.dataset.a === "edit") {
          const body = document.createElement("div");
          body.innerHTML = `<div class="fields"><label class="f">Anzeigename<input type="text" id="u-disp" value="${esc(u.display || "")}"></label><label class="f">Rolle<select id="u-role"><option value="user">Benutzer</option><option value="admin" ${u.role === "admin" ? "selected" : ""}>Administrator</option></select></label></div>`;
          await modal({ title: "Benutzer " + u.username, body, buttons: [{ label: "Abbrechen", value: null }, { label: "Speichern", kind: "primary", onClick: (bg) => api.post("/api/users", { id: u.id, display: $("#u-disp", bg).value, role: $("#u-role", bg).value }) }] });
        }
        settingsUsers(T);
      } catch (er) { toast(er.message, "err"); }
    };
  }

  function settingsGeneral(T) {
    T.innerHTML = `<div class="grid g2"><div class="card"><h2>Allgemein</h2><div class="fields">
      <label class="f full">Titel der Oberfläche<input type="text" id="g-title" value="${esc(S.st.title)}"></label>
      <label class="f">Automatische Abmeldung nach (Minuten)<input type="number" id="g-idle" min="1" max="480" value="${S.st.idle_minutes}"></label></div>
      <div style="margin-top:12px"><button class="btn primary" id="g-save">Speichern</button></div><p class="small muted">Die Abmeldezeit gilt ab dem nächsten Neustart des Dienstes für alle Sitzungen.</p></div>
      <div class="card"><h2>Export &amp; Import</h2><p class="small muted">Alle Vorlagen inkl. Druckerprofile und Druckwege als eine Datei – zum Übertragen auf einen anderen LinLabel-Server. Benutzer und Passwörter sind nicht enthalten. Vollständige Sicherung: <code>sudo linlabel backup</code>.</p>
      <div class="row"><a class="btn" href="/api/export?config=1">Alles exportieren</a><a class="btn" href="#/vorlagen">Importieren (Vorlagen)</a></div></div></div>`;
    $("#g-save", T).onclick = async () => { try { await api.post("/api/settings", { title: $("#g-title", T).value, idle_minutes: +$("#g-idle", T).value }); await refreshState(); buildNav(); toast("Gespeichert", "ok"); } catch (e) { toast(e.message, "err"); } };
  }

  async function settingsSystem(T) {
    const s = await api.get("/api/system");
    const port = s.ports[0];
    T.innerHTML = `<div class="grid g2"><div class="card"><h2>System</h2><table class="t">
      <tr><td class="muted">Version</td><td><b>LinLabel ${esc(s.version)}</b></td></tr><tr><td class="muted">Host</td><td>${esc(s.host)}</td></tr>
      <tr><td class="muted">Adressen</td><td class="mono small">${[s.host + ".local", ...s.ips].map((h) => `${s.https ? "https" : "http"}://${h.includes(":") ? "[" + h + "]" : h}:${s.https ? port : s.ports[1]}`).map(esc).join("<br>")}</td></tr>
      <tr><td class="muted">HTTPS-Zertifikat</td><td class="small">${s.cert ? `gültig bis ${esc(s.cert.valid_until)}<br><span class="mono muted" style="word-break:break-all">${esc(s.cert.sha256)}</span>` : "–"}</td></tr>
      <tr><td class="muted">Python</td><td>${esc(s.python)}</td></tr><tr><td class="muted">Ordner</td><td class="mono small">${esc(s.root)}</td></tr>
      <tr><td class="muted">Läuft seit</td><td>${fmt(s.uptime_s / 3600)} h</td></tr><tr><td class="muted">Updates</td><td class="small">github.com/${esc(s.repo)}</td></tr></table></div>
      <div class="card"><h2>Kommandozeile</h2><pre class="zpl-view mono small">sudo linlabel status          Zustand und Adressen
sudo linlabel passwd admin    Passwort setzen
sudo linlabel user list       Benutzer anzeigen
sudo linlabel config list     Konfiguration
sudo linlabel backup          Sicherung erstellen
sudo linlabel update          Update von GitHub
sudo linlabel rollback        vorherige Version
sudo linlabel doctor          Installation prüfen
sudo systemctl restart linlabel
journalctl -u linlabel -f     Log live</pre></div></div>`;
  }

  /* =====================================================================
   * Protokoll & Konto
   * ===================================================================== */
  PAGES.protokoll = async (v) => {
    setTitle("Protokoll");
    if (!isAdmin()) { v.innerHTML = '<div class="note warn">Nur für Administratoren.</div>'; return; }
    const j = await api.get("/api/audit?limit=500");
    v.innerHTML = `<div class="page-head"><h1>Protokoll</h1><span class="muted small">Nur Metadaten – keine Etiketteninhalte, keine Passwörter.</span><span class="right"></span><div class="seg" id="flt">${["Alle", "Druck", "Vorlagen", "Konto", "Einstellungen", "Benutzer"].map((x, i) => `<button class="${i ? "" : "active"}" data-f="${i ? x : ""}">${x}</button>`).join("")}</div></div><div class="card" style="overflow:auto"><table class="t" id="tbl"></table></div>`;
    const render = (f) => {
      const rows = j.entries.filter((e) => !f || e.area === f);
      $("#tbl", v).innerHTML = `<tr><th>Zeit</th><th>Benutzer</th><th>Bereich</th><th>Aktion</th><th>Details</th><th>IP</th></tr>` + rows.map((e) => `<tr><td class="small mono">${esc(e.ts)}</td><td>${esc(e.user)}</td><td>${esc(e.area)}</td><td>${e.ok ? "" : '<span class="badge err">Fehler</span> '}${esc(e.action)}</td><td class="small">${esc(e.area === "Druck" ? (e.ok ? e.details + " Etikett(en)" : "") : e.details)}</td><td class="small muted">${esc(e.ip)}</td></tr>`).join("") + (rows.length ? "" : '<tr><td colspan="6" class="empty">Keine Einträge.</td></tr>');
    };
    $("#flt", v).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $$("#flt button", v).forEach((x) => x.classList.toggle("active", x === b)); render(b.dataset.f); };
    render("");
  };

  PAGES.konto = async (v) => {
    setTitle("Konto");
    const u = S.st.user;
    v.innerHTML = `<div class="page-head"><h1>Konto</h1></div><div class="grid g2">
      <div class="card"><h2>Passwort ändern</h2>${u.must_change ? '<div class="note warn" style="margin-bottom:10px">Sie verwenden noch das Erstpasswort aus der Installation.</div>' : ""}
        <form id="pw" class="stack"><label class="f">Aktuelles Passwort<input type="password" id="cur" autocomplete="current-password" required></label>
        <label class="f">Neues Passwort (mind. 8 Zeichen)<input type="password" id="new" autocomplete="new-password" required minlength="8"></label>
        <label class="f">Wiederholen<input type="password" id="new2" autocomplete="new-password" required></label><button class="btn primary">Passwort ändern</button></form>
        <p class="small muted">Alternativ auf dem Server: <code>sudo linlabel passwd ${esc(u.username)}</code></p></div>
      <div class="card"><h2>Angemeldet als</h2><p><b>${esc(u.username)}</b> · ${u.role === "admin" ? "Administrator" : "Benutzer"}</p>
        <h3 style="margin-top:16px">Darstellung</h3><div class="seg" id="th"><button data-t="auto">◐ Automatisch</button><button data-t="light">☀ Hell</button><button data-t="dark">☾ Dunkel</button></div>
        <p class="small muted">Automatisch folgt der Einstellung des Betriebssystems. Die Wahl gilt für diesen Browser.</p></div></div>`;
    const mark = () => $$("#th button", v).forEach((b) => b.classList.toggle("active", b.dataset.t === LLTheme.get()));
    $("#th", v).onclick = (e) => { const b = e.target.closest("button"); if (b) { LLTheme.set(b.dataset.t); mark(); buildNav(); } };
    mark();
    $("#pw", v).onsubmit = async (e) => {
      e.preventDefault();
      if ($("#new", v).value !== $("#new2", v).value) { toast("Die neuen Passwörter stimmen nicht überein", "warn"); return; }
      try { await api.post("/api/account/password", { current: $("#cur", v).value, new: $("#new", v).value }); S.st.user.must_change = false; toast("Passwort geändert", "ok"); e.target.reset(); }
      catch (er) { toast(er.message, "err"); }
    };
  };

  /* ---------- Inaktivität ---------- */
  const activity = { last: Date.now(), ping: Date.now(), warned: false };
  function idleWatch() {
    ["mousemove", "keydown", "pointerdown", "wheel", "touchstart"].forEach((ev) => document.addEventListener(ev, () => { activity.last = Date.now(); }, { passive: true }));
    setInterval(async () => {
      const idleMs = (S.st.idle_minutes || 15) * 60000;
      const quiet = Date.now() - activity.last;
      if (quiet < 60000 && Date.now() - activity.ping > 120000) { api.get("/api/ping").catch(() => {}); }
      if (quiet > idleMs - 60000 && !activity.warned) {
        activity.warned = true;
        let left = Math.max(5, Math.round((idleMs - quiet) / 1000));
        const body = document.createElement("div");
        body.innerHTML = `<p>Aus Sicherheitsgründen werden Sie abgemeldet in <b id="cd">${left}</b> Sekunden.</p>`;
        const timer = setInterval(() => { left--; const c = $("#cd", body); if (c) c.textContent = left; if (left <= 0) { clearInterval(timer); location.href = "/logout?timeout=1"; } }, 1000);
        await modal({ title: "Noch angemeldet?", body, buttons: [{ label: "Angemeldet bleiben", kind: "primary", value: true }] });
        clearInterval(timer); activity.last = Date.now(); activity.warned = false;
        api.get("/api/ping").catch(() => {});
      }
    }, 5000);
  }

  /* ---------- Start ---------- */
  async function boot() {
    try { S.st = await api.get("/api/state"); }
    catch (e) { return; }
    await R.loadFonts(Object.keys(S.st.fonts));
    P.init(api, () => S.st);
    buildNav();
    window.addEventListener("hashchange", route);
    window.addEventListener("beforeunload", (e) => { if (E.dirty) { e.preventDefault(); e.returnValue = ""; } });
    idleWatch();
    route();
  }
  boot();
})();
