#!/usr/bin/env python3
"""
MAKNAZUL 'IRFAN FOUNDATION CONSULT — logo suite generator.

Builds the dynamic (animated) SVG logo family from real font outlines and
pure vector geometry, so every file is self-contained: no web fonts, no
external assets, no raster dependencies.

Outputs (written next to this script):
    maknazul-logo-dark.svg            horizontal lockup, animated, dark bg
    maknazul-logo-dark-static.svg     same, motion removed (print / PDF)
    maknazul-logo-light.svg           horizontal lockup, animated, light bg
    maknazul-logo-light-static.svg
    maknazul-logo-stacked-dark.svg    stacked lockup, animated, dark bg
    maknazul-logo-stacked-dark-static.svg
    maknazul-logo-stacked-light.svg   stacked lockup, animated, light bg
    maknazul-logo-stacked-light-static.svg
    maknazul-emblem.svg               emblem / app icon, animated
    maknazul-emblem-static.svg

Usage:
    pip install fonttools uharfbuzz brotli
    python3 brand/generate_logo.py

Fonts (Cinzel + Montserrat, SIL OFL) are shaped to outlines at generation
time; point the script at a directory holding the instances it expects via
MAKNAZUL_FONT_DIR (default /tmp/logo-fonts):
    Cinzel-600.ttf  Montserrat-500.ttf  Montserrat-400.ttf
"""

from __future__ import annotations

import math
import os
import re
import sys

from fontTools.misc.transform import Transform
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
import uharfbuzz as hb

# --------------------------------------------------------------------------
# configuration
# --------------------------------------------------------------------------

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = os.environ.get("MAKNAZUL_FONT_DIR", "/tmp/logo-fonts")

FONT_FILES = {
    "name": os.path.join(FONT_DIR, "Cinzel-600.ttf"),
    "sub": os.path.join(FONT_DIR, "Montserrat-500.ttf"),
    "tag": os.path.join(FONT_DIR, "Montserrat-400.ttf"),
}

# Brand palette — greens sampled from the Academy seal, gold matched to it.
GREEN_DEEP = "#042F19"   # seal green
GREEN_PANEL = "#0B4A2C"  # emblem field, centre
GREEN_ZONE = "#05331D"   # octagram wash
GREEN_ARCH = "#0A4A2C"   # doorway, top
GREEN_GLOW = "#15714B"   # doorway, bottom (light spilling out)
GOLD = "#CB9D43"         # brand gold
GOLD_LIGHT = "#E1B761"
GOLD_PALE = "#F2D998"
IVORY = "#F7F1E3"

# Wordmark text
NAME_TEXT = "MAKNAZUL ’IRFAN"
SUB_TEXT = "FOUNDATION CONSULT"
TAG_TEXT = "ISLAMIC CEREMONIES SERVICE"

# Horizontal lockup typography
NAME_SIZE = 54.0
NAME_TRACK = 2.5
SUB_SIZE = 23.0
SUB_TRACK = 7.0
TAG_SIZE = 13.0
TAG_TRACK = 4.6

# Stacked lockup typography
S_NAME_SIZE = 56.0
S_SUB_SIZE = 24.0
S_TAG_SIZE = 13.5

# Emblem geometry (viewBox 0 0 240 240, centre 120,120)
CX = CY = 120.0
R_DISC = 112.0
R_RING = 112.0
R_HAIR = 103.0
R_DASH = 92.5
R_STAR = 76.0
ARCH_W = 58.0
ARCH_BASE = 164.0
ARCH_SPRING = 118.0
CRES = (116.0, 104.0, 13.5, 5.4, -3.6, 11.6)  # cx, cy, R, dx, dy, r

# Animation tuning
SWEEP_EXTRA = 360.0  # px the shine travels past the wordmark


# --------------------------------------------------------------------------
# text → vector outline
# --------------------------------------------------------------------------

_shape_cache: dict = {}
_tt_cache: dict = {}


def _tt(font_file: str) -> TTFont:
    if font_file not in _tt_cache:
        _tt_cache[font_file] = TTFont(font_file)
    return _tt_cache[font_file]


