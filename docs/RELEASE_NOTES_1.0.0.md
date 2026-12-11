# LinLabel 1.0.0

Erste Version – eigenständiges Etiketten-Studio, Gegenstück zu LinPrint.

## Neu
- Weboberfläche mit Login, Rollen (Administrator/Benutzer), Hell/Dunkel/Automatisch und automatischer Abmeldung (15 Min.)
- Schnelldruck mit Live-Vorschau in Druckerpunkten, Stapeldruck aus CSV mit Zähler `{{nr}}`
- Editor: Text, Code 128, Code 39, EAN-13, QR, DataMatrix, Linie, Rahmen, Ellipse, Bild, ASCII; Raster, Fang, Ebenen, Rückgängig
- ASCII-Generator: FIGlet-Schriften, Rahmen, Trennlinien, Badges – pixelgenau mit Terminus-Bitmap-Schrift
- Vorlagen mit Kategorien, Favoriten, Versionsverlauf, Export/Import
- Druckerprofile ZD410/ZD411 (203/300 dpi), Versatz, Kalibrier-Etikett
- Druckwege: LinPrint 2.0.1 (aus dem Browser oder über den Server), Zebra Browser Print, Druckdienst-URL, TCP 9100, Download – mit Fallback
- Protokoll (nur Metadaten), systemd-Dienst mit Watchdog, HTTPS, Debian-Paket, `linlabel`-Befehl

## Paket
- `linlabel_1.0.0_all.deb` und `linlabel_1.0.0_all.deb.sha256`
