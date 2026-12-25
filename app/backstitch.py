"""Cross-stitch backstitch (outline) generation and normalization engine.

Backstitch lines run between stitch grid corners (vertices) in coordinates
(0..width, 0..height), matching traditional cross-stitch chart conventions
(Dimensions, DMC, PCStitch, Pattern Keeper).

Supports:
- Automatic perceptual edge detection in CIELAB / CIEDE2000 space
- Outer silhouette outlining around stitched regions on empty Aida cloth
- Staircase-to-diagonal smoothing for organic curves (petals, faces, circles)
  while preserving crisp 90-degree corners on straight geometric shapes
- Tiny isolated noise-segment pruning
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

import numpy as np

from .color_engine import CATALOG, ciede2000_matrix, rgb_to_lab

Edge = Tuple[Tuple[int, int], Tuple[int, int]]

DEFAULT_OUTLINE_THREAD: Dict[str, Any] = {
    "code": "310",
    "brand": "DMC",
    "name": "Black",
    "r": 0,
    "g": 0,
    "b": 0,
    "hex": "#000000",
    "anchor": "403",
    "cosmo": "600",
    "jp_coats": "8403",
}


def canonical_edge(x1: int, y1: int, x2: int, y2: int) -> Edge:
    """Order endpoints deterministically so undirected segments deduplicate cleanly."""
    p1 = (int(x1), int(y1))
    p2 = (int(x2), int(y2))
    return (p1, p2) if p1 <= p2 else (p2, p1)


def resolve_outline_thread(thread: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Return a clean thread descriptor, defaulting to official DMC 310 Black."""
    if not thread:
        return dict(DEFAULT_OUTLINE_THREAD)
    code = str(thread.get("code", "")).strip()
    if code and thread.get("brand", "DMC") == "DMC":
        found = CATALOG.by_code.get(code.lower())
        if found:
            return {
                "code": found["code"],
                "brand": "DMC",
                "name": found["name"],
                "r": int(found["r"]),
                "g": int(found["g"]),
                "b": int(found["b"]),
                "hex": found["hex"],
                "anchor": found.get("anchor", ""),
                "cosmo": found.get("cosmo", ""),
                "jp_coats": found.get("jp_coats", ""),
            }
    r = int(max(0, min(255, int(thread.get("r", 0)))))
    g = int(max(0, min(255, int(thread.get("g", 0)))))
    b = int(max(0, min(255, int(thread.get("b", 0)))))
    return {
        "code": code or "310",
        "brand": str(thread.get("brand", "DMC")),
        "name": str(thread.get("name", "Black")),
        "r": r,
        "g": g,
        "b": b,
        "hex": f"#{r:02X}{g:02X}{b:02X}",
        "anchor": str(thread.get("anchor", "")),
        "cosmo": str(thread.get("cosmo", "")),
        "jp_coats": str(thread.get("jp_coats", "")),
    }


def normalize_backstitch(
    segments: Optional[Iterable[Dict[str, Any]]],
    width: int,
    height: int,
) -> List[Dict[str, Any]]:
    """Validate, clamp, and deduplicate backstitch segments for storage."""
    if not segments:
        return []

    dedup: Dict[Edge, Dict[str, Any]] = {}
    for seg in segments:
        if not isinstance(seg, dict):
            continue
        try:
            x1 = int(seg["x1"])
            y1 = int(seg["y1"])
            x2 = int(seg["x2"])
            y2 = int(seg["y2"])
        except (KeyError, TypeError, ValueError):
            continue

        if not (0 <= x1 <= width and 0 <= x2 <= width and 0 <= y1 <= height and 0 <= y2 <= height):
            continue
        if x1 == x2 and y1 == y2:
            continue

        (ax, ay), (bx, by) = canonical_edge(x1, y1, x2, y2)
        t = resolve_outline_thread(seg)
        strands = int(max(1, min(6, int(seg.get("strands", 1) or 1))))
        done = bool(seg.get("done", False))

        dedup[((ax, ay), (bx, by))] = {
            "x1": ax,
            "y1": ay,
            "x2": bx,
            "y2": by,
            "code": t["code"],
            "brand": t["brand"],
            "name": t["name"],
            "r": t["r"],
            "g": t["g"],
            "b": t["b"],
            "hex": t["hex"],
            "anchor": t["anchor"],
            "cosmo": t["cosmo"],
            "jp_coats": t["jp_coats"],
            "strands": strands,
            "done": done,
        }

    return list(dedup.values())


