#!/bin/bash
# Turn a Debian 13 system (with the GlaceOS files in place) into a GlaceOS TV.
# Run as root. Used by scripts/install.sh and inside the live ISO chroot
# (--chroot: no running systemd, no initramfs or GRUB update).
#
# Optional environment: GLACE_LOCALE (fr_FR.UTF-8), GLACE_KEYMAP (fr),
# GLACE_TIMEZONE (Europe/Paris), GLACE_HOSTNAME (glaceos).

set -euo pipefail
export LC_ALL=C

CHROOT=0
[ "${1:-}" = "--chroot" ] && CHROOT=1
TV_USER=tv

say() { printf '\033[1;36m==>\033[0m %s\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

say "TV user"
if ! id "$TV_USER" >/dev/null 2>&1; then
    useradd -m -s /bin/bash -c "GlaceOS TV" "$TV_USER"
fi
usermod -p '!' "$TV_USER"     # no password: greetd logs in by itself
for g in input video render audio bluetooth netdev plugdev lp; do
    getent group "$g" >/dev/null && usermod -aG "$g" "$TV_USER"
done

say "Permissions"
chown -R root:root /usr/share/glace /usr/lib/glace /etc/glace
chmod 755 /usr/lib/glace/* /usr/bin/glace-server /usr/bin/glace-session
chmod 440 /etc/sudoers.d/glace
visudo -cqf /etc/sudoers.d/glace

say "Services"
for unit in greetd avahi-daemon bluetooth NetworkManager zramswap systemd-timesyncd power-profiles-daemon; do
    systemctl enable "$unit.service" >/dev/null 2>&1 || echo "    ($unit not enabled)"
done
ln -sf /usr/lib/systemd/system/greetd.service /etc/systemd/system/display-manager.service
for dm in gdm3 gdm lightdm sddm lxdm slim nodm; do
    systemctl disable "$dm.service" >/dev/null 2>&1 || true
done
systemctl set-default graphical.target

say "Bluetooth (controllers reconnect quickly and re-pair without prompts)"
conf=/etc/bluetooth/main.conf
if [ -f "$conf" ]; then
    sed -i -E \
        -e 's/^#?\s*FastConnectable\s*=.*/FastConnectable = true/' \
        -e 's/^#?\s*JustWorksRepairing\s*=.*/JustWorksRepairing = always/' \
        -e 's/^#?\s*AutoEnable\s*=.*/AutoEnable=true/' \
        -e 's/^#?\s*ReconnectAttempts\s*=.*/ReconnectAttempts=7/' \
        "$conf"
fi

say "Boot splash"
if command -v plymouth-set-default-theme >/dev/null; then
    if [ "$CHROOT" -eq 1 ]; then
        plymouth-set-default-theme glace
    else
        plymouth-set-default-theme -R glace
    fi
fi

if [ -n "${GLACE_LOCALE:-}" ]; then
    say "Language: $GLACE_LOCALE"
    sed -i -E "s/^#\s*(${GLACE_LOCALE//./\\.} UTF-8)/\1/; s/^#\s*(en_US\.UTF-8 UTF-8)/\1/" /etc/locale.gen
    locale-gen
    update-locale LANG="$GLACE_LOCALE"
fi
if [ -n "${GLACE_KEYMAP:-}" ]; then
    sed -i -E "s/^XKBLAYOUT=.*/XKBLAYOUT=\"$GLACE_KEYMAP\"/" /etc/default/keyboard 2>/dev/null || true
fi
if [ -n "${GLACE_TIMEZONE:-}" ] && [ -f "/usr/share/zoneinfo/$GLACE_TIMEZONE" ]; then
    ln -sf "/usr/share/zoneinfo/$GLACE_TIMEZONE" /etc/localtime
    echo "$GLACE_TIMEZONE" >/etc/timezone
fi
if [ -n "${GLACE_HOSTNAME:-}" ]; then
    echo "$GLACE_HOSTNAME" >/etc/hostname
    if grep -q '^127\.0\.1\.1' /etc/hosts; then
        sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$GLACE_HOSTNAME/" /etc/hosts
    else
        printf '127.0.1.1\t%s\n' "$GLACE_HOSTNAME" >>/etc/hosts
    fi
fi

if [ "$CHROOT" -eq 0 ]; then
    say "Applying"
    udevadm control --reload 2>/dev/null || true
    modprobe uinput 2>/dev/null || true
    command -v update-grub >/dev/null && update-grub || true
fi

say "GlaceOS is set up"