def shape_text(font_key: str, text: str, size: float, tracking: float = 0.0):
    """Shape `text` with HarfBuzz (kerning included) and bake it to one SVG path.

    Returns (path_d, width_px). Baseline sits at y=0, first pen at x=0.
    """
    cache_key = (font_key, text, size, tracking)
    if cache_key in _shape_cache:
        return _shape_cache[cache_key]

    font_file = FONT_FILES[font_key]
    blob = hb.Blob.from_file_path(font_file)
    face = hb.Face(blob)
    hbfont = hb.Font(face)
    upem = face.upem
    hbfont.scale = (upem, upem)

    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(hbfont, buf)

    tt = _tt(font_file)
    glyph_set = tt.getGlyphSet()
    glyph_order = tt.getGlyphOrder()

    s = size / upem
    tr_units = tracking / s if s else 0.0
    x = 0.0
    parts: list[str] = []

    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        gname = glyph_order[info.codepoint]
        gx = (x + pos.x_offset) * s
        gy = -pos.y_offset * s
        pen = SVGPathPen(glyph_set)
        tpen = TransformPen(pen, Transform(s, 0.0, 0.0, -s, gx, gy))
        glyph_set[gname].draw(tpen)
        d = pen.getCommands()
        if d:
            parts.append(d)
        x += pos.x_advance + tr_units

    width = (x - tr_units) * s
    path = "".join(parts)
    result = (tidy(path), width)
    _shape_cache[cache_key] = result
    return result


_NUM_RE = re.compile(r"-?\d+\.\d+(?:[eE][-+]?\d+)?|-?\d+(?:[eE][-+]?\d+)?")


def _round_num(m: re.Match) -> str:
    v = float(m.group(0))
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def tidy(d: str) -> str:
    """Round path coordinates to 2 decimals to keep files small."""
    return _NUM_RE.sub(_round_num, d)


# --------------------------------------------------------------------------
# vector geometry
# --------------------------------------------------------------------------

def octagram(cx: float, cy: float, r: float) -> str:
    """Eight-point star (two overlapping squares — the khatim)."""
    inner = r * 0.76537
    pts = []
    for k in range(16):
        a = -math.pi / 2 + k * math.pi / 8
        rad = r if k % 2 == 0 else inner
        pts.append(f"{cx + rad * math.cos(a):.2f},{cy + rad * math.sin(a):.2f}")
    return "M" + "L".join(pts) + "Z"


def star_vertices(cx: float, cy: float, r: float, inner_ratio: float = 0.76537):
    """Vertices of the octagram (outer k, inner k+1 interleaved)."""
    inner = r * inner_ratio
    out = []
    for k in range(16):
        a = -math.pi / 2 + k * math.pi / 8
        rad = r if k % 2 == 0 else inner
        out.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
    return out


def pointed_arch(cx: float, base_y: float, w: float, spring_y: float):
    """Two-centred pointed arch (mihrab doorway). Returns (path, apex_y)."""
    hw = w / 2.0
    apex = spring_y - w * math.sqrt(3) / 2.0
    d = (
        f"M{cx - hw:.2f},{base_y:.2f}"
        f"L{cx - hw:.2f},{spring_y:.2f}"
        f"A{w:.2f},{w:.2f} 0 0 1 {cx:.2f},{apex:.2f}"
        f"A{w:.2f},{w:.2f} 0 0 1 {cx + hw:.2f},{spring_y:.2f}"
        f"L{cx + hw:.2f},{base_y:.2f}Z"
    )
    return d, apex


def _arc_flags(cx, cy, p, q, contain):
    """(large, sweep) for the arc p→q on circle (cx,cy) passing `contain`."""
    a_p = math.atan2(p[1] - cy, p[0] - cx)
    a_q = math.atan2(q[1] - cy, q[0] - cx)
    a_c = math.atan2(contain[1] - cy, contain[0] - cx)
    tau = 2 * math.pi
    span_cw = (a_q - a_p) % tau  # sweep = 1
    to_c = (a_c - a_p) % tau
    if to_c <= span_cw:
        sweep, span = 1, span_cw
    else:
        sweep, span = 0, (a_p - a_q) % tau
    large = 1 if span > math.pi - 1e-9 else 0
    return large, sweep