def _smooth_staircase_diagonals(edges: Set[Edge]) -> Set[Edge]:
    """Replace 1-cell staircase elbows with smooth 45-degree diagonal backstitches.

    Preserves straight geometric box corners (where both sides run straight for
    2+ stitches) and avoids collapsing tiny 1x1 closed squares.
    """
    working = set(edges)
    adj: Dict[Tuple[int, int], Set[Tuple[int, int]]] = defaultdict(set)
    for u, v in working:
        adj[u].add(v)
        adj[v].add(u)

    def _is_unit_axis(p: Tuple[int, int], q: Tuple[int, int]) -> bool:
        return abs(p[0] - q[0]) + abs(p[1] - q[1]) == 1

    def _continues_straight(prev: Tuple[int, int], curr: Tuple[int, int]) -> bool:
        dx = curr[0] - prev[0]
        dy = curr[1] - prev[1]
        nxt = (curr[0] + dx, curr[1] + dy)
        return nxt in adj[curr]

    # Collect candidate degree-2 perpendicular elbows
    candidates: List[Tuple[int, int]] = []
    for v, nbrs in list(adj.items()):
        if len(nbrs) != 2:
            continue
        a, b = tuple(nbrs)
        if not (_is_unit_axis(a, v) and _is_unit_axis(v, b)):
            continue
        # Must be a 90-degree turn (one horizontal, one vertical)
        if a[0] == b[0] or a[1] == b[1]:
            continue
        candidates.append(v)

    # Sort deterministically so results are reproducible
    candidates.sort()
    for v in candidates:
        nbrs = adj.get(v)
        if not nbrs or len(nbrs) != 2:
            continue
        a, b = tuple(nbrs)
        if not (_is_unit_axis(a, v) and _is_unit_axis(v, b)):
            continue
        if a[0] == b[0] or a[1] == b[1]:
            continue

        # Preserve sharp box corners where BOTH sides extend collinearly >= 2 stitches
        if _continues_straight(v, a) and _continues_straight(v, b):
            continue

        # Don't collapse a tiny 1x1 closed 4-edge box around a single stitch
        # (where a and b share another common neighbor besides v)
        common = (adj[a] & adj[b]) - {v}
        if common and len(adj[a]) == 2 and len(adj[b]) == 2:
            continue

        # Also avoid creating overlapping X diagonals inside the same 1x1 cell
        diag = canonical_edge(a[0], a[1], b[0], b[1])
        other_corner = (a[0] + b[0] - v[0], a[1] + b[1] - v[1])
        cross_diag = canonical_edge(v[0], v[1], other_corner[0], other_corner[1])
        if diag in working or cross_diag in working:
            continue

        e1 = canonical_edge(a[0], a[1], v[0], v[1])
        e2 = canonical_edge(v[0], v[1], b[0], b[1])
        if e1 not in working or e2 not in working:
            continue

        # Replace the 2-step L with a clean 1-step 45° diagonal
        working.remove(e1)
        working.remove(e2)
        adj[a].discard(v)
        adj[b].discard(v)
        adj[v].clear()

        working.add(diag)
        adj[a].add(b)
        adj[b].add(a)

    return working


def _prune_short_chains(edges: Set[Edge], min_chain_len: int) -> Set[Edge]:
    """Remove tiny disconnected outline fragments shorter than `min_chain_len`."""
    if min_chain_len <= 1 or not edges:
        return edges

    adj: Dict[Tuple[int, int], List[Edge]] = defaultdict(list)
    for e in edges:
        adj[e[0]].append(e)
        adj[e[1]].append(e)

    visited_edges: Set[Edge] = set()
    kept: Set[Edge] = set()

    for edge in edges:
        if edge in visited_edges:
            continue
        comp: List[Edge] = []
        stack = [edge]
        visited_edges.add(edge)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for endpoint in cur:
                for nxt in adj[endpoint]:
                    if nxt not in visited_edges:
                        visited_edges.add(nxt)
                        stack.append(nxt)
        if len(comp) >= min_chain_len:
            kept.update(comp)

    return kept


