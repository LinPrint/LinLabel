#!/usr/bin/env bash
# LinLabel – Update aus dem Quellordner (Vorlagen, Konten, Einstellungen und Zertifikat bleiben)   by adrithekid
#   cd ~/LinLabel && git pull && sudo bash update.sh
# Update direkt von GitHub (Release):  sudo linlabel update
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -t 1 ]]; then O=$'\e[38;5;37m'; D=$'\e[2m'; N=$'\e[0m'; else O= D= N=; fi
echo "${O}LinLabel Update${N} ${D}· by adrithekid${N}"
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten: sudo bash update.sh" >&2; exit 1; }
[[ -f /opt/linlabel/linlabel.py ]] || { echo "Keine Installation in /opt/linlabel – zuerst: sudo bash install.sh" >&2; exit 1; }

OLD=$(grep -m1 '^VERSION = ' /opt/linlabel/linlabel.py | cut -d'"' -f2)
NEW=$(grep -m1 '^VERSION = ' "$SRC/linlabel.py" | cut -d'"' -f2)
echo "  $OLD  →  $NEW"

# Sicherung vor jedem Update
linlabel backup >/dev/null && echo "  Sicherung erstellt (/opt/linlabel/backup)" || echo "  ! Sicherung fehlgeschlagen – fahre fort"

TMP=$(mktemp -d); chmod 755 "$TMP"
DEB=$(bash "$SRC/packaging/build-deb.sh" "$TMP" | tail -1); chmod 644 "$DEB"
DEBIAN_FRONTEND=noninteractive LINLABEL_QUIET=1 apt-get install -y --allow-downgrades -o DPkg::Lock::Timeout=300 "$DEB"
mkdir -p /opt/linlabel/backup/packages && cp "$DEB" /opt/linlabel/backup/packages/ && chown -R linlabel:linlabel /opt/linlabel/backup
rm -rf "$TMP"
echo
linlabel doctor || true
echo
echo "  Zurück zur alten Version:  sudo linlabel rollback"
