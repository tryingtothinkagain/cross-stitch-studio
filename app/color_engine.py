"""Perceptual cross-stitch pattern generator and thread color matcher.

Converts arbitrary images into user-defined stitch-dimension cross-stitch
patterns, matching colors in CIELAB space using CIEDE2000 (Delta-E 2000)
against the official 454-color DMC 6-strand cotton embroidery floss catalog
(with Anchor, Cosmo, and J&P Coats equivalent references).
"""

from __future__ import annotations

import base64
import io
import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageOps

from .symbols import assign_chart_symbols, contrast_ink_hex

CATALOG_PATH = Path(__file__).with_name("thread_catalog.json")

# Approximate stitches per standard 8m (8.7 yd) 6-strand skein using 2 strands
# (3 strands for 11-count Aida), including normal carrying/finishing allowance.
STITCHES_PER_SKEIN_BY_COUNT: Dict[int, int] = {
    11: 1100,
    14: 1800,
    16: 2050,
    18: 2300,
    20: 2550,
    22: 2800,
    28: 1800,  # typically stitched over 2 threads (= 14ct equivalent)
    32: 2050,  # typically stitched over 2 threads (= 16ct equivalent)
}


def rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """Convert sRGB array (..., 3) in [0, 255] to CIE L*a*b* (D65/2°)."""
    arr = np.asarray(rgb, dtype=np.float64) / 255.0
    mask = arr > 0.04045
    lin = np.where(mask, ((arr + 0.055) / 1.055) ** 2.4, arr / 12.92)

    # sRGB to CIE XYZ (D65)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047
    y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750) / 1.00000
    z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883

    eps = 216.0 / 24389.0
    kappa = 24389.0 / 27.0

    def _f(t: np.ndarray) -> np.ndarray:
        return np.where(t > eps, np.cbrt(np.maximum(t, 0.0)), (kappa * t + 16.0) / 116.0)

    fx, fy, fz = _f(x), _f(y), _f(z)
    L = 116.0 * fy - 16.0
    a = 500.0 * (fx - fy)
    b_star = 200.0 * (fy - fz)
    return np.stack([L, a, b_star], axis=-1)