def generate_auto_backstitch(
    width: int,
    height: int,
    palette: List[Dict[str, Any]],
    grid: List[int],
    threshold: float = 26.0,
    outline_outer: bool = True,
    smooth_diagonals: bool = True,
    min_chain_len: int = 2,
    thread: Optional[Dict[str, Any]] = None,
    strands: int = 1,
) -> List[Dict[str, Any]]:
    """Automatically generate crisp backstitch outlines along high-contrast boundaries.

    Args:
        width: Pattern width in stitches.
        height: Pattern height in stitches.
        palette: Pattern palette list with r/g/b values.
        grid: Flat width*height list of palette indices (-1 = empty cloth).
        threshold: CIEDE2000 color contrast threshold (lower = more outlines,
            higher = only boldest major contours; typical range 12..48).
        outline_outer: Outline silhouette boundary between stitches and empty fabric.
        smooth_diagonals: Smooth staircase elbows into diagonal backstitches.
        min_chain_len: Drop tiny disconnected chains shorter than this segment count.
        thread: Thread dict (defaults to official DMC 310 Black).
        strands: Floss strand count (1 = fine classic backstitch, 2 = bold).
    """
    if width <= 0 or height <= 0 or not palette or len(grid) != width * height:
        return []

    threshold = float(max(4.0, min(90.0, threshold)))
    min_chain_len = int(max(1, min(20, min_chain_len)))
    strands = int(max(1, min(6, strands)))

    grid_2d = np.asarray(grid, dtype=np.int32).reshape((height, width))
    pal_rgb = np.array(
        [[int(c.get("r", 0)), int(c.get("g", 0)), int(c.get("b", 0))] for c in palette],
        dtype=np.float64,
    )
    pal_lab = rgb_to_lab(pal_rgb)
    # Pairwise CIEDE2000 contrast lookup table between palette colors (K x K)
    delta_table = ciede2000_matrix(pal_lab, pal_lab)
    k = len(palette)

    edges: Set[Edge] = set()

    def _should_outline(c1: int, c2: int) -> bool:
        if c1 == c2:
            return False
        if c1 < 0 or c2 < 0:
            return outline_outer
        if c1 >= k or c2 >= k:
            return False
        return float(delta_table[c1, c2]) >= threshold

    # Vertical edges between horizontally adjacent cells (x-1, y) and (x, y)
    for y in range(height):
        for x in range(1, width):
            if _should_outline(int(grid_2d[y, x - 1]), int(grid_2d[y, x])):
                edges.add(canonical_edge(x, y, x, y + 1))

    # Horizontal edges between vertically adjacent cells (x, y-1) and (x, y)
    for y in range(1, height):
        for x in range(width):
            if _should_outline(int(grid_2d[y - 1, x]), int(grid_2d[y, x])):
                edges.add(canonical_edge(x, y, x + 1, y))

    # Outer border silhouette if stitched cells touch empty fabric border
    if outline_outer:
        has_empty = bool(np.any(grid_2d < 0))
        if has_empty:
            for x in range(width):
                if grid_2d[0, x] >= 0:
                    edges.add(canonical_edge(x, 0, x + 1, 0))
                if grid_2d[height - 1, x] >= 0:
                    edges.add(canonical_edge(x, height, x + 1, height))
            for y in range(height):
                if grid_2d[y, 0] >= 0:
                    edges.add(canonical_edge(0, y, 0, y + 1))
                if grid_2d[y, width - 1] >= 0:
                    edges.add(canonical_edge(width, y, width, y + 1))

    if smooth_diagonals and edges:
        edges = _smooth_staircase_diagonals(edges)

    if min_chain_len > 1 and edges:
        edges = _prune_short_chains(edges, min_chain_len)

    t = resolve_outline_thread(thread)
    out: List[Dict[str, Any]] = []
    for (x1, y1), (x2, y2) in sorted(edges):
        out.append(
            {
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
                "code": t["code"],
                "brand": t["brand"],
                "name": t["name"],
                "r": t["r"],
                "g": t["g"],
                "b": t["b"],
                "hex": t["hex"],
                "anchor": t["anchor"],
                "cosmo": t["cosmo"],
                "jp_coats": t["jp_coats"],
                "strands": strands,
                "done": False,
            }
        )
    return out
