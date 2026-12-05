"""Time zones offered in Settings, plus the current one."""

from __future__ import annotations

import os
from pathlib import Path

COMMON = [
    "Europe/Paris", "Europe/Brussels", "Europe/Zurich", "Europe/Luxembourg", "Europe/London",
    "Europe/Madrid", "Europe/Lisbon", "Europe/Berlin", "Europe/Rome", "Europe/Amsterdam",
    "America/Montreal", "America/Toronto", "America/New_York", "America/Chicago",
    "America/Denver", "America/Los_Angeles", "America/Guadeloupe", "America/Martinique",
    "America/Cayenne", "Indian/Reunion", "Indian/Mayotte", "Pacific/Noumea", "Pacific/Tahiti",
    "Africa/Casablanca", "Africa/Algiers", "Africa/Tunis", "Africa/Dakar", "Africa/Abidjan",
    "Asia/Tokyo", "Asia/Dubai", "Australia/Sydney", "UTC",
]


def current_timezone() -> str:
    try:
        target = os.readlink("/etc/localtime")
        if "zoneinfo/" in target:
            return target.split("zoneinfo/", 1)[1]
    except OSError:
        pass
    try:
        return Path("/etc/timezone").read_text().strip() or "UTC"
    except OSError:
        return "UTC"


def valid_timezone(zone: str) -> bool:
    if zone in COMMON:
        return True
    base = Path("/usr/share/zoneinfo")
    try:
        path = (base / zone).resolve()
    except (OSError, ValueError):
        return False
    return path.is_file() and base.resolve() in path.parents and ".." not in zone
