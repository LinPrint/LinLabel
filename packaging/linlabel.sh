#!/bin/sh
# /usr/bin/linlabel – Befehl für die Kommandozeile
export LINLABEL_ROOT=/opt/linlabel
exec /usr/bin/python3 /opt/linlabel/linlabel.py "$@"
