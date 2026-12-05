"""The application catalog: built-in entries plus websites the user added."""

from __future__ import annotations

import copy
import logging
import re
import unicodedata
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .config import Paths, atomic_write_json, read_json

log = logging.getLogger("glace.catalog")

APP_TYPES = {"web", "flatpak", "native", "builtin"}
INPUT_MODES = {"gamepad", "keyboard", "native"}
CATEGORIES = ("cloud", "video", "music", "games", "system")
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
_FLATPAK_RE = re.compile(r"^[A-Za-z0-9_\-]+(\.[A-Za-z0-9_\-]+){2,}$")
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

CUSTOM_PALETTES = [
    ["#5e5ce6", "#2a1f7a"], ["#0a84ff", "#003a8c"], ["#30d158", "#0b5a2a"],
    ["#ff9f0a", "#9a4a00"], ["#ff375f", "#7a0f2a"], ["#64d2ff", "#0a5a80"],
]


class CatalogError(ValueError):
    pass


def validate_app(app: dict) -> dict:
    """Check one catalog entry and fill optional fields. Raises CatalogError."""
    if not isinstance(app, dict):
        raise CatalogError("entry must be an object")
    app = copy.deepcopy(app)
    app_id = app.get("id")
    if not isinstance(app_id, str) or not _ID_RE.match(app_id):
        raise CatalogError(f"invalid id {app_id!r}")
    if app.get("type") not in APP_TYPES:
        raise CatalogError(f"{app_id}: invalid type {app.get('type')!r}")
    if not isinstance(app.get("name"), str) or not app["name"]:
        raise CatalogError(f"{app_id}: missing name")
    if app.get("category") not in CATEGORIES:
        raise CatalogError(f"{app_id}: invalid category {app.get('category')!r}")
    app.setdefault("input", "native")
    if app["input"] not in INPUT_MODES:
        raise CatalogError(f"{app_id}: invalid input mode {app['input']!r}")
    colors = app.setdefault("colors", ["#3a3a3c", "#1c1c1e"])
    if not (isinstance(colors, list) and len(colors) == 2 and all(_COLOR_RE.match(c or "") for c in colors)):
        raise CatalogError(f"{app_id}: colors must be two #rrggbb values")
    app.setdefault("icon", "app")
    desc = app.setdefault("description", {})
    if isinstance(desc, str):
        app["description"] = {"fr": desc, "en": desc}
    kind = app["type"]
    if kind == "web":
        url = app.get("url", "")
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise CatalogError(f"{app_id}: web apps need an http(s) url")
    elif kind == "flatpak":
        if not _FLATPAK_RE.match(app.get("flatpak", "")):
            raise CatalogError(f"{app_id}: invalid flatpak id")
    elif kind == "native":
        cmd = app.get("command")
        if not (isinstance(cmd, list) and cmd and all(isinstance(c, str) for c in cmd)):
            raise CatalogError(f"{app_id}: native apps need a command list")
    for key in ("args",):
        if key in app and not (isinstance(app[key], list) and all(isinstance(a, str) for a in app[key])):
            raise CatalogError(f"{app_id}: {key} must be a list of strings")
    if "keymap" in app and not isinstance(app["keymap"], dict):
        raise CatalogError(f"{app_id}: keymap must be an object")
    return app


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return text[:30] or "site"


class Catalog:
    def __init__(self, paths: Paths) -> None:
        self.paths = paths
        self.apps: dict[str, dict] = {}
        self.order: list[str] = []
        self.reload()

    def reload(self) -> None:
        self.apps.clear()
        self.order.clear()
        builtin = read_json(self.paths.data / "apps.json", {"apps": []})
        for entry in builtin.get("apps", []):
            self._add(entry, custom=False)
        for entry in read_json(self.paths.custom_apps_file, []):
            self._add(entry, custom=True)
        log.info("catalog: %d applications", len(self.apps))

    def _add(self, entry: dict, custom: bool) -> None:
        try:
            app = validate_app(entry)
        except CatalogError as exc:
            log.warning("skipping catalog entry: %s", exc)
            return
        if app["id"] in self.apps:
            log.warning("duplicate app id %s", app["id"])
            return
        app["custom"] = custom
        self.apps[app["id"]] = app
        self.order.append(app["id"])

    def get(self, app_id: str) -> dict | None:
        return self.apps.get(app_id)

    def __iter__(self):
        return (self.apps[i] for i in self.order)

    def _custom_entries(self) -> list[dict]:
        return [
            {k: v for k, v in self.apps[i].items() if k != "custom"}
            for i in self.order if self.apps[i].get("custom")
        ]

    def add_website(self, name: str, url: str, input_mode: str = "gamepad") -> dict:
        name = (name or "").strip()[:40]
        url = (url or "").strip()
        if not name:
            raise CatalogError("name required")
        if "://" not in url:
            url = "https://" + url
        base = "web-" + slugify(name)
        app_id, n = base, 2
        while app_id in self.apps:
            app_id, n = f"{base}-{n}", n + 1
        palette = CUSTOM_PALETTES[len(self._custom_entries()) % len(CUSTOM_PALETTES)]
        entry = validate_app({
            "id": app_id, "name": name, "type": "web", "category": "system", "url": url,
            "input": input_mode if input_mode in INPUT_MODES else "gamepad",
            "icon": "globe", "colors": palette,
            "description": {"fr": f"Site web · {urlparse(url).netloc}", "en": f"Website · {urlparse(url).netloc}"},
        })
        entries = self._custom_entries() + [entry]
        atomic_write_json(self.paths.custom_apps_file, entries)
        self.reload()
        return self.apps[app_id]

    def remove_custom(self, app_id: str) -> None:
        app = self.apps.get(app_id)
        if not app or not app.get("custom"):
            raise CatalogError("only websites you added can be removed")
        entries = [e for e in self._custom_entries() if e["id"] != app_id]
        atomic_write_json(self.paths.custom_apps_file, entries)
        self.reload()


def load_default_flatpaks(path: Path) -> list[str]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        line = line.split("#", 1)[0].strip()
        if line and _FLATPAK_RE.match(line):
            out.append(line)
    return out


def public_app(app: dict[str, Any]) -> dict[str, Any]:
    """The subset of a catalog entry the shell needs."""
    keys = ("id", "name", "type", "category", "description", "icon", "colors", "input",
            "flatpak", "url", "custom", "store", "drm", "needs_mouse")
    return {k: app[k] for k in keys if k in app}
