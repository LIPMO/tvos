"""Chromium command lines for the shell and for web applications."""

from __future__ import annotations

import json
import logging
import os
import shutil
from pathlib import Path

log = logging.getLogger("glace.browser")

CHROMIUM = ("chromium", "chromium-browser")
CHROME = ("google-chrome-stable", "google-chrome")

# Hardware video decoding (VA-API) on Wayland plus TV-friendly behaviour.
COMMON_FLAGS = [
    "--ozone-platform=wayland",
    "--enable-features=AcceleratedVideoDecodeLinuxGL,AcceleratedVideoDecodeLinuxZeroCopyGL,"
    "VaapiVideoDecoder,VaapiIgnoreDriverChecks,WaylandPerSurfaceScale",
    "--disable-features=Translate,TranslateUI,MediaRouter,OverscrollHistoryNavigation,"
    "DisableLoadExtensionCommandLineSwitch",
    "--ignore-gpu-blocklist",
    "--enable-gpu-rasterization",
    "--enable-zero-copy",
    "--no-first-run",
    "--no-default-browser-check",
    "--password-store=basic",
    "--noerrdialogs",
    "--hide-crash-restore-bubble",
    "--disable-session-crashed-bubble",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-pinch",
    "--check-for-update-interval=31536000",
]


def find_browser(prefer_chrome: bool = False) -> str | None:
    override = os.environ.get("GLACE_BROWSER")
    if override:
        return shutil.which(override) or override
    order = (CHROME + CHROMIUM) if prefer_chrome else (CHROMIUM + CHROME)
    for name in order:
        path = shutil.which(name)
        if path:
            return path
    return None


def is_chromium(path: str) -> bool:
    # Branded Google Chrome ignores --load-extension since version 137.
    return "chromium" in Path(path).name


def mark_clean_exit(profile: Path) -> None:
    """Stop Chromium from offering to 'restore pages' after we closed it."""
    prefs = profile / "Default" / "Preferences"
    try:
        data = json.loads(prefs.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    profile_prefs = data.setdefault("profile", {})
    if profile_prefs.get("exit_type") == "Normal" and data.get("exited_cleanly", True):
        return
    profile_prefs["exit_type"] = "Normal"
    data["exited_cleanly"] = True
    try:
        prefs.write_text(json.dumps(data), encoding="utf-8")
    except OSError as exc:
        log.debug("cannot patch %s: %s", prefs, exc)


def shell_command(browser: str, url: str, profile: Path) -> list[str]:
    return [
        browser, *COMMON_FLAGS,
        f"--user-data-dir={profile}",
        "--class=glace-shell",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--force-device-scale-factor=1",
        f"--app={url}",
    ]


def webapp_command(browser: str, app: dict, profile: Path, extension: Path | None) -> list[str]:
    argv = [browser, *COMMON_FLAGS, f"--user-data-dir={profile}", f"--class=glace-{app['id']}"]
    if app.get("user_agent"):
        argv.append(f"--user-agent={app['user_agent']}")
    if extension and extension.is_dir() and is_chromium(browser):
        argv.append(f"--load-extension={extension}")
    argv.extend(app.get("browser_flags", []))
    argv.append(f"--app={app['url']}")
    return argv
