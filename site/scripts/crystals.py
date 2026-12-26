"""Blender 5.3, headless Cycles. Grow six crystal clusters along a bent molecular ring.

blender -b -t 3 --python-exit-code 1 -P site/scripts/crystals.py -- hero --size 3200 --samples 42
ffmpeg -i hero/frame-0001.png -vf scale=1800:-1:flags=lanczos -c:v libwebp -quality 90 -compression_level 5 site/public/voice/crystal.webp
blender -b -t 3 --python-exit-code 1 -P site/scripts/crystals.py -- choir --size 1440 --samples 14 --frames 168 --save
ffmpeg -framerate 24 -start_number 1 -i choir/frame-%04d.png -filter_complex "color=c=0xf4f5fc:s=1440x1440:r=24,format=rgb24[base];[base][0:v]overlay=shortest=1:format=rgb,scale=1080:1080:flags=lanczos,format=yuv420p" -frames:v 168 -c:v libx264 -threads 3 -crf 20 -preset medium -movflags +faststart -an site/public/voice/choir.mp4
"""
import argparse
import math
import random
import sys
from math import cos, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("--size", type=int, default=1024)
parser.add_argument("--samples", type=int, default=16)
parser.add_argument("--frames", type=int, default=1)
parser.add_argument("--shot", choices=["choir", "pulse", "close"], default="choir")
parser.add_argument("--save", action="store_true")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
if min(args.frames, args.size, args.samples) < 1:
    parser.error("size, frames and samples must be positive")
args.output.mkdir(exist_ok=True, parents=True)
rng = random.Random(27182)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
for backend in ("OPTIX", "CUDA", "METAL"):
    try:
        prefs.compute_device_type = backend
        prefs.refresh_devices()
        if any(d.type == backend for d in prefs.devices):
            for d in prefs.devices:
                d.use = d.type == backend
            scene.cycles.device = "GPU"
            break
    except TypeError:
        continue
scene.cycles.samples = args.samples
scene.cycles.max_bounces = 7
scene.cycles.transmission_bounces = 5
scene.cycles.sample_clamp_indirect = 5
scene.cycles.use_denoising = True
scene.render.use_persistent_data = True
scene.render.resolution_percentage = 100
scene.render.resolution_x = args.size
scene.render.resolution_y = args.size if args.shot == "choir" else round(args.size*9/16)
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.fps = 24
scene.frame_end = max(1, args.frames)
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Softbox")
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.68, 0.77, 1, 1)
bg.inputs[1].default_value = 0.48


def material(name, color, metal, rough, glass=0, texture=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    bs = nodes.get("Principled BSDF")
    for key, val in {"Base Color": (*color, 1), "Metallic": metal,
                     "Roughness": rough, "IOR": 1.58, "Transmission Weight": glass,
                     "Coat Weight": .32, "Coat Roughness": .055}.items():
        bs.inputs[key].default_value = val
    if texture:
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 56
        noise.inputs["Detail"].default_value = 4.3
        noise.inputs["Roughness"].default_value = .62
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = .11
        bump.inputs["Distance"].default_value = .012
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs[0], bs.inputs["Normal"])
    return m


blue = material("Ultramarine", (.016, .048, .79), .34, .125, .54, True)
iris = material("Iris", (.235, .126, .86), .32, .14, .42, True)
ice = material("Optical quartz", (.71, .91, 1), .10, .075, .89)
silver = material("Palladium", (.79, .86, .98), .98, .135)
ink = material("Cobalt oxide", (.008, .012, .13), .74, .16)
aqua = material("Apatite", (.018, .49, .86), .29, .08, .55)
lime = material("Citrine", (.76, 1, .051), .21, .19, .32)
pearl = material("Frost", (.86, .91, 1), .17, .21, .06, True)


def place(obj, pos, parent=None):
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = pos
    return obj


def aim(obj, target=(0,0,0)):
    obj.rotation_euler = (Vector(target)-obj.location).to_track_quat("-Z","Y").to_euler()


for name, point, power, size, length, tint in [
    ("Long window", (-4,-5,6), 1050, 2.6, 6, (1,.98,.94)),
    ("Horizon", (4,2,1), 1150, 1.2, 4.5, (.54,.71,1)),
    ("Indigo", (-3,3,-1), 540, 1, 3.2, (.43,.31,1)),
    ("Edge", (1,-1,-4), 270, 3, .23, (.72,.85,1)),
]:
    light = bpy.data.lights.new(name, "AREA")
    light.energy, light.shape, light.size, light.size_y, light.color = power, "RECTANGLE", size, length, tint
    aim(place(bpy.data.objects.new(name,light),point))

cam = place(bpy.data.objects.new("Macro",bpy.data.cameras.new("Macro")), (0,-11,1.1))
scene.camera = cam
cam.data.lens = 50 if args.shot == "choir" else 40
aim(cam)
root = place(bpy.data.objects.new("Choir", None), (0,0,0))

