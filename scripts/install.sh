#!/bin/bash
# Install GlaceOS on an existing Debian 13 (trixie) amd64 system.
#
#   sudo ./scripts/install.sh
#
# The machine then boots straight into the TV interface (user "tv").
# Without a Debian system yet, build the live ISO instead (scripts/build-iso.sh)
# and use its installer.

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "run as root: sudo $0" >&2; exit 1; }
. /etc/os-release
if [ "${VERSION_CODENAME:-}" != "trixie" ]; then
    echo "warning: GlaceOS targets Debian 13 (trixie), this is ${PRETTY_NAME:-unknown}" >&2
fi

echo "==> Debian packages"
if ! grep -rqs "non-free-firmware" /etc/apt/sources.list /etc/apt/sources.list.d/; then
    echo "    hint: enable the 'contrib non-free non-free-firmware' components for Wi-Fi firmware" >&2
fi
apt-get update
mapfile -t pkgs < <(grep -Ev '^\s*(#|$)' "$ROOT/scripts/packages.list")
available=()
for p in "${pkgs[@]}"; do
    if apt-cache show "$p" >/dev/null 2>&1; then available+=("$p"); else echo "    skipping $p (not available)"; fi
done
DEBIAN_FRONTEND=noninteractive apt-get install -y "${available[@]}"

echo "==> GlaceOS files"
rm -rf /usr/share/glace
mkdir -p /usr/share/glace /usr/lib/glace /etc/glace
for d in glace shell extension remote data; do
    cp -r --no-preserve=ownership "$ROOT/$d" /usr/share/glace/
done
find /usr/share/glace -name __pycache__ -prune -exec rm -rf {} +
cp -r --no-preserve=ownership "$ROOT/rootfs/." /
install -m 755 "$ROOT/bin/glace-run" /usr/lib/glace/glace-run
install -m 755 "$ROOT/scripts/setup-system.sh" /usr/lib/glace/setup-system
install -m 644 "$ROOT/data/default-flatpaks" /etc/glace/default-flatpaks

/usr/lib/glace/setup-system

echo
echo "GlaceOS is installed. Reboot to start the TV interface."
