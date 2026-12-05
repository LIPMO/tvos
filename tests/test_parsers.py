import json

import pytest

from glace.system.audio import parse_volume
from glace.system.bluetooth import BluetoothError, check_mac, kind_of, parse_devices, parse_info
from glace.system.installer import MIN_SIZE, parse_disks
from glace.system.network import explain_error, parse_wifi_list, split_terse


def test_nmcli_terse_escaping():
    assert split_terse(r"*:Box\:5G:72:WPA2") == ["*", "Box:5G", "72", "WPA2"]


def test_wifi_list_dedup_and_order():
    text = "\n".join([
        " :Voisin:40:WPA2",
        "*:Maison:65:WPA2",
        " :Maison:80:WPA2",
        " :Café:90:",
        " ::50:WPA2",
    ])
    nets = parse_wifi_list(text, saved={"Maison"})
    assert [n["ssid"] for n in nets] == ["Maison", "Café", "Voisin"]
    assert nets[0]["active"] and nets[0]["saved"]
    assert nets[1]["secure"] is False


def test_nmcli_errors():
    assert explain_error("Error: Secrets were required, but not provided") == "bad-password"
    assert explain_error("Error: No network with SSID 'x' found.") == "not-found"
    assert explain_error("weird") == "failed"


def test_bluetooth_parsing():
    devices = parse_devices("Device AA:BB:CC:DD:EE:FF Xbox Wireless Controller\ngarbage\n")
    assert devices == {"AA:BB:CC:DD:EE:FF": "Xbox Wireless Controller"}
    info = parse_info("\tName: Xbox Wireless Controller\n\tIcon: input-gaming\n\tPaired: yes\n"
                      "\tConnected: no\n\tBattery Percentage: 0x37 (55)\n")
    assert info == {"name": "Xbox Wireless Controller", "icon": "input-gaming", "paired": True,
                    "connected": False, "battery": 55}
    assert kind_of("input-gaming", "") == "gamepad"
    assert kind_of(None, "Manette 8BitDo") == "gamepad"
    assert kind_of("audio-headset", "Casque") == "audio"
    assert check_mac("aa:bb:cc:dd:ee:ff") == "AA:BB:CC:DD:EE:FF"
    with pytest.raises(BluetoothError):
        check_mac("AA:BB; rm -rf /")


def test_volume():
    assert parse_volume("Volume: 0.45") == (0.45, False)
    assert parse_volume("Volume: 0.30 [MUTED]") == (0.30, True)


def test_disks():
    lsblk = {"blockdevices": [
        {"name": "sda", "path": "/dev/sda", "size": 2_000_398_934_016, "model": "BarraCuda", "vendor": "ATA",
         "tran": "sata", "rm": False, "ro": False, "type": "disk", "hotplug": False},
        {"name": "nvme0n1", "path": "/dev/nvme0n1", "size": 500_107_862_016, "model": "Samsung SSD 980",
         "vendor": None, "tran": "nvme", "rm": False, "ro": False, "type": "disk", "hotplug": False},
        {"name": "sdb", "path": "/dev/sdb", "size": 32_000_000_000, "model": "USB Stick", "vendor": "",
         "tran": "usb", "rm": True, "ro": False, "type": "disk", "hotplug": True},
        {"name": "sdc", "path": "/dev/sdc", "size": MIN_SIZE - 1, "type": "disk", "rm": False, "ro": False},
        {"name": "loop0", "path": "/dev/loop0", "size": 900_000_000_000, "type": "loop"},
        {"name": "zram0", "path": "/dev/zram0", "size": 90_000_000_000, "type": "disk"},
        {"name": "sr0", "path": "/dev/sr0", "size": 90_000_000_000, "type": "rom"},
        {"name": "sdd", "path": "/dev/sdd", "size": 90_000_000_000, "type": "disk", "ro": True},
    ]}
    disks = parse_disks(json.dumps(lsblk))
    assert [d["path"] for d in disks] == ["/dev/sda", "/dev/nvme0n1", "/dev/sdb"]
    assert disks[0]["model"] == "ATA BarraCuda"
    assert disks[2]["removable"] is True
    # the live USB stick itself is never offered
    assert "/dev/sdb" not in [d["path"] for d in parse_disks(json.dumps(lsblk), {"/dev/sdb"})]
    assert parse_disks("not json") == []
