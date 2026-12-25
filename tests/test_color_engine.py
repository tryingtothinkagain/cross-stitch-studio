"""Unit tests for the CIEDE2000 thread matcher and image-to-pattern engine."""

from __future__ import annotations

import io

import numpy as np
from PIL import Image

from app.color_engine import (
    CATALOG,
    ciede2000_matrix,
    convert_image_to_pattern,
    estimate_skeins,
    render_pattern_thumbnail,
    rgb_to_lab,
)
from app.symbols import assign_chart_symbols, contrast_ink_hex


def _make_test_png(width: int = 80, height: int = 60, with_alpha: bool = False) -> bytes:
    mode = "RGBA" if with_alpha else "RGB"
    img = Image.new(mode, (width, height))
    px = img.load()
    for y in range(height):
        for x in range(width):
            if with_alpha and x < width // 4:
                px[x, y] = (0, 0, 0, 0)
            elif x < width // 2 and y < height // 2:
                px[x, y] = (227, 29, 66, 255) if with_alpha else (227, 29, 66)  # DMC 666 red
            elif x >= width // 2 and y < height // 2:
                px[x, y] = (70, 106, 142, 255) if with_alpha else (70, 106, 142)  # DMC 798 blue
            elif x < width // 2 and y >= height // 2:
                px[x, y] = (5, 101, 23, 255) if with_alpha else (5, 101, 23)  # DMC 699 green
            else:
                px[x, y] = (255, 227, 0, 255) if with_alpha else (255, 227, 0)  # DMC 973 yellow
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_catalog_loaded_and_canonical_threads_match():
    assert len(CATALOG.threads) >= 450

    black = CATALOG.match_rgb(0, 0, 0, limit=1)[0]
    assert black["code"] == "310"
    assert black["delta_e"] == 0.0

    snow = CATALOG.match_rgb(255, 255, 255, limit=1)[0]
    assert snow["code"] == "B5200"
    assert snow["delta_e"] == 0.0

    red = CATALOG.match_rgb(227, 29, 66, limit=1)[0]
    assert red["code"] == "666"
    assert red["delta_e"] == 0.0


def test_ciede2000_symmetry_and_zero_self_distance():
    rgb = np.array([[227, 29, 66], [70, 106, 142], [255, 227, 0]], dtype=np.float64)
    lab = rgb_to_lab(rgb)
    mat = ciede2000_matrix(lab, lab)
    assert mat.shape == (3, 3)
    np.testing.assert_allclose(np.diag(mat), 0.0, atol=1e-9)
    np.testing.assert_allclose(mat, mat.T, atol=1e-9)
    assert np.all(mat[0, 1:] > 10.0)


def test_convert_arbitrary_dimensions_dmc_mode():
    png = _make_test_png(100, 80)
    pat = convert_image_to_pattern(
        png,
        width=37,
        height=23,
        max_colors=8,
        palette_mode="dmc",
        fabric_count=14,
    )
    assert pat["width"] == 37
    assert pat["height"] == 23
    assert len(pat["grid"]) == 37 * 23
    assert len(pat["completed"]) == 37 * 23
    assert pat["total_stitches"] == 37 * 23
    assert pat["completed_stitches"] == 0

    codes = {c["code"] for c in pat["palette"]}
    # Should recover all four canonical DMC colors accurately
    assert {"666", "798", "699", "973"}.issubset(codes)

    # All assigned symbols must be unique
    symbols = [c["symbol"] for c in pat["palette"]]
    assert len(symbols) == len(set(symbols))


def test_transparent_background_stays_unstitched():
    png = _make_test_png(80, 40, with_alpha=True)
    pat = convert_image_to_pattern(png, width=40, height=20, max_colors=6, transparent_bg=True)
    empty_count = sum(1 for v in pat["grid"] if v == -1)
    assert empty_count > 0
    assert pat["total_stitches"] == (40 * 20) - empty_count


def test_exact_mode_and_dithering_and_confetti_cleanup():
    png = _make_test_png(60, 60)
    pat = convert_image_to_pattern(
        png,
        width=30,
        height=30,
        max_colors=6,
        palette_mode="exact",
        dither=0.5,
        confetti_min=5,
    )
    assert pat["palette_mode"] == "exact"
    assert all(c["brand"] == "Custom" for c in pat["palette"])
    assert all(c["stitches"] >= 5 for c in pat["palette"])


def test_symbols_contrast_and_thumbnail():
    syms = assign_chart_symbols(60)
    assert len(syms) == 60
    assert len(set(syms)) == 60
    assert contrast_ink_hex(0, 0, 0) == "#FFFFFF"
    assert contrast_ink_hex(255, 255, 255) == "#141210"
    assert estimate_skeins(1800, 14) == 1.0

    thumb = render_pattern_thumbnail(
        4,
        4,
        [{"r": 200, "g": 40, "b": 50}],
        [0, -1, 0, -1] * 4,
    )
    assert thumb.startswith("data:image/png;base64,")