def crescent(cx, cy, r_out, dx, dy, r_in) -> str:
    """Lunar crescent: outer circle minus an offset circle."""
    d = math.hypot(dx, dy)
    ux, uy = dx / d, dy / d
    a = (d * d + r_out * r_out - r_in * r_in) / (2 * d)
    h = math.sqrt(max(r_out * r_out - a * a, 0.0))
    mx, my = cx + a * ux, cy + a * uy
    px, py = -uy, ux
    pa = (mx + h * px, my + h * py)
    pb = (mx - h * px, my - h * py)
    c2 = (cx + dx, cy + dy)
    l1, s1 = _arc_flags(cx, cy, pa, pb, (cx - r_out * ux, cy - r_out * uy))
    l2, s2 = _arc_flags(c2[0], c2[1], pb, pa, (c2[0] - r_in * ux, c2[1] - r_in * uy))
    return (
        f"M{pa[0]:.2f},{pa[1]:.2f}"
        f"A{r_out:.2f},{r_out:.2f} 0 {l1} {s1} {pb[0]:.2f},{pb[1]:.2f}"
        f"A{r_in:.2f},{r_in:.2f} 0 {l2} {s2} {pa[0]:.2f},{pa[1]:.2f}Z"
    )


def sparkle(cx: float, cy: float, s: float) -> str:
    """Four-point star (concave sides) — the twinkle accent."""
    k = s * 0.16
    return (
        f"M{cx:.2f},{cy - s:.2f}"
        f"Q{cx + k:.2f},{cy - k:.2f} {cx + s:.2f},{cy:.2f}"
        f"Q{cx + k:.2f},{cy + k:.2f} {cx:.2f},{cy + s:.2f}"
        f"Q{cx - k:.2f},{cy + k:.2f} {cx - s:.2f},{cy:.2f}"
        f"Q{cx - k:.2f},{cy - k:.2f} {cx:.2f},{cy - s:.2f}Z"
    )


# --------------------------------------------------------------------------
# emblem
# --------------------------------------------------------------------------

def emblem_defs(uid: str) -> str:
    return f"""  <defs>
    <radialGradient id="{uid}-panel" cx="50%" cy="42%" r="72%">
      <stop offset="0" stop-color="{GREEN_PANEL}"/>
      <stop offset="0.65" stop-color="#073B23"/>
      <stop offset="1" stop-color="{GREEN_DEEP}"/>
    </radialGradient>
    <linearGradient id="{uid}-arch" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{GREEN_ARCH}"/>
      <stop offset="1" stop-color="{GREEN_GLOW}"/>
    </linearGradient>
    <radialGradient id="{uid}-doorlight" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="{GOLD_PALE}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="{GOLD_PALE}" stop-opacity="0"/>
    </radialGradient>
    <filter id="{uid}-glow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="3.2"/>
    </filter>
    <clipPath id="{uid}-archclip"><path d="{ARCH_D}"/></clipPath>
  </defs>"""


ARCH_D, ARCH_APEX = pointed_arch(CX, ARCH_BASE, ARCH_W, ARCH_SPRING)
CRES_D = crescent(*CRES)
OCT_D = octagram(CX, CY, R_STAR)
OCT_VERTS = star_vertices(CX, CY, R_STAR)
INNER_VERTS = OCT_VERTS[1::2]

# two inner vertices get a twinkle
TW1, TW2 = INNER_VERTS[0], INNER_VERTS[5]


def emblem_body(uid: str) -> str:
    dots = []
    for i, (vx, vy) in enumerate(INNER_VERTS):
        cls = ""
        if (vx, vy) == TW1:
            cls = ' class="mk-tw"'
        elif (vx, vy) == TW2:
            cls = ' class="mk-tw mk-tw-b"'
        dots.append(f'<circle cx="{vx:.2f}" cy="{vy:.2f}" r="1.6" fill="{GOLD_PALE}"{cls}/>')

    return f"""  <g class="mk-em">
    <circle cx="{CX}" cy="{CY}" r="{R_DISC}" fill="url(#{uid}-panel)"/>
    <circle cx="{CX}" cy="{CY}" r="{R_RING}" fill="none" stroke="{GOLD}" stroke-width="3.4"/>
    <circle cx="{CX}" cy="{CY}" r="{R_HAIR}" fill="none" stroke="{GOLD_LIGHT}" stroke-width="1" opacity="0.6"/>
    <path d="{OCT_D}" fill="{GREEN_ZONE}" fill-opacity="0.5" stroke="{GOLD}" stroke-width="1.7" stroke-linejoin="round" class="mk-star"/>
    {''.join(dots)}
    <g clip-path="url(#{uid}-archclip)">
      <ellipse cx="{CX}" cy="146" rx="32" ry="26" fill="url(#{uid}-doorlight)"/>
    </g>
    <path d="{ARCH_D}" fill="url(#{uid}-arch)" stroke="{GOLD}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="{CRES_D}" fill="{GOLD_PALE}" filter="url(#{uid}-glow)" class="mk-glow"/>
    <path d="{CRES_D}" fill="{GOLD}"/>
    <path d="{sparkle(134.0, 94.0, 5.2)}" fill="{GOLD_PALE}" class="mk-tw"/>
    <path d="{sparkle(104.0, 74.0, 4.4)}" fill="{GOLD_LIGHT}" class="mk-tw mk-tw-b"/>
    <path d="{sparkle(136.0, 74.0, 4.4)}" fill="{GOLD_LIGHT}" class="mk-tw mk-tw-c"/>
    <circle cx="{CX}" cy="{CY}" r="{R_DASH}" fill="none" stroke="{GOLD_PALE}"
            stroke-width="2.1" stroke-linecap="round" stroke-dasharray="0.01 8.99"
            opacity="0.9" class="mk-ring"/>
  </g>"""


