"""
PowerPoint brief generator — squadron template token substitution.

A template is a normal .pptx file containing `{{token.path}}` placeholders
anywhere a text run can live: slide titles, body text, tables, grouped
shapes. The frontend resolves each token to a value from the mission store
and posts back the value map; this service does the actual substitution
and returns rendered bytes.

Design choices:
  - Stateless. No session lookup. The /api/brief/render endpoint takes
    the template + a flat {token: value} dict and returns the filled .pptx.
    This keeps the brief generator independent of mission-data shape
    changes — the frontend is the only place that knows how to resolve
    a token to a value.
  - Tokens are pure string substitution. We don't try to type-check or
    eval expressions. `{{flight[0].callsign}}` is just a string the
    frontend resolved to `'BENGAL11'` before sending it.
  - Tokens missing from the values map are LEFT AS-IS (`{{token}}` in the
    output) so the user can spot what didn't get filled.
  - Run-level formatting is preserved when a token sits inside a single
    run. PowerPoint sometimes splits `{{ flight.callsign }}` across multiple
    runs (especially after manual editing); when that happens we fall back
    to a paragraph-level substitution that loses intra-paragraph formatting
    on that one paragraph but keeps the substitution working.
"""
import io
import math
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE


# Token paths must start with a letter and may contain dots, brackets,
# digits, underscores. e.g. {{mission.theater}}, {{flight[0].callsign}},
# {{weather.wind.surface_kt}}.
TOKEN_RE = re.compile(r"\{\{\s*([a-zA-Z][a-zA-Z0-9_.\[\]]*)\s*\}\}")


# ---------------------------------------------------------------------------
# Aircraft recognition silhouettes (v1.19.140). Top-down planform PNGs
# (transparent, light fill) bundled in backend/assets/aircraft/, keyed by the
# family name brief_builder._silhouette_for() attaches to each air-threat row.
# DCS ships no usable image for the AI red-air (it renders the live 3D model),
# so these are drawn in-house — one planform per family (a Flanker is a
# Flanker). Loaded once and cached; a missing file just means no thumbnail.
# ---------------------------------------------------------------------------
_SILHOUETTE_DIR = os.path.join(os.path.dirname(__file__), "..", "assets", "aircraft")
_silhouette_cache: Dict[str, Optional[bytes]] = {}


def _load_silhouette(family: Optional[str]) -> Optional[bytes]:
    """PNG bytes for an aircraft-silhouette family, or None if we have none."""
    if not family:
        return None
    if family in _silhouette_cache:
        return _silhouette_cache[family]
    data: Optional[bytes] = None
    try:
        path = os.path.join(_SILHOUETTE_DIR, f"{family}.png")
        if os.path.isfile(path):
            with open(path, "rb") as f:
                data = f.read()
    except Exception:
        data = None
    _silhouette_cache[family] = data
    return data


# Theme motif assets (v1.19.141) — full-slide background textures (paper, chart,
# carbon) and transparent overlays (grid, scanlines, hazard bars, compass),
# bundled in backend/assets/themes/. A missing file just means the theme falls
# back to its solid palette background with no motif — never an error.
_THEME_DIR = os.path.join(os.path.dirname(__file__), "..", "assets", "themes")
_theme_asset_cache: Dict[str, Optional[bytes]] = {}


def _load_theme_asset(name: Optional[str]) -> Optional[bytes]:
    """PNG bytes for a theme texture/overlay, or None if we have none."""
    if not name:
        return None
    if name in _theme_asset_cache:
        return _theme_asset_cache[name]
    data: Optional[bytes] = None
    try:
        path = os.path.join(_THEME_DIR, f"{name}.png")
        if os.path.isfile(path):
            with open(path, "rb") as f:
                data = f.read()
    except Exception:
        data = None
    _theme_asset_cache[name] = data
    return data


def _cover_date(iso: str) -> str:
    """YYYY-MM-DD -> '08 NOV 06'. The cover printed an ISO date while the
    scenario slide printed '08 NOV 06'; two formats for the same date in one
    deck. Mirrors brief_builder._format_brief_date."""
    if not iso:
        return ""
    try:
        y, m, d = str(iso).split("-")
        months = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
        return "%02d %s %s" % (int(d), months[int(m) - 1], y[-2:])
    except (ValueError, IndexError, TypeError):
        return str(iso)


def scan_template(template_bytes: bytes) -> List[str]:
    """Return a sorted list of unique token paths found in the template.

    Raises ValueError on malformed .pptx (corrupted ZIP, bad XML, etc.).
    """
    try:
        prs = Presentation(io.BytesIO(template_bytes))
    except Exception as e:
        raise ValueError(f"Could not open .pptx: {e}") from e

    tokens: set = set()
    for slide in prs.slides:
        _collect_tokens_from_shapes(slide.shapes, tokens)
        # Speaker notes can also contain tokens — useful for handouts.
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            for paragraph in slide.notes_slide.notes_text_frame.paragraphs:
                for run in paragraph.runs:
                    for m in TOKEN_RE.finditer(run.text):
                        tokens.add(m.group(1))
    return sorted(tokens)


def render_template(template_bytes: bytes, values: Dict[str, str]) -> bytes:
    """Substitute every recognised token in the template with values[token].

    Tokens missing from `values` are left as literal `{{token}}` so the
    user can spot them in the rendered output and decide whether to
    add them to the value map.

    Returns the filled .pptx as raw bytes.
    """
    try:
        prs = Presentation(io.BytesIO(template_bytes))
    except Exception as e:
        raise ValueError(f"Could not open .pptx: {e}") from e

    for slide in prs.slides:
        _substitute_in_shapes(slide.shapes, values)
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            _substitute_in_text_frame(slide.notes_slide.notes_text_frame, values)

    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


# --- internals ---------------------------------------------------------------

def _collect_tokens_from_shapes(shapes, tokens: set) -> None:
    for shape in shapes:
        if shape.has_text_frame:
            _collect_from_text_frame(shape.text_frame, tokens)
        if shape.has_table:
            for row in shape.table.rows:
                for cell in row.cells:
                    _collect_from_text_frame(cell.text_frame, tokens)
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            _collect_tokens_from_shapes(shape.shapes, tokens)


def _collect_from_text_frame(text_frame, tokens: set) -> None:
    # Use the joined-paragraph approach so split-run tokens are still found.
    for paragraph in text_frame.paragraphs:
        full = "".join(run.text for run in paragraph.runs)
        for m in TOKEN_RE.finditer(full):
            tokens.add(m.group(1))


def _substitute_in_shapes(shapes, values: Dict[str, str]) -> None:
    for shape in shapes:
        if shape.has_text_frame:
            _substitute_in_text_frame(shape.text_frame, values)
        if shape.has_table:
            for row in shape.table.rows:
                for cell in row.cells:
                    _substitute_in_text_frame(cell.text_frame, values)
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            _substitute_in_shapes(shape.shapes, values)


def _substitute_in_text_frame(text_frame, values: Dict[str, str]) -> None:
    for paragraph in text_frame.paragraphs:
        runs = paragraph.runs
        if not runs:
            continue

        # Fast path: token contained entirely within a single run.
        # Preserves font / size / bold across the rest of the paragraph.
        all_in_run = True
        modified = False
        for run in runs:
            if TOKEN_RE.search(run.text):
                modified = True
                # If the token spans into the next run, this regex won't match
                # the whole thing — flag for slow-path fallback.
                # We only treat it as fast-path-clean if every {{ has a }} on
                # the same run.
                if run.text.count("{{") != run.text.count("}}"):
                    all_in_run = False
                    break

        if modified and all_in_run:
            for run in runs:
                if TOKEN_RE.search(run.text):
                    run.text = TOKEN_RE.sub(
                        lambda m: str(values.get(m.group(1), m.group(0))),
                        run.text,
                    )
            continue

        # Slow path: token spans runs OR no token at all. Either way, do
        # paragraph-level substitution and write back into run 0.
        full = "".join(run.text for run in runs)
        if not TOKEN_RE.search(full):
            continue
        substituted = TOKEN_RE.sub(
            lambda m: str(values.get(m.group(1), m.group(0))),
            full,
        )
        runs[0].text = substituted
        for run in runs[1:]:
            run.text = ""


# --- Format conversion (PPTX → PDF / PNG / JPG) ----------------------------
#
# Uses LibreOffice headless (`soffice --convert-to`) which is free, runs
# server-side, and produces high-fidelity output. The Dockerfile installs
# `libreoffice-impress + libreoffice-core` for production.
#
# For local dev: install LibreOffice (https://www.libreoffice.org/download/)
# and ensure `soffice` is on PATH. Without it, `convert_pptx` raises
# `LibreOfficeNotFoundError` which the API surfaces as a 503 with a
# helpful message — the rest of the brief workflow still works (.pptx
# download path is unaffected).

ConvertFormat = Literal["pdf", "png", "jpg", "pptx"]


class LibreOfficeNotFoundError(RuntimeError):
    """Raised when soffice/libreoffice can't be located on the system."""


def _find_soffice() -> Optional[str]:
    """Locate the LibreOffice CLI binary across Linux/macOS/Windows."""
    # Prefer explicit env override if set (handy for non-standard installs).
    override = os.environ.get("LIBREOFFICE_PATH")
    if override and os.path.isfile(override):
        return override

    # PATH lookup — covers Linux/macOS standard installs and Docker.
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found

    # Windows default install paths — `where soffice` doesn't find it
    # because the installer doesn't add it to PATH by default.
    candidates = [
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def is_conversion_available() -> bool:
    """Cheap check the API can use to decide whether to advertise the option."""
    return _find_soffice() is not None


def convert_pptx(pptx_bytes: bytes, target: ConvertFormat) -> Tuple[bytes, str]:
    """Convert a rendered .pptx to PDF, PNG (zip of slides), or JPG (zip).

    Returns (output_bytes, mime_type). `target='pptx'` is a no-op pass-through
    so callers can route any format through one function.

    PNG/JPG outputs are bundled into a ZIP because LibreOffice emits one
    image file per slide and the API needs a single response body.

    Raises:
      LibreOfficeNotFoundError — soffice not installed
      RuntimeError — conversion subprocess failed (with stderr in message)
      TimeoutError — conversion exceeded 60s
    """
    if target == "pptx":
        return pptx_bytes, "application/vnd.openxmlformats-officedocument.presentationml.presentation"

    # Validate target up-front so a bad value gives a clean ValueError
    # regardless of whether LibreOffice is installed.
    if target not in ("pdf", "png", "jpg"):
        raise ValueError(f"Unsupported target format: {target}")

    soffice = _find_soffice()
    if soffice is None:
        raise LibreOfficeNotFoundError(
            "LibreOffice is not installed on this server. "
            "Install it (https://www.libreoffice.org/download/) and ensure "
            "`soffice` is on PATH, or set LIBREOFFICE_PATH to its location. "
            "PowerPoint download (.pptx) still works without LibreOffice."
        )

    # All non-pptx targets go through a single pptx→pdf soffice call.
    # PDF is returned directly; PNG/JPG are rasterized per-page from the PDF.
    # Running soffice once (instead of twice) avoids Windows file-lock contention.
    with tempfile.TemporaryDirectory() as tmp:
        tmpdir = Path(tmp)
        src = tmpdir / "brief.pptx"
        src.write_bytes(pptx_bytes)

        # Per-call user profile so we don't contend with any other soffice
        # process on the host. Path.as_uri() is cross-platform — produces
        # `file:///C:/...` on Windows, `file:///home/...` on Linux.
        user_profile = tmpdir / "soffice_profile"
        cmd = [
            soffice,
            "--headless",
            "--norestore",
            "--nologo",
            "--nofirststartwizard",
            f"-env:UserInstallation={user_profile.as_uri()}",
            "--convert-to", "pdf",
            "--outdir", str(tmpdir),
            str(src),
        ]
        try:
            result = subprocess.run(
                cmd, capture_output=True, timeout=60, check=False,
            )
        except subprocess.TimeoutExpired as e:
            raise TimeoutError("LibreOffice conversion timed out (60s)") from e

        if result.returncode != 0:
            stderr = result.stderr.decode("utf-8", errors="replace")[:500]
            raise RuntimeError(f"LibreOffice conversion failed: {stderr}")

        pdf_path = tmpdir / "brief.pdf"
        if not pdf_path.exists():
            raise RuntimeError("Expected brief.pdf not produced by LibreOffice")
        pdf_bytes = pdf_path.read_bytes()

        if target == "pdf":
            return pdf_bytes, "application/pdf"

        # PNG/JPG — rasterize each PDF page and zip the images.
        return _pdf_to_image_zip(pdf_bytes, target)


def _pdf_to_image_zip(
    pdf_bytes: bytes, target: Literal["png", "jpg"],
) -> Tuple[bytes, str]:
    """Rasterize a PDF to per-page images and bundle them as a ZIP."""
    images: List[bytes] = _rasterize_pdf(pdf_bytes, target, dpi=150)
    if not images:
        raise RuntimeError("No images produced from PDF rasterization")

    buf = io.BytesIO()
    ext = "png" if target == "png" else "jpg"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, img_bytes in enumerate(images, start=1):
            zf.writestr(f"slide_{i:02d}.{ext}", img_bytes)
    return buf.getvalue(), "application/zip"


def _rasterize_pdf(pdf_bytes: bytes, target: Literal["png", "jpg"], dpi: int = 150) -> List[bytes]:
    """Rasterize a PDF to per-page images. Tries pypdfium2 first."""
    try:
        import pypdfium2 as pdfium
    except ImportError:
        return _rasterize_pdf_via_ghostscript(pdf_bytes, target, dpi)

    pdf = pdfium.PdfDocument(pdf_bytes)
    out: List[bytes] = []
    scale = dpi / 72  # PDF default is 72dpi
    for page in pdf:
        pil_img = page.render(scale=scale).to_pil()
        buf = io.BytesIO()
        if target == "png":
            pil_img.save(buf, format="PNG", optimize=True)
        else:
            pil_img.convert("RGB").save(buf, format="JPEG", quality=88)
        out.append(buf.getvalue())
    return out


# --- Default starter template ----------------------------------------------
#
# Generated programmatically rather than committed as a binary so it stays
# in sync with the documented token list — when we add a new supported
# token to the resolver registry, we add a line here too. Squadrons can
# download this, open it in PowerPoint, drop their logo + restyle, and
# re-upload as their custom template.

def generate_default_template() -> bytes:
    """Return a multi-slide .pptx populated with every supported token.

    Slide layout:
      1. Cover (mission name, theater, date/time)
      2. Flight & comms (per-flight callsign, aircraft, freq, TACAN)
      3. Weather
      4. Notes / free text
    """
    from pptx import Presentation as Prs
    from pptx.util import Inches, Pt
    from pptx.dml.color import RGBColor

    prs = Prs()
    prs.slide_width = Inches(13.333)  # 16:9
    prs.slide_height = Inches(7.5)

    blank = prs.slide_layouts[6]
    DARK_BG = RGBColor(0x1A, 0x1A, 0x1A)
    LIGHT = RGBColor(0xE0, 0xE0, 0xE0)
    ACCENT = RGBColor(0xFF, 0xA5, 0x00)
    DIM = RGBColor(0xAA, 0xAA, 0xAA)

    def add_bg(slide):
        # Fill background by adding a full-slide rectangle behind everything.
        from pptx.enum.shapes import MSO_SHAPE
        rect = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height)
        rect.fill.solid(); rect.fill.fore_color.rgb = DARK_BG
        rect.line.fill.background()
        # Move to back so other shapes layer on top.
        spTree = rect._element.getparent()
        spTree.remove(rect._element)
        spTree.insert(2, rect._element)

    def add_text(slide, x, y, w, h, text, size=18, bold=False, color=LIGHT, align_center=False):
        tx = slide.shapes.add_textbox(x, y, w, h)
        tf = tx.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        if align_center:
            from pptx.enum.text import PP_ALIGN
            p.alignment = PP_ALIGN.CENTER
        run = p.add_run()
        run.text = text
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = color
        run.font.name = "Arial"
        return tf

    # ---------------- Slide 1: Cover ---------------------------------------
    s1 = prs.slides.add_slide(blank)
    add_bg(s1)
    add_text(s1, Inches(0.6), Inches(0.4), Inches(12), Inches(0.5),
             "MISSION BRIEF", size=14, bold=True, color=ACCENT)
    add_text(s1, Inches(0.6), Inches(1.0), Inches(12), Inches(1.4),
             "{{mission.sortie}}", size=44, bold=True, color=LIGHT)
    add_text(s1, Inches(0.6), Inches(2.6), Inches(12), Inches(0.6),
             "{{mission.theater}}  ·  {{mission.date}}  ·  {{mission.time_zulu}}",
             size=20, color=DIM)
    add_text(s1, Inches(0.6), Inches(6.6), Inches(12), Inches(0.5),
             "Lead: {{flight[0].callsign}}  ({{flight[0].aircraft}})",
             size=14, color=DIM)

    # ---------------- Slide 2: Flight & comms ------------------------------
    s2 = prs.slides.add_slide(blank)
    add_bg(s2)
    add_text(s2, Inches(0.6), Inches(0.4), Inches(12), Inches(0.6),
             "FLIGHTS & COMMS", size=24, bold=True, color=ACCENT)

    # Two-flight table — squadrons typically brief 2–4 flights
    rows = [
        ["Callsign", "Aircraft", "Freq (MHz)", "TACAN", "ICLS"],
        ["{{flight[0].callsign}}", "{{flight[0].aircraft}}",
         "{{flight[0].frequency}}", "{{flight[0].tacan}}", "{{flight[0].icls}}"],
        ["{{flight[1].callsign}}", "{{flight[1].aircraft}}",
         "{{flight[1].frequency}}", "{{flight[1].tacan}}", "{{flight[1].icls}}"],
        ["{{flight[2].callsign}}", "{{flight[2].aircraft}}",
         "{{flight[2].frequency}}", "{{flight[2].tacan}}", "{{flight[2].icls}}"],
    ]
    table_shape = s2.shapes.add_table(
        rows=len(rows), cols=len(rows[0]),
        left=Inches(0.6), top=Inches(1.4), width=Inches(12), height=Inches(2.5),
    )
    table = table_shape.table
    for r_idx, row in enumerate(rows):
        for c_idx, cell_text in enumerate(row):
            cell = table.cell(r_idx, c_idx)
            cell.text = cell_text
            for p in cell.text_frame.paragraphs:
                for run in p.runs:
                    run.font.size = Pt(14)
                    run.font.name = "Arial"
                    run.font.color.rgb = ACCENT if r_idx == 0 else LIGHT
                    if r_idx == 0:
                        run.font.bold = True

    # ---------------- Slide 3: Weather -------------------------------------
    s3 = prs.slides.add_slide(blank)
    add_bg(s3)
    add_text(s3, Inches(0.6), Inches(0.4), Inches(12), Inches(0.6),
             "WEATHER", size=24, bold=True, color=ACCENT)
    wx_lines = [
        ("Cloud preset",   "{{weather.cloud_preset}}"),
        ("Visibility (m)", "{{weather.visibility_m}}"),
        ("QNH (inHg)",     "{{weather.qnh_inhg}}"),
        ("QNH (hPa)",      "{{weather.qnh_hpa}}"),
        ("Temperature",    "{{weather.temp_c}} °C"),
        ("Wind — surface", "{{weather.wind_surface}}"),
        ("Wind — 2000 m / FL066", "{{weather.wind_2000}}"),
        ("Wind — 8000 m / FL263", "{{weather.wind_8000}}"),
    ]
    for i, (label, value) in enumerate(wx_lines):
        y = Inches(1.4 + i * 0.55)
        add_text(s3, Inches(0.6), y, Inches(3), Inches(0.5), label, size=14, color=DIM)
        add_text(s3, Inches(3.8), y, Inches(8), Inches(0.5), value, size=16, color=LIGHT)

    # ---------------- Slide 4: Notes / free text ---------------------------
    s4 = prs.slides.add_slide(blank)
    add_bg(s4)
    add_text(s4, Inches(0.6), Inches(0.4), Inches(12), Inches(0.6),
             "MISSION DESCRIPTION", size=24, bold=True, color=ACCENT)
    add_text(s4, Inches(0.6), Inches(1.4), Inches(12), Inches(5),
             "{{mission.description}}", size=14, color=LIGHT)

    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


