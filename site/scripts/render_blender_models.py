"""Headless Blender 3.4+ Cycles studio renderer tuned to DR 09-A Rice Paper (#F3EEE2) & DR 09-B Sumi Ink (#121212).

Renders six tactile Braun/Dieter-Rams-inspired monochrome architectural 3D feature mockups
with transparent alpha for Open Interview's Wrapped feature show-cards:
  1. card-01-rune-desktop.png    — Native Rust Rune Desktop (real compiled Rune UI UV-mapped)
  2. card-02-duplex-voice.png    — Continuous Full-Duplex NF4 Acoustic Gimbal Core
  3. card-03-evidence-rubric.png — Stepped Archival Transcript & Rubric Citation Plates
  4. card-04-vault-privacy.png   — Exploded ChaCha20-Poly1305 Ceramic & Sumi Vault Cube
  5. card-05-six-modes.png       — 6-Key Tactile Hardware Mode Switchbank
  6. card-06-ivy-vision.png      — Interlatent Ivy Cinema Frame Stack & Cut Planes

Run headless:
  blender --background --python open-interview/site/scripts/render_blender_models.py
"""
from __future__ import annotations

import math
import os
from pathlib import Path

import bpy


SITE_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = SITE_DIR / "public" / "3d"
OUT_DIR.mkdir(parents=True, exist_ok=True)
RUNE_SCREEN_PNG = SITE_DIR / "public" / "rune-ui-parchment.png"


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), alpha)


def reset_scene(width: int = 960, height: int = 720, samples: int = 56) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.018
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.use_denoising = False

    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.compression = 15

    scene.view_settings.view_transform = "Filmic"
    try:
        scene.view_settings.look = "Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.32

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = hex_rgba("#383632", 1.0)
        bg.inputs[1].default_value = 0.58