# --------------------------------------------------------------------------
# theming
# --------------------------------------------------------------------------

def gold_gradient(uid: str, theme: str) -> str:
    if theme == "dark":
        stops = (
            ('0', "#B8862B"), ('0.3', "#F0CE79"), ('0.5', "#FFF3D0"),
            ('0.7', "#E1B761"), ('1', "#B8862B"),
        )
    else:
        stops = (
            ('0', "#7E5B15"), ('0.32', "#C9971F"), ('0.5', "#E8C56A"),
            ('0.68', "#C9971F"), ('1', "#7E5B15"),
        )
    body = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'    <linearGradient id="{uid}-gold" x1="0" y1="0" x2="1" y2="0">{body}</linearGradient>'


def shine_gradient(uid: str) -> str:
    return (
        f'    <linearGradient id="{uid}-shine" x1="0" y1="0" x2="1" y2="0">'
        f'<stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/>'
        f'<stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0.85"/>'
        f'<stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>'
        f"</linearGradient>"
    )


def theme_colors(theme: str) -> dict:
    if theme == "dark":
        return dict(sub=IVORY, tag=GOLD_LIGHT, rule=GOLD, rule_op="0.55")
    return dict(sub="#063A21", tag="#8A651C", rule=GREEN_DEEP, rule_op="0.35")


# --------------------------------------------------------------------------
# animation stylesheet
# --------------------------------------------------------------------------

def animation_css(uid: str, sweep_px: float, has_text: bool = True) -> str:
    text_rules = ""
    sweep_rule = ""
    if has_text:
        text_rules = f"""    #{uid} .mk-t1 {{ animation-delay: 0.35s; }}
    #{uid} .mk-t2 {{ animation-delay: 0.52s; }}
    #{uid} .mk-t3 {{ animation-delay: 0.66s; }}
"""
        sweep_rule = f"""    #{uid} .mk-sweep {{ animation: mkSweep 7s ease-in-out infinite; }}
    @keyframes mkSweep {{
      0% {{ transform: translateX(0); }}
      55% {{ transform: translateX({sweep_px:.0f}px); }}
      55.01%, 100% {{ transform: translateX(0); }}
    }}
"""
    entrance_classes = ["mk-em"] + (["mk-t1", "mk-t2", "mk-t3"] if has_text else [])
    entrance_list = ", ".join(f"#{uid} .{c}" for c in entrance_classes)
    return f"""  <style>
    {entrance_list} {{
      animation: mkIn 0.75s cubic-bezier(0.22, 0.8, 0.3, 1) backwards;
    }}
    #{uid} .mk-em {{ animation-delay: 0.05s; }}
{text_rules}    #{uid} .mk-ring {{
      transform-box: fill-box; transform-origin: center;
      animation: mkSpin 90s linear infinite;
    }}
    #{uid} .mk-star {{
      transform-box: fill-box; transform-origin: center;
      animation: mkBreathe 7s ease-in-out infinite;
    }}
    #{uid} .mk-glow {{ animation: mkGlow 4.5s ease-in-out infinite; }}
    #{uid} .mk-tw {{
      transform-box: fill-box; transform-origin: center;
      animation: mkTw 3.4s ease-in-out infinite;
    }}
    #{uid} .mk-tw-b {{ animation-delay: 1.4s; }}
    #{uid} .mk-tw-c {{ animation-delay: 2.2s; }}
{sweep_rule}    @keyframes mkIn {{ from {{ opacity: 0; transform: translateY(6px); }} }}
    @keyframes mkSpin {{ to {{ transform: rotate(360deg); }} }}
    @keyframes mkBreathe {{ 0%, 100% {{ transform: scale(1); }} 50% {{ transform: scale(1.015); }} }}
    @keyframes mkGlow {{ 0%, 100% {{ opacity: 0.3; }} 50% {{ opacity: 0.7; }} }}
    @keyframes mkTw {{ 0%, 100% {{ transform: scale(1); opacity: 0.75; }} 50% {{ transform: scale(1.4); opacity: 1; }} }}
    @media (prefers-reduced-motion: reduce) {{
      #{uid} * {{ animation: none !important; }}
    }}
    @media print {{
      #{uid} * {{ animation: none !important; }}
    }}
  </style>"""


