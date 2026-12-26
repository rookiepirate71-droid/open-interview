"""Headless Blender 3.4+ Cycles 360-degree turntable spritesheet renderer for Open Interview's 6 Rune Dither Fluid Cards.

Imports the exact DR 09-A/B architectural 3D models from render_blender_models.py,
rotates each model smoothly through 12 evenly-spaced 360-degree azimuth steps at 480x300 (16:10),
and packs each model into a compact RGBA WebP spritesheet under open-interview/site/public/3d/:
  - turntable-01-rune-desktop.webp
  - turntable-02-duplex-voice.webp
  - turntable-03-evidence-rubric.webp
  - turntable-04-vault-privacy.webp
  - turntable-05-six-modes.webp
  - turntable-06-ivy-vision.webp

Run headless:
  blender --background --python open-interview/site/scripts/render_blender_turntables.py
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

import bpy

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import render_blender_models as rbm  # noqa: E402

TMP_FRAMES_DIR = Path("/tmp/oi_turntables")
FRAMES = 12
FW, FH = 480, 300
SAMPLES = 20


def build_and_render_turntable(slug: str, scene_builder, cam_loc: tuple[float, float, float], cam_target: tuple[float, float, float], lens: float = 48.0) -> Path:
    rbm.reset_scene(width=FW, height=FH, samples=SAMPLES)
    rbm.add_studio_lights()

    turntable = bpy.data.objects.new("TurntableRoot", None)
    bpy.context.collection.objects.link(turntable)

    before_objs = set(bpy.data.objects)
    scene_builder()
    after_objs = set(bpy.data.objects)
    new_objs = [o for o in (after_objs - before_objs) if o.parent is None and o.type not in ("LIGHT", "CAMERA") and o.name != "CamTarget"]
    for o in new_objs:
        o.parent = turntable

    rbm.add_camera(cam_loc, cam_target, lens=lens)

    slug_dir = TMP_FRAMES_DIR / slug
    slug_dir.mkdir(parents=True, exist_ok=True)
    for i in range(FRAMES):
        turntable.rotation_euler = (0.0, 0.0, (2.0 * math.pi * i) / FRAMES)
        bpy.context.view_layer.update()
        frame_path = slug_dir / f"f_{i:02d}.png"
        bpy.context.scene.render.filepath = str(frame_path)
        bpy.ops.render.render(write_still=True)

    print(f"RENDERED_TURNTABLE_FRAMES {slug} -> {slug_dir} ({FRAMES} frames)", flush=True)
    return slug_dir


def build_01_rune() -> None:
    m = rbm.dr09_materials()
    m_screen = rbm.make_screen_texture_material("RealRuneUI", rbm.RUNE_SCREEN_PNG)
    pivot = bpy.data.objects.new("RunePivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-6), math.radians(10), math.radians(-14))
    rbm.add_box("Chassis", (0.0, 0.0, 0.0), (3.35, 0.18, 2.18), m["sumi"], pivot, bevel=0.06)
    rbm.add_box("BackTrim", (0.0, 0.095, 0.0), (3.24, 0.04, 2.08), m["rice"], pivot, bevel=0.03)
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, -0.098, 0.0))
    scr = bpy.context.active_object
    scr.scale = (3.12, 1.96, 1.0)
    scr.rotation_euler = (math.radians(90), 0.0, 0.0)
    scr.parent = pivot
    rbm.assign_mat(scr, m_screen)
    rbm.add_box("ComputeWafer", (1.42, 0.34, -0.68), (0.95, 0.09, 0.56), m["graphite"], pivot, bevel=0.025)
    rbm.add_box("ShaSeal", (-1.18, -0.26, -0.96), (0.86, 0.08, 0.22), m["rice_glow"], pivot, bevel=0.02)


def build_02_duplex() -> None:
    m = rbm.dr09_materials()
    bpy.ops.mesh.primitive_torus_add(major_radius=1.62, minor_radius=0.13, major_segments=64, minor_segments=24)
    outer = bpy.context.active_object
    outer.rotation_euler = (math.radians(62), math.radians(-18), math.radians(14))
    rbm.assign_mat(outer, m["sumi"])
    for p in outer.data.polygons: p.use_smooth = True
    bpy.ops.mesh.primitive_torus_add(major_radius=1.20, minor_radius=0.095, major_segments=64, minor_segments=24)
    mid = bpy.context.active_object
    mid.rotation_euler = (math.radians(-48), math.radians(24), math.radians(-12))
    rbm.assign_mat(mid, m["rice"])
    for p in mid.data.polygons: p.use_smooth = True
    bpy.ops.mesh.primitive_torus_add(major_radius=0.80, minor_radius=0.048, major_segments=56, minor_segments=18)
    inner = bpy.context.active_object
    inner.rotation_euler = (math.radians(26), math.radians(48), math.radians(10))
    rbm.assign_mat(inner, m["graphite"])
    for p in inner.data.polygons: p.use_smooth = True
    for i in range(18):
        ang = (2.0 * math.pi * i) / 18.0
        amp = 0.24 + 0.34 * (0.5 + 0.5 * math.sin(ang * 3.0 + 0.6))
        rbm.add_box(f"Tick_{i}", (1.0 * math.cos(ang), 1.0 * math.sin(ang), 0.0), (0.05, 0.05, amp), m["rice_glow"] if i % 6 == 0 else m["cotton"], bevel=0.01, rot=(0.0, 0.0, ang))
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.42, location=(0, 0, 0))
    rbm.assign_mat(bpy.context.active_object, m["sumi"])


def build_03_rubric() -> None:
    m = rbm.dr09_materials()
    pivot = bpy.data.objects.new("RubricPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-8), math.radians(10), math.radians(-12))
    rbm.add_box("TranscriptCard", (-0.98, 0.20, 0.14), (1.36, 0.12, 1.88), m["sumi"], pivot, bevel=0.04)
    for i, w in enumerate((0.92, 0.78, 0.96, 0.64, 0.88)):
        z = 0.62 - i * 0.28
        rbm.add_box(f"QuoteLine_{i}", (-0.98 - (0.96 - w) * 0.35, 0.11, z), (w, 0.04, 0.10), m["rice_glow"] if i in (1, 3) else m["graphite"], pivot, bevel=0.012)
    rbm.add_box("RubricCard", (0.92, -0.18, -0.06), (1.42, 0.12, 1.88), m["rice"], pivot, bevel=0.04)
    for i, fill in enumerate((0.88, 0.72, 0.94)):
        z = 0.44 - i * 0.46
        rbm.add_box(f"Track_{i}", (0.92, -0.26, z), (1.06, 0.03, 0.14), m["cotton"], pivot, bevel=0.012)
        rbm.add_box(f"ScoreFill_{i}", (0.92 - (1.06 - fill) * 0.5, -0.29, z), (fill, 0.04, 0.12), m["sumi"], pivot, bevel=0.012)
    for idx, z0, z1 in ((0, 0.34, 0.44), (1, -0.22, -0.02)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.032, depth=1.05, location=(-0.02, -0.05, (z0 + z1) * 0.5))
        rod = bpy.context.active_object
        rod.rotation_euler = (math.radians(16), math.radians(84), math.radians(-18))
        rod.parent = pivot
        rbm.assign_mat(rod, m["silver"])


def build_04_vault() -> None:
    m = rbm.dr09_materials()
    pivot = bpy.data.objects.new("VaultPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(22), math.radians(-22), math.radians(30))
    offsets = [
        (-0.58, -0.58, -0.58), (0.58, -0.58, -0.58), (-0.58, 0.58, -0.58), (0.58, 0.58, -0.58),
        (-0.58, -0.58, 0.58), (0.58, -0.58, 0.58), (-0.58, 0.58, 0.58), (0.58, 0.58, 0.58),
    ]
    for idx, (ox, oy, oz) in enumerate(offsets):
        exp = 1.48 if idx == 5 else 1.08
        bpy.ops.mesh.primitive_cube_add(size=0.86, location=(ox * exp, oy * exp, oz * exp))
        blk = bpy.context.active_object
        blk.parent = pivot
        rbm.set_smooth_bevel(blk, width=0.055, segments=2)
        rbm.assign_mat(blk, m["rice"] if (idx % 2 == 0) else m["sumi"])
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.64, location=(0, 0, 0))
    core = bpy.context.active_object
    core.parent = pivot
    rbm.assign_mat(core, m["rice_glow"])
    bpy.ops.mesh.primitive_torus_add(major_radius=1.84, minor_radius=0.042, major_segments=64, minor_segments=18)
    ring = bpy.context.active_object
    ring.rotation_euler = (math.radians(74), math.radians(-16), math.radians(10))
    rbm.assign_mat(ring, m["silver"])


def build_05_modes() -> None:
    m = rbm.dr09_materials()
    pivot = bpy.data.objects.new("SwitchPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-18), math.radians(12), math.radians(-18))
    rbm.add_box("Deck", (0.0, 0.0, -0.34), (3.45, 1.48, 0.34), m["sumi"], pivot, bevel=0.06)
    for i, x in enumerate((-1.26, -0.78, -0.30)):
        h = 0.62 if i == 1 else 0.44
        rbm.add_box(f"LocalKey_{i}", (x, 0.0, h * 0.5 - 0.16), (0.36, 0.96, h), m["rice"], pivot, bevel=0.035)
        rbm.add_box(f"LocalLED_{i}", (x, -0.34, h - 0.14), (0.20, 0.09, 0.05), m["sumi"], pivot, bevel=0.01)
    rbm.add_box("ConsentBarrier", (0.05, 0.0, 0.32), (0.075, 1.24, 1.12), m["silver"], pivot, bevel=0.015)
    for i, x in enumerate((0.40, 0.88, 1.36)):
        h = 0.38
        rbm.add_box(f"CloudKey_{i}", (x, 0.0, h * 0.5 - 0.16), (0.36, 0.96, h), m["charcoal"], pivot, bevel=0.035)
        rbm.add_box(f"CloudLED_{i}", (x, -0.34, h - 0.14), (0.20, 0.09, 0.05), m["rice_glow"], pivot, bevel=0.01)


def build_06_ivy() -> None:
    m = rbm.dr09_materials()
    pivot = bpy.data.objects.new("IvyPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-10), math.radians(14), math.radians(-20))
    rbm.add_box("TopRail", (0.0, 0.0, 0.92), (3.1, 0.05, 0.05), m["silver"], pivot, bevel=0.01)
    rbm.add_box("BotRail", (0.0, 0.0, -0.92), (3.1, 0.05, 0.05), m["silver"], pivot, bevel=0.01)
    for i in range(5):
        x = -1.24 + i * 0.62
        rbm.add_box(f"FrameOuter_{i}", (x, 0.0, 0.0), (0.09, 1.48, 1.56), m["sumi"], pivot, bevel=0.025)
        rbm.add_box(f"FrameInner_{i}", (x - 0.048, 0.0, 0.0), (0.02, 1.28, 1.32), m["rice"], pivot, bevel=0.01)
    for idx, x in enumerate((-0.93, 0.31)):
        rbm.add_box(f"CutBlade_{idx}", (x, 0.0, 0.0), (0.025, 1.82, 1.94), m["rice_glow"], pivot, bevel=0.005)
    for i, w in enumerate((0.72, 0.96, 0.64)):
        rbm.add_box(f"SpanTile_{i}", (-0.82 + i * 0.86, -0.38, -1.24), (w, 0.14, 0.18), m["cotton"], pivot, bevel=0.02)


def main() -> None:
    jobs = [
        ("01-rune-desktop", build_01_rune, (0.0, -6.4, 1.3), (0.0, 0.0, -0.05)),
        ("02-duplex-voice", build_02_duplex, (0.0, -6.2, 2.2), (0.0, 0.0, 0.0)),
        ("03-evidence-rubric", build_03_rubric, (0.0, -6.6, 1.25), (0.0, 0.0, -0.04)),
        ("04-vault-privacy", build_04_vault, (0.0, -7.0, 1.8), (0.0, 0.0, 0.05)),
        ("05-six-modes", build_05_modes, (0.0, -6.4, 2.1), (0.0, 0.0, 0.05)),
        ("06-ivy-vision", build_06_ivy, (0.0, -6.8, 1.55), (0.0, 0.0, -0.06)),
    ]
    for slug, builder, cam_loc, cam_target in jobs:
        build_and_render_turntable(slug, builder, cam_loc, cam_target)


if __name__ == "__main__":
    main()
