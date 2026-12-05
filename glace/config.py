"""Paths and persistent settings."""

from __future__ import annotations

import copy
import json
import logging
import os
import tempfile
from pathlib import Path
from typing import Any

log = logging.getLogger("glace.config")

SOURCE_ROOT = Path(__file__).resolve().parent.parent


def _env_path(var: str, default: Path) -> Path:
    value = os.environ.get(var)
    return Path(value) if value else default


class Paths:
    """Every location GlaceOS reads from or writes to.

    When the code runs from a source checkout (``shell/index.html`` next to the
    package) the shared data comes from the checkout, otherwise from
    ``/usr/share/glace``. ``GLACE_SHARE`` overrides both.
    """

    def __init__(self, home: Path | None = None) -> None:
        home = home or Path.home()
        default_share = SOURCE_ROOT if (SOURCE_ROOT / "shell" / "index.html").exists() else Path("/usr/share/glace")
        self.share = _env_path("GLACE_SHARE", default_share)
        self.shell = self.share / "shell"
        self.data = self.share / "data"
        self.extension = self.share / "extension"
        self.remote = self.share / "remote"

        config_home = _env_path("XDG_CONFIG_HOME", home / ".config")
        data_home = _env_path("XDG_DATA_HOME", home / ".local" / "share")
        runtime = os.environ.get("XDG_RUNTIME_DIR") or tempfile.gettempdir()

        self.config = _env_path("GLACE_CONFIG", config_home / "glace")
        self.state = data_home / "glace"
        self.runtime = Path(runtime) / "glace"
        self.web_profiles = self.state / "web"
        self.settings_file = self.config / "settings.json"
        self.custom_apps_file = self.config / "custom-apps.json"
        self.sway_dir = self.config / "sway"
        self.screenshots = _env_path("XDG_PICTURES_DIR", home / "Images") / "Captures"

        libexec = SOURCE_ROOT / "bin" if (SOURCE_ROOT / "bin" / "glace-run").exists() else Path("/usr/lib/glace")
        self.libexec = _env_path("GLACE_LIBEXEC", libexec)
        self.glace_run = self.libexec / "glace-run"
        self.glace_admin = Path(os.environ.get("GLACE_ADMIN", "/usr/lib/glace/glace-admin"))
        self.default_flatpaks = Path(os.environ.get("GLACE_DEFAULT_FLATPAKS", "/etc/glace/default-flatpaks"))

    def ensure(self) -> None:
        for path in (self.config, self.state, self.runtime, self.web_profiles, self.sway_dir):
            path.mkdir(parents=True, exist_ok=True)


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        raise


def read_json(path: Path, default: Any) -> Any:
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        return copy.deepcopy(default)
    except (OSError, ValueError) as exc:
        log.warning("cannot read %s (%s), using defaults", path, exc)
        return copy.deepcopy(default)


DEFAULT_SETTINGS: dict[str, Any] = {
    "language": "fr",
    "device_name": "GlaceOS",
    "theme": "glacier",
    "reduce_transparency": False,
    "refraction": True,
    "reduce_motion": False,
    "ui_scale": 1.0,
    "safe_area": 3,
    "clock_24h": True,
    "sounds": True,
    "rumble": True,
    "screensaver_minutes": 5,
    "display_off_minutes": 30,
    "mouse_speed": 1.0,
    "pinned": ["youtube", "xcloud", "moonlight", "netflix", "geforcenow", "steam", "kodi", "spotify"],
    "hidden": [],
    "remote_enabled": True,
    "ambient_eco": True,
    "first_run": True,
}

# Values the shell may set, with the accepted range for numbers.
_RANGES = {
    "ui_scale": (0.75, 1.5),
    "safe_area": (0, 8),
    "screensaver_minutes": (0, 120),
    "display_off_minutes": (0, 480),
    "mouse_speed": (0.25, 3.0),
}
_CHOICES = {
    "language": {"fr", "en"},
    "theme": {"glacier", "aurora", "ocean", "sunset", "graphite", "forest"},
}


class SettingsError(ValueError):
    pass


class Settings:
    """User settings persisted as JSON, validated against ``DEFAULT_SETTINGS``."""

    def __init__(self, path: Path) -> None:
        self.load(path)

    def load(self, path: Path, base: dict[str, Any] | None = None) -> None:
        """(Re)load from ``path``; ``base`` fills what the file lacks (a new
        profile starts from the device-wide choices)."""
        self.path = path
        stored = read_json(path, {})
        self._data = copy.deepcopy(DEFAULT_SETTINGS)
        if base:
            self._data.update(copy.deepcopy(base))
        if isinstance(stored, dict):
            for key, value in stored.items():
                try:
                    self._data[key] = self._validate(key, value)
                except SettingsError as exc:
                    log.warning("ignoring stored setting %s: %s", key, exc)

    def __getitem__(self, key: str) -> Any:
        return self._data[key]

    def get(self, key: str, default: Any = None) -> Any:
        return self._data.get(key, default)

    def as_dict(self) -> dict[str, Any]:
        return copy.deepcopy(self._data)

    def update(self, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise SettingsError("patch must be an object")
        clean = {key: self._validate(key, value) for key, value in patch.items()}
        self._data.update(clean)
        self.save()
        return clean

    def reset(self) -> None:
        self._data = copy.deepcopy(DEFAULT_SETTINGS)
        self._data["first_run"] = False
        self.save()

    def save(self) -> None:
        atomic_write_json(self.path, self._data)

    @staticmethod
    def _validate(key: str, value: Any) -> Any:
        if key not in DEFAULT_SETTINGS:
            raise SettingsError(f"unknown setting {key!r}")
        default = DEFAULT_SETTINGS[key]
        if isinstance(default, bool):
            if not isinstance(value, bool):
                raise SettingsError(f"{key} must be a boolean")
            return value
        if isinstance(default, (int, float)):
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise SettingsError(f"{key} must be a number")
            low, high = _RANGES.get(key, (float("-inf"), float("inf")))
            if not low <= value <= high:
                raise SettingsError(f"{key} must be between {low} and {high}")
            return type(default)(value) if isinstance(default, int) and float(value).is_integer() else value
        if isinstance(default, str):
            if not isinstance(value, str):
                raise SettingsError(f"{key} must be a string")
            value = value.strip()
            if key in _CHOICES and value not in _CHOICES[key]:
                raise SettingsError(f"{key} must be one of {sorted(_CHOICES[key])}")
            if key == "device_name" and not (1 <= len(value) <= 40):
                raise SettingsError("device_name must be 1-40 characters")
            return value
        if isinstance(default, list):
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise SettingsError(f"{key} must be a list of strings")
            seen: list[str] = []
            for item in value:
                if item not in seen:
                    seen.append(item)
            return seen[:64]
        raise SettingsError(f"unsupported setting {key!r}")
