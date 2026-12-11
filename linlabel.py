#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
LinLabel – Etiketten erstellen und drucken (Zebra ZPL)
=====================================================

Eigenständiges Gegenstück zu einem Druckdienst: LinLabel erzeugt Etiketten
(Vorlagen, freier Editor, ASCII-Generator, Stapeldruck) und schickt sie
  * an LinPrint (HTTP/HTTPS-Druck-API, /printZPL),
  * an Zebra Browser Print (im Browser des Arbeitsplatzes),
  * an einen beliebigen Druckdienst per URL, direkt an TCP 9100
  * oder als .zpl-Datei zum Herunterladen.

Nur Python-Standardbibliothek (ab 3.9). Weboberfläche: static/, Schriften: fonts/.

  linlabel serve            Dienst starten (systemd: linlabel.service)
  linlabel status           Zustand, Adressen
  linlabel passwd [user]    Passwort setzen
  linlabel --help           alle Befehle

Credits: adrithekid
"""

import argparse
import base64
import configparser
import datetime
import getpass
import glob
import hashlib
import hmac
import io
import ipaddress
import json
import logging
import logging.handlers
import mimetypes
import os
import re
import secrets
import shutil
import socket
import sqlite3
import ssl
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

NAME = "LinLabel"
VERSION = "1.0.0"
SERVICE = "linlabel"
SERVICE_USER = "linlabel"
CODE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = "/opt/linlabel"
ROOT = os.environ.get("LINLABEL_ROOT") or (DEFAULT_ROOT if os.path.isdir(DEFAULT_ROOT) else CODE_DIR)

log = logging.getLogger("linlabel")

# ---------------------------------------------------------------------------
# Konfiguration
# ---------------------------------------------------------------------------

DEFAULTS = {
    "general": {"title": "LinLabel", "language": "de"},
    "network": {"bind": "::", "http_port": "34400", "https_port": "34401",
                "https_enabled": "true", "http_redirect": "true"},
    "security": {"session_idle_minutes": "15", "session_max_hours": "12",
                 "lockout_attempts": "5", "lockout_seconds": "300", "secret": ""},
    "update": {"repo": "LinPrint/LinLabel"},
    "logging": {"level": "INFO", "retention_days": "14"},
}

CONFIG_HELP = {
    "general.title": "Titel in der Weboberfläche",
    "network.bind": "Adresse: '::' = alle (IPv4+IPv6), '0.0.0.0' = alle IPv4, '127.0.0.1' = nur lokal",
    "network.http_port": "HTTP-Port (leitet auf HTTPS um, wenn HTTPS aktiv ist)",
    "network.https_port": "HTTPS-Port der Weboberfläche",
    "network.https_enabled": "HTTPS einschalten (true/false)",
    "network.http_redirect": "HTTP auf HTTPS umleiten (true/false)",
    "security.session_idle_minutes": "Automatische Abmeldung nach Inaktivität (Minuten)",
    "security.session_max_hours": "Maximale Sitzungsdauer (Stunden)",
    "security.lockout_attempts": "Fehlversuche bis zur Sperre",
    "security.lockout_seconds": "Dauer der Sperre (Sekunden)",
    "update.repo": "GitHub-Repository für Updates (owner/name)",
    "logging.level": "DEBUG, INFO, WARNING, ERROR",
    "logging.retention_days": "Logdateien so viele Tage behalten",
}


def p(*parts):
    return os.path.join(ROOT, *parts)


class Config:
    def __init__(self, path=None):
        self.path = path or p("linlabel.ini")
        self.cp = configparser.ConfigParser(interpolation=None)
        for s, kv in DEFAULTS.items():
            self.cp[s] = dict(kv)
        if os.path.exists(self.path):
            self.cp.read(self.path, encoding="utf-8")

    def get(self, sec, key, fallback=None):
        return self.cp.get(sec, key, fallback=fallback if fallback is not None else DEFAULTS.get(sec, {}).get(key, ""))

    def getint(self, sec, key):
        try:
            return int(self.get(sec, key))
        except ValueError:
            return int(DEFAULTS[sec][key])

    def getbool(self, sec, key):
        return str(self.get(sec, key)).strip().lower() in ("1", "true", "yes", "ja", "on")

    def set(self, sec, key, value):
        if not self.cp.has_section(sec):
            self.cp.add_section(sec)
        self.cp.set(sec, key, str(value))

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        buf = io.StringIO()
        buf.write("# LinLabel – Konfiguration. Ändern mit: sudo linlabel config set SCHLÜSSEL WERT\n")
        self.cp.write(buf)
        tmp = self.path + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(buf.getvalue())
            os.chmod(tmp, 0o640)
            os.replace(tmp, self.path)
        except PermissionError:
            # Dienstbenutzer darf im Programmordner keine neuen Dateien anlegen – direkt schreiben
            with open(self.path, "w", encoding="utf-8") as f:
                f.write(buf.getvalue())
        fix_owner(self.path)


def fix_owner(*paths):
    """Als root angelegte Dateien dem Dienstbenutzer geben (sonst kann der Dienst nicht schreiben)."""
    if os.name != "posix" or os.geteuid() != 0:
        return
    try:
        import pwd
        pw = pwd.getpwnam(SERVICE_USER)
    except (KeyError, ImportError):
        return
    for path in paths:
        if not os.path.exists(path):
            continue
        targets = [path]
        if os.path.isdir(path):
            for dp, dns, fns in os.walk(path):
                targets += [os.path.join(dp, n) for n in dns + fns]
        for t in targets:
            try:
                os.chown(t, pw.pw_uid, pw.pw_gid)
            except OSError:
                pass


def setup_logging(cfg, to_file=True):
    level = getattr(logging, cfg.get("logging", "level").upper(), logging.INFO)
    log.setLevel(level)
    log.handlers.clear()
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    sh = logging.StreamHandler(sys.stderr)
    sh.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
    log.addHandler(sh)
    if to_file:
        try:
            os.makedirs(p("logs"), exist_ok=True)
            fh = logging.handlers.TimedRotatingFileHandler(p("logs", "linlabel.log"), when="midnight",
                                                           backupCount=cfg.getint("logging", "retention_days"),
                                                           encoding="utf-8")
            fh.setFormatter(fmt)
            log.addHandler(fh)
        except OSError as e:
            log.warning("Logdatei nicht schreibbar: %s", e)


# ---------------------------------------------------------------------------
# Passwörter
# ---------------------------------------------------------------------------

PBKDF2_ROUNDS = 200_000


def hash_password(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    return f"pbkdf2${salt}${hashlib.pbkdf2_hmac('sha256', pw.encode(), salt.encode(), PBKDF2_ROUNDS).hex()}"


def verify_password(pw, stored):
    try:
        algo, salt, digest = stored.split("$", 2)
    except (ValueError, AttributeError):
        return False
    if algo != "pbkdf2":
        return False
    calc = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), PBKDF2_ROUNDS).hex()
    return hmac.compare_digest(calc, digest)


def random_password():
    alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "-".join("".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(4))


def password_problem(pw):
    if len(pw or "") < 8:
        return "Das Passwort muss mindestens 8 Zeichen lang sein."
    return None


# ---------------------------------------------------------------------------
# Datenbank
# ---------------------------------------------------------------------------

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user', display TEXT DEFAULT '', must_change INTEGER DEFAULT 0,
  created TEXT, last_login TEXT);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT DEFAULT '', favorite INTEGER DEFAULT 0,
  quick INTEGER DEFAULT 1, data TEXT NOT NULL, version INTEGER DEFAULT 1, created TEXT, updated TEXT,
  updated_by TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS template_versions (
  id INTEGER PRIMARY KEY, template_id INTEGER NOT NULL, version INTEGER NOT NULL, name TEXT,
  data TEXT NOT NULL, created TEXT, user TEXT);
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, is_default INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
  enabled INTEGER DEFAULT 1, position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, ts TEXT, user TEXT, ip TEXT, area TEXT, action TEXT, details TEXT, ok INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER);
"""

# Druckerprofile (Werte gemäss Zebra-Datenblättern: Druckbreite 56 mm, Auflösung 203/300 dpi)
SEED_PROFILES = [
    ("Zebra ZD411 · 203 dpi", {"model": "ZD411", "dpi": 203, "max_width_mm": 56, "speed": 4, "max_speed": 6,
                               "darkness": 15, "media": "gap", "method": "DT", "offset_x_mm": 0,
                               "offset_y_mm": 0, "send_settings": False}, 1),
    ("Zebra ZD411 · 300 dpi", {"model": "ZD411", "dpi": 300, "max_width_mm": 56, "speed": 3, "max_speed": 4,
                               "darkness": 15, "media": "gap", "method": "DT", "offset_x_mm": 0,
                               "offset_y_mm": 0, "send_settings": False}, 0),
    ("Zebra ZD410 · 203 dpi", {"model": "ZD410", "dpi": 203, "max_width_mm": 56, "speed": 4, "max_speed": 4,
                               "darkness": 15, "media": "gap", "method": "DT", "offset_x_mm": 0,
                               "offset_y_mm": 0, "send_settings": False}, 0),
    ("Zebra ZD410 · 300 dpi", {"model": "ZD410", "dpi": 300, "max_width_mm": 56, "speed": 3, "max_speed": 3,
                               "darkness": 15, "media": "gap", "method": "DT", "offset_x_mm": 0,
                               "offset_y_mm": 0, "send_settings": False}, 0),
    ("Generischer ZPL-Drucker · 203 dpi", {"model": "ZPL", "dpi": 203, "max_width_mm": 104, "speed": 4,
                                           "max_speed": 8, "darkness": 15, "media": "gap", "method": "DT",
                                           "offset_x_mm": 0, "offset_y_mm": 0, "send_settings": False}, 0),
]

SEED_SERVICES = [
    ("Zebra Browser Print", "browserprint", {"device": "", "mode": "browser"}, 1, 1),
    ("LinPrint", "linprint", {"url": "https://linprint.local:33599", "api_key": "", "printer": "",
                              "mode": "browser", "verify_tls": False}, 0, 0),
]


def _el(**kw):
    kw.setdefault("id", secrets.token_hex(4))
    kw.setdefault("rotate", 0)
    return kw


def seed_templates():
    return [
        ("Adressetikett", "Adressen", 1, {
            "width_mm": 57, "height_mm": 32, "orientation": 0,
            "variables": {"name": {"label": "Name", "required": True},
                          "strasse": {"label": "Strasse / Nr."},
                          "plz_ort": {"label": "PLZ / Ort", "required": True}},
            "elements": [
                _el(type="text", x=3, y=4, w=51, h=7, text="{{name}}", size_mm=5.5, align="L"),
                _el(type="text", x=3, y=13, w=51, h=6, text="{{strasse}}", size_mm=4.2, align="L"),
                _el(type="text", x=3, y=20, w=51, h=6, text="{{plz_ort}}", size_mm=4.2, align="L"),
            ]}),
        ("Absender klein", "Adressen", 0, {
            "width_mm": 51, "height_mm": 25, "orientation": 0,
            "variables": {"absender": {"label": "Absender", "default": "Praxis Muster"},
                          "zeile2": {"label": "Zeile 2", "default": "Bahnhofstrasse 1"},
                          "zeile3": {"label": "Zeile 3", "default": "7000 Chur"}},
            "elements": [
                _el(type="text", x=2.5, y=2.5, w=46, h=5, text="{{absender}}", size_mm=3.8, align="L"),
                _el(type="line", x=2.5, y=8, w=46, h=0.3, thickness_mm=0.3, orient="h"),
                _el(type="text", x=2.5, y=10, w=46, h=5, text="{{zeile2}}", size_mm=3.4, align="L"),
                _el(type="text", x=2.5, y=15.5, w=46, h=5, text="{{zeile3}}", size_mm=3.4, align="L"),
            ]}),
        ("Proben-Etikett Code128", "Labor", 1, {
            "width_mm": 50, "height_mm": 25, "orientation": 0,
            "variables": {"name": {"label": "Name, Vorname", "required": True},
                          "geburt": {"label": "Geburtsdatum"},
                          "auftrag": {"label": "Auftragsnummer", "required": True}},
            "elements": [
                _el(type="text", x=2, y=1.8, w=46, h=4.5, text="{{name}}", size_mm=3.6, align="L"),
                _el(type="text", x=2, y=6.3, w=30, h=4, text="{{geburt}}", size_mm=3, align="L"),
                _el(type="text", x=30, y=6.3, w=18, h=4, text="{{datum}}", size_mm=2.6, align="R"),
                _el(type="barcode", symbology="code128", x=2, y=11, w=46, h=12, data="{{auftrag}}",
                    module_mm=0.25, hri=True),
            ]}),
        ("Inventar QR", "Allgemein", 1, {
            "width_mm": 57, "height_mm": 32, "orientation": 0,
            "variables": {"titel": {"label": "Gerät", "default": "Drucker Empfang"},
                          "inventar": {"label": "Inventar-Nr.", "default": "INV-0001"}},
            "elements": [
                _el(type="barcode", symbology="qr", x=2.5, y=3, w=26, h=26, data="{{inventar}}",
                    module_mm=1.0, ecc="M"),
                _el(type="text", x=30, y=4, w=25, h=12, text="{{titel}}", size_mm=4, align="L"),
                _el(type="box", x=30, y=19, w=25, h=9, thickness_mm=0.5, radius=3),
                _el(type="text", x=31, y=21.3, w=23, h=5, text="{{inventar}}", size_mm=3.6, align="C"),
            ]}),
        ("ASCII-Badge", "Spass", 0, {
            "width_mm": 57, "height_mm": 32, "orientation": 0,
            "variables": {},
            "elements": [
                _el(type="ascii", x=2.5, y=2, w=52, h=17,
                    text=" _     _       _          _          _ \n| |   (_)_ __ | |    __ _| |__   ___| |\n| |   | | '_ \\| |   / _` | '_ \\ / _ \\ |\n| |___| | | | | |__| (_| | |_) |  __/ |\n|_____|_|_| |_|_____\\__,_|_.__/ \\___|_|",
                    font="terminus16", scale=1, invert=False),
                _el(type="ascii", x=2.5, y=22, w=52, h=7, text="╔══════ by adrithekid ══════╗",
                    font="terminus16b", scale=1, invert=False),
            ]}),
    ]


