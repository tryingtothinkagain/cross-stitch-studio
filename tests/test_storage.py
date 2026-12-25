"""Tests for SQLite pattern persistence."""

from __future__ import annotations

from pathlib import Path
import tempfile

from app.storage import PatternStore


def test_pattern_store_crud_and_progress():
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        store = PatternStore(tmp_path / "test.db")
        assert store.list_patterns() == []

        created = store.create_pattern(
            {
                "title": "Sampler Rose",
                "width": 5,
                "height": 4,
                "fabric_count": 14,
                "palette": [
                    {"code": "666", "brand": "DMC", "name": "Bright Red", "r": 227, "g": 29, "b": 66, "symbol": "♥"},
                    {"code": "699", "brand": "DMC", "name": "Green", "r": 5, "g": 101, "b": 23, "symbol": "▲"},
                ],
                "grid": [0, 0, 1, 1, -1] * 4,
                "completed": [0] * 20,
            }
        )

        assert created["id"]
        assert created["title"] == "Sampler Rose"
        assert created["total_stitches"] == 16
        assert created["completed_stitches"] == 0
        assert created["thumbnail"].startswith("data:image/png;base64,")

        # Mark 5 cells completed and 1 cell highlighted (state 2)
        comp = [0] * 20
        comp[0] = 1
        comp[1] = 1
        comp[2] = 1
        comp[5] = 1
        comp[6] = 1
        comp[7] = 2  # Highlighted/working does not count as completed

        updated = store.update_pattern(
            created["id"],
            {
                "completed": comp,
                "notes": "14ct oatmeal Aida",
                "owned_threads": ["DMC:666"],
            },
        )
        assert updated is not None
        assert updated["completed_stitches"] == 5
        assert updated["notes"] == "14ct oatmeal Aida"
        assert updated["owned_threads"] == ["DMC:666"]

        # Duplicate resetting progress
        dup = store.duplicate_pattern(created["id"], reset_progress=True)
        assert dup is not None
        assert dup["id"] != created["id"]
        assert dup["completed_stitches"] == 0
        assert dup["total_stitches"] == 16

        listed = store.list_patterns()
        assert len(listed) == 2

        assert store.delete_pattern(created["id"]) is True
        assert store.get_pattern(created["id"]) is None
        assert store.delete_pattern("non-existent-id") is False
