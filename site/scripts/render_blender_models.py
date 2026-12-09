"""Headless Blender 3.4+ Cycles studio renderer for Open Interview's 6 Spotify-Wrapped-style feature show-cards.

Generates six minimalist, architectural, zero-clipping RGBA studio 3D feature mockups
matching Open Interview's Studio Obsidian & Editorial Parchment palettes:
  1. card-01-rune-desktop.png    — Native Rust Rune Desktop (with real compiled Rune UI UV-mapped!)
  2. card-02-duplex-voice.png    — Continuous Full-Duplex NF4 Voice Resonator (DuetaSpan-7B)
  3. card-03-evidence-rubric.png — Evidence-Cited Rubric Cards linked by oxblood transcript pins
  4. card-04-vault-privacy.png   — Exploded ChaCha20-Poly1305 AEAD Vault & Loopback Shield
  5. card-05-six-modes.png       — 6-Mode Tactile Local / Redaction Wall / Opt-In Cloud Switchbank
  6. card-06-ivy-vision.png      — Interlatent Ivy Floating Frame Stack & Scene-Cut Laser Planes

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
RUNE_SCREEN_PNG = SITE_DIR / "public" / "rune-ui-obsidian.png"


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
    scene.view_settings.exposure = 0.25

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = hex_rgba("#2F2B26", 1.0)
        bg.inputs[1].default_value = 0.52


def make_material(
    name: str,
    hex_color: str,
    metallic: float = 0.0,
    roughness: float = 0.34,
    coat: float = 0.0,
    emission_hex: str | None = None,
    emission_strength: float = 0.0,
    transmission: float = 0.0,
    alpha: float = 1.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if "Clearcoat" in bsdf.inputs:
        bsdf.inputs["Clearcoat"].default_value = coat
        bsdf.inputs["Clearcoat Roughness"].default_value = 0.10
    if transmission > 0.0 and "Transmission" in bsdf.inputs:
        bsdf.inputs["Transmission"].default_value = transmission
        bsdf.inputs["IOR"].default_value = 1.46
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
    bsdf.inputs["Roughness"].default_value = 0.18
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Clearcoat" in bsdf.inputs:
        bsdf.inputs["Clearcoat"].default_value = 0.45
        bsdf.inputs["Clearcoat Roughness"].default_value = 0.08
    if image_path.exists():
        img = bpy.data.images.load(str(image_path))
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if "Emission" in bsdf.inputs:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission"])
            bsdf.inputs["Emission Strength"].default_value = 0.92
    else:
        bsdf.inputs["Base Color"].default_value = hex_rgba("#EFE8DA")
    return mat


def add_studio_lights() -> None:
    lights = [
        ("KeyLight", "AREA", (5.5, -5.0, 5.8), (math.radians(52), 0.0, math.radians(42)), 760.0, 4.4, "#FFF7EC"),
        ("RimLight", "AREA", (-5.2, 4.6, 4.2), (math.radians(66), 0.0, math.radians(-136)), 580.0, 3.2, "#EAE0D2"),
        ("AccentFill", "AREA", (0.8, -5.8, -1.8), (math.radians(108), 0.0, math.radians(8)), 220.0, 4.8, "#D9534F"),
        ("TopSoft", "AREA", (0.0, 0.2, 7.2), (0.0, 0.0, 0.0), 260.0, 5.5, "#F5EFE4"),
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


def render_card_01_rune_desktop() -> Path:
    """Card 01: Native Rust Rune Desktop Slab displaying REAL compiled Lavapipe Vulkan UI."""
    reset_scene()
    add_studio_lights()

    m_chassis = make_material("AnodizedSlate", "#1C1A18", metallic=0.82, roughness=0.24, coat=0.4)
    m_rim = make_material("WarmBoneEdge", "#EAE2D4", metallic=0.14, roughness=0.30, coat=0.25)
    m_oxblood = make_material("VulkanOxblood", "#B53331", metallic=0.40, roughness=0.22, coat=0.55, emission_hex="#D9534F", emission_strength=1.5)
    m_emerald = make_material("VerifiedEmerald", "#46A074", metallic=0.32, roughness=0.22, emission_hex="#52B788", emission_strength=1.8)
    m_screen = make_screen_texture_material("RealRuneUI", RUNE_SCREEN_PNG)

    pivot = bpy.data.objects.new("RunePivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-8), math.radians(15), math.radians(-18))

    # Brushed anodized aluminum hardware chassis + bone precision backplate
    add_box("Chassis", (0.0, 0.0, 0.0), (3.35, 0.18, 2.18), m_chassis, pivot, bevel=0.06)
    add_box("BackTrim", (0.0, 0.095, 0.0), (3.24, 0.04, 2.08), m_rim, pivot, bevel=0.03)

    # Real compiled Rune UI plane UV-mapped directly onto the front display face
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, -0.098, 0.0))
    scr = bpy.context.active_object
    scr.name = "RuneScreenPlane"
    scr.scale = (3.12, 1.96, 1.0)
    scr.rotation_euler = (math.radians(90), 0.0, 0.0)
    scr.parent = pivot
    assign_mat(scr, m_screen)

    # Floating GPU Vulkan compute wafer (behind-right) & SHA-256 emerald pill (bottom-left)
    add_box("VulkanChip", (1.42, 0.34, -0.68), (0.95, 0.09, 0.56), m_oxblood, pivot, bevel=0.025)
    add_box("ShaBadge", (-1.18, -0.26, -0.96), (0.86, 0.08, 0.22), m_emerald, pivot, bevel=0.02)

    add_camera((0.0, -7.2, 1.45), (0.05, 0.0, -0.05), lens=48.0)
    out = OUT_DIR / "card-01-rune-desktop.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_02_duplex_voice() -> Path:
    """Card 02: Continuous Full-Duplex NF4 Voice Resonator (zero-clipping framing)."""
    reset_scene()
    add_studio_lights()

    m_obsidian = make_material("ObsidianMetal", "#1B1917", metallic=0.84, roughness=0.24, coat=0.40)
    m_bone = make_material("ArchivalBone", "#EDE5D7", metallic=0.08, roughness=0.32, coat=0.22)
    m_oxblood = make_material("OxbloodSignal", "#C94440", metallic=0.35, roughness=0.20, coat=0.6, emission_hex="#D9534F", emission_strength=2.2)
    m_emerald = make_material("EmeraldSync", "#48A87A", metallic=0.25, roughness=0.20, coat=0.5, emission_hex="#52B788", emission_strength=1.9)
    m_brass = make_material("MutedBronze", "#A69580", metallic=0.88, roughness=0.26)

    bpy.ops.mesh.primitive_torus_add(major_radius=1.62, minor_radius=0.13, major_segments=96, minor_segments=32)
    outer = bpy.context.active_object
    outer.rotation_euler = (math.radians(62), math.radians(-18), math.radians(14))
    assign_mat(outer, m_obsidian)
    for p in outer.data.polygons:
        p.use_smooth = True

    bpy.ops.mesh.primitive_torus_add(major_radius=1.20, minor_radius=0.095, major_segments=96, minor_segments=32)
    mid = bpy.context.active_object
    mid.rotation_euler = (math.radians(-48), math.radians(24), math.radians(-12))
    assign_mat(mid, m_bone)
    for p in mid.data.polygons:
        p.use_smooth = True

    bpy.ops.mesh.primitive_torus_add(major_radius=0.80, minor_radius=0.05, major_segments=84, minor_segments=24)
    inner = bpy.context.active_object
    inner.rotation_euler = (math.radians(26), math.radians(48), math.radians(10))
    assign_mat(inner, m_oxblood)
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
            m_emerald if i % 6 == 0 else (m_bone if i % 2 == 0 else m_brass),
            bevel=0.01,
            rot=(0.0, 0.0, ang),
        )

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.42, location=(0, 0, 0))
    core = bpy.context.active_object
    assign_mat(core, m_obsidian)

    bpy.ops.mesh.primitive_torus_add(major_radius=0.54, minor_radius=0.022, major_segments=72, minor_segments=16)
    halo = bpy.context.active_object
    halo.rotation_euler = (math.radians(82), math.radians(12), 0.0)
    assign_mat(halo, m_emerald)
    for p in halo.data.polygons:
        p.use_smooth = True

    add_camera((0.0, -7.2, 2.5), (0.0, 0.0, 0.0), lens=48.0)
    out = OUT_DIR / "card-02-duplex-voice.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_03_evidence_rubric() -> Path:
    """Card 03: Evidence-Cited Rubric Index Plates linked by oxblood transcript pins."""
    reset_scene()
    add_studio_lights()

    m_bone = make_material("ArchivalCard", "#F0E9DC", metallic=0.04, roughness=0.36, coat=0.18)
    m_obsidian = make_material("SlateCard", "#1F1C19", metallic=0.72, roughness=0.28, coat=0.32)
    m_ink = make_material("InkLine", "#3B352E", metallic=0.30, roughness=0.35)
    m_oxblood = make_material("CitePin", "#C94440", metallic=0.45, roughness=0.20, emission_hex="#D9534F", emission_strength=2.0)
    m_emerald = make_material("VerifiedScore", "#46A878", metallic=0.30, roughness=0.22, emission_hex="#52B788", emission_strength=1.7)
    m_muted = make_material("DiscardedClaim", "#6A6258", metallic=0.15, roughness=0.55)

    pivot = bpy.data.objects.new("RubricPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-10), math.radians(14), math.radians(-16))

    # Left floating transcript slab (obsidian)
    add_box("TranscriptCard", (-0.98, 0.20, 0.14), (1.36, 0.12, 1.88), m_obsidian, pivot, bevel=0.04)
    for i, w in enumerate((0.92, 0.78, 0.96, 0.64, 0.88)):
        z = 0.62 - i * 0.28
        mat = m_oxblood if i in (1, 3) else m_bone
        add_box(f"QuoteLine_{i}", (-0.98 - (0.96 - w) * 0.35, 0.11, z), (w, 0.04, 0.10), mat, pivot, bevel=0.012)

    # Right floating rubric score slab (archival parchment)
    add_box("RubricCard", (0.92, -0.18, -0.06), (1.42, 0.12, 1.88), m_bone, pivot, bevel=0.04)
    for i, fill in enumerate((0.88, 0.72, 0.94)):
        z = 0.44 - i * 0.46
        add_box(f"Track_{i}", (0.92, -0.26, z), (1.06, 0.03, 0.14), m_ink, pivot, bevel=0.012)
        add_box(
            f"ScoreFill_{i}",
            (0.92 - (1.06 - fill) * 0.5, -0.29, z),
            (fill, 0.04, 0.12),
            m_emerald,
            pivot,
            bevel=0.012,
        )

    # Physical glowing oxblood citation rods connecting verbatim transcript lines -> rubric scores
    for idx, z0, z1 in ((0, 0.34, 0.44), (1, -0.22, -0.02)):
        dx, dy, dz = 0.96, -0.34, z1 - z0
        length = math.sqrt(dx * dx + dy * dy + dz * dz)
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24, radius=0.032, depth=length, location=(-0.02, -0.05, (z0 + z1) * 0.5)
        )
        rod = bpy.context.active_object
        rod.name = f"CitationRod_{idx}"
        rod.rotation_euler = (math.radians(16), math.radians(90 - math.degrees(math.atan2(dz, dx))), math.radians(-18))
        rod.parent = pivot
        assign_mat(rod, m_oxblood)

    # Detached muted discarded unsupported claim floating off bottom-left
    add_box("DiscardedChip", (-1.22, -0.45, -1.06), (0.74, 0.07, 0.20), m_muted, pivot, bevel=0.02, rot=(0.0, 0.0, math.radians(-12)))

    add_camera((0.0, -7.4, 1.35), (0.0, 0.0, -0.04), lens=48.0)
    out = OUT_DIR / "card-03-evidence-rubric.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_04_vault_privacy() -> Path:
    """Card 04: Exploded ChaCha20-Poly1305 AEAD Vault & Loopback Emerald Shield."""
    reset_scene()
    add_studio_lights()

    m_ceramic = make_material("BoneCeramic", "#EFE9DC", metallic=0.06, roughness=0.28, coat=0.38)
    m_obsidian = make_material("VaultObsidian", "#191715", metallic=0.84, roughness=0.22, coat=0.42)
    m_oxblood = make_material("AeadCore", "#C23B38", metallic=0.45, roughness=0.18, coat=0.6, emission_hex="#D9534F", emission_strength=2.8)
    m_emerald = make_material("VerifiedSeal", "#49AD7E", metallic=0.35, roughness=0.20, emission_hex="#52B788", emission_strength=2.1)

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
        # Pull apart all octants slightly + lift front-top octant so glowing AEAD crystal shines clearly
        exp = 1.48 if idx == 5 else 1.08
        bpy.ops.mesh.primitive_cube_add(size=0.86, location=(ox * exp, oy * exp, oz * exp))
        blk = bpy.context.active_object
        blk.parent = pivot
        set_smooth_bevel(blk, width=0.055, segments=3)
        assign_mat(blk, m_ceramic if (idx % 2 == 0) else m_obsidian)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.64, location=(0, 0, 0))
    core = bpy.context.active_object
    core.parent = pivot
    assign_mat(core, m_oxblood)

    bpy.ops.mesh.primitive_torus_add(major_radius=1.84, minor_radius=0.042, major_segments=96, minor_segments=24)
    ring = bpy.context.active_object
    ring.rotation_euler = (math.radians(74), math.radians(-16), math.radians(10))
    assign_mat(ring, m_emerald)
    for p in ring.data.polygons:
        p.use_smooth = True

    add_camera((0.0, -7.8, 1.9), (0.0, 0.0, 0.05), lens=48.0)
    out = OUT_DIR / "card-04-vault-privacy.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_05_six_modes() -> Path:
    """Card 05: 6-Mode Tactile Hardware Switchboard (3 Local | Redaction Wall | 3 Opt-In Cloud)."""
    reset_scene()
    add_studio_lights()

    m_base = make_material("SwitchChassis", "#1B1917", metallic=0.82, roughness=0.25, coat=0.35)
    m_bone = make_material("LocalKey", "#EFE8DA", metallic=0.08, roughness=0.30, coat=0.25)
    m_slate = make_material("CloudKey", "#322E2A", metallic=0.65, roughness=0.28, coat=0.25)
    m_oxblood = make_material("RedactionWall", "#C23B38", metallic=0.25, roughness=0.14, coat=0.6, emission_hex="#D9534F", emission_strength=2.2)
    m_emerald = make_material("ActiveLED", "#49AD7E", metallic=0.2, roughness=0.18, emission_hex="#52B788", emission_strength=2.5)
    m_amber = make_material("OptInAmber", "#E9A84C", metallic=0.3, roughness=0.22, emission_hex="#E9A84C", emission_strength=1.8)

    pivot = bpy.data.objects.new("SwitchPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-22), math.radians(14), math.radians(-24))

    # Machined hardware deck
    add_box("Deck", (0.0, 0.0, -0.34), (3.45, 1.48, 0.34), m_base, pivot, bevel=0.06)

    # 3 Local-first keys (left: Sequential, Duplex NF4, Hybrid) — elevated & emerald active indicators
    for i, x in enumerate((-1.26, -0.78, -0.30)):
        h = 0.62 if i == 1 else 0.44
        add_box(f"LocalKey_{i}", (x, 0.0, h * 0.5 - 0.16), (0.36, 0.96, h), m_bone, pivot, bevel=0.035)
        add_box(f"LocalLED_{i}", (x, -0.34, h - 0.14), (0.20, 0.09, 0.05), m_emerald, pivot, bevel=0.01)

    # Glowing oxblood fail-closed PII redaction & consent barrier dividing local from cloud
    add_box("ConsentBarrier", (0.05, 0.0, 0.32), (0.075, 1.24, 1.12), m_oxblood, pivot, bevel=0.015)

    # 3 Opt-In Cloud keys (right: OpenAI Realtime, Sarvam, Gnani) — recessed with amber consent strip
    for i, x in enumerate((0.40, 0.88, 1.36)):
        h = 0.38
        add_box(f"CloudKey_{i}", (x, 0.0, h * 0.5 - 0.16), (0.36, 0.96, h), m_slate, pivot, bevel=0.035)
        add_box(f"CloudLED_{i}", (x, -0.34, h - 0.14), (0.20, 0.09, 0.05), m_amber, pivot, bevel=0.01)

    add_camera((0.0, -7.2, 2.3), (0.0, 0.0, 0.05), lens=48.0)
    out = OUT_DIR / "card-05-six-modes.png"
    bpy.context.scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    return out


def render_card_06_ivy_vision() -> Path:
    """Card 06: Interlatent Ivy Floating Frame Stack & Scene-Cut Laser Planes."""
    reset_scene()
    add_studio_lights()

    m_obsidian = make_material("FrameBezel", "#1E1B18", metallic=0.80, roughness=0.24, coat=0.35)
    m_bone = make_material("KeyFramePlate", "#EAE2D3", metallic=0.06, roughness=0.30, coat=0.28)
    m_oxblood = make_material("SceneCutLaser", "#C94440", metallic=0.3, roughness=0.14, emission_hex="#D9534F", emission_strength=2.6)
    m_emerald = make_material("JsonSpanTile", "#46A878", metallic=0.25, roughness=0.20, emission_hex="#52B788", emission_strength=1.9)
    m_brass = make_material("RailGuide", "#A4927B", metallic=0.85, roughness=0.26)

    pivot = bpy.data.objects.new("IvyPivot", None)
    bpy.context.collection.objects.link(pivot)
    pivot.rotation_euler = (math.radians(-12), math.radians(18), math.radians(-26))

    # Guide rails running along the timeline axis
    add_box("TopRail", (0.0, 0.0, 0.92), (3.1, 0.05, 0.05), m_brass, pivot, bevel=0.01)
    add_box("BotRail", (0.0, 0.0, -0.92), (3.1, 0.05, 0.05), m_brass, pivot, bevel=0.01)

    # 5 angled cinema keyframes along timeline
    for i in range(5):
        x = -1.24 + i * 0.62
        add_box(f"FrameOuter_{i}", (x, 0.0, 0.0), (0.09, 1.48, 1.56), m_obsidian, pivot, bevel=0.025)
        add_box(f"FrameInner_{i}", (x - 0.048, 0.0, 0.0), (0.02, 1.28, 1.32), m_bone, pivot, bevel=0.01)

    # Two glowing oxblood scene-cut slicing planes between frames
    for idx, x in enumerate((-0.93, 0.31)):
        add_box(f"CutBlade_{idx}", (x, 0.0, 0.0), (0.025, 1.82, 1.94), m_oxblood, pivot, bevel=0.005)

    # Output stepped emerald JSON ContextUpdateContract tiles floating below
    for i, w in enumerate((0.72, 0.96, 0.64)):
        add_box(f"SpanTile_{i}", (-0.82 + i * 0.86, -0.38, -1.24), (w, 0.14, 0.18), m_emerald, pivot, bevel=0.02)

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
