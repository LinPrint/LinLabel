#!/usr/bin/env bash
# Baut dist/linlabel_<version>_all.deb (+ .sha256) aus dem Quellordner.
set -Eeuo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(grep -m1 '^VERSION = ' "$SRC/linlabel.py" | cut -d'"' -f2)"
OUT="${1:-$SRC/dist}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
install -d "$STAGE/DEBIAN" "$STAGE/opt/linlabel" "$STAGE/usr/bin" "$STAGE/lib/systemd/system" "$STAGE/usr/share/doc/linlabel"
install -m 755 "$SRC/linlabel.py" "$STAGE/opt/linlabel/linlabel.py"
cp -r "$SRC/static" "$SRC/fonts" "$STAGE/opt/linlabel/"
install -m 644 "$SRC/linlabel.ini.example" "$STAGE/opt/linlabel/linlabel.ini.example"
install -m 755 "$SRC/packaging/linlabel.sh" "$STAGE/usr/bin/linlabel"
install -m 644 "$SRC/packaging/linlabel.service" "$STAGE/lib/systemd/system/linlabel.service"
install -m 644 "$SRC/README.md" "$STAGE/usr/share/doc/linlabel/README.md"
find "$STAGE/opt/linlabel/static" "$STAGE/opt/linlabel/fonts" -type d -exec chmod 755 {} + -o -type f -exec chmod 644 {} +
sed "s/@VERSION@/$VERSION/" "$SRC/packaging/debian/control" > "$STAGE/DEBIAN/control"
echo "Installed-Size: $(du -sk "$STAGE" | cut -f1)" >> "$STAGE/DEBIAN/control"
for s in postinst prerm postrm; do install -m 755 "$SRC/packaging/debian/$s" "$STAGE/DEBIAN/$s"; done
mkdir -p "$OUT"
DEB="$OUT/linlabel_${VERSION}_all.deb"
dpkg-deb --root-owner-group --build "$STAGE" "$DEB" >/dev/null
( cd "$OUT" && sha256sum "$(basename "$DEB")" > "$(basename "$DEB").sha256" )
echo "$DEB"
