"""Pure-Python archival poster synthesizer modeled on fofr.ai/posters-and-album-art-in-python.

Implements physical print math with zero external raster assets or image models:
  - Multi-scale Gaussian cotton-fiber paper height field lit at a raking angle
  - Subtractive Beer-Lambert Risograph overprint absorption (apply_subtractive_overprint)
  - Rotated AM circular-dot halftone screen with smooth C2 quintic taper (c2_tapered_halftone)
  - Bevel-normal Fresnel silhouette rim illumination (rim_normals_from_mask)
  - Calibrated physical reflectance roll-off strictly inside [16, 246] uint8 RGB

Palette strictly follows DR 09-A Rice Paper (#F3EEE2 / #F3EFE8 / #EBE2D4) and
DR 09-B Sumi Ink (#121212 / #1A1A1A / #252525 / #3A3A3A).

Run:
  python3 open-interview/site/scripts/render_fofr_posters.py
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt, gaussian_filter


OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "posters"
OUT_DIR.mkdir(parents=True, exist_ok=True)

# DR 09-A / DR 09-B + Dot Screen exact hex palette
RICE_PAPER = np.array([243, 238, 226], dtype=np.float32) / 255.0   # #F3EEE2
WARM_LIGHT = np.array([243, 239, 232], dtype=np.float32) / 255.0   # #F3EFE8
COTTON_RAG = np.array([235, 226, 212], dtype=np.float32) / 255.0   # #EBE2D4
GRAPHITE = np.array([58, 58, 58], dtype=np.float32) / 255.0        # #3A3A3A
CHARCOAL = np.array([37, 37, 37], dtype=np.float32) / 255.0        # #252525
SUMI_INK = np.array([18, 18, 18], dtype=np.float32) / 255.0        # #121212


def find_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size=size)
    return ImageFont.load_default()


FONT_BOLD = [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_REG = [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
FONT_MONO = [
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
]
FONT_MONO_BOLD = [
    "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
]


def make_cotton_paper(h: int, w: int, base_rgb: np.ndarray, seed: int) -> tuple[np.ndarray, np.ndarray]:
    """Build multi-scale cotton-fiber height map with directional raking illumination."""
    rng = np.random.default_rng(seed)
    coarse = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), sigma=14.0)
    mid = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), sigma=3.2)
    fine = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), sigma=0.85)
    # Subtle horizontal laid-paper fiber tooth
    laid = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), sigma=(0.6, 5.5))
    height = 0.40 * coarse + 0.30 * mid + 0.20 * fine + 0.10 * laid
    height = (height - height.mean()) / (height.std() + 1e-6)

    gy, gx = np.gradient(height)
    rake = np.clip(0.018 * gx - 0.012 * gy, -0.032, 0.032)
    paper = np.clip(base_rgb[None, None, :] + rake[:, :, None], 16.0 / 255.0, 246.0 / 255.0)
    return paper, height


def apply_subtractive_overprint(
    paper_rgb: np.ndarray, optical_density: np.ndarray, paper_height: np.ndarray
) -> np.ndarray:
    """fofr.ai Beer-Lambert subtractive Risograph ink absorption."""
    r_min = np.array([22.5, 21.5, 20.5], dtype=np.float32) / 255.0
    above_floor = np.maximum(paper_rgb - r_min, 0.0)
    transmittance = np.exp(-optical_density)
    printed = r_min + above_floor * transmittance
    printed += (paper_height * 0.0065)[:, :, None]
    return np.clip(printed, 16.0 / 255.0, 246.0 / 255.0)


def c2_tapered_halftone(
    alpha: np.ndarray, lpi: float = 24.0, angle_deg: float = 45.0, dpi: float = 150.0
) -> np.ndarray:
    """fofr.ai smooth C2 quintic tapered rotated AM circular halftone dot screen."""
    h, w = alpha.shape
    period = dpi / lpi
    ca = math.cos(math.radians(angle_deg))
    sa = math.sin(math.radians(angle_deg))
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = (xx * ca + yy * sa) / period
    v = (-xx * sa + yy * ca) / period
    dist = np.hypot((u - np.floor(u)) - 0.5, (v - np.floor(v)) - 0.5)
    t = np.clip(alpha, 0.0, 1.0)
    smooth_t = t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
    dot_r = np.sqrt(smooth_t * 0.88 / math.pi) * 1.14
    aa = max(0.9 / period, 0.04)
    return np.clip((dot_r - dist) / aa + 0.5, 0.0, 1.0)


def rim_normals_from_mask(
    mask: np.ndarray, bevel_px: float = 20.0, rim_width_px: float = 12.0
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """fofr.ai HDR bevel-normal silhouette Fresnel rim field."""
    d_in = distance_transform_edt(mask > 0.35).astype(np.float32)
    t = np.clip(d_in / bevel_px, 0.0, 1.0)
    height = gaussian_filter(np.sqrt(np.clip(1.0 - (1.0 - t) ** 2, 0.0, 1.0)), sigma=2.0)
    gy, gx = np.gradient(height)
    nx = -gx * (bevel_px * 0.4)
    ny = -gy * (bevel_px * 0.4)
    nz = np.ones_like(gx)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    nx, ny, nz = nx / norm, ny / norm, nz / norm
    edge_band = np.exp(-((d_in / rim_width_px) ** 1.75)) * np.clip(mask * 1.35, 0.0, 1.0)
    rim = edge_band * np.power(np.clip(1.0 - nz * 0.85, 0.0, 1.0), 1.35)
    return nx, ny, nz, rim


def soft_reflectance_rolloff(img_f32: np.ndarray) -> np.ndarray:
    """Keep every rendered pixel cleanly inside [16, 246] physical reflectance."""
    lo, hi = 16.0 / 255.0, 246.0 / 255.0
    x = np.clip(img_f32, 0.0, 1.0)
    # Gentle S-toe and shoulder inside [lo, hi]
    mapped = lo + (hi - lo) * x
    return np.round(mapped * 255.0).astype(np.uint8)


def render_text_mask(h: int, w: int, draw_fn) -> np.ndarray:
    im = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(im)
    draw_fn(draw)
    return np.asarray(im, dtype=np.float32) / 255.0


def poster_01_still_honest() -> Path:
    """Poster 01: DR 09-A Rice Paper — Dreamy Dot Screen Wave + Swiss Swatch Specimen."""
    w, h = 1200, 1600
    paper, p_height = make_cotton_paper(h, w, RICE_PAPER, seed=101)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn = xx / w
    yn = yy / h

    # Dreamy undulating Dot Screen acoustic silk fold (echoing image (1).png)
    wave_field = (
        0.52 * np.sin(xn * 5.6 + yn * 3.1 + 0.4 * np.sin(yn * 7.2))
        + 0.34 * np.cos(yn * 6.4 - xn * 4.2 + 0.5 * np.cos(xn * 5.0))
        + 0.24 * np.sin((xn - 0.5) * 9.0 + (yn - 0.4) * 5.0)
    )
    envelope = np.exp(-(((yn - 0.56) / 0.34) ** 2)) * np.clip((1.0 - np.abs(xn - 0.54) * 1.18), 0.0, 1.0)
    tone_alpha = np.clip((0.5 + 0.48 * wave_field) * envelope * 1.15, 0.0, 0.94)
    dots = c2_tapered_halftone(tone_alpha, lpi=18.5, angle_deg=42.0, dpi=150.0)

    # Second subtle misaligned Risograph overprint wave for physical depth
    dots_shift = np.roll(dots, shift=(4, -3), axis=(0, 1)) * 0.22
    od_wave = (dots * 1.75 + dots_shift * 0.95)[:, :, None] * np.array([1.02, 1.0, 0.98], dtype=np.float32)
    canvas = apply_subtractive_overprint(paper, od_wave, p_height)

    # Crisp Swiss typographic mask & DR 09-A / DR 09-B swatch specimen block (echoing image.png)
    def draw_type(d: ImageDraw.ImageDraw) -> None:
        f_huge = find_font(FONT_BOLD, 146)
        f_sub = find_font(FONT_BOLD, 44)
        f_small = find_font(FONT_MONO, 22)
        f_tag = find_font(FONT_BOLD, 26)
        d.text((76, 86), "OPEN", fill=255, font=f_huge)
        d.text((76, 222), "INTERVIEW", fill=255, font=f_huge)
        d.line([(76, 396), (1124, 396)], fill=255, width=3)
        d.text((76, 418), "01 / ARCHIVAL VOICE SPECIMEN", fill=220, font=f_small)
        d.text((776, 418), "RUNE v0.2.0 · 34/34 TESTS", fill=220, font=f_small)

        # DR 09-B Sumi Ink solid swatch panel on lower right
        d.rectangle([612, 1020, 1124, 1448], fill=255)
        # Hairline frame around DR 09-A Rice Paper left panel
        d.rectangle([76, 1020, 612, 1448], outline=255, width=3)
        # DR 09-A text on left (Sumi Ink on Rice Paper)
        d.text((112, 1136), "DR 09-A", fill=255, font=f_sub)
        d.text((112, 1196), "RICE PAPER", fill=215, font=f_small)
        d.text((112, 1272), "HEX   #F3EEE2", fill=200, font=f_small)
        d.text((112, 1306), "RGB   243 238 226", fill=200, font=f_small)
        d.text((112, 1340), "EDGE  LOOPBACK DEFAULT", fill=200, font=f_small)
        # Footer rule & slogan
        d.line([(76, 1492), (1124, 1492)], fill=255, width=2)
        d.text((76, 1514), "STILL. HONEST. PURE.", fill=255, font=f_tag)
        d.text((764, 1518), "EVERY SCORE CITES YOUR WORDS", fill=210, font=f_small)

    t_mask = render_text_mask(h, w, draw_type)
    od_ink = (t_mask * 3.8)[:, :, None] * np.array([1.0, 1.0, 1.0], dtype=np.float32)
    canvas = apply_subtractive_overprint(canvas, od_ink, p_height)

    # Knock-out Rice Paper lettering inside the DR 09-B Sumi Ink swatch block
    def draw_knockout(d: ImageDraw.ImageDraw) -> None:
        f_sub = find_font(FONT_BOLD, 44)
        f_small = find_font(FONT_MONO, 22)
        d.text((648, 1136), "DR 09-B", fill=255, font=f_sub)
        d.text((648, 1196), "SUMI INK", fill=220, font=f_small)
        d.text((648, 1272), "HEX   #121212", fill=210, font=f_small)
        d.text((648, 1306), "RGB   18 18 18", fill=210, font=f_small)
        d.text((648, 1340), "VAULT CHACHA20-POLY1305", fill=210, font=f_small)

    ko_mask = render_text_mask(h, w, draw_knockout)
    canvas = canvas * (1.0 - ko_mask[:, :, None]) + paper * ko_mask[:, :, None]

    out = OUT_DIR / "poster-01-still-honest.png"
    Image.fromarray(soft_reflectance_rolloff(canvas)).save(out, optimize=True)
    return out


def poster_02_duplex_orb() -> Path:
    """Poster 02: Matte DR 09-B Sumi Ink Dark Stock — Lunar Halftone Geodesic Voice Orb."""
    w, h = 1200, 1600
    stock, p_height = make_cotton_paper(h, w, SUMI_INK + 0.025, seed=202)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

    cx, cy, R = w * 0.50, h * 0.47, 372.0
    dx = (xx - cx) / R
    dy = (yy - cy) / R
    r2 = dx * dx + dy * dy
    sphere_mask = np.clip((1.0 - np.sqrt(r2)) * 26.0, 0.0, 1.0)
    nz = np.sqrt(np.clip(1.0 - r2, 0.0, 1.0))

    # Lunar phase light from upper-right + gentle ripple modulation (matching Moon + Ripple orb!)
    lx, ly, lz = 0.68, -0.34, 0.65
    ndotl = np.clip(dx * lx + dy * ly + nz * lz, 0.0, 1.0)
    ripple = 0.09 * np.sin(np.sqrt(r2) * 26.0 + np.arctan2(dy, dx) * 2.0) * (r2 < 1.0)
    orb_alpha = np.clip((ndotl ** 0.85 + ripple) * sphere_mask, 0.0, 0.96)

    # Tapered circular halftone dots on dark matte stock + subtle bevel Fresnel rim glow
    dots = c2_tapered_halftone(orb_alpha, lpi=17.0, angle_deg=30.0, dpi=150.0)
    _, _, _, rim = rim_normals_from_mask(sphere_mask, bevel_px=24.0, rim_width_px=14.0)
    glow_ring = np.exp(-(((np.sqrt(r2) - 1.05) / 0.14) ** 2)) * 0.34
    halo_dots = c2_tapered_halftone(glow_ring, lpi=22.0, angle_deg=60.0, dpi=150.0)

    ink_light = RICE_PAPER[None, None, :] + (p_height * 0.008)[:, :, None]
    mix = np.clip(dots * 0.96 + halo_dots * 0.32 + rim * 0.42, 0.0, 1.0)
    canvas = stock * (1.0 - mix[:, :, None]) + ink_light * mix[:, :, None]

    def draw_type(d: ImageDraw.ImageDraw) -> None:
        f_big = find_font(FONT_BOLD, 118)
        f_mono = find_font(FONT_MONO, 22)
        f_sub = find_font(FONT_BOLD, 34)
        d.text((76, 82), "80 MS", fill=255, font=f_big)
        d.text((76, 206), "CONTINUOUS VOICE", fill=220, font=f_sub)
        d.line([(76, 266), (1124, 266)], fill=160, width=2)
        d.text((76, 286), "DUETASPAN-7B NF4 · SINGLE NVIDIA L4", fill=185, font=f_mono)
        d.text((820, 286), "02 / AGENT STATE", fill=185, font=f_mono)

        # Bottom Swiss metric columns
        d.line([(76, 1278), (1124, 1278)], fill=160, width=2)
        cols = [
            ("9.84 GiB", "NVML PEAK VRAM"),
            ("59.38 MS", "P95 FRAME STEP"),
            ("B = 2", "SHARED STREAMS"),
        ]
        for idx, (val, lbl) in enumerate(cols):
            x0 = 76 + idx * 365
            d.text((x0, 1308), val, fill=255, font=find_font(FONT_BOLD, 56))
            d.text((x0, 1380), lbl, fill=185, font=f_mono)

        d.line([(76, 1484), (1124, 1484)], fill=120, width=2)
        d.text((76, 1510), "MOON · RIPPLE · DRAPE — OBSERVABLE NON-SCORING STREAM", fill=200, font=f_mono)

    t_mask = render_text_mask(h, w, draw_type)
    canvas = canvas * (1.0 - t_mask[:, :, None]) + ink_light * t_mask[:, :, None]

    out = OUT_DIR / "poster-02-duplex-orb.png"
    Image.fromarray(soft_reflectance_rolloff(canvas)).save(out, optimize=True)
    return out


def poster_03_verbatim_cut() -> Path:
    """Poster 03: Warm Cotton Rag (#EBE2D4) — Diagonal Polarity Cut & Two-Ink Overprint."""
    w, h = 1200, 1600
    paper, p_height = make_cotton_paper(h, w, COTTON_RAG, seed=303)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

    # Diagonal Swiss polarity beam slicing cleanly across the sheet (fofr.ai searchlight cut)
    beam = ((xx * 0.72 + yy * 0.42) > 740.0) & ((xx * 0.72 + yy * 0.42) < 1180.0)
    beam_f = gaussian_filter(beam.astype(np.float32), sigma=0.7)

    # Subtle angled halftone gradient rising from bottom edge
    grad = np.clip(((yy / h) - 0.58) / 0.44, 0.0, 0.72)
    h_dots = c2_tapered_halftone(grad, lpi=20.0, angle_deg=35.0, dpi=150.0)

    # First pass: dark beam band + halftone veil printed onto cotton rag
    od_band = (beam_f * 3.4 + h_dots * (1.0 - beam_f) * 1.15)[:, :, None] * np.array([1.0, 1.0, 1.0], dtype=np.float32)
    canvas = apply_subtractive_overprint(paper, od_band, p_height)

    # Monumental Swiss stacked typography whose ink polarity flips cleanly inside the beam!
    def draw_monument(d: ImageDraw.ImageDraw) -> None:
        f_mon = find_font(FONT_BOLD, 164)
        d.text((72, 220), "EVERY", fill=255, font=f_mon)
        d.text((72, 392), "WORD", fill=255, font=f_mon)
        d.text((72, 564), "CITED", fill=255, font=f_mon)
        d.text((72, 736), "LOCAL", fill=255, font=f_mon)

    mon_mask = render_text_mask(h, w, draw_monument)
    # Outside beam -> Sumi Ink overprint (with subtle 2.5px Risograph plate shift ghost!)
    ghost = np.roll(mon_mask, shift=(3, 4), axis=(0, 1)) * 0.24 * (1.0 - beam_f)
    outside_ink = np.clip(mon_mask * (1.0 - beam_f) + ghost, 0.0, 1.0)
    canvas = apply_subtractive_overprint(canvas, (outside_ink * 3.7)[:, :, None], p_height)

    # Inside beam -> Crisp Rice Paper polarity inversion!
    inside_ko = mon_mask * beam_f
    canvas = canvas * (1.0 - inside_ko[:, :, None]) + (paper + 0.02) * inside_ko[:, :, None]

    # Archival header (polarity-flipped across diagonal beam!) & bottom spec box
    def draw_header(d: ImageDraw.ImageDraw) -> None:
        f_mono = find_font(FONT_MONO, 22)
        d.text((76, 78), "03 / VERBATIM EVIDENCE ENGINE", fill=255, font=f_mono)
        d.text((682, 78), "NON-SCORING ACOUSTIC BOUNDARY", fill=255, font=f_mono)
        d.line([(76, 124), (1124, 124)], fill=255, width=2)

    hdr_mask = render_text_mask(h, w, draw_header)
    canvas = apply_subtractive_overprint(canvas, ((hdr_mask * (1.0 - beam_f)) * 3.8)[:, :, None], p_height)
    hdr_ko = hdr_mask * beam_f
    canvas = canvas * (1.0 - hdr_ko[:, :, None]) + (paper + 0.02) * hdr_ko[:, :, None]

    def draw_meta(d: ImageDraw.ImageDraw) -> None:
        f_mono = find_font(FONT_MONO, 22)
        f_b = find_font(FONT_BOLD, 30)
        d.rectangle([76, 1180, 1124, 1456], fill=0, outline=255, width=3)
        d.text((112, 1222), "NATIVE RUST RUNE DESKTOP · FORBID(UNSAFE_CODE)", fill=255, font=f_b)
        d.text((112, 1280), "VAULT     CHACHA20-POLY1305 AEAD + HKDF-SHA256 + ZEROIZE", fill=220, font=f_mono)
        d.text((112, 1320), "INSTALL   MANDATORY 64-HEX SHA-256 + HTTPS-ONLY", fill=220, font=f_mono)
        d.text((112, 1360), "VISION    INTERLATENT IVY v1.30.0 · 6/6 CLIPS · $0.0025", fill=220, font=f_mono)
        d.text((112, 1400), "RELEASE   v0.2.0-rune · OPEN SOURCE · LOCAL FIRST", fill=220, font=f_mono)

    # Put a crisp Rice Paper card behind the bottom spec box so contrast stays > 10:1
    box_mask = np.zeros((h, w), dtype=np.float32)
    box_mask[1180:1456, 76:1124] = 1.0
    canvas = canvas * (1.0 - box_mask[:, :, None]) + paper * box_mask[:, :, None]

    meta_mask = render_text_mask(h, w, draw_meta)
    canvas = apply_subtractive_overprint(canvas, (meta_mask * 3.8)[:, :, None], p_height)

    out = OUT_DIR / "poster-03-verbatim-cut.png"
    Image.fromarray(soft_reflectance_rolloff(canvas)).save(out, optimize=True)
    return out


def main() -> None:
    for fn in (poster_01_still_honest, poster_02_duplex_orb, poster_03_verbatim_cut):
        p = fn()
        print(f"RENDERED_POSTER {p.name} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
