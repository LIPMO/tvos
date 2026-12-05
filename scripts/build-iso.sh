#!/bin/bash
# Build the GlaceOS live/installer ISO (Debian 13, amd64, UEFI + BIOS).
#
#   sudo ./scripts/build-iso.sh          on Debian/Ubuntu with live-build
#   ./scripts/build-iso.sh --docker      anywhere with Docker (privileged)
#
# Result: out/glaceos-YYYYMMDD-amd64.iso, to write to a USB stick
# (balenaEtcher, Rufus in DD mode, or dd). About 30-60 minutes.

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${GLACE_BUILD_DIR:-$ROOT/build/live}"

if [ "${1:-}" = "--docker" ]; then
    docker build -t glaceos-builder -f "$ROOT/scripts/Dockerfile" "$ROOT/scripts"
    exec docker run --rm --privileged -v "$ROOT:/src" -w /src -e GLACE_BUILD_DIR=/src/build/live \
        glaceos-builder ./scripts/build-iso.sh
fi

[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo $0) or with --docker" >&2; exit 1; }
command -v lb >/dev/null || { echo "live-build is missing: apt install live-build" >&2; exit 1; }

echo "==> Preparing $WORK"
if [ -d "$WORK" ]; then
    (cd "$WORK" && lb clean --purge >/dev/null 2>&1) || true
    rm -rf "$WORK"
fi
mkdir -p "$WORK"
cp -r "$ROOT/live/." "$WORK/"
chmod +x "$WORK/auto/"* "$WORK/config/hooks/normal/"*

inc="$WORK/config/includes.chroot"
mkdir -p "$inc/usr/share/glace" "$inc/usr/lib/glace" "$inc/etc/glace"
cp -r "$ROOT/rootfs/." "$inc/"
for d in glace shell extension remote data; do
    cp -r "$ROOT/$d" "$inc/usr/share/glace/"
done
find "$inc/usr/share/glace" -name __pycache__ -prune -exec rm -rf {} +
install -m 755 "$ROOT/bin/glace-run" "$inc/usr/lib/glace/glace-run"
install -m 755 "$ROOT/scripts/setup-system.sh" "$inc/usr/lib/glace/setup-system"
install -m 644 "$ROOT/data/default-flatpaks" "$inc/etc/glace/default-flatpaks"
# Nothing in the image may belong to the user who runs the build (uid 1000
# would be the TV user inside the image).
chown -R root:root "$inc"

mkdir -p "$WORK/config/package-lists"
grep -Ev '^\s*(#|$)' "$ROOT/scripts/packages.list" >"$WORK/config/package-lists/glace.list.chroot"

echo "==> Building (this takes a while)"
cd "$WORK"
lb config
lb build 2>&1 | tee "$WORK/build.log"

iso=$(ls -1 "$WORK"/*.iso 2>/dev/null | head -n1 || true)
[ -n "$iso" ] || { echo "build failed, see $WORK/build.log" >&2; exit 1; }
mkdir -p "$ROOT/out"
dest="$ROOT/out/glaceos-$(date +%Y%m%d)-amd64.iso"
mv -f "$iso" "$dest"
(cd "$ROOT/out" && sha256sum "$(basename "$dest")" >"$(basename "$dest").sha256")
echo "==> $dest"
