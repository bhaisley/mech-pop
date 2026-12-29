#!/usr/bin/env python3
"""Run the browser build on loopback from a checkout or extracted web bundle."""
import argparse
import errno
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser


class GameFiles(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{
        ".js": "application/javascript",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
        ".mp3": "audio/mpeg",
    })

    def list_directory(self, path):
        self.send_error(404)
        return None

    def log_request(self, code="-", size="-"):
        if str(code) not in ("200", "304"):
            super().log_request(code, size)


class LocalGame(ThreadingHTTPServer):
    request_queue_size = 64


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true", help="Print the address without opening a tab")
    parser.add_argument("--port", type=int, default=8740)
    args = parser.parse_args()
    here = Path(__file__).resolve().parent
    site = here / "site" if (here / "site").is_dir() else here.parent / "docs"
    if not (site / "index.html").is_file() or not (site / "game" / "view.js").is_file():
        raise SystemExit("Extract the entire MECH POP web folder before opening the launcher.")
    handler = partial(GameFiles, directory=str(site))
    try:
        server = LocalGame(("127.0.0.1", args.port), handler)
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
        server = LocalGame(("127.0.0.1", 0), handler)
    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"MECH POP · Studio Light\n{url}\nKeep this window open while playing. Press Control-C to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
