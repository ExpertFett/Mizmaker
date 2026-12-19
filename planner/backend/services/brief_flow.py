"""Laying long brief text out over slides.

A .pptx text box does not grow a second slide: text longer than its box runs
off the bottom edge and is simply not seen. The wing brief used to put the
whole mission text in one box (one real mission: 173 lines in a box that shows
22). This module works out how much fits, so the renderer can carry the rest
on to further slides.

Nothing here touches python-pptx. Sizes are estimated, not measured: the deck
is built on a server with no fonts, and the same file is then drawn by
PowerPoint, by Google Slides and by LibreOffice (the PDF / PNG export), each
with whatever font it has. So the estimate takes the widest of the faces the
text is likely to be drawn in. A slide that is a line short is fine; a slide
that is a line over is the bug.

Units: widths and heights of boxes in inches, text heights in points.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

# One line of the flow: (kind, text). kind is
#   "h"      a section heading
#   "p"      a line of running text
#   "m"      a line of a lined-up (fixed-width) section
#   "blank"  the gap between paragraphs, drawn at half height
# A line may carry a third value: how far in its second and later lines start
# when it wraps, in ems (reflow() sets it for list entries and table rows).
Item = Tuple[Any, ...]
# A text box on a slide: (width in, height in, line spacing).
Box = Tuple[float, float, float]

# Advance widths of Arial in hundredths of an em, ASCII 32..126. Liberation
# Sans, which the server's LibreOffice substitutes for every face it does not
# have (all of the themes' faces), has the same widths. Barlow, Inter and
# Archivo are narrower, so this is the safe side for them.
_ARIAL = [
    28, 28, 36, 56, 56, 89, 67, 19, 33, 33, 39, 58, 28, 33, 28, 28, 56, 56, 56, 56,
    56, 56, 56, 56, 56, 56, 28, 28, 58, 58, 58, 56, 102, 67, 67, 72, 72, 67, 61, 78,
    72, 28, 50, 67, 56, 83, 72, 78, 67, 78, 72, 67, 61, 72, 67, 94, 67, 67, 61, 28,
    28, 28, 47, 56, 33, 56, 56, 50, 56, 56, 28, 56, 56, 22, 22, 50, 22, 83, 56, 56,
    56, 56, 33, 50, 28, 56, 50, 72, 50, 50, 50, 33, 26, 33, 58,
]
# Theme body faces that are fixed-width or typewriter-like: every character
# takes the same room, more than Arial's average.
_WIDE_FACES = {"share tech mono", "special elite", "vt323", "overpass mono",
               "consolas", "courier new", "courier"}
_MONO_EM = 0.6           # Courier New / Liberation Mono; Consolas is 0.55
_LINE_EM = 1.22          # line height of the tallest of the faces, in ems
_WIDTH_SLACK = 0.96      # use this much of the box width
_BOX_INSET_IN = 0.2      # a text box's own left + right inset

_HEAD_RE = re.compile(r"^[A-Z][A-Z0-9 '’&/.:-]*$")
_ALIGNED_RE = re.compile(r"[^.!?:;,\s] {2,}\S")

# reflow(): what tells a line that was cut to fit from one that ends there.
_WRAP_MIN, _WRAP_MAX = 60, 125       # widths people wrap mission text at
_ENTRY_HANG_EM = 1.5
_SET_IN = 6                          # spaces past which an indent is a column
_COLUMN_RE = re.compile(r"^(\s*\S.*?\S {2,})\S")
_BULLET_RE = re.compile(r"^\s*(?:[-*\u2022\u2013]|\d{1,2}[.)]) +")
_ENDED_RE = re.compile(r"[.!?][)\"'\u2019\u201d]*$")
_UNFINISHED_RE = re.compile(
    r"(?:,| -|(?<=[a-z])-|\b(?:a|an|the|and|or|nor|but|of|to|from|for|with|without|in|into|on|onto|at|"
    r"by|as|than|that|is|are|was|off|over|under|near|between|until|before|after|about|then|back|if|when|while|which|who|not|be|will|their|his|her|its|our|your))$",
    re.IGNORECASE)
# The start of an entry of its own: "Victory 2:", "CAMELOT 3 (F/A-18C". And what
# may be one or the middle of a sentence: "Texaco 2 on 332.2", "YOUR PACKAGE
# wakes", "SOUTH - is already steaming".
_ENTRY_RE = re.compile(r"[A-Z][\w/.-]*(?: [\w/.+-]+){0,3}(?::|\s*\()")
_TOPIC_RE = re.compile(r"[A-Z][\w/.-]*(?: [A-Z][\w/.-]*)? \d|[A-Z][A-Z-]+ [A-Z][A-Z-]+\b|"
                       r"[A-Z][\w/.-]*(?: [\w/.-]+)? - ")


def is_heading(line: str, prev_blank: bool) -> bool:
    """A section heading in mission text: a line at the left margin, after a
    blank line (or opening the text), whose words before any " - " or "(" are
    all capitals. SITUATION, ROE, "PHASE 1: INGRESS" and
    "TASKS - THE STORY PACKAGE (T+0, from INCIRLIK)" are. "SA-3 covers the
    approaches" is not, and nor is a labelled sentence ("ROE: weapons tight.",
    "Enemy fighters: 6x MiG-29"): a colon ends a heading only when what
    follows it is capitals too."""
    if not prev_blank or not line or line[0].isspace() or len(line) > 110:
        return False
    head = re.split(r" - |\(", line, maxsplit=1)[0].strip()
    if ":" in head:
        head = line.strip()
    letters = [c for c in head if c.isalpha()]
    return len(letters) >= 3 and head == head.upper() and bool(_HEAD_RE.match(head))


def text_sections(body: Optional[str]) -> List[Dict[str, Any]]:
    """Text -> [{"head": str | None, "lines": [str], "mono": bool}].

    A section runs from one heading to the next; text before the first
    heading is a section with no head. mono: the section lines its columns up
    with runs of spaces (a comm card, a task table), which only reads in a
    fixed-width face. Two such lines make a section mono; one is a typo."""
    secs: List[Dict[str, Any]] = []
    cur: Dict[str, Any] = {"head": None, "lines": []}
    prev_blank = True

    def keep(sec: Dict[str, Any]) -> None:
        if sec["head"] is not None or any(ln.strip() for ln in sec["lines"]):
            secs.append(sec)

    for raw in (body or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw.rstrip()
        if is_heading(line, prev_blank):
            keep(cur)
            cur = {"head": line, "lines": []}
        else:
            cur["lines"].append(line)
        prev_blank = not line.strip()
    keep(cur)

    for sec in secs:
        lines = sec["lines"]
        while lines and not lines[-1].strip():
            lines.pop()
        while lines and not lines[0].strip():
            lines.pop(0)
        sec["mono"] = sum(1 for ln in lines if _ALIGNED_RE.search(ln.strip())) >= 2
    return secs


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _carries_on(para: Sequence[str], line: str, width: int, columns: Sequence[int]) -> bool:
    """Is `line` the rest of the paragraph `para` (its lines so far), cut off
    only because the author wrapped the text at about `width` characters?
    columns: the indents that several lines of the section share.

    Joining two lines that were meant to stand apart loses a list; leaving a
    cut line alone only looks ragged. So it takes evidence to join."""
    first, last, text = para[0], para[-1], line.strip()
    depth, joined = _indent(line) - _indent(first), len(para) > 1
    if _BULLET_RE.match(line) or _ALIGNED_RE.search(text) or depth < 0:
        return False
    if joined and _indent(line) < _indent(para[1]):
        return False                                # back out to the margin
    if len(last) > width or (not joined and len(last) < 40):
        return False
    word = text.split(" ", 1)[0]
    entry = bool(_ENTRY_RE.match(text)) or word == first.strip().split(" ", 1)[0]
    topic = bool(_TOPIC_RE.match(text))
    room = len(last) + 1 + len(word)                # past width: it did not fit
    # Set in under the entry's own text, as in a table with one wide column.
    start = _COLUMN_RE.match(first) if depth >= _SET_IN else _BULLET_RE.match(first)
    under = (bool(start) and abs(start.end(0) - (1 if depth >= _SET_IN else 0) - _indent(line)) <= 1
             or depth >= _SET_IN and _indent(line) in columns)

    if _ENDED_RE.search(last):
        if depth >= _SET_IN:
            return under or joined
        return (under or (joined and room > width)) and not (entry or topic)
    if text[0].islower() or text[0] == "(":
        return joined or len(last) >= (0.8 if last.endswith(":") else 0.4) * width
    if last.endswith(":"):
        return under and depth >= _SET_IN
    so_far = " ".join(para)
    if _UNFINISHED_RE.search(last) or so_far.count("(") > so_far.count(")"):
        return joined or len(last) >= 0.4 * width
    if entry:
        return False
    if depth > 0 and not topic:
        return len(last) >= 0.7 * width
    # A capital at the margin: a name in mid-sentence, or the next line of a
    # list whose lines have no full stop. A sentence before it settles it.
    return (room > 0.92 * width and (joined or ". " in last)
            and not _ALIGNED_RE.search(last.strip()))


def reflow(secs: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The sections with the author's line wrapping taken out.

    Mission text is wrapped by hand at 80 to 100 characters for the briefing
    window in DCS. On a slide that left the right-hand half empty, and lines
    ending anywhere. Here the pieces of a paragraph become one line again, for
    the slide to wrap at its own width. No word is added, dropped or moved:
    only a line end and the indent after it become a space. A line that stands
    on its own (a list entry, a table row, a short line) stays on its own.

    A section comes back with "items", which section_items() uses as it is."""
    out = []
    for sec in secs:
        lines, mono = sec["lines"], bool(sec.get("mono"))
        sizes = [len(ln) for ln in lines if len(ln) <= _WRAP_MAX]
        width = max(sizes, default=0)
        deep = [_indent(ln) for ln in lines if ln.strip() and _indent(ln) >= _SET_IN]
        columns = [c for c in set(deep) if deep.count(c) >= 3]
        paras: List[List[str]] = []
        for ln in lines:
            if (ln.strip() and paras and paras[-1][0].strip() and width >= _WRAP_MIN
                    and _carries_on(paras[-1], ln, width, columns)):
                paras[-1].append(ln)
            else:
                paras.append([ln])

        # The second columns of a lined-up section, where entries wrap under one.
        under = {_indent(p[1]) for p in paras if len(p) > 1 and _indent(p[1]) >= _indent(p[0]) + _SET_IN}

        items: List[Item] = [("h", sec["head"])] if sec.get("head") else []
        for p in paras:
            if not p[0].strip():
                items.append(("blank", ""))
                continue
            text = p[0]
            for ln in p[1:]:
                glue = "" if re.search(r"[a-z]-$", text) and ln.strip()[0].islower() else " "
                text += glue + ln.strip()
            kind, hang = "m" if mono else "p", 0.0
            gap = _COLUMN_RE.match(text) if mono else None
            col = next((c for c in under if gap and abs(gap.end(1) - c) <= 1), 0)
            if col:                                # a row: its text goes to the column
                text = text[:gap.end(1)].rstrip() + "\t" + text[gap.end(1):]
                hang = col * _MONO_EM
            elif _indent(text) >= _SET_IN:         # set in under the line above it
                hang = _indent(text) * _MONO_EM if mono else _ENTRY_HANG_EM
                text = "\t" + text.strip()
            elif mono and len(p) > 1:
                hang = _indent(p[1]) * _MONO_EM
            elif _BULLET_RE.match(text) or any(_indent(ln) > _indent(p[0]) for ln in p[1:]):
                hang = _ENTRY_HANG_EM
            items.append((kind, text, hang) if hang else (kind, text))
        out.append({**sec, "items": items})
    return out


