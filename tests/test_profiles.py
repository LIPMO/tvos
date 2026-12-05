import pytest

from glace.config import Paths, Settings
from glace.input import edge_gesture
from glace.profiles import MAIN, ProfileError, Profiles


def test_profiles(home):
    paths = Paths()
    profiles = Profiles(paths)
    assert profiles.current == MAIN
    assert profiles.settings_file(MAIN) == paths.config / "settings.json"
    lea = profiles.add("  Léa  ")
    assert lea["name"] == "Léa" and lea["color"].startswith("#")
    with pytest.raises(ProfileError):
        profiles.add("   ")
    profiles.select(lea["id"])
    again = Profiles(paths)
    assert again.current == lea["id"]
    assert again.web_dir(lea["id"]) != again.web_dir(MAIN)
    with pytest.raises(ProfileError):
        again.remove(lea["id"])  # the current profile
    again.select(MAIN)
    again.remove(lea["id"])
    assert [p["id"] for p in again.items] == [MAIN]
    with pytest.raises(ProfileError):
        again.remove(MAIN)


def test_profile_settings_are_separate(home):
    paths = Paths()
    profiles = Profiles(paths)
    settings = Settings(profiles.settings_file(MAIN))
    settings.update({"theme": "ocean", "first_run": False})
    other = profiles.add("Tom")
    settings.load(profiles.settings_file(other["id"]), base={"language": "en", "first_run": False})
    assert settings["theme"] == "glacier" and settings["language"] == "en" and settings["first_run"] is False
    settings.update({"theme": "forest"})
    settings.load(profiles.settings_file(MAIN))
    assert settings["theme"] == "ocean"


@pytest.mark.parametrize("start,end,expected", [
    ((0.5, 0.99), (0.5, 0.7), "home"),
    ((0.5, 0.01), (0.52, 0.3), "control-center"),
    ((0.01, 0.5), (0.3, 0.52), "back"),
    ((0.5, 0.5), (0.5, 0.1), None),      # not from an edge
    ((0.5, 0.99), (0.5, 0.95), None),    # too short
    ((0.5, 0.99), (0.9, 0.85), None),    # mostly sideways
])
def test_edge_gestures(start, end, expected):
    assert edge_gesture(start, end) == expected
