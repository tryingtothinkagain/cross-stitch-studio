"""Tests for backstitch (outline) generation, smoothing, storage migration, and API."""

from __future__ import annotations

import base64
import io
import json
import sqlite3
import tempfile
import threading
import urllib.request
from pathlib import Path

from PIL import Image

from app.backstitch import generate_auto_backstitch, normalize_backstitch
from app.storage import PatternStore
from server import create_server


def test_auto_backstitch_contrasting_box_preserves_square_corners():
    # A 4x4 red square centered inside an 8x8 white field
    w, h = 8, 8
    palette = [
        {"code": "B5200", "brand": "DMC", "name": "Snow White", "r": 255, "g": 255, "b": 255},
        {"code": "666", "brand": "DMC", "name": "Bright Red", "r": 227, "g": 29, "b": 66},
    ]
    grid = [0] * (w * h)
    for y in range(2, 6):
        for x in range(2, 6):
            grid[y * w + x] = 1

    segs = generate_auto_backstitch(w, h, palette, grid, threshold=20.0, smooth_diagonals=True)
    # Perimeter of a 4x4 square is exactly 16 unit segments — sharp 90° corners must NOT be smoothed!
    assert len(segs) == 16
    assert all(s["code"] == "310" and s["hex"] == "#000000" for s in segs)
    assert all(abs(s["x1"] - s["x2"]) + abs(s["y1"] - s["y2"]) == 1 for s in segs)


def test_auto_backstitch_smooths_diagonal_staircase():
    # Diagonal triangle in a 6x6 grid produces staircase edges that should smooth to 45° diagonals
    w, h = 6, 6
    palette = [
        {"code": "B5200", "brand": "DMC", "name": "Snow White", "r": 255, "g": 255, "b": 255},
        {"code": "310", "brand": "DMC", "name": "Black", "r": 0, "g": 0, "b": 0},
    ]
    grid = [1 if x <= y else 0 for y in range(h) for x in range(w)]

    raw_segs = generate_auto_backstitch(w, h, palette, grid, threshold=20.0, smooth_diagonals=False)
    smooth_segs = generate_auto_backstitch(w, h, palette, grid, threshold=20.0, smooth_diagonals=True)
    # Smoothing replaces H+V pairs with 45° diagonals (dx=1, dy=1), reducing segment count
    diag_count = sum(1 for s in smooth_segs if abs(s["x1"] - s["x2"]) == 1 and abs(s["y1"] - s["y2"]) == 1)
    assert diag_count >= 3
    assert len(smooth_segs) < len(raw_segs)


def test_normalize_backstitch_deduplicates_and_clamps():
    segs = normalize_backstitch(
        [
            {"x1": 2, "y1": 1, "x2": 1, "y2": 1, "code": "310", "strands": 1, "done": False},
            {"x1": 1, "y1": 1, "x2": 2, "y2": 1, "code": "3371", "strands": 2, "done": True},
            {"x1": 0, "y1": 0, "x2": 0, "y2": 0},  # zero-length dropped
            {"x1": 0, "y1": 0, "x2": 99, "y2": 0},  # out of bounds dropped
        ],
        width=5,
        height=5,
    )
    assert len(segs) == 1
    assert segs[0]["x1"] == 1 and segs[0]["x2"] == 2
    assert segs[0]["code"] == "3371"
    assert segs[0]["strands"] == 2
    assert segs[0]["done"] is True


def test_storage_auto_migrates_legacy_db_and_persists_backstitch():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "legacy.db"
        # Create a v1.0 database WITHOUT backstitch_json column
        conn = sqlite3.connect(str(db_path))
        conn.execute(
            """
            CREATE TABLE patterns (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                width INTEGER NOT NULL,
                height INTEGER NOT NULL,
                fabric_count INTEGER NOT NULL DEFAULT 14,
                palette_mode TEXT NOT NULL DEFAULT 'dmc',
                thread_brand_display TEXT NOT NULL DEFAULT 'dmc',
                palette_json TEXT NOT NULL,
                grid_json TEXT NOT NULL,
                completed_json TEXT NOT NULL,
                owned_threads_json TEXT NOT NULL DEFAULT '[]',
                notes TEXT NOT NULL DEFAULT '',
                thumbnail TEXT NOT NULL DEFAULT '',
                total_stitches INTEGER NOT NULL DEFAULT 0,
                completed_stitches INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.commit()
        conn.close()

        # Opening PatternStore must auto-migrate seamlessly
        store = PatternStore(db_path)
        created = store.create_pattern(
            {
                "title": "Outlined Heart",
                "width": 6,
                "height": 6,
                "palette": [{"code": "666", "brand": "DMC", "name": "Bright Red", "r": 227, "g": 29, "b": 66}],
                "grid": [0] * 36,
                "completed": [0] * 36,
                "backstitch": [
                    {"x1": 0, "y1": 0, "x2": 1, "y2": 0, "code": "310", "done": True},
                    {"x1": 1, "y1": 0, "x2": 2, "y2": 1, "code": "310", "done": False},
                ],
            }
        )
        assert len(created["backstitch"]) == 2
        assert created["backstitch"][0]["done"] is True

        # Fresh duplicate resets backstitch done flags too
        dup = store.duplicate_pattern(created["id"], reset_progress=True)
        assert dup is not None
        assert len(dup["backstitch"]) == 2
        assert all(s["done"] is False for s in dup["backstitch"])


def test_http_api_auto_backstitch_and_convert_with_outlines():
    with tempfile.TemporaryDirectory() as tmpdir:
        srv = create_server(host="127.0.0.1", port=0, db_path=Path(tmpdir) / "bs_api.db")
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()

        try:
            img = Image.new("RGB", (40, 40), (255, 255, 255))
            for y in range(10, 30):
                for x in range(10, 30):
                    img.putpixel((x, y), (227, 29, 66))
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

            req = urllib.request.Request(
                f"{base}/api/convert",
                data=json.dumps({
                    "image_base64": b64,
                    "width": 20,
                    "height": 20,
                    "max_colors": 4,
                    "auto_backstitch": True,
                    "backstitch_threshold": 22,
                }).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                conv = json.loads(resp.read().decode("utf-8"))
            assert len(conv["backstitch"]) > 0

            req2 = urllib.request.Request(
                f"{base}/api/backstitch/auto",
                data=json.dumps({
                    "width": conv["width"],
                    "height": conv["height"],
                    "palette": conv["palette"],
                    "grid": conv["grid"],
                    "threshold": 22,
                    "thread": {"code": "3371", "brand": "DMC"},
                    "strands": 2,
                }).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req2, timeout=10) as resp:
                auto = json.loads(resp.read().decode("utf-8"))
            assert len(auto["backstitch"]) == len(conv["backstitch"])
            assert all(s["code"] == "3371" and s["strands"] == 2 for s in auto["backstitch"])
        finally:
            srv.shutdown()
            srv.server_close()
