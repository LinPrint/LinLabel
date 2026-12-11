/* LinLabel – Ausgabewege: LinPrint (aus dem Browser oder über den Server), Zebra Browser Print,
 * Druckdienst per URL, TCP 9100 (Server) und .zpl-Download. Mit Fallback-Kette. */
"use strict";
(function () {
  let api = null, getState = null;
  const BP_BASES = ["http://localhost:9100", "https://localhost:9101"];
  let bpBase = null;

  function timeoutFetch(url, opts, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms || 6000);
    return fetch(url, Object.assign({ signal: ctl.signal, mode: "cors", credentials: "omit" }, opts || {}))
      .finally(() => clearTimeout(t));
  }

  function netError(e, url) {
    if (e && e.name === "AbortError") return "keine Antwort (Zeitüberschreitung)";
    return `nicht erreichbar – läuft der Dienst, ist das Zertifikat im Browser akzeptiert? (${url})`;
  }

  /* ---------- Zebra Browser Print ---------- */
  async function bpFind() {
    const bases = bpBase ? [bpBase, ...BP_BASES.filter((b) => b !== bpBase)] : BP_BASES;
    let last = "";
    for (const base of bases) {
      try {
        const r = await timeoutFetch(base + "/available", {}, 2500);
        if (r.ok) { bpBase = base; return base; }
        last = "HTTP " + r.status;
      } catch (e) { last = e.name === "AbortError" ? "Zeitüberschreitung" : "nicht erreichbar"; }
    }
    throw new Error("Zebra Browser Print antwortet nicht auf diesem PC (" + last + "). Ist Browser Print installiert und gestartet?");
  }

  async function bpDevices() {
    const base = await bpFind();
    const [av, df] = await Promise.all([
      timeoutFetch(base + "/available", {}, 4000).then((r) => r.json()).catch(() => ({})),
      timeoutFetch(base + "/default?type=printer", {}, 4000).then((r) => r.text()).catch(() => ""),
    ]);
    let def = null;
    try { def = df ? JSON.parse(df) : null; } catch (e) { def = null; }
    const printers = (av.printer || []).filter((d) => d && d.name);
    return { base, printers, def };
  }

  async function bpSend(svc, zpl, device) {
    const { base, printers, def } = await bpDevices();
    const want = device || (svc.data || {}).device;
    let dev = want ? printers.find((p) => p.name === want || p.uid === want) : (def || printers[0]);
    if (!dev) throw new Error(want ? `Gerät „${want}“ nicht in Browser Print gefunden` : "In Browser Print ist kein Drucker eingerichtet");
    const r = await timeoutFetch(base + "/write", { method: "POST", body: JSON.stringify({ device: dev, data: zpl }) }, 15000);
    if (!r.ok) throw new Error("Browser Print: HTTP " + r.status + " " + (await r.text()).slice(0, 120));
    return { printer: dev.name, message: `an ${dev.name} (Browser Print) gesendet` };
  }

  /* ---------- LinPrint ---------- */
  function lpHeaders(svc, extra) {
    const h = Object.assign({}, extra || {});
    if (svc.data.api_key) h["X-Api-Key"] = svc.data.api_key;
    return h;
  }

  async function lpPrinters(svc) {
    if (svc.data.mode === "server") {
      const j = await api.get(`/api/services/${svc.id}/printers`);
      return { printers: j.printers || [], label: j.label || "" };
    }
    const url = svc.data.url.replace(/\/$/, "") + "/getPrinters";
    let r;
    try { r = await timeoutFetch(url, { headers: lpHeaders(svc) }, 5000); }
    catch (e) {
      // Browser erreicht LinPrint nicht direkt (z.B. Zertifikat) – über den Server versuchen
      try {
        const j = await api.get(`/api/services/${svc.id}/printers`);
        return { printers: j.printers || [], label: j.label || "", via: "server" };
      } catch (e2) { throw new Error("LinPrint " + netError(e, url)); }
    }
    if (r.status === 401) throw new Error("LinPrint verlangt ein API-Token (X-Api-Key)");
    if (r.status === 403) throw new Error("LinPrint lehnt diesen PC ab (Druck-API nur für bestimmte Netze)");
    const j = await r.json();
    const det = j.printerDetails || [];
    const printers = det.length ? det.map((d) => ({ name: d.name, dpi: d.dpi, model: d.model || "" })) : (j.printers || []).map((n) => ({ name: n }));
    return { printers, label: j.label || "" };
  }

  async function lpSend(svc, zpl, printer, title) {
    const url = svc.data.url.replace(/\/$/, "") + "/printZPL";
    const headers = lpHeaders(svc, { "Content-Type": "text/plain; charset=utf-8", "X-Title": (title || "LinLabel").slice(0, 80) });
    const p = printer || svc.data.printer;
    if (p) headers["X-Printer"] = p;
    let r;
    try { r = await timeoutFetch(url, { method: "POST", headers, body: zpl }, 15000); }
    catch (e) { throw new Error("LinPrint " + netError(e, svc.data.url)); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error("LinPrint: " + (j.error || "HTTP " + r.status));
    const job = j.job || {};
    return { printer: job.printer || p || "Standarddrucker", message: job.message || "an LinPrint gesendet" };
  }

  async function genericSend(svc, zpl) {
    let extra = {};
    try { extra = JSON.parse(svc.data.headers || "{}"); } catch (e) { throw new Error("Header sind kein gültiges JSON"); }
    const headers = Object.assign({ "Content-Type": svc.data.content_type || "text/plain; charset=utf-8" }, extra);
    let r;
    try { r = await timeoutFetch(svc.data.url, { method: "POST", headers, body: zpl }, 15000); }
    catch (e) { throw new Error(netError(e, svc.data.url)); }
    if (!r.ok) throw new Error("HTTP " + r.status);
    return { message: "an " + svc.name + " gesendet" };
  }

  function download(zpl, name) {
    const blob = new Blob([zpl], { type: "application/octet-stream" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (name || "etikett").replace(/[^\wäöüÄÖÜ\- ]+/g, "_").trim() + ".zpl";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return { message: "als .zpl heruntergeladen" };
  }

  /* Liste der Ziele: 'auto' = Kette aus den Einstellungen. */
  function targets(output) {
    const st = getState();
    const list = output && output !== "auto" ? [output] : (st.chain || ["download"]);
    const out = [];
    for (const key of list) {
      if (key === "download") { out.push({ key, name: "Download (.zpl)", type: "download" }); continue; }
      const id = +String(key).split(":")[1];
      const svc = st.services.find((s) => s.id === id);
      if (svc && (svc.enabled || output === key)) out.push(Object.assign({ key }, svc));
    }
    return out;
  }

  /* Druckauftrag ausführen.
   * job: { template | template_id, template_name, vars | rows, copies, profile_id, scale, start_nr, target_mm }
   * opts: { output: 'auto' | 'service:ID' | 'download', printer, device } */
  async function run(job, opts) {
    opts = opts || {};
    const list = targets(opts.output || "auto");
    if (!list.length) throw new Error("Kein Ausgabeweg eingerichtet");
    let rendered = null;
    const errors = [];
    for (const t of list) {
      const serverSide = (t.type === "linprint" || t.type === "generic") && t.data.mode === "server" || t.type === "raw9100";
      try {
        let res;
        if (serverSide) {
          const j = await api.post("/api/print", Object.assign({}, job, { service_id: t.id, printer: opts.printer || undefined }));
          res = { message: j.message, labels: j.labels, warnings: j.warnings };
        } else {
          if (!rendered) rendered = await api.post("/api/render", job);
          const zpl = rendered.zpl;
          if (t.type === "linprint") res = await lpSend(t, zpl, opts.printer, job.template_name);
          else if (t.type === "browserprint") res = await bpSend(t, zpl, opts.device);
          else if (t.type === "generic") res = await genericSend(t, zpl);
          else res = download(zpl, job.template_name);
          res.labels = rendered.labels; res.warnings = rendered.warnings;
          api.post("/api/printlog", { ok: true, template: job.template_name, output: t.name, printer: res.printer || "", labels: rendered.labels }).catch(() => {});
        }
        return Object.assign({ ok: true, via: t.name, fallback: errors.length > 0, errors }, res);
      } catch (e) {
        const msg = String(e.message || e);
        errors.push(`${t.name}: ${msg}`);
        if (!serverSide) api.post("/api/printlog", { ok: false, template: job.template_name, output: t.name, error: msg }).catch(() => {});
      }
    }
    const err = new Error(errors.join("\n"));
    err.errors = errors;
    throw err;
  }

  async function check(svc) {
    if (svc.type === "browserprint") {
      const d = await bpDevices();
      return { ok: true, message: `Browser Print erreichbar · ${d.printers.length} Drucker${d.def ? " · Standard: " + d.def.name : ""}`, printers: d.printers.map((p) => ({ name: p.name, model: p.connection || "" })) };
    }
    if (svc.type === "linprint") {
      const r = await lpPrinters(svc);
      return { ok: true, message: `LinPrint erreichbar${r.via ? " (über den Server)" : ""} · ${r.printers.length} Drucker${r.label ? " · Etiketten: " + r.label : ""}`, printers: r.printers };
    }
    if (svc.type === "download") return { ok: true, message: "immer verfügbar" };
    const j = await api.post(`/api/services/${svc.id}/test`, {});
    return { ok: true, message: j.message, printers: j.printers || [] };
  }

  window.LLPrint = {
    init(a, gs) { api = a; getState = gs; },
    run, check, targets, download, bpDevices, lpPrinters,
  };
})();