# Each cut has an asymmetric double termination and two beveled girdles.
def cut():
    k = rng.choice((5,6,7))
    vertices, faces = [], []
    offsets = [rng.uniform(.88,1.12) for _ in range(k)]
    for j, (z, r) in enumerate(((-1,.21),(-.6,.96),(-.54,1),(.41,1),(.46,.96),(1,.28))):
        for i in range(k):
            t = tau*i/k + (.22 if j in (0,5) else 0)
            radius = offsets[i]*r
            vertices.append((cos(t)*radius,sin(t)*radius,z))
            if j:
                a, b = (j-1)*k+i, (j-1)*k+(i+1)%k
                if j in (1,5):
                    faces.extend([(a,b,b+k),(a,b+k,a+k)])
                else:
                    faces.append((a,b,b+k,a+k))
    faces.extend([tuple(reversed(range(k))),tuple(range(5*k,6*k))])
    mesh = bpy.data.meshes.new("Cut")
    mesh.from_pydata(vertices,[],faces)
    return mesh


cuts = [cut() for _ in range(14)]
bpy.ops.mesh.primitive_uv_sphere_add(segments=28,ring_count=16)
sphere = bpy.context.object.data
for face in sphere.polygons:
    face.use_smooth = True
bpy.data.objects.remove(bpy.context.object,do_unlink=True)
bpy.ops.mesh.primitive_cylinder_add(vertices=12)
rod = bpy.context.object.data
bpy.data.objects.remove(bpy.context.object,do_unlink=True)
for mesh in [*cuts,sphere,rod]:
    mesh.materials.append(blue)


def shape(mesh,mat,pos,scale,direction=None):
    o = place(bpy.data.objects.new(mat.name,mesh),pos,root)
    o.material_slots[0].link = "OBJECT"
    o.material_slots[0].material = mat
    o.scale = scale
    if direction is not None:
        o.rotation_euler = direction.to_track_quat("Z","Y").to_euler()
    return o


def ball(pos,r,mat):
    shape(sphere,mat,pos,(r,r,r))


def bond(a,b,r):
    shape(rod,silver,(a+b)/2,(r,r,(b-a).length/2),b-a)


def cluster(p,size,mat,n):
    ball(p,size*.67,mat)
    for i in range(n):
        t = i*2.399963
        z = 2*(i+.5)/n - 1
        d = Vector((math.sqrt(1-z*z)*cos(t),math.sqrt(1-z*z)*sin(t),z))
        m = rng.choice([mat]*8+[ice,ice,silver,pearl,iris])
        w = size*rng.uniform(.16,.33)
        h = size*rng.uniform(.41,1.15)
        shape(rng.choice(cuts),m,p+d*(size*.48+h*.55),(w,w,h),d)
        for _ in range(3):
            q = p + d*size*rng.uniform(.6,1.15) + Vector([rng.gauss(0,w*.72) for _ in range(3)])
            ball(q, size*rng.uniform(.035,.16), rng.choice([m,m,silver,ice,ink]))


def chain(t):
    r = 1.75+.44*cos(3*t+.35)
    return Vector((r*cos(t),1.15*sin(3*t+.35),r*sin(t)))


sites = 24
for i in range(sites):
    t = tau*i/sites
    p = chain(t)
    a = chain(t+tau/sites)
    bond(p,a,.039 if i%3 else .055)
    if i%4 == 0:
        cluster(p,[.58,.46,.62,.40,.55,.43][i//4],[blue,aqua,ice,iris,blue,ice][i//4],36)
    else:
        ball(p,rng.uniform(.108,.29),rng.choice([blue,ink,silver,ice,pearl]))
    for j in range(3):
        d = Vector((cos(t),rng.uniform(-.5,.5),sin(t)))*(1 if j!=1 else -1)
        q = p+d*rng.uniform(.28,.91)+(a-p)*rng.uniform(-.44,.44)
        bond(p,q,.014)
        ball(q,rng.uniform(.05,.143),rng.choice([silver,blue,ice,pearl,lime if not i%3 else iris]))
        for k in range(6):
            bead = q+Vector([rng.gauss(0,.149) for _ in range(3)])
            ball(bead,rng.uniform(.008,.052),rng.choice([silver,blue,ice,ink]))
for j in range(620):
    t = rng.random()*tau
    d = Vector([rng.gauss(0,.39) for _ in range(3)])
    ball(chain(t)+d,rng.uniform(.009,.038),rng.choice([ice,iris,ink,blue,silver]))

if args.shot == "close":
    cam.location = (1.1,-4.6,1.4)
    aim(cam,(1.08,0,-.19))
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = 3.9
    cam.data.dof.aperture_fstop = .38
if args.shot == "pulse":
    cam.location = (-.9,-8.4,.6)
    aim(cam)
for frame in range(1,scene.frame_end+1):
    u = (frame-1)/scene.frame_end
    angle = tau*u
    root.rotation_euler = (.24+.27*sin(angle),-.27+angle, -.31+.25*cos(angle))
    root.keyframe_insert("rotation_euler",frame=frame)
    if args.shot != "choir":
        cam.data.lens = (42-9*cos(angle)) if args.shot=="pulse" else 50+7*cos(angle)
        cam.data.keyframe_insert("lens",frame=frame)
scene.render.filepath = str(args.output.resolve() / "frame-")
if args.save:
    scene.frame_set(1)
    scene.render.filepath = "//frame-"
    bpy.ops.wm.save_as_mainfile(filepath=str(args.output.resolve() / (args.shot+".blend")),compress=True,relative_remap=False)
bpy.ops.render.render(animation=True)
