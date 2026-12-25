"""Cross-Stitch Studio — Local-network web server and REST API.

Serves the iPad/Desktop Cross-Stitch Pattern Studio over the local network
using Python's standard ThreadingHTTPServer, SQLite persistence, and the
CIEDE2000 DMC embroidery floss conversion engine.
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import subprocess
import sys
import uuid
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import parse_qs, unquote, urlparse

from app.backstitch import generate_auto_backstitch
from app.color_engine import CATALOG, convert_image_to_pattern, parse_hex_color
from app.network import get_network_info
from app.storage import PatternStore
from app.symbols import get_symbol_catalog
from app.updater import UpdateManager
from app.version import RESTART_EXIT_CODE, __version__

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DEFAULT_DB_PATH = BASE_DIR / "data" / "stitchcraft.db"
MAX_BODY_BYTES = 35 * 1024 * 1024  # 35 MB for high-resolution iPad photos

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/manifest+json", ".json")
mimetypes.add_type("image/svg+xml", ".svg")


class StitchServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        store: PatternStore,
        static_dir: Path = STATIC_DIR,
        updater: Optional[UpdateManager] = None,
    ) -> None:
        self.store = store
        self.static_dir = static_dir.resolve()
        self.boot_id = uuid.uuid4().hex[:12]
        self.restart_requested = False
        persisted_auto = store.get_setting("auto_update_check", "0") == "1"
        self.updater = updater or UpdateManager(
            base_dir=BASE_DIR,
            current_version=__version__,
            auto_check_enabled=persisted_auto,
            on_restart_requested=self.request_restart,
            on_auto_check_changed=lambda enabled: store.set_setting(
                "auto_update_check", "1" if enabled else "0"
            ),
        )
        super().__init__(server_address, StitchRequestHandler)

    def request_restart(self) -> None:
        self.restart_requested = True
        self.shutdown()


class StitchRequestHandler(BaseHTTPRequestHandler):
    server: StitchServer  # type: ignore[assignment]

    def log_message(self, format: str, *args: Any) -> None:
        # Clean concise access log
        sys.stdout.write(f"[{self.address_string()}] {format % args}\n")
        sys.stdout.flush()

    def _send_json(self, payload: Any, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, message: str, status: int = HTTPStatus.BAD_REQUEST) -> None:
        self._send_json({"error": message}, status=status)

    def _is_same_origin(self) -> bool:
        """Guard mutating update endpoints against cross-site browser CSRF."""
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return True  # Non-browser clients / same-origin calls without Origin
        host = (self.headers.get("Host") or "").strip().lower()
        parsed = urlparse(origin)
        return bool(host and parsed.netloc.lower() == host)

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        if length > MAX_BODY_BYTES:
            raise ValueError(f"Request body exceeds limit ({MAX_BODY_BYTES // (1024 * 1024)} MB)")
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object")
        return data

    def _serve_static(self, rel_path: str) -> None:
        clean = unquote(rel_path).lstrip("/")
        if not clean:
            clean = "index.html"
        target = (self.server.static_dir / clean).resolve()
        try:
            target.relative_to(self.server.static_dir)
        except ValueError:
            self._send_error_json("Forbidden", HTTPStatus.FORBIDDEN)
            return

        if not target.is_file():
            self._send_error_json("Not found", HTTPStatus.NOT_FOUND)
            return

        content = target.read_bytes()
        mime, _ = mimetypes.guess_type(str(target))
        if not mime:
            mime = "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "image/svg+xml"):
            mime = f"{mime}; charset=utf-8"

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        try:
            if path == "/api/info":
                port = int(self.server.server_address[1])
                info = get_network_info(port)
                info["version"] = __version__
                info["boot_id"] = self.server.boot_id
                info["thread_count"] = len(CATALOG.threads)
                info["symbols"] = get_symbol_catalog()
                info["update"] = self.server.updater.get_status()
                self._send_json(info)
                return

            if path == "/api/update/status":
                self._send_json(self.server.updater.get_status())
                return

            if path == "/api/threads":
                q = qs.get("q", [""])[0]
                limit = max(1, min(500, int(qs.get("limit", ["60"])[0])))
                self._send_json({"threads": CATALOG.search(q, limit=limit)})
                return

            if path == "/api/threads/match":
                hex_val = qs.get("hex", ["#000000"])[0]
                limit = max(1, min(20, int(qs.get("limit", ["6"])[0])))
                r, g, b = parse_hex_color(hex_val)
                self._send_json({"matches": CATALOG.match_rgb(r, g, b, limit=limit)})
                return

            if path == "/api/update/check":
                if not self._is_same_origin():
                    self._send_error_json("Cross-origin update requests are not allowed", HTTPStatus.FORBIDDEN)
                    return
                self._send_json(self.server.updater.check_for_updates())
                return

            if path == "/api/update/settings":
                if not self._is_same_origin():
                    self._send_error_json("Cross-origin update requests are not allowed", HTTPStatus.FORBIDDEN)
                    return
                body = self._read_json_body()
                enabled = bool(body.get("auto_check_enabled", False))
                self._send_json(self.server.updater.set_auto_check(enabled))
                return

            if path == "/api/update/apply":
                if not self._is_same_origin():
                    self._send_error_json("Cross-origin update requests are not allowed", HTTPStatus.FORBIDDEN)
                    return
                result = self.server.updater.apply_update(trigger_restart=True)
                self._send_json(result)
                return

            if path == "/api/patterns":
                self._send_json({"patterns": self.server.store.list_patterns()})
                return

            if path.startswith("/api/patterns/"):
                pattern_id = unquote(path[len("/api/patterns/") :]).strip("/")
                if "/" not in pattern_id and pattern_id:
                    pat = self.server.store.get_pattern(pattern_id)
                    if not pat:
                        self._send_error_json("Pattern not found", HTTPStatus.NOT_FOUND)
                        return
                    self._send_json(pat)
                    return

            if path.startswith("/api/"):
                self._send_error_json("Unknown API endpoint", HTTPStatus.NOT_FOUND)
                return

            self._serve_static(path)
        except ValueError as exc:
            self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_error_json(f"Server error: {exc}", HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            if path == "/api/convert":
                body = self._read_json_body()
                img_b64 = str(body.get("image_base64", ""))
                if not img_b64:
                    raise ValueError("image_base64 is required")
                if "," in img_b64 and img_b64.startswith("data:"):
                    img_b64 = img_b64.split(",", 1)[1]
                image_bytes = base64.b64decode(img_b64)

                result = convert_image_to_pattern(
                    image_bytes=image_bytes,
                    width=int(body.get("width", 60)),
                    height=int(body.get("height", 60)),
                    max_colors=int(body.get("max_colors", 24)),
                    palette_mode=str(body.get("palette_mode", "dmc")),
                    dither=float(body.get("dither", 0.0)),
                    confetti_min=int(body.get("confetti_min", 0)),
                    crop=body.get("crop"),
                    fit_mode=str(body.get("fit_mode", "stretch")),
                    brightness=float(body.get("brightness", 1.0)),
                    contrast=float(body.get("contrast", 1.0)),
                    saturation=float(body.get("saturation", 1.0)),
                    transparent_bg=bool(body.get("transparent_bg", True)),
                    fabric_count=int(body.get("fabric_count", 14)),
                )
                if bool(body.get("auto_backstitch", False)):
                    result["backstitch"] = generate_auto_backstitch(
                        width=result["width"],
                        height=result["height"],
                        palette=result["palette"],
                        grid=result["grid"],
                        threshold=float(body.get("backstitch_threshold", 26.0)),
                        outline_outer=True,
                        smooth_diagonals=bool(body.get("backstitch_smooth", True)),
                        min_chain_len=int(body.get("backstitch_min_chain", 2)),
                        thread=body.get("backstitch_thread"),
                        strands=int(body.get("backstitch_strands", 1)),
                    )
                else:
                    result["backstitch"] = []
                self._send_json(result)
                return

            if path == "/api/backstitch/auto":
                body = self._read_json_body()
                segments = generate_auto_backstitch(
                    width=int(body.get("width", 0)),
                    height=int(body.get("height", 0)),
                    palette=body.get("palette") or [],
                    grid=body.get("grid") or [],
                    threshold=float(body.get("threshold", 26.0)),
                    outline_outer=bool(body.get("outline_outer", True)),
                    smooth_diagonals=bool(body.get("smooth_diagonals", True)),
                    min_chain_len=int(body.get("min_chain_len", 2)),
                    thread=body.get("thread"),
                    strands=int(body.get("strands", 1)),
                )
                self._send_json({"backstitch": segments})
                return

            if path == "/api/update/check":
                if not self._is_same_origin():
                    self._send_error_json("Cross-origin update requests are not allowed", HTTPStatus.FORBIDDEN)
                    return
                self._send_json(self.server.updater.check_for_updates())
                return

            if path == "/api/update/settings":
                if not self._is_same_origin():
                    self._send_error_json("Cross-origin update requests are not allowed", HTTPStatus.FORBIDDEN)
                    return
                body = self._read_json_body()
                enabled = bool(body.get("auto_check_enabled", False))
                self._send_json(self.server.updater.set_auto_check(enabled))
                return

            if path == "/api/update/apply":
                if not self._is_same_origin():
                    self._send_error_json("Cross-origin update requests are not allowed", HTTPStatus.FORBIDDEN)
                    return
                result = self.server.updater.apply_update(trigger_restart=True)
                self._send_json(result)
                return

            if path == "/api/patterns":
                body = self._read_json_body()
                created = self.server.store.create_pattern(body)
                self._send_json(created, status=HTTPStatus.CREATED)
                return

            if path.startswith("/api/patterns/") and path.endswith("/duplicate"):
                rest = path[len("/api/patterns/") : -len("/duplicate")].strip("/")
                body = self._read_json_body()
                dup = self.server.store.duplicate_pattern(
                    unquote(rest), reset_progress=bool(body.get("reset_progress", False))
                )
                if not dup:
                    self._send_error_json("Pattern not found", HTTPStatus.NOT_FOUND)
                    return
                self._send_json(dup, status=HTTPStatus.CREATED)
                return

            self._send_error_json("Unknown API endpoint", HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_error_json(f"Server error: {exc}", HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_PUT(self) -> None:
        self._handle_update()

    def do_PATCH(self) -> None:
        self._handle_update()

    def _handle_update(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path.startswith("/api/patterns/"):
                pattern_id = unquote(path[len("/api/patterns/") :]).strip("/")
                if pattern_id and "/" not in pattern_id:
                    body = self._read_json_body()
                    updated = self.server.store.update_pattern(pattern_id, body)
                    if not updated:
                        self._send_error_json("Pattern not found", HTTPStatus.NOT_FOUND)
                        return
                    self._send_json(updated)
                    return
            self._send_error_json("Unknown API endpoint", HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_error_json(f"Server error: {exc}", HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path.startswith("/api/patterns/"):
                pattern_id = unquote(path[len("/api/patterns/") :]).strip("/")
                if pattern_id and "/" not in pattern_id:
                    deleted = self.server.store.delete_pattern(pattern_id)
                    if not deleted:
                        self._send_error_json("Pattern not found", HTTPStatus.NOT_FOUND)
                        return
                    self._send_json({"deleted": True, "id": pattern_id})
                    return
            self._send_error_json("Unknown API endpoint", HTTPStatus.NOT_FOUND)
        except Exception as exc:
            self._send_error_json(f"Server error: {exc}", HTTPStatus.INTERNAL_SERVER_ERROR)


def create_server(
    host: str = "0.0.0.0",
    port: int = 8080,
    db_path: Optional[Path] = None,
    updater: Optional[UpdateManager] = None,
) -> StitchServer:
    store = PatternStore(db_path or DEFAULT_DB_PATH)
    return StitchServer((host, port), store=store, static_dir=STATIC_DIR, updater=updater)


def main() -> None:
    parser = argparse.ArgumentParser(description="Cross-Stitch Studio local-network server")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"), help="Bind host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")), help="Port (default: 8080)")
    parser.add_argument("--db", default=os.environ.get("STITCH_DB", str(DEFAULT_DB_PATH)), help="SQLite database path")
    parser.add_argument("--auto-update-check", action="store_true", help="Enable opt-in background GitHub update checks")
    args = parser.parse_args()

    srv = create_server(host=args.host, port=args.port, db_path=Path(args.db))
    if args.auto_update_check:
        srv.updater.set_auto_check(True)
    elif srv.updater.get_status().get("auto_check_enabled"):
        srv.updater.start_background_checks(initial_delay=2.0)

    net = get_network_info(args.port)
    auto_mode = "ON (opted in)" if srv.updater.get_status().get("auto_check_enabled") else "OFF (manual check only)"

    print("\n============================================================")
    print(f"  Cross-Stitch Studio v{__version__} is running!")
    print("============================================================")
    print(f"  This computer : {net['local_url']}")
    for url in net["lan_urls"]:
        print(f"  iPad / LAN    : {url}")
    print(f"  Hostname      : {net['hostname_url']}")
    print(f"  Database      : {args.db}")
    print(f"  Thread catalog: {len(CATALOG.threads)} official DMC floss colors")
    print(f"  Update checks : {auto_mode}")
    print("  Press Ctrl+C to stop.")
    print("============================================================\n")
    sys.stdout.flush()

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Cross-Stitch Studio...")
    finally:
        srv.updater.stop()
        srv.server_close()

    if srv.restart_requested:
        print("\nRestarting Cross-Stitch Studio with newly installed update...")
        sys.stdout.flush()
        if os.environ.get("STITCH_WRAPPER") == "1":
            sys.exit(RESTART_EXIT_CODE)
        # Direct invocation fallback: respawn fresh process after releasing the port
        subprocess.Popen([sys.executable, str(BASE_DIR / "server.py"), *sys.argv[1:]], cwd=str(BASE_DIR))
        sys.exit(0)


if __name__ == "__main__":
    main()
