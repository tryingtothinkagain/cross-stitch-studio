"""End-to-end HTTP REST API tests against a live ephemeral server instance."""

from __future__ import annotations

import base64
import io
import json
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image

from server import create_server


def _req(base_url: str, path: str, method: str = "GET", body: dict | None = None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    request = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(request, timeout=10) as resp:
        raw = resp.read()
        ct = resp.headers.get("Content-Type", "")
        if "application/json" in ct:
            return resp.status, json.loads(raw.decode("utf-8"))
        return resp.status, raw.decode("utf-8", errors="replace")


def test_full_http_api_workflow():
    with tempfile.TemporaryDirectory() as tmpdir:
        srv = create_server(host="127.0.0.1", port=0, db_path=Path(tmpdir) / "api.db")
        port = srv.server_address[1]
        base_url = f"http://127.0.0.1:{port}"
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()

        try:
            # 1. Static root serves index.html
            status, html = _req(base_url, "/")
            assert status == 200
            assert "Cross-Stitch Studio" in html

            # 2. Server info & thread catalog endpoints
            status, info = _req(base_url, "/api/info")
            assert status == 200
            assert info["thread_count"] >= 450
            assert len(info["symbols"]) >= 60

            status, search = _req(base_url, "/api/threads?q=310")
            assert status == 200
            assert any(t["code"] == "310" for t in search["threads"])

            status, match = _req(base_url, "/api/threads/match?hex=%23E31D42&limit=3")
            assert status == 200
            assert match["matches"][0]["code"] == "666"

            # 3. Convert image -> pattern preview
            img = Image.new("RGB", (40, 30), (70, 106, 142))
            for x in range(20):
                for y in range(30):
                    img.putpixel((x, y), (227, 29, 66))
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

            status, converted = _req(
                base_url,
                "/api/convert",
                method="POST",
                body={"image_base64": b64, "width": 20, "height": 15, "max_colors": 4},
            )
            assert status == 200
            assert converted["width"] == 20
            assert converted["height"] == 15
            assert len(converted["palette"]) == 2

            # 4. Save converted pattern -> load -> update stylus marks -> delete
            status, saved = _req(
                base_url,
                "/api/patterns",
                method="POST",
                body={"title": "LAN Test Chart", **converted},
            )
            assert status == 201
            pid = saved["id"]

            comp = list(saved["completed"])
            for i in range(10):
                comp[i] = 1
            status, patched = _req(
                base_url,
                f"/api/patterns/{pid}",
                method="PATCH",
                body={"completed": comp, "title": "LAN Test Chart Updated"},
            )
            assert status == 200
            assert patched["completed_stitches"] == 10
            assert patched["title"] == "LAN Test Chart Updated"

            status, listed = _req(base_url, "/api/patterns")
            assert status == 200
            assert len(listed["patterns"]) == 1
            assert listed["patterns"][0]["completed_stitches"] == 10

            status, deleted = _req(base_url, f"/api/patterns/{pid}", method="DELETE")
            assert status == 200
            assert deleted["deleted"] is True

            # 5. Path traversal attempt is safely blocked
            try:
                _req(base_url, "/../server.py")
                assert False, "Expected HTTP error on path traversal"
            except urllib.error.HTTPError as err:
                assert err.code in (403, 404)
        finally:
            srv.shutdown()
            srv.server_close()
