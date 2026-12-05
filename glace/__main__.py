"""``python3 -m glace`` / ``glace-server``: start the GlaceOS server."""

from __future__ import annotations

import argparse
import logging
import os

from . import NAME, __version__


def main() -> None:
    parser = argparse.ArgumentParser(prog="glace-server", description=f"{NAME} TV shell server")
    parser.add_argument("--dev", action="store_true",
                        help="simulate the system (no sway, no hardware): open the URL in a browser")
    parser.add_argument("--host", default=os.environ.get("GLACE_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("GLACE_PORT", "8787")))
    parser.add_argument("--remote-host", default=os.environ.get("GLACE_REMOTE_HOST"),
                        help="address of the phone remote server (default 0.0.0.0, 127.0.0.1 with --dev)")
    parser.add_argument("--remote-port", type=int, default=int(os.environ.get("GLACE_REMOTE_PORT", "8788")))
    parser.add_argument("-v", "--verbose", action="store_true")
    parser.add_argument("--version", action="version", version=f"{NAME} {__version__}")
    args = parser.parse_args()

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)

    from .server import serve
    remote_host = args.remote_host or ("127.0.0.1" if args.dev else "0.0.0.0")
    serve(dev=args.dev, host=args.host, port=args.port, remote_host=remote_host, remote_port=args.remote_port)


if __name__ == "__main__":
    main()
