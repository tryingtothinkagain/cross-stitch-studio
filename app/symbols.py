"""Standard cross-stitch chart symbol selection and contrast utilities.

Follows established printed cross-stitch chart conventions (DMC, Dimensions,
HAED, PCStitch): unambiguous geometric shapes, crisp directional arrows,
classic typographic marks, and non-confusable uppercase letters/digits
(avoiding pairs like O/0, I/1/l, and 6/9).
"""

from __future__ import annotations

from typing import Iterable, List

# Ordered from highest visual distinction at small chart sizes
STANDARD_CHART_SYMBOLS: List[str] = [
    # Tier 1: High-contrast solid & classic geometric shapes
    "●", "■", "▲", "◆", "★", "♥", "✚", "✖", "▼", "♠", "♣", "❖",
    # Tier 2: Crisp hollow & patterned shapes
    "○", "□", "△", "◇", "☆", "▽", "◐", "◑", "▣", "▤", "▥", "▦",
    # Tier 3: Bold chart strokes & standard editorial marks
    "/", "\\", "=", "#", "%", "@", "&", "$", "§", "¥", "£", "÷",
    # Tier 4: Directional arrows & botanical/star ornaments
    "↑", "↓", "←", "→", "↗", "↘", "↖", "↙", "✦", "✱", "✿", "⊕",
    "⊗", "⊙", "⊘", "◧", "◨", "◩", "◪", "◒", "◓", "▩", "☾", "☀",
    # Tier 5: Non-confusable uppercase letters (omitting I, O, Q)
    "A", "B", "C", "D", "E", "F", "G", "H", "J", "K", "L", "M",
    "N", "P", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
    # Tier 6: Non-confusable digits (omitting 0, 1, 6, 9)
    "2", "3", "4", "5", "7", "8",
    # Tier 7: Additional geometric fallback symbols
    "◁", "▷", "◀", "▶", "◈", "◉", "⬟", "⬢", "⬣", "⯁", "⛨", "✧",
]


def relative_luminance(r: int, g: int, b: int) -> float:
    """Compute WCAG 2.1 relative luminance for an sRGB triplet."""
    def _lin(channel: int) -> float:
        c = max(0.0, min(1.0, channel / 255.0))
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)


def contrast_ink_hex(r: int, g: int, b: int) -> str:
    """Return high-contrast ink hex (#141210 or #FFFFFF) for a background RGB."""
    lum = relative_luminance(r, g, b)
    # Threshold ~0.32 gives slightly crisper white symbols on saturated mid-tones
    return "#141210" if lum > 0.32 else "#FFFFFF"


def assign_chart_symbols(count: int, reserved: Iterable[str] = ()) -> List[str]:
    """Return `count` distinct standard cross-stitch symbols."""
    used = {s for s in reserved if s}
    chosen: List[str] = []
    for sym in STANDARD_CHART_SYMBOLS:
        if len(chosen) >= count:
            break
        if sym not in used:
            chosen.append(sym)
            used.add(sym)

    # Fallback if a pattern somehow exceeds 108 unique colors
    fallback_idx = 1
    while len(chosen) < count:
        candidate = f"{fallback_idx}"
        if candidate not in used:
            chosen.append(candidate)
            used.add(candidate)
        fallback_idx += 1
    return chosen


def get_symbol_catalog() -> List[str]:
    """Return the full ordered list of standard chart symbols."""
    return list(STANDARD_CHART_SYMBOLS)
