"""Thread-safe SQLite storage for Cross-Stitch Studio patterns."""

from __future__ import annotations

import contextlib
import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from .backstitch import normalize_backstitch
from .color_engine import estimate_skeins, render_pattern_thumbnail
from .symbols import assign_chart_symbols, contrast_ink_hex


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _normalize_palette(
    palette: List[Dict[str, Any]],
    grid: List[int],
    fabric_count: int,
) -> List[Dict[str, Any]]:
    """Ensure every palette entry has clean hex/rgb/symbol/ink/counts."""
    counts: Dict[int, int] = {}
    for cell in grid:
        if isinstance(cell, int) and cell >= 0:
            counts[cell] = counts.get(cell, 0) + 1

    used_symbols = set()
    normalized: List[Dict[str, Any]] = []
    for idx, raw in enumerate(palette):
        r = int(max(0, min(255, int(raw.get("r", 0)))))
        g = int(max(0, min(255, int(raw.get("g", 0)))))
        b = int(max(0, min(255, int(raw.get("b", 0)))))
        hex_code = f"#{r:02X}{g:02X}{b:02X}"
        sym = str(raw.get("symbol", "")).strip()
        if not sym or sym in used_symbols:
            sym = assign_chart_symbols(1, reserved=used_symbols)[0]
        used_symbols.add(sym)
        st = counts.get(idx, 0)
        entry = {
            "code": str(raw.get("code", f"C{idx + 1}")),
            "brand": str(raw.get("brand", "DMC")),
            "name": str(raw.get("name", f"Color {idx + 1}")),
            "r": r,
            "g": g,
            "b": b,
            "hex": hex_code,
            "symbol": sym,
            "ink": contrast_ink_hex(r, g, b),
            "anchor": str(raw.get("anchor", "")),
            "cosmo": str(raw.get("cosmo", "")),
            "jp_coats": str(raw.get("jp_coats", "")),
            "delta_e": float(raw.get("delta_e", 0.0) or 0.0),
            "stitches": st,
            "skeins": estimate_skeins(st, fabric_count),
        }
        if raw.get("nearest_dmc"):
            entry["nearest_dmc"] = str(raw["nearest_dmc"])
        normalized.append(entry)
    return normalized


def _compute_stats(grid: List[int], completed: List[int]) -> tuple[int, int]:
    total = 0
    done = 0
    for g, c in zip(grid, completed):
        if g >= 0:
            total += 1
            if c == 1:
                done += 1
    return total, done


