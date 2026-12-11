#!/usr/bin/env bash
# LinLabel – Installer (Debian, Ubuntu, Raspberry Pi OS)                       by adrithekid
#
#   sudo bash install.sh                 Auswahl: Standard oder Erweitert
#   sudo bash install.sh --yes           Standard-Installation ohne Fragen
#   sudo bash install.sh --advanced      direkt in den erweiterten Modus (Ports, Adresse, HTTPS)
#   sudo bash install.sh --verbose       alle Ausgaben live anzeigen (Fehlersuche)
#
# LinLabel wird als Debian-Paket (linlabel_VERSION_all.deb) installiert; ohne Fragen z.B. für NinjaOne:
#   sudo bash install.sh --yes   oder   sudo apt install -y ./linlabel_VERSION_all.deb
set -Eeuo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LL_VERSION="$(grep -m1 '^VERSION = ' "$SRC/linlabel.py" 2>/dev/null | cut -d'"' -f2 || echo '?')"
LOG="/var/log/linlabel-install.log"
ACCESS="/root/linlabel-zugang.txt"
MODE=""; VERBOSE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -y|--yes)      MODE=standard ;;
    -a|--advanced) MODE=advanced ;;
    -v|--verbose)  VERBOSE=1 ;;
    -h|--help)     sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unbekannte Option: $1 (Hilfe: bash install.sh --help)" >&2; exit 1 ;;
  esac; shift
done

# ------------------------------------------------------------------- Darstellung
TTY=0; [[ -t 1 ]] && TTY=1
if [[ $TTY -eq 1 ]]; then
  OR=$'\e[38;5;37m'; GN=$'\e[1;92m'; RD=$'\e[01;31m'; YW=$'\e[33m'; BD=$'\e[1m'; DM=$'\e[2m'; CL=$'\e[0m'; EL=$'\e[K'
else
  OR= GN= RD= YW= BD= DM= CL= EL=
fi
CM="${GN}✓${CL}"; CROSS="${RD}✗${CL}"; WARN="${YW}!${CL}"
SPIN_PID=""; CUR_STEP=""; HINT=""

banner() {
  [[ $TTY -eq 1 ]] && clear
  cat <<EOF

${OR}  _     _       _          _          _
 | |   (_)_ __ | |    __ _| |__   ___| |
 | |   | | '_ \\| |   / _\` | '_ \\ / _ \\ |
 | |___| | | | | |__| (_| | |_) |  __/ |
 |_____|_|_| |_|_____\\__,_|_.__/ \\___|_|${CL}

  ${BD}Etiketten erstellen & drucken${CL} ${DM}· v${LL_VERSION} · by adrithekid${CL}

EOF
}

spin() {
  local f='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏' i=0
  while :; do printf '\r  %s %s%s' "${OR}${f:i++%${#f}:1}${CL}" "$CUR_STEP" "$EL"; sleep 0.1; done
}
msg_info() {
  CUR_STEP="$1"; echo "== $1" >>"$LOG"
  if [[ $TTY -eq 1 && $VERBOSE -eq 0 ]]; then spin & SPIN_PID=$!; disown; else echo "  … $1"; fi
}
stop_spin() { [[ -n "$SPIN_PID" ]] && kill "$SPIN_PID" 2>/dev/null || true; SPIN_PID=""; }
msg_ok()   { stop_spin; printf '\r  %s %s%s\n' "$CM" "$1" "$EL"; }
msg_warn() { stop_spin; printf '\r  %s %s%s\n' "$WARN" "$1" "$EL"; }
msg_err()  { stop_spin; printf '\r  %s %s%s\n' "$CROSS" "$1" "$EL"; }
run() { if [[ $VERBOSE -eq 1 ]]; then "$@" 2>&1 | tee -a "$LOG"; return "${PIPESTATUS[0]}"; else "$@" >>"$LOG" 2>&1; fi; }

on_error() {
  local code=$?
  msg_err "Fehlgeschlagen bei: ${CUR_STEP:-unbekannt}"
  echo
  echo "  ${DM}Protokoll: $LOG${CL}"
  [[ -n "$HINT" ]] && echo "  ${DM}$HINT${CL}"
  tail -n 15 "$LOG" 2>/dev/null | sed 's/^/    /'
  exit "$code"
}
trap on_error ERR
trap stop_spin EXIT

