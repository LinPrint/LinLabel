<div align="center">

```
 _     _       _          _          _
| |   (_)_ __ | |    __ _| |__   ___| |
| |   | | '_ \| |   / _` | '_ \ / _ \ |
| |___| | | | | |__| (_| | |_) |  __/ |
|_____|_|_| |_|_____\__,_|_.__/ \___|_|
```

**Etiketten erstellen und drucken – für Zebra ZD410 / ZD411 und jeden ZPL-Drucker**

Vorlagen · freier Editor · ASCII-Generator · Stapeldruck (CSV) · LinPrint · Zebra Browser Print · Dark Mode

*by adrithekid*

</div>

---

LinLabel ist das Gegenstück zu einem Druckdienst wie **LinPrint**: Es *erzeugt* die Etiketten
(wie ein Befundportal oder eine Praxissoftware) und schickt sie als ZPL an den Drucker –
über LinPrint, über Zebra Browser Print auf dem Arbeitsplatz, über einen beliebigen Druckdienst
per URL, direkt an TCP 9100 oder als `.zpl`-Datei zum Herunterladen.

```
 Browser (Arbeitsplatz)                 LinLabel-Server                      Drucker
 ┌─────────────────────┐   HTTPS   ┌────────────────────────┐
 │ Vorlage ausfüllen   │ ────────▶ │ Vorlagen, Editor, ZPL  │
 │ Vorschau, Drucken   │ ◀──ZPL─── │ Login, Protokoll       │
 └─────────┬───────────┘  :34401   └──────────┬─────────────┘
           │ ① ZPL direkt aus dem Browser (wie das Befundportal)    ② über den Server
           ├──────────────▶ LinPrint  https://<pi>:33599/printZPL ◀──┘ ──▶ Zebra ZD411
           ├──────────────▶ Zebra Browser Print  localhost:9100/9101 ──────▶ Zebra (USB)
           └──────────────▶ Download .zpl (Notlösung)
