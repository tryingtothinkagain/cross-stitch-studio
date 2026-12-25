"""Tests for background GitHub update checking and safe ZIP self-upgrading."""

from __future__ import annotations

import io
import json
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from app.updater import UpdateManager, apply_zip_update_bytes, is_newer_version, parse_version
from app.version import GITHUB_OWNER, GITHUB_REPO
from server import create_server


def _build_release_zip(version: str = "1.3.0", extra_files: dict[str, bytes] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("cross-stitch-studio/server.py", b"# upgraded server\n")
        zf.writestr("cross-stitch-studio/app/version.py", f'__version__ = "{version}"\n'.encode("utf-8"))
        zf.writestr("cross-stitch-studio/static/index.html", b"<html>v" + version.encode("utf-8") + b"</html>")
        zf.writestr("cross-stitch-studio/requirements.txt", b"Pillow>=10.0.0\nnumpy>=1.24.0\n")
        for name, data in (extra_files or {}).items():
            zf.writestr(name, data)
    return buf.getvalue()


def test_semver_comparison():
    assert parse_version("v1.2.0") == (1, 2, 0)
    assert is_newer_version("1.2.1", "1.2.0") is True
    assert is_newer_version("v1.10.0", "v1.2.0") is True
    assert is_newer_version("2.0.0", "1.9.9") is True
    assert is_newer_version("v1.2.0", "1.2.0") is False
    assert is_newer_version("1.1.9", "1.2.0") is False


def test_apply_zip_update_preserves_user_data_and_updates_code():
    with tempfile.TemporaryDirectory() as tmp:
        install_dir = Path(tmp)
        (install_dir / "data").mkdir()
        db_file = install_dir / "data" / "stitchcraft.db"
        db_file.write_bytes(b"PRECIOUS_USER_PATTERNS_DB")
        (install_dir / "app").mkdir()
        (install_dir / "app" / "version.py").write_text('__version__ = "1.2.0"\n', encoding="utf-8")
        (install_dir / "requirements.txt").write_text("Pillow>=10.0.0\nnumpy>=1.24.0\n", encoding="utf-8")

        # Even if a ZIP attempted to include data/stitchcraft.db, it MUST be ignored!
        zbytes = _build_release_zip(
            "1.3.0",
            extra_files={"cross-stitch-studio/data/stitchcraft.db": b"OVERWRITTEN_BAD"},
        )
        res = apply_zip_update_bytes(zbytes, install_dir)
        assert res["installed_version"] == "1.3.0"
        assert res["updated_files"] == 4
        assert res["deps_changed"] is False
        assert db_file.read_bytes() == b"PRECIOUS_USER_PATTERNS_DB"
        assert '1.3.0' in (install_dir / "app" / "version.py").read_text(encoding="utf-8")


def test_apply_zip_update_blocks_zip_slip_and_invalid_archives():
    with tempfile.TemporaryDirectory() as tmp:
        install_dir = Path(tmp)
        evil_zip = _build_release_zip("1.3.0", extra_files={"cross-stitch-studio/../../outside.txt": b"nope"})
        with pytest.raises(ValueError, match="Unsafe path"):
            apply_zip_update_bytes(evil_zip, install_dir)

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("random/readme.txt", b"not cross stitch studio")
        with pytest.raises(ValueError, match="valid Cross-Stitch Studio"):
            apply_zip_update_bytes(buf.getvalue(), install_dir)


def test_update_manager_detects_newer_github_release_and_exposes_api():
    fake_release = {
        "tag_name": "v9.9.0",
        "name": "Cross-Stitch Studio v9.9.0",
        "body": "## Highlights\n- New awesome stitch feature",
        "html_url": f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/tag/v9.9.0",
        "published_at": "2026-12-26T00:00:00Z",
        "assets": [
            {
                "name": "cross-stitch-studio.zip",
                "size": 123456,
                "browser_download_url": (
                    f"https://github.com/{GITHUB_OWNER}/{GITHUB_REPO}/releases/download/v9.9.0/cross-stitch-studio.zip"
                ),
            }
        ],
    }

    class MockGitHub(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

        def do_GET(self):
            payload = json.dumps(fake_release).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    gh_srv = HTTPServer(("127.0.0.1", 0), MockGitHub)
    gh_port = gh_srv.server_address[1]
    gh_thread = threading.Thread(target=gh_srv.serve_forever, daemon=True)
    gh_thread.start()

    try:
        with tempfile.TemporaryDirectory() as tmp:
            mgr = UpdateManager(
                base_dir=Path(tmp),
                current_version="1.2.0",
                api_url=f"http://127.0.0.1:{gh_port}/releases/latest",
            )
            status = mgr.check_for_updates()
            assert status["status"] == "update_available"
            assert status["update_available"] is True
            assert status["latest_version"] == "9.9.0"
            assert status["asset_name"] == "cross-stitch-studio.zip"

            # Verify StitchServer wires update status into /api/info & /api/update/status
            srv = create_server(host="127.0.0.1", port=0, db_path=Path(tmp) / "u.db", updater=mgr)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                import urllib.request

                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/info", timeout=5) as r:
                    info = json.loads(r.read().decode("utf-8"))
                assert info["boot_id"]
                assert info["update"]["update_available"] is True
                assert info["update"]["latest_version"] == "9.9.0"
            finally:
                srv.shutdown()
                srv.server_close()
    finally:
        gh_srv.shutdown()
        gh_srv.server_close()
