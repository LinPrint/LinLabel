#!/usr/bin/env bash
# LinLabel – Deinstallation                                                   by adrithekid
#   sudo bash uninstall.sh            fragt, ob Vorlagen und Einstellungen bleiben sollen
#   sudo bash uninstall.sh --purge    alles entfernen (Vorlagen, Konten, Zertifikat, Benutzer linlabel)
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten: sudo bash uninstall.sh" >&2; exit 1; }
PURGE=0
[[ "${1:-}" == "--purge" ]] && PURGE=1
if [[ $PURGE -eq 0 && -t 0 ]]; then
  read -r -p "Vorlagen, Konten und Einstellungen ebenfalls löschen? (j/N): " a </dev/tty || true
  [[ "${a,,}" =~ ^(j|ja|y|yes)$ ]] && PURGE=1
fi
if [[ $PURGE -eq 0 ]]; then
  linlabel backup >/dev/null 2>&1 && echo "Sicherung in /opt/linlabel/backup erstellt." || true
fi
if dpkg -s linlabel >/dev/null 2>&1; then
  if [[ $PURGE -eq 1 ]]; then apt-get purge -y linlabel; else apt-get remove -y linlabel; fi
else
  systemctl disable --now linlabel 2>/dev/null || true
  rm -f /etc/systemd/system/linlabel.service /usr/bin/linlabel
  systemctl daemon-reload 2>/dev/null || true
  [[ $PURGE -eq 1 ]] && { rm -rf /opt/linlabel /root/linlabel-zugang.txt; userdel linlabel 2>/dev/null || true; }
fi
if [[ $PURGE -eq 1 ]]; then
  echo "LinLabel wurde vollständig entfernt."
else
  echo "LinLabel wurde entfernt. Daten liegen weiterhin in /opt/linlabel (data, config, backup)."
fi