# --------------------------------------------------------------------------
# lockups
# --------------------------------------------------------------------------

def _rule(x: float, y: float, w: float, color: str, op: str, uid: str) -> str:
    """Hairline with a centred diamond."""
    cx = x + w / 2.0
    d = (
        f'<path d="M{cx:.2f},{y - 4.2:.2f}L{cx + 4.2:.2f},{y:.2f}'
        f"L{cx:.2f},{y + 4.2:.2f}L{cx - 4.2:.2f},{y:.2f}Z" f'" fill="{color}"/>'
    )
    return (
        f'    <g class="mk-t3">\n'
        f'      <rect x="{x:.2f}" y="{y - 0.6:.2f}" width="{w / 2 - 8:.2f}" height="1.2" rx="0.6" fill="{color}" opacity="{op}"/>\n'
        f'      <rect x="{cx + 8:.2f}" y="{y - 0.6:.2f}" width="{w / 2 - 8:.2f}" height="1.2" rx="0.6" fill="{color}" opacity="{op}"/>\n'
        f'      {d}\n'
        f"    </g>"
    )


def _text_group(cls: str, x: float, y: float, d: str, fill: str,
                inner: str = "") -> str:
    """Placement transform lives on the outer group; the animated class sits on
    an inner group with no transform attribute, so CSS entrance transforms can
    never override the layout."""
    return (
        f'    <g transform="translate({x:.1f},{y:.1f})">\n'
        f'      <g class="{cls}">\n'
        f'        <path d="{d}" fill="{fill}"/>{inner}\n'
        f"      </g>\n"
        f"    </g>"
    )


