#!/usr/bin/env python3
"""One-off visual sweep for the "Modern ops console" restyle (v1.19.168).

Rewrites hard-coded style literals in planner/frontend/src (kneeboard cards
excluded — they are exported into DCS as images and must not change):

  * neutral greys and low-saturation steel/navy blues -> one slate ramp,
    chosen by brightness, so the grey tabs and the navy top bar / Live
    panels finally share a palette
  * the two UI blues -> one accent
  * corner radii -> one scale (chips 4, controls 6, cards 8, pills 999)
  * stray font stacks -> inherit (page font) / the mono token

Usage:
    python scripts/restyle_sweep.py            # dry run: print the mapping
    python scripts/restyle_sweep.py --apply    # rewrite files

RUN ONCE. The sweep is NOT idempotent: the slate colours it writes are
themselves blue-greys, so a second run would shift them again (and bump the
radii a second step). It was applied for v1.19.168. Don't re-apply it —
this file stays in the repo as the record of what was mapped to what (see
planner/frontend/src/theme/modern-ops-sweep.md).
"""
from __future__ import annotations

import colorsys
import re
import sys
from collections import Counter
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "planner" / "frontend" / "src"
SKIP_DIRS = {"kneeboard"}
SKIP_FILES = {"colors.ts"}          # theme/colors.ts is edited by hand

# Slate ramp: grey level (0-255) -> slate colour. Piecewise-linear between
# anchors. Slightly blue-tinted; darker at the low end than the old greys so
# surfaces separate by tone instead of by heavy borders.
ANCHORS = [
    (0x00, (0x00, 0x00, 0x00)),
    (0x0d, (0x08, 0x0a, 0x0d)),
    (0x14, (0x0b, 0x0e, 0x12)),
    (0x1a, (0x0e, 0x11, 0x16)),     # app background
    (0x22, (0x14, 0x18, 0x1f)),     # panels (sidebar, bars)
    (0x26, (0x19, 0x1e, 0x26)),     # cards / inputs
    (0x2e, (0x1f, 0x26, 0x30)),
    (0x3a, (0x28, 0x30, 0x3b)),     # borders
    (0x4a, (0x37, 0x41, 0x4f)),     # strong borders, raised buttons
    (0x66, (0x56, 0x61, 0x6f)),
    (0x88, (0x7d, 0x87, 0x95)),     # muted text
    (0xaa, (0x9b, 0xa5, 0xb2)),     # secondary text
    (0xcc, (0xc1, 0xc8, 0xd1)),
    (0xe0, (0xe4, 0xe8, 0xed)),     # primary text
    (0xff, (0xff, 0xff, 0xff)),
]

# Colours that must not move.
KEEP = {"#000000", "#ffffff"}

# Explicit accent unification.
EXPLICIT = {
    "#4a8fd4": "#4a9eff",           # main UI blue -> the brighter Live blue
}

RADIUS = {1: 3, 2: 3, 3: 4, 4: 6, 5: 6, 6: 8, 8: 10, 9: 10, 10: 12, 12: 12,
          14: 999, 16: 999, 20: 999}

