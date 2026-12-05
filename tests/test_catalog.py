import json

import pytest

from glace.catalog import Catalog, CatalogError, load_default_flatpaks, slugify, validate_app
from glace.config import Paths


def test_builtin_catalog_is_valid(home):
    catalog = Catalog(Paths())
    ids = [app["id"] for app in catalog]
    assert len(ids) == len(set(ids))
    for wanted in ("youtube", "xcloud", "moonlight", "geforcenow", "netflix", "kodi", "steam"):
        assert wanted in ids
    raw = json.loads((Paths().data / "apps.json").read_text())["apps"]
    assert len(ids) == len(raw), "every built-in entry must validate"


def test_validate_rejects_bad_entries():
    good = {"id": "demo", "name": "Demo", "type": "web", "category": "video", "url": "https://example.org"}
    assert validate_app(good)["input"] == "native"
    for patch in ({"id": "Bad Id"}, {"type": "nope"}, {"url": "javascript:alert(1)"},
                  {"colors": ["red", "blue"]}, {"category": "nope"}):
        with pytest.raises(CatalogError):
            validate_app({**good, **patch})
    with pytest.raises(CatalogError):
        validate_app({"id": "f", "name": "F", "type": "flatpak", "category": "games", "flatpak": "../../etc"})


def test_custom_websites(home):
    catalog = Catalog(Paths())
    app = catalog.add_website("Mon Site Préféré", "https://example.org/tv")
    assert app["id"].startswith("web-")
    assert catalog.get(app["id"])["custom"] is True
    catalog.reload()
    assert catalog.get(app["id"]) is not None
    catalog.remove_custom(app["id"])
    assert catalog.get(app["id"]) is None
    assert slugify("Éte à Paris!") == "ete-a-paris"


def test_default_flatpaks(tmp_path):
    f = tmp_path / "list"
    f.write_text("# comment\ncom.moonlight_stream.Moonlight\n\nnot a ref!\n")
    assert load_default_flatpaks(f) == ["com.moonlight_stream.Moonlight"]