```

## Inhalt

- [Funktionen](#funktionen)
- [Installation](#installation)
- [Erste Schritte](#erste-schritte)
- [Druckwege: LinPrint und Zebra Browser Print](#druckwege-linprint-und-zebra-browser-print)
- [Editor, Skalierung und DPI](#editor-skalierung-und-dpi)
- [ASCII-Generator](#ascii-generator)
- [Vorlagen, Stapeldruck, Export](#vorlagen-stapeldruck-export)
- [Kommandozeile](#kommandozeile)
- [Konfiguration](#konfiguration)
- [Sicherheit & Datenschutz](#sicherheit--datenschutz)
- [Update & Deinstallation](#update--deinstallation)
- [Projektaufbau](#projektaufbau)
- [Screenshots](#screenshots)

## Funktionen

| | |
|---|---|
| 🏷️ **Vorlagen** | Speichern, laden, duplizieren, Kategorien, Favoriten, Versionsverlauf (50 Versionen, wiederherstellbar), Export/Import als JSON |
| ✏️ **Editor** | Leinwand in mm mit Raster und Fang, Ziehen/Skalieren, Ebenen, Rückgängig/Wiederholen, Tastatur (Pfeile, Entf, Strg+Z/Y/D/S) |
| 🔤 **Elemente** | Text (Druckerschrift 0, Ausrichtung, Umbruch, invertiert), Code 128, Code 39, EAN-13, QR, DataMatrix, Linie, Rahmen (rund), Ellipse, Bild (Rastern), ASCII |
| 🧩 **Felder** | `{{name}}` wird zum Eingabefeld; eingebaut: `{{datum}}`, `{{zeit}}`, `{{jahr}}`, `{{nr}}` (Zähler), `{{benutzer}}` |
| ⚡ **Schnelldruck** | Vorlage wählen, Felder ausfüllen, Live-Vorschau in echten Druckerpunkten, drucken |
| 📑 **Stapeldruck** | CSV einfügen oder hochladen (`;` `,` Tab, Excel-ANSI), Spalten zuordnen, Zähler, Kopien – Daten bleiben im Browser |
| 🖨️ **Druckwege** | LinPrint (aus dem Browser oder über den Server), Zebra Browser Print, Druckdienst-URL, TCP 9100, Download – mit Fallback-Reihenfolge |
| 🦓 **Profile** | ZD410/ZD411 je 203/300 dpi, Druckbreite, Geschwindigkeit, Dichte, Medium, Verfahren, Versatz, Kalibrier-Etikett |
| 🅰️ **ASCII** | FIGlet-Schriften, Rahmen, Trennlinien, Badges – pixelgenau als Grafik (Terminus-Bitmap-Schrift) |
| 🔐 **Login** | Sitzungen mit HttpOnly-Cookie, CSRF-Schutz, Sperre nach Fehlversuchen, automatische Abmeldung, Rollen Admin/Benutzer |
| 🌗 **Oberfläche** | Hell, dunkel oder automatisch (System), responsiv bis zum Smartphone |
| ⚙️ **Betrieb** | systemd-Dienst mit Watchdog und Autostart, eigener unprivilegierter Benutzer, HTTPS (selbstsigniert), Debian-Paket |
| 📜 **Protokoll** | Wer hat wann was gedruckt oder geändert – nur Metadaten, nie Etiketteninhalte |

Nur Python-Standardbibliothek (ab 3.9) – keine `pip`-Pakete, kein CDN, läuft offline im Praxisnetz.

## Installation

Debian, Ubuntu oder Raspberry Pi OS (auch auf einem eigenen Pi, einer VM oder einem Server):

```bash
sudo apt update && sudo apt install -y git
git clone https://github.com/LinPrint/LinLabel.git
cd LinLabel
sudo bash install.sh
```

Der Installer fragt nach **Standard** (empfohlen, keine weiteren Fragen) oder **Erweitert**
(Ports, Adresse, HTTPS). Ohne Fragen: `sudo bash install.sh --yes`.

Am Ende zeigt er die Adresse und das **Admin-Passwort**:

```
  LinLabel 1.0.0 ist installiert.

  ┌──────────────────────────────────────────────────────────────┐
  │ Weboberfläche:                                               │
  │   https://labelserver.local:34401                            │
  │   https://192.168.1.50:34401                                 │
  │                                                              │
  │ Benutzer:  admin                                             │
  │ Passwort:  Xk7m-Rt4p-Hn2w-Qa9z                               │
  └──────────────────────────────────────────────────────────────┘

  Zugangsdaten gespeichert in /root/linlabel-zugang.txt (nur root)
  Passwort ändern:  Weboberfläche → Konto  oder  sudo linlabel passwd admin
```

**Als Debian-Paket** (z.B. für NinjaOne, ohne Fragen):

```bash
sudo apt install -y ./linlabel_1.0.0_all.deb      # Zugangsdaten danach in /root/linlabel-zugang.txt
```

| Was | Wo |
|---|---|
| Programm | `/opt/linlabel/` (`linlabel.py`, `static/`, `fonts/`) |
| Konfiguration | `/opt/linlabel/linlabel.ini` |
| Vorlagen, Konten, Protokoll | `/opt/linlabel/data/linlabel.db` (SQLite) |
| HTTPS-Zertifikat | `/opt/linlabel/config/https/` |
| Logs | `/opt/linlabel/logs/` (täglich rotiert) und `journalctl -u linlabel` |
| Sicherungen | `/opt/linlabel/backup/` |
| Dienst | `linlabel.service` (Benutzer `linlabel`), Befehl `/usr/bin/linlabel` |

Ports: **34401** (HTTPS, Weboberfläche) und **34400** (HTTP, leitet auf HTTPS um).

## Erste Schritte

1. `https://<server>:34401` öffnen, das selbstsignierte Zertifikat einmal bestätigen, mit `admin` und dem Erstpasswort anmelden.
2. **Konto → Passwort ändern** (die Übersicht erinnert daran, bis es geändert ist).
3. **Einstellungen → Druckwege**: LinPrint-Adresse eintragen (z.B. `https://praxis-pi.local:33599`), „Prüfen“ klicken.
4. **Drucken**: Vorlage wählen, ausfüllen, drucken. Mitgeliefert sind Adressetikett, Absender, Proben-Etikett (Code 128), Inventar (QR) und ein ASCII-Badge.