def section_items(sec: Dict[str, Any]) -> List[Item]:
    """One section as flow lines: its heading, then its lines."""
    if "items" in sec:                              # reflow() made them
        return list(sec["items"])
    kind = "m" if sec.get("mono") else "p"
    items: List[Item] = [("h", sec["head"])] if sec.get("head") else []
    items += [("blank", "") if not ln.strip() else (kind, ln) for ln in sec["lines"]]
    return items


def text_em(text: str, mono: bool = False, font: Optional[str] = None,
            bold: bool = False) -> float:
    """Width of a run of text in ems, on the wide side."""
    if mono or (font or "").strip().lower() in _WIDE_FACES:
        return _MONO_EM * len(text)
    w = sum((_ARIAL[ord(c) - 32] if 32 <= ord(c) < 127 else 62) for c in text) / 100.0
    return w * (1.06 if bold else 1.0)


def wrap_lines(text: str, size_pt: float, width_in: float, *, mono: bool = False,
               font: Optional[str] = None, bold: bool = False, hang: float = 0.0) -> int:
    """How many lines the text takes in a box that wide. hang: ems by which
    every line after the first is set in; a tab puts the first there too."""
    avail = max(1.0, (width_in - _BOX_INSET_IN) * 72.0 / size_pt * _WIDTH_SLACK)
    inner = max(1.0, avail - hang)
    if "\t" in text:
        text, avail = text.split("\t", 1)[1], inner
    if text_em(text, mono, font, bold) <= avail:
        return 1
    space = text_em(" ", mono, font)
    n, cur = 1, 0.0
    for word in text.split(" "):
        w = text_em(word, mono, font, bold)
        if cur > 0 and cur + space + w > avail:
            n += 1
            cur = w
            avail = inner
        else:
            cur = cur + space + w if cur > 0 else w
        if w > avail:                      # one word longer than the line
            n += int(w // inner)
            cur = w % inner
            avail = inner
    return n


def item_height(item: Item, size_pt: float, spacing: float, width_in: float,
                font: Optional[str] = None) -> float:
    """Height of one flow line, in points, wrapped into a box that wide."""
    kind, text = item[0], item[1]
    line = size_pt * _LINE_EM * spacing
    if kind == "blank":
        return line * 0.5
    mono = kind == "m"
    return line * wrap_lines(text, size_pt - 1 if mono else size_pt, width_in,
                             mono=mono, font=font, bold=(kind == "h"),
                             hang=item[2] if len(item) > 2 else 0.0)


def paginate(secs: Sequence[Dict[str, Any]], size_pt: float, first: Box, rest: Box,
             *, font: Optional[str] = None, keep_whole: float = 0.2,
             second: Optional[Box] = None) -> List[List[Item]]:
    """Lay sections out over slides; one list of flow lines per slide.

    first / rest: the text box on the first slide and on the ones after it.
    second: when the first slide has two columns, its right-hand one; the
    second list is then that column's lines and the third is the next slide.
    A section goes on the current slide if it fits. If it does not, it moves
    whole to the next slide when little room is left here (under keep_whole
    of the slide), and is otherwise split: as many lines here as fit, the
    rest carried on, breaking at a blank line when one is near. A heading is
    never left at the foot of a slide with fewer than three lines under it.
    Nothing is dropped: every line of every section is on some slide."""
    pages: List[List[Item]] = [[]]

    def box(i: Optional[int] = None) -> Box:
        i = len(pages) - 1 if i is None else i
        if i == 0:
            return first
        return second if (i == 1 and second is not None) else rest

    def cost(items: Sequence[Item], b: Optional[Box] = None) -> float:
        b = b or box()
        return sum(item_height(it, size_pt, b[2], b[0], font) for it in items)

    def opening(items: Sequence[Item]) -> int:
        """How many items a heading and three lines under it take."""
        b, lines = box(), 0
        for k, it in enumerate(items):
            if it[0] != "h":
                lines += max(1, round(cost([it]) / (size_pt * _LINE_EM * b[2])))
            if lines >= 3:
                return k + 1
        return len(items)

    def room() -> float:
        return box()[1] * 72.0 - cost(pages[-1])

    for sec in secs:
        items = section_items(sec)
        while items:
            gap: List[Item] = [("blank", "")] if pages[-1] else []
            if cost(gap + items) <= room() + 1e-6:
                pages[-1] += gap + items
                break
            nxt = box(len(pages))                  # the box after this one
            fits_fresh = cost(items, nxt) <= nxt[1] * 72.0
            lead = cost(gap + items[:opening(items)])
            if pages[-1] and (lead > room()
                              or (fits_fresh and room() < keep_whole * box()[1] * 72.0)):
                pages.append([])
                continue
            take, used, avail = 0, cost(gap), room()
            for it in items:
                h = item_height(it, size_pt, box()[2], box()[0], font)
                if used + h > avail + 1e-6:
                    break
                used += h
                take += 1
            if take == 0:
                if pages[-1]:
                    pages.append([])
                    continue
                take = 1                           # taller than a slide: place it anyway
            elif take < len(items):
                for b in range(take, max(take - 6, 3), -1):
                    if items[b][0] == "blank":
                        take = b
                        break
            pages[-1] += gap + items[:take]
            items = items[take:]
            while items and items[0][0] == "blank":
                items.pop(0)
            if items:
                pages.append([])
    return [p for p in pages if p]


def fit(secs: Sequence[Dict[str, Any]], sizes: Sequence[float], first: Box, rest: Box,
        *, font: Optional[str] = None, squeeze: float = 0) -> Tuple[float, List[List[Item]]]:
    """(size, slides): the largest of `sizes` at which everything is on one
    slide, or, when none does, the largest that takes no more slides than the
    smallest. `sizes` is largest first. squeeze: how many points smaller the
    text may go when that saves a slide (a last slide holding two lines)."""
    tried: List[Tuple[float, List[List[Item]]]] = []
    for size in sizes:
        pages = paginate(secs, size, first, rest, font=font)
        if len(pages) <= 1:
            return size, pages or [[]]
        tried.append((size, pages))
    if not tried:
        return 12, [[]]
    fewest = len(tried[-1][1])
    if squeeze:
        tight = paginate(secs, sizes[-1] - squeeze, first, rest, font=font)
        if len(tight) < fewest:
            return sizes[-1] - squeeze, tight
    return next((size, pages) for size, pages in tried if len(pages) <= fewest)


def flat(secs: Sequence[Dict[str, Any]]) -> List[Item]:
    """All the sections as one run of flow lines, a gap between sections."""
    out: List[Item] = []
    for sec in secs:
        items = section_items(sec)
        if out and items:
            out.append(("blank", ""))
        out += items
    return out


def height(items: Sequence[Item], size_pt: float, box: Box,
           font: Optional[str] = None) -> float:
    """Height of the flow lines in that box, in inches."""
    return sum(item_height(it, size_pt, box[2], box[0], font) for it in items) / 72.0


def two_columns(secs: Sequence[Dict[str, Any]], size_pt: float, col: Box,
                font: Optional[str] = None) -> Optional[Tuple[List[Item], List[Item]]]:
    """The whole text as two columns of box `col`, split at the gap that
    leaves them most even, the left one no shorter than the right. None when
    it does not fit in two columns (the caller then carries it on over
    further slides). Text that fits one column with no gap in it stays in
    the left one."""
    items = flat(secs)
    hs = [item_height(it, size_pt, col[2], col[0], font) for it in items]
    room = col[1] * 72.0 + 1e-6
    before = [0.0]
    for h in hs:
        before.append(before[-1] + h)
    total = before[-1]
    best: Optional[Tuple[float, int]] = None
    for i, it in enumerate(items):
        if it[0] != "blank" or i == 0 or i == len(items) - 1:
            continue
        left, right = before[i], total - before[i + 1]
        if left <= room and right <= room:
            score = abs(left - right) + (room if right > left + 0.01 else 0.0)
            if best is None or score < best[0]:
                best = (score, i)
    if best is not None:
        return list(items[:best[1]]), list(items[best[1] + 1:])
    return (list(items), []) if total <= room else None


def chunks(rows: Sequence[Any], per_page: int) -> List[List[Any]]:
    """Rows in slides of at most per_page. An empty list is no slides."""
    per_page = max(1, int(per_page))
    return [list(rows[i:i + per_page]) for i in range(0, len(rows), per_page)]


def halves(rows: Sequence[Any]) -> Tuple[List[Any], List[Any]]:
    """Rows split into a left and a right column, the left one longer by at
    most one."""
    mid = (len(rows) + 1) // 2
    return list(rows[:mid]), list(rows[mid:])