class PatternStore:
    """Persistent SQLite repository for saved cross-stitch patterns."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_db()

    @contextlib.contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS patterns (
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
                    backstitch_json TEXT NOT NULL DEFAULT '[]',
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
            # Safe schema migration for databases created before v1.1 backstitch support
            cols = {row["name"] for row in conn.execute("PRAGMA table_info(patterns)").fetchall()}
            if "backstitch_json" not in cols:
                conn.execute("ALTER TABLE patterns ADD COLUMN backstitch_json TEXT NOT NULL DEFAULT '[]'")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """
            )
            conn.commit()

    def get_setting(self, key: str, default: str = "") -> str:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return str(row["value"]) if row else default

    def set_setting(self, key: str, value: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, str(value)),
            )
            conn.commit()

    def list_patterns(self) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, title, width, height, fabric_count, palette_mode,
                       thread_brand_display, palette_json, backstitch_json, notes, thumbnail,
                       total_stitches, completed_stitches, created_at, updated_at
                FROM patterns
                ORDER BY updated_at DESC
                """
            ).fetchall()
        out: List[Dict[str, Any]] = []
        for row in rows:
            pal = json.loads(row["palette_json"])
            bs = json.loads(row["backstitch_json"] or "[]")
            out.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "width": row["width"],
                    "height": row["height"],
                    "fabric_count": row["fabric_count"],
                    "palette_mode": row["palette_mode"],
                    "thread_brand_display": row["thread_brand_display"],
                    "color_count": len(pal),
                    "backstitch_count": len(bs),
                    "notes": row["notes"],
                    "thumbnail": row["thumbnail"],
                    "total_stitches": row["total_stitches"],
                    "completed_stitches": row["completed_stitches"],
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                }
            )
        return out

    def get_pattern(self, pattern_id: str) -> Optional[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM patterns WHERE id = ?", (pattern_id,)
            ).fetchone()
        if not row:
            return None
        return {
            "id": row["id"],
            "title": row["title"],
            "width": row["width"],
            "height": row["height"],
            "fabric_count": row["fabric_count"],
            "palette_mode": row["palette_mode"],
            "thread_brand_display": row["thread_brand_display"],
            "palette": json.loads(row["palette_json"]),
            "grid": json.loads(row["grid_json"]),
            "completed": json.loads(row["completed_json"]),
            "backstitch": json.loads(row["backstitch_json"] or "[]"),
            "owned_threads": json.loads(row["owned_threads_json"]),
            "notes": row["notes"],
            "thumbnail": row["thumbnail"],
            "total_stitches": row["total_stitches"],
            "completed_stitches": row["completed_stitches"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def create_pattern(self, data: Dict[str, Any]) -> Dict[str, Any]:
        width = max(4, min(400, int(data.get("width", 40))))
        height = max(4, min(400, int(data.get("height", 40))))
        size = width * height
        fabric_count = max(6, min(40, int(data.get("fabric_count", 14))))
        palette_mode = str(data.get("palette_mode", "dmc"))
        brand_disp = str(data.get("thread_brand_display", "dmc"))
        title = str(data.get("title", "")).strip() or "Untitled Pattern"

        raw_grid = data.get("grid")
        if isinstance(raw_grid, list) and len(raw_grid) == size:
            grid = [int(v) for v in raw_grid]
        else:
            grid = [-1] * size

        raw_completed = data.get("completed")
        if isinstance(raw_completed, list) and len(raw_completed) == size:
            completed = [int(v) if v in (0, 1, 2) else 0 for v in raw_completed]
        else:
            completed = [0] * size

        raw_palette = data.get("palette") or []
        palette = _normalize_palette(raw_palette, grid, fabric_count)

        # Clamp out-of-range grid indices safely
        max_pal = len(palette) - 1
        grid = [v if -1 <= v <= max_pal else -1 for v in grid]

        backstitch = normalize_backstitch(data.get("backstitch"), width, height)
        owned_threads = [str(x) for x in (data.get("owned_threads") or [])]
        notes = str(data.get("notes", ""))
        total_st, done_st = _compute_stats(grid, completed)
        thumb = render_pattern_thumbnail(width, height, palette, grid, completed, backstitch)

        pid = str(uuid.uuid4())
        now = _utc_now()

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO patterns (
                    id, title, width, height, fabric_count, palette_mode,
                    thread_brand_display, palette_json, grid_json, completed_json,
                    backstitch_json, owned_threads_json, notes, thumbnail, total_stitches,
                    completed_stitches, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pid,
                    title,
                    width,
                    height,
                    fabric_count,
                    palette_mode,
                    brand_disp,
                    json.dumps(palette),
                    json.dumps(grid, separators=(",", ":")),
                    json.dumps(completed, separators=(",", ":")),
                    json.dumps(backstitch, separators=(",", ":")),
                    json.dumps(owned_threads),
                    notes,
                    thumb,
                    total_st,
                    done_st,
                    now,
                    now,
                ),
            )
            conn.commit()
        return self.get_pattern(pid)  # type: ignore[return-value]

    def update_pattern(self, pattern_id: str, patch: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        with self._lock:
            existing = self.get_pattern(pattern_id)
            if not existing:
                return None

            width = max(4, min(400, int(patch.get("width", existing["width"]))))
            height = max(4, min(400, int(patch.get("height", existing["height"]))))
            size = width * height
            fabric_count = max(6, min(40, int(patch.get("fabric_count", existing["fabric_count"]))))
            title = str(patch.get("title", existing["title"])).strip() or "Untitled Pattern"
            palette_mode = str(patch.get("palette_mode", existing["palette_mode"]))
            brand_disp = str(patch.get("thread_brand_display", existing["thread_brand_display"]))
            notes = str(patch.get("notes", existing["notes"]))
            owned_threads = [
                str(x) for x in patch.get("owned_threads", existing["owned_threads"])
            ]

            grid_changed = "grid" in patch or width != existing["width"] or height != existing["height"]
            palette_changed = "palette" in patch or fabric_count != existing["fabric_count"]
            bs_changed = "backstitch" in patch or width != existing["width"] or height != existing["height"]

            if "grid" in patch:
                raw_grid = patch["grid"]
                if not isinstance(raw_grid, list) or len(raw_grid) != size:
                    raise ValueError(f"grid length must equal width*height ({size})")
                grid = [int(v) for v in raw_grid]
            else:
                grid = existing["grid"]

            if "completed" in patch:
                raw_comp = patch["completed"]
                if not isinstance(raw_comp, list) or len(raw_comp) != size:
                    raise ValueError(f"completed length must equal width*height ({size})")
                completed = [int(v) if v in (0, 1, 2) else 0 for v in raw_comp]
            else:
                completed = existing["completed"]

            if bs_changed:
                backstitch = normalize_backstitch(
                    patch.get("backstitch", existing.get("backstitch", [])), width, height
                )
            else:
                backstitch = existing.get("backstitch", [])

            if grid_changed or palette_changed or bs_changed:
                raw_pal = patch.get("palette", existing["palette"])
                palette = _normalize_palette(raw_pal, grid, fabric_count)
                max_pal = len(palette) - 1
                grid = [v if -1 <= v <= max_pal else -1 for v in grid]
                thumb = render_pattern_thumbnail(width, height, palette, grid, completed, backstitch)
            else:
                palette = existing["palette"]
                thumb = existing["thumbnail"]

            total_st, done_st = _compute_stats(grid, completed)
            now = _utc_now()

            with self._connect() as conn:
                conn.execute(
                    """
                    UPDATE patterns
                    SET title = ?, width = ?, height = ?, fabric_count = ?,
                        palette_mode = ?, thread_brand_display = ?,
                        palette_json = ?, grid_json = ?, completed_json = ?,
                        backstitch_json = ?, owned_threads_json = ?, notes = ?, thumbnail = ?,
                        total_stitches = ?, completed_stitches = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        title,
                        width,
                        height,
                        fabric_count,
                        palette_mode,
                        brand_disp,
                        json.dumps(palette),
                        json.dumps(grid, separators=(",", ":")),
                        json.dumps(completed, separators=(",", ":")),
                        json.dumps(backstitch, separators=(",", ":")),
                        json.dumps(owned_threads),
                        notes,
                        thumb,
                        total_st,
                        done_st,
                        now,
                        pattern_id,
                    ),
                )
                conn.commit()
            return self.get_pattern(pattern_id)

    def duplicate_pattern(
        self, pattern_id: str, reset_progress: bool = False
    ) -> Optional[Dict[str, Any]]:
        existing = self.get_pattern(pattern_id)
        if not existing:
            return None
        copy_data = dict(existing)
        copy_data["title"] = f"{existing['title']} (Copy)"
        if reset_progress:
            copy_data["completed"] = [0] * (existing["width"] * existing["height"])
            copy_data["backstitch"] = [
                {**seg, "done": False} for seg in existing.get("backstitch", [])
            ]
        return self.create_pattern(copy_data)

    def delete_pattern(self, pattern_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM patterns WHERE id = ?", (pattern_id,))
            conn.commit()
            return cur.rowcount > 0
