#!/usr/bin/env python3
"""Render deterministic particle-motion posters for the repository README.

Requires Pillow. Every particle position is computed from the parameters below.
No external or AI-generated artwork is used.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "readme-posters"
PAPER = (243, 238, 226)
PAPER_SHADE = (235, 226, 212)
INK = (18, 18, 18)
GRAPHITE = (58, 58, 58)
ACCENT = (196, 55, 27)
CREAM = (247, 243, 234)
FONT_PATHS = {
    "display": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ),
    "mono": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ),
    "regular": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ),
}


def load_font(role: str, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in FONT_PATHS[role]:
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default(size=size)


def draw_label(draw: ImageDraw.ImageDraw, point: tuple[int, int], text: str, color: tuple[int, int, int]) -> None:
    draw.text(point, text.upper(), font=load_font("mono", 18), fill=color)


def draw_orbit(
    draw: ImageDraw.ImageDraw,
    center: tuple[float, float],
    phase: float,
    radius: float = 180,
    particle_count: int = 430,
    dark: bool = False,
) -> None:
    cx, cy = center
    base = CREAM if dark else INK
    muted = (150, 144, 132) if dark else (140, 132, 118)

    for orbit in range(3):
        orbit_radius = radius * (0.72 + orbit * 0.16)
        tilt = 0.62 + orbit * 0.11
        color = (ACCENT, base, muted)[orbit]
        count = particle_count + orbit * 70

        for index in range(count):
            angle = (math.tau * index / count) + phase * (0.35 + orbit * 0.14)
            wave = math.sin(angle * (4 + orbit) + phase * 1.7) * 9
            radial_jitter = math.sin(index * 12.9898 + orbit * 7.21) * 4
            distance = orbit_radius + wave + radial_jitter
            x = cx + math.cos(angle) * distance
            y = cy + math.sin(angle) * distance * tilt
            size = 1.4 + (index % 4) * 0.45
            dot_color = color if index % 7 else ACCENT
            draw.ellipse((x - size, y - size, x + size, y + size), fill=dot_color)

    for path in range(2):
        arc_radius = radius * (0.56 + path * 0.72)
        draw.arc(
            (
                cx - arc_radius,
                cy - arc_radius * 0.68,
                cx + arc_radius,
                cy + arc_radius * 0.68,
            ),
            start=int(20 + phase * 28 + path * 115),
            end=int(235 + phase * 28 + path * 115),
            fill=ACCENT if path == 0 else muted,
            width=1,
        )


def draw_paper_texture(image: Image.Image) -> None:
    draw = ImageDraw.Draw(image)
    width, height = image.size
    for y in range(0, height, 42):
        draw.line((0, y, width, y), fill=(239, 233, 219), width=1)
    draw.rectangle((26, 26, width - 27, height - 27), outline=(213, 204, 188), width=1)


def render_main_poster(phase: float) -> Image.Image:
    width, height = 1280, 720
    image = Image.new("RGB", (width, height), PAPER)
    draw_paper_texture(image)
    draw = ImageDraw.Draw(image)

    draw.rectangle((0, 0, width, 12), fill=ACCENT)
    draw_label(draw, (76, 65), "Open Interview / Rune Desktop", INK)
    draw.line((76, 103, width - 76, 103), fill=(213, 204, 188), width=1)

    draw.text((76, 170), "PRACTICE", font=load_font("display", 76), fill=INK)
    draw.text((76, 252), "OUT LOUD.", font=load_font("display", 76), fill=ACCENT)
    draw.text((80, 365), "A private practice space for", font=load_font("regular", 25), fill=GRAPHITE)
    draw.text((80, 402), "interviews, languages and speaking.", font=load_font("regular", 25), fill=GRAPHITE)

    draw_label(draw, (80, 522), "Windows preview · English (US) speech", GRAPHITE)
    draw_label(draw, (80, 558), "Optional local Ollama text coaching", GRAPHITE)
    draw.line((80, 610, 550, 610), fill=ACCENT, width=3)
    draw.text((80, 630), "RUST · LOCAL-FIRST · SIX PRACTICE MODES", font=load_font("mono", 16), fill=INK)

    draw_orbit(draw, (930, 390), phase, radius=205, particle_count=410)
    draw.ellipse((914, 374, 946, 406), fill=ACCENT)
    draw_label(draw, (830, 660), "RUNE / 01", INK)
    return image


def render_local_voice_poster() -> Image.Image:
    width, height = 720, 900
    image = Image.new("RGB", (width, height), INK)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, 14), fill=ACCENT)
    draw.rectangle((28, 28, width - 29, height - 29), outline=(70, 66, 60), width=1)
    draw_label(draw, (62, 64), "Rune Desktop / Local voice", CREAM)
    draw.text((60, 132), "VOICE", font=load_font("display", 68), fill=CREAM)
    draw.text((60, 206), "STAYS HERE.", font=load_font("display", 58), fill=ACCENT)
    draw_orbit(draw, (360, 500), 0.12, radius=145, particle_count=280, dark=True)
    draw.ellipse((349, 489, 371, 511), fill=ACCENT)
    draw.line((60, 734, 660, 734), fill=(70, 66, 60), width=1)
    draw.text((62, 758), "WINDOWS · ENGLISH (US) SPEECH", font=load_font("mono", 16), fill=CREAM)
    draw.text((62, 792), "Optional coach receives text only.", font=load_font("regular", 18), fill=(198, 193, 182))
    return image


def render_modes_poster() -> Image.Image:
    width, height = 720, 900
    image = Image.new("RGB", (width, height), PAPER)
    draw_paper_texture(image)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, 14), fill=ACCENT)
    draw_label(draw, (62, 62), "Rune / Practice spaces", INK)
    draw.text((60, 118), "SIX MODES", font=load_font("display", 56), fill=INK)
    draw.text((60, 181), "ONE PRACTICE SPACE", font=load_font("display", 35), fill=ACCENT)

    modes = ["INTERVIEW", "LANGUAGE", "SOCIAL SKILLS", "STUDY", "SPEECH PRACTICE", "FREE CONVERSATION"]
    centers = [(178, 350), (540, 350), (178, 545), (540, 545), (178, 740), (540, 740)]
    for index, (name, center) in enumerate(zip(modes, centers, strict=True)):
        cx, cy = center
        draw_orbit(draw, (cx, cy), index * 0.19, radius=54, particle_count=80, dark=False)
        draw.ellipse((cx - 4, cy - 4, cx + 4, cy + 4), fill=ACCENT)
        draw.text((cx - 96, cy + 76), name, font=load_font("mono", 13), fill=INK)
    return image


def render_study_poster() -> Image.Image:
    width, height = 720, 900
    image = Image.new("RGB", (width, height), PAPER_SHADE)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, 14), fill=ACCENT)
    draw.rectangle((28, 28, width - 29, height - 29), outline=(213, 204, 188), width=1)
    draw_label(draw, (62, 64), "Rune / Study mode", INK)
    draw.text((60, 132), "STAY WITH", font=load_font("display", 56), fill=INK)
    draw.text((60, 194), "YOUR NOTES.", font=load_font("display", 56), fill=ACCENT)
    draw_orbit(draw, (360, 500), 0.42, radius=148, particle_count=300)
    draw.ellipse((349, 489, 371, 511), fill=ACCENT)
    draw.line((60, 734, 660, 734), fill=(213, 204, 188), width=1)
    draw.text((62, 758), "SOURCE-GROUNDED RECALL", font=load_font("mono", 16), fill=INK)
    draw.text((62, 792), "Questions stay tied to material you add.", font=load_font("regular", 17), fill=GRAPHITE)
    return image


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    render_main_poster(0.0).save(OUTPUT / "rune-particle-poster.png", optimize=True)
    render_local_voice_poster().save(OUTPUT / "poster-local-voice.png", optimize=True)
    render_modes_poster().save(OUTPUT / "poster-six-modes.png", optimize=True)
    render_study_poster().save(OUTPUT / "poster-study-mode.png", optimize=True)

    frames = [render_main_poster(index * math.tau / 36) for index in range(36)]
    frames[0].save(
        OUTPUT / "rune-particle-motion.gif",
        save_all=True,
        append_images=frames[1:],
        duration=85,
        loop=0,
        optimize=True,
        disposal=2,
    )


if __name__ == "__main__":
    main()
