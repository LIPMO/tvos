import json

import pytest

from glace.config import DEFAULT_SETTINGS, Settings, SettingsError


def test_defaults_and_persistence(tmp_path):
    path = tmp_path / "settings.json"
    s = Settings(path)
    assert s["language"] == "fr"
    assert s["remote_enabled"] is True
    s.update({"theme": "aurora", "ui_scale": 1.25})
    again = Settings(path)
    assert again["theme"] == "aurora"
    assert again["ui_scale"] == 1.25


@pytest.mark.parametrize("patch", [
    {"theme": "rainbow"}, {"language": "de"}, {"ui_scale": 5}, {"sounds": "yes"},
    {"unknown_key": 1}, {"mouse_speed": True},
])
def test_rejects_invalid_values(tmp_path, patch):
    s = Settings(tmp_path / "settings.json")
    with pytest.raises(SettingsError):
        s.update(patch)


def test_ignores_corrupt_stored_values(tmp_path):
    path = tmp_path / "settings.json"
    path.write_text(json.dumps({"theme": "nope", "sounds": False, "bogus": 1}))
    s = Settings(path)
    assert s["theme"] == DEFAULT_SETTINGS["theme"]
    assert s["sounds"] is False


def test_reset_skips_onboarding(tmp_path):
    s = Settings(tmp_path / "settings.json")
    s.update({"theme": "ocean"})
    s.reset()
    assert s["theme"] == DEFAULT_SETTINGS["theme"]
    assert s["first_run"] is False
