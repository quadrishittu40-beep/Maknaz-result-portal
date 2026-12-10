# MAKNAZUL ’IRFAN FOUNDATION CONSULT — Logo Suite

Dynamic (animated) vector identity for **MAKNAZUL ’IRFAN FOUNDATION CONSULT**,
the Islamic ceremonies service: nikkah, aqiqah, walimah, graduations and
related occasions.

The suite lives entirely in this folder, is generated from source geometry by
`generate_logo.py`, and shares its palette with the Academy seal in
`assets/` so both identities read as one family.

## The mark

| Element | Meaning |
|---|---|
| **Mihrab doorway** | The threshold every ceremony begins at — the Foundation “renders” the occasion, and the arch is its stage |
| **Crescent + light** | The crescent hangs in the doorway above a spill of gold light — faith, guidance, the Islamic calendar |
| **Eight-point khatim** | Two overlapping squares, jewelled at the inner vertices — classic Islamic geometry, framing the mark |
| **Orbiting dot ring** | The dynamic signature: 65 gold dots orbit once every 90 seconds |
| **Wordmark shimmer** | A single light sweep crosses the gold name every 7 seconds |

Entrance motion plays once on load (emblem → name → descriptor → tagline,
staggered). Ambient motion continues forever. Both stop for
`prefers-reduced-motion: reduce` and for `@media print`.

## Files

### Animated SVG (the deliverables)

| File | Surface | Layout |
|---|---|---|
| `maknazul-logo-dark.svg` | deep green / dark | horizontal |
| `maknazul-logo-light.svg` | ivory / white | horizontal |
| `maknazul-logo-stacked-dark.svg` | deep green / dark | stacked |
| `maknazul-logo-stacked-light.svg` | ivory / white | stacked |
| `maknazul-emblem.svg` | any (self-contained disc) | emblem only |

### Static twins (`*-static.svg`)

Pixel-identical at rest — every animation removed. Use them for print, PDF,
embroidery, engraving, or any tool that mishandles CSS animation.

### PNG exports (transparent)

- `maknazul-emblem-{32,64,144,192,256,512,1024}.png` — icons, PWA, favicon, app tiles
- `maknazul-logo-{dark,light}-2000.png` — high-res horizontal lockups
- `maknazul-logo-stacked-{dark,light}-1400.png` — high-res stacked lockups

### Open in a browser

`index.html` is a self-contained showcase (no network needed): all variants,
the size ladder, palette, and a motion on/off toggle.

## Using the logo

```html
<!-- animated, dark surface -->
<img src="brand/maknazul-logo-dark.svg" alt="MAKNAZUL ’IRFAN FOUNDATION CONSULT" width="816">

<!-- static, print / PDF -->
<img src="brand/maknazul-logo-light-static.svg" alt="…">
```

Inline the SVG (into HTML or React) when you need the animation to react to
page state, or to recolour via CSS. All text is already outlined to paths, so
no web fonts are required and nothing is fetched at runtime.

**Clear space:** keep at least the emblem’s inner-ring radius (≈ 40 px at
natural size) free on all sides. **Minimum sizes:** horizontal lockup
180 px wide; emblem 32 px.

## Palette

| Role | Hex |
|---|---|
| Seal Green (primary) | `#042F19` |
| Emblem field | `#0B4A2C` |
| Doorway light | `#15714B` |
| Foundation Gold | `#CB9D43` |
| Gold Light (highlights) | `#E1B761` |
| Gold Pale (dots, glow) | `#F2D998` |
| Ivory | `#F7F1E3` |

## Typography

- **Wordmark** — Cinzel SemiBold (Roman inscriptional caps), gold gradient
- **Descriptor** — Montserrat Medium, tracked +7
- **Tagline** — Montserrat Regular, tracked +4.6

Both are SIL OFL 1.1. Outlines are baked into the SVGs at generation time.

## Regenerating

```bash
pip install fonttools uharfbuzz brotli

# fonts: Cinzel-600.ttf, Montserrat-500.ttf, Montserrat-400.ttf
# (from https://github.com/google/fonts — ofl/cinzel, ofl/montserrat)
export MAKNAZUL_FONT_DIR=/path/to/fonts   # default /tmp/logo-fonts

python3 brand/generate_logo.py
```

Geometry (arch, crescent, octagram, sparkles) and typography metrics are all
computed — tweak the constants at the top of the script and re-run.
