#!/usr/bin/env python3
"""Simulierte Gegenstellen für Tests und Screenshots:
  * LinPrint-Druck-API   http://127.0.0.1:33598  (/status, /getPrinters, /printZPL)
  * Zebra Browser Print  http://127.0.0.1:9100   (/available, /default, /write)
Empfangene ZPL-Aufträge landen in ./tests/out/ (oder $FAKE_OUT)."""
import json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

OUT = os.environ.get("FAKE_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)
PRINTERS = [{"name": "Empfang-ZD411", "dpi": 203, "model": "ZD411-203dpi"},
            {"name": "Labor-ZD411", "dpi": 300, "model": "ZD411-300dpi"}]
DEVICE = {"deviceType": "printer", "uid": "ZD411-USB-1", "provider": "com.zebra.ds.webdriver.desktop.provider.DefaultDeviceProvider",
          "name": "ZD411 (USB)", "connection": "usb", "version": 3, "manufacturer": "Zebra Technologies"}


class Base(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        sys.stderr.write(f"[{self.server.label}] {fmt % a}\n")

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin") or "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Api-Key, X-Printer, X-Copies, X-Title")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def reply(self, obj, code=200, ctype="application/json"):
        body = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def save(self, kind, data, meta):
        name = f"{time.strftime('%H%M%S')}-{kind}-{int(time.time() * 1000) % 1000:03d}.zpl"
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(data)
        with open(os.path.join(OUT, name + ".json"), "w") as f:
            json.dump(meta, f)
        return name


class LinPrint(Base):
    def do_GET(self):
        p = self.path.split("?")[0].lower()
        if p == "/status":
            return self.reply({"service": "LinPrint", "version": "2.0.1", "status": "running"})
        if p == "/getprinters":
            return self.reply({"printers": [x["name"] for x in PRINTERS], "printerDetails": PRINTERS,
                               "label": PRINTERS[0]["name"], "document": "", "defaultPrinters": {"label": PRINTERS[0]["name"]}})
        self.reply({"success": False, "error": "not found"}, 404)

    def do_POST(self):
        data = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.split("?")[0].lower() != "/printzpl":
            return self.reply({"success": False, "error": "not found"}, 404)
        pr = self.headers.get("X-Printer") or PRINTERS[0]["name"]
        self.save("linprint", data, {"printer": pr, "title": self.headers.get("X-Title")})
        self.reply({"success": True, "status": "ok", "job": {"id": "fake", "printer": pr, "type": "zpl", "copies": 1,
                                                              "status": "ok", "message": f"An {pr} gesendet ({len(data)} Bytes)"}})


class BrowserPrint(Base):
    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/available":
            return self.reply({"printer": [DEVICE]})
        if p == "/default":
            return self.reply(DEVICE)
        self.reply(b"", 404, "text/plain")

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.split("?")[0] != "/write":
            return self.reply(b"", 404, "text/plain")
        req = json.loads(raw.decode())
        self.save("browserprint", req["data"].encode(), {"device": req["device"]["name"]})
        self.reply(b"", 200, "text/plain")


def serve(handler, port, label):
    srv = ThreadingHTTPServer(("127.0.0.1", port), handler)
    srv.label = label
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print(f"{label}: http://127.0.0.1:{port}", flush=True)


if __name__ == "__main__":
    serve(LinPrint, int(os.environ.get("FAKE_LP_PORT", 33598)), "LinPrint (simuliert)")
    serve(BrowserPrint, int(os.environ.get("FAKE_BP_PORT", 9100)), "Browser Print (simuliert)")
    while True:
        time.sleep(3600)
