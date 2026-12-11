#!/usr/bin/env python3
"""Tests für LinLabel: Renderer, ASCII, Passwörter und die Web-API (mit simuliertem LinPrint).
   python3 -m unittest discover -s tests -v"""
import http.cookiejar
import json
import os
import shutil
import ssl
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp(prefix="linlabel-test-")
os.environ["LINLABEL_ROOT"] = TMP
import linlabel as L  # noqa: E402
import fake_services as F  # noqa: E402

PROFILE_203 = L.SEED_PROFILES[0][1]
PROFILE_300 = L.SEED_PROFILES[1][1]


class RendererTest(unittest.TestCase):
    def test_seed_templates_render_both_dpi(self):
        for name, _, _, tpl in L.seed_templates():
            for prof in (PROFILE_203, PROFILE_300):
                r = L.render_job(tpl, prof, [{"name": "Muster", "auftrag": "A1", "plz_ort": "7000 Chur"}])
                self.assertTrue(r["zpl"].startswith("^XA"), name)
                self.assertIn("^CI28", r["zpl"])
                self.assertIn("^XZ", r["zpl"])

    def test_scaling_mm_to_dots(self):
        tpl = {"width_mm": 50, "height_mm": 25, "elements": [
            {"type": "box", "x": 10, "y": 5, "w": 20, "h": 10, "thickness_mm": 0.5}]}
        z203 = L.render_job(tpl, PROFILE_203)["zpl"]
        z300 = L.render_job(tpl, PROFILE_300)["zpl"]
        self.assertIn("^PW400", z203)
        self.assertIn("^FO80,40^GB160,80,4", z203)
        self.assertIn("^PW591", z300)
        self.assertIn("^FO118,59^GB236,118,6", z300)
        z = L.render_job(tpl, PROFILE_203, scale=0.5)["zpl"]
        self.assertIn("^FO40,20^GB80,40", z)
        z = L.render_job(tpl, PROFILE_203, target_mm=[100, 50])["zpl"]
        self.assertIn("^FO160,80^GB320,160", z)

    def test_escaping_and_umlauts(self):
        tpl = {"width_mm": 50, "height_mm": 25, "elements": [
            {"type": "text", "x": 1, "y": 1, "w": 40, "h": 5, "text": "Grüezi ^~_\\ {{name}}", "size_mm": 3}]}
        z = L.render_job(tpl, PROFILE_203, [{"name": "Zoë"}])["zpl"]
        self.assertIn("^FDGrüezi _5E_7E_5F_5C Zoë^FS", z)

    def test_batch_counter_and_copies(self):
        tpl = {"width_mm": 50, "height_mm": 25, "elements": [
            {"type": "text", "x": 1, "y": 1, "w": 40, "h": 5, "text": "Nr {{nr}}", "size_mm": 3}]}
        r = L.render_job(tpl, PROFILE_203, [{}, {}, {}], copies=2, start_nr=7)
        self.assertEqual(r["labels"], 6)
        self.assertEqual(r["zpl"].count("^XA"), 3)
        for n in (7, 8, 9):
            self.assertIn(f"Nr {n}", r["zpl"])
        self.assertIn("^PQ2", r["zpl"])

    def test_barcodes(self):
        tpl = {"width_mm": 50, "height_mm": 25, "elements": [
            {"type": "barcode", "symbology": "code128", "x": 1, "y": 1, "w": 40, "h": 12, "data": "A-1", "module_mm": 0.25, "hri": True},
            {"type": "barcode", "symbology": "qr", "x": 1, "y": 1, "w": 20, "h": 20, "data": "x", "module_mm": 0.75, "ecc": "H"},
            {"type": "barcode", "symbology": "ean13", "x": 1, "y": 1, "w": 40, "h": 12, "data": "7612345678904"},
            {"type": "barcode", "symbology": "ean13", "x": 1, "y": 1, "w": 40, "h": 12, "data": "123"},
        ]}
        r = L.render_job(tpl, PROFILE_203)
        self.assertIn("^BY2,3,72^BCN,72,Y,N,N", r["zpl"])
        self.assertIn("^BQN,2,6^FH_^FDHA,x", r["zpl"])
        self.assertIn("^BEN,96,N,N^FD761234567890", r["zpl"])
        self.assertTrue(any("EAN-13" in w for w in r["warnings"]))

    def test_ascii_bitmap_gfa(self):
        bm = L.render_mono("AB", "terminus16", 2)
        self.assertEqual((bm.w, bm.h), (32, 32))
        gfa = bm.to_gfa()
        self.assertTrue(gfa.startswith("^GFA,128,128,4,"))
        self.assertEqual(len(gfa.split(",")[-1]), 256)
        self.assertEqual(L.render_mono("A", "terminus16").rotate(90).w, 16)

    def test_image_dither(self):
        gray = bytes([0, 255] * 50)
        bm = L.gray_to_bitmap(gray, 10, 10, 20, 20)
        self.assertEqual((bm.w, bm.h), (20, 20))
        self.assertTrue(any(any(r) for r in bm.rows))

    def test_validate(self):
        self.assertIsNone(L.validate_template({"width_mm": 50, "height_mm": 25, "elements": []}))
        self.assertIsNotNone(L.validate_template({"width_mm": 1, "height_mm": 25, "elements": []}))
        self.assertIsNotNone(L.validate_template({"width_mm": 50, "height_mm": 25, "elements": [{"type": "evil"}]}))


