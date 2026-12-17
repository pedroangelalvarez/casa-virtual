"""
Genera los mapas de entorno (equirectangulares HDR) usados como reflejos
precalculados por el visor web.

Uso:
  Blender -b casa.blend --python scripts/bake_env.py -- \
      --out-dir public/env --samples 64 --res-x 1024 --res-y 512

Salidas:
  <out-dir>/casa-interior.hdr   -> reflejos del interior real (luces + muebles)
  <out-dir>/casa-exterior.hdr   -> cielo (solo mundo, sin geometria)
  <out-dir>/bake_env_report.json
"""

import bpy
import json
import os
import sys
import time
from mathutils import Vector


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    args = {
        "out-dir": "public/env",
        "samples": "64",
        "res-x": "1024",
        "res-y": "512",
    }
    i = 0
    while i < len(argv):
        key = argv[i].lstrip("-")
        if key in args and i + 1 < len(argv):
            args[key] = argv[i + 1]
            i += 2
        else:
            i += 1
    return {
        "out_dir": os.path.abspath(args["out-dir"]),
        "samples": int(args["samples"]),
        "res_x": int(args["res-x"]),
        "res_y": int(args["res-y"]),
    }


def setup_cycles(scene, samples):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.use_fast_gi = True
    # La luz ya esta en la escena: no queremos el "look" filmico dentro del HDR.
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    if not any(d.use for d in prefs.devices):
        scene.cycles.device = "CPU"


def scene_bounds():
    mn = Vector((1e18, 1e18, 1e18))
    mx = Vector((-1e18, -1e18, -1e18))
    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        for corner in obj.bound_box:
            p = obj.matrix_world @ Vector(corner)
            for i in range(3):
                mn[i] = min(mn[i], p[i])
                mx[i] = max(mx[i], p[i])
    return mn, mx


def make_pano_camera(scene, location, name):
    cam_data = bpy.data.cameras.new(name)
    cam_data.type = "PANO"
    cam_data.panorama_type = "EQUIRECTANGULAR"
    cam_data.lens = 24
    cam = bpy.data.objects.new(name, cam_data)
    cam.location = location
    cam.rotation_euler = (1.5707963, 0.0, 0.0)  # mirando al horizonte
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam


def render_hdr(scene, path, res_x, res_y):
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "HDR"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True)
    return round(time.time() - started, 1)


def build_sky_world():
    world = bpy.data.worlds.new("SkyEnv")
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky_types = [i.identifier for i in sky.bl_rna.properties["sky_type"].enum_items]
    for candidate in ("MULTIPLE_SCATTERING", "NISHITA", "HOSEK_WILKIE", "PREETHAM"):
        if candidate in sky_types:
            sky.sky_type = candidate
            break
    if hasattr(sky, "sun_elevation"):
        sky.sun_elevation = 0.70  # ~40 grados, coherente con el sol del .blend
    if hasattr(sky, "sun_rotation"):
        sky.sun_rotation = 2.1
    if hasattr(sky, "sun_disc"):
        sky.sun_disc = True
    bg.inputs["Strength"].default_value = 1.0
    nt.links.new(sky.outputs[0], bg.inputs[0])
    nt.links.new(bg.outputs[0], out.inputs[0])
    return world


def main():
    opts = parse_args()
    os.makedirs(opts["out_dir"], exist_ok=True)
    scene = bpy.context.scene
    setup_cycles(scene, opts["samples"])

    mn, mx = scene_bounds()
    center = (mn + mx) * 0.5
    # Punto de sonda a altura de ojos, en el centro de la planta.
    probe = Vector((center.x, center.y, max(mn.z + 1.6, 1.6)))

    report = {
        "bounds_min": [round(v, 2) for v in mn],
        "bounds_max": [round(v, 2) for v in mx],
        "probe": [round(v, 2) for v in probe],
        "samples": opts["samples"],
        "resolution": [opts["res_x"], opts["res_y"]],
        "outputs": {},
        "seconds": {},
    }

    interior_path = os.path.join(opts["out_dir"], "casa-interior.hdr")
    make_pano_camera(scene, probe, "EnvProbe_Interior")
    report["seconds"]["interior"] = render_hdr(scene, interior_path, opts["res_x"], opts["res_y"])
    report["outputs"]["interior"] = {
        "path": interior_path,
        "bytes": os.path.getsize(interior_path) if os.path.exists(interior_path) else 0,
    }

    # Cielo: ocultar toda la geometria y renderizar solo el mundo.
    for obj in scene.objects:
        if obj.type in {"MESH", "CURVE", "SURFACE", "META", "FONT"}:
            obj.hide_render = True
    scene.world = build_sky_world()
    exterior_path = os.path.join(opts["out_dir"], "casa-exterior.hdr")
    report["seconds"]["exterior"] = render_hdr(scene, exterior_path, opts["res_x"], opts["res_y"])
    report["outputs"]["exterior"] = {
        "path": exterior_path,
        "bytes": os.path.getsize(exterior_path) if os.path.exists(exterior_path) else 0,
    }

    report_path = os.path.join(opts["out_dir"], "bake_env_report.json")
    with open(report_path, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)
    print("BAKE_ENV_REPORT " + json.dumps(report))


main()
