import re

import pytest

from glace import remote
from glace.remote import Pairing, PairingError, qr_svg


def test_pairing_flow(tmp_path):
    p = Pairing(tmp_path / "devices.json")
    with pytest.raises(PairingError, match="pairing-closed"):
        p.pair("000000", "Phone")
    pin = p.start()
    assert re.fullmatch(r"\d{6}", pin)
    wrong = "000000" if pin != "000000" else "111111"
    with pytest.raises(PairingError, match="bad-pin"):
        p.pair(wrong, "Phone")
    device_id, token = p.pair(pin, "  Pixel   de Léa  ")
    assert p.devices[device_id]["name"] == "Pixel de Léa"
    assert p.pin != pin, "a PIN pairs a single phone"
    assert token not in (tmp_path / "devices.json").read_text(), "only a hash of the token is stored"
    assert Pairing(tmp_path / "devices.json").check(token) == device_id
    assert p.check("forged") is None
    assert p.check(None) is None
    assert p.revoke(device_id) is True
    assert p.check(token) is None


def test_pin_is_renewed_after_failed_attempts(tmp_path):
    p = Pairing(tmp_path / "devices.json")
    pin = p.start()
    wrong = "000000" if pin != "000000" else "111111"
    for _ in range(remote.PIN_ATTEMPTS - 1):
        with pytest.raises(PairingError, match="bad-pin"):
            p.pair(wrong, "x")
    with pytest.raises(PairingError, match="pin-renewed"):
        p.pair(wrong, "x")
    assert p.active
    assert p.attempts == 0


def test_pin_expires(tmp_path, monkeypatch):
    p = Pairing(tmp_path / "devices.json")
    pin = p.start()
    monkeypatch.setattr(remote.time, "monotonic", lambda: p.pin_expires + 1)
    with pytest.raises(PairingError, match="pairing-closed"):
        p.pair(pin, "x")


def test_device_limit(tmp_path):
    p = Pairing(tmp_path / "devices.json")
    for i in range(remote.MAX_DEVICES + 3):
        p.pair(p.start(), f"phone {i}")
    assert len(p.devices) == remote.MAX_DEVICES


def test_qr_code():
    svg = qr_svg("http://192.168.1.20:8788/#pin=123456")
    if svg is None:
        pytest.skip("python3-qrcode not installed")
    assert svg.startswith("<svg") and "<path" in svg
