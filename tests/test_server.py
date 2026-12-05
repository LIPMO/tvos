"""The shell API and the phone remote API, through real HTTP requests."""

import asyncio
import socket

import pytest
from aiohttp.test_utils import TestClient, TestServer


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def glace(home):
    from glace.server import Glace
    return Glace(dev=True, remote_host="127.0.0.1", remote_port=free_port())


def test_shell_api_guard(glace):
    async def scenario():
        async with TestClient(TestServer(glace.make_app())) as client:
            r = await client.get("/api/state")
            assert r.status == 200
            state = await r.json()
            assert state["live"] is True
            assert any(app["id"] == "youtube" for app in state["apps"])

            # writes need the X-Glace header (websites cannot add it)...
            r = await client.patch("/api/settings", json={"theme": "aurora"})
            assert r.status == 403
            # ...and must not come from another origin
            r = await client.patch("/api/settings", json={"theme": "aurora"},
                                   headers={"X-Glace": "1", "Origin": "https://evil.example"})
            assert r.status == 403
            r = await client.patch("/api/settings", json={"theme": "aurora"}, headers={"X-Glace": "1"})
            assert r.status == 200
            assert glace.settings["theme"] == "aurora"
            r = await client.patch("/api/settings", json={"theme": "nope"}, headers={"X-Glace": "1"})
            assert r.status == 400

            r = await client.get("/api/installer")
            disks = (await r.json())["disks"]
            assert disks and all(d["path"].startswith("/dev/") for d in disks)
    run(scenario())


def test_phone_remote_api(glace):
    async def scenario():
        service = glace.remote
        async with TestClient(TestServer(service.make_app())) as client:
            r = await client.get("/api/info")
            assert r.status == 200 and (await r.json())["pairing"] is False
            assert (await client.get("/api/state")).status == 401
            assert (await client.get("/api/state", headers={"Authorization": "Bearer forged"})).status == 401

            pin = service.start_pairing()["pin"]
            wrong = "000000" if pin != "000000" else "111111"
            r = await client.post("/api/pair", json={"pin": wrong, "name": "Test"})
            assert r.status == 403
            # cross-site form posts are refused
            r = await client.post("/api/pair", data={"pin": pin, "name": "Test"})
            assert r.status == 415
            r = await client.post("/api/pair", json={"pin": pin, "name": "Test"})
            assert r.status == 200
            token = (await r.json())["token"]

            auth = {"Authorization": f"Bearer {token}"}
            r = await client.get("/api/state", headers=auth)
            assert r.status == 200
            r = await client.get("/api/apps", headers=auth)
            assert any(app["id"] == "moonlight" for app in (await r.json())["apps"])
            r = await client.post("/api/forget", json={}, headers=auth)
            assert r.status == 200
            assert (await client.get("/api/state", headers=auth)).status == 401
    run(scenario())
