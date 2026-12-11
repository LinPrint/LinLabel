#!/usr/bin/env python3
"""Wandelt PSF-Konsolenschriften (Terminus, OFL 1.1) in die Bitmap-Schrift-JSON von LinLabel um.
Aufruf: python3 tools/psf2json.py Uni2-Terminus16.psf.gz fonts/term16.json "Terminus 8×16" """
import gzip, json, struct, sys

def load(path):
    raw = gzip.open(path).read() if path.endswith(".gz") else open(path, "rb").read()
    if raw[:2] == b"\x36\x04":                       # PSF1
        mode, h = raw[2], raw[3]
        n = 512 if mode & 1 else 256
        w, off, bpr = 8, 4, 1
        glyphs = [raw[off + i * h: off + (i + 1) * h] for i in range(n)]
        table, pos, uni = {}, off + n * h, mode & 2
        if uni:
            i = 0
            while pos < len(raw) and i < n:
                cp = struct.unpack_from("<H", raw, pos)[0]; pos += 2
                if cp == 0xFFFF: i += 1; continue
                if cp != 0xFFFE: table.setdefault(cp, i)
        return w, h, bpr, glyphs, table
    magic, ver, hs, flags, n, cb, h, w = struct.unpack_from("<8I", raw, 0)
    bpr = (w + 7) // 8
    glyphs = [raw[hs + i * cb: hs + (i + 1) * cb] for i in range(n)]
    table, pos, i = {}, hs + n * cb, 0
    while pos < len(raw) and i < n:
        b = raw[pos]
        if b == 0xFF: i += 1; pos += 1; continue
        if b == 0xFE:
            pos += 1; continue
        # UTF-8 Sequenz
        ln = 1 if b < 0x80 else 2 if b < 0xE0 else 3 if b < 0xF0 else 4
        table.setdefault(ord(raw[pos:pos + ln].decode("utf-8", "replace")), i); pos += ln
    return w, h, bpr, glyphs, table

def wanted(cp):
    return (32 <= cp < 127 or 0xA0 <= cp <= 0x17F or 0x2010 <= cp <= 0x2044 or 0x2190 <= cp <= 0x21FF or
            0x2500 <= cp <= 0x259F or 0x25A0 <= cp <= 0x25FF or 0x2600 <= cp <= 0x266F or
            cp in (0x20AC, 0x2022, 0x2190, 0x2191, 0x2192, 0x2193, 0x2605, 0x2606, 0x2665, 0x2666,
                   0x2663, 0x2660, 0x25A0, 0x25A1, 0x25CF, 0x25CB, 0x2713, 0x2714, 0x2717, 0x00B7))

w, h, bpr, glyphs, table = load(sys.argv[1])
out = {"name": sys.argv[3], "w": w, "h": h, "license": "Terminus Font, SIL Open Font License 1.1", "glyphs": {}}
for cp, gi in sorted(table.items()):
    if wanted(cp):
        g = glyphs[gi]
        out["glyphs"][chr(cp)] = g.hex()
json.dump(out, open(sys.argv[2], "w"), ensure_ascii=False, separators=(",", ":"))
print(sys.argv[2], w, "x", h, len(out["glyphs"]), "Zeichen")
