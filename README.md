# GlaceOS

Système TV complet basé sur **Debian 13 (trixie)**, entièrement pilotable à la **manette Xbox**, avec une interface « verre liquide ».
(Le nom « GlaceOS » se change facilement : `glace/__init__.py`, `shell/js/i18n.js`.)

## Fonctions
- Accueil TV, Centre de contrôle (bouton Guide), sélecteur d'apps, réglages complets (Wi-Fi, Bluetooth, manettes, écran, son, apps, système).
- Apps : YouTube, Netflix, Prime Video, Disney+, Twitch, Xbox Cloud Gaming, GeForce NOW, Boosteroid, Luna, Moonlight, Steam Link, Kodi, Steam, émulateurs… (Flathub + web apps Chromium).
- Clavier virtuel à la manette partout (extension Chromium).
- **Télécommande téléphone** : sur le même réseau, ouvrez l'adresse affichée (Réglages › Télécommande, ou QR code) et entrez le code à 6 chiffres. Page web installable (PWA) + **app Android** (`android/`, découverte automatique de la TV en mDNS).
  - Pourquoi pas une TWA ? Une TWA exige HTTPS et une vérification de domaine (Digital Asset Links), impossibles sur une adresse IP locale qui change. L'app Android utilise donc une WebView native.
- **Installateur sur disque** : depuis la clé USB live, Réglages › Système › « Installer GlaceOS » (ou à la fin de la configuration). Disque entièrement effacé, démarrage UEFI + BIOS, Wi-Fi / manettes Bluetooth / réglages conservés.

## Raccourcis manette
Guide : accueil · Guide maintenu : Centre de contrôle · Guide+Y : clavier · Guide+X : souris · Guide+B : fermer l'app · Vue : sélecteur d'apps · Menu : options.

## Construire / installer
```bash
sudo ./scripts/build-iso.sh          # ISO live + installateur (Debian + live-build)
./scripts/build-iso.sh --docker      # ou via Docker
sudo ./scripts/install.sh            # sur un Debian 13 déjà installé
./scripts/dev.sh                     # mode développement (système simulé) : http://127.0.0.1:8787
cd android && ./gradlew assembleRelease   # APK de la télécommande
python3 -m pytest -q                 # tests
```

## Architecture
- `glace/` : serveur Python (aiohttp) — pont entre l'interface et le système (Sway IPC, NetworkManager, BlueZ, PipeWire, Flatpak, evdev/uinput, installateur, télécommande).
- `shell/` : interface TV (HTML/CSS/JS, WebGL), affichée en plein écran par Chromium sous Sway.
- `extension/` : clavier virtuel et OSD dans les web apps. `remote/` : télécommande web. `android/` : app Android.
- `rootfs/` : fichiers système (session Sway, greetd, sudo/polkit, udev, mDNS, Plymouth, GRUB, scripts root `glace-admin` et `glace-install`). `live/` : configuration live-build.

## Limites
Non testé sur du vrai matériel. Netflix/Disney+ dans Chromium sont limités en qualité (DRM Widevine L3).