ask() {   # ask "Frage" "Vorgabe" → Antwort in $REPLY
  local q="$1" def="$2"
  if [[ ! -t 0 ]]; then REPLY="$def"; return; fi
  read -r -p "  $q ${DM}[$def]${CL}: " REPLY </dev/tty || true
  REPLY="${REPLY:-$def}"
}
ask_yn() {  # ask_yn "Frage" j|n → 0 = ja
  local def="$2"; ask "$1 (j/n)" "$def"
  [[ "${REPLY,,}" =~ ^(j|ja|y|yes)$ ]]
}
valid_port() { [[ "$1" =~ ^[0-9]+$ ]] && (( $1 >= 1024 && $1 <= 65535 )); }

# ------------------------------------------------------------------- Vorprüfung
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten: sudo bash install.sh" >&2; exit 1; }
: > "$LOG"; chmod 600 "$LOG"
banner

if [[ -f /opt/linlabel/linlabel.py ]] && { [[ -f /lib/systemd/system/linlabel.service ]] || [[ -f /etc/systemd/system/linlabel.service ]]; }; then
  echo "  LinLabel ist bereits installiert – es wird aktualisiert (Vorlagen, Konten und Einstellungen bleiben)."
  echo
  exec bash "$SRC/update.sh"
fi

. /etc/os-release 2>/dev/null || true
command -v apt-get >/dev/null || { echo "  $CROSS Nur für Debian, Ubuntu und Raspberry Pi OS (apt)." >&2; exit 1; }
echo "  System: ${PRETTY_NAME:-unbekannt} · $(uname -m)"
echo

# Einstellungen (Vorgaben)
HTTPS_PORT=34401; HTTP_PORT=34400; BIND="::"; HTTPS=ja

if [[ -z "$MODE" ]]; then
  if [[ -t 0 ]]; then
    echo "  ${BD}1${CL}) Standard ${DM}(empfohlen – HTTPS auf Port $HTTPS_PORT, keine weiteren Fragen)${CL}"
    echo "  ${BD}2${CL}) Erweitert ${DM}(Ports, Adresse, HTTPS selbst festlegen)${CL}"
    ask "Auswahl" "1"
    [[ "$REPLY" == 2 ]] && MODE=advanced || MODE=standard
    echo
  else
    MODE=standard
  fi
fi

if [[ $MODE == advanced ]]; then
  while :; do ask "HTTPS-Port der Weboberfläche" "$HTTPS_PORT"; valid_port "$REPLY" && { HTTPS_PORT=$REPLY; break; }; echo "  $WARN Port 1024–65535"; done
  while :; do ask "HTTP-Port (leitet auf HTTPS um)" "$HTTP_PORT"; valid_port "$REPLY" && [[ "$REPLY" != "$HTTPS_PORT" ]] && { HTTP_PORT=$REPLY; break; }; echo "  $WARN Port 1024–65535, nicht gleich wie HTTPS"; done
  ask "Adresse (:: = alle, 0.0.0.0 = nur IPv4, 127.0.0.1 = nur lokal)" "$BIND"; BIND=$REPLY
  ask_yn "HTTPS verwenden (empfohlen)" "j" && HTTPS=ja || HTTPS=nein
  echo
fi

# Port belegt?
for prt in "$HTTPS_PORT" "$HTTP_PORT"; do
  if command -v ss >/dev/null && ss -ltn "( sport = :$prt )" 2>/dev/null | grep -q LISTEN; then
    echo "  $CROSS Port $prt ist bereits belegt. Mit --advanced einen anderen Port wählen." >&2; exit 1
  fi
done

# ------------------------------------------------------------------- Installation
msg_info "Pakete werden installiert (python3, openssl)"
export DEBIAN_FRONTEND=noninteractive
run apt-get update -o DPkg::Lock::Timeout=300 || true
run apt-get install -y -o DPkg::Lock::Timeout=300 python3 openssl ca-certificates curl
PYV=$(python3 -c 'import sys; print("%d.%d" % sys.version_info[:2])')
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' || { msg_err "Python $PYV ist zu alt (mind. 3.9)"; exit 1; }
msg_ok "Pakete installiert ${DM}(Python $PYV)${CL}"

msg_info "Debian-Paket wird gebaut"
TMP=$(mktemp -d); chmod 755 "$TMP"
DEB=$(bash "$SRC/packaging/build-deb.sh" "$TMP" | tail -1); chmod 644 "$DEB"
msg_ok "Paket gebaut ${DM}($(basename "$DEB"))${CL}"