def ciede2000_matrix(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    """Compute pairwise CIEDE2000 Delta-E between lab1 (N, 3) and lab2 (M, 3).

    Implements Sharma, Wu, and Dalal (2005) vectorized in NumPy.
    Returns shape (N, M) float64 array of perceptual distances.
    """
    L1 = lab1[:, 0:1]
    a1 = lab1[:, 1:2]
    b1 = lab1[:, 2:3]

    L2 = lab2[None, :, 0]
    a2 = lab2[None, :, 1]
    b2 = lab2[None, :, 2]

    C1 = np.sqrt(a1 * a1 + b1 * b1)
    C2 = np.sqrt(a2 * a2 + b2 * b2)
    C_bar = 0.5 * (C1 + C2)

    C_bar7 = C_bar ** 7
    G = 0.5 * (1.0 - np.sqrt(C_bar7 / (C_bar7 + 25.0 ** 7)))

    a1_p = (1.0 + G) * a1
    a2_p = (1.0 + G) * a2
    C1_p = np.sqrt(a1_p * a1_p + b1 * b1)
    C2_p = np.sqrt(a2_p * a2_p + b2 * b2)

    h1_p = np.degrees(np.arctan2(b1, a1_p)) % 360.0
    h2_p = np.degrees(np.arctan2(b2, a2_p)) % 360.0
    h1_p = np.where((C1_p == 0.0), 0.0, h1_p)
    h2_p = np.where((C2_p == 0.0), 0.0, h2_p)

    dL_p = L2 - L1
    dC_p = C2_p - C1_p

    C_prod = C1_p * C2_p
    dh_raw = h2_p - h1_p
    dh_p = np.where(
        C_prod == 0.0,
        0.0,
        np.where(
            np.abs(dh_raw) <= 180.0,
            dh_raw,
            np.where(dh_raw > 180.0, dh_raw - 360.0, dh_raw + 360.0),
        ),
    )
    dH_p = 2.0 * np.sqrt(np.maximum(C_prod, 0.0)) * np.sin(np.radians(dh_p * 0.5))

    L_bar_p = 0.5 * (L1 + L2)
    C_bar_p = 0.5 * (C1_p + C2_p)

    h_sum = h1_p + h2_p
    h_diff = np.abs(h1_p - h2_p)
    H_bar_p = np.where(
        C_prod == 0.0,
        h_sum,
        np.where(
            h_diff <= 180.0,
            0.5 * h_sum,
            np.where(h_sum < 360.0, 0.5 * (h_sum + 360.0), 0.5 * (h_sum - 360.0)),
        ),
    )

    T = (
        1.0
        - 0.17 * np.cos(np.radians(H_bar_p - 30.0))
        + 0.24 * np.cos(np.radians(2.0 * H_bar_p))
        + 0.32 * np.cos(np.radians(3.0 * H_bar_p + 6.0))
        - 0.20 * np.cos(np.radians(4.0 * H_bar_p - 63.0))
    )

    d_theta = 30.0 * np.exp(-(((H_bar_p - 275.0) / 25.0) ** 2))
    C_bar_p7 = C_bar_p ** 7
    R_C = 2.0 * np.sqrt(C_bar_p7 / (C_bar_p7 + 25.0 ** 7))
    L_term = (L_bar_p - 50.0) ** 2
    S_L = 1.0 + (0.015 * L_term) / np.sqrt(20.0 + L_term)
    S_C = 1.0 + 0.045 * C_bar_p
    S_H = 1.0 + 0.015 * C_bar_p * T
    R_T = -np.sin(np.radians(2.0 * d_theta)) * R_C

    tL = dL_p / S_L
    tC = dC_p / S_C
    tH = dH_p / S_H

    return np.sqrt(np.maximum(tL * tL + tC * tC + tH * tH + R_T * tC * tH, 0.0))


class ThreadCatalog:
    """Loaded catalog of official DMC 6-strand embroidery floss colors."""

    def __init__(self, path: Path = CATALOG_PATH) -> None:
        raw = json.loads(path.read_text(encoding="utf-8"))
        self.threads: List[Dict[str, Any]] = raw
        self.by_code: Dict[str, Dict[str, Any]] = {
            t["code"].lower(): t for t in self.threads
        }
        self.rgb_array = np.array(
            [[t["r"], t["g"], t["b"]] for t in self.threads], dtype=np.float64
        )
        self.lab_array = rgb_to_lab(self.rgb_array)

    def match_rgb(self, r: int, g: int, b: int, limit: int = 5) -> List[Dict[str, Any]]:
        """Find top `limit` perceptually closest DMC threads via CIEDE2000."""
        query_lab = rgb_to_lab(np.array([[r, g, b]], dtype=np.float64))
        dists = ciede2000_matrix(query_lab, self.lab_array)[0]
        order = np.argsort(dists)[: max(1, min(limit, len(self.threads)))]
        results: List[Dict[str, Any]] = []
        for idx in order:
            t = dict(self.threads[int(idx)])
            t["delta_e"] = round(float(dists[int(idx)]), 2)
            t["brand"] = "DMC"
            t["ink"] = contrast_ink_hex(t["r"], t["g"], t["b"])
            results.append(t)
        return results

    def search(self, query: str = "", limit: int = 50) -> List[Dict[str, Any]]:
        """Search DMC threads by code, name, Anchor/Cosmo code, or hex."""
        q = query.strip().lower()
        if not q:
            items = self.threads[:limit]
        else:
            exact: List[Dict[str, Any]] = []
            starts: List[Dict[str, Any]] = []
            contains: List[Dict[str, Any]] = []
            for t in self.threads:
                code_l = t["code"].lower()
                name_l = t["name"].lower()
                anc_l = t.get("anchor", "").lower()
                cos_l = t.get("cosmo", "").lower()
                hex_l = t["hex"].lower()
                if q in (code_l, anc_l, cos_l, hex_l):
                    exact.append(t)
                elif code_l.startswith(q) or name_l.startswith(q):
                    starts.append(t)
                elif q in code_l or q in name_l or q in anc_l or q in cos_l or q in hex_l:
                    contains.append(t)
            items = (exact + starts + contains)[:limit]

        out: List[Dict[str, Any]] = []
        for t in items:
            entry = dict(t)
            entry["brand"] = "DMC"
            entry["ink"] = contrast_ink_hex(t["r"], t["g"], t["b"])
            out.append(entry)
        return out


CATALOG = ThreadCatalog()


def parse_hex_color(hex_str: str) -> Tuple[int, int, int]:
    """Parse '#RRGGBB' or 'RRGGBB' into (r, g, b)."""
    cleaned = hex_str.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        raise ValueError(f"Invalid hex color: {hex_str!r}")
    r = int(cleaned[0:2], 16)
    g = int(cleaned[2:4], 16)
    b = int(cleaned[4:6], 16)
    return r, g, b


def estimate_skeins(stitch_count: int, fabric_count: int = 14) -> float:
    """Estimate number of standard 8m 6-strand skeins needed."""
    if stitch_count <= 0:
        return 0.0
    per_skein = STITCHES_PER_SKEIN_BY_COUNT.get(fabric_count)
    if per_skein is None:
        # Scale proportionally to 14-count Aida (~1800 stitches/skein)
        per_skein = max(600, int(round(1800 * (fabric_count / 14.0))))
    return round(stitch_count / per_skein, 2)


def _kmeans_lab(pixels_rgb: np.ndarray, k: int, max_iter: int = 18) -> np.ndarray:
    """Deterministic k-means++ clustering in perceptual CIELAB space.

    Returns (M, 3) float64 array of representative RGB centroids (M <= k).
    """
    n = len(pixels_rgb)
    if n == 0:
        return np.zeros((0, 3), dtype=np.float64)

    # Check unique colors first — if already <= k, preserve them exactly!
    uniq_rgb, counts = np.unique(pixels_rgb.reshape(-1, 3), axis=0, return_counts=True)
    if len(uniq_rgb) <= k:
        order = np.argsort(-counts)
        return uniq_rgb[order].astype(np.float64)

    # Subsample up to 10,000 pixels deterministically for snappy interactive speed
    rng = np.random.default_rng(42)
    if n > 10000:
        idx = rng.choice(n, size=10000, replace=False)
        sample_rgb = pixels_rgb[idx].astype(np.float64)
    else:
        sample_rgb = pixels_rgb.astype(np.float64)

    sample_lab = rgb_to_lab(sample_rgb)
    m = len(sample_lab)

    # Deterministic k-means++ initialization using farthest-point + weighted picks
    centroids = np.empty((k, 3), dtype=np.float64)
    # Start with pixel closest to median L*a*b* or most frequent unique color
    first_rgb = uniq_rgb[int(np.argmax(counts))].astype(np.float64)
    centroids[0] = rgb_to_lab(first_rgb[None, :])[0]

    min_sq_dists = np.sum((sample_lab - centroids[0]) ** 2, axis=1)
    for c_idx in range(1, k):
        total = float(np.sum(min_sq_dists))
        if total <= 1e-9:
            centroids = centroids[:c_idx]
            break
        probs = min_sq_dists / total
        next_i = int(rng.choice(m, p=probs))
        centroids[c_idx] = sample_lab[next_i]
        new_sq = np.sum((sample_lab - centroids[c_idx]) ** 2, axis=1)
        min_sq_dists = np.minimum(min_sq_dists, new_sq)

    actual_k = len(centroids)
    labels = np.zeros(m, dtype=np.int32)
    for _ in range(max_iter):
        # Compute squared Euclidean distances in CIELAB (chunked for low memory)
        dists = (
            np.sum(sample_lab * sample_lab, axis=1, keepdims=True)
            + np.sum(centroids * centroids, axis=1)[None, :]
            - 2.0 * (sample_lab @ centroids.T)
        )
        new_labels = np.argmin(dists, axis=1)
        if np.array_equal(new_labels, labels):
            break
        labels = new_labels

        for j in range(actual_k):
            mask = labels == j
            if np.any(mask):
                centroids[j] = sample_lab[mask].mean(axis=0)

    # Compute corresponding RGB centroids from pixel clusters
    rgb_centroids: List[np.ndarray] = []
    for j in range(actual_k):
        mask = labels == j
        if np.any(mask):
            rgb_centroids.append(np.clip(np.round(sample_rgb[mask].mean(axis=0)), 0, 255))

    if not rgb_centroids:
        return uniq_rgb[:k].astype(np.float64)
    return np.array(rgb_centroids, dtype=np.float64)


def _assign_pixels_ciede2000(pixels_lab: np.ndarray, palette_lab: np.ndarray) -> np.ndarray:
    """Assign each pixel Lab vector to closest palette Lab vector via CIEDE2000."""
    n = len(pixels_lab)
    out = np.empty(n, dtype=np.int32)
    chunk = 4096
    for start in range(0, n, chunk):
        end = min(start + chunk, n)
        d = ciede2000_matrix(pixels_lab[start:end], palette_lab)
        out[start:end] = np.argmin(d, axis=1)
    return out


def _floyd_steinberg_dither(
    rgb_grid: np.ndarray,
    opaque_mask: np.ndarray,
    palette_rgb: np.ndarray,
    strength: float,
) -> np.ndarray:
    """Strength-controlled Floyd-Steinberg dithering restricted to opaque cells."""
    h, w, _ = rgb_grid.shape
    buf = rgb_grid.astype(np.float64).copy()
    pal = palette_rgb.astype(np.float64)
    out = np.full((h, w), -1, dtype=np.int32)

    s = float(np.clip(strength, 0.0, 1.0))
    # Weighted RGB distance approximating perceptual sensitivity for fast per-pixel loop
    weights = np.array([0.299, 0.587, 0.114], dtype=np.float64)

    for y in range(h):
        for x in range(w):
            if not opaque_mask[y, x]:
                continue
            old_px = np.clip(buf[y, x], 0.0, 255.0)
            diff = pal - old_px
            idx = int(np.argmin(np.sum(diff * diff * weights, axis=1)))
            out[y, x] = idx
            err = (old_px - pal[idx]) * s
            if x + 1 < w and opaque_mask[y, x + 1]:
                buf[y, x + 1] += err * (7.0 / 16.0)
            if y + 1 < h:
                if x - 1 >= 0 and opaque_mask[y + 1, x - 1]:
                    buf[y + 1, x - 1] += err * (3.0 / 16.0)
                if opaque_mask[y + 1, x]:
                    buf[y + 1, x] += err * (5.0 / 16.0)
                if x + 1 < w and opaque_mask[y + 1, x + 1]:
                    buf[y + 1, x + 1] += err * (1.0 / 16.0)
    return out


def _clean_confetti(
    grid_2d: np.ndarray,
    palette_lab: np.ndarray,
    min_stitches: int,
) -> np.ndarray:
    """Reduce rare/isolated 'confetti' stitches for cleaner cross-stitch charts."""
    if min_stitches <= 0:
        return grid_2d

    grid = grid_2d.copy()
    n_colors = len(palette_lab)
    if n_colors <= 1:
        return grid

    # Step 1: Iteratively merge palette colors with fewer than `min_stitches` cells
    while True:
        counts = np.array([int(np.sum(grid == i)) for i in range(n_colors)])
        active = np.where(counts > 0)[0]
        if len(active) <= 1:
            break
        rare = [i for i in active if counts[i] < min_stitches]
        if not rare:
            break
        # Merge the rarest color first into its perceptually closest remaining active color
        rarest = min(rare, key=lambda i: counts[i])
        others = [i for i in active if i != rarest]
        dists = ciede2000_matrix(palette_lab[rarest : rarest + 1], palette_lab[others])[0]
        target = others[int(np.argmin(dists))]
        grid[grid == rarest] = target

    # Step 2: Smooth isolated single-stitch speckles when threshold >= 2
    if min_stitches >= 2 and grid.shape[0] >= 3 and grid.shape[1] >= 3:
        smoothed = grid.copy()
        h, w = grid.shape
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                c = grid[y, x]
                if c < 0:
                    continue
                n_up = grid[y - 1, x]
                n_dn = grid[y + 1, x]
                n_lt = grid[y, x - 1]
                n_rt = grid[y, x + 1]
                if n_up >= 0 and n_up == n_dn == n_lt == n_rt and n_up != c:
                    smoothed[y, x] = n_up
        grid = smoothed

    return grid


def convert_image_to_pattern(
    image_bytes: bytes,
    width: int,
    height: int,
    max_colors: int = 24,
    palette_mode: str = "dmc",
    dither: float = 0.0,
    confetti_min: int = 0,
    crop: Optional[Dict[str, float]] = None,
    fit_mode: str = "stretch",
    brightness: float = 1.0,
    contrast: float = 1.0,
    saturation: float = 1.0,
    transparent_bg: bool = True,
    fabric_count: int = 14,
) -> Dict[str, Any]:
    """Convert raw image bytes into a cross-stitch pattern dict."""
    width = max(4, min(400, int(width)))
    height = max(4, min(400, int(height)))
    max_colors = max(2, min(96, int(max_colors)))
    dither = float(max(0.0, min(1.0, dither)))
    confetti_min = max(0, min(50, int(confetti_min)))
    fabric_count = max(6, min(40, int(fabric_count)))
    palette_mode = "exact" if palette_mode == "exact" else "dmc"

    with Image.open(io.BytesIO(image_bytes)) as opened:
        img = ImageOps.exif_transpose(opened).convert("RGBA")

    # Apply normalized crop rectangle if supplied
    if crop:
        iw, ih = img.size
        cx = float(np.clip(crop.get("x", 0.0), 0.0, 0.99))
        cy = float(np.clip(crop.get("y", 0.0), 0.0, 0.99))
        cw = float(np.clip(crop.get("w", 1.0), 0.01, 1.0 - cx))
        ch = float(np.clip(crop.get("h", 1.0), 0.01, 1.0 - cy))
        left = int(round(cx * iw))
        top = int(round(cy * ih))
        right = max(left + 1, int(round((cx + cw) * iw)))
        bottom = max(top + 1, int(round((cy + ch) * ih)))
        img = img.crop((left, top, right, bottom))

    # Apply fit mode to match target stitch dimensions
    if fit_mode == "cover":
        img = ImageOps.fit(img, (width, height), method=Image.Resampling.LANCZOS)
    elif fit_mode == "contain":
        bg = Image.new("RGBA", (width, height), (0, 0, 0, 0) if transparent_bg else (255, 255, 255, 255))
        copy_img = img.copy()
        copy_img.thumbnail((width, height), Image.Resampling.LANCZOS)
        ox = (width - copy_img.width) // 2
        oy = (height - copy_img.height) // 2
        bg.paste(copy_img, (ox, oy), copy_img)
        img = bg
    else:
        img = img.resize((width, height), Image.Resampling.LANCZOS)

    # Apply tonal adjustments on RGB while preserving alpha
    r_ch, g_ch, b_ch, a_ch = img.split()
    rgb_img = Image.merge("RGB", (r_ch, g_ch, b_ch))
    if abs(brightness - 1.0) > 1e-3:
        rgb_img = ImageEnhance.Brightness(rgb_img).enhance(float(np.clip(brightness, 0.4, 1.8)))
    if abs(contrast - 1.0) > 1e-3:
        rgb_img = ImageEnhance.Contrast(rgb_img).enhance(float(np.clip(contrast, 0.4, 2.0)))
    if abs(saturation - 1.0) > 1e-3:
        rgb_img = ImageEnhance.Color(rgb_img).enhance(float(np.clip(saturation, 0.0, 2.2)))

    rgb_arr = np.array(rgb_img, dtype=np.uint8)
    alpha_arr = np.array(a_ch, dtype=np.uint8)

    if transparent_bg:
        opaque_mask = alpha_arr >= 128
    else:
        # Composite semi/full transparent pixels onto white fabric
        alpha_f = (alpha_arr.astype(np.float64) / 255.0)[..., None]
        rgb_arr = np.clip(
            np.round(rgb_arr.astype(np.float64) * alpha_f + 255.0 * (1.0 - alpha_f)),
            0,
            255,
        ).astype(np.uint8)
        opaque_mask = np.ones((height, width), dtype=bool)

    opaque_pixels = rgb_arr[opaque_mask]
    if len(opaque_pixels) == 0:
        # Completely transparent image -> empty canvas
        return {
            "width": width,
            "height": height,
            "fabric_count": fabric_count,
            "palette_mode": palette_mode,
            "palette": [],
            "grid": [-1] * (width * height),
            "completed": [0] * (width * height),
            "total_stitches": 0,
            "completed_stitches": 0,
        }

    # Step 1: Perceptual k-means++ clustering in CIELAB space
    # In DMC mode, oversample centroids slightly when snapping so deduping preserves rich color range
    cluster_k = min(len(opaque_pixels), max_colors)
    centroids_rgb = _kmeans_lab(opaque_pixels, cluster_k)
    centroids_lab = rgb_to_lab(centroids_rgb)

    # Step 2: Build candidate palette (DMC matched or Exact image colors)
    palette_entries: List[Dict[str, Any]] = []
    if palette_mode == "dmc":
        dists_to_dmc = ciede2000_matrix(centroids_lab, CATALOG.lab_array)
        chosen_dmc_indices: List[int] = []
        used_set = set()
        for row_idx in range(len(centroids_lab)):
            order = np.argsort(dists_to_dmc[row_idx])
            best_idx = int(order[0])
            if best_idx not in used_set:
                chosen_dmc_indices.append(best_idx)
                used_set.add(best_idx)
            else:
                # Only pick runner-up if it's still perceptually close to this cluster
                for cand in order[1:6]:
                    c_int = int(cand)
                    if c_int not in used_set and dists_to_dmc[row_idx, c_int] < 12.0:
                        chosen_dmc_indices.append(c_int)
                        used_set.add(c_int)
                        break

        chosen_dmc_indices = chosen_dmc_indices[:max_colors]
        for idx in chosen_dmc_indices:
            t = CATALOG.threads[idx]
            palette_entries.append(
                {
                    "code": t["code"],
                    "brand": "DMC",
                    "name": t["name"],
                    "r": int(t["r"]),
                    "g": int(t["g"]),
                    "b": int(t["b"]),
                    "hex": t["hex"],
                    "anchor": t.get("anchor", ""),
                    "cosmo": t.get("cosmo", ""),
                    "jp_coats": t.get("jp_coats", ""),
                    "delta_e": 0.0,
                }
            )
    else:
        # Exact custom colors, annotated with closest official DMC reference!
        dists_to_dmc = ciede2000_matrix(centroids_lab, CATALOG.lab_array)
        for row_idx, rgb_c in enumerate(centroids_rgb):
            r, g, b = int(round(rgb_c[0])), int(round(rgb_c[1])), int(round(rgb_c[2]))
            nearest_idx = int(np.argmin(dists_to_dmc[row_idx]))
            nearest = CATALOG.threads[nearest_idx]
            palette_entries.append(
                {
                    "code": f"~{nearest['code']}",
                    "brand": "Custom",
                    "name": f"Custom (near DMC {nearest['code']} {nearest['name']})",
                    "r": r,
                    "g": g,
                    "b": b,
                    "hex": f"#{r:02X}{g:02X}{b:02X}",
                    "anchor": nearest.get("anchor", ""),
                    "cosmo": nearest.get("cosmo", ""),
                    "jp_coats": nearest.get("jp_coats", ""),
                    "nearest_dmc": nearest["code"],
                    "delta_e": round(float(dists_to_dmc[row_idx, nearest_idx]), 2),
                }
            )

    palette_rgb = np.array([[p["r"], p["g"], p["b"]] for p in palette_entries], dtype=np.float64)
    palette_lab = rgb_to_lab(palette_rgb)

    # Step 3: Map every opaque pixel onto the final palette
    if dither > 0.0:
        grid_2d = _floyd_steinberg_dither(rgb_arr, opaque_mask, palette_rgb, dither)
    else:
        grid_2d = np.full((height, width), -1, dtype=np.int32)
        opaque_lab = rgb_to_lab(opaque_pixels.astype(np.float64))
        assigned = _assign_pixels_ciede2000(opaque_lab, palette_lab)
        grid_2d[opaque_mask] = assigned

    # Step 4: Optional confetti reduction
    if confetti_min > 0:
        grid_2d = _clean_confetti(grid_2d, palette_lab, confetti_min)

    # Step 5: Drop unused palette entries, sort by stitch count descending, assign symbols
    counts = np.array([int(np.sum(grid_2d == i)) for i in range(len(palette_entries))])
    active_old_indices = [i for i in range(len(palette_entries)) if counts[i] > 0]
    active_old_indices.sort(key=lambda i: (-counts[i], palette_entries[i]["code"]))

    remap = {old_i: new_i for new_i, old_i in enumerate(active_old_indices)}
    final_grid_2d = np.full((height, width), -1, dtype=np.int32)
    for old_i, new_i in remap.items():
        final_grid_2d[grid_2d == old_i] = new_i

    symbols = assign_chart_symbols(len(active_old_indices))
    final_palette: List[Dict[str, Any]] = []
    for new_i, old_i in enumerate(active_old_indices):
        entry = dict(palette_entries[old_i])
        st_count = int(counts[old_i])
        entry["symbol"] = symbols[new_i]
        entry["ink"] = contrast_ink_hex(entry["r"], entry["g"], entry["b"])
        entry["stitches"] = st_count
        entry["skeins"] = estimate_skeins(st_count, fabric_count)
        final_palette.append(entry)

    flat_grid = final_grid_2d.reshape(-1).tolist()
    total_stitches = int(np.sum(final_grid_2d >= 0))

    return {
        "width": width,
        "height": height,
        "fabric_count": fabric_count,
        "palette_mode": palette_mode,
        "palette": final_palette,
        "grid": flat_grid,
        "completed": [0] * (width * height),
        "total_stitches": total_stitches,
        "completed_stitches": 0,
    }


def render_pattern_thumbnail(
    width: int,
    height: int,
    palette: List[Dict[str, Any]],
    grid: List[int],
    completed: Optional[List[int]] = None,
    backstitch: Optional[List[Dict[str, Any]]] = None,
    max_dim: int = 320,
) -> str:
    """Render a crisp PNG thumbnail (as data URL) for the Pattern Library gallery."""
    if width <= 0 or height <= 0:
        return ""

    # Build RGB pixel array representing the stitch grid on warm Aida linen
    linen = np.array([244, 239, 229], dtype=np.uint8)
    img_arr = np.broadcast_to(linen, (height, width, 3)).copy()

    pal_colors = np.array(
        [[int(p.get("r", 0)), int(p.get("g", 0)), int(p.get("b", 0))] for p in palette],
        dtype=np.uint8,
    ) if palette else np.zeros((0, 3), dtype=np.uint8)

    grid_arr = np.asarray(grid, dtype=np.int32).reshape((height, width))
    valid = (grid_arr >= 0) & (grid_arr < len(pal_colors))
    if len(pal_colors) > 0 and np.any(valid):
        img_arr[valid] = pal_colors[grid_arr[valid]]

    img = Image.fromarray(img_arr, mode="RGB")

    # Scale with crisp nearest-neighbor pixel blocks so cross-stitch cells stay sharp
    scale = max(1, min(max_dim // max(width, height, 1), 16))
    if width * scale > max_dim or height * scale > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.NEAREST)
    else:
        img = img.resize((width * scale, height * scale), Image.Resampling.NEAREST)

    cw = img.width / width
    ch = img.height / height
    draw = ImageDraw.Draw(img, "RGBA")

    # Subtle 10x10 grid hint when cells are large enough
    if img.width >= width * 4 and img.height >= height * 4:
        for x in range(10, width, 10):
            px = int(round(x * cw))
            draw.line([(px, 0), (px, img.height)], fill=(38, 33, 28, 55), width=1)
        for y in range(10, height, 10):
            py = int(round(y * ch))
            draw.line([(0, py), (img.width, py)], fill=(38, 33, 28, 55), width=1)

    # Render backstitch outlines cleanly onto gallery thumbnails too!
    if backstitch:
        lw = max(1, int(round(min(cw, ch) * 0.25)))
        for seg in backstitch:
            x1 = int(round(seg["x1"] * cw))
            y1 = int(round(seg["y1"] * ch))
            x2 = int(round(seg["x2"] * cw))
            y2 = int(round(seg["y2"] * ch))
            r, g, b = int(seg.get("r", 0)), int(seg.get("g", 0)), int(seg.get("b", 0))
            draw.line([(x1, y1), (x2, y2)], fill=(r, g, b, 240), width=lw)

    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"