# --- Wing brief renderer (no template, direct .pptx generation) ----------
#
# Builds a presentation-ready .pptx from a WingBrief dict. Each section
# becomes one slide. Layout is consistent — dark-grey background,
# orange section headers, Arial body — matching the squadron-brief
# aesthetic of the kneeboard cards. Mission makers can re-style after
# download.

def _hex_is_dark(hexval: str) -> bool:
    """Perceptual-luminance check for a 'RRGGBB' hex string. True = dark."""
    try:
        h = hexval.strip().lstrip("#")
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        # Rec.601 luma, 0-255.
        return (0.299 * r + 0.587 * g + 0.114 * b) < 128
    except Exception:
        return True


def _master_bg_is_dark(prs) -> bool:
    """Decide whether the uploaded template's slide-master background is
    dark. Drives the brief's text palette so content stays readable.

    Reads the master's <p:bg> fill: a literal srgbClr is luminance-tested;
    a schemeClr name is mapped through the master's clrMap and judged by
    its theme-slot prefix (lt* = light, dk*/tx* = dark). When the master
    has no explicit background we assume light (PowerPoint's default is a
    white slide), since that's the common 'branded blank' case and a wrong
    'dark' guess there would render invisible light text on white.
    """
    try:
        from pptx.oxml.ns import qn
        melem = prs.slide_masters[0].element
        bg = melem.find(".//" + qn("p:bg"))
        if bg is None:
            return False  # no explicit bg → PPT default white → light
        srgb = bg.find(".//" + qn("a:srgbClr"))
        if srgb is not None and srgb.get("val"):
            return _hex_is_dark(srgb.get("val"))
        scheme = bg.find(".//" + qn("a:schemeClr"))
        if scheme is None or not scheme.get("val"):
            return False
        name = scheme.get("val")
        clrmap = melem.find(".//" + qn("p:clrMap"))
        mapping = dict(clrmap.attrib) if clrmap is not None else {}
        slot = mapping.get(name, name)  # e.g. bg1 -> lt1
        if slot.startswith("lt"):
            return False
        if slot.startswith("dk") or slot.startswith("tx"):
            return True
        return False
    except Exception:
        # Inconclusive — assume light so we don't hide text on a white deck.
        return False


def _set_tf_text(tf, value: str) -> None:
    """Replace a text-frame's text while keeping the first run's formatting
    (font/size/color). Falls back to tf.text when there are no runs."""
    paras = tf.paragraphs
    if paras and paras[0].runs:
        paras[0].runs[0].text = value
        for r in paras[0].runs[1:]:
            r.text = ""
        for p in paras[1:]:
            for r in p.runs:
                r.text = ""
    else:
        tf.text = value


def _fill_template_cover(slide, title: str, subtitle: str) -> None:
    """Fill a template cover slide's title/subtitle. Handles both literal
    'Title'/'Sub Title' placeholder TEXT (Google-Slides-style exports) and
    real PowerPoint title/subtitle placeholders."""
    title_done = sub_done = False
    for sh in slide.shapes:
        if not sh.has_text_frame:
            continue
        norm = " ".join(sh.text_frame.text.split()).lower()
        if norm in ("title", "{{title}}", "[title]", "mission title") and title:
            _set_tf_text(sh.text_frame, title); title_done = True
        elif norm in ("sub title", "subtitle", "{{subtitle}}", "[subtitle]") and subtitle:
            _set_tf_text(sh.text_frame, subtitle); sub_done = True
    try:
        from pptx.enum.shapes import PP_PLACEHOLDER
        for ph in slide.placeholders:
            t = ph.placeholder_format.type
            if not title_done and t in (PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE) and title:
                _set_tf_text(ph.text_frame, title); title_done = True
            elif not sub_done and t == PP_PLACEHOLDER.SUBTITLE and subtitle:
                _set_tf_text(ph.text_frame, subtitle); sub_done = True
    except Exception:
        pass


def _draw_popup_mini_profile(slide, p: Dict[str, Any], *, x, y, w, h,
                              accent, dim, light, border) -> None:
    """Draw a thumbnail side-profile of one popup-attack profile inside
    (x, y, w, h) of the slide. Pure shape-based — no images — so it
    survives PowerPoint round-trips cleanly.

    Geometry mirrors utils/popupAttack.ts so the slide thumbnail matches
    the kneeboard card's chart. Reference points: IP / AP / PDP / RP /
    TGT / REC, drawn as small ovals with a single-letter label centred
    in each.
    """
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Pt, Emu

    FT_PER_NM = 6076.115
    INGRESS_DISPLAY_NM = 5.0
    atk = str(p.get("attackType") or "type1")

    def _f(k, default=0.0):
        v = p.get(k)
        try:
            return float(v) if v is not None else float(default)
        except (TypeError, ValueError):
            return float(default)

    t_elev   = _f("targetElevationFt", 100)
    vip_nm   = max(0.0, _f("vipDistanceNm", 8))
    pop_msl  = _f("popupAltitudeFtMsl", 8000)
    pop_ang  = max(1.0, _f("popupAngleDeg", 40))
    dive_ang = max(1.0, _f("diveAngleDeg", 30))
    rel_agl  = _f("releaseAltitudeFtAgl", 2000)
    ing_agl  = _f("ingressAltitudeFtAgl", 500)
    rec_agl  = _f("recoveryAltitudeFtAgl", ing_agl)
    ingress_msl = t_elev + ing_agl
    release_msl = t_elev + rel_agl
    recovery_msl = t_elev + rec_agl

    # Build (along-track NM, alt MSL) waypoints per attack type. Mirrors
    # the JS computePopupAttack in utils/popupAttack.ts — kept short:
    # only the points the chart needs (IP, AP, PDP/RP/TGT/REC as relevant).
    pts: List[tuple] = []  # (label, dist_nm, alt_msl)
    pts.append(("IP", 0.0, ingress_msl))
    ap_dist = INGRESS_DISPLAY_NM
    pts.append(("AP", ap_dist, ingress_msl))

    if atk == "laydown":
        tgt_dist = ap_dist + vip_nm
        pts.append(("RP",  tgt_dist, release_msl))
        pts.append(("TGT", tgt_dist, t_elev))
        pts.append(("REC", tgt_dist + 1.5, recovery_msl))
    elif atk == "loft":
        climb_v = pop_msl - ingress_msl
        climb_h_nm = max(0.0, (climb_v / max(1e-3, math.tan(math.radians(pop_ang)))) / FT_PER_NM)
        rp_dist = ap_dist + climb_h_nm
        pts.append(("RP", rp_dist, pop_msl))
        tgt_dist = rp_dist + max(0.5, vip_nm * 0.4)
        pts.append(("TGT", tgt_dist, t_elev))
        pts.append(("REC", tgt_dist + 1.5, recovery_msl))
    elif atk == "dive":
        dive_v = ingress_msl - release_msl
        dive_h_nm = max(0.0, (dive_v / max(1e-3, math.tan(math.radians(dive_ang)))) / FT_PER_NM)
        rp_dist = ap_dist + dive_h_nm
        pts.append(("RP", rp_dist, release_msl))
        tgt_dist = rp_dist + 0.5
        pts.append(("TGT", tgt_dist, t_elev))
        pts.append(("REC", tgt_dist + 1.5, recovery_msl))
    else:
        # type1/2/3 popup — same math
        climb_v = pop_msl - ingress_msl
        climb_h_nm = max(0.0, (climb_v / max(1e-3, math.tan(math.radians(pop_ang)))) / FT_PER_NM)
        pdp_dist = ap_dist + climb_h_nm
        pts.append(("PDP", pdp_dist, pop_msl))
        dive_v = pop_msl - release_msl
        dive_h_nm = max(0.0, (dive_v / max(1e-3, math.tan(math.radians(dive_ang)))) / FT_PER_NM)
        rp_dist = pdp_dist + dive_h_nm
        pts.append(("RP", rp_dist, release_msl))
        tgt_dist = rp_dist + 0.5
        pts.append(("TGT", tgt_dist, t_elev))
        pts.append(("REC", tgt_dist + 1.5, recovery_msl))

    # Scale into the chart box. Leave a 2 px padding margin at the edges.
    x0, y0, ww, hh = int(x), int(y), int(w), int(h)
    pad = Pt(3)
    xmin, xmax = 0.0, max(pt[1] for pt in pts) or 1.0
    ymin = min(min(pt[2] for pt in pts), t_elev)
    ymax = max(pt[2] for pt in pts)
    ymax = max(ymax, ymin + 1.0)  # avoid divide-by-zero on degenerate profiles
    inner_w = ww - 2 * int(pad)
    inner_h = hh - 2 * int(pad)

    def xy(d_nm, alt_msl):
        u = (d_nm - xmin) / (xmax - xmin) if xmax > xmin else 0
        v = 1 - (alt_msl - ymin) / (ymax - ymin) if ymax > ymin else 1
        return x0 + int(pad) + int(u * inner_w), y0 + int(pad) + int(v * inner_h)

    # Chart border (subtle, for visual containment).
    box = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x0, y0, ww, hh)
    box.fill.background()  # transparent fill
    box.line.color.rgb = border; box.line.width = Pt(0.5)

    # Ground line (target elevation).
    gx1, gy = xy(xmin, t_elev)
    gx2, _ = xy(xmax, t_elev)
    ground = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, gx1, gy, gx2 - gx1, Emu(6000))
    ground.fill.solid(); ground.fill.fore_color.rgb = dim
    ground.line.fill.background()

    # Trajectory segments — straight lines between non-TGT points.
    traj = [pt for pt in pts if pt[0] != "TGT"]
    line_thick = Emu(8000)
    for a, b in zip(traj, traj[1:]):
        ax, ay = xy(a[1], a[2])
        bx, by = xy(b[1], b[2])
        # Use a rotated thin rectangle as a line segment. Math: position +
        # rotation between (ax, ay) and (bx, by). python-pptx's rotation
        # is in degrees clockwise; centre the rect on the segment midpoint.
        dx, dy = bx - ax, by - ay
        length = max(1, int(math.hypot(dx, dy)))
        angle = math.degrees(math.atan2(dy, dx))
        mx, my = (ax + bx) // 2, (ay + by) // 2
        seg = slide.shapes.add_shape(
            MSO_SHAPE.RECTANGLE, mx - length // 2, my - line_thick // 2,
            length, line_thick,
        )
        seg.fill.solid(); seg.fill.fore_color.rgb = accent
        seg.line.fill.background()
        seg.rotation = angle

    # Markers — small ovals with a 1-letter label.
    dot_r = Pt(4)
    for label, d_nm, alt_msl in pts:
        cx, cy = xy(d_nm, alt_msl)
        dot = slide.shapes.add_shape(
            MSO_SHAPE.OVAL, cx - int(dot_r), cy - int(dot_r),
            int(dot_r * 2), int(dot_r * 2),
        )
        dot.fill.solid(); dot.fill.fore_color.rgb = accent
        dot.line.color.rgb = light; dot.line.width = Pt(0.5)
        # Label letter — first character (IP/AP/PDP/RP/TGT/REC → I/A/P/R/T/R).
        lbl = "T" if label == "TGT" else label[0]
        tx = slide.shapes.add_textbox(
            cx + int(dot_r) + Pt(2), cy - Pt(6),
            Pt(20), Pt(12),
        )
        tf = tx.text_frame; tf.word_wrap = False
        tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
        para = tf.paragraphs[0]
        run = para.add_run(); run.text = lbl
        run.font.size = Pt(7); run.font.bold = True; run.font.color.rgb = light


def _slide_has_content(slide) -> bool:
    """True if a slide carries its own text or picture (master-inherited
    branding doesn't count — it's on every slide)."""
    for sh in slide.shapes:
        if sh.has_text_frame and sh.text_frame.text.strip():
            return True
        if getattr(sh, "shape_type", None) == 13:  # PICTURE
            return True
    return False