class DB:
    def __init__(self, path=None):
        self.path = path or p("data", "linlabel.db")
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        self.lock = threading.RLock()
        self.con = sqlite3.connect(self.path, check_same_thread=False, timeout=15)
        self.con.row_factory = sqlite3.Row
        self.con.execute("PRAGMA journal_mode=WAL")
        self.con.executescript(SCHEMA)
        self.con.commit()

    def q(self, sql, args=(), one=False):
        with self.lock:
            cur = self.con.execute(sql, args)
            rows = cur.fetchall()
        return (rows[0] if rows else None) if one else rows

    def x(self, sql, args=()):
        with self.lock:
            cur = self.con.execute(sql, args)
            self.con.commit()
            return cur.lastrowid

    def setting(self, key, default=None):
        r = self.q("SELECT value FROM settings WHERE key=?", (key,), one=True)
        if not r:
            return default
        try:
            return json.loads(r["value"])
        except ValueError:
            return default

    def set_setting(self, key, value):
        self.x("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
               (key, json.dumps(value)))

    def audit(self, user, ip, area, action, details="", ok=True):
        self.x("INSERT INTO audit(ts,user,ip,area,action,details,ok) VALUES(?,?,?,?,?,?,?)",
               (now_iso(), user or "", ip or "", area, action, str(details)[:500], 1 if ok else 0))
        self.x("DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY id DESC LIMIT 5000)")

    def seed(self):
        if not self.q("SELECT 1 FROM profiles LIMIT 1"):
            for name, data, d in SEED_PROFILES:
                self.x("INSERT INTO profiles(name,data,is_default) VALUES(?,?,?)", (name, json.dumps(data), d))
        if not self.q("SELECT 1 FROM services LIMIT 1"):
            for i, (name, typ, data, en, _) in enumerate(SEED_SERVICES):
                self.x("INSERT INTO services(name,type,data,enabled,position) VALUES(?,?,?,?,?)",
                       (name, typ, json.dumps(data), en, i))
        if not self.q("SELECT 1 FROM templates LIMIT 1") and not self.setting("seeded_templates"):
            for name, cat, fav, data in seed_templates():
                ts = now_iso()
                self.x("INSERT INTO templates(name,category,favorite,quick,data,created,updated,updated_by) "
                       "VALUES(?,?,?,?,?,?,?,?)", (name, cat, fav, 1, json.dumps(data), ts, ts, "system"))
            self.set_setting("seeded_templates", True)
        if self.setting("print_chain") is None:
            self.set_setting("print_chain", ["service:1", "download"])


def now_iso():
    return datetime.datetime.now().replace(microsecond=0).isoformat(sep=" ")


def row_dict(r, json_field="data"):
    d = dict(r)
    if json_field in d and isinstance(d[json_field], str):
        try:
            d[json_field] = json.loads(d[json_field])
        except ValueError:
            d[json_field] = {}
    return d


# ---------------------------------------------------------------------------
# Bitmap-Schriften (Terminus) und Rastergrafik
# ---------------------------------------------------------------------------

_FONTS = {}
BITMAP_FONTS = {"terminus16": "Terminus 8×16", "terminus16b": "Terminus Fett 8×16",
                "terminus24b": "Terminus Fett 12×24"}


def bitmap_font(name):
    name = name if name in BITMAP_FONTS else "terminus16"
    if name not in _FONTS:
        with open(os.path.join(CODE_DIR, "fonts", name + ".json"), encoding="utf-8") as f:
            _FONTS[name] = json.load(f)
    return _FONTS[name]


class Bitmap:
    """1-Bit-Bild, Zeilen als Listen von 0/1."""

    def __init__(self, w, h, fill=0):
        self.w, self.h = max(1, int(w)), max(1, int(h))
        self.rows = [bytearray([fill]) * self.w for _ in range(self.h)]

    def rotate(self, deg):
        deg %= 360
        if deg == 0:
            return self
        if deg == 180:
            b = Bitmap(self.w, self.h)
            b.rows = [bytearray(reversed(r)) for r in reversed(self.rows)]
            return b
        b = Bitmap(self.h, self.w)
        for y in range(self.h):
            row = self.rows[y]
            for x in range(self.w):
                if row[x]:
                    if deg == 90:      # im Uhrzeigersinn
                        b.rows[x][self.h - 1 - y] = 1
                    else:              # 270
                        b.rows[self.w - 1 - x][y] = 1
        return b

    def invert(self):
        for r in self.rows:
            for i in range(len(r)):
                r[i] ^= 1
        return self

    def to_gfa(self):
        bpr = (self.w + 7) // 8
        out = []
        for r in self.rows:
            bits = bytearray(bpr)
            for x in range(self.w):
                if r[x]:
                    bits[x >> 3] |= 0x80 >> (x & 7)
            out.append(bits.hex().upper())
        total = bpr * self.h
        return f"^GFA,{total},{total},{bpr},{''.join(out)}"


def render_mono(text, font="terminus16", scale=1, invert=False, pad=0):
    f = bitmap_font(font)
    gw, gh = f["w"], f["h"]
    bpr = (gw + 7) // 8
    lines = (text or "").replace("\r", "").split("\n")
    cols = max(1, max(len(l) for l in lines))
    s = max(1, int(scale))
    bm = Bitmap((cols * gw + 2 * pad) * s, (len(lines) * gh + 2 * pad) * s)
    glyphs = f["glyphs"]
    for li, line in enumerate(lines):
        for ci, ch in enumerate(line):
            g = glyphs.get(ch) or glyphs.get("?")
            if not g or ch == " ":
                continue
            data = bytes.fromhex(g)
            for gy in range(gh):
                rowbits = int.from_bytes(data[gy * bpr:(gy + 1) * bpr], "big")
                if not rowbits:
                    continue
                for gx in range(gw):
                    if rowbits & (1 << (bpr * 8 - 1 - gx)):
                        x0 = (pad + ci * gw + gx) * s
                        y0 = (pad + li * gh + gy) * s
                        for yy in range(y0, y0 + s):
                            r = bm.rows[yy]
                            for xx in range(x0, x0 + s):
                                r[xx] = 1
    if invert:
        bm.invert()
    return bm


def gray_to_bitmap(gray, gw, gh, tw, th, threshold=128, dither=True):
    """Graustufenbild (Bytes, 0=schwarz) auf Zielgrösse skalieren und in 1 Bit umwandeln."""
    tw, th = max(1, int(tw)), max(1, int(th))
    vals = [[0.0] * tw for _ in range(th)]
    for y in range(th):
        sy = min(gh - 1, int((y + 0.5) * gh / th))
        base = sy * gw
        for x in range(tw):
            sx = min(gw - 1, int((x + 0.5) * gw / tw))
            vals[y][x] = float(gray[base + sx])
    bm = Bitmap(tw, th)
    for y in range(th):
        row = vals[y]
        for x in range(tw):
            old = row[x]
            new = 0.0 if old < threshold else 255.0
            if new == 0.0:
                bm.rows[y][x] = 1
            if dither:
                err = old - new
                if x + 1 < tw:
                    row[x + 1] += err * 7 / 16
                if y + 1 < th:
                    nxt = vals[y + 1]
                    if x > 0:
                        nxt[x - 1] += err * 3 / 16
                    nxt[x] += err * 5 / 16
                    if x + 1 < tw:
                        nxt[x + 1] += err * 1 / 16
    return bm


# ---------------------------------------------------------------------------
# FIGlet (ASCII-Art)
# ---------------------------------------------------------------------------

class FigletFont:
    EXTRA = [196, 214, 220, 228, 246, 252, 223]

    def __init__(self, path):
        with open(path, encoding="latin-1") as f:
            lines = f.read().replace("\r", "").split("\n")
        hdr = lines[0].split()
        if not hdr or not hdr[0].startswith("flf2a"):
            raise ValueError("keine FIGlet-Schrift")
        self.hardblank = hdr[0][5]
        self.height = int(hdr[1])
        old = int(hdr[4])
        comments = int(hdr[5])
        full = int(hdr[7]) if len(hdr) > 7 else None
        if full is None:
            full = 0 if old == -1 else 64 if old == 0 else (old & 63) | 128
        self.smush = bool(full & 128)
        self.fit = bool(full & 64) or self.smush
        self.rules = full & 63
        self.comment = lines[1] if comments else ""
        self.chars = {}
        i = 1 + comments
        codes = list(range(32, 127)) + self.EXTRA

        def read_char(start):
            rows = []
            for k in range(self.height):
                ln = lines[start + k] if start + k < len(lines) else ""
                ln = ln.rstrip()
                end = ln[-1:] if ln else ""
                while end and ln.endswith(end):
                    ln = ln[:-1]
                rows.append(ln)
            w = max(len(r) for r in rows)
            return [r.ljust(w) for r in rows]

        for c in codes:
            if i + self.height > len(lines):
                break
            self.chars[c] = read_char(i)
            i += self.height
        while i < len(lines):
            tag = lines[i].split()
            if not tag:
                i += 1
                continue
            try:
                t = tag[0]
                code = int(t, 16) if t.lower().startswith("0x") else int(t, 8) if t.startswith("0") and len(t) > 1 else int(t)
            except ValueError:
                break
            if i + 1 + self.height > len(lines):
                break
            if code >= 0:
                self.chars[code] = read_char(i + 1)
            i += 1 + self.height

    def _smush_chars(self, l, r):
        if l == " ":
            return r
        if r == " ":
            return l
        if not self.smush:
            return None
        hb = self.hardblank
        if self.rules == 0:      # universell
            if l == hb:
                return r
            if r == hb:
                return l
            return r
        if self.rules & 32 and l == hb and r == hb:
            return l
        if l == hb or r == hb:
            return None
        if self.rules & 1 and l == r:
            return l
        if self.rules & 2:
            if l == "_" and r in "|/\\[]{}()<>":
                return r
            if r == "_" and l in "|/\\[]{}()<>":
                return l
        if self.rules & 4:
            classes = ["|", "/\\", "[]", "{}", "()", "<>"]
            ci = next((k for k, c in enumerate(classes) if l in c), None)
            cj = next((k for k, c in enumerate(classes) if r in c), None)
            if ci is not None and cj is not None and ci != cj:
                return r if cj > ci else l
        if self.rules & 8 and l + r in ("[]", "][", "{}", "}{", "()", ")("):
            return "|"
        if self.rules & 16:
            if l + r == "/\\":
                return "|"
            if l + r == "\\/":
                return "Y"
            if l + r == "><":
                return "X"
        return None

    def _amount(self, buf, ch):
        if not buf or not buf[0] or not self.fit:
            return 0
        amt = None
        for row in range(self.height):
            left, right = buf[row], ch[row]
            lb = len(left.rstrip(" "))          # Länge ohne Leerzeichen rechts
            rb = len(right) - len(right.lstrip(" "))
            ch1 = left[lb - 1] if lb > 0 else " "
            ch2 = right[rb] if rb < len(right) else " "
            a = rb + len(left) - lb
            if ch1 == " " or ch2 == " ":
                pass
            elif self._smush_chars(ch1, ch2) is not None:
                a += 1
            amt = a if amt is None else min(amt, a)
        return max(0, min(amt or 0, len(ch[0]) if ch and ch[0] else 0))

    def _append(self, buf, ch):
        if not buf:
            return list(ch)
        amt = self._amount(buf, ch)
        out = []
        for row in range(self.height):
            left = list(buf[row])
            right = ch[row]
            for k in range(amt):
                idx = len(left) - amt + k
                if 0 <= idx < len(left):
                    m = self._smush_chars(left[idx], right[k])
                    left[idx] = m if m is not None else (right[k] if left[idx] == " " else left[idx])
            out.append("".join(left) + right[amt:])
        return out

    def render_line(self, text):
        buf = []
        for c in text:
            g = self.chars.get(ord(c)) or self.chars.get(ord("?"))
            if g:
                buf = self._append(buf, g)
        return [r.replace(self.hardblank, " ").rstrip() for r in buf] if buf else []

    def render(self, text, width=0):
        out = []
        for para in (text or "").replace("\r", "").split("\n"):
            if not width:
                out += self.render_line(para)
                continue
            line = ""
            for word in para.split(" "):
                cand = (line + " " + word) if line else word
                if line and max((len(r) for r in self.render_line(cand)), default=0) > width:
                    out += self.render_line(line)
                    line = word
                else:
                    line = cand
            out += self.render_line(line)
        while out and not out[-1].strip():
            out.pop()
        while out and not out[0].strip():
            out.pop(0)
        ind = min((len(l) - len(l.lstrip(" ")) for l in out if l.strip()), default=0)
        return "\n".join(l[ind:] for l in out)