class AsciiTest(unittest.TestCase):
    def test_figlet_fonts(self):
        for f in L.figlet_fonts():
            out = L.figlet("Hi Ä", f)
            self.assertTrue(out.strip(), f)
        self.assertIn("|_____|", L.figlet("LinLabel", "standard"))

    def test_figlet_width_wrap(self):
        out = L.figlet("Labor Chur Empfang", "standard", width=60)
        self.assertTrue(all(len(l) <= 60 for l in out.split("\n")))
        self.assertGreater(len(out.split("\n")), 6)   # umgebrochen

    def test_box_separator_badge(self):
        self.assertEqual(L.ascii_box("A", "single"), "┌───┐\n│ A │\n└───┘")
        self.assertEqual(len(L.ascii_separator("double", 20, "X")), 20)
        self.assertEqual(L.ascii_badge("EILT", "diamonds"), "♦ EILT ♦")
        glyphs = L.bitmap_font("terminus16")["glyphs"]
        for st in L.BOX_STYLES.values():
            for ch in st:
                self.assertIn(ch, glyphs)


class PasswordTest(unittest.TestCase):
    def test_hash(self):
        h = L.hash_password("geheim123")
        self.assertTrue(L.verify_password("geheim123", h))
        self.assertFalse(L.verify_password("falsch", h))
        self.assertRegex(L.random_password(), r"^\w{4}-\w{4}-\w{4}-\w{4}$")


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = tempfile.mkdtemp()
        F.OUT = cls.out
        srv = F.ThreadingHTTPServer(("127.0.0.1", 0), F.LinPrint)
        srv.label = "LinPrint"
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        cls.lp_port = srv.server_address[1]
        cfg = L.Config()
        cfg.set("network", "bind", "127.0.0.1")
        cfg.set("network", "https_port", "0")
        cfg.save()
        L.setup_logging(cfg, to_file=False)
        L.log.setLevel("ERROR")
        db = L.DB()
        db.seed()
        db.x("INSERT INTO users(username,pw_hash,role,created) VALUES('admin',?, 'admin', '')", (L.hash_password("Admin-1234"),))
        db.x("INSERT INTO users(username,pw_hash,role,created) VALUES('mpa',?, 'user', '')", (L.hash_password("Mpa-12345"),))
        L.APP = L.App(cfg, db)
        crt, key = L.ensure_cert()
        cls.srv = L.make_server("127.0.0.1", 0, L.Handler)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(crt, key)
        cls.srv.socket = ctx.wrap_socket(cls.srv.socket, server_side=True)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"https://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        shutil.rmtree(TMP, ignore_errors=True)

    def client(self, user="admin", pw="Admin-1234"):
        jar = http.cookiejar.CookieJar()
        ctx = ssl._create_unverified_context()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar), urllib.request.HTTPSHandler(context=ctx))
        r = op.open(urllib.request.Request(self.base + "/login", json.dumps({"username": user, "password": pw}).encode(),
                                           {"Content-Type": "application/json"}))
        self.assertEqual(json.loads(r.read())["ok"], True)
        st = json.loads(op.open(self.base + "/api/state").read())
        return op, st["csrf"]

    def call(self, op, csrf, path, body=None, expect=200):
        req = urllib.request.Request(self.base + path, json.dumps(body).encode() if body is not None else None,
                                     {"Content-Type": "application/json", "X-CSRF": csrf or ""})
        try:
            r = op.open(req)
            code, data = r.status, r.read()
        except urllib.error.HTTPError as e:
            code, data = e.code, e.read()
        self.assertEqual(code, expect, data[:300])
        return json.loads(data) if data[:1] in (b"{", b"[") else data

    def test_login_required_and_wrong_password(self):
        ctx = ssl._create_unverified_context()
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(self.base + "/api/state", context=ctx)
        self.assertEqual(cm.exception.code, 401)
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(urllib.request.Request(self.base + "/login", b'{"username":"admin","password":"x"}',
                                                          {"Content-Type": "application/json"}), context=ctx)
        self.assertEqual(cm.exception.code, 401)

    def test_csrf(self):
        op, csrf = self.client()
        self.call(op, "falsch", "/api/render", {"template_id": 1}, expect=403)
        r = self.call(op, csrf, "/api/render", {"template_id": 1, "vars": {"name": "A"}})
        self.assertIn("^FDA^FS", r["zpl"])

    def test_template_crud_versions_export_import(self):
        op, csrf = self.client()
        tpl = {"width_mm": 50, "height_mm": 25, "elements": [{"type": "text", "x": 1, "y": 1, "w": 40, "h": 5, "text": "v1", "size_mm": 3}]}
        t = self.call(op, csrf, "/api/templates", {"name": "Test", "category": "X", "data": tpl})["template"]
        tpl["elements"][0]["text"] = "v2"
        t2 = self.call(op, csrf, "/api/templates", {"id": t["id"], "name": "Test", "data": tpl})["template"]
        self.assertEqual(t2["version"], 2)
        vers = self.call(op, csrf, f"/api/templates/{t['id']}/versions")["versions"]
        self.assertEqual(vers[0]["version"], 1)
        self.call(op, csrf, f"/api/templates/{t['id']}/restore", {"version": 1})
        cur = self.call(op, csrf, f"/api/templates/{t['id']}")["template"]
        self.assertEqual(cur["data"]["elements"][0]["text"], "v1")
        exp = json.loads(op.open(self.base + f"/api/export?ids={t['id']}").read())
        self.assertEqual(len(exp["templates"]), 1)
        r = self.call(op, csrf, "/api/import", exp)
        self.assertEqual(r["imported"], 1)
        self.call(op, csrf, f"/api/templates/{t['id']}/delete", {})

    def test_server_side_print_to_linprint(self):
        op, csrf = self.client()
        s = self.call(op, csrf, "/api/services", {"type": "linprint", "name": "LP", "enabled": True,
                                                  "data": {"url": f"http://127.0.0.1:{self.lp_port}", "mode": "server"}})
        r = self.call(op, csrf, "/api/print", {"template_id": 3, "service_id": s["id"], "printer": "Labor-ZD411",
                                               "vars": {"name": "Muster", "auftrag": "A-1"}})
        self.assertTrue(r["ok"])
        files = [f for f in os.listdir(self.out) if f.endswith(".zpl")]
        self.assertTrue(files)
        meta = json.load(open(os.path.join(self.out, files[-1] + ".json")))
        self.assertEqual(meta["printer"], "Labor-ZD411")
        t = self.call(op, csrf, f"/api/services/{s['id']}/test", {})
        self.assertEqual(len(t["printers"]), 2)
        self.assertEqual(t["printers"][1]["dpi"], 300)

    def test_ascii_api(self):
        op, csrf = self.client()
        r = self.call(op, csrf, "/api/ascii", {"mode": "box", "text": "Hi", "style": "double"})
        self.assertTrue(r["text"].startswith("╔"))

    def test_roles(self):
        op, csrf = self.client("mpa", "Mpa-12345")
        self.call(op, csrf, "/api/users", expect=403)
        self.call(op, csrf, "/api/settings", {"title": "X"}, expect=403)
        self.call(op, csrf, "/api/render", {"template_id": 2})

    def test_settings_and_password_change(self):
        op, csrf = self.client()
        self.call(op, csrf, "/api/settings", {"title": "Praxis Test", "chain": ["download"]})
        self.assertIn("Praxis Test", open(os.path.join(TMP, "linlabel.ini"), encoding="utf-8").read())
        self.call(op, csrf, "/api/account/password", {"current": "falsch", "new": "Neu-123456"}, expect=400)
        u = self.call(op, csrf, "/api/users", {"username": "tmp1", "role": "user"})
        self.assertTrue(u["password"])
        op2, csrf2 = self.client("tmp1", u["password"])
        self.call(op2, csrf2, "/api/account/password", {"current": u["password"], "new": "Anders-9876"})
        self.client("tmp1", "Anders-9876")


if __name__ == "__main__":
    unittest.main()