def render_wing_brief(brief: Dict[str, Any], base_template_b64: Optional[str] = None,
                      top_margin_in: Optional[float] = None,
                      sections: Optional[List[Dict[str, Any]]] = None,
                      bg_image_b64: Optional[str] = None) -> bytes:
    """Render a WingBrief dict to .pptx bytes.

    base_template_b64: optional base64 of a squadron .pptx. When given,
    the brief is built ON that template — its own slide(s) + theme are
    preserved as the cover/branding and the content slides are appended;
    the built-in cover is dropped. Any failure falls back to the default
    deck so the brief always renders.

    Slide order (Phase 1 — wing brief only):
      1. Cover
      2. Theatre overview
      3. Scenario
      4. Commander's intent
      5. Threats (table)
      6. Force composition (flights table)
      7. Comms (kv list)
      8. Mission flow
      9. Timeline (table)
     10. Notes / special instructions
    """
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN
    from pptx.oxml.ns import qn
    from pptx.util import Inches, Pt
    import base64 as _b64

    # Optional base template (v0.9.79). Build ON the uploaded .pptx so its
    # slides + theme survive; fall back to the default deck on any error.
    use_template = False
    if base_template_b64:
        try:
            _tb = _b64.b64decode(base_template_b64.split(",", 1)[-1])
            prs = Presentation(io.BytesIO(_tb))
            use_template = True
        except Exception:
            prs = Presentation()
    else:
        prs = Presentation()
    if not use_template:
        prs.slide_width = Inches(13.333)   # 16:9
        prs.slide_height = Inches(7.5)

    # Image template (v1.19.86) — a PNG/JPEG used as the full-bleed
    # background behind every slide (squadron backdrop/letterhead) for
    # users who don't have a .pptx. Mutually exclusive with a .pptx base
    # template. Decoded once; applied at the end after the deck is built.
    bg_img_bytes = None
    if bg_image_b64 and not use_template:
        try:
            bg_img_bytes = _b64.b64decode(bg_image_b64.split(",", 1)[-1])
        except Exception:
            bg_img_bytes = None

    # How many slides the template already had — its branding cover(s).
    n_template_slides = len(prs.slides._sldIdLst)

    # Blank layout — custom templates may not have the standard 7-layout
    # set, so prefer a placeholder-free layout and fall back gracefully.
    def _pick_blank_layout():
        for _lay in prs.slide_layouts:
            try:
                if len(_lay.placeholders) == 0:
                    return _lay
            except Exception:
                continue
        try:
            return prs.slide_layouts[6]
        except Exception:
            return prs.slide_layouts[0]
    BLANK = _pick_blank_layout()

    # Palette (v0.9.80). Default = dark (built-in deck). When building on a
    # user template we DON'T paint our own background — the template's
    # master branding shows through — so the text palette must match the
    # template's background brightness, or text vanishes (e.g. light grey
    # on a white master). Auto-detect dark vs light from the master bg.
    # v1.19.141 — Template theme. When we own the deck (no user .pptx / image
    # backdrop) the selected theme drives dark/light, the palette, fonts,
    # imagery treatment and motif. On a user template we leave their branding
    # alone. Unknown / missing id -> the default (vanguard, satellite imagery).
    from services.brief_themes import get_theme
    from services import brief_flow, brief_trim
    # Short deck (v1.19.182): everything below draws the trimmed brief.
    brief = brief_trim.apply(brief)
    _short = brief_trim.is_short(brief)
    # For the covers: a Short deck's flight rows can stand for several flights.
    _n_flights = brief.get("flight_count") or len(brief.get("flights") or [])
    _theme = get_theme(brief.get("theme"))
    _own_deck = (not use_template) and (not bg_img_bytes)

    dark = True if not use_template else _master_bg_is_dark(prs)
    if _own_deck:
        dark = bool(_theme["dark"])
    # Image template: pick text palette from the backdrop's luminance so
    # text reads on it (light text on a dark backdrop, dark text on light).
    if bg_img_bytes:
        dark = _image_is_dark(bg_img_bytes)
    if dark:
        # v1.19.139 — warmer, near-black palette matching the satellite-AO
        # redesign (amber accent, cool-charcoal ground) so the flat data
        # slides and the imagery slides read as one deck.
        BG = RGBColor(0x12, 0x15, 0x1A)
        LIGHT = RGBColor(0xD3, 0xD7, 0xDB)
        BRIGHT = RGBColor(0xFF, 0xFF, 0xFF)
        ACCENT = RGBColor(0xD9, 0x8A, 0x3A)
        DIM = RGBColor(0x8A, 0x90, 0x98)
        BORDER = RGBColor(0x2C, 0x33, 0x3C)
        TABLE_HEADER_BG = RGBColor(0x1C, 0x22, 0x2A)
        CELL_BG = RGBColor(0x0F, 0x12, 0x16)
    else:
        # Light template — dark text, light table panels, a strong dark
        # amber accent that reads on white.
        BG = RGBColor(0xFF, 0xFF, 0xFF)
        LIGHT = RGBColor(0x1A, 0x1A, 0x1A)
        BRIGHT = RGBColor(0x00, 0x00, 0x00)
        ACCENT = RGBColor(0xB8, 0x74, 0x0C)
        DIM = RGBColor(0x55, 0x55, 0x55)
        BORDER = RGBColor(0x99, 0x99, 0x99)
        TABLE_HEADER_BG = RGBColor(0xD8, 0xD8, 0xD8)
        CELL_BG = RGBColor(0xF3, 0xF3, 0xF3)

    # v1.19.59 — squadron palette override. brief.theme_colors is a
    # {role: "#RRGGBB"} map; each role replaces the auto-default. Falls
    # through to the auto-dark / auto-light values when a role is missing
    # or its value can't be parsed. Tolerant of "#RGB" / "RRGGBB" / leading
    # "#" or not — anything Python's int(hex, 16) chokes on stays default.
    def _hex_to_rgb(h):
        try:
            s = str(h).strip().lstrip("#")
            if len(s) == 3:
                s = "".join(c + c for c in s)
            if len(s) != 6:
                return None
            return RGBColor(int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except Exception:
            return None

    def _hex_tuple(h, default=(13, 15, 18)):
        try:
            s = str(h).strip().lstrip("#")
            if len(s) == 3:
                s = "".join(c + c for c in s)
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except Exception:
            return default

    # Apply the selected theme's palette when we own the deck. Font faces and
    # the theme flags come along too. brief.theme_colors (a per-brief squadron
    # override) still wins on top of this, below.
    DISPLAY_F, BODY_F, MONO_F, LABEL_F = "Oswald", "Barlow", "Consolas", "Barlow Semi Condensed"
    if _own_deck:
        _pal = _theme["palette"]
        for role, var in (("bg", "BG"), ("text", "LIGHT"), ("bright", "BRIGHT"),
                          ("accent", "ACCENT"), ("dim", "DIM"), ("border", "BORDER"),
                          ("header_bg", "TABLE_HEADER_BG"), ("cell_bg", "CELL_BG")):
            rgb = _hex_to_rgb(_pal.get(role))
            if rgb is None:
                continue
            if var == "BG": BG = rgb
            elif var == "LIGHT": LIGHT = rgb
            elif var == "BRIGHT": BRIGHT = rgb
            elif var == "ACCENT": ACCENT = rgb
            elif var == "DIM": DIM = rgb
            elif var == "BORDER": BORDER = rgb
            elif var == "TABLE_HEADER_BG": TABLE_HEADER_BG = rgb
            elif var == "CELL_BG": CELL_BG = rgb
        _f = _theme["fonts"]
        DISPLAY_F = _f.get("display") or DISPLAY_F
        BODY_F = _f.get("body") or BODY_F
        MONO_F = _f.get("mono") or MONO_F
        LABEL_F = _f.get("label") or LABEL_F

    theme_overrides = brief.get("theme_colors") or {}
    if isinstance(theme_overrides, dict) and theme_overrides:
        for role, target_var in (
            ("bg", "BG"), ("text", "LIGHT"), ("bright", "BRIGHT"),
            ("accent", "ACCENT"), ("dim", "DIM"), ("border", "BORDER"),
            ("header_bg", "TABLE_HEADER_BG"), ("cell_bg", "CELL_BG"),
        ):
            v = theme_overrides.get(role)
            if not v:
                continue
            rgb = _hex_to_rgb(v)
            if rgb is None:
                continue
            # Assigning into the local scope so the rest of the renderer
            # picks up the overridden palette transparently. Python's
            # scoping lets us reassign these bindings here.
            if target_var == "BG": BG = rgb
            elif target_var == "LIGHT": LIGHT = rgb
            elif target_var == "BRIGHT": BRIGHT = rgb
            elif target_var == "ACCENT": ACCENT = rgb
            elif target_var == "DIM": DIM = rgb
            elif target_var == "BORDER": BORDER = rgb
            elif target_var == "TABLE_HEADER_BG": TABLE_HEADER_BG = rgb
            elif target_var == "CELL_BG": CELL_BG = rgb

    # Content top inset (v0.9.81) — only when building on a template, so
    # section headers + content drop below the template's branded header
    # band / logos instead of colliding with them. Caller-tunable (clamped
    # 0-4"); default 1.2".
    if use_template:
        _top = 1.2 if top_margin_in is None else max(0.0, min(float(top_margin_in), 4.0))
    elif bg_img_bytes and top_margin_in is not None:
        # Image backdrops can also carry a header band the user wants to
        # clear — honour the margin when set, but default to 0 (no band).
        _top = max(0.0, min(float(top_margin_in), 4.0))
    else:
        _top = 0.0
    _MY = Inches(_top)

    # Speaker-notes injection (v1.19.x BYOK extra) — applied at the end of
    # the function via _apply_speaker_notes(), which walks the freshly-added
    # slides and matches each slide's section header against the keys in
    # `speaker_notes`. Indirect identification keeps this completely
    # decoupled from where slides are created — adding a new slide doesn't
    # break this; only changing a section-header title does.
    speaker_notes_map = brief.get("speaker_notes") or {}

    # Paginated-table budgets (v0.9.83). When a template top-margin pushes
    # content down, shrink the per-page row counts + table height so tables
    # keep a ~0.5" bottom margin instead of running off the slide. Default
    # deck (no margin) keeps its existing, tuned counts.
    if _top > 0:
        _tbl_h_in = max(2.6, 7.5 - (1.4 + _top) - 0.5)
        _flights_per_slide = max(4, int((_tbl_h_in - 0.4) / 0.46))
    else:
        _tbl_h_in = 5.5
        _flights_per_slide = 12

    # ---------- helpers ---------------------------------------------------

    def _apply_bg(slide):
        # On a user template OR an image backdrop, don't paint our own
        # solid rectangle — the template master / the full-bleed image is
        # the background instead.
        if use_template or bg_img_bytes:
            return
        rect = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height)
        rect.fill.solid(); rect.fill.fore_color.rgb = BG
        rect.line.fill.background()
        spTree = rect._element.getparent()
        spTree.remove(rect._element)
        spTree.insert(2, rect._element)
        # Theme background texture (paper, chart, carbon…) on non-imagery
        # themes — imagery themes cover it, so skip there.
        if _texture_bytes and not _theme["imagery"]:
            try:
                slide.shapes.add_picture(io.BytesIO(_texture_bytes), 0, 0,
                                         width=prs.slide_width, height=prs.slide_height)
            except Exception:
                pass
        _place_overlay(slide)

    # v1.19.141 — theme motif (texture + transparent overlay) and imagery tint.
    _scrim_rgb = _hex_tuple(_theme["palette"].get("bg")) if _own_deck else (13, 15, 18)
    _tint = _theme.get("tint") if _own_deck else None
    _texture_bytes = _load_theme_asset(_theme["bg_texture"]) if _own_deck else None
    _overlay_bytes = _load_theme_asset(_theme["overlay"]) if _own_deck else None

    def _place_overlay(slide):
        if not _overlay_bytes:
            return
        try:
            slide.shapes.add_picture(io.BytesIO(_overlay_bytes), 0, 0,
                                     width=prs.slide_width, height=prs.slide_height)
        except Exception:
            pass

    # v1.19.139 — Satellite AO backgrounds. Active only when we own the deck and
    # the selected theme uses imagery and the mission gave us an operating-area
    # centre. A slide that wants imagery calls _ao_bg() right after _apply_bg():
    # it fetches the composite once (cached), tones it per the theme tint, bakes
    # a scrim toward the theme bg so text stays legible, inserts it full-bleed
    # and lays the theme overlay on top. False -> the slide keeps its themed
    # solid/texture background, so nothing renders worse than before.
    _ao = brief.get("ao_center") if isinstance(brief.get("ao_center"), dict) else None
    _ao_own_bg = _own_deck and bool(_theme["imagery"])
    _ao_cache: Dict[tuple, Any] = {}

    def _ao_bg(slide, gradient, *, span_scale=1.0, zoom=None):
        if not (_ao_own_bg and _ao):
            return False
        try:
            lat = float(_ao.get("lat")); lon = float(_ao.get("lon"))
            span = float(_ao.get("span_km") or 160.0) * span_scale
        except (TypeError, ValueError):
            return False
        key = (round(lat, 4), round(lon, 4), round(span, 1), gradient, zoom)
        png = _ao_cache.get(key, False)
        if png is False:
            try:
                from services import ao_imagery
                png = ao_imagery.fetch_ao_image(
                    lat, lon, span, 1280, 720, gradient=gradient, zoom=zoom,
                    tint=_tint, scrim=_scrim_rgb)
            except Exception:
                png = None
            _ao_cache[key] = png
        if not png:
            return False
        try:
            slide.shapes.add_picture(io.BytesIO(png), 0, 0,
                                     width=prs.slide_width, height=prs.slide_height)
            _place_overlay(slide)
            return True
        except Exception:
            return False

    def _txt(slide, x, y, w, h, text, *, size=18, bold=False, color=LIGHT,
             align_center=False, italic=False, font=None, shift=True,
             line_spacing=None):
        if font is None:
            font = BODY_F
        # Shift content down by the template inset; trim height so a tall
        # body box doesn't run off the bottom edge. shift=False opts a box
        # out of the inset (used by the imagery slides, which own their own
        # absolute layout).
        oy = _MY if shift else 0
        tx = slide.shapes.add_textbox(x, y + oy, w, max(h - oy, Inches(0.4)))
        tf = tx.text_frame
        tf.word_wrap = True
        # Multi-paragraph support — split body text on \n into separate paragraphs.
        lines = text.split("\n") if text else [""]
        for i, line in enumerate(lines):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            if align_center:
                p.alignment = PP_ALIGN.CENTER
            if line_spacing is not None:
                p.line_spacing = line_spacing
            r = p.add_run()
            r.text = line
            r.font.size = Pt(size)
            r.font.bold = bold
            r.font.italic = italic
            r.font.color.rgb = color
            r.font.name = font
        return tf

    _classic_headers = bool(_own_deck and _theme.get("classic_headers"))

    def _slide_header(slide, label):
        """Top-of-slide section title, styled per theme archetype (v1.19.146)
        so every data slide's header carries the theme's identity, not just its
        palette. Classic keeps the original full-width accent underline."""
        def _rule(x, y, w, h, color):
            r = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y + _MY, w, h)
            r.fill.solid(); r.fill.fore_color.rgb = color; r.line.fill.background()

        if _classic_headers:
            _txt(slide, Inches(0.6), Inches(0.4), Inches(12), Inches(0.6),
                 label, size=24, bold=True, color=ACCENT, font=DISPLAY_F)
            _rule(Inches(0.6), Inches(1.05), Inches(12.1), Inches(0.04), ACCENT)
            return

        kind = _theme["cover"] if _own_deck else "standard"
        if kind == "dossier":
            _txt(slide, Inches(0.5), Inches(0.42), Inches(12), Inches(0.6),
                 label, size=24, bold=True, color=ACCENT, font=DISPLAY_F)
            _rule(Inches(0.5), Inches(1.02), Inches(12.33), Inches(0.02), LIGHT)
        elif kind == "chart":
            _txt(slide, Inches(0.5), Inches(0.5), Inches(9), Inches(0.4),
                 "SECTION · " + label, size=14, color=ACCENT, font=MONO_F)
            _txt(slide, Inches(0.5), Inches(0.8), Inches(12), Inches(0.55),
                 label, size=26, bold=True, color=BRIGHT, font=DISPLAY_F)
        elif kind == "editorial":
            _rule(Inches(0.5), Inches(0.5), Inches(12.33), Inches(0.02), LIGHT)
            _txt(slide, Inches(0.5), Inches(0.62), Inches(12), Inches(0.7),
                 label, size=30, bold=True, color=BRIGHT, font=DISPLAY_F)
            _rule(Inches(0.5), Inches(1.2), Inches(1.6), Inches(0.02), ACCENT)
        elif kind == "swiss":
            _rule(Inches(0.62), Inches(0.46), Inches(0.35), Inches(0.35), ACCENT)
            _txt(slide, Inches(1.15), Inches(0.48), Inches(12), Inches(0.6),
                 label, size=30, bold=True, color=BRIGHT, font=DISPLAY_F)
        elif kind == "terminal":
            _txt(slide, Inches(0.5), Inches(0.52), Inches(12), Inches(0.6),
                 "> " + label, size=26, bold=True, color=ACCENT, font=DISPLAY_F)
        else:  # imagery / panel / standard
            _rule(Inches(0.62), Inches(0.46), Inches(0.55), Inches(0.05), ACCENT)
            _txt(slide, Inches(0.6), Inches(0.6), Inches(12), Inches(0.7),
                 label, size=26, bold=True, color=BRIGHT, font=DISPLAY_F)

    def _img_header(slide, eyebrow, title):
        """Header for an imagery slide: small amber eyebrow + big Oswald title.

        Uses shift=False — imagery slides own an absolute layout over the
        full-bleed background rather than living under the template inset.
        """
        _txt(slide, Inches(0.6), Inches(0.5), Inches(11.5), Inches(0.4),
             eyebrow.upper(), size=14, bold=True, color=ACCENT,
             font=LABEL_F, shift=False)
        _txt(slide, Inches(0.57), Inches(0.85), Inches(11.5), Inches(0.85),
             title, size=32, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)

    def _chip(slide, x, y, w, text, *, mono=False):
        """A small translucent-looking fact chip for imagery slides."""
        h = Inches(0.42)
        box = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
        box.fill.solid(); box.fill.fore_color.rgb = CELL_BG
        box.line.color.rgb = BORDER; box.line.width = Pt(0.75)
        tf = box.text_frame; tf.word_wrap = True
        tf.margin_left = Inches(0.1); tf.margin_right = Inches(0.08)
        tf.margin_top = Inches(0.03); tf.margin_bottom = Inches(0.03)
        p = tf.paragraphs[0]
        r = p.add_run(); r.text = text
        r.font.size = Pt(12.5); r.font.color.rgb = LIGHT
        r.font.name = MONO_F if mono else LABEL_F
        return box

    def _table(slide, x, y, w, h, headers, rows, col_widths=None):
        ncols = len(headers)
        nrows = len(rows) + 1  # +1 for header row
        shape = slide.shapes.add_table(nrows, ncols, x, y + _MY, w, h)
        table = shape.table
        # Column widths
        if col_widths:
            for i, cw in enumerate(col_widths):
                table.columns[i].width = cw

        # Header row
        for ci, header in enumerate(headers):
            cell = table.cell(0, ci)
            cell.fill.solid(); cell.fill.fore_color.rgb = TABLE_HEADER_BG
            cell.text = header
            for p in cell.text_frame.paragraphs:
                for r in p.runs:
                    r.font.bold = True
                    r.font.color.rgb = ACCENT
                    r.font.size = Pt(13)
                    r.font.name = LABEL_F

        # Body rows
        for ri, row in enumerate(rows, start=1):
            for ci, val in enumerate(row):
                cell = table.cell(ri, ci)
                cell.fill.solid(); cell.fill.fore_color.rgb = CELL_BG
                cell.text = str(val) if val is not None else ""
                for p in cell.text_frame.paragraphs:
                    for r in p.runs:
                        r.font.color.rgb = LIGHT
                        r.font.size = Pt(12)
                        r.font.name = BODY_F
                    if not p.runs:
                        # An empty cell is 18 pt unless told otherwise, and
                        # PowerPoint grows the whole row to hold it: a blank
                        # TACAN column pushed the last flight off the slide.
                        p._p.get_or_add_endParaRPr().set("sz", "1200")
        return table

    # ---------- Slide 1: Cover -------------------------------------------
    # Layout (16:9, 13.333" × 7.5"):
    #   * Optional cover hero image — fills upper ~45% of slide as
    #     full-width banner. Title and metadata float below.
    #   * Without cover image: top half is a solid accent bar with a
    #     "WING BRIEF" eyebrow; the layout still feels intentional.
    #   * Mission name centred, dramatic 56pt bold, in the lower band.
    #   * Theater · Date · Time line below the title in the accent colour.
    #   * Optional squadron logo overlays top-right regardless of layout.
    #   * Bottom accent bar with a subtle "BRIEF · v1" eyebrow on the
    #     right and a left/right pair of vertical accent ticks.
    import base64

    s = prs.slides.add_slide(BLANK); _apply_bg(s)

    # Helper: decode a base64 image (with optional data: prefix) into a
    # BytesIO stream, or None if invalid. Used for both the cover hero
    # and the squadron logo.
    def _decode_image(b64: str):
        b = (b64 or "").strip()
        if not b:
            return None
        try:
            if "," in b and b.lstrip().startswith("data:"):
                b = b.split(",", 1)[1]
            return io.BytesIO(base64.b64decode(b, validate=False))
        except Exception:
            return None

    cover_img = _decode_image(brief.get("cover_image_base64") or "")
    HERO_HEIGHT = Inches(3.6)  # upper 48% of the slide

    # v1.19.144 — bespoke per-theme cover. Each theme names a cover archetype
    # (theme["cover"]); the builder for it uses the theme's own palette + fonts
    # + motif, so one builder skins every theme that shares the archetype. A
    # custom hero image or a user .pptx template keep their prior behaviour.
    def _rect(x, y, w, h, fill=None, line=None, lw=0.75, rot=0):
        sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
        if fill is None:
            sh.fill.background()
        else:
            sh.fill.solid(); sh.fill.fore_color.rgb = fill
        if line is None:
            sh.line.fill.background()
        else:
            sh.line.color.rgb = line; sh.line.width = Pt(lw)
        if rot:
            sh.rotation = rot
        return sh

    _inset_cache: Dict[float, Any] = {}

    def _ao_inset(span_scale=1.0):
        """Tinted AO imagery (no scrim) for a framed inset, or None."""
        if not (_own_deck and _ao):
            return None
        key = round(span_scale, 2)
        if key in _inset_cache:
            return _inset_cache[key]
        png = None
        try:
            from services import ao_imagery
            png = ao_imagery.fetch_ao_image(
                float(_ao["lat"]), float(_ao["lon"]),
                float(_ao.get("span_km") or 300) * span_scale, 1280, 1000,
                tint=_tint, brightness=(1.0 if _tint else 0.95),
                saturate=(1.0 if _tint else 0.7))
        except Exception:
            png = None
        _inset_cache[key] = png
        return png

    def _place_inset(png, x, y, w, h, border=None, lw=2.0, rot=0):
        frame = _rect(x, y, w, h, fill=BG, line=border, lw=lw, rot=rot)
        if png:
            try:
                pic = s.shapes.add_picture(io.BytesIO(png), x + Inches(0.03),
                                           y + Inches(0.03), width=w - Inches(0.06),
                                           height=h - Inches(0.06))
                if rot:
                    pic.rotation = rot
            except Exception:
                pass
        return frame

    def _meta_pairs():
        m = [("THEATER", brief["theater"]), ("DATE", _cover_date(brief["date"])),
             ("TAKEOFF", brief["time_zulu"])]
        n = _n_flights
        if n:
            m.append(("PACKAGE", f"{n} flight{'' if n == 1 else 's'}"))
        return m

    def _meta_row(y, x0=Inches(0.62), step=Inches(2.75), kc=DIM):
        mx = x0
        for k, v in _meta_pairs():
            _txt(s, mx, y, Inches(2.6), Inches(0.3), k, size=11, bold=True,
                 color=kc, font=LABEL_F, shift=False)
            _txt(s, mx, y + Inches(0.24), Inches(2.6), Inches(0.45), str(v),
                 size=17, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)
            mx += step

    def _accent_bottom():
        _rect(0, prs.slide_height - Inches(0.06), prs.slide_width, Inches(0.06), fill=ACCENT)

    def _tag(x, y, text="WING BRIEF"):
        chip = _rect(x, y, Inches(1.85), Inches(0.42), fill=ACCENT)
        tf = chip.text_frame; tf.margin_top = Inches(0.02); tf.margin_bottom = Inches(0.02)
        p = tf.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
        r = p.add_run(); r.text = text; r.font.size = Pt(14); r.font.bold = True
        r.font.name = LABEL_F; r.font.color.rgb = BG

    def _cover_imagery():
        _ao_bg(s, "bottom")
        _tag(Inches(0.62), Inches(4.05))
        _txt(s, Inches(0.57), Inches(4.7), Inches(11.8), Inches(1.5),
             brief["mission_name"], size=54, bold=True, color=BRIGHT,
             font=DISPLAY_F, shift=False)
        _meta_row(Inches(6.62))
        _accent_bottom()

    def _cover_panel():
        png = _ao_inset(1.0)
        _place_inset(png, Inches(7.0), Inches(1.0), Inches(5.83), Inches(5.5),
                     border=BRIGHT, lw=2)
        _tag(Inches(0.6), Inches(1.35))
        _txt(s, Inches(0.57), Inches(2.0), Inches(6.2), Inches(2.0),
             brief["mission_name"], size=44, bold=True, color=BRIGHT,
             font=DISPLAY_F, shift=False)
        _txt(s, Inches(0.62), Inches(4.35), Inches(6), Inches(0.4),
             brief["theater"], size=18, color=DIM, font=BODY_F, shift=False)
        _meta_row(Inches(5.5), x0=Inches(0.62), step=Inches(1.5))
        _accent_bottom()

    def _cover_dossier():
        _txt(s, Inches(0.6), Inches(0.5), Inches(8), Inches(0.4),
             f"FILE No. {brief['theater'][:6].upper()}-{_cover_date(brief['date']).replace(' ','')}  ·  COPY 3 OF 12",
             size=13, color=DIM, font=MONO_F, shift=False)
        _rect(Inches(0.6), Inches(0.86), Inches(12.1), Inches(0.025), fill=LIGHT)
        # Stamp (rotated)
        stamp = _rect(Inches(9.6), Inches(0.95), Inches(2.7), Inches(0.62),
                      line=ACCENT, lw=3, rot=352)
        _txt(s, Inches(9.6), Inches(1.02), Inches(2.7), Inches(0.5), "TOP SECRET",
             size=22, bold=True, color=ACCENT, font=DISPLAY_F, align_center=True, shift=False)
        _txt(s, Inches(0.58), Inches(1.5), Inches(7.6), Inches(2.4),
             brief["mission_name"], size=48, bold=True, color=BRIGHT,
             font=DISPLAY_F, shift=False)
        _txt(s, Inches(0.62), Inches(3.85), Inches(6), Inches(2.0),
             f"THEATER: {brief['theater']}\nDATE-TIME: {_cover_date(brief['date'])} · {brief['time_zulu']}\n"
             f"PACKAGE: {_n_flights} flights\nPREPARED BY: S-2 / VMFA-224(AW)",
             size=17, color=LIGHT, font=BODY_F, line_spacing=1.3, shift=False)
        # Taped recon photo (rotated)
        png = _ao_inset(0.9)
        _place_inset(png, Inches(8.7), Inches(3.4), Inches(3.9), Inches(2.6),
                     border=BRIGHT, lw=8, rot=3)
        _rect(Inches(0.6), prs.slide_height - Inches(0.55), Inches(12.1), Inches(0.025), fill=LIGHT)
        _txt(s, Inches(0.6), prs.slide_height - Inches(0.5), Inches(12), Inches(0.3),
             "HANDLE VIA SPECIAL ACCESS CHANNELS ONLY — FICTION / TRAINING USE",
             size=12, color=DIM, font=MONO_F, shift=False)

    def _cover_chart():
        _txt(s, Inches(0.6), Inches(0.5), Inches(9), Inches(0.4),
             "CHART · WING BRIEF · CVW-17", size=15, color=ACCENT, font=MONO_F, shift=False)
        # Compass rose
        comp = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(11.4), Inches(0.55),
                                  Inches(1.1), Inches(1.1))
        comp.fill.background(); comp.line.color.rgb = BORDER; comp.line.width = Pt(1.5)
        _txt(s, Inches(0.56), Inches(1.35), Inches(11), Inches(2.6),
             brief["mission_name"], size=58, bold=True, color=BRIGHT,
             font=DISPLAY_F, shift=False)
        _txt(s, Inches(0.62), Inches(4.6), Inches(7), Inches(1.4),
             f"THEATER · {brief['theater']}\nDTG · {_cover_date(brief['date'])} · {brief['time_zulu']}\n"
             f"PACKAGE · {_n_flights} FLIGHTS",
             size=16, color=LIGHT, font=MONO_F, line_spacing=1.4, shift=False)
        png = _ao_inset(0.85)
        _place_inset(png, Inches(8.9), Inches(4.5), Inches(3.9), Inches(2.3),
                     border=BORDER, lw=2)
        _txt(s, Inches(8.9), prs.slide_height - Inches(0.5), Inches(4), Inches(0.3),
             "SCALE 1:250,000 · SHEET NS-07", size=12, color=DIM, font=MONO_F, shift=False)

    def _cover_editorial():
        _rect(Inches(0.6), Inches(0.6), Inches(12.13), Inches(0.03), fill=LIGHT)
        _txt(s, Inches(0.62), Inches(0.78), Inches(11), Inches(0.4),
             f"The Wing Brief · CVW-17", size=14, bold=True, color=ACCENT,
             font=LABEL_F, shift=False)
        _txt(s, Inches(0.57), Inches(1.4), Inches(7.6), Inches(3.0),
             brief["mission_name"], size=60, bold=True, color=BRIGHT,
             font=DISPLAY_F, line_spacing=0.98, shift=False)
        _txt(s, Inches(0.62), Inches(5.0), Inches(6.6), Inches(0.9),
             f"A carrier air wing surges to hold the line over {brief['theater']}.",
             size=19, color=LIGHT, font=BODY_F, shift=False)
        _rect(Inches(0.62), Inches(6.1), Inches(6.6), Inches(0.02), fill=BORDER)
        _txt(s, Inches(0.62), Inches(6.2), Inches(7), Inches(0.4),
             f"{brief['theater'].upper()} · {_cover_date(brief['date'])} {brief['time_zulu']} · "
             f"{_n_flights} FLIGHTS", size=13, bold=True, color=DIM,
             font=LABEL_F, shift=False)
        png = _ao_inset(1.0)
        if png:
            try:
                s.shapes.add_picture(io.BytesIO(png), Inches(7.9), 0,
                                     width=Inches(5.43), height=prs.slide_height)
            except Exception:
                pass

    def _cover_swiss():
        _rect(Inches(0.6), Inches(0.62), Inches(12.13), Inches(0.05), fill=BRIGHT)
        _rect(Inches(0.62), Inches(1.15), Inches(0.45), Inches(0.45), fill=ACCENT)
        _txt(s, Inches(1.25), Inches(1.22), Inches(8), Inches(0.4),
             "WING BRIEF / CVW-17", size=15, bold=True, color=BRIGHT, font=LABEL_F, shift=False)
        _txt(s, Inches(0.56), Inches(2.2), Inches(12.2), Inches(3.0),
             brief["mission_name"], size=96, bold=True, color=BRIGHT,
             font=DISPLAY_F, line_spacing=0.9, shift=False)
        _rect(Inches(0.6), Inches(6.4), Inches(12.13), Inches(0.03), fill=BRIGHT)
        mx = Inches(0.62)
        for k, v in _meta_pairs():
            _txt(s, mx, Inches(6.55), Inches(3), Inches(0.3), k, size=12, bold=True,
                 color=DIM, font=LABEL_F, shift=False)
            _txt(s, mx, Inches(6.82), Inches(3), Inches(0.5), str(v), size=26, bold=True,
                 color=BRIGHT, font=DISPLAY_F, shift=False)
            mx += Inches(3.1)

    def _cover_terminal():
        # scanline/box overlay already applied by _apply_bg; add prompt + title
        _txt(s, Inches(0.5), Inches(0.5), Inches(12), Inches(0.4),
             "┌─ TACOPS TERMINAL v4.7 ──────────────────── SECURE ─┐",
             size=17, color=ACCENT, font=MONO_F, shift=False)
        _txt(s, Inches(0.6), Inches(1.4), Inches(12), Inches(0.5),
             f"C:\\BRIEF> load {re.sub(r'[^A-Z0-9]+','_',brief['mission_name'].upper())}.brf_",
             size=22, color=ACCENT, font=MONO_F, shift=False)
        _txt(s, Inches(0.56), Inches(2.0), Inches(12.2), Inches(2.6),
             brief["mission_name"].upper(), size=72, bold=True, color=BRIGHT,
             font=DISPLAY_F, line_spacing=0.9, shift=False)
        _txt(s, Inches(0.6), Inches(4.9), Inches(12), Inches(1.8),
             f"> THEATER ...... {brief['theater'].upper()}\n"
             f"> DTG .......... {_cover_date(brief['date'])} {brief['time_zulu']}\n"
             f"> PACKAGE ...... {_n_flights} FLIGHTS // CVW-17\n"
             f"> STATUS ....... ARMED", size=22, color=ACCENT, font=MONO_F,
             line_spacing=1.2, shift=False)

    _COVER_BUILDERS = {
        "imagery": _cover_imagery, "panel": _cover_panel, "dossier": _cover_dossier,
        "chart": _cover_chart, "editorial": _cover_editorial, "swiss": _cover_swiss,
        "terminal": _cover_terminal,
    }

    # Squadron logo — rendered top-right, overlays cover regardless of layout.
    logo_img = _decode_image(brief.get("logo_base64") or "")

    if cover_img:
        # Custom hero image — full-width banner at top, centred title below.
        try:
            s.shapes.add_picture(cover_img, 0, 0, width=prs.slide_width, height=HERO_HEIGHT)
            _rect(0, HERO_HEIGHT - Inches(0.6), prs.slide_width, Inches(0.6), fill=BG)
        except Exception:
            cover_img = None
    if logo_img:
        try:
            s.shapes.add_picture(logo_img, Inches(11.5), Inches(0.3), height=Inches(1.4))
        except Exception:
            pass

    _cover_kind = _theme["cover"] if _own_deck else "standard"
    if not cover_img and _cover_kind in _COVER_BUILDERS:
        _COVER_BUILDERS[_cover_kind]()
    else:
        # Standard/text cover (Classic theme, custom hero, or template).
        eyebrow_y = Inches(0.4) if cover_img else Inches(0.55)
        _txt(s, Inches(0.6), eyebrow_y, Inches(8), Inches(0.5),
             "WING BRIEF", size=14, bold=True, color=ACCENT)
        title_top = HERO_HEIGHT + Inches(0.4) if cover_img else Inches(2.6)
        _txt(s, Inches(0.6), title_top, Inches(12.1), Inches(1.4),
             brief["mission_name"], size=56, bold=True, color=BRIGHT,
             align_center=True, font=DISPLAY_F)
        _txt(s, Inches(0.6), title_top + Inches(1.5), Inches(12.1), Inches(0.5),
             f"{brief['theater'].upper()}   ·   {_cover_date(brief['date'])}   ·   "
             f"TAKEOFF {brief['time_zulu']}", size=18, bold=True, color=ACCENT,
             align_center=True)
        _accent_bottom()

    # ---------- Slide 2: Situation (theatre overview + scenario) ---------
    # v1.19.139 — merged into one "SITUATION" slide over the operating-area
    # satellite (theatre blurb as lead, scenario as body). Kills two thin
    # prose slides and gives the merge real visual weight. Falls back to a
    # flat, unmerged pair of slides when no imagery is available.
    # v1.19.145 — bespoke prose slide per theme archetype (Phase 2). Situation
    # and Commander's Intent share the same shape (eyebrow + title + prose +
    # imagery), so one dispatcher skins both. Same archetypes as the cover.
    # ---------- long text: carried on over as many slides as it needs -----
    # A text box does not grow a second slide; text longer than its box ran
    # off the bottom edge unseen (M2: 173 lines of Situation text, 22 shown).
    # brief_flow works out what fits; these draw it.
    def _flow_box(slide, x, y, w, h, items, *, size, spacing, shift=True,
                  color=None, face=None):
        """A text box of flow lines (brief_flow.Item): headings in the accent
        colour, lined-up sections in the mono face, half-height gaps.
        color / face: a theme that sets its text its own way (the terminal's
        green fixed-width) names them here."""
        oy = _MY if shift else 0
        tx = slide.shapes.add_textbox(Inches(x), Inches(y) + oy, Inches(w), Inches(max(h, 0.4)))
        tf = tx.text_frame
        tf.word_wrap = True
        for i, (kind_, line, *hang) in enumerate(items or [("p", "")]):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.line_spacing = spacing
            if hang:
                # Wrapped lines of a list entry or table row start in from
                # the margin; a tab in the row goes to the same place.
                inset = str(int(Pt(hang[0] * (size - 1 if kind_ == "m" else size))))
                ppr = p._p.get_or_add_pPr()
                ppr.set("marL", inset); ppr.set("indent", "-" + inset)
                if "\t" in line:
                    tabs = ppr.makeelement(qn("a:tabLst"), {})
                    tabs.append(tabs.makeelement(qn("a:tab"), {"pos": inset, "algn": "l"}))
                    ppr.append(tabs)
            r = p.add_run()
            f = r.font
            if kind_ == "blank":
                r.text = " "
                f.size = Pt(size * 0.5); f.name = BODY_F
            elif kind_ == "h":
                r.text = line
                f.size = Pt(size); f.bold = True
                f.color.rgb = ACCENT; f.name = face or LABEL_F
            elif kind_ == "m":
                r.text = line
                f.size = Pt(size - 1)
                f.color.rgb = color or LIGHT; f.name = face or MONO_F
            else:
                r.text = line
                f.size = Pt(size)
                f.color.rgb = color or LIGHT; f.name = face or BODY_F
        return tf

    # The text box of a full-width text slide under a standard header.
    _flow_wide = (12.1, max(1.0, 5.65 - _top), 1.0)

    def _text_slides(label, body, sizes):
        """Running text under a standard header: one slide when it fits at
        one of `sizes` (largest first), else "LABEL (1/3)" ... at the
        smallest."""
        nonlocal s
        size, pages = brief_flow.fit(brief_flow.reflow(brief_flow.text_sections(body)), sizes,
                                     _flow_wide, _flow_wide, font=BODY_F)
        n = len(pages)
        for i, page in enumerate(pages, start=1):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            _slide_header(s, label if n == 1 else f"{label} ({i}/{n})")
            _flow_box(s, 0.6, 1.4, _flow_wide[0], _flow_wide[1], page,
                      size=size, spacing=_flow_wide[2])
        return s

    # The text box of the first Situation / Commander's Intent slide, by
    # theme archetype: x, y, width, height (inches), line spacing, and how
    # many points over the base size the archetype sets its text.
    _PROSE_BOX = {
        "imagery":  (0.62, 1.9, 7.6, 5.0, 1.12, 0),
        "panel":    (0.62, 1.9, 6.1, 4.6, 1.18, 0),
        "dossier":  (0.62, 1.85, 6.7, 4.6, 1.35, 1),
        "chart":    (0.62, 1.75, 6.7, 4.7, 1.3, 0),
        "swiss":    (0.6, 3.2, 6.6, 3.4, 1.4, 1),
        "terminal": (0.6, 1.75, 6.0, 4.6, 1.25, 2),
    }
    _PROSE_COL = (3.65, 4.4, 1.4)          # editorial: one of its two columns

    def _prose_slide(label, eyebrow, title, body, metar=None):
        """The Situation / Commander's Intent slide in the theme's own look
        (v1.19.145), carried on over further slides when the text is longer
        than its box. The first slide keeps the look and ends on a whole
        section where it can; the rest are plain text slides, "LABEL (2/4)".
        Every archetype does: at first only the imagery and standard ones
        did, and the other eight themes still ran off the slide."""
        nonlocal s
        kind = _theme["cover"] if _own_deck else "standard"
        secs = brief_flow.text_sections(body)
        # The slide is titled with this label already: do not print it again
        # as the first heading of the text.
        for sec in secs[:2]:
            if sec["head"] and sec["head"].strip().upper() == label.upper():
                sec["head"] = None
                break
        secs = brief_flow.reflow(secs)
        # The sizes a one-slide text has always had, by its length; a text
        # that does not fit at its size steps down, then carries on.
        base = 16 if len(body) < 460 else (14 if len(body) < 820 else 12)
        face = MONO_F if kind == "terminal" else BODY_F
        pages, cols = [[]], None
        if kind == "editorial":
            # Two even columns when it all fits them, as before; else the
            # columns are filled in turn and the rest carries on.
            size = 13
            cols = brief_flow.two_columns(secs, size, _PROSE_COL, font=face)
            more = []
            if cols is None:
                pages = brief_flow.paginate(secs, size, _PROSE_COL, _flow_wide,
                                            font=face, second=_PROSE_COL) or [[]]
                cols = (pages[0], pages[1] if len(pages) > 1 else [])
                more = pages[2:]
        elif kind in _PROSE_BOX:
            bx, by, bw, bh, bsp, up = _PROSE_BOX[kind]
            size, pages = brief_flow.fit(secs, [z + up for z in (16, 14, 12) if z <= base],
                                         (bw, bh, bsp), _flow_wide, font=face,
                                         squeeze=1 if _short else 0)
            more = pages[1:]
        else:                              # standard / classic, or a squadron template
            kind = "standard"
            bx, by, bw, bh, bsp = 0.6, 1.4, 12.1, max(1.0, 5.8 - _top), 1.0
            size, pages = brief_flow.fit(secs, (16, 14, 12), (bw, bh, bsp), _flow_wide, font=face,
                                         squeeze=1 if _short else 0)
            more = pages[1:]
        n = 1 + len(more)

        def _count(tf, pt, font, *, bold=True, color=None):
            """ "· 1 / n" after the first slide's section line, as a second
            run: the first run stays the bare line that the layout and
            speaker-note passes match on."""
            if n > 1:
                r = tf.paragraphs[0].add_run()
                r.text = f"   \u00b7   1 / {n}"
                r.font.size = Pt(pt); r.font.bold = bold
                r.font.color.rgb = color or ACCENT; r.font.name = font

        def _et():
            tf = _txt(s, Inches(0.6), Inches(0.5), Inches(11.5), Inches(0.4),
                      eyebrow.upper(), size=14, bold=True, color=ACCENT, font=LABEL_F, shift=False)
            _count(tf, 14, LABEL_F)
            _txt(s, Inches(0.57), Inches(0.85), Inches(11.5), Inches(0.85),
                 title, size=32, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)

        def _body(**kw):
            _flow_box(s, bx, by, bw, bh, pages[0], size=size, spacing=bsp, shift=False, **kw)

        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        if kind == "imagery":
            _ao_bg(s, "left")
            _et()
            _body()
            if metar:
                _chip(s, Inches(8.35), Inches(6.35), Inches(4.35), metar, mono=True)
            if n > 1:
                _txt(s, Inches(0.62), Inches(6.93), Inches(7.3), Inches(0.3),
                     "Continues on the next slide" if n == 2
                     else f"Continues on the next {n - 1} slides",
                     size=11, color=DIM, font=LABEL_F, shift=False, italic=True)
            _accent_bottom()
        elif kind == "panel":
            _place_inset(_ao_inset(1.0), Inches(7.0), Inches(1.55), Inches(5.83), Inches(4.7), border=BRIGHT)
            _et()
            _body()
            if metar:
                _chip(s, Inches(0.62), Inches(6.55), Inches(5.6), metar, mono=True)
            _accent_bottom()
        elif kind == "dossier":
            tf = _txt(s, Inches(0.6), Inches(0.5), Inches(8), Inches(0.4), "SECTION · " + label,
                      size=14, color=ACCENT, font=DISPLAY_F, shift=False)
            _count(tf, 14, DISPLAY_F, bold=False)
            _txt(s, Inches(0.57), Inches(0.82), Inches(11), Inches(0.8), title,
                 size=34, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)
            _rect(Inches(0.6), Inches(1.55), Inches(12.1), Inches(0.02), fill=LIGHT)
            _body()
            _place_inset(_ao_inset(0.9), Inches(8.3), Inches(1.9), Inches(4.3), Inches(3.0),
                         border=BRIGHT, lw=8, rot=-2)
            if metar:
                _txt(s, Inches(0.62), Inches(6.6), Inches(11), Inches(0.4), "WX: " + metar,
                     size=15, color=LIGHT, font=BODY_F, shift=False)
        elif kind == "chart":
            tf = _txt(s, Inches(0.6), Inches(0.5), Inches(9), Inches(0.4), "SECTION · " + label,
                      size=14, color=ACCENT, font=MONO_F, shift=False)
            _count(tf, 14, MONO_F, bold=False)
            _txt(s, Inches(0.57), Inches(0.82), Inches(11), Inches(0.8), title,
                 size=34, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)
            _body()
            _place_inset(_ao_inset(0.85), Inches(8.4), Inches(1.7), Inches(4.4), Inches(3.4), border=BORDER)
            if metar:
                _txt(s, Inches(0.62), Inches(6.55), Inches(11), Inches(0.4), "WX · " + metar,
                     size=13, color=ACCENT, font=MONO_F, shift=False)
        elif kind == "editorial":
            _rect(Inches(0.6), Inches(0.6), Inches(12.13), Inches(0.02), fill=LIGHT)
            tf = _txt(s, Inches(0.62), Inches(0.74), Inches(9), Inches(0.4), eyebrow.upper(),
                      size=14, bold=True, color=ACCENT, font=LABEL_F, shift=False)
            _count(tf, 14, LABEL_F)
            _txt(s, Inches(0.57), Inches(1.1), Inches(9), Inches(0.8), title,
                 size=42, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)
            _rect(Inches(0.62), Inches(2.0), Inches(12.13), Inches(0.015), fill=BORDER)
            for cx, col in zip((0.62, 4.45), cols):
                if col:
                    _flow_box(s, cx, 2.2, _PROSE_COL[0], _PROSE_COL[1], col, size=size,
                              spacing=_PROSE_COL[2], shift=False)
            _place_inset(_ao_inset(1.0), Inches(8.4), Inches(2.2), Inches(4.3), Inches(3.9))
        elif kind == "swiss":
            _rect(Inches(0.62), Inches(0.6), Inches(0.4), Inches(0.4), fill=ACCENT)
            # eyebrow, not label.title(): that made it "Commander'S Intent".
            tf = _txt(s, Inches(1.2), Inches(0.66), Inches(8), Inches(0.4), "01 / " + eyebrow,
                      size=15, bold=True, color=BRIGHT, font=LABEL_F, shift=False)
            _count(tf, 15, LABEL_F, color=BRIGHT)
            _txt(s, Inches(0.57), Inches(1.2), Inches(7), Inches(1.6), title,
                 size=48, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False, line_spacing=0.95)
            _rect(Inches(0.6), Inches(3.0), Inches(6.6), Inches(0.02), fill=BRIGHT)
            _body()
            _place_inset(_ao_inset(1.0), Inches(7.4), Inches(0.6), Inches(5.3), Inches(4.6))
        elif kind == "terminal":
            tf = _txt(s, Inches(0.6), Inches(0.5), Inches(12), Inches(0.4), "> " + label.replace(" ", "_"),
                      size=20, color=ACCENT, font=MONO_F, shift=False)
            _count(tf, 20, MONO_F, bold=False)
            _txt(s, Inches(0.56), Inches(0.95), Inches(12), Inches(0.6), title.upper(),
                 size=34, bold=True, color=BRIGHT, font=DISPLAY_F, shift=False)
            _place_inset(_ao_inset(1.0), Inches(7.0), Inches(1.7), Inches(5.6), Inches(3.8), border=ACCENT)
            _body(color=ACCENT, face=MONO_F)
            if metar:
                _txt(s, Inches(0.6), Inches(6.5), Inches(12), Inches(0.4), "> WX: " + metar,
                     size=16, color=ACCENT, font=MONO_F, shift=False)
        else:                              # standard / classic
            _slide_header(s, label if n == 1 else f"{label} (1/{n})")
            _flow_box(s, bx, by, bw, bh, pages[0], size=size, spacing=bsp)
        for i, page in enumerate(more, start=2):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            _slide_header(s, f"{label} ({i}/{n})")
            _flow_box(s, 0.6, 1.4, _flow_wide[0], _flow_wide[1], page,
                      size=size, spacing=_flow_wide[2])
        return s

    _theatre = (brief.get("theatre_overview") or "").strip()
    _scenario = (brief.get("scenario") or "").strip()
    if _theatre or _scenario:
        _body = "\n\n".join([p for p in (_theatre, _scenario) if p])
        _prose_slide("SITUATION", "Situation", "Area of Operations", _body,
                     metar=(brief.get("metar") or "").strip() or None)

    # ---------- Slide 3b: Weather ----------------------------------------
    # A brief always briefs the sky. The wing brief carried no weather at all
    # until v1.19.116; weather_brief states it as consequence (icing, night
    # recovery, instrument approach) rather than a row of raw values.
    _metar = (brief.get("metar") or "").strip()
    if (brief.get("weather_brief") or "").strip() or _metar:
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "WEATHER")
        _body_y = Inches(1.4)
        # METAR line first, in a monospace panel — matches the squadron's
        # hand brief (v1.19.137).
        if _metar:
            panel = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.6),
                                       Inches(1.4) + _MY, Inches(12.1), Inches(0.7))
            panel.fill.solid(); panel.fill.fore_color.rgb = TABLE_HEADER_BG
            panel.line.color.rgb = BORDER; panel.line.width = Pt(0.75)
            tf = panel.text_frame; tf.word_wrap = True
            tf.margin_left = Inches(0.15); tf.margin_top = Inches(0.08)
            r = tf.paragraphs[0].add_run(); r.text = _metar
            r.font.size = Pt(15); r.font.name = MONO_F
            r.font.color.rgb = BRIGHT; r.font.bold = True
            _body_y = Inches(2.35)
        if (brief.get("weather_brief") or "").strip():
            _txt(s, Inches(0.6), _body_y, Inches(12.1),
                 Inches(2.0), brief["weather_brief"], size=16, color=LIGHT)
        # v1.19.139 — WX stat cards so the (clean, map-less) weather slide
        # carries real content instead of a lonely METAR line. Big number +
        # small label, laid across the lower band.
        _wstats = brief.get("weather_stats") or []
        if _wstats:
            # Up to 6 cards (wind/vis/cloud/temp/QNH/contrails). Shrink the big
            # number a touch past 5 so the extra card doesn't clip. (v1.19.152)
            _wstats = _wstats[:6]
            _val_size = 22 if len(_wstats) <= 5 else 18
            gap = Inches(0.25)
            total_w = Inches(12.1)
            card_w = (total_w - gap * (len(_wstats) - 1)) / len(_wstats)
            cy = Inches(4.5)
            cx = Inches(0.6)
            for st in _wstats:
                card = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, cx, cy + _MY,
                                          card_w, Inches(1.4))
                card.fill.solid(); card.fill.fore_color.rgb = CELL_BG
                card.line.color.rgb = BORDER; card.line.width = Pt(0.75)
                _txt(s, cx, cy + Inches(0.18), card_w, Inches(0.4),
                     st.get("label", ""), size=12, bold=True, color=ACCENT,
                     font=LABEL_F, align_center=True)
                _txt(s, cx, cy + Inches(0.6), card_w, Inches(0.7),
                     st.get("value", ""), size=_val_size, bold=True, color=BRIGHT,
                     font=DISPLAY_F, align_center=True)
                cx += card_w + gap

    # ---------- Slide 3c: Control measures (table) -----------------------
    # Bullseye, steerpoints/DMPIs, ROZ / holding areas, tanker tracks — the
    # named reference points the package steers to and deconflicts around,
    # each with DDM lat/lon, MGRS and elevation. (v1.19.137)
    cms = brief.get("control_measures") or []
    if cms:
        # ~14 rows fit at this size; paginate beyond that.
        per_page = 14
        pages = max(1, (len(cms) + per_page - 1) // per_page)
        for pg in range(pages):
            chunk = cms[pg * per_page:(pg + 1) * per_page]
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            title = "CONTROL MEASURES" if pages == 1 else f"CONTROL MEASURES ({pg + 1}/{pages})"
            _slide_header(s, title)
            rows = [[c.get("kind", ""), c.get("name", ""), c.get("ll", ""),
                     c.get("mgrs", ""), c.get("elevation", "")] for c in chunk]
            _table(s, Inches(0.6), Inches(1.4), Inches(12.1), Inches(0.4 + 0.42 * len(rows)),
                   ["TYPE", "NAME", "LAT / LONG (DDM)", "MGRS", "ELEV"], rows,
                   col_widths=[Inches(1.9), Inches(2.7), Inches(3.6), Inches(2.6), Inches(1.3)])

    # ---------- Slide 4: Commander's intent ------------------------------
    # Omitted when empty: a brief should never carry a blank slide
    # or a "go author this" prompt.
    if (brief.get("commanders_intent") or "").strip():
        _prose_slide("COMMANDER'S INTENT", "Commander's Intent", "The Plan",
                     brief["commanders_intent"])

    # ---------- Slide 4b: Route overview map (client-rendered) -----------
    # The lanes the player flights use and the SAMs that reach them
    # (captureOverviewImage). Fitted by the picture's own shape. Optional.
    overview_img = _decode_image(brief.get("route_overview_base64") or "")
    if overview_img:
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "ROUTE OVERVIEW")
        try:
            from PIL import Image
            iw, ih = Image.open(overview_img).size
        except Exception:
            iw, ih = 1210, 570
        overview_img.seek(0)
        avail_w, avail_h = Inches(12.1), Inches(5.7 - _top)
        scale = min(avail_w / iw, avail_h / ih)
        w = int(iw * scale); h = int(ih * scale)
        x = int((prs.slide_width - w) / 2); y = Inches(1.45)
        try:
            s.shapes.add_picture(overview_img, x, y, width=w, height=h)
        except Exception:
            pass

    # ---------- Slide 5: Threats ----------------------------------------
    # Spatially-clustered threat areas, ranked by tier then engagement
    # range. Pilots see "STRATEGIC / TACTICAL / SHORAD / AAA" at a glance
    # before drilling into individual systems. Slide overflows to a
    # second slide automatically when the cluster count exceeds what
    # fits readably (~10 rows at this font size).
    # Tier color hints on the slide — keep palette restrained
    TIER_COLOR = {
        "STRATEGIC": RGBColor(0xFF, 0x55, 0x55),  # red — long-range area defence
        "TACTICAL":  RGBColor(0xFF, 0xA5, 0x00),  # accent orange — medium SAM
        "MIXED":     RGBColor(0xFF, 0xA5, 0x00),  # treat as tactical-leaning
        "SHORAD":    RGBColor(0xFF, 0xD9, 0x66),  # amber — short-range
        "MANPAD":    RGBColor(0xCC, 0xCC, 0x88),  # tan — IR threats
        "AAA":       RGBColor(0xAA, 0xAA, 0xAA),  # neutral grey — gun-only
        "OTHER":     RGBColor(0x88, 0x88, 0x88),  # dim — unrecognised
    }

    def _render_threat_groups(groups):
        """One entry per system, with every site it stands on.
        An entry is as tall as its text, so the entries are paged by height."""
        C_TIER, C_SYS, C_POS, C_WEZ = (0.6, 1.5), (2.15, 3.55), (5.75, 5.1), (10.95, 1.8)
        entries = []
        for g in groups:
            n = len(g["sites"])
            also = [a for a in g["also"] if a != "AAA"] + (
                g["guns"] if g["system"] != "AAA" else [])
            name = " / ".join(g["guns"]) if g["system"] == "AAA" and g["guns"] else g["system"]
            sub = f"{n} site{'' if n == 1 else 's'}"
            if also:
                sub += (" · with " if n == 1 else " · some with ") + ", ".join(also)
            spots = [p[3:] if p.startswith("BE ") else p for p in g["sites"]]
            # The dot stays with the position before it when the line breaks.
            where = ("BE " if any(p.startswith("BE ") for p in g["sites"]) else "") + (
                "\u00a0· ".join(spots))
            h = max(0.27 * brief_flow.wrap_lines(name, 14, C_SYS[1], font=BODY_F, bold=True)
                    + 0.19 * brief_flow.wrap_lines(sub, 10.5, C_SYS[1], font=BODY_F),
                    0.22 * brief_flow.wrap_lines(where, 12, C_POS[1], font=BODY_F)) + 0.16
            entries.append((max(h, 0.6), g, name, sub, where))

        pages, used = [[]], 0.0
        for e in entries:
            room = 7.1 - _top - ((1.7 if len(pages) == 1 else 1.3) + 0.65)
            if pages[-1] and used + e[0] > room:
                pages.append([])
                used = 0.0
            pages[-1].append(e)
            used += e[0]

        n_sites = sum(len(g["sites"]) for g in groups)
        for pg, page in enumerate(pages, start=1):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            _ao_bg(s, "full")
            _slide_header(s, "SURFACE THREATS" if len(pages) == 1
                          else f"SURFACE THREATS ({pg}/{len(pages)})")
            top = 1.7 if pg == 1 else 1.3
            if pg == 1:
                _txt(s, Inches(0.6), Inches(1.15), Inches(12.1), Inches(0.4),
                     f"{n_sites} site{'' if n_sites == 1 else 's'}, by longest-reaching system — positions are "
                     f"bearing/range (nm) from bullseye; WEZ is the longest reach in the group."
                     + (f"  Bullseye {brief['bullseye_ll']}." if brief.get("bullseye_ll") else ""),
                     size=11, color=LIGHT, italic=True)
            for label, (x, w) in (("TIER", C_TIER), ("SYSTEM", C_SYS),
                                  ("POSITIONS", C_POS), ("WEZ", C_WEZ)):
                _txt(s, Inches(x), Inches(top), Inches(w), Inches(0.4), label,
                     size=12, bold=True, color=ACCENT)
            rule = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.6), Inches(top + 0.5) + _MY,
                                      Inches(12.1), Inches(0.025))
            rule.fill.solid(); rule.fill.fore_color.rgb = BORDER; rule.line.fill.background()
            y = top + 0.65
            for h, g, name, sub, where in page:
                _txt(s, Inches(C_TIER[0]), Inches(y), Inches(C_TIER[1]), Inches(0.4), g["tier"],
                     size=13, bold=True, color=TIER_COLOR.get(g["tier"], LIGHT))
                _txt(s, Inches(C_SYS[0]), Inches(y - 0.02), Inches(C_SYS[1]), Inches(0.4), name,
                     size=14, bold=True, color=BRIGHT)
                _txt(s, Inches(C_SYS[0]), Inches(y + 0.23), Inches(C_SYS[1]), Inches(0.4), sub,
                     size=10.5, color=LIGHT)
                _txt(s, Inches(C_POS[0]), Inches(y), Inches(C_POS[1]), Inches(h), where,
                     size=12, color=LIGHT)
                _txt(s, Inches(C_WEZ[0]), Inches(y), Inches(C_WEZ[1]), Inches(0.4),
                     f"{g['range_nm']:.0f} nm  ({g['range_km']:.0f} km)" if g["range_nm"] > 0 else "—",
                     size=12, color=LIGHT)
                y += h

    # ---------- Slide 4c: Threat brief (AI prose, optional) --------------
    # Short paragraph that frames the threat picture for the lead before the
    # detailed surface/air tables. Empty by default — only renders when the
    # planner / AI fills it in. (v1.15.x)
    tn = (brief.get("threat_narrative") or "").strip()
    if tn:
        _text_slides("THREAT BRIEF", tn, (18, 16, 14, 12))

    if brief.get("threat_groups"):
        _render_threat_groups(brief["threat_groups"])
    else:
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "SURFACE THREATS")
        msg = "No surface (SAM/AAA) threats detected in this mission."
        if brief.get("air_threats"):
            msg += "  Enemy air picture follows on the AIR THREATS slide."
        _txt(s, Inches(0.6), Inches(1.6), Inches(12), Inches(1),
             msg, size=18, color=DIM, italic=True)

    # ---------- Slide 5b: Air threats -----------------------------------
    # Enemy aircraft aggregated by airframe TYPE (e.g. "8× Su-27"), each with a
    # capability rundown for friendly pilots: class, A2A weapons/WEZ, and how to
    # fight it. Paginated like the surface threats slide.
    # v1.19.140 — Air threats as recognition CARDS: a top-down planform
    # silhouette beside each airframe's type / class / A2A weapons / how-to-
    # fight note. Enemy types are few, so cards give each one room and a
    # picture, the way an intel card reads — not a dense table row.
    air_list = brief.get("air_threats") or []
    if air_list:
        CARDS_PER = 4 if _top > 0 else 5
        CARD_H = Inches(1.02)
        GAP = Inches(0.13)
        # More types than that: a lower card, so the air picture stays on one
        # slide up to eight types. A Short deck names the rest in the line
        # above the cards.
        slim = len(air_list) > CARDS_PER
        also_up = list(brief.get("air_also") or [])
        if slim:
            CARD_H = Inches(0.6)
            GAP = Inches(0.07)
            CARDS_PER = int((5.4 - _top) / 0.67)
            if _short:
                also_up = [str(a.get("composition")) for a in air_list[CARDS_PER:]] + also_up
                air_list = air_list[:CARDS_PER]
        n_air = len(air_list)
        air_pages = (n_air + CARDS_PER - 1) // CARDS_PER
        for pidx in range(air_pages):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            a_title = "AIR THREATS" if air_pages == 1 else f"AIR THREATS ({pidx + 1}/{air_pages})"
            _slide_header(s, a_title)
            if pidx == 0:
                _txt(s, Inches(0.6), Inches(1.15), Inches(12.1), Inches(0.4),
                     "Enemy aircraft that fly: A2A weapons and how to fight each." + (
                         f"  Also up: {', '.join(also_up)}." if also_up else "") + (
                         f"  Unarmed: {', '.join(brief['air_unarmed'])}."
                         if brief.get("air_unarmed") else ""),
                     size=11, color=DIM, italic=True)
            top = Inches(1.65) if pidx == 0 else Inches(1.35)
            for i, a in enumerate(air_list[pidx * CARDS_PER:(pidx + 1) * CARDS_PER]):
                cy = top + (CARD_H + GAP) * i
                # Card panel
                box = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.6), cy + _MY,
                                         Inches(12.1), CARD_H)
                box.fill.solid(); box.fill.fore_color.rgb = CELL_BG
                box.line.color.rgb = BORDER; box.line.width = Pt(0.5)
                # Silhouette thumbnail at the card's left
                text_x = Inches(0.85)
                sil = _load_silhouette(a.get("silhouette"))
                if sil:
                    try:
                        s.shapes.add_picture(io.BytesIO(sil), Inches(0.75),
                                             cy + Inches(0.04 if slim else 0.08) + _MY,
                                             height=CARD_H - Inches(0.08 if slim else 0.16))
                        text_x = Inches(1.95)
                    except Exception:
                        pass
                # Type + class (stacked, left of the text block)
                _txt(s, text_x, cy + Inches(0.02 if slim else 0.09), Inches(3.05), Inches(0.42),
                     a.get("composition") or "?", size=14 if slim else 16, bold=True,
                     color=ACCENT, font=DISPLAY_F)
                _txt(s, text_x, cy + Inches(0.3 if slim else 0.55), Inches(3.05), Inches(0.28),
                     a.get("airframe_class") or "—", size=10.5, color=DIM, font=BODY_F)
                # Weapons + how-to-fight (stacked, right block)
                wx = text_x + Inches(3.15)
                ww = Inches(0.6) + Inches(12.1) - wx - Inches(0.2)
                _txt(s, wx, cy + Inches(0.04 if slim else 0.08), ww, Inches(0.28),
                     a.get("weapons") or "—", size=11, bold=True, color=LIGHT, font=BODY_F)
                _txt(s, wx, cy + Inches(0.3 if slim else 0.44), ww, Inches(0.28),
                     a.get("notes") or "—", size=9.5, color=DIM, font=BODY_F)

    # ---------- Target imagery (satellite close-up per DMPI) -------------
    # v1.19.140 — a real strike brief carries target photos: an overhead of
    # each aim point so the crew recognises it on the run-in. One slide per
    # DMPI, ESRI satellite centred on the coordinates with a crosshair, scale
    # ring and a coords/elev/weapon strip. Only when we own the slide bg
    # (default deck) — a user template/backdrop keeps its own look.
    targets = brief.get("target_imagery") or []
    if targets and _ao_own_bg:
        RED = RGBColor(0xFF, 0x3B, 0x30)
        MAX_TARGETS = 8
        for ti in targets[:MAX_TARGETS]:
            try:
                tlat = float(ti.get("lat")); tlon = float(ti.get("lon"))
            except (TypeError, ValueError):
                continue
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            detail = bool(ti.get("detail"))
            # Standard frame ~2 km (target area). Detail drops to the deepest
            # zoom the imagery actually has at these coords (building level
            # where coverage allows, ~z16-17 in remote areas) — never a grey
            # "no data" box.
            png = None
            zoom = 16
            try:
                from services import ao_imagery
                if detail:
                    zoom = ao_imagery.best_detail_zoom(tlat, tlon, want=18, floor=15)
                png = ao_imagery.fetch_ao_image(tlat, tlon, 1.5, 1280, 720,
                                                brightness=0.92, saturate=0.95,
                                                zoom=zoom)
            except Exception:
                png = None
            if png:
                try:
                    s.shapes.add_picture(io.BytesIO(png), 0, 0,
                                         width=prs.slide_width, height=prs.slide_height)
                except Exception:
                    png = None

            _img_header(s, "Target Imagery", ti.get("name") or "DMPI")

            cx = prs.slide_width // 2
            cy = prs.slide_height // 2
            # Scale ring sized from the tile ground resolution at this zoom.
            try:
                from services.ao_imagery import _meters_per_pixel
                mpp = _meters_per_pixel(tlat, zoom)
                # Ring ~1/4 of the frame, snapped to a round scale value so it
                # reads as a real distance reference at any zoom.
                frame_m = 1280 * mpp
                ring_m = next((r for r in (50, 100, 200, 500, 1000)
                               if r >= frame_m / 4), 1000) if detail else 500
                ring_r = int((ring_m / mpp) * (prs.slide_width / 1280))
            except Exception:
                ring_r = Inches(1.2)
            if ring_r > 0:
                ring = s.shapes.add_shape(MSO_SHAPE.OVAL, cx - ring_r, cy - ring_r,
                                          ring_r * 2, ring_r * 2)
                ring.fill.background()
                ring.line.color.rgb = RED; ring.line.width = Pt(1.25)
            # Gapped crosshair on the aim point
            gap = Inches(0.09); arm = Inches(0.42); th = Inches(0.03)
            for dx, dy, w, h in (
                (-gap - arm, -th // 2, arm, th),   # left
                (gap, -th // 2, arm, th),          # right
                (-th // 2, -gap - arm, th, arm),   # up
                (-th // 2, gap, th, arm),          # down
            ):
                a = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, cx + dx, cy + dy, w, h)
                a.fill.solid(); a.fill.fore_color.rgb = RED; a.line.fill.background()

            # Data strip along the bottom — coords / MGRS / elev / weapon chips.
            chips = [("LAT/LONG", ti.get("ll") or "—", True),
                     ("MGRS", ti.get("mgrs") or "—", True),
                     ("ELEV", ti.get("elev") or "—", False)]
            if (ti.get("weapon") or "").strip():
                chips.append(("WEAPON", ti["weapon"], False))
            cw = Inches(3.05); gapx = Inches(0.15); x0 = Inches(0.6)
            for j, (lbl, val, mono) in enumerate(chips):
                bx = x0 + (cw + gapx) * j
                cbox = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, bx, Inches(6.55) + _MY,
                                          cw, Inches(0.62))
                cbox.fill.solid(); cbox.fill.fore_color.rgb = CELL_BG
                cbox.line.color.rgb = BORDER; cbox.line.width = Pt(0.75)
                _txt(s, bx + Inches(0.02), Inches(6.6), cw, Inches(0.25), lbl,
                     size=9, bold=True, color=ACCENT, font=LABEL_F)
                _txt(s, bx + Inches(0.02), Inches(6.82), cw, Inches(0.35), str(val),
                     size=13, bold=True, color=BRIGHT,
                     font=MONO_F if mono else DISPLAY_F)
            if not png:
                _txt(s, Inches(0.6), Inches(3.4), Inches(12.1), Inches(0.5),
                     "Satellite imagery unavailable — coordinates above.",
                     size=13, color=DIM, italic=True, align_center=True)

    # ---------- Slide 6: Force composition -------------------------------
    # Paginated when there are more flights than fit comfortably on one
    # slide. Each row is ~0.4" tall at 11pt Arial; 5.5" of rows = ~13
    # rows safely. Was overflowing on missions with 14+ flights because
    # python-pptx tables grow downward past their requested height when
    # row count exceeds what fits — causing rows to fall off the slide.
    flights_list = brief.get("flights") or []
    if flights_list and _short:
        # Rows as tall as their text, not stretched to a set table height, so
        # 15 rows go on one slide and a short last slide stays short.
        _ff_w = (2.4, 2.4, 0.7, 1.6, 1.4, 1.0, 2.6)
        _ff_room = max(1.5, 5.65 - _top)
        _ff_base = max(0.335, min(0.46, _ff_room / (len(flights_list) + 1)))
        _ff_rows = [[f.get("callsign", ""), f.get("aircraft", ""), str(f.get("count", "")),
                     f.get("role", ""), f.get("frequency", ""), f.get("tacan", ""),
                     f.get("home_plate", "")] for f in flights_list]

        def _ff_h(row):
            lines = max(brief_flow.wrap_lines(str(c or ""), 12, w, font=BODY_F)
                        for c, w in zip(row, _ff_w))
            return max(_ff_base, 0.13 + 0.2 * lines)

        _ff_pages, _ff_used = [[]], _ff_base
        for row in _ff_rows:
            if _ff_pages[-1] and _ff_used + _ff_h(row) > _ff_room + 1e-6:
                _ff_pages.append([])
                _ff_used = _ff_base
            _ff_pages[-1].append(row)
            _ff_used += _ff_h(row)
        for _pg, _rows in enumerate(_ff_pages, start=1):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            _slide_header(s, "FRIENDLY FORCES" if len(_ff_pages) == 1
                          else f"FRIENDLY FORCES ({_pg}/{len(_ff_pages)})")
            _ff_hs = [_ff_base] + [_ff_h(row) for row in _rows]
            _ff_tbl = _table(
                s, Inches(0.6), Inches(1.4), Inches(sum(_ff_w)), Inches(sum(_ff_hs)),
                ["Callsign", "Aircraft", "#", "Role", "Freq (MHz)", "TACAN", "Home Plate"],
                _rows, col_widths=[Inches(w) for w in _ff_w],
            )
            for _ri, _rh in enumerate(_ff_hs):
                _ff_tbl.rows[_ri].height = Inches(_rh)
    elif flights_list:
        FLIGHTS_PER_SLIDE = _flights_per_slide
        n = len(flights_list)
        flight_pages = (n + FLIGHTS_PER_SLIDE - 1) // FLIGHTS_PER_SLIDE
        for page_idx in range(1, flight_pages + 1):
            start = (page_idx - 1) * FLIGHTS_PER_SLIDE
            chunk = flights_list[start:start + FLIGHTS_PER_SLIDE]
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            title = ("FRIENDLY FORCES" if flight_pages == 1
                     else f"FRIENDLY FORCES ({page_idx}/{flight_pages})")
            _slide_header(s, title)
            _table(
                s, Inches(0.6), Inches(1.4), Inches(12.1), Inches(_tbl_h_in),
                ["Callsign", "Aircraft", "#", "Role", "Freq (MHz)", "TACAN", "Home Plate"],
                [[f.get("callsign", ""), f.get("aircraft", ""), str(f.get("count", "")),
                  f.get("role", ""), f.get("frequency", ""), f.get("tacan", ""),
                  f.get("home_plate", "")] for f in chunk],
                col_widths=[Inches(2.0), Inches(2.5), Inches(0.5), Inches(1.5),
                            Inches(1.5), Inches(1.2), Inches(2.5)],
            )
    else:
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "FRIENDLY FORCES")
        _txt(s, Inches(0.6), Inches(1.6), Inches(12), Inches(1),
             "No player flights detected.", size=18, color=DIM, italic=True)

    # ---------- Slide 6b: Package timeline (Gantt ladder) ----------------
    # One bar per flight from push to recovery, with a TOT/on-station marker,
    # on a shared time axis — the squadron brief's package-timeline slide.
    # (v1.19.137)
    ptl = brief.get("package_timeline") or []
    if ptl:
        role_color = {
            "CAP": RGBColor(0x4A, 0x8F, 0xD4), "DCA": RGBColor(0x4A, 0x8F, 0xD4),
            "OCA": RGBColor(0x6F, 0xB5, 0xE8), "Escort": RGBColor(0x6F, 0xB5, 0xE8),
            "SEAD": RGBColor(0xE0, 0x8A, 0x2B), "DEAD": RGBColor(0xE0, 0x8A, 0x2B),
            "Strike": RGBColor(0xD9, 0x50, 0x50), "CAS": RGBColor(0x7F, 0xD9, 0x7F),
            "Tanker": RGBColor(0x9A, 0x9A, 0x9A), "AWACS": RGBColor(0xB0, 0x8A, 0xD9),
        }
        # Rows fit ~16 at 0.34" each; paginate beyond.
        per_page = 16
        pages = max(1, (len(ptl) + per_page - 1) // per_page)
        # Shared axis across ALL rows (not per page) so pages align.
        t_min = min(r.get("push_min", 0) for r in ptl)
        t_max = max(r.get("land_min", 0) for r in ptl)
        span = max(1.0, t_max - t_min)
        # The push and land times have a column each, left and right of the
        # bars. They used to sit under each bar at 8 pt, where the next row's
        # bar (rows are 0.34" apart, a bar is 0.22" tall) covered their lower
        # half.
        # The columns stand clear of the first and last axis labels, which
        # are centred on the ends of the bar area.
        PUSH_X = Inches(2.45)              # push-time column
        AX_X = Inches(3.4)                 # left edge of the bar area
        AX_W = Inches(8.65)                # bar-area width
        LAND_X = Inches(12.45)             # land-time column
        def _x_at(minute):
            frac = (minute - t_min) / span
            return int(AX_X + frac * AX_W)
        for pg in range(pages):
            chunk = ptl[pg * per_page:(pg + 1) * per_page]
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            title = "PACKAGE TIMELINE" if pages == 1 else f"PACKAGE TIMELINE ({pg + 1}/{pages})"
            _slide_header(s, title)
            top = Inches(1.5)
            # Time axis ticks — 6 gridlines with Zulu labels.
            for k in range(7):
                mnt = t_min + span * k / 6.0
                gx = _x_at(mnt)
                gl = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, gx, top,
                                        Inches(0.012), Inches(0.28) + Inches(0.34 * len(chunk)))
                gl.fill.solid(); gl.fill.fore_color.rgb = BORDER; gl.line.fill.background()
                hh = int(mnt) // 60; mm = int(mnt) % 60
                _txt(s, gx - Inches(0.35), top - Inches(0.32), Inches(0.7), Inches(0.3),
                     f"+{hh:02d}:{mm:02d}", size=9, color=DIM, align_center=True)
            _txt(s, PUSH_X, top - Inches(0.32), Inches(0.7), Inches(0.3),
                 "PUSH", size=9, bold=True, color=DIM)
            _txt(s, LAND_X, top - Inches(0.32), Inches(0.8), Inches(0.3),
                 "LAND", size=9, bold=True, color=DIM)
            # One row per flight.
            for ri, r in enumerate(chunk):
                ry = top + Inches(0.36) + Inches(0.34 * ri)
                _txt(s, Inches(0.4), ry - Inches(0.06), Inches(2.05), Inches(0.34),
                     f"{r.get('callsign','')}  ", size=12, bold=True, color=BRIGHT)
                _txt(s, Inches(0.4), ry + Inches(0.14), Inches(2.4), Inches(0.2),
                     r.get("role", ""), size=9, color=DIM)
                x0 = _x_at(r.get("push_min", 0)); x1 = _x_at(r.get("land_min", 0))
                bar = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x0, ry,
                                         max(Inches(0.12), x1 - x0), Inches(0.22))
                bar.fill.solid(); bar.fill.fore_color.rgb = role_color.get(r.get("role", ""), ACCENT)
                bar.line.fill.background()
                try:
                    bar.adjustments[0] = 0.5
                except Exception:
                    pass
                # TOT marker.
                tx = _x_at(r.get("tot_min", 0))
                tick = s.shapes.add_shape(MSO_SHAPE.DIAMOND, tx - Inches(0.07),
                                          ry - Inches(0.02), Inches(0.14), Inches(0.26))
                tick.fill.solid(); tick.fill.fore_color.rgb = BRIGHT; tick.line.fill.background()
                # Push / land times, in their own columns beside the bars.
                _txt(s, PUSH_X, ry - Inches(0.04), Inches(0.7), Inches(0.3),
                     r.get("push_z", ""), size=10, color=LIGHT)
                _txt(s, LAND_X, ry - Inches(0.04), Inches(0.8), Inches(0.3),
                     r.get("land_z", ""), size=10, color=LIGHT)
            # Legend: TOT marker meaning.
            _txt(s, Inches(0.4), top + Inches(0.36) + Inches(0.34 * len(chunk)) + Inches(0.1),
                 Inches(12), Inches(0.3),
                 "◆ = time on target / on-station    bar = push → recovery",
                 size=10, color=DIM)

    # ---------- Slide 7: Comms ------------------------------------------
    # Rows sit 0.5" apart with nothing to stop them at the bottom edge: M2's
    # 15 rows left BTW Tower, Approach and Guard off the slide. As many rows
    # as fit under the header: one column, as before. More: two columns.
    # More than two columns hold: a further slide.
    _c_rows = max(3, int((5.6 - _top) / 0.5))
    _c_pages = brief_flow.chunks(list(brief["comms"] or []), 2 * _c_rows) or ([] if _short else [[]])
    for _pg, _chunk in enumerate(_c_pages, start=1):
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "COMMS" if len(_c_pages) == 1 else f"COMMS ({_pg}/{len(_c_pages)})")
        if len(_chunk) <= _c_rows:
            _c_cols = [(_chunk, 0.6, 3.9, 8.0)]
        else:
            _left, _right = brief_flow.halves(_chunk)
            _c_cols = [(_left, 0.6, 2.75, 3.1), (_right, 6.95, 2.75, 3.1)]
            _rule = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(6.62), Inches(1.45) + _MY,
                                       Inches(0.012), Inches(0.5 * len(_left) - 0.1))
            _rule.fill.solid(); _rule.fill.fore_color.rgb = BORDER; _rule.line.fill.background()
        for _c_part, _x0, _lw, _vw in _c_cols:
            for i, c in enumerate(_c_part):
                y = Inches(1.4 + i * 0.5)
                _txt(s, Inches(_x0), y, Inches(_lw), Inches(0.5), c.get("label", ""),
                     size=15, color=DIM)
                _txt(s, Inches(_x0 + _lw), y, Inches(_vw), Inches(0.5), c.get("value", ""),
                     size=17, color=LIGHT, bold=True)

    # ---------- Slide 7b: AAR plan (tanker per flight) ------------------
    # Auto-suggested nearest tanker per flight (editable). Its own slide so a
    # long comm card never collides with it. Omitted when no tankers. (v1.19.153)
    _aar = brief.get("tanker_assignments") or []
    if brief.get("tanker_groups"):
        _tg = [[g["tanker"], g["freq"], g["tacan"], g["altitude"], g["flights"]]
               for g in brief["tanker_groups"]]
        _tg_w = (1.9, 1.9, 1.2, 1.9, 5.2)
        _tg_hs = [0.4] + [max(0.42, 0.14 + 0.22 * max(
            brief_flow.wrap_lines(str(c or ""), 12, w, font=BODY_F) for c, w in zip(row, _tg_w)))
            for row in _tg]
        _tg_pages = [[]]
        for row, h in zip(_tg, _tg_hs[1:]):
            if _tg_pages[-1] and sum(x[1] for x in _tg_pages[-1]) + h > 5.5 - _top - 0.4:
                _tg_pages.append([])
            _tg_pages[-1].append((row, h))
        for _pg, _part in enumerate(_tg_pages, start=1):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            _slide_header(s, "AAR PLAN" if len(_tg_pages) == 1
                          else f"AAR PLAN ({_pg}/{len(_tg_pages)})")
            _tg_tbl = _table(s, Inches(0.6), Inches(1.4), Inches(12.1),
                             Inches(0.4 + sum(h for _, h in _part)),
                             ["TANKER", "FREQ", "TACAN", "TRACK ALT", "FLIGHTS"],
                             [row for row, _ in _part], col_widths=[Inches(w) for w in _tg_w])
            for _ri, _rh in enumerate([0.4] + [h for _, h in _part]):
                _tg_tbl.rows[_ri].height = Inches(_rh)
    elif _aar:
        # One table holds 12 flights before it runs off the slide (M2 and M5
        # have exactly 12). Up to that many: one table, as before. More: two
        # tables side by side. More than those hold: a further slide.
        _a_rows = max(3, int((5.5 - _top - 0.4) / 0.42))
        _a_pages = brief_flow.chunks(_aar, 2 * _a_rows)
        _a_hdr = ["FLIGHT", "TANKER", "FREQ", "TACAN"]

        def _a_body(part):
            return [[a.get("flight", ""), a.get("tanker", ""), a.get("freq", ""), a.get("tacan", "")]
                    for a in part]

        for _pg, _chunk in enumerate(_a_pages, start=1):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            _slide_header(s, "AAR PLAN" if len(_a_pages) == 1
                          else f"AAR PLAN ({_pg}/{len(_a_pages)})")
            if len(_chunk) <= _a_rows:
                _table(s, Inches(0.6), Inches(1.4), Inches(12.1), Inches(0.4 + 0.42 * len(_chunk)),
                       _a_hdr, _a_body(_chunk),
                       col_widths=[Inches(3.2), Inches(3.2), Inches(3.5), Inches(2.2)])
            else:
                _left, _right = brief_flow.halves(_chunk)
                for _a_part, _x0 in ((_left, 0.6), (_right, 6.8)):
                    _table(s, Inches(_x0), Inches(1.4), Inches(5.9),
                           Inches(0.4 + 0.42 * len(_a_part)), _a_hdr, _a_body(_a_part),
                           col_widths=[Inches(1.6), Inches(1.45), Inches(1.75), Inches(1.1)])

    # ---------- Slide 8: Mission flow -----------------------------------
    # Omitted when empty: a brief should never carry a blank slide
    # or a "go author this" prompt.
    if (brief.get("mission_flow") or "").strip():
        _text_slides("MISSION FLOW", brief["mission_flow"], (15, 13, 12))

    # ---------- Slide 9: Timeline ---------------------------------------
    # One table had no limit: a long timeline, or notes long enough to wrap,
    # ran off the slide. Rows are counted by the height they will take and
    # carried on to a further slide when they would pass the bottom edge.
    _tl_w = (3.0, 2.0, 7.1)

    def _tl_row_h(row):
        lines = max(brief_flow.wrap_lines(str(c or ""), 12, w, font=BODY_F)
                    for c, w in zip(row, _tl_w))
        return max(0.335, 0.13 + 0.2 * lines)

    _tl_room = max(1.5, 5.65 - _top) - 0.335        # under the table's own header row
    _tl_pages = [[]]
    _tl_used = 0.0
    for r in brief["timeline"] or []:
        row = [r.get("phase", ""), r.get("time_zulu", ""), r.get("note", "")]
        if _tl_pages[-1] and _tl_used + _tl_row_h(row) > _tl_room:
            _tl_pages.append([])
            _tl_used = 0.0
        _tl_pages[-1].append(row)
        _tl_used += _tl_row_h(row)
    for _pg, _tl_rows in enumerate(_tl_pages, start=1):
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "TIMELINE" if len(_tl_pages) == 1
                      else f"TIMELINE ({_pg}/{len(_tl_pages)})")
        if _tl_rows:
            # One slide of one-line rows: the table it has always been (a set
            # height, shared out evenly). Otherwise each row is given the
            # height it was counted at, so the table ends where the count
            # says it does and a short last slide is not stretched.
            _tl_hs = [0.335] + [_tl_row_h(row) for row in _tl_rows]
            _tl_plain = len(_tl_pages) == 1 and max(_tl_hs) <= 0.335
            _tl_tbl = _table(
                s, Inches(0.6), Inches(1.4), Inches(12.1),
                Inches(max(2.5, 5.0 - _top) if _tl_plain else sum(_tl_hs)),
                ["Phase", "Time (Z)", "Note"], _tl_rows,
                col_widths=[Inches(w) for w in _tl_w],
            )
            if not _tl_plain:
                for _ri, _rh in enumerate(_tl_hs):
                    _tl_tbl.rows[_ri].height = Inches(_rh)

    # ---------- Slide 10: Notes -----------------------------------------
    # Omitted when unwritten. It used to print "Edit this section to add ROE,
    # special procedures..." in italics — an instruction to the author that
    # went out to aircrew on every unedited brief.
    if (brief.get("notes") or "").strip():
        _text_slides("SPECIAL INSTRUCTIONS / NOTES", brief["notes"], (15, 13, 12))

    # ---------- Slide 10b: Rules of Engagement --------------------------
    # Weapons status + numbered hostile-declaration criteria + no-fire
    # conditions + abort criteria. Seeded from a standard template and
    # tailored by the mission maker. (v1.19.137)
    roe = brief.get("roe") or {}
    if roe and (roe.get("hostile_criteria") or roe.get("nofire") or roe.get("fire_authority")):
        # The lists used to stop at 6 criteria and 8 no-fire lines without a
        # word, and a fifth criterion already ran off the slide. Every line is
        # kept now; what does not fit above the bottom edge goes on a further
        # slide. The standard page (4 criteria, 6 lines) is laid out as before.
        _roe_crit = list(roe.get("hostile_criteria") or [])
        _roe_nofire = [str(x) for x in (roe.get("nofire") or [])]
        _roe_abort = str(roe.get("abort") or "")
        _roe_foot = 7.1 - _top             # inches; nothing is drawn below this

        def _roe_crit_h(c):
            return 0.26 + 0.22 * max(1, (len(str(c.get("text", ""))) // 62) + 1) + 0.12

        def _roe_nf_h(nf):
            return 0.22 * max(1, (len(nf) // 58) + 1) + 0.05

        _roe_abort_h = 0.15 + 0.4 + 0.2 * max(1, (len(_roe_abort) // 70) + 1)

        def _roe_layout():
            """[(criteria, no-fire lines, abort on this slide?), ...]"""
            out = []
            ci = ni = 0
            abort_left = bool(_roe_abort)
            while not out or ci < len(_roe_crit) or ni < len(_roe_nofire) or abort_left:
                top = (1.5 + 1.15 + (0.8 if roe.get("fire_authority") else 0.0)) if not out else 1.5
                room = _roe_foot - (top + 0.4)
                c0, used = ci, 0.0
                while ci < len(_roe_crit) and (
                        ci == c0 or used + _roe_crit_h(_roe_crit[ci]) - 0.12 <= room):
                    used += _roe_crit_h(_roe_crit[ci]); ci += 1
                n0, used = ni, 0.0
                while ni < len(_roe_nofire) and (
                        ni == n0 or used + _roe_nf_h(_roe_nofire[ni]) - 0.05 <= room):
                    used += _roe_nf_h(_roe_nofire[ni]); ni += 1
                with_abort = abort_left and ni == len(_roe_nofire) and (
                    ni == n0 or used + _roe_abort_h <= room)
                abort_left = abort_left and not with_abort
                out.append((_roe_crit[c0:ci], _roe_nofire[n0:ni], with_abort))
            return out

        _roe_pages = _roe_layout()
        s = prs.slides.add_slide(BLANK); _apply_bg(s)
        _slide_header(s, "RULES OF ENGAGEMENT" if len(_roe_pages) == 1
                      else f"RULES OF ENGAGEMENT (1/{len(_roe_pages)})")
        col_w = Inches(5.9)
        gap = Inches(0.4)
        left_x = Inches(0.6)
        right_x = left_x + col_w + gap
        y = Inches(1.5)

        # --- Weapons status strip (three stat callouts) ---
        stats = [
            ("WEAPONS STATUS", roe.get("weapons_status", "")),
            ("THREAT POSTURE", roe.get("threat_posture", "")),
            ("HOSTILE DECL AUTH", roe.get("hostile_authority", "")),
        ]
        sw = Inches(3.9)
        for i, (lbl, val) in enumerate(stats):
            sx = left_x + i * (sw + Inches(0.15))
            # + _MY: on a squadron template the strip moves down with the
            # header and the text; it used to stay put and cover the header.
            box = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, sx, y + _MY, sw, Inches(0.9))
            box.fill.solid(); box.fill.fore_color.rgb = TABLE_HEADER_BG
            box.line.color.rgb = BORDER; box.line.width = Pt(0.75)
            tf = box.text_frame; tf.word_wrap = True
            tf.margin_left = Inches(0.12); tf.margin_top = Inches(0.06)
            p0 = tf.paragraphs[0]; r0 = p0.add_run(); r0.text = lbl
            r0.font.size = Pt(10); r0.font.color.rgb = DIM; r0.font.name = "Arial"
            p1 = tf.add_paragraph(); r1 = p1.add_run(); r1.text = str(val)
            r1.font.size = Pt(15); r1.font.bold = True; r1.font.color.rgb = ACCENT
            r1.font.name = "Arial"

        body_y = y + Inches(1.15)

        # --- Fire authority line ---
        if roe.get("fire_authority"):
            _txt(s, left_x, body_y, Inches(12.1), Inches(0.7),
                 str(roe["fire_authority"]), size=12, color=LIGHT)
            body_y = body_y + Inches(0.8)

        for _pg, (_crit, _nofire, _with_abort) in enumerate(_roe_pages, start=1):
            if _pg > 1:
                s = prs.slides.add_slide(BLANK); _apply_bg(s)
                _slide_header(s, f"RULES OF ENGAGEMENT ({_pg}/{len(_roe_pages)})")
                body_y = Inches(1.5)

            # --- Left column: hostile declaration criteria ---
            if _crit:
                _txt(s, left_x, body_y, col_w, Inches(0.35),
                     "HOSTILE DECLARATION CRITERIA", size=13, bold=True, color=ACCENT)
            cy = body_y + Inches(0.4)
            for c in _crit:
                code = f"{c.get('category','')}  {c.get('code','')}".strip()
                _txt(s, left_x, cy, col_w, Inches(0.3), code, size=11, bold=True, color=BRIGHT)
                _txt(s, left_x, cy + Inches(0.26), col_w, Inches(0.6),
                     str(c.get("text", "")), size=10, color=LIGHT)
                # advance by an estimate of wrapped height
                cy = cy + Inches(_roe_crit_h(c))

            # --- Right column: no-fire + abort ---
            if _nofire:
                _txt(s, right_x, body_y, col_w, Inches(0.35),
                     "NO-FIRE / RESTRICTED", size=13, bold=True, color=ACCENT)
            ny = body_y + Inches(0.4) if _nofire else body_y - Inches(0.15)
            for nf in _nofire:
                _txt(s, right_x, ny, col_w, Inches(0.4), f"•  {nf}", size=10, color=LIGHT)
                ny = ny + Inches(_roe_nf_h(nf))
            if _with_abort:
                ny = ny + Inches(0.15)
                _txt(s, right_x, ny, col_w, Inches(0.3), "ABORT CRITERIA",
                     size=13, bold=True, color=ACCENT)
                _txt(s, right_x, ny + Inches(0.4), col_w, Inches(0.9),
                     _roe_abort, size=10, color=LIGHT)

    # ---------- Slide 11: Popup attack profiles (optional) ---------------
    # Pages through the kneeboard popup-attack profiles, one row per
    # profile per slide (max 4 per slide so each gets enough vertical
    # room for the parameter ladder). Skipped entirely when the planner
    # didn't define any. (v1.17.6)
    popups = brief.get("popup_attacks") or []
    if popups:
        ATTACK_LABELS = {
            "type1":   "Type 1 Popup",
            "type2":   "Type 2 Popup",
            "type3":   "Type 3 Popup",
            "laydown": "Lay-Down",
            "loft":    "Loft (Toss)",
            "dive":    "Straight Dive",
        }
        ROWS_PER_SLIDE = 4
        n_pop = len(popups)
        pop_pages = (n_pop + ROWS_PER_SLIDE - 1) // ROWS_PER_SLIDE
        for pidx in range(pop_pages):
            s = prs.slides.add_slide(BLANK); _apply_bg(s)
            head = "POPUP ATTACK" if pop_pages == 1 else f"POPUP ATTACK ({pidx + 1}/{pop_pages})"
            _slide_header(s, head)
            if pidx == 0:
                _txt(s, Inches(0.6), Inches(1.15), Inches(12.1), Inches(0.4),
                     f"{n_pop} attack profile(s) defined for this mission — "
                     "Apply per-flight as required.",
                     size=11, color=DIM, italic=True)
            P_TOP = Inches(1.7) if pidx == 0 else Inches(1.3)
            P_ROW_H = Inches(1.35)
            for j, p in enumerate(popups[pidx * ROWS_PER_SLIDE:(pidx + 1) * ROWS_PER_SLIDE]):
                y = P_TOP + P_ROW_H * j
                atk = str(p.get("attackType") or "type1")
                atk_label = ATTACK_LABELS.get(atk, atk)
                name = str(p.get("name") or f"Attack {pidx * ROWS_PER_SLIDE + j + 1}")
                # Profile name + type chip
                _txt(s, Inches(0.6), y, Inches(5.0), Inches(0.4),
                     name, size=15, bold=True, color=BRIGHT)
                _txt(s, Inches(5.6), y + Inches(0.05), Inches(2.4), Inches(0.4),
                     atk_label, size=12, bold=True, color=ACCENT)
                # Parameters — two columns of three rows each.
                def _p(k, default=""):
                    v = p.get(k)
                    return v if v is not None else default
                t_elev   = f"{int(_p('targetElevationFt') or 0):,} ft MSL"
                vip      = f"{_p('vipDistanceNm')} NM"
                pop_alt  = f"{int(_p('popupAltitudeFtMsl') or 0):,} ft MSL"
                pop_ang  = f"{_p('popupAngleDeg')}°"
                div_ang  = f"{_p('diveAngleDeg')}°"
                off      = f"{_p('angleOffsetDeg')}°"
                rel_alt  = f"{int(_p('releaseAltitudeFtAgl') or 0):,} ft AGL"
                rel_spd  = f"{_p('releaseSpeedKts')} kt"
                ing_alt  = f"{int(_p('ingressAltitudeFtAgl') or 0):,} ft AGL"
                ing_spd  = f"{_p('ingressSpeedKts')} kt"
                left_col = (
                    f"TGT elev:  {t_elev}\n"
                    f"VIP dist:  {vip}\n"
                    f"Popup:     {pop_alt}  /  {pop_ang}\n"
                    f"Offset:    {off}"
                )
                right_col = (
                    f"Dive ang:  {div_ang}\n"
                    f"Release:   {rel_alt}  /  {rel_spd}\n"
                    f"Ingress:   {ing_alt}  /  {ing_spd}\n"
                )
                _txt(s, Inches(0.6),  y + Inches(0.42), Inches(4.4), Inches(0.95),
                     left_col, size=12, color=LIGHT)
                _txt(s, Inches(5.1),  y + Inches(0.42), Inches(4.4), Inches(0.95),
                     right_col, size=12, color=LIGHT)
                # Mini side-profile chart — pilots want to SEE the geometry,
                # not just read parameters. Drawn with plain pptx shapes so
                # it round-trips through PowerPoint cleanly (no embedded
                # SVG / images).
                _draw_popup_mini_profile(
                    s, p, x=Inches(9.6), y=y + Inches(0.4),
                    w=Inches(3.5), h=Inches(0.9),
                    accent=ACCENT, dim=DIM, light=LIGHT, border=BORDER,
                )
                # Row separator
                if j < min(ROWS_PER_SLIDE, n_pop - pidx * ROWS_PER_SLIDE) - 1:
                    sep = s.shapes.add_shape(
                        MSO_SHAPE.RECTANGLE, Inches(0.6), y + P_ROW_H - Inches(0.05),
                        Inches(12.1), Inches(0.012),
                    )
                    sep.fill.solid(); sep.fill.fore_color.rgb = BORDER
                    sep.line.fill.background()

    # Template post-processing (v0.9.84):
    #   1. Drop the built-in cover (the slide WE added right after the
    #      template's own slides) — the template's slide(s) are the cover.
    #   2. Fill the template's first slide ('Title' / 'Sub Title') with the
    #      mission name + theatre/date/time.
    #   3. Drop any blank template slides after the cover (e.g. an empty
    #      second slide) so they don't show as blank pages.
    # What the passes after this block need to know about the front of the
    # deck: how many of the template's own slides are still there, and whether
    # the slide after them is our own cover. They used to be given the count
    # from before step 3 and to assume a cover. On a template that made the
    # first content slide (Situation) the "cover": it got the cover's speaker
    # note and lost its own; and where step 3 had dropped a blank template
    # slide, one more content slide was skipped as if it were the template's.
    n_lead = n_template_slides
    built_cover = True
    if use_template:
        # 1) remove built-in cover
        try:
            sld_id_lst = prs.slides._sldIdLst
            ids = list(sld_id_lst)
            if len(ids) > n_template_slides:
                sld_id_lst.remove(ids[n_template_slides])
                built_cover = False
        except Exception:
            pass
        # 2) fill the cover (first template slide)
        try:
            cover_title = str(brief.get("mission_name") or "")
            sub_parts = [
                str(brief.get("theater") or "").upper(),
                _cover_date(str(brief.get("date") or "")),
                (f"TAKEOFF {brief.get('time_zulu')}" if brief.get("time_zulu") else ""),
            ]
            cover_sub = "   ·   ".join(p for p in sub_parts if p)
            if len(prs.slides._sldIdLst) > 0:
                _fill_template_cover(prs.slides[0], cover_title, cover_sub)
        except Exception:
            pass
        # 3) drop blank template slides after the cover (keep slide 0)
        try:
            ids = list(prs.slides._sldIdLst)
            limit = min(n_template_slides, len(ids))
            for i in range(limit - 1, 0, -1):
                if not _slide_has_content(prs.slides[i]):
                    prs.slides._sldIdLst.remove(ids[i])
                    n_lead -= 1
        except Exception:
            pass

    # Speaker-notes injection (v1.19.x BYOK extra). Walk only the slides we
    # added (skipping any preserved template slides), look at each one's
    # section-header text, and apply the matching speaker_notes value.
    # Slides whose header doesn't match a known key are left untouched; if
    # the user has no notes for a given slide it's a no-op. The header
    # match is case- and whitespace-tolerant so a future rename to e.g.
    # "Commander's Intent" vs "COMMANDERS INTENT" still resolves.
    if speaker_notes_map:
        _apply_speaker_notes(prs, n_lead, speaker_notes_map, built_cover=built_cover)

    # v1.19.86 — image template: drop the backdrop behind every built slide.
    if bg_img_bytes:
        _apply_bg_image(prs, n_lead, bg_img_bytes)

    # v1.19.84 — honour the user's slide layout (show/hide + reorder). Runs
    # AFTER speaker notes (which attach by slide object, order-independent).
    if sections:
        _apply_section_layout(prs, n_lead, sections, built_cover=built_cover)

    # v1.19.137 — "classified document" banners. Stamp the classification
    # marking top + bottom on every built slide, and a fiction disclaimer on
    # the last one. Cosmetic only — this is a game brief, not a real record;
    # the disclaimer says so. Runs LAST so it sits above all content.
    if brief.get("classified"):
        _apply_classification_banners(
            prs, n_lead,
            str(brief.get("classification") or "TOP SECRET // REL TO COALITION"),
            ACCENT, BG, dark)

    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()


# Map section-header text → speaker_notes dict key. Lowercased + stripped of
# trailing punctuation for tolerant matching. Renamed slide-section headers
# must keep this map in sync. (v1.19.x)
_SLIDE_HEADER_TO_NOTE_KEY: Dict[str, Any] = {
    # The Situation slide is the theatre overview and the scenario in one
    # (since v1.19.139) and had no entry here, so neither note reached it.
    # It carries both, theatre first.
    "situation": ("theatre", "scenario"),
    "theatre overview": "theatre",
    "scenario": "scenario",
    "commander's intent": "intent",
    "commanders intent": "intent",
    # Surface-threats slide title is "SURFACE THREATS"; "THREAT BRIEF" is
    # the AI-prose paragraph slide. Both get the same "threats" note since
    # the presenter usually talks once across both.
    "surface threats": "threats",
    "threat brief": "threats",
    "friendly forces": "flights",
    "force composition": "flights",
    "comms": "comms",
    "mission flow": "mission_flow",
    "timeline": "timeline",
    # The notes slide is titled "SPECIAL INSTRUCTIONS / NOTES" — match both
    # the full header and a bare "notes" so a future rename doesn't break.
    "special instructions / notes": "notes",
    "notes": "notes",
    "popup attack": "popup",
    "popup attack profiles": "popup",
    "weapon employment": "weapons",
}


# Section id → header-text prefixes (lowercased, punctuation-stripped) the
# renderer writes via _slide_header(). Used to identify a built slide's
# section for the show/hide + reorder layout. Paginated slides share a
# header prefix (e.g. "FRIENDLY FORCES (1/2)") so we match by startswith.
#
# One entry per kind of slide the wing brief builds, in the order it builds
# them; the Brief tab's slide list (SLIDE_SECTIONS in BriefGenTab.tsx) lists
# the same ids in the same order. Situation, Weather, Control Measures,
# Package Timeline, AAR Plan and Rules of Engagement were missing: a changed
# layout sent every one of them to the end of the deck.
_SECTION_LABEL_PREFIXES: Dict[str, List[str]] = {
    "situation": ["situation"],
    "theatre": ["theatre overview"],     # two slides before v1.19.139,
    "scenario": ["scenario"],            # one "SITUATION" slide since
    "weather": ["weather"],
    "control_measures": ["control measures"],
    "intent": ["commander's intent", "commanders intent"],
    "route_overview": ["route overview"],
    "threat_brief": ["threat brief"],
    "threats": ["surface threats"],
    "air_threats": ["air threats"],
    "flights": ["friendly forces", "force composition"],
    "package_timeline": ["package timeline"],
    "comms": ["comms"],
    "aar_plan": ["aar plan"],
    "mission_flow": ["mission flow"],
    "timeline": ["timeline"],
    "notes": ["special instructions", "notes"],
    "roe": ["rules of engagement"],
    "popup": ["popup attack"],
    "weapons": ["weapon employment"],
}


def _layout_sections(sections: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The layout list as the layout pass reads it.

    A list written before the Situation slide had its own id names its two
    halves, "theatre" and "scenario". For such a list the slide takes the
    place of the first of the two that is switched on, and is left out only
    when both are off. A list that names "situation" is returned as it is."""
    rows = [s for s in (sections or []) if isinstance(s, dict)]
    if any(s.get("id") == "situation" for s in rows):
        return rows
    halves = [s for s in rows if s.get("id") in ("theatre", "scenario")]
    if not halves:
        return rows
    on = [s for s in halves if s.get("enabled", True)]
    anchor = (on or halves)[0]
    out: List[Dict[str, Any]] = []
    for s in rows:
        if s is anchor:
            out.append({"id": "situation", "enabled": bool(on)})
        out.append(s)
    return out


_HEADER_LEAD_IN = re.compile(r"^(?:section\s*[\u00b7:-]\s*|>\s*|\d+\s*/\s*)")


def _header_name(slide) -> str:
    """A built slide's section name as the layout and speaker-note passes
    match it: its first text, lower-cased, without a theme's lead-in (the
    Situation slide opens "SECTION · SITUATION" in Dossier, "> SITUATION" in
    Terminal, "01 / Situation" in Swiss), without a page count "(2/6)", and
    with the terminal's underscores read as spaces. Those four themes'
    Situation and Commander's Intent slides used not to be recognised at all:
    they could not be switched off or moved, and got no speaker note."""
    h = _slide_section_header(slide).lower().replace("_", " ").strip()
    h = _HEADER_LEAD_IN.sub("", h)
    h = re.sub(r"\s*\(\d+/\d+\)\s*$", "", h)
    return h.strip(" :.")


def _section_of_slide(slide) -> Optional[str]:
    """Identify a built slide's section id from its header text, or None
    (cover / unrecognised). Matches by startswith so paginated headers with
    "(1/2)" suffixes still resolve."""
    h = _header_name(slide)
    if not h:
        return None
    for sid, prefixes in _SECTION_LABEL_PREFIXES.items():
        if any(h.startswith(p) for p in prefixes):
            return sid
    return None


def _image_is_dark(img_bytes: bytes) -> bool:
    """True if the image's average luminance is dark (→ use light text).
    Falls back to dark (the safe default for squadron backdrops) if the
    image can't be sampled."""
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(img_bytes)).convert("L").resize((16, 16))
        data = list(im.getdata())
        return (sum(data) / len(data)) < 128
    except Exception:
        return True


def _apply_bg_image(prs, n_template_slides: int, img_bytes: bytes) -> None:
    """Drop a full-bleed background picture behind every renderer-added
    slide (the squadron backdrop). Each picture is sent to the back of the
    slide's shape tree so all content draws on top. Template slides (the
    first n_template_slides) are left alone. Per-slide failures are
    swallowed so a bad image never breaks the render."""
    try:
        slides = list(prs.slides)
    except Exception:
        return
    W, H = prs.slide_width, prs.slide_height
    for slide in slides[n_template_slides:]:
        try:
            pic = slide.shapes.add_picture(io.BytesIO(img_bytes), 0, 0, width=W, height=H)
            tree = slide.shapes._spTree
            el = pic._element
            tree.remove(el)
            tree.insert(2, el)  # first child after nvGrpSpPr/grpSpPr → back of z-order
        except Exception:
            pass


def _apply_section_layout(prs, n_template_slides: int, sections: List[Dict[str, Any]],
                          built_cover: bool = True) -> None:
    """Reorder + filter the renderer-added content slides per the user's
    layout. `sections` = [{"id": str, "enabled": bool}, ...] in the desired
    order. Template slides + the renderer's cover stay pinned at the front.
    Disabled sections are removed.

    A content slide whose section isn't listed is never dropped: it stays
    behind the slide it was built after, and moves with it. (It used to go
    to the end of the deck, after everything listed. That is where the
    Situation, Weather, Control Measures, AAR Plan and ROE slides ended up
    as soon as one section was switched off.) If the slide it followed is
    switched off, it follows the one before that; with none, it leads.

    Reorders by rewriting the <p:sldIdLst> element order (the established,
    relationship-safe python-pptx idiom). Removed slides' parts stay in the
    package but don't render without a sldId entry — fine for a one-shot
    export. Any failure leaves the deck untouched."""
    try:
        sldIdLst = prs.slides._sldIdLst
        id_elems = list(sldIdLst)        # one <p:sldId> per slide, in order
        slides = list(prs.slides)
        n = len(slides)
        if n != len(id_elems) or n == 0:
            return

        # Pin the template's slides; also pin the renderer's own cover,
        # whatever its first words are (a mission called "Weather Front" must
        # not turn its cover into a Weather slide). built_cover is False on a
        # squadron template: the template supplies the cover and ours is gone.
        pinned_count = min(n_template_slides, n)
        if built_cover and pinned_count < n:
            pinned_count += 1

        sections = _layout_sections(sections)
        listed = {s.get("id") for s in sections if s.get("id")}
        order = [s.get("id") for s in sections if s.get("id") and s.get("enabled", True)]

        # Group consecutive content slides by section (keeps pagination intact).
        groups: List[tuple] = []  # (sid_or_None, [indices])
        for idx in range(pinned_count, n):
            sid = _section_of_slide(slides[idx])
            if groups and groups[-1][0] == sid and sid is not None:
                groups[-1][1].append(idx)
            else:
                groups.append((sid, [idx]))

        # Listed groups go where the list puts them. A group that is not
        # listed follows the nearest kept, listed group built before it.
        rank = {sid: i for i, sid in reversed(list(enumerate(order)))}
        kept = sorted((gi for gi, (sid, _) in enumerate(groups) if sid in rank),
                      key=lambda gi: (rank[groups[gi][0]], gi))
        followers: Dict[int, List[int]] = {}   # leader group (-1: none) → groups
        leader = -1
        for gi, (sid, _) in enumerate(groups):
            if sid is not None and sid in listed:
                if sid in rank:
                    leader = gi
            else:
                followers.setdefault(leader, []).append(gi)

        new_content: List[int] = []
        for gi in [-1] + kept:
            if gi >= 0:
                new_content.extend(groups[gi][1])
            for fi in followers.get(gi, []):
                new_content.extend(groups[fi][1])

        desired = list(range(pinned_count)) + new_content
        # No-op guard: if nothing changed, don't churn the XML.
        if desired == list(range(n)):
            return
        for el in id_elems:
            sldIdLst.remove(el)
        for i in desired:
            sldIdLst.append(id_elems[i])
    except Exception:
        pass  # never break the render over layout


def _apply_classification_banners(prs, n_template_slides: int, marking: str,
                                  accent, bg, dark: bool) -> None:
    """Stamp a classification marking top + bottom of every built slide.

    Cosmetic 'classified document' styling for immersion — a game brief, not
    a real classified record. The last built slide also carries a small
    fiction disclaimer so the marking can't be mistaken for the real thing.
    Fail-soft: any error leaves the deck as-is.
    """
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Inches, Pt
    try:
        slides = list(prs.slides)[n_template_slides:]
    except Exception:
        return
    if not slides:
        return
    W = prs.slide_width
    H = prs.slide_height
    band_h = Inches(0.3)
    band_fill = RGBColor(0x00, 0x00, 0x00) if dark else RGBColor(0xE8, 0xE8, 0xE8)

    def _band(slide, y):
        bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, y, W, band_h)
        bar.fill.solid(); bar.fill.fore_color.rgb = band_fill
        bar.line.fill.background()
        tf = bar.text_frame
        tf.margin_top = Pt(1); tf.margin_bottom = Pt(1)
        p = tf.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
        r = p.add_run(); r.text = marking.upper()
        r.font.size = Pt(11); r.font.bold = True
        r.font.color.rgb = accent; r.font.name = "Arial"

    for slide in slides:
        try:
            _band(slide, 0)
            _band(slide, H - band_h)
        except Exception:
            pass

    # Fiction disclaimer on the last slide.
    try:
        tx = slides[-1].shapes.add_textbox(Inches(0.4), H - Inches(0.62),
                                           Inches(12.5), Inches(0.28))
        p = tx.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
        r = p.add_run()
        r.text = ("FICTIONAL — DCS World mission brief. Classification markings "
                  "are for immersion only and denote nothing real.")
        r.font.size = Pt(8); r.font.italic = True
        r.font.color.rgb = RGBColor(0x88, 0x88, 0x88); r.font.name = "Arial"
    except Exception:
        pass


def _apply_speaker_notes(prs, n_template_slides: int, notes_map: Dict[str, str],
                         built_cover: bool = True) -> None:
    """Walk renderer-added slides and inject speaker notes by header match.

    notes["cover"] goes on the cover. That is the first slide we added, or,
    on a squadron template (built_cover False: our cover was dropped), the
    template's first slide, below any note the template already has there.
    Every other added slide we identify via the section-header text frame
    (the one `_slide_header` writes near the top of each slide).

    Safe: any missing key, any unidentifiable header, any python-pptx call
    that throws → skipped. The brief still renders if speaker notes fail.
    """
    try:
        slides = list(prs.slides)
    except Exception:
        return
    added = slides[n_template_slides:]
    if not added:
        return

    cover_note = (notes_map.get("cover") or "").strip()
    if cover_note and built_cover:
        _write_slide_note(added[0], cover_note)
    elif cover_note and n_template_slides > 0:
        try:
            own = ""
            if slides[0].has_notes_slide:
                own = (slides[0].notes_slide.notes_text_frame.text or "").strip()
            _write_slide_note(slides[0], f"{own}\n\n{cover_note}" if own else cover_note)
        except Exception:
            pass

    # A section that runs over several slides is titled "COMMS (2/3)": match
    # it without the count, and put the note on its first slide only.
    seen = set()
    for slide in (added[1:] if built_cover else added):
        name = _header_name(slide)
        if not name:
            continue
        key = _SLIDE_HEADER_TO_NOTE_KEY.get(name)
        if not key or name in seen:
            continue
        seen.add(name)
        keys = (key,) if isinstance(key, str) else key
        note = "\n\n".join(
            t for t in ((notes_map.get(k) or "").strip() for k in keys) if t)
        if note:
            _write_slide_note(slide, note)


def _slide_section_header(slide) -> str:
    """Read the first non-empty text run from the slide — that's the
    section header the renderer wrote via `_slide_header()`. Returns "" if
    the slide has no text shapes or all are empty."""
    try:
        for shape in slide.shapes:
            if not getattr(shape, "has_text_frame", False):
                continue
            for para in shape.text_frame.paragraphs:
                for run in para.runs:
                    text = (run.text or "").strip()
                    if text:
                        return text
    except Exception:
        pass
    return ""


def _write_slide_note(slide, text: str) -> None:
    """Set a slide's speaker note. python-pptx auto-creates the notes_slide
    on access; we just write the text frame."""
    try:
        slide.notes_slide.notes_text_frame.text = text
    except Exception:
        pass


def render_flight_brief(brief: Dict[str, Any]) -> bytes:
    """Render one FlightBrief dict to a compact 4-5 slide .pptx.

    Slide order (per-flight, ~4 slides total):
      1. Cover (callsign / aircraft / mission / time)
      2. Tasking (free-text, mission-type-aware default)
      3. Route (waypoint table)
      4. Comms + Fuel (per-flight freq/TACAN/ICLS + joker/bingo/RTB)
      5. Notes (only if non-empty — keeps short briefs tight)

    Sized 16:9 to match the wing brief, same dark/orange palette so
    a wing brief and per-flight brief look like one product when
    bundled together.
    """
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Inches, Pt

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    BLANK = prs.slide_layouts[6]

    BG = RGBColor(0x1A, 0x1A, 0x1A)
    LIGHT = RGBColor(0xE0, 0xE0, 0xE0)
    BRIGHT = RGBColor(0xFF, 0xFF, 0xFF)
    ACCENT = RGBColor(0xFF, 0xA5, 0x00)
    DIM = RGBColor(0xAA, 0xAA, 0xAA)
    TABLE_HEADER_BG = RGBColor(0x33, 0x33, 0x33)

    def _bg(slide):
        rect = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0,
                                       prs.slide_width, prs.slide_height)
        rect.fill.solid(); rect.fill.fore_color.rgb = BG
        rect.line.fill.background()
        spTree = rect._element.getparent()
        spTree.remove(rect._element); spTree.insert(2, rect._element)

    def _txt(slide, x, y, w, h, text, *, size=18, bold=False, color=LIGHT,
             align_center=False, italic=False):
        tx = slide.shapes.add_textbox(x, y, w, h)
        tf = tx.text_frame; tf.word_wrap = True
        lines = text.split("\n") if text else [""]
        for i, line in enumerate(lines):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            if align_center:
                p.alignment = PP_ALIGN.CENTER
            r = p.add_run()
            r.text = line
            r.font.size = Pt(size); r.font.bold = bold; r.font.italic = italic
            r.font.color.rgb = color; r.font.name = "Arial"
        return tf

    def _header(slide, label):
        _txt(slide, Inches(0.6), Inches(0.4), Inches(12), Inches(0.6),
             label, size=24, bold=True, color=ACCENT)
        line = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE,
                                       Inches(0.6), Inches(1.05),
                                       Inches(12.1), Inches(0.04))
        line.fill.solid(); line.fill.fore_color.rgb = ACCENT
        line.line.fill.background()

    def _table(slide, x, y, w, h, headers, rows, col_widths=None):
        ncols = len(headers); nrows = len(rows) + 1
        shape = slide.shapes.add_table(nrows, ncols, x, y, w, h)
        table = shape.table
        if col_widths:
            for i, cw in enumerate(col_widths):
                table.columns[i].width = cw
        for ci, header in enumerate(headers):
            cell = table.cell(0, ci)
            cell.fill.solid(); cell.fill.fore_color.rgb = TABLE_HEADER_BG
            cell.text = header
            for p in cell.text_frame.paragraphs:
                for r in p.runs:
                    r.font.bold = True; r.font.color.rgb = ACCENT
                    r.font.size = Pt(13); r.font.name = "Arial"
        for ri, row in enumerate(rows, start=1):
            for ci, val in enumerate(row):
                cell = table.cell(ri, ci)
                cell.fill.solid(); cell.fill.fore_color.rgb = BG
                cell.text = str(val) if val is not None else ""
                for p in cell.text_frame.paragraphs:
                    for r in p.runs:
                        r.font.color.rgb = LIGHT
                        r.font.size = Pt(11); r.font.name = "Arial"

    # ---------- 1: Cover ----------------------------------------------
    s = prs.slides.add_slide(BLANK); _bg(s)
    _txt(s, Inches(0.6), Inches(0.5), Inches(12), Inches(0.5),
         f"FLIGHT BRIEF — {brief.get('callsign', '')}", size=14, bold=True,
         color=ACCENT, align_center=True)
    _txt(s, Inches(0.6), Inches(2.0), Inches(12), Inches(1.4),
         brief.get("callsign", ""), size=56, bold=True, color=BRIGHT,
         align_center=True)
    _txt(s, Inches(0.6), Inches(3.6), Inches(12), Inches(0.5),
         f"{brief.get('count', '?')}× {brief.get('aircraft', '?')}  ·  "
         f"Role: {brief.get('role', '')}",
         size=18, color=DIM, align_center=True)
    _txt(s, Inches(0.6), Inches(4.4), Inches(12), Inches(0.5),
         f"Mission: {brief.get('mission_name', '')}",
         size=14, color=DIM, align_center=True)
    _txt(s, Inches(0.6), Inches(5.0), Inches(12), Inches(0.5),
         f"{brief.get('theater', '')}  ·  {brief.get('date', '')}  ·  "
         f"Takeoff {brief.get('time_zulu', '')}",
         size=14, color=DIM, align_center=True)

    # ---------- 2: Tasking --------------------------------------------
    s = prs.slides.add_slide(BLANK); _bg(s)
    _header(s, "TASKING")
    _txt(s, Inches(0.6), Inches(1.4), Inches(12.1), Inches(5.8),
         brief.get("tasking", ""), size=18, color=LIGHT)

    # ---------- 3: Route ----------------------------------------------
    s = prs.slides.add_slide(BLANK); _bg(s)
    _header(s, "ROUTE")
    wps = brief.get("waypoints") or []
    if wps:
        _table(
            s, Inches(0.6), Inches(1.4), Inches(12.1), Inches(5.4),
            ["#", "Name", "Alt (ft MSL)", "Speed (kt)", "Distance (nm)", "ETA (Z)"],
            [[w.get("number", ""), w.get("name", ""),
              w.get("altitude_ft", ""), w.get("speed_kt", ""),
              w.get("distance_nm", ""), w.get("eta_zulu", "")]
             for w in wps],
            col_widths=[Inches(0.7), Inches(3.5), Inches(2.0),
                        Inches(2.0), Inches(2.0), Inches(1.9)],
        )
    else:
        _txt(s, Inches(0.6), Inches(1.6), Inches(12), Inches(1),
             "No waypoints in mission file.", size=18, color=DIM, italic=True)

    # ---------- 3b: Route map (client-rendered PNG, optional) ---------
    rm = (brief.get("route_map_base64") or "").strip()
    if rm:
        try:
            import base64
            if rm.startswith("data:") and "," in rm:
                rm = rm.split(",", 1)[1]
            img_bytes = base64.b64decode(rm, validate=False)
            iw, ih = 560, 400  # captureRouteImage default aspect (7:5)
            try:
                from PIL import Image as _PImg
                with _PImg.open(io.BytesIO(img_bytes)) as _im:
                    iw, ih = _im.size
            except Exception:
                pass
            s = prs.slides.add_slide(BLANK); _bg(s)
            _header(s, "ROUTE MAP")
            avail_w, avail_h = Inches(12.1), Inches(5.6)
            scale = min(avail_w / iw, avail_h / ih)
            w = int(iw * scale); h = int(ih * scale)
            x = int((prs.slide_width - w) / 2); y = Inches(1.45)
            s.shapes.add_picture(io.BytesIO(img_bytes), x, y, width=w, height=h)
        except Exception:
            pass

    # ---------- 4: Comms + Fuel ---------------------------------------
    s = prs.slides.add_slide(BLANK); _bg(s)
    _header(s, "COMMS + FUEL")
    # Two columns side by side
    col1_x = Inches(0.6); col1_w = Inches(6.0)
    col2_x = Inches(7.0); col2_w = Inches(5.7)

    _txt(s, col1_x, Inches(1.4), col1_w, Inches(0.4),
         "COMMS", size=14, bold=True, color=ACCENT)
    comms_rows = [
        ("Primary",   f"{brief.get('frequency', '')} MHz" if brief.get('frequency') else ""),
        ("TACAN",     brief.get("tacan", "")),
        ("ICLS",      brief.get("icls", "")),
        ("Home Plate", brief.get("home_plate", "")),
        ("Divert",    brief.get("divert", "")),
    ]
    for i, (label, value) in enumerate(comms_rows):
        y = Inches(1.9 + i * 0.5)
        _txt(s, col1_x, y, Inches(2.0), Inches(0.4), label, size=13, color=DIM)
        _txt(s, col1_x + Inches(2.2), y, Inches(3.5), Inches(0.4),
             value or "—", size=15, color=LIGHT, bold=True)

    _txt(s, col2_x, Inches(1.4), col2_w, Inches(0.4),
         "FUEL LADDER", size=14, bold=True, color=ACCENT)
    fuel_rows = []
    _start = brief.get('fuel_start_lbs', 0)
    if _start:  # real T/O fuel from the loadout — lead with it when known
        fuel_rows.append(("T/O Fuel", f"{_start:,} lbs"))
    fuel_rows += [
        ("Joker",  f"{brief.get('fuel_joker_lbs', 0):,} lbs"),
        ("Bingo",  f"{brief.get('fuel_bingo_lbs', 0):,} lbs"),
        ("RTB",    f"{brief.get('fuel_rtb_lbs', 0):,} lbs"),
    ]
    for i, (label, value) in enumerate(fuel_rows):
        y = Inches(1.9 + i * 0.55)
        _txt(s, col2_x, y, Inches(2.0), Inches(0.4), label, size=13, color=DIM)
        _txt(s, col2_x + Inches(2.2), y, Inches(3.5), Inches(0.4),
             value, size=18, color=LIGHT, bold=True)
    _txt(s, col2_x, Inches(4.0), col2_w, Inches(0.4),
         "(Edit fuel values in the editor — defaults are placeholders)",
         size=10, color=DIM, italic=True)

    # This flight's own schedule (package timeline lives on the wing brief).
    tl = brief.get("timeline") or []
    if tl:
        _txt(s, col1_x, Inches(4.7), Inches(12.1), Inches(0.4),
             "SCHEDULE", size=14, bold=True, color=ACCENT)
        for i, row in enumerate(tl[:5]):
            y = Inches(5.2 + i * 0.42)
            _txt(s, col1_x, y, Inches(2.0), Inches(0.4),
                 row.get("phase", ""), size=13, color=DIM)
            _txt(s, col1_x + Inches(2.1), y, Inches(1.6), Inches(0.4),
                 row.get("time_zulu", ""), size=15, bold=True, color=LIGHT)
            _txt(s, col1_x + Inches(3.9), y, Inches(7.8), Inches(0.4),
                 row.get("note", ""), size=12, color=DIM)

    # ---------- 5: Notes (only if non-empty) ---------------------------
    notes = brief.get("notes") or ""
    if notes.strip():
        s = prs.slides.add_slide(BLANK); _bg(s)
        _header(s, "NOTES / SPECIAL INSTRUCTIONS")
        _txt(s, Inches(0.6), Inches(1.4), Inches(12.1), Inches(5.8),
             notes, size=15, color=LIGHT)

    # ---------- 6: Popup attack appendix (only if profiles exist) -------
    # Compact per-flight version of the wing-brief slide — same row layout,
    # same mini side-profile sketches, paged 4 profiles/slide. v1.17.8.
    flight_pops = brief.get("popup_attacks") or []
    if flight_pops:
        ATTACK_LABELS = {
            "type1":   "Type 1 Popup",
            "type2":   "Type 2 Popup",
            "type3":   "Type 3 Popup",
            "laydown": "Lay-Down",
            "loft":    "Loft (Toss)",
            "dive":    "Straight Dive",
        }
        ROWS_PER_SLIDE = 4
        n_pop = len(flight_pops)
        pop_pages = (n_pop + ROWS_PER_SLIDE - 1) // ROWS_PER_SLIDE
        BORDER = RGBColor(0x55, 0x55, 0x55)
        for pidx in range(pop_pages):
            s = prs.slides.add_slide(BLANK); _bg(s)
            head_label = "POPUP ATTACK" if pop_pages == 1 else f"POPUP ATTACK ({pidx + 1}/{pop_pages})"
            _header(s, head_label)
            P_TOP = Inches(1.4)
            P_ROW_H = Inches(1.35)
            page_slice = flight_pops[pidx * ROWS_PER_SLIDE:(pidx + 1) * ROWS_PER_SLIDE]
            for j, p in enumerate(page_slice):
                y = P_TOP + P_ROW_H * j
                atk = str(p.get("attackType") or "type1")
                atk_label = ATTACK_LABELS.get(atk, atk)
                name = str(p.get("name") or f"Attack {pidx * ROWS_PER_SLIDE + j + 1}")
                _txt(s, Inches(0.6), y, Inches(5.0), Inches(0.4),
                     name, size=15, bold=True, color=BRIGHT)
                _txt(s, Inches(5.6), y + Inches(0.05), Inches(2.4), Inches(0.4),
                     atk_label, size=12, bold=True, color=ACCENT)
                def _pf(k, default=""):
                    v = p.get(k)
                    return v if v is not None else default
                left_col = (
                    f"TGT elev:  {int(_pf('targetElevationFt') or 0):,} ft MSL\n"
                    f"VIP dist:  {_pf('vipDistanceNm')} NM\n"
                    f"Popup:     {int(_pf('popupAltitudeFtMsl') or 0):,} ft MSL  /  {_pf('popupAngleDeg')}°\n"
                    f"Offset:    {_pf('angleOffsetDeg')}°"
                )
                right_col = (
                    f"Dive ang:  {_pf('diveAngleDeg')}°\n"
                    f"Release:   {int(_pf('releaseAltitudeFtAgl') or 0):,} ft AGL  /  {_pf('releaseSpeedKts')} kt\n"
                    f"Ingress:   {int(_pf('ingressAltitudeFtAgl') or 0):,} ft AGL  /  {_pf('ingressSpeedKts')} kt\n"
                )
                _txt(s, Inches(0.6),  y + Inches(0.42), Inches(4.4), Inches(0.95),
                     left_col, size=12, color=LIGHT)
                _txt(s, Inches(5.1),  y + Inches(0.42), Inches(4.4), Inches(0.95),
                     right_col, size=12, color=LIGHT)
                _draw_popup_mini_profile(
                    s, p, x=Inches(9.6), y=y + Inches(0.4),
                    w=Inches(3.5), h=Inches(0.9),
                    accent=ACCENT, dim=DIM, light=LIGHT, border=BORDER,
                )
                if j < len(page_slice) - 1:
                    sep = s.shapes.add_shape(
                        MSO_SHAPE.RECTANGLE, Inches(0.6), y + P_ROW_H - Inches(0.05),
                        Inches(12.1), Inches(0.012),
                    )
                    sep.fill.solid(); sep.fill.fore_color.rgb = BORDER
                    sep.line.fill.background()

    out = io.BytesIO(); prs.save(out)
    return out.getvalue()


def _rasterize_pdf_via_ghostscript(
    pdf_bytes: bytes, target: Literal["png", "jpg"], dpi: int,
) -> List[bytes]:
    """Ghostscript fallback for environments without pypdfium2."""
    gs = shutil.which("gs") or shutil.which("gswin64c") or shutil.which("gswin32c")
    if not gs:
        raise RuntimeError(
            "Neither pypdfium2 nor Ghostscript found. "
            "Install pypdfium2 (`pip install pypdfium2`) for image export."
        )
    with tempfile.TemporaryDirectory() as tmp:
        tmpdir = Path(tmp)
        pdf_path = tmpdir / "in.pdf"
        pdf_path.write_bytes(pdf_bytes)
        out_pattern = tmpdir / f"page_%03d.{target}"
        device = "png16m" if target == "png" else "jpeg"
        cmd = [
            gs, "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER",
            f"-sDEVICE={device}", f"-r{dpi}",
            f"-sOutputFile={out_pattern}",
            str(pdf_path),
        ]
        subprocess.run(cmd, check=True, capture_output=True, timeout=60)
        images = sorted(tmpdir.glob(f"page_*.{target}"))
        return [p.read_bytes() for p in images]