def make_material(
    name: str,
    hex_color: str,
    metallic: float = 0.0,
    roughness: float = 0.32,
    coat: float = 0.0,
    emission_hex: str | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Clearcoat" in bsdf.inputs:
        bsdf.inputs["Clearcoat"].default_value = coat
        bsdf.inputs["Clearcoat Roughness"].default_value = 0.10
    if emission_hex and emission_strength > 0.0:
        if "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = hex_rgba(emission_hex)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_screen_texture_material(name: str, image_path: Path) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Clearcoat" in bsdf.inputs:
        bsdf.inputs["Clearcoat"].default_value = 0.42
        bsdf.inputs["Clearcoat Roughness"].default_value = 0.08
    if image_path.exists():
        img = bpy.data.images.load(str(image_path))
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if "Emission" in bsdf.inputs:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission"])
            bsdf.inputs["Emission Strength"].default_value = 0.88
    else:
        bsdf.inputs["Base Color"].default_value = hex_rgba("#F3EEE2")
    return mat


def add_studio_lights() -> None:
    lights = [
        ("KeyLight", "AREA", (5.5, -5.0, 5.8), (math.radians(52), 0.0, math.radians(42)), 820.0, 4.6, "#FFF9EE"),
        ("RimLight", "AREA", (-5.2, 4.6, 4.2), (math.radians(66), 0.0, math.radians(-136)), 640.0, 3.4, "#F3EEE2"),
        ("UnderBounce", "AREA", (0.6, -5.8, -1.8), (math.radians(108), 0.0, math.radians(8)), 240.0, 5.0, "#EBE2D4"),
        ("TopSoft", "AREA", (0.0, 0.2, 7.2), (0.0, 0.0, 0.0), 300.0, 5.6, "#F3EFE8"),
    ]
    for name, ltype, loc, rot, energy, size, col in lights:
        ldata = bpy.data.lights.new(name=name, type=ltype)
        ldata.energy = energy
        ldata.color = hex_rgba(col)[:3]
        if ltype == "AREA":
            ldata.size = size
            ldata.shape = "RECTANGLE"
            ldata.size_y = size * 0.72
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        bpy.context.collection.objects.link(lobj)
        lobj.location = loc
        lobj.rotation_euler = rot


def add_camera(loc: tuple[float, float, float], target: tuple[float, float, float] = (0.0, 0.0, 0.0), lens: float = 48.0) -> None:
    cdata = bpy.data.cameras.new("StudioCam")
    cdata.lens = lens
    cobj = bpy.data.objects.new("StudioCam", cdata)
    bpy.context.collection.objects.link(cobj)
    cobj.location = loc
    bpy.context.scene.camera = cobj

    tgt = bpy.data.objects.new("CamTarget", None)
    bpy.context.collection.objects.link(tgt)
    tgt.location = target
    con = cobj.constraints.new(type="TRACK_TO")
    con.target = tgt
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"


def set_smooth_bevel(obj: bpy.types.Object, width: float = 0.03, segments: int = 3) -> None:
    bev = obj.modifiers.new(name="Bevel", type="BEVEL")
    bev.width = width
    bev.segments = segments
    bev.limit_method = "ANGLE"
    for poly in obj.data.polygons:
        poly.use_smooth = True


def assign_mat(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def add_box(
    name: str,
    loc: tuple[float, float, float],
    scale: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    bevel: float = 0.03,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    o.rotation_euler = rot
    if parent:
        o.parent = parent
    if bevel > 0:
        set_smooth_bevel(o, width=bevel, segments=3)
    assign_mat(o, mat)
    return o


def dr09_materials() -> dict[str, bpy.types.Material]:
    """Unified DR 09-A Rice Paper / DR 09-B Sumi Ink industrial design materials."""
    return {
        "sumi": make_material("SumiAnodized", "#141414", metallic=0.84, roughness=0.24, coat=0.40),
        "charcoal": make_material("CharcoalSteel", "#252525", metallic=0.76, roughness=0.28, coat=0.30),
        "graphite": make_material("BrushedGraphite", "#3A3A3A", metallic=0.68, roughness=0.32, coat=0.20),
        "cotton": make_material("CottonCeramic", "#EBE2D4", metallic=0.05, roughness=0.34, coat=0.25),
        "rice": make_material("RicePorcelain", "#F3EEE2", metallic=0.04, roughness=0.30, coat=0.32),
        "rice_glow": make_material("RiceFilament", "#F3EFE8", metallic=0.08, roughness=0.18, emission_hex="#F3EEE2", emission_strength=1.75),
        "silver": make_material("MachinedSilver", "#B8B2A6", metallic=0.90, roughness=0.24),
    }


def render_card_01_rune_desktop() -> Path:
    reset_scene()
    add_studio_lights()
    m = dr09_materials()
    m_screen = make_screen_texture_material("RealRuneUI", RUNE_SCREEN_PNG)

    pivot = bpy.data.objects.new("RunePivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-8), math.radians(15), math.radians(-18))

    add_box("Chassis", (0.0, 0.0, 0.0), (3.35, 0.18, 2.18), m["sumi"], pivot, bevel=0.06)
    add_box("BackTrim", (0.0, 0.095, 0.0), (3.24, 0.04, 2.08), m["rice"], pivot, bevel=0.03)

    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, -0.098, 0.0))
    scr = bpy.context.active_object
    scr.name = "RuneScreenPlane"
    scr.scale = (3.12, 1.96, 1.0)
    scr.rotation_euler = (math.radians(90), 0.0, 0.0)
    scr.parent = pivot
    assign_mat(scr, m_screen)

    add_box("ComputeWafer", (1.42, 0.34, -0.68), (0.95, 0.09, 0.56), m["graphite"], pivot, bevel=0.025)
    add_box("ShaSeal", (-1.18, -0.26, -0.96), (0.86, 0.08, 0.22), m["rice_glow"], pivot, bevel=0.02)

    add_camera((0.0, -7.2, 1.45), (0.05, 0.0, -0.05), lens=48.0)
    out = OUT_DIR / "card-01-rune-desktop.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_02_duplex_voice() -> Path:
    reset_scene()
    add_studio_lights()
    m = dr09_materials()

    bpy.ops.mesh.primitive_torus_add(major_radius=1.62, minor_radius=0.13, major_segments=96, minor_segments=32)
    outer = bpy.context.active_object
    outer.rotation_euler = (math.radians(62), math.radians(-18), math.radians(14))
    assign_mat(outer, m["sumi"])
    for p in outer.data.polygons:
        p.use_smooth = True

    bpy.ops.mesh.primitive_torus_add(major_radius=1.20, minor_radius=0.095, major_segments=96, minor_segments=32)
    mid = bpy.context.active_object
    mid.rotation_euler = (math.radians(-48), math.radians(24), math.radians(-12))
    assign_mat(mid, m["rice"])
    for p in mid.data.polygons:
        p.use_smooth = True

    bpy.ops.mesh.primitive_torus_add(major_radius=0.80, minor_radius=0.048, major_segments=84, minor_segments=24)
    inner = bpy.context.active_object
    inner.rotation_euler = (math.radians(26), math.radians(48), math.radians(10))
    assign_mat(inner, m["graphite"])
    for p in inner.data.polygons:
        p.use_smooth = True

    for i in range(24):
        ang = (2.0 * math.pi * i) / 24.0
        amp = 0.22 + 0.34 * (0.5 + 0.5 * math.sin(ang * 3.0 + 0.6))
        r = 1.00
        add_box(
            f"Tick_{i}",
            (r * math.cos(ang), r * math.sin(ang), 0.0),
            (0.044, 0.044, amp),
            m["rice_glow"] if i % 6 == 0 else (m["cotton"] if i % 2 == 0 else m["silver"]),
            bevel=0.01,
            rot=(0.0, 0.0, ang),
        )

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.42, location=(0, 0, 0))
    core = bpy.context.active_object
    assign_mat(core, m["sumi"])

    bpy.ops.mesh.primitive_torus_add(major_radius=0.54, minor_radius=0.022, major_segments=72, minor_segments=16)
    halo = bpy.context.active_object
    halo.rotation_euler = (math.radians(82), math.radians(12), 0.0)
    assign_mat(halo, m["rice_glow"])
    for p in halo.data.polygons:
        p.use_smooth = True

    add_camera((0.0, -7.2, 2.5), (0.0, 0.0, 0.0), lens=48.0)
    out = OUT_DIR / "card-02-duplex-voice.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_03_evidence_rubric() -> Path:
    reset_scene()
    add_studio_lights()
    m = dr09_materials()

    pivot = bpy.data.objects.new("RubricPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-10), math.radians(14), math.radians(-16))

    add_box("TranscriptCard", (-0.98, 0.20, 0.14), (1.36, 0.12, 1.88), m["sumi"], pivot, bevel=0.04)
    for i, w in enumerate((0.92, 0.78, 0.96, 0.64, 0.88)):
        z = 0.62 - i * 0.28
        mat = m["rice_glow"] if i in (1, 3) else m["graphite"]
        add_box(f"QuoteLine_{i}", (-0.98 - (0.96 - w) * 0.35, 0.11, z), (w, 0.04, 0.10), mat, pivot, bevel=0.012)

    add_box("RubricCard", (0.92, -0.18, -0.06), (1.42, 0.12, 1.88), m["rice"], pivot, bevel=0.04)
    for i, fill in enumerate((0.88, 0.72, 0.94)):
        z = 0.44 - i * 0.46
        add_box(f"Track_{i}", (0.92, -0.26, z), (1.06, 0.03, 0.14), m["cotton"], pivot, bevel=0.012)
        add_box(
            f"ScoreFill_{i}",
            (0.92 - (1.06 - fill) * 0.5, -0.29, z),
            (fill, 0.04, 0.12),
            m["sumi"],
            pivot,
            bevel=0.012,
        )

    for idx, z0, z1 in ((0, 0.34, 0.44), (1, -0.22, -0.02)):
        dx, dy, dz = 0.96, -0.34, z1 - z0
        length = math.sqrt(dx * dx + dy * dy + dz * dz)
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24, radius=0.030, depth=length, location=(-0.02, -0.05, (z0 + z1) * 0.5)
        )
        rod = bpy.context.active_object
        rod.name = f"CitationRod_{idx}"
        rod.rotation_euler = (math.radians(16), math.radians(90 - math.degrees(math.atan2(dz, dx))), math.radians(-18))
        rod.parent = pivot
        assign_mat(rod, m["silver"])

    add_box("DiscardedChip", (-1.22, -0.45, -1.06), (0.74, 0.07, 0.20), m["graphite"], pivot, bevel=0.02, rot=(0.0, 0.0, math.radians(-12)))

    add_camera((0.0, -7.4, 1.35), (0.0, 0.0, -0.04), lens=48.0)
    out = OUT_DIR / "card-03-evidence-rubric.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_04_vault_privacy() -> Path:
    reset_scene()
    add_studio_lights()
    m = dr09_materials()

    pivot = bpy.data.objects.new("VaultPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(24), math.radians(-26), math.radians(34))

    offsets = [
        (-0.58, -0.58, -0.58),
        (0.58, -0.58, -0.58),
        (-0.58, 0.58, -0.58),
        (0.58, 0.58, -0.58),
        (-0.58, -0.58, 0.58),
        (0.58, -0.58, 0.58),
        (-0.58, 0.58, 0.58),
        (0.58, 0.58, 0.58),
    ]
    for idx, (ox, oy, oz) in enumerate(offsets):
        exp = 1.48 if idx == 5 else 1.08
        bpy.ops.mesh.primitive_cube_add(size=0.86, location=(ox * exp, oy * exp, oz * exp))
        blk = bpy.context.active_object
        blk.parent = pivot
        set_smooth_bevel(blk, width=0.055, segments=3)
        assign_mat(blk, m["rice"] if (idx % 2 == 0) else m["sumi"])

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.64, location=(0, 0, 0))
    core = bpy.context.active_object
    core.parent = pivot
    assign_mat(core, m["rice_glow"])

    bpy.ops.mesh.primitive_torus_add(major_radius=1.84, minor_radius=0.040, major_segments=96, minor_segments=24)
    ring = bpy.context.active_object
    ring.rotation_euler = (math.radians(74), math.radians(-16), math.radians(10))
    assign_mat(ring, m["silver"])
    for p in ring.data.polygons:
        p.use_smooth = True

    add_camera((0.0, -7.8, 1.9), (0.0, 0.0, 0.05), lens=48.0)
    out = OUT_DIR / "card-04-vault-privacy.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_05_six_modes() -> Path:
    reset_scene()
    add_studio_lights()
    m = dr09_materials()

    pivot = bpy.data.objects.new("SwitchPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-22), math.radians(14), math.radians(-24))

    add_box("Deck", (0.0, 0.0, -0.34), (3.45, 1.48, 0.34), m["sumi"], pivot, bevel=0.06)

    for i, x in enumerate((-1.26, -0.78, -0.30)):
        h = 0.62 if i == 1 else 0.44
        add_box(f"LocalKey_{i}", (x, 0.0, h * 0.5 - 0.16), (0.36, 0.96, h), m["rice"], pivot, bevel=0.035)
        add_box(f"LocalLED_{i}", (x, -0.34, h - 0.14), (0.20, 0.09, 0.05), m["sumi"], pivot, bevel=0.01)

    add_box("ConsentBarrier", (0.05, 0.0, 0.32), (0.075, 1.24, 1.12), m["silver"], pivot, bevel=0.015)

    for i, x in enumerate((0.40, 0.88, 1.36)):
        h = 0.38
        add_box(f"CloudKey_{i}", (x, 0.0, h * 0.5 - 0.16), (0.36, 0.96, h), m["charcoal"], pivot, bevel=0.035)
        add_box(f"CloudLED_{i}", (x, -0.34, h - 0.14), (0.20, 0.09, 0.05), m["rice_glow"], pivot, bevel=0.01)

    add_camera((0.0, -7.2, 2.3), (0.0, 0.0, 0.05), lens=48.0)
    out = OUT_DIR / "card-05-six-modes.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_06_ivy_vision() -> Path:
    reset_scene()
    add_studio_lights()
    m = dr09_materials()

    pivot = bpy.data.objects.new("IvyPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-12), math.radians(18), math.radians(-26))

    add_box("TopRail", (0.0, 0.0, 0.92), (3.1, 0.05, 0.05), m["silver"], pivot, bevel=0.01)
    add_box("BotRail", (0.0, 0.0, -0.92), (3.1, 0.05, 0.05), m["silver"], pivot, bevel=0.01)

    for i in range(5):
        x = -1.24 + i * 0.62
        add_box(f"FrameOuter_{i}", (x, 0.0, 0.0), (0.09, 1.48, 1.56), m["sumi"], pivot, bevel=0.025)
        add_box(f"FrameInner_{i}", (x - 0.048, 0.0, 0.0), (0.02, 1.28, 1.32), m["rice"], pivot, bevel=0.01)

    for idx, x in enumerate((-0.93, 0.31)):
        add_box(f"CutBlade_{idx}", (x, 0.0, 0.0), (0.025, 1.82, 1.94), m["rice_glow"], pivot, bevel=0.005)

    for i, w in enumerate((0.72, 0.96, 0.64)):
        add_box(f"SpanTile_{i}", (-0.82 + i * 0.86, -0.38, -1.24), (w, 0.14, 0.18), m["cotton"], pivot, bevel=0.02)

    add_camera((0.0, -7.6, 1.65), (0.0, 0.0, -0.08), lens=48.0)
    out = OUT_DIR / "card-06-ivy-vision.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def main() -> None:
    targets = [
        ("card-01-rune-desktop", render_card_01_rune_desktop),
        ("card-02-duplex-voice", render_card_02_duplex_voice),
        ("card-03-evidence-rubric", render_card_03_evidence_rubric),
        ("card-04-vault-privacy", render_card_04_vault_privacy),
        ("card-05-six-modes", render_card_05_six_modes),
        ("card-06-ivy-vision", render_card_06_ivy_vision),
    ]
    only = os.environ.get("BLENDER_ONLY", "").strip()
    for name, fn in targets:
        if only and name != only:
            continue
        p = fn()
        print(f"RENDERED {name} -> {p} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