_FIGLET = {}


def figlet_fonts():
    res = []
    for f in sorted(glob.glob(os.path.join(CODE_DIR, "fonts", "figlet", "*.flf"))):
        res.append(os.path.splitext(os.path.basename(f))[0])
    return res


def figlet(text, font="standard", width=0):
    if font not in figlet_fonts():
        font = "standard"
    if font not in _FIGLET:
        _FIGLET[font] = FigletFont(os.path.join(CODE_DIR, "fonts", "figlet", font + ".flf"))
    return _FIGLET[font].render(text, width)


BOX_STYLES = {
    "single": "┌┐└┘─│", "double": "╔╗╚╝═║", "round": "╭╮╰╯─│", "bold": "┏┓┗┛━┃",
    "ascii": "++++-|", "stars": "******", "hash": "######",
}
SEPARATORS = {
    "single": "─", "double": "═", "bold": "━", "dash": "-", "equal": "=", "star": "*", "tilde": "~",
    "dot": "•", "wave": "~-", "zigzag": "/\\", "arrows": "<>", "block": "█", "shade": "░▒▓▒",
}
BADGES = {
    "brackets": ("[ ", " ]"), "angle": ("<< ", " >>"), "stars": ("* ", " *"), "diamonds": ("♦ ", " ♦"), "arrows": ("→ ", " ←"),
    "blocks": ("▌", "▐"), "dots": ("• ", " •"), "hash": ("## ", " ##"),
}


def ascii_box(text, style="single", padding=1, align="C", width=0):
    c = BOX_STYLES.get(style, BOX_STYLES["single"])
    lines = (text or "").replace("\r", "").split("\n")
    inner = max(len(l) for l in lines) + 2 * padding
    if width:
        inner = max(inner, width - 2)
    out = [c[0] + c[4] * inner + c[1]]
    for l in lines:
        space = inner - 2 * padding
        body = l.center(space) if align == "C" else l.rjust(space) if align == "R" else l.ljust(space)
        out.append(c[5] + " " * padding + body + " " * padding + c[5])
    out.append(c[2] + c[4] * inner + c[3])
    return "\n".join(out)


