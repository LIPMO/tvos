"""Several people on one TV: each profile has its own settings (theme,
pinned apps, language...) and its own web app accounts (YouTube, Netflix...).

The first profile keeps the historical locations (``settings.json`` and the
``web`` directory), so existing installations become profile "main".
"""

from __future__ import annotations

import re
import secrets
import shutil
from pathlib import Path

from .config import Paths, atomic_write_json, read_json

MAX_PROFILES = 8
MAIN = "main"
COLORS = ["#0a84ff", "#ff375f", "#30d158", "#ff9f0a", "#bf5af2", "#64d2ff", "#ffd60a", "#ac8e68"]
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


class ProfileError(ValueError):
    pass


def clean_name(name: object) -> str:
    text = " ".join(str(name or "").split())[:24]
    if not text:
        raise ProfileError("empty name")
    return text


class Profiles:
    def __init__(self, paths: Paths) -> None:
        self.paths = paths
        self.file = paths.config / "profiles.json"
        data = read_json(self.file, {})
        items = data.get("profiles") if isinstance(data, dict) else None
        self.items: list[dict] = [p for p in (items or []) if isinstance(p, dict) and p.get("id")]
        if not any(p["id"] == MAIN for p in self.items):
            self.items.insert(0, {"id": MAIN, "name": "Moi", "color": COLORS[0]})
        self.current = data.get("current") if isinstance(data, dict) else None
        if not self.get(self.current):
            self.current = MAIN
        self.ask_on_start = bool(data.get("ask_on_start", True)) if isinstance(data, dict) else True

    def save(self) -> None:
        atomic_write_json(self.file, {"current": self.current, "ask_on_start": self.ask_on_start,
                                      "profiles": self.items})

    def get(self, profile_id: str | None) -> dict | None:
        return next((p for p in self.items if p["id"] == profile_id), None)

    def settings_file(self, profile_id: str) -> Path:
        if profile_id == MAIN:
            return self.paths.config / "settings.json"
        return self.paths.config / "profiles" / profile_id / "settings.json"

    def web_dir(self, profile_id: str) -> Path:
        if profile_id == MAIN:
            return self.paths.state / "web"
        return self.paths.state / "profiles" / profile_id / "web"

    def public(self) -> dict:
        return {"current": self.current, "ask_on_start": self.ask_on_start,
                "profiles": [dict(p) for p in self.items]}

    def add(self, name: object, color: object = None) -> dict:
        if len(self.items) >= MAX_PROFILES:
            raise ProfileError("too many profiles")
        color = color if isinstance(color, str) and _COLOR_RE.match(color) else COLORS[len(self.items) % len(COLORS)]
        profile = {"id": secrets.token_hex(3), "name": clean_name(name), "color": color}
        self.items.append(profile)
        self.save()
        return profile

    def update(self, profile_id: str, patch: dict) -> dict:
        profile = self.get(profile_id)
        if not profile:
            raise ProfileError("unknown profile")
        if "name" in patch:
            profile["name"] = clean_name(patch["name"])
        if "color" in patch:
            if not (isinstance(patch["color"], str) and _COLOR_RE.match(patch["color"])):
                raise ProfileError("invalid color")
            profile["color"] = patch["color"]
        self.save()
        return profile

    def remove(self, profile_id: str) -> None:
        if profile_id == MAIN or profile_id == self.current:
            raise ProfileError("cannot remove this profile")
        if not self.get(profile_id):
            raise ProfileError("unknown profile")
        self.items = [p for p in self.items if p["id"] != profile_id]
        self.save()
        for path in (self.paths.config / "profiles" / profile_id, self.paths.state / "profiles" / profile_id):
            shutil.rmtree(path, ignore_errors=True)

    def select(self, profile_id: str) -> dict:
        profile = self.get(profile_id)
        if not profile:
            raise ProfileError("unknown profile")
        self.current = profile_id
        self.save()
        return profile