HEX_RE = re.compile(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def expand(h: str) -> str:
    h = h.lower()
    if len(h) == 4:
        h = "#" + "".join(c * 2 for c in h[1:])
    return h


def slate(level: float) -> str:
    for (l0, c0), (l1, c1) in zip(ANCHORS, ANCHORS[1:]):
        if l0 <= level <= l1:
            f = (level - l0) / (l1 - l0) if l1 > l0 else 0
            return "#" + "".join(f"{round(a + (b - a) * f):02x}" for a, b in zip(c0, c1))
    return "#ffffff"


def remap(h: str) -> str | None:
    """New colour for `h` (6-digit lower-case), or None to leave it."""
    if h in KEEP:
        return None
    if h in EXPLICIT:
        return EXPLICIT[h]
    r, g, b = (int(h[i:i + 2], 16) for i in (1, 3, 5))
    spread = max(r, g, b) - min(r, g, b)
    hue, light, sat = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    neutral = spread <= 8
    # Desaturated blue-greys (old navy chrome, steel text): hue 195-235 deg.
    steel = 195 <= hue * 360 <= 235 and sat <= 0.42 and spread <= 60
    # Perceived brightness -> equivalent grey level.
    level = 0.2126 * r + 0.7152 * g + 0.0722 * b
    # Near-black navies (glass panels, tooltips): too dark for the hue to
    # read as colour, so they join the ramp whatever their saturation.
    if not neutral and 195 <= hue * 360 <= 240 and level < 30:
        steel = True
    if not (neutral or steel):
        return None
    if steel and not neutral and level < 96:
        # Navy chrome was drawn darker than the greys it sat beside; lift
        # the dark tones a touch so they land on the same steps. (Light
        # steel text is left at its own brightness.)
        level = level * 1.06 + 2
    new = slate(level)
    return None if new == h else new


def files():
    for p in sorted(SRC.rglob("*")):
        if p.suffix not in (".ts", ".tsx") or p.name in SKIP_FILES:
            continue
        if SKIP_DIRS & set(p.relative_to(SRC).parts):
            continue
        if ".test." in p.name:
            continue
        yield p


def main() -> None:
    apply = "--apply" in sys.argv
    colour_hits: Counter[tuple[str, str]] = Counter()
    radius_hits: Counter[tuple[int, int]] = Counter()
    font_hits = 0
    changed = 0

    def colour_sub(m: re.Match) -> str:
        new = remap(expand(m.group(0)))
        if new is None:
            return m.group(0)
        colour_hits[(expand(m.group(0)), new)] += 1
        return new

    def rgba_sub(m: re.Match) -> str:
        r, g, b = (int(m.group(i)) for i in (1, 2, 3))
        old = f"#{r:02x}{g:02x}{b:02x}"
        new = remap(old)
        if new is None:
            return m.group(0)
        colour_hits[(old + " (rgba)", new)] += 1
        nr, ng, nb = (int(new[i:i + 2], 16) for i in (1, 3, 5))
        return f"rgba({nr}, {ng}, {nb}"

    def radius_sub(m: re.Match) -> str:
        n = int(m.group(2))
        new = RADIUS.get(n)
        if new is None or new == n:
            return m.group(0)
        radius_hits[(n, new)] += 1
        return f"{m.group(1)}{new}{m.group(3)}"

    font_res = [
        # explicit UI font stacks -> inherit the page font
        (re.compile(r"""fontFamily:\s*"'B612',[^"]*\""""), "fontFamily: 'inherit'"),
        (re.compile(r"""fontFamily:\s*"'Arial', sans-serif\""""), "fontFamily: 'inherit'"),
        (re.compile(r"""fontFamily:\s*'system-ui, sans-serif'"""), "fontFamily: 'inherit'"),
        (re.compile(r"""fontFamily:\s*'-apple-system, "Segoe UI", system-ui, sans-serif'"""), "fontFamily: 'inherit'"),
        # stray mono stacks -> the mono face
        (re.compile(r"""fontFamily:\s*'ui-monospace, monospace'"""), """fontFamily: "'B612 Mono', monospace\""""),
        (re.compile(r"""fontFamily:\s*'monospace'"""), """fontFamily: "'B612 Mono', monospace\""""),
        (re.compile(r"""fontFamily:\s*"'Consolas', 'Courier New', monospace\""""), """fontFamily: "'B612 Mono', monospace\""""),
    ]

    for p in files():
        raw = p.read_bytes()
        crlf = b"\r\n" in raw
        text = raw.decode("utf-8").replace("\r\n", "\n")
        out = HEX_RE.sub(colour_sub, text)
        out = re.sub(r"rgba\((\d+),\s*(\d+),\s*(\d+)", rgba_sub, out)
        out = re.sub(r"(borderRadius:\s*)(\d+)(\s*[,}\n])", radius_sub, out)
        out = re.sub(r"(border-radius:\s*)(\d+)(px)", radius_sub, out)
        for rx, rep in font_res:
            out, n = rx.subn(rep, out)
            font_hits += n
        if out != text:
            changed += 1
            if apply:
                if crlf:
                    out = out.replace("\n", "\r\n")
                p.write_bytes(out.encode("utf-8"))

    print(f"{'APPLIED' if apply else 'DRY RUN'}: {changed} files")
    print("\ncolours (count  old -> new):")
    for (old, new), n in sorted(colour_hits.items(), key=lambda kv: -kv[1]):
        print(f"  {n:4d}  {old} -> {new}")
    print("\nradii:", ", ".join(f"{a}->{b} x{n}" for (a, b), n in sorted(radius_hits.items())))
    print("fonts:", font_hits)


if __name__ == "__main__":
    main()