## Druckwege: LinPrint und Zebra Browser Print

LinLabel bietet dieselben zwei Anbindungen wie ein Befundportal – und kann sie kombinieren.
Unter **Einstellungen → Druckwege** legt man die Reihenfolge fest; beim Drucken mit
„Automatisch“ wird der erste Weg versucht, bei einem Fehler der nächste (z.B. LinPrint → Browser Print → Download).

### LinPrint (v2.0.1)

LinLabel nutzt die Druck-API von LinPrint:

| LinLabel ruft auf | Zweck |
|---|---|
| `GET /status` | Erreichbarkeit, Version |
| `GET /getPrinters` | Druckerliste inkl. Auflösung (`printerDetails[].dpi`) – das passende Profil wird automatisch gewählt |
| `POST /printZPL` | ZPL drucken, Header `X-Printer`, `X-Title`, optional `X-Api-Key` |

Zwei Varianten pro Druckdienst:

- **Aus dem Browser des Arbeitsplatzes** (Standard, wie das Befundportal): Der Browser schickt das ZPL direkt an LinPrint.
  LinPrint sendet die nötigen CORS- und Private-Network-Access-Header. Das HTTPS-Zertifikat von LinPrint muss in jedem
  Browser einmal akzeptiert sein (LinPrint-Adresse öffnen → „Trotzdem fortfahren“). Ist `security.api_allow` in LinPrint gesetzt,
  müssen die Arbeitsplätze im erlaubten Netz liegen.
- **Über den Server**: LinLabel sendet selbst. Sinnvoll, wenn der LinLabel-Server LinPrint erreicht, die Arbeitsplätze aber nicht.

Ein in LinPrint gesetztes API-Token wird als `X-Api-Key` mitgeschickt.

### Zebra Browser Print

Browser Print läuft auf jedem Arbeitsplatz (`http://localhost:9100` bzw. `https://localhost:9101`). LinLabel spricht die
Endpunkte `/available`, `/default` und `/write` direkt an – das Zebra-SDK wird nicht benötigt (und wegen der Lizenz nicht mitgeliefert).

- Browser Print installieren und starten; beim ersten Druck die Anfrage von LinLabel in Browser Print **erlauben**.
- Gerät leer lassen = Standarddrucker in Browser Print (empfohlen, wenn die PCs verschiedene Drucker haben).

### Weitere Wege

- **Druckdienst (URL)**: POST mit dem ZPL als Inhalt an eine beliebige URL, eigene Header (JSON), aus dem Browser oder vom Server.
- **Direkt (TCP 9100)**: Der Server verbindet sich mit dem Drucker (ohne Warteschlange).
- **Download**: `.zpl`-Datei, funktioniert immer.

## Editor, Skalierung und DPI

Alle Masse sind **Millimeter**. Erst beim Drucken rechnet LinLabel in die Punkte des **Druckerprofils** um
(203 dpi = 8 Punkte/mm, 300 dpi = 11,8 Punkte/mm). Dieselbe Vorlage passt so auf ZD410 und ZD411 in beiden Auflösungen.

- **Skalierung** beim Drucken in Prozent (z.B. 50×25-Vorlage auf 100×50 mm = 200 %).
- **Druckbreite**: ZD410/ZD411 drucken max. 56 mm – breitere Bereiche zeigt der Editor rot an.
- **Versatz X/Y** im Profil, falls der Drucker leicht verschoben druckt; dazu gibt es ein **Kalibrier-Etikett** (Rahmen, Kreuz, Massstab).
- **Druckereinstellungen mitsenden** (Dichte `~SD`, Geschwindigkeit `^PR`, Medium `^MN`, Verfahren `^MT`) ist pro Profil wählbar –
  sonst gelten die Einstellungen im Drucker bzw. in LinPrint.