def ascii_separator(style="single", width=28, label=""):
    pat = SEPARATORS.get(style, "─")
    width = max(4, int(width or 28))
    line = (pat * (width // len(pat) + 2))[:width]
    if label:
        lab = f" {label} "
        start = max(0, (width - len(lab)) // 2)
        line = line[:start] + lab + line[start + len(lab):]
        line = line[:max(width, len(lab))]
    return line


def ascii_badge(text, style="brackets"):
    a, b = BADGES.get(style, BADGES["brackets"])
    return f"{a}{text}{b}"


# ---------------------------------------------------------------------------
# ZPL-Renderer
# ---------------------------------------------------------------------------

VAR_RE = re.compile(r"\{\{\s*([\wäöüÄÖÜéèà\-]+)\s*\}\}")
ROT = {0: "N", 90: "R", 180: "I", 270: "B"}


def template_vars(tpl):
    names = []
    for el in tpl.get("elements", []):
        for key in ("text", "data"):
            for m in VAR_RE.finditer(str(el.get(key, ""))):
                n = m.group(1)
                if n.lower() not in BUILTIN_VARS and n not in names:
                    names.append(n)
    return names


BUILTIN_VARS = ("datum", "zeit", "jahr", "nr", "benutzer", "datum_iso")


def zpl_escape(s):
    out = []
    for ch in s:
        if ch in "^~_\\":
            out.append("_%02X" % ord(ch))
        elif ch == "\n":
            out.append("\\&")
        elif ord(ch) < 32:
            continue
        else:
            out.append(ch)
    return "".join(out)


class RenderError(Exception):
    pass


class Renderer:
    def __init__(self, tpl, profile, scale=1.0, user="", now=None):
        self.tpl = tpl
        self.prof = profile
        self.dpi = int(profile.get("dpi") or 203)
        self.dpmm = self.dpi / 25.4
        self.s = float(scale or 1.0)
        self.user = user
        self.now = now or datetime.datetime.now()
        self.warnings = []
        self.ox = round(float(profile.get("offset_x_mm") or 0) * self.dpmm)
        self.oy = round(float(profile.get("offset_y_mm") or 0) * self.dpmm)

    def d(self, mm):
        return int(round(float(mm or 0) * self.s * self.dpmm))

    def size(self):
        return self.d(self.tpl.get("width_mm", 50)), self.d(self.tpl.get("height_mm", 25))

    def subst(self, text, vars_, nr):
        low = {k.lower(): v for k, v in (vars_ or {}).items()}
        builtin = {"datum": self.now.strftime("%d.%m.%Y"), "datum_iso": self.now.strftime("%Y-%m-%d"),
                   "zeit": self.now.strftime("%H:%M"), "jahr": self.now.strftime("%Y"),
                   "nr": str(nr), "benutzer": self.user}

        def rep(m):
            k = m.group(1).lower()
            if k in low and low[k] not in (None, ""):
                return str(low[k])
            if k in builtin:
                return builtin[k]
            dv = (self.tpl.get("variables", {}).get(m.group(1)) or {}).get("default", "")
            return str(dv or "")
        return VAR_RE.sub(rep, str(text or ""))

    def label(self, vars_=None, copies=1, nr=1):
        w, h = self.size()
        maxw = int(round(float(self.prof.get("max_width_mm") or 0) * self.dpmm)) or w
        pw = min(w, maxw)
        if w > maxw + int(round(2 * self.dpmm)):   # 57-mm-Etiketten auf 56 mm Druckbreite sind üblich
            msg = (f"Etikett ({self.tpl.get('width_mm')} mm) ist breiter als die Druckbreite des Profils "
                   f"({self.prof.get('max_width_mm')} mm) – rechts wird abgeschnitten.")
            if msg not in self.warnings:
                self.warnings.append(msg)
        out = []
        if self.prof.get("send_settings"):
            out.append(f"~SD{int(self.prof.get('darkness', 15)):02d}")
        out.append("^XA")
        out.append("^CI28")
        if self.prof.get("send_settings"):
            out.append(f"^PR{int(self.prof.get('speed', 4))}")
            out.append({"gap": "^MNY", "mark": "^MNM", "continuous": "^MNN"}.get(self.prof.get("media"), "^MNY"))
            out.append("^MTT" if self.prof.get("method") == "TT" else "^MTD")
        out.append(f"^PW{pw}")
        out.append(f"^LL{h}")
        out.append("^LH0,0")
        out.append("^POI" if int(self.tpl.get("orientation", 0)) == 180 else "^PON")
        for el in self.tpl.get("elements", []):
            if el.get("hidden"):
                continue
            try:
                z = self.element(el, vars_, nr)
            except RenderError as e:
                self.warnings.append(str(e))
                continue
            if z:
                out.append(z)
        out.append(f"^PQ{max(1, min(999, int(copies or 1)))}")
        out.append("^XZ")
        return "\n".join(out)

    def fo(self, x, y):
        return f"^FO{max(0, self.d(x) + self.ox)},{max(0, self.d(y) + self.oy)}"

    def element(self, el, vars_, nr):
        t = el.get("type")
        rot = int(el.get("rotate", 0)) % 360
        R = ROT.get(rot, "N")
        x, y = el.get("x", 0), el.get("y", 0)
        w, h = self.d(el.get("w", 10)), self.d(el.get("h", 5))
        if t == "text":
            text = self.subst(el.get("text", ""), vars_, nr)
            if not text.strip():
                return ""
            ch = max(10, self.d(el.get("size_mm", 3.5)))
            cw = max(10, int(round(ch * float(el.get("width_pct", 100)) / 100)))
            box_w = w if rot in (0, 180) else h
            box_h = h if rot in (0, 180) else w
            lines = max(1, int(el.get("lines") or max(1, box_h // ch)))
            align = el.get("align", "L") if el.get("align") in ("L", "C", "R", "J") else "L"
            z = ""
            if el.get("invert"):
                z += f"{self.fo(x, y)}^GB{w},{h},{min(w, h)},B,0^FS"
            z += (f"{self.fo(x, y)}^A0{R},{ch},{cw}^FB{box_w},{lines},0,{align},0"
                  f"{'^FR' if el.get('invert') else ''}^FH_^FD{zpl_escape(text)}^FS")
            return z
        if t == "barcode":
            data = self.subst(el.get("data", ""), vars_, nr)
            if not data:
                return ""
            sym = el.get("symbology", "code128")
            mod = max(1, self.d(el.get("module_mm", 0.25)))
            hri = "Y" if el.get("hri") else "N"
            bh = h if rot in (0, 180) else w
            bar_h = max(10, int(bh * (0.75 if el.get("hri") else 1.0)))
            if sym == "code128":
                return f"{self.fo(x, y)}^BY{mod},3,{bar_h}^BC{R},{bar_h},{hri},N,N^FH_^FD{zpl_escape(data)}^FS"
            if sym == "code39":
                return f"{self.fo(x, y)}^BY{mod},3,{bar_h}^B3{R},N,{bar_h},{hri},N^FD{data.upper()}^FS"
            if sym == "ean13":
                digits = re.sub(r"\D", "", data)
                if len(digits) not in (12, 13):
                    raise RenderError(f"EAN-13 braucht 12 Ziffern (erhalten: '{data}')")
                return f"{self.fo(x, y)}^BY{mod},3,{bar_h}^BE{R},{bar_h},{hri},N^FD{digits[:12]}^FS"
            if sym == "qr":
                ecc = el.get("ecc", "M") if el.get("ecc") in ("L", "M", "Q", "H") else "M"
                mag = max(1, min(10, mod))
                return f"{self.fo(x, y)}^BQN,2,{mag}^FH_^FD{ecc}A,{zpl_escape(data)}^FS"
            if sym == "datamatrix":
                return f"{self.fo(x, y)}^BX{R},{mod},200^FH_^FD{zpl_escape(data)}^FS"
            raise RenderError(f"Unbekannter Barcode-Typ: {sym}")
        if t == "box":
            th = max(1, self.d(el.get("thickness_mm", 0.4)))
            if el.get("fill"):
                th = min(w, h)
            rad = max(0, min(8, int(el.get("radius", 0))))
            return f"{self.fo(x, y)}^GB{max(w, th)},{max(h, th)},{th},B,{rad}^FS"
        if t == "line":
            th = max(1, self.d(el.get("thickness_mm", 0.3)))
            o = el.get("orient", "h")
            if o == "v":
                return f"{self.fo(x, y)}^GB{th},{max(h, th)},{th},B,0^FS"
            if o in ("d", "u"):   # diagonal: d = nach rechts unten, u = nach rechts oben
                return f"{self.fo(x, y)}^GD{max(w, th)},{max(h, th)},{th},B,{'L' if o == 'd' else 'R'}^FS"
            return f"{self.fo(x, y)}^GB{max(w, th)},{th},{th},B,0^FS"
        if t == "ellipse":
            th = max(1, self.d(el.get("thickness_mm", 0.4)))
            if el.get("fill"):
                th = min(w, h)
            return f"{self.fo(x, y)}^GE{max(w, th)},{max(h, th)},{th},B^FS"
        if t == "ascii":
            text = self.subst(el.get("text", ""), vars_, nr)
            if not text.strip():
                return ""
            bm = render_mono(text, el.get("font", "terminus16"), self.ascii_scale(el), bool(el.get("invert")),
                             pad=1 if el.get("invert") else 0)
            bm = bm.rotate(rot)
            return f"{self.fo(x, y)}{bm.to_gfa()}^FS"
        if t == "image":
            img = el.get("image") or {}
            try:
                gray = base64.b64decode(img.get("gray", ""))
                gw, gh = int(img["w"]), int(img["h"])
            except (KeyError, ValueError, TypeError):
                raise RenderError("Bild fehlt oder ist beschädigt")
            if len(gray) < gw * gh:
                raise RenderError("Bilddaten unvollständig")
            tw, th_ = (w, h) if rot in (0, 180) else (h, w)
            bm = gray_to_bitmap(gray, gw, gh, tw, th_, int(el.get("threshold", 128)), bool(el.get("dither", True)))
            if el.get("invert"):
                bm.invert()
            bm = bm.rotate(rot)
            return f"{self.fo(x, y)}{bm.to_gfa()}^FS"
        raise RenderError(f"Unbekanntes Element: {t}")

    def ascii_scale(self, el):
        """Ganzzahliger Vergrösserungsfaktor: 'scale' in Druckerpunkten, bei 'auto' passend zur Box."""
        sc = el.get("scale", 1)
        if sc == "auto":
            f = bitmap_font(el.get("font", "terminus16"))
            lines = str(el.get("text", "")).split("\n")
            cols = max(1, max(len(l) for l in lines))
            w = self.d(el.get("w", 10))
            h = self.d(el.get("h", 5))
            return max(1, min(w // (cols * f["w"]), h // (len(lines) * f["h"])))
        # ganzzahlig, damit die Pixel scharf bleiben
        try:
            sc = int(sc or 1)
        except (TypeError, ValueError):
            sc = 1
        return max(1, int(round(sc * self.s)))


def render_job(tpl, profile, rows=None, copies=1, scale=1.0, start_nr=1, user="", target_mm=None):
    if target_mm:
        try:
            tw, th = float(target_mm[0]), float(target_mm[1])
            scale = min(tw / float(tpl["width_mm"]), th / float(tpl["height_mm"]))
        except (TypeError, ValueError, KeyError, ZeroDivisionError, IndexError):
            pass
    r = Renderer(tpl, profile, scale, user)
    rows = rows or [{}]
    if len(rows) > 5000:
        raise RenderError("Höchstens 5000 Etiketten pro Auftrag")
    parts = [r.label(row, copies, start_nr + i) for i, row in enumerate(rows)]
    w, h = r.size()
    return {"zpl": "\n".join(parts) + "\n", "labels": len(rows) * max(1, int(copies or 1)),
            "warnings": r.warnings, "dots": [w, h], "dpi": r.dpi, "scale": r.s}


# ---------------------------------------------------------------------------
# Druckdienste (serverseitig)
# ---------------------------------------------------------------------------

def _ssl_ctx(verify):
    if verify:
        return ssl.create_default_context()
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def http_call(url, data=None, headers=None, method=None, verify=False, timeout=8):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ssl_ctx(verify)) as resp:
            return resp.status, resp.read(1_000_000)
    except urllib.error.HTTPError as e:
        return e.code, e.read(100_000)


def service_send(svc, zpl, title=""):
    data = svc["data"]
    typ = svc["type"]
    raw = zpl.encode("utf-8")
    if typ == "linprint":
        base = data.get("url", "").rstrip("/")
        if not base:
            raise RuntimeError("Keine URL eingetragen")
        hdr = {"Content-Type": "text/plain; charset=utf-8", "X-Title": title[:80] or NAME}
        if data.get("printer"):
            hdr["X-Printer"] = data["printer"]
        if data.get("api_key"):
            hdr["X-Api-Key"] = data["api_key"]
        code, body = http_call(base + "/printZPL", raw, hdr, "POST", bool(data.get("verify_tls")))
        try:
            j = json.loads(body.decode("utf-8", "replace"))
        except ValueError:
            j = {}
        if code >= 400 or j.get("success") is False:
            raise RuntimeError(j.get("error") or f"HTTP {code}")
        job = j.get("job") or {}
        return job.get("message") or f"an LinPrint gesendet ({job.get('printer') or 'Standarddrucker'})"
    if typ == "generic":
        url = data.get("url", "")
        if not url:
            raise RuntimeError("Keine URL eingetragen")
        hdr = {"Content-Type": data.get("content_type") or "text/plain; charset=utf-8"}
        try:
            hdr.update(json.loads(data.get("headers") or "{}"))
        except ValueError:
            raise RuntimeError("Zusätzliche Header sind kein gültiges JSON")
        code, body = http_call(url, raw, hdr, "POST", bool(data.get("verify_tls")))
        if code >= 400:
            raise RuntimeError(f"HTTP {code}: {body[:120].decode('utf-8', 'replace')}")
        return f"gesendet (HTTP {code})"
    if typ == "raw9100":
        host, port = data.get("host", ""), int(data.get("port") or 9100)
        if not host:
            raise RuntimeError("Kein Host eingetragen")
        with socket.create_connection((host, port), timeout=6) as s:
            s.sendall(raw)
        return f"an {host}:{port} gesendet ({len(raw)} Bytes)"
    if typ == "browserprint":
        raise RuntimeError("Zebra Browser Print läuft im Browser des Arbeitsplatzes, nicht auf dem Server")
    raise RuntimeError(f"Unbekannter Druckdienst: {typ}")


def service_test(svc):
    data, typ = svc["data"], svc["type"]
    if typ == "linprint":
        base = data.get("url", "").rstrip("/")
        hdr = {"X-Api-Key": data["api_key"]} if data.get("api_key") else {}
        code, body = http_call(base + "/status", headers=hdr, verify=bool(data.get("verify_tls")), timeout=5)
        st = json.loads(body.decode("utf-8", "replace")) if code == 200 else {}
        code2, body2 = http_call(base + "/getPrinters", headers=hdr, verify=bool(data.get("verify_tls")), timeout=5)
        pr = json.loads(body2.decode("utf-8", "replace")) if code2 == 200 else {}
        if code != 200 and code2 != 200:
            raise RuntimeError(f"HTTP {code}/{code2}")
        return {"ok": True, "message": f"{st.get('service', 'Dienst')} {st.get('version', '')} erreichbar",
                "printers": printers_from_payload(pr), "label": pr.get("label") or ""}
    if typ == "raw9100":
        with socket.create_connection((data.get("host", ""), int(data.get("port") or 9100)), timeout=4):
            pass
        return {"ok": True, "message": "Port erreichbar", "printers": []}
    if typ == "generic":
        code, _ = http_call(data.get("url", ""), method="GET", verify=bool(data.get("verify_tls")), timeout=5)
        return {"ok": code < 500, "message": f"HTTP {code}", "printers": []}
    raise RuntimeError("Dieser Druckdienst wird im Browser geprüft")


def printers_from_payload(pr):
    det = pr.get("printerDetails") or []
    out = []
    if det:
        for d in det:
            out.append({"name": d.get("name"), "dpi": d.get("dpi"), "model": d.get("model") or d.get("type") or "",
                        "kind": d.get("kind") or d.get("lang") or ""})
    else:
        out = [{"name": n} for n in pr.get("printers", [])]
    return out


# ---------------------------------------------------------------------------
# HTTPS-Zertifikat
# ---------------------------------------------------------------------------

def local_ips():
    ips = set()
    try:
        out = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=3).stdout
        ips.update(out.split())
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.0.2.1", 9))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    good = []
    for ip in ips:
        try:
            a = ipaddress.ip_address(ip.split("%")[0])
        except ValueError:
            continue
        if not a.is_loopback and not a.is_link_local:
            good.append(str(a))
    return sorted(good, key=lambda i: (":" in i, i))


def ensure_cert():
    d = p("config", "https")
    crt, key = os.path.join(d, "linlabel.crt"), os.path.join(d, "linlabel.key")
    if os.path.exists(crt) and os.path.exists(key):
        return crt, key
    os.makedirs(d, exist_ok=True)
    host = socket.gethostname()
    san = [f"DNS:{host}", f"DNS:{host}.local", "DNS:localhost", "IP:127.0.0.1"] + [f"IP:{i}" for i in local_ips()]
    cmd = ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-days", "3650", "-nodes",
           "-keyout", key, "-out", crt, "-subj", f"/CN={host}/O=LinLabel", "-addext",
           "subjectAltName=" + ",".join(san)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("Zertifikat konnte nicht erstellt werden: " + r.stderr.strip()[-300:])
    os.chmod(key, 0o600)
    fix_owner(d)
    log.info("HTTPS-Zertifikat erstellt (%s)", ", ".join(san))
    return crt, key


def cert_info():
    crt = p("config", "https", "linlabel.crt")
    if not os.path.exists(crt):
        return None
    try:
        out = subprocess.run(["openssl", "x509", "-in", crt, "-noout", "-enddate", "-fingerprint", "-sha256"],
                             capture_output=True, text=True, timeout=5).stdout
        end = re.search(r"notAfter=(.*)", out)
        fp = re.search(r"Fingerprint=(.*)", out)
        return {"valid_until": end.group(1).strip() if end else "", "sha256": fp.group(1).strip() if fp else ""}
    except (OSError, subprocess.SubprocessError):
        return None


# ---------------------------------------------------------------------------
# Web-Server
# ---------------------------------------------------------------------------

class Sessions:
    def __init__(self):
        self.lock = threading.Lock()
        self.data = {}

    def create(self, user):
        tok = secrets.token_urlsafe(32)
        with self.lock:
            self.data[tok] = {"uid": user["id"], "csrf": secrets.token_urlsafe(24),
                              "created": time.time(), "last": time.time()}
        return tok

    def get(self, tok, idle_s, max_s, touch=True):
        with self.lock:
            s = self.data.get(tok)
            if not s:
                return None
            now = time.time()
            if now - s["last"] > idle_s or now - s["created"] > max_s:
                self.data.pop(tok, None)
                return None
            if touch:
                s["last"] = now
            return dict(s, token=tok)

    def drop(self, tok):
        with self.lock:
            self.data.pop(tok, None)

    def drop_user(self, uid, keep=None):
        with self.lock:
            for t in [t for t, s in self.data.items() if s["uid"] == uid and t != keep]:
                self.data.pop(t, None)


class Lockout:
    def __init__(self):
        self.lock = threading.Lock()
        self.fails = {}

    def blocked(self, key, attempts, seconds):
        with self.lock:
            lst = [t for t in self.fails.get(key, []) if time.time() - t < seconds]
            self.fails[key] = lst
            if len(lst) >= attempts:
                return int(seconds - (time.time() - lst[0])) + 1
        return 0

    def fail(self, key):
        with self.lock:
            self.fails.setdefault(key, []).append(time.time())

    def reset(self, key):
        with self.lock:
            self.fails.pop(key, None)


class App:
    def __init__(self, cfg, db):
        self.cfg = cfg
        self.db = db
        self.sessions = Sessions()
        self.lockout = Lockout()
        self.started = time.time()
        self.https = cfg.getbool("network", "https_enabled")

    # ------- Daten-Helfer -------
    def profiles(self):
        return [row_dict(r) for r in self.db.q("SELECT * FROM profiles ORDER BY is_default DESC, name")]

    def profile(self, pid):
        r = self.db.q("SELECT * FROM profiles WHERE id=?", (pid,), one=True) if pid else None
        r = r or self.db.q("SELECT * FROM profiles ORDER BY is_default DESC, id LIMIT 1", one=True)
        return row_dict(r) if r else {"id": 0, "name": "Standard", "data": {"dpi": 203, "max_width_mm": 56}}

    def services(self, with_secrets=False):
        out = []
        for r in self.db.q("SELECT * FROM services ORDER BY position, id"):
            d = row_dict(r)
            if not with_secrets and d["data"].get("api_key"):
                d["data"] = dict(d["data"], api_key_set=True)
                # Für den Browser-Druck braucht der Arbeitsplatz den Schlüssel – nur angemeldeten Benutzern.
            out.append(d)
        return out

    def service(self, sid):
        r = self.db.q("SELECT * FROM services WHERE id=?", (sid,), one=True)
        return row_dict(r) if r else None


APP = None


class Handler(BaseHTTPRequestHandler):
    server_version = f"{NAME}/{VERSION}"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        log.debug("%s %s", self.client_ip, fmt % args)

    @property
    def app(self):
        return APP

    @property
    def client_ip(self):
        ip = self.client_address[0]
        return ip[7:] if ip.startswith("::ffff:") else ip

    # ------- Antworten -------
    def sec_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
                         "script-src 'self'; connect-src 'self' https: http:; frame-ancestors 'none'; "
                         "base-uri 'none'; form-action 'self'")
        if self.app.https and isinstance(self.connection, ssl.SSLSocket):
            self.send_header("Strict-Transport-Security", "max-age=31536000")

    def send_body(self, body, ctype="text/html; charset=utf-8", code=200, headers=None, cache=False):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=3600" if cache else "no-store")
        self.sec_headers()
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, obj, code=200, headers=None):
        self.send_body(json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8", code, headers)

    def redirect(self, loc, headers=None):
        self.send_response(303)
        self.send_header("Location", loc)
        self.send_header("Content-Length", "0")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def err(self, msg, code=400):
        self.send_json({"ok": False, "error": msg}, code)

    # ------- Anfrage -------
    def cookie(self, name):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == name:
                return v
        return ""

    def session(self, touch=True):
        cfg = self.app.cfg
        s = self.app.sessions.get(self.cookie("ll_session"), cfg.getint("security", "session_idle_minutes") * 60,
                                  cfg.getint("security", "session_max_hours") * 3600, touch)
        if not s:
            return None
        u = self.app.db.q("SELECT * FROM users WHERE id=?", (s["uid"],), one=True)
        if not u:
            return None
        s["user"] = dict(u)
        return s

    def read_body(self, limit=25_000_000):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise ValueError("Anfrage zu gross")
        return self.rfile.read(n) if n else b""

    def json_body(self):
        raw = self.read_body()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))

    def route(self):
        u = urlparse(self.path)
        return u.path.rstrip("/") or "/", {k: v[-1] for k, v in parse_qs(u.query).items()}

    def same_origin(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True
        return urlparse(origin).netloc == (self.headers.get("Host") or "")

    # ------- GET -------
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            self._get()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            log.exception("GET %s: %s", self.path, e)
            self.err("Interner Fehler", 500)

    def do_POST(self):
        try:
            self._post()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except ValueError as e:
            self.err(f"Ungültige Anfrage: {e}")
        except Exception as e:  # noqa: BLE001
            log.exception("POST %s: %s", self.path, e)
            self.err("Interner Fehler", 500)

    def static(self, rel):
        base = os.path.realpath(os.path.join(CODE_DIR, "static"))
        if rel.startswith("fonts/"):
            base = os.path.realpath(os.path.join(CODE_DIR, "fonts"))
            rel = rel[6:]
        f = os.path.realpath(os.path.join(base, rel))
        if not f.startswith(base + os.sep) or not os.path.isfile(f):
            return self.send_body("Nicht gefunden", "text/plain; charset=utf-8", 404)
        ctype = mimetypes.guess_type(f)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(f, "rb") as fh:
            self.send_body(fh.read(), ctype, cache="/vendor/" in f or rel.endswith(".json"))

    def _get(self):
        path, q = self.route()
        if path == "/api/health":
            return self.send_json({"service": NAME, "version": VERSION, "status": "ok"})
        if path.startswith("/static/"):
            return self.static(path[8:])
        if path == "/favicon.ico":
            return self.static("logo.svg")
        if path == "/login":
            if self.session(touch=False):
                return self.redirect("/")
            return self.static("login.html")
        if path == "/logout":
            s = self.session(touch=False)
            if s:
                self.app.sessions.drop(s["token"])
                self.app.db.audit(s["user"]["username"], self.client_ip, "Konto", "Abmeldung")
            return self.redirect("/login?timeout=1" if q.get("timeout") else "/login", {"Set-Cookie": self.clear_cookie()})
        s = self.session()
        if path == "/":
            if not s:
                return self.redirect("/login")
            return self.static("index.html")
        if not path.startswith("/api/"):
            return self.send_body("Nicht gefunden", "text/plain; charset=utf-8", 404)
        if not s:
            return self.err("Nicht angemeldet", 401)
        return self.api_get(path, q, s)

    def clear_cookie(self):
        return "ll_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict" + ("; Secure" if self.is_tls() else "")

    def is_tls(self):
        return isinstance(self.connection, ssl.SSLSocket)

    def api_get(self, path, q, s):
        db, app, user = self.app.db, self.app, s["user"]
        admin = user["role"] == "admin"
        if path == "/api/ping":
            return self.send_json({"ok": True})
        if path == "/api/state":
            return self.send_json({
                "ok": True, "name": NAME, "version": VERSION, "title": app.cfg.get("general", "title"),
                "user": {"id": user["id"], "username": user["username"], "role": user["role"],
                         "display": user["display"], "must_change": bool(user["must_change"])},
                "csrf": s["csrf"], "idle_minutes": app.cfg.getint("security", "session_idle_minutes"),
                "profiles": app.profiles(), "services": app.services(with_secrets=True),
                "chain": db.setting("print_chain", ["download"]),
                "default_profile": db.setting("default_profile"),
                "fonts": BITMAP_FONTS, "figlet": figlet_fonts(),
                "builtin_vars": list(BUILTIN_VARS),
                "counts": {"templates": db.q("SELECT COUNT(*) c FROM templates", one=True)["c"],
                           "prints_today": db.q("SELECT COALESCE(SUM(CAST(details AS INTEGER)),0) c FROM audit "
                                                "WHERE area='Druck' AND ok=1 AND ts>=?",
                                                (datetime.date.today().isoformat(),), one=True)["c"]},
            })
        if path == "/api/templates":
            rows = db.q("SELECT * FROM templates ORDER BY favorite DESC, category, name")
            return self.send_json({"ok": True, "templates": [row_dict(r) for r in rows]})
        m = re.fullmatch(r"/api/templates/(\d+)", path)
        if m:
            r = db.q("SELECT * FROM templates WHERE id=?", (int(m.group(1)),), one=True)
            return self.send_json({"ok": True, "template": row_dict(r)}) if r else self.err("Nicht gefunden", 404)
        m = re.fullmatch(r"/api/templates/(\d+)/versions", path)
        if m:
            rows = db.q("SELECT id,version,name,created,user FROM template_versions WHERE template_id=? "
                        "ORDER BY version DESC LIMIT 50", (int(m.group(1)),))
            return self.send_json({"ok": True, "versions": [dict(r) for r in rows]})
        if path == "/api/export":
            ids = [int(i) for i in q.get("ids", "").split(",") if i.strip().isdigit()]
            rows = db.q("SELECT * FROM templates" + (f" WHERE id IN ({','.join('?' * len(ids))})" if ids else ""),
                        tuple(ids))
            payload = {"format": "linlabel-templates", "version": 1, "app": f"{NAME} {VERSION}",
                       "exported": now_iso(),
                       "templates": [{k: v for k, v in row_dict(r).items()
                                      if k in ("name", "category", "favorite", "quick", "data")} for r in rows]}
            if q.get("config") == "1" and admin:
                payload["profiles"] = [{"name": x["name"], "data": x["data"], "is_default": x["is_default"]}
                                       for x in app.profiles()]
                payload["services"] = [{"name": x["name"], "type": x["type"], "data": x["data"],
                                        "enabled": x["enabled"]} for x in app.services(True)]
                payload["chain"] = db.setting("print_chain")
            name = "linlabel-vorlagen-" + datetime.date.today().isoformat() + ".json"
            return self.send_body(json.dumps(payload, ensure_ascii=False, indent=1), "application/json; charset=utf-8",
                                  headers={"Content-Disposition": f'attachment; filename="{name}"'})
        if path == "/api/audit":
            if not admin:
                return self.err("Nur für Administratoren", 403)
            lim = max(1, min(1000, int(q.get("limit", 200))))
            rows = db.q("SELECT * FROM audit ORDER BY id DESC LIMIT ?", (lim,))
            return self.send_json({"ok": True, "entries": [dict(r) for r in rows]})
        if path == "/api/users":
            if not admin:
                return self.err("Nur für Administratoren", 403)
            rows = db.q("SELECT id,username,role,display,must_change,created,last_login FROM users ORDER BY username")
            return self.send_json({"ok": True, "users": [dict(r) for r in rows]})
        if path == "/api/system":
            return self.send_json({"ok": True, "version": VERSION, "python": sys.version.split()[0],
                                   "root": ROOT, "uptime_s": int(time.time() - app.started),
                                   "host": socket.gethostname(), "ips": local_ips(), "cert": cert_info(),
                                   "https": app.https, "ports": [app.cfg.get("network", "https_port"),
                                                                 app.cfg.get("network", "http_port")],
                                   "repo": app.cfg.get("update", "repo")})
        m = re.fullmatch(r"/api/services/(\d+)/printers", path)
        if m:
            svc = app.service(int(m.group(1)))
            if not svc:
                return self.err("Nicht gefunden", 404)
            try:
                return self.send_json(service_test(svc))
            except Exception as e:  # noqa: BLE001
                return self.err(f"Vom Server aus nicht erreichbar: {e}", 502)
        return self.err("Nicht gefunden", 404)

    # ------- POST -------
    def _post(self):
        path, q = self.route()
        if path == "/login":
            return self.login()
        s = self.session()
        if not s:
            return self.err("Nicht angemeldet", 401)
        if not path.startswith("/api/"):
            return self.err("Nicht gefunden", 404)
        if not self.same_origin() or not hmac.compare_digest(self.headers.get("X-CSRF", ""), s["csrf"]):
            return self.err("Sicherheitsprüfung fehlgeschlagen (CSRF) – Seite neu laden", 403)
        return self.api_post(path, q, s)

    def login(self):
        app = self.app
        ctype = self.headers.get("Content-Type", "")
        raw = self.read_body(100_000)
        if "json" in ctype:
            data = json.loads(raw.decode("utf-8") or "{}")
        else:
            data = {k: v[-1] for k, v in parse_qs(raw.decode("utf-8")).items()}
        if not self.same_origin():
            return self.err("Ungültige Herkunft", 403)
        user, pw = (data.get("username") or "").strip(), data.get("password") or ""
        key = self.client_ip
        wait = app.lockout.blocked(key, app.cfg.getint("security", "lockout_attempts"),
                                   app.cfg.getint("security", "lockout_seconds"))
        if wait:
            return self.err(f"Zu viele Fehlversuche – bitte {wait} Sekunden warten.", 429)
        u = app.db.q("SELECT * FROM users WHERE username=?", (user,), one=True)
        if not u or not verify_password(pw, u["pw_hash"]):
            app.lockout.fail(key)
            app.db.audit(user, self.client_ip, "Konto", "Anmeldung fehlgeschlagen", ok=False)
            log.warning("Anmeldung fehlgeschlagen für '%s' von %s", user, self.client_ip)
            time.sleep(0.4)
            return self.err("Benutzername oder Passwort falsch.", 401)
        app.lockout.reset(key)
        tok = app.sessions.create(dict(u))
        app.db.x("UPDATE users SET last_login=? WHERE id=?", (now_iso(), u["id"]))
        app.db.audit(u["username"], self.client_ip, "Konto", "Anmeldung")
        cookie = f"ll_session={tok}; Path=/; HttpOnly; SameSite=Strict" + ("; Secure" if self.is_tls() else "")
        self.send_json({"ok": True, "redirect": "/"}, headers={"Set-Cookie": cookie})

    def need_admin(self, s):
        if s["user"]["role"] != "admin":
            self.err("Nur für Administratoren", 403)
            return False
        return True

    def api_post(self, path, q, s):
        app, db = self.app, self.app.db
        user = s["user"]
        uname = user["username"]
        data = self.json_body()

        if path == "/api/ping":
            return self.send_json({"ok": True})

        # --- Rendern & Drucken ---
        if path in ("/api/render", "/api/print"):
            tpl, tname = self.job_template(data)
            if tpl is None:
                return self.err("Vorlage nicht gefunden", 404)
            prof = app.profile(data.get("profile_id"))
            try:
                res = render_job(tpl, prof["data"], data.get("rows") or [data.get("vars") or {}],
                                 data.get("copies", 1), data.get("scale", 1.0), int(data.get("start_nr", 1) or 1),
                                 uname, data.get("target_mm"))
            except RenderError as e:
                return self.err(str(e))
            res.update(ok=True, profile=prof["name"])
            if path == "/api/render":
                return self.send_json(res)
            svc = app.service(int(data.get("service_id") or 0))
            if not svc:
                return self.err("Druckdienst nicht gefunden", 404)
            if data.get("printer") and svc["type"] == "linprint":
                svc["data"]["printer"] = str(data["printer"])[:120]
            try:
                msg = service_send(svc, res["zpl"], tname)
                db.audit(uname, self.client_ip, "Druck", f"{tname} → {svc['name']} (Server)", res["labels"])
                return self.send_json({"ok": True, "message": msg, "labels": res["labels"],
                                       "warnings": res["warnings"]})
            except Exception as e:  # noqa: BLE001
                db.audit(uname, self.client_ip, "Druck", f"{tname} → {svc['name']} (Server): {e}", 0, ok=False)
                return self.err(f"{svc['name']}: {e}", 502)

        if path == "/api/printlog":   # Druck aus dem Browser (LinPrint direkt / Browser Print / Download)
            ok = bool(data.get("ok"))
            what = f"{str(data.get('template', '?'))[:80]} → {str(data.get('output', '?'))[:60]}"
            if data.get("printer"):
                what += f" ({str(data['printer'])[:40]})"
            if not ok and data.get("error"):
                what += f": {str(data['error'])[:120]}"
            db.audit(uname, self.client_ip, "Druck", what, int(data.get("labels") or 0) if ok else 0, ok=ok)
            return self.send_json({"ok": True})

        if path == "/api/ascii":
            mode = data.get("mode", "figlet")
            text = str(data.get("text", ""))[:500]
            width = max(0, min(200, int(data.get("width") or 0)))
            if mode == "figlet":
                out = figlet(text, data.get("font", "standard"), width)
            elif mode == "box":
                out = ascii_box(text, data.get("style", "single"), int(data.get("padding", 1)),
                                data.get("align", "C"), width)
            elif mode == "separator":
                out = ascii_separator(data.get("style", "single"), width or 28, text)
            elif mode == "badge":
                out = ascii_badge(text, data.get("style", "brackets"))
            else:
                return self.err("Unbekannter Modus")
            if data.get("frame") and mode != "box":
                out = ascii_box(out, data.get("frame"), 1, "L")
            return self.send_json({"ok": True, "text": out,
                                   "cols": max((len(l) for l in out.split("\n")), default=0),
                                   "rows": len(out.split("\n"))})

        # --- Vorlagen ---
        if path == "/api/templates":
            name = str(data.get("name", "")).strip()[:120]
            tpl = data.get("data")
            if not name or not isinstance(tpl, dict):
                return self.err("Name und Inhalt erforderlich")
            err = validate_template(tpl)
            if err:
                return self.err(err)
            ts = now_iso()
            tid = data.get("id")
            cat = str(data.get("category", ""))[:60]
            fav, quick = 1 if data.get("favorite") else 0, 0 if data.get("quick") is False else 1
            if tid:
                old = db.q("SELECT * FROM templates WHERE id=?", (int(tid),), one=True)
                if not old:
                    return self.err("Nicht gefunden", 404)
                db.x("INSERT INTO template_versions(template_id,version,name,data,created,user) VALUES(?,?,?,?,?,?)",
                     (old["id"], old["version"], old["name"], old["data"], old["updated"], old["updated_by"]))
                db.x("DELETE FROM template_versions WHERE template_id=? AND id NOT IN (SELECT id FROM "
                     "template_versions WHERE template_id=? ORDER BY version DESC LIMIT 50)", (old["id"], old["id"]))
                db.x("UPDATE templates SET name=?,category=?,favorite=?,quick=?,data=?,version=version+1,updated=?,"
                     "updated_by=? WHERE id=?", (name, cat, fav, quick, json.dumps(tpl), ts, uname, old["id"]))
                tid = old["id"]
                db.audit(uname, self.client_ip, "Vorlagen", "Geändert", name)
            else:
                tid = db.x("INSERT INTO templates(name,category,favorite,quick,data,created,updated,updated_by) "
                           "VALUES(?,?,?,?,?,?,?,?)", (name, cat, fav, quick, json.dumps(tpl), ts, ts, uname))
                db.audit(uname, self.client_ip, "Vorlagen", "Angelegt", name)
            r = db.q("SELECT * FROM templates WHERE id=?", (tid,), one=True)
            return self.send_json({"ok": True, "template": row_dict(r)})
        m = re.fullmatch(r"/api/templates/(\d+)/(delete|favorite|duplicate|restore)", path)
        if m:
            tid, act = int(m.group(1)), m.group(2)
            r = db.q("SELECT * FROM templates WHERE id=?", (tid,), one=True)
            if not r:
                return self.err("Nicht gefunden", 404)
            if act == "delete":
                db.x("DELETE FROM templates WHERE id=?", (tid,))
                db.x("DELETE FROM template_versions WHERE template_id=?", (tid,))
                db.audit(uname, self.client_ip, "Vorlagen", "Gelöscht", r["name"])
                return self.send_json({"ok": True})
            if act == "favorite":
                db.x("UPDATE templates SET favorite=? WHERE id=?", (0 if r["favorite"] else 1, tid))
                return self.send_json({"ok": True, "favorite": not r["favorite"]})
            if act == "duplicate":
                ts = now_iso()
                nid = db.x("INSERT INTO templates(name,category,favorite,quick,data,created,updated,updated_by) "
                           "VALUES(?,?,?,?,?,?,?,?)", (r["name"] + " (Kopie)", r["category"], 0, r["quick"],
                                                        r["data"], ts, ts, uname))
                db.audit(uname, self.client_ip, "Vorlagen", "Dupliziert", r["name"])
                return self.send_json({"ok": True, "id": nid})
            if act == "restore":
                v = db.q("SELECT * FROM template_versions WHERE template_id=? AND version=?",
                         (tid, int(data.get("version", 0))), one=True)
                if not v:
                    return self.err("Version nicht gefunden", 404)
                db.x("INSERT INTO template_versions(template_id,version,name,data,created,user) VALUES(?,?,?,?,?,?)",
                     (tid, r["version"], r["name"], r["data"], r["updated"], r["updated_by"]))
                db.x("UPDATE templates SET data=?,version=version+1,updated=?,updated_by=? WHERE id=?",
                     (v["data"], now_iso(), uname, tid))
                db.audit(uname, self.client_ip, "Vorlagen", f"Version {v['version']} wiederhergestellt", r["name"])
                return self.send_json({"ok": True})
        if path == "/api/import":
            items = data.get("templates")
            if not isinstance(items, list):
                return self.err("Keine Vorlagen in der Datei gefunden")
            n = 0
            for it in items[:500]:
                tpl = it.get("data")
                if not isinstance(tpl, dict) or validate_template(tpl):
                    continue
                ts = now_iso()
                db.x("INSERT INTO templates(name,category,favorite,quick,data,created,updated,updated_by) "
                     "VALUES(?,?,?,?,?,?,?,?)", (str(it.get("name", "Import"))[:120], str(it.get("category", ""))[:60],
                                                 1 if it.get("favorite") else 0, 0 if it.get("quick") is False else 1,
                                                 json.dumps(tpl), ts, ts, uname))
                n += 1
            cfgn = 0
            if user["role"] == "admin" and data.get("import_config"):
                for pr in data.get("profiles") or []:
                    if isinstance(pr.get("data"), dict) and pr.get("name"):
                        db.x("INSERT INTO profiles(name,data,is_default) VALUES(?,?,0)",
                             (str(pr["name"])[:80], json.dumps(clean_profile(pr["data"]))))
                        cfgn += 1
                for sv in data.get("services") or []:
                    if sv.get("type") in SERVICE_TYPES and isinstance(sv.get("data"), dict):
                        db.x("INSERT INTO services(name,type,data,enabled,position) VALUES(?,?,?,?,99)",
                             (str(sv.get("name", "Import"))[:80], sv["type"], json.dumps(sv["data"]),
                              1 if sv.get("enabled") else 0))
                        cfgn += 1
            db.audit(uname, self.client_ip, "Vorlagen", "Import", f"{n} Vorlagen, {cfgn} Einstellungen")
            return self.send_json({"ok": True, "imported": n, "config": cfgn})

        # --- Konto ---
        if path == "/api/account/password":
            u = db.q("SELECT * FROM users WHERE id=?", (user["id"],), one=True)
            if not verify_password(data.get("current", ""), u["pw_hash"]):
                return self.err("Das aktuelle Passwort ist falsch.")
            prob = password_problem(data.get("new", ""))
            if prob:
                return self.err(prob)
            db.x("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (hash_password(data["new"]), u["id"]))
            app.sessions.drop_user(u["id"], keep=s["token"])
            db.audit(uname, self.client_ip, "Konto", "Passwort geändert")
            return self.send_json({"ok": True})
        if path == "/api/account/dismiss":
            db.x("UPDATE users SET must_change=0 WHERE id=?", (user["id"],))
            return self.send_json({"ok": True})

        # --- ab hier: Administration ---
        if not self.need_admin(s):
            return None
        if path == "/api/users":
            uid = data.get("id")
            role = "admin" if data.get("role") == "admin" else "user"
            uname_new = str(data.get("username", "")).strip()[:40]
            if not uid:
                if not re.fullmatch(r"[A-Za-z0-9._\-äöüÄÖÜ]{2,40}", uname_new):
                    return self.err("Benutzername: 2–40 Zeichen (Buchstaben, Ziffern, . _ -)")
                if db.q("SELECT 1 FROM users WHERE username=?", (uname_new,), one=True):
                    return self.err("Benutzer existiert bereits")
                pw = data.get("password") or random_password()
                prob = password_problem(pw)
                if prob:
                    return self.err(prob)
                db.x("INSERT INTO users(username,pw_hash,role,display,must_change,created) VALUES(?,?,?,?,?,?)",
                     (uname_new, hash_password(pw), role, str(data.get("display", ""))[:80], 1, now_iso()))
                db.audit(uname, self.client_ip, "Benutzer", "Angelegt", f"{uname_new} ({role})")
                return self.send_json({"ok": True, "password": None if data.get("password") else pw})
            target = db.q("SELECT * FROM users WHERE id=?", (int(uid),), one=True)
            if not target:
                return self.err("Nicht gefunden", 404)
            if target["role"] == "admin" and role != "admin" and \
                    db.q("SELECT COUNT(*) c FROM users WHERE role='admin'", one=True)["c"] <= 1:
                return self.err("Es muss mindestens ein Administrator bleiben.")
            db.x("UPDATE users SET role=?, display=? WHERE id=?", (role, str(data.get("display", ""))[:80], target["id"]))
            newpw = None
            if data.get("reset_password"):
                newpw = random_password()
                db.x("UPDATE users SET pw_hash=?, must_change=1 WHERE id=?", (hash_password(newpw), target["id"]))
                app.sessions.drop_user(target["id"])
            db.audit(uname, self.client_ip, "Benutzer", "Geändert" + (" (Passwort zurückgesetzt)" if newpw else ""),
                     target["username"])
            return self.send_json({"ok": True, "password": newpw})
        m = re.fullmatch(r"/api/users/(\d+)/delete", path)
        if m:
            target = db.q("SELECT * FROM users WHERE id=?", (int(m.group(1)),), one=True)
            if not target:
                return self.err("Nicht gefunden", 404)
            if target["id"] == user["id"]:
                return self.err("Das eigene Konto kann nicht gelöscht werden.")
            if target["role"] == "admin" and db.q("SELECT COUNT(*) c FROM users WHERE role='admin'", one=True)["c"] <= 1:
                return self.err("Es muss mindestens ein Administrator bleiben.")
            db.x("DELETE FROM users WHERE id=?", (target["id"],))
            app.sessions.drop_user(target["id"])
            db.audit(uname, self.client_ip, "Benutzer", "Gelöscht", target["username"])
            return self.send_json({"ok": True})

        if path == "/api/profiles":
            name = str(data.get("name", "")).strip()[:80]
            if not name:
                return self.err("Name erforderlich")
            pdata = clean_profile(data.get("data") or {})
            pid = data.get("id")
            if pid:
                db.x("UPDATE profiles SET name=?, data=? WHERE id=?", (name, json.dumps(pdata), int(pid)))
            else:
                pid = db.x("INSERT INTO profiles(name,data,is_default) VALUES(?,?,0)", (name, json.dumps(pdata)))
            if data.get("is_default"):
                db.x("UPDATE profiles SET is_default=CASE WHEN id=? THEN 1 ELSE 0 END", (int(pid),))
            db.audit(uname, self.client_ip, "Einstellungen", "Druckerprofil gespeichert", name)
            return self.send_json({"ok": True, "id": int(pid), "profiles": app.profiles()})
        m = re.fullmatch(r"/api/profiles/(\d+)/delete", path)
        if m:
            if db.q("SELECT COUNT(*) c FROM profiles", one=True)["c"] <= 1:
                return self.err("Mindestens ein Profil muss bleiben.")
            db.x("DELETE FROM profiles WHERE id=?", (int(m.group(1)),))
            if not db.q("SELECT 1 FROM profiles WHERE is_default=1", one=True):
                db.x("UPDATE profiles SET is_default=1 WHERE id=(SELECT MIN(id) FROM profiles)")
            db.audit(uname, self.client_ip, "Einstellungen", "Druckerprofil gelöscht", m.group(1))
            return self.send_json({"ok": True, "profiles": app.profiles()})

        if path == "/api/services":
            typ = data.get("type")
            if typ not in SERVICE_TYPES:
                return self.err("Unbekannter Typ")
            name = str(data.get("name", "")).strip()[:80] or SERVICE_TYPES[typ]
            sdata = clean_service(typ, data.get("data") or {})
            sid = data.get("id")
            if sid:
                old = app.service(int(sid))
                if old and not sdata.get("api_key") and old["data"].get("api_key") and not data.get("clear_key"):
                    sdata["api_key"] = old["data"]["api_key"]
                db.x("UPDATE services SET name=?, type=?, data=?, enabled=? WHERE id=?",
                     (name, typ, json.dumps(sdata), 1 if data.get("enabled", True) else 0, int(sid)))
            else:
                sid = db.x("INSERT INTO services(name,type,data,enabled,position) VALUES(?,?,?,?,"
                           "(SELECT COALESCE(MAX(position),0)+1 FROM services))",
                           (name, typ, json.dumps(sdata), 1 if data.get("enabled", True) else 0))
            db.audit(uname, self.client_ip, "Einstellungen", "Druckdienst gespeichert", name)
            return self.send_json({"ok": True, "id": int(sid), "services": app.services(True)})
        m = re.fullmatch(r"/api/services/(\d+)/(delete|test)", path)
        if m:
            sid = int(m.group(1))
            svc = app.service(sid)
            if not svc:
                return self.err("Nicht gefunden", 404)
            if m.group(2) == "delete":
                db.x("DELETE FROM services WHERE id=?", (sid,))
                chain = [c for c in db.setting("print_chain", []) if c != f"service:{sid}"]
                db.set_setting("print_chain", chain or ["download"])
                db.audit(uname, self.client_ip, "Einstellungen", "Druckdienst gelöscht", svc["name"])
                return self.send_json({"ok": True, "services": app.services(True)})
            try:
                return self.send_json(service_test(svc))
            except Exception as e:  # noqa: BLE001
                return self.err(f"Nicht erreichbar: {e}", 502)
        if path == "/api/settings":
            if "chain" in data:
                chain = [c for c in data["chain"] if c == "download" or re.fullmatch(r"service:\d+", str(c))]
                db.set_setting("print_chain", chain or ["download"])
            if "title" in data:
                app.cfg.set("general", "title", str(data["title"])[:60] or NAME)
                app.cfg.save()
            if "idle_minutes" in data:
                v = max(1, min(480, int(data["idle_minutes"])))
                app.cfg.set("security", "session_idle_minutes", v)
                app.cfg.save()
            db.audit(uname, self.client_ip, "Einstellungen", "Allgemein gespeichert")
            return self.send_json({"ok": True})
        return self.err("Nicht gefunden", 404)

    def job_template(self, data):
        if isinstance(data.get("template"), dict):
            tpl = data["template"]
            if validate_template(tpl):
                return None, ""
            return tpl, str(data.get("template_name") or "Entwurf")
        tid = data.get("template_id")
        r = self.app.db.q("SELECT * FROM templates WHERE id=?", (int(tid or 0),), one=True)
        if not r:
            return None, ""
        return json.loads(r["data"]), r["name"]


SERVICE_TYPES = {"linprint": "LinPrint", "browserprint": "Zebra Browser Print", "generic": "Druckdienst (URL)",
                 "raw9100": "Direkt (TCP 9100)"}


def clean_service(typ, d):
    mode = "server" if d.get("mode") == "server" else "browser"
    if typ == "linprint":
        url = str(d.get("url", "")).strip().rstrip("/")
        if url and not re.match(r"^https?://", url):
            url = "https://" + url
        return {"url": url[:300], "api_key": str(d.get("api_key", ""))[:200], "printer": str(d.get("printer", ""))[:120],
                "mode": mode, "verify_tls": bool(d.get("verify_tls"))}
    if typ == "browserprint":
        return {"device": str(d.get("device", ""))[:120], "mode": "browser"}
    if typ == "generic":
        return {"url": str(d.get("url", "")).strip()[:300], "content_type": str(d.get("content_type", "text/plain"))[:80],
                "headers": str(d.get("headers", ""))[:1000], "mode": mode, "verify_tls": bool(d.get("verify_tls"))}
    return {"host": str(d.get("host", "")).strip()[:120], "port": int(d.get("port") or 9100), "mode": "server"}


def clean_profile(d):
    def num(k, dv, lo, hi, cast=float):
        try:
            return max(lo, min(hi, cast(d.get(k, dv))))
        except (TypeError, ValueError):
            return dv
    return {"model": str(d.get("model", "ZPL"))[:40], "dpi": int(num("dpi", 203, 150, 600, int)),
            "max_width_mm": num("max_width_mm", 56, 10, 220), "speed": int(num("speed", 4, 1, 14, int)),
            "max_speed": int(num("max_speed", 6, 1, 14, int)), "darkness": int(num("darkness", 15, 0, 30, int)),
            "media": d.get("media") if d.get("media") in ("gap", "mark", "continuous") else "gap",
            "method": "TT" if d.get("method") == "TT" else "DT",
            "offset_x_mm": num("offset_x_mm", 0, -20, 20), "offset_y_mm": num("offset_y_mm", 0, -20, 20),
            "send_settings": bool(d.get("send_settings"))}


def validate_template(t):
    try:
        w, h = float(t.get("width_mm")), float(t.get("height_mm"))
    except (TypeError, ValueError):
        return "Etikettengrösse fehlt"
    if not (5 <= w <= 300 and 5 <= h <= 1000):
        return "Etikettengrösse ausserhalb 5–300 × 5–1000 mm"
    els = t.get("elements")
    if not isinstance(els, list) or len(els) > 300:
        return "Elemente fehlen oder zu viele (max. 300)"
    for e in els:
        if not isinstance(e, dict) or e.get("type") not in ("text", "barcode", "box", "line", "ellipse", "ascii", "image"):
            return "Ungültiges Element"
    if len(json.dumps(t)) > 4_000_000:
        return "Vorlage zu gross (Bilder verkleinern)"
    return None


# ---------------------------------------------------------------------------
# Server starten
# ---------------------------------------------------------------------------

class DualStackServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, handler, v6=False):
        if v6:
            self.address_family = socket.AF_INET6
        super().__init__(addr, handler)

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionError, ssl.SSLError, TimeoutError, socket.timeout)):
            log.debug("Verbindung von %s abgebrochen: %s", client_address[0], exc)
            return
        log.exception("Fehler bei Anfrage von %s", client_address[0])

    def server_bind(self):
        if self.address_family == socket.AF_INET6:
            try:
                self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            except (OSError, AttributeError):
                pass
        super().server_bind()


class RedirectHandler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        host = (self.headers.get("Host") or "localhost").rsplit(":", 1)[0] if not (self.headers.get("Host") or "").endswith("]") else self.headers.get("Host")
        port = APP.cfg.get("network", "https_port")
        if self.path.startswith("/api/health"):
            body = json.dumps({"service": NAME, "version": VERSION, "status": "ok"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(301)
        self.send_header("Location", f"https://{host}:{port}{self.path}")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_HEAD = do_GET
    do_POST = do_GET


def make_server(bind, port, handler):
    v6 = ":" in bind
    try:
        return DualStackServer((bind, port), handler, v6)
    except OSError as e:
        if v6 and bind == "::":
            log.warning("IPv6 nicht verfügbar (%s) – verwende 0.0.0.0", e)
            return DualStackServer(("0.0.0.0", port), handler, False)
        raise


def sd_notify(msg):
    addr = os.environ.get("NOTIFY_SOCKET")
    if not addr:
        return
    if addr.startswith("@"):
        addr = "\0" + addr[1:]
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as s:
            s.connect(addr)
            s.sendall(msg.encode())
    except OSError:
        pass


def ensure_dirs():
    for d in ("data", "logs", "config", "backup"):
        os.makedirs(p(d), exist_ok=True)


def init_secret(cfg):
    if not cfg.get("security", "secret"):
        cfg.set("security", "secret", secrets.token_hex(24))
        cfg.save()


def cmd_serve(args):
    global APP
    cfg = Config()
    setup_logging(cfg)
    ensure_dirs()
    if not os.path.exists(cfg.path):
        cfg.save()
    init_secret(cfg)
    db = DB()
    db.seed()
    if not db.q("SELECT 1 FROM users LIMIT 1"):
        pw = random_password()
        db.x("INSERT INTO users(username,pw_hash,role,must_change,created) VALUES(?,?,?,?,?)",
             ("admin", hash_password(pw), "admin", 1, now_iso()))
        log.warning("Kein Benutzer vorhanden – Admin angelegt: admin / %s", pw)
    APP = App(cfg, db)
    bind = cfg.get("network", "bind")
    https_port, http_port = cfg.getint("network", "https_port"), cfg.getint("network", "http_port")
    servers = []
    if APP.https:
        crt, key = ensure_cert()
        srv = make_server(bind, https_port, Handler)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(crt, key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        servers.append(srv)
        if http_port:
            servers.append(make_server(bind, http_port, RedirectHandler if cfg.getbool("network", "http_redirect")
                                       else Handler))
    else:
        servers.append(make_server(bind, http_port, Handler))
    for srv in servers[1:]:
        threading.Thread(target=srv.serve_forever, daemon=True).start()

    def watchdog():
        while True:
            sd_notify("WATCHDOG=1")
            time.sleep(15)
    threading.Thread(target=watchdog, daemon=True).start()
    log.info("%s %s gestartet: %s", NAME, VERSION, ", ".join(access_urls(cfg)[:3]))
    sd_notify("READY=1\nSTATUS=Bereit")
    try:
        servers[0].serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        sd_notify("STOPPING=1")


def access_urls(cfg):
    https = cfg.getbool("network", "https_enabled")
    port = cfg.get("network", "https_port" if https else "http_port")
    scheme = "https" if https else "http"
    host = socket.gethostname()
    urls = [f"{scheme}://{host}.local:{port}"]
    for ip in local_ips():
        urls.append(f"{scheme}://[{ip}]:{port}" if ":" in ip else f"{scheme}://{ip}:{port}")
    return urls


# ---------------------------------------------------------------------------
# Kommandozeile
# ---------------------------------------------------------------------------

def need_root(action):
    if os.name == "posix" and os.geteuid() != 0 and ROOT == DEFAULT_ROOT:
        sys.exit(f"Bitte mit sudo ausführen: sudo linlabel {action}")


def open_db():
    ensure_dirs()
    db = DB()
    db.seed()
    fix_owner(p("data"))
    return db


def box(lines):
    w = max(len(l) for l in lines) + 2
    print("╔" + "═" * w + "╗")
    for l in lines:
        print("║ " + l.ljust(w - 1) + "║")
    print("╚" + "═" * w + "╝")


def cmd_init(args):
    """Erststart: Verzeichnisse, Konfiguration, Datenbank, Zertifikat, Admin-Konto."""
    cfg = Config()
    ensure_dirs()
    if not os.path.exists(cfg.path):
        cfg.save()
    init_secret(cfg)
    db = open_db()
    pw = None
    if not db.q("SELECT 1 FROM users LIMIT 1"):
        pw = random_password()
        db.x("INSERT INTO users(username,pw_hash,role,must_change,created) VALUES(?,?,?,?,?)",
             ("admin", hash_password(pw), "admin", 1, now_iso()))
    if cfg.getbool("network", "https_enabled"):
        try:
            ensure_cert()
        except Exception as e:  # noqa: BLE001
            print("Warnung:", e, file=sys.stderr)
    fix_owner(p("data"), p("config"), p("logs"), p("backup"), cfg.path)
    urls = access_urls(cfg)
    if pw and args.access_file:
        with open(args.access_file, "w", encoding="utf-8") as f:
            f.write(f"LinLabel {VERSION} – Zugangsdaten (erstellt {now_iso()})\n\n")
            f.write("Weboberfläche:\n" + "\n".join("  " + u for u in urls) + "\n\n")
            f.write(f"Benutzer: admin\nPasswort: {pw}\n\n")
            f.write("Passwort ändern: in der Weboberfläche (Konto) oder mit  sudo linlabel passwd admin\n")
        os.chmod(args.access_file, 0o600)
    if args.quiet:
        return
    lines = [f"{NAME} {VERSION} ist bereit", ""] + [("Web:      " if i == 0 else "          ") + u
                                                    for i, u in enumerate(urls[:4])]
    if pw:
        lines += ["", "Benutzer: admin", f"Passwort: {pw}", "",
                  "Passwort ändern: Weboberfläche → Konto", "            oder sudo linlabel passwd admin"]
    else:
        lines += ["", "Admin-Konto bestand bereits (Passwort unverändert)."]
    box(lines)


def cmd_passwd(args):
    need_root("passwd")
    db = open_db()
    name = args.user or "admin"
    u = db.q("SELECT * FROM users WHERE username=?", (name,), one=True)
    if args.random:
        pw = random_password()
    else:
        pw = getpass.getpass(f"Neues Passwort für '{name}': ")
        if pw != getpass.getpass("Wiederholen: "):
            sys.exit("Die Passwörter stimmen nicht überein.")
        prob = password_problem(pw)
        if prob:
            sys.exit(prob)
    if u:
        db.x("UPDATE users SET pw_hash=?, must_change=? WHERE id=?", (hash_password(pw), 1 if args.random else 0, u["id"]))
    else:
        db.x("INSERT INTO users(username,pw_hash,role,must_change,created) VALUES(?,?,?,?,?)",
             (name, hash_password(pw), "admin", 1 if args.random else 0, now_iso()))
    db.audit("cli", "", "Konto", "Passwort gesetzt (CLI)", name)
    print(f"Passwort für '{name}' gesetzt." + (f"\nNeues Passwort: {pw}" if args.random else ""))
    print("Hinweis: Laufende Sitzungen dieses Benutzers enden spätestens beim nächsten Neustart des Dienstes.")


def cmd_user(args):
    need_root("user")
    db = open_db()
    if args.action == "list":
        for r in db.q("SELECT username, role, last_login FROM users ORDER BY username"):
            print(f"  {r['username']:<20} {r['role']:<6} zuletzt: {r['last_login'] or '–'}")
    elif args.action == "add":
        if not args.name:
            sys.exit("Name fehlt: linlabel user add NAME [--role admin]")
        pw = random_password()
        db.x("INSERT INTO users(username,pw_hash,role,must_change,created) VALUES(?,?,?,?,?)",
             (args.name, hash_password(pw), "admin" if args.role == "admin" else "user", 1, now_iso()))
        print(f"Benutzer '{args.name}' angelegt. Passwort: {pw}")
    elif args.action == "del":
        if db.q("SELECT role FROM users WHERE username=?", (args.name,), one=True) and \
                db.q("SELECT COUNT(*) c FROM users WHERE role='admin'", one=True)["c"] <= 1 and \
                db.q("SELECT role FROM users WHERE username=?", (args.name,), one=True)["role"] == "admin":
            sys.exit("Der letzte Administrator kann nicht gelöscht werden.")
        db.x("DELETE FROM users WHERE username=?", (args.name,))
        print(f"Benutzer '{args.name}' gelöscht.")


def cmd_config(args):
    cfg = Config()
    if args.action == "list":
        for sec in cfg.cp.sections():
            for k, v in cfg.cp.items(sec):
                shown = "********" if k == "secret" and v else v
                print(f"  {sec}.{k:<24} = {shown:<20} {CONFIG_HELP.get(f'{sec}.{k}', '')}")
        return
    if not args.key or "." not in args.key:
        sys.exit("Schlüssel im Format bereich.name angeben, z.B. network.https_port")
    sec, key = args.key.split(".", 1)
    if args.action == "get":
        print(cfg.get(sec, key))
        return
    need_root("config set")
    if args.value is None:
        sys.exit("Wert fehlt")
    cfg.set(sec, key, args.value)
    cfg.save()
    print(f"{args.key} = {args.value}\nÜbernehmen: sudo systemctl restart {SERVICE}")


def service_active():
    try:
        st = subprocess.run(["systemctl", "is-active", SERVICE], capture_output=True, text=True,
                            timeout=5).stdout.strip()
        return st or "kein systemd"
    except (OSError, subprocess.SubprocessError):
        return "unbekannt"


def cmd_status(args):
    cfg = Config()
    print(f"{NAME} {VERSION}")
    print(f"  Dienst:      {service_active()}")
    print(f"  Ordner:      {ROOT}")
    for i, u in enumerate(access_urls(cfg)):
        print(("  Web:         " if i == 0 else "               ") + u)
    if os.path.exists(p("data", "linlabel.db")):
        try:
            db = DB()
            print(f"  Vorlagen:    {db.q('SELECT COUNT(*) c FROM templates', one=True)['c']}")
            print(f"  Benutzer:    {db.q('SELECT COUNT(*) c FROM users', one=True)['c']}")
            print(f"  Druckdienste:{' ' + ', '.join(r['name'] for r in db.q('SELECT name FROM services WHERE enabled=1'))}")
        except sqlite3.Error as e:
            print("  Datenbank:   Fehler:", e)


def cmd_doctor(args):
    cfg = Config()
    ok = True

    def line(state, what, detail=""):
        nonlocal ok
        ok = ok and state != "FEHLER"
        print(f"  [{state:^6}] {what:<24} {detail}")
    line("OK" if sys.version_info >= (3, 9) else "FEHLER", "Python", sys.version.split()[0])
    line("OK" if os.path.exists(cfg.path) else "WARN", "Konfiguration", cfg.path)
    try:
        db = DB()
        db.q("SELECT 1")
        line("OK", "Datenbank", p("data", "linlabel.db"))
    except Exception as e:  # noqa: BLE001
        line("FEHLER", "Datenbank", str(e))
    ci = cert_info()
    line("OK" if ci else "WARN", "HTTPS-Zertifikat", (ci or {}).get("valid_until", "fehlt"))
    line("OK" if shutil.which("openssl") else "WARN", "openssl", shutil.which("openssl") or "fehlt")
    st = service_active()
    line("OK" if st == "active" else "WARN", "Dienst", st)
    for port in (cfg.getint("network", "https_port"), cfg.getint("network", "http_port")):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=2):
                line("OK", f"Port {port}", "lauscht")
        except OSError:
            line("WARN", f"Port {port}", "nicht erreichbar")
    du = shutil.disk_usage(ROOT)
    line("OK" if du.free > 200e6 else "WARN", "Speicherplatz", f"{du.free / 1e9:.1f} GB frei")
    for f in BITMAP_FONTS:
        line("OK" if os.path.exists(os.path.join(CODE_DIR, "fonts", f + ".json")) else "FEHLER", f"Schrift {f}")
    sys.exit(0 if ok else 1)


def cmd_backup(args):
    need_root("backup")
    ensure_dirs()
    target = args.file or p("backup", f"linlabel-backup-{datetime.datetime.now():%Y%m%d-%H%M%S}.tar.gz")
    tmpdb = tempfile.mktemp(suffix=".db")
    src = sqlite3.connect(p("data", "linlabel.db"))
    dst = sqlite3.connect(tmpdb)
    src.backup(dst)
    dst.close()
    src.close()
    with tarfile.open(target, "w:gz") as tar:
        tar.add(tmpdb, "data/linlabel.db")
        if os.path.exists(p("linlabel.ini")):
            tar.add(p("linlabel.ini"), "linlabel.ini")
        if os.path.isdir(p("config", "https")):
            tar.add(p("config", "https"), "config/https")
    os.unlink(tmpdb)
    os.chmod(target, 0o600)
    # alte automatische Sicherungen begrenzen
    autos = sorted(glob.glob(p("backup", "linlabel-backup-*.tar.gz")))
    for old in autos[:-10]:
        os.unlink(old)
    print(f"Sicherung erstellt: {target}\n(enthält Passwort-Hashes und HTTPS-Schlüssel – sicher aufbewahren)")


def cmd_restore(args):
    need_root("restore")
    with tarfile.open(args.file, "r:gz") as tar:
        names = tar.getnames()
        if "data/linlabel.db" not in names:
            sys.exit("Keine LinLabel-Sicherung")
        for m in tar.getmembers():
            if m.name.startswith("/") or ".." in m.name.split("/"):
                sys.exit("Ungültige Sicherung")
        subprocess.run(["systemctl", "stop", SERVICE], capture_output=True)
        tar.extractall(ROOT)
    fix_owner(p("data"), p("config"), p("linlabel.ini"))
    subprocess.run(["systemctl", "start", SERVICE], capture_output=True)
    print("Sicherung wiederhergestellt.")


def gh_json(url):
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": NAME})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode())


def cmd_update(args):
    need_root("update")
    cfg = Config()
    repo = cfg.get("update", "repo")
    url = (f"https://api.github.com/repos/{repo}/releases/tags/v{args.version.lstrip('v')}" if args.version
           else f"https://api.github.com/repos/{repo}/releases/latest")
    try:
        rel = gh_json(url)
    except Exception as e:  # noqa: BLE001
        sys.exit(f"GitHub nicht erreichbar oder kein Release ({repo}): {e}")
    tag = rel.get("tag_name", "").lstrip("v")
    asset = next((a for a in rel.get("assets", []) if a["name"].endswith("_all.deb")), None)
    if not asset:
        sys.exit("Im Release ist kein .deb-Paket")
    print(f"Installiert: {VERSION} · verfügbar: {tag}")
    if tag == VERSION and not args.version:
        print("LinLabel ist aktuell.")
        return
    if not args.yes and input("Jetzt installieren? [j/N] ").strip().lower() not in ("j", "ja", "y"):
        return
    cmd_backup(argparse.Namespace(file=None))
    os.makedirs(p("backup", "packages"), exist_ok=True)
    deb = p("backup", "packages", asset["name"])
    urllib.request.urlretrieve(asset["browser_download_url"], deb)
    sha = next((a for a in rel.get("assets", []) if a["name"] == asset["name"] + ".sha256"), None)
    if sha:
        want = urllib.request.urlopen(sha["browser_download_url"], timeout=15).read().decode().split()[0]
        got = hashlib.sha256(open(deb, "rb").read()).hexdigest()
        if want != got:
            sys.exit("Prüfsumme stimmt nicht – Update abgebrochen")
    r = subprocess.run(["apt-get", "install", "-y", "--allow-downgrades", deb])
    sys.exit(r.returncode)


def cmd_rollback(args):
    need_root("rollback")
    debs = sorted(glob.glob(p("backup", "packages", "linlabel_*_all.deb")))
    older = [d for d in debs if f"_{VERSION}_" not in d]
    if not older:
        sys.exit("Kein älteres Paket vorhanden (backup/packages).")
    print("Installiere", os.path.basename(older[-1]))
    sys.exit(subprocess.run(["apt-get", "install", "-y", "--allow-downgrades", older[-1]]).returncode)


def cmd_url(args):
    for u in access_urls(Config()):
        print(u)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="linlabel", description=f"{NAME} {VERSION} – Etiketten erstellen und drucken",
                                 formatter_class=argparse.RawDescriptionHelpFormatter,
                                 epilog="Beispiele:\n  sudo linlabel status\n  sudo linlabel passwd admin\n"
                                        "  sudo linlabel config set network.https_port 34401\n"
                                        "  sudo linlabel backup\n  sudo linlabel update")
    ap.add_argument("--version", action="version", version=f"{NAME} {VERSION}")
    sub = ap.add_subparsers(dest="cmd")
    sub.add_parser("serve", help="Dienst starten (macht systemd)")
    sp = sub.add_parser("init", help="Erststart: Datenbank, Zertifikat, Admin-Konto")
    sp.add_argument("--access-file", help="Zugangsdaten zusätzlich in diese Datei schreiben")
    sp.add_argument("--quiet", action="store_true")
    sub.add_parser("status", help="Zustand und Adressen anzeigen")
    sub.add_parser("url", help="Adressen der Weboberfläche")
    sub.add_parser("doctor", help="Installation prüfen")
    sp = sub.add_parser("passwd", help="Passwort setzen (Standard: admin)")
    sp.add_argument("user", nargs="?")
    sp.add_argument("--random", action="store_true", help="zufälliges Passwort erzeugen und anzeigen")
    sp = sub.add_parser("user", help="Benutzer verwalten: list | add NAME | del NAME")
    sp.add_argument("action", choices=["list", "add", "del"])
    sp.add_argument("name", nargs="?")
    sp.add_argument("--role", choices=["admin", "user"], default="user")
    sp = sub.add_parser("config", help="Konfiguration: list | get KEY | set KEY WERT")
    sp.add_argument("action", choices=["list", "get", "set"])
    sp.add_argument("key", nargs="?")
    sp.add_argument("value", nargs="?")
    sp = sub.add_parser("backup", help="Sicherung erstellen")
    sp.add_argument("file", nargs="?")
    sp = sub.add_parser("restore", help="Sicherung zurückspielen")
    sp.add_argument("file")
    sp = sub.add_parser("update", help="Update von GitHub (Release)")
    sp.add_argument("--version")
    sp.add_argument("--yes", action="store_true")
    sub.add_parser("rollback", help="vorherige Version wieder installieren")
    args = ap.parse_args(argv)
    cmds = {"serve": cmd_serve, "init": cmd_init, "status": cmd_status, "url": cmd_url, "doctor": cmd_doctor,
            "passwd": cmd_passwd, "user": cmd_user, "config": cmd_config, "backup": cmd_backup,
            "restore": cmd_restore, "update": cmd_update, "rollback": cmd_rollback}
    if not args.cmd:
        cmd_status(args)
        print("\nAlle Befehle: linlabel --help")
        return
    cmds[args.cmd](args)


if __name__ == "__main__":
    main()