# Einstellungen aus dem erweiterten Modus vor dem ersten Start ablegen
if [[ $MODE == advanced ]]; then
  mkdir -p /opt/linlabel
  cat > /opt/linlabel/linlabel.ini <<EOF
[network]
bind = $BIND
http_port = $HTTP_PORT
https_port = $HTTPS_PORT
https_enabled = $([[ $HTTPS == ja ]] && echo true || echo false)
http_redirect = true
EOF
  chmod 640 /opt/linlabel/linlabel.ini
fi

HINT="Details: sudo journalctl -u linlabel -n 50"
msg_info "LinLabel wird installiert und als Dienst gestartet"
LINLABEL_QUIET=1 run apt-get install -y --allow-downgrades -o DPkg::Lock::Timeout=300 "$DEB"
mkdir -p /opt/linlabel/backup/packages && cp "$DEB" /opt/linlabel/backup/packages/ && chown -R linlabel:linlabel /opt/linlabel/backup
rm -rf "$TMP"
if [[ -d /run/systemd/system ]]; then
  systemctl is-active --quiet linlabel || { sleep 2; systemctl is-active --quiet linlabel; }
  msg_ok "Dienst läuft, Autostart aktiviert ${DM}(systemd, Watchdog, Neustart bei Fehlern)${CL}"
else
  msg_warn "Kein systemd gefunden – Dienst manuell starten: sudo -u linlabel linlabel serve"
fi
HINT=""

SCHEME=$([[ $HTTPS == ja ]] && echo https || echo http)
PORT=$([[ $HTTPS == ja ]] && echo "$HTTPS_PORT" || echo "$HTTP_PORT")
msg_info "Weboberfläche wird geprüft"
OK=0
for _ in $(seq 1 30); do
  if curl -ks -o /dev/null --max-time 2 "$SCHEME://127.0.0.1:$PORT/api/health"; then OK=1; break; fi
  sleep 0.5
done
[[ $OK -eq 1 ]] && msg_ok "Weboberfläche antwortet auf Port $PORT" || msg_warn "Weboberfläche antwortet (noch) nicht – später prüfen: sudo linlabel doctor"

# Firewall (ufw) – nur Hinweis bzw. Freigabe, wenn aktiv
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  msg_info "Firewall wird angepasst"
  run ufw allow "$PORT/tcp" comment LinLabel
  [[ $HTTPS == ja ]] && run ufw allow "$HTTP_PORT/tcp" comment "LinLabel (Umleitung)"
  msg_ok "Firewall: Port $PORT freigegeben"
fi

# ------------------------------------------------------------------- Abschluss
HOST=$(hostname)
IPS=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -v '^$' | grep -v ':' | head -3 || true)
PW=$(grep -m1 '^Passwort:' "$ACCESS" 2>/dev/null | cut -d' ' -f2- || true)

echo
echo "  ${GN}${BD}LinLabel ${LL_VERSION} ist installiert.${CL}"
echo
bl() {   # Zeile im Kasten (zählt Zeichen statt Bytes, Umlaute bleiben bündig)
  local text="$1" style="${2:-}"
  printf '  │ %s%s%s%*s │\n' "$style" "$text" "$CL" $((60 - ${#text})) ""
}
echo "  ┌──────────────────────────────────────────────────────────────┐"
bl "Weboberfläche:"
bl "  $SCHEME://$HOST.local:$PORT" "$BD"
for ip in $IPS; do bl "  $SCHEME://$ip:$PORT" "$BD"; done
bl ""
bl "Benutzer:  admin"
if [[ -n "$PW" ]]; then bl "Passwort:  $PW" "$BD$YW"; else bl "Passwort:  unverändert (Konto bestand bereits)"; fi
echo "  └──────────────────────────────────────────────────────────────┘"
echo
echo "  ${DM}Zugangsdaten gespeichert in $ACCESS (nur root)${CL}"
echo "  Passwort ändern:  Weboberfläche → Konto  oder  ${BD}sudo linlabel passwd admin${CL}"
[[ $HTTPS == ja ]] && echo "  ${DM}Beim ersten Aufruf meldet der Browser das selbstsignierte Zertifikat – einmal bestätigen.${CL}"
echo "  Hilfe:            ${BD}linlabel --help${CL}   ·   Status: ${BD}sudo linlabel status${CL}"
echo