- **Ansicht „Druckpunkte“** zeigt das Etikett genau so schwarz/weiss, wie es der Drucker bekommt.
- Umlaute und Sonderzeichen: Jedes Etikett beginnt mit `^CI28` (UTF-8); `^`, `~`, `_`, `\` werden mit `^FH` maskiert.

| Element | ZPL |
|---|---|
| Text | `^A0` + `^FB` (Breite, Zeilen, Ausrichtung), optional `^FR` (weiss auf schwarz) |
| Code 128 / Code 39 / EAN-13 | `^BY` + `^BC` / `^B3` / `^BE` |
| QR / DataMatrix | `^BQ` / `^BX` |
| Linie, Rahmen, Ellipse | `^GB`, `^GD`, `^GE` |
| ASCII, Bild | `^GFA` (Bitmap) |

## ASCII-Generator

Schriftzüge (FIGlet: standard, small, slant, big, block, banner3, doom, shadow, mini, smslant), Rahmen
(einfach, doppelt, rund, fett, ASCII, Sterne), Trennlinien mit Beschriftung und Badges. Das Ergebnis lässt sich kopieren
oder mit einem Klick als Element in den Editor übernehmen. Auf dem Etikett wird es mit der Bitmap-Schrift **Terminus**
(8×16, fett 8×16, fett 12×24) als Grafik gedruckt – pixelgenau, mit Vergrösserung 1×–8× und weiss auf schwarz.

## Vorlagen, Stapeldruck, Export

- **Felder**: Ein Text oder Barcode mit `{{auftrag}}` wird im Schnelldruck zum Eingabefeld. Beschriftung, Vorgabe und Pflichtfeld stellt man im Editor ein (nichts ausgewählt → Etikett-Eigenschaften).
- **Stapeldruck**: Erste CSV-Zeile = Spaltennamen; gleichnamige Spalten werden automatisch zugeordnet. `{{nr}}` zählt ab der Startnummer hoch.
- **Export/Import**: Vorlagen → Exportieren (Auswahl oder alle). Einstellungen → Allgemein → „Alles exportieren“ enthält zusätzlich Profile und Druckwege (ohne Benutzer).

## Kommandozeile

```text
linlabel status            Zustand und Adressen
linlabel url               Adressen der Weboberfläche
sudo linlabel passwd [user] [--random]
sudo linlabel user list | add NAME [--role admin] | del NAME
sudo linlabel config list | get KEY | set KEY WERT
sudo linlabel backup [datei]      Sicherung (Datenbank, Konfiguration, Zertifikat)
sudo linlabel restore datei
sudo linlabel update [--version X] [--yes]   Update von GitHub (Release, .deb, Prüfsumme)
sudo linlabel rollback            vorherige Version
sudo linlabel doctor              Installation prüfen
```

## Konfiguration

`/opt/linlabel/linlabel.ini` – am besten mit `sudo linlabel config set …` ändern, danach `sudo systemctl restart linlabel`.

| Schlüssel | Vorgabe | |
|---|---|---|
| `network.https_port` | `34401` | Weboberfläche |
| `network.http_port` | `34400` | leitet auf HTTPS um |
| `network.bind` | `::` | `127.0.0.1` = nur lokal |
| `network.https_enabled` | `true` | |
| `security.session_idle_minutes` | `15` | automatische Abmeldung |
| `security.lockout_attempts` / `lockout_seconds` | `5` / `300` | Sperre nach Fehlversuchen |
| `update.repo` | `LinPrint/LinLabel` | GitHub-Repository für `linlabel update` |

## Sicherheit & Datenschutz

- Passwörter: PBKDF2-SHA256 mit 200 000 Runden und Salz; Erstpasswort zufällig, Hinweis bis zur Änderung.
- Sitzung: zufälliges Token im Cookie (`HttpOnly`, `Secure`, `SameSite=Strict`), CSRF-Token für jede Änderung, Abmeldung nach Inaktivität.
- HTTP-Header: Content-Security-Policy (keine fremden Skripte), `X-Frame-Options: DENY`, HSTS.
- Dienst läuft als Benutzer `linlabel` ohne Rechte, mit systemd-Härtung (`ProtectSystem=strict`, `NoNewPrivileges` …).
- **Keine Patientendaten gespeichert**: Feldinhalte und CSV-Daten werden nur zum Drucken verarbeitet. Das Protokoll enthält
  nur Zeit, Benutzer, Vorlage, Ausgabeweg und Anzahl.
- Keine Verbindung nach aussen – ausser `linlabel update` (GitHub), wenn man es aufruft.

## Update & Deinstallation

```bash
sudo linlabel update                       # neueste Version von GitHub (Release)
cd ~/LinLabel && git pull && sudo bash update.sh   # aus dem geklonten Ordner
sudo linlabel rollback                     # zurück zur vorherigen Version
sudo bash uninstall.sh                     # fragt, ob Vorlagen/Einstellungen bleiben
```

Vor jedem Update wird automatisch eine Sicherung erstellt.

## Projektaufbau

```
LinLabel/
├─ linlabel.py            Dienst, Web-API, ZPL-Renderer, FIGlet, CLI – nur Standardbibliothek
├─ static/                Weboberfläche (index.html, login.html, app.js, render.js, printing.js, app.css)
│  └─ vendor/             bwip-js (MIT) für die Barcode-Vorschau
├─ fonts/                 Terminus-Bitmap-Schriften (OFL 1.1) und FIGlet-Schriften
├─ install.sh             Installer (Standard/Erweitert) – baut und installiert das Debian-Paket
├─ update.sh              Update aus dem Quellordner
├─ uninstall.sh           Deinstallation
├─ packaging/             build-deb.sh, linlabel.service, /usr/bin/linlabel, postinst/prerm/postrm
├─ tests/                 Unit-/API-Tests, simuliertes LinPrint und Browser Print (fake_services.py)
├─ tools/psf2json.py      Konsolenschriften → Bitmap-JSON
├─ docs/                  Release-Notizen, Screenshots
└─ linlabel.ini.example
```

Entwickeln ohne Installation:

```bash
LINLABEL_ROOT=/tmp/ll python3 linlabel.py init        # Admin-Passwort wird angezeigt
LINLABEL_ROOT=/tmp/ll python3 linlabel.py serve       # https://localhost:34401
python3 tests/fake_services.py                        # simuliertes LinPrint (:33598) und Browser Print (:9100)
python3 -m unittest discover -s tests -v
```

## Screenshots

| | |
|---|---|
| ![Login](docs/screenshots/01-login-hell.png) | ![Login dunkel](docs/screenshots/02-login-dunkel.png) |
| ![Übersicht](docs/screenshots/04-uebersicht-hell.png) | ![Drucken](docs/screenshots/05-drucken-linprint.png) |
| ![Editor](docs/screenshots/08-editor-entwurf.png) | ![ASCII](docs/screenshots/12-ascii-rahmen-dunkel.png) |

## Credits & Lizenz

LinLabel by **adrithekid**.
Enthält [bwip-js](https://github.com/metafloor/bwip-js) (MIT), die Schrift [Terminus](https://terminus-font.sourceforge.net/)
(SIL Open Font License 1.1, siehe `fonts/LICENSE-Terminus.txt`) und FIGlet-Schriften (frei weitergebbar, Autoren in den `.flf`-Dateien).
Zebra, ZD410, ZD411 und Browser Print sind Marken von Zebra Technologies.
