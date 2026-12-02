"""The kneeboard pages a mission already carries (v1.19.177).

DCS keeps mission kneeboards in two kinds of folder inside the .miz:

  KNEEBOARD/IMAGES/<file>            every aircraft gets these
  KNEEBOARD/<unitType>/IMAGES/<file> only aircraft of that type

`list_kneeboard_pages` reads the archive's file list (no image is opened)
and returns both, sorted the way DCS shows them: by file name. The client
adds the pages a download will generate and shows the result per aircraft
type ("what each aircraft gets").
"""

from __future__ import annotations

import io
import zipfile

_IMAGE = (".png", ".jpg", ".jpeg", ".bmp", ".dds", ".tga")


def page_order(name: str) -> str:
    """Sort key: file name, ignoring case (the order of a Windows folder)."""
    return name.upper()


def list_kneeboard_pages(miz_bytes: bytes) -> dict:
    """{"shared": [file, ...], "byType": {unitType: [file, ...]}}"""
    shared: list[str] = []
    by_type: dict[str, list[str]] = {}
    try:
        with zipfile.ZipFile(io.BytesIO(miz_bytes)) as z:
            names = z.namelist()
    except zipfile.BadZipFile:
        names = []
    for name in names:
        parts = name.replace("\\", "/").split("/")
        if len(parts) < 3 or parts[0].upper() != "KNEEBOARD" or not parts[-1].lower().endswith(_IMAGE):
            continue
        if len(parts) == 3 and parts[1].upper() == "IMAGES":
            shared.append(parts[2])
        elif len(parts) == 4 and parts[2].upper() == "IMAGES":
            by_type.setdefault(parts[1], []).append(parts[3])
    shared.sort(key=page_order)
    for pages in by_type.values():
        pages.sort(key=page_order)
    return {"shared": shared, "byType": dict(sorted(by_type.items()))}