def build_lockup(uid: str, kind: str, theme: str, animated: bool) -> str:
    colors = theme_colors(theme)
    horizontal = kind == "horizontal"

    name_size = NAME_SIZE if horizontal else S_NAME_SIZE
    name_track = NAME_TRACK if horizontal else 2.6
    sub_size = SUB_SIZE if horizontal else S_SUB_SIZE
    sub_track = SUB_TRACK if horizontal else 7.2
    tag_size = TAG_SIZE if horizontal else S_TAG_SIZE

    name_d, name_w = shape_text("name", NAME_TEXT, name_size, name_track)
    sub_d, sub_w = shape_text("sub", SUB_TEXT, sub_size, sub_track)
    tag_d, tag_w = shape_text("tag", TAG_TEXT, tag_size, TAG_TRACK)

    gold = f"url(#{uid}-gold)"
    # shine polygon, in name-local coordinates (baseline at y = 0)
    sweep_poly = "M-320,-58L-140,-58L-78,22L-258,22Z"
    sweep = name_w + SWEEP_EXTRA
    title = "MAKNAZUL 'IRFAN FOUNDATION CONSULT — Islamic Ceremonies Service"
    label = f"{NAME_TEXT} {SUB_TEXT} — {TAG_TEXT}"

    if horizontal:
        # emblem left, type block right; block optically centred on y = 120
        ex = 6.0
        tx = ex + 240 + 32
        b1, b2, rule_y, b3 = 104.0, 144.0, 158.0, 174.0
        vw = math.ceil(tx + name_w + 26)
        vh = 240.0

        name_inner = (
            f'\n        <g clip-path="url(#{uid}-nameclip)">'
            f'\n          <path class="mk-sweep" d="{sweep_poly}" fill="url(#{uid}-shine)"/>'
            f"\n        </g>"
        )
        svg_body = (
            f'    <g transform="translate({ex:.0f},0)">\n'
            f"{emblem_body(uid)}\n"
            f"    </g>\n"
            + _text_group("mk-t1", tx, b1, name_d, gold, name_inner) + "\n"
            + _text_group("mk-t2", tx, b2, sub_d, colors["sub"]) + "\n"
            f'    <g transform="translate({tx:.0f},0)">\n'
            + _rule(0.0, rule_y, name_w, colors["rule"], colors["rule_op"], uid) + "\n"
            + "    </g>\n"
            + _text_group("mk-t3", tx, b3, tag_d, colors["tag"])
        )
    else:
        # stacked: emblem centred above centred type
        pad = 56.0
        vw = float(max(math.ceil(name_w + pad * 2), math.ceil(sub_w + pad * 2), 320))
        cx = vw / 2.0
        ey = 16.0
        b1, b2, rule_y, b3 = 318.0, 360.0, 375.0, 395.0
        vh = 424.0
        ex = cx - 120.0

        name_inner = (
            f'\n        <g clip-path="url(#{uid}-nameclip)">'
            f'\n          <path class="mk-sweep" d="{sweep_poly}" fill="url(#{uid}-shine)"/>'
            f"\n        </g>"
        )
        svg_body = (
            f'    <g transform="translate({ex:.1f},{ey:.0f})">\n'
            f"{emblem_body(uid)}\n"
            f"    </g>\n"
            + _text_group("mk-t1", cx - name_w / 2, b1, name_d, gold, name_inner) + "\n"
            + _text_group("mk-t2", cx - sub_w / 2, b2, sub_d, colors["sub"]) + "\n"
            f'    <g transform="translate({cx - name_w / 2:.1f},0)">\n'
            + _rule(0.0, rule_y, name_w, colors["rule"], colors["rule_op"], uid) + "\n"
            + "    </g>\n"
            + _text_group("mk-t3", cx - tag_w / 2, b3, tag_d, colors["tag"])
        )

    style = animation_css(uid, sweep) if animated else ""
    defs = (
        emblem_defs(uid) + "\n"
        "  <defs>\n"
        + gold_gradient(uid, theme) + "\n"
        + shine_gradient(uid) + "\n"
        + f'    <clipPath id="{uid}-nameclip"><path d="{name_d}"/></clipPath>\n'
        + "  </defs>"
    )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw:g} {vh:g}" '
        f'id="{uid}" role="img" aria-label="{label}">\n'
        f"  <title>{title}</title>\n"
        f"{defs}\n"
        f"{style}\n"
        f"{svg_body}\n"
        f"</svg>\n"
    )


def build_emblem_svg(uid: str, animated: bool) -> str:
    style = animation_css(uid, 0, has_text=False) if animated else ""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" '
        f'id="{uid}" role="img" aria-label="{NAME_TEXT} emblem">\n'
        f"  <title>MAKNAZUL 'IRFAN FOUNDATION CONSULT emblem</title>\n"
        f"{emblem_defs(uid)}\n"
        f"{style}\n"
        f"{emblem_body(uid)}\n"
        f"</svg>\n"
    )


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

def main() -> int:
    for key, path in FONT_FILES.items():
        if not os.path.exists(path):
            print(f"missing font [{key}]: {path}\n"
                  f"set MAKNAZUL_FONT_DIR or see module docstring", file=sys.stderr)
            return 1

    outputs = [
        ("maknazul-logo-dark.svg", build_lockup("mkd", "horizontal", "dark", True)),
        ("maknazul-logo-dark-static.svg", build_lockup("mkds", "horizontal", "dark", False)),
        ("maknazul-logo-light.svg", build_lockup("mkl", "horizontal", "light", True)),
        ("maknazul-logo-light-static.svg", build_lockup("mkls", "horizontal", "light", False)),
        ("maknazul-logo-stacked-dark.svg", build_lockup("mksd", "stacked", "dark", True)),
        ("maknazul-logo-stacked-dark-static.svg", build_lockup("mksds", "stacked", "dark", False)),
        ("maknazul-logo-stacked-light.svg", build_lockup("mksl", "stacked", "light", True)),
        ("maknazul-logo-stacked-light-static.svg", build_lockup("mksls", "stacked", "light", False)),
        ("maknazul-emblem.svg", build_emblem_svg("mke", True)),
        ("maknazul-emblem-static.svg", build_emblem_svg("mkes", False)),
    ]

    for name, content in outputs:
        out = os.path.join(HERE, name)
        with open(out, "w", encoding="utf-8") as f:
            f.write(content)
        print(f"wrote {name}  ({len(content) // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
