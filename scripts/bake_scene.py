"""
Hornea en tiempo de compilacion el albedo y la iluminacion (sombras + GI) de la
casa a un atlas UV, para que el visor web no tenga que calcular nada de eso.

Uso (pasada completa):
  Blender -b casa.blend --python scripts/bake_scene.py -- \
      --out-dir public/textures --albedo-res 4096 --light-res 2048

Uso (spike, una sola coleccion):
  Blender -b casa.blend --python scripts/bake_scene.py -- \
      --out-dir public/textures/spike --collection Sala_Estructura \
      --albedo-res 1024 --light-res 1024 --light-samples 32

Salidas:
  <out-dir>/casa-albedo.png
  <out-dir>/casa-light.png
  <out-dir>/bake_scene_report.json
"""

import bpy
import json
import math
import os
import re
import sys
import time
from mathutils import Vector

GLASS_PATTERN = re.compile(r"vidrio|glass|transluc|auto_10", re.IGNORECASE)
CERAMIC_PATTERN = re.compile(r"ceramic", re.IGNORECASE)


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    defaults = {
        "out-dir": "public/textures",
        "collection": "",
        "albedo-res": "4096",
        "light-res": "2048",
        "albedo-samples": "16",
        "light-samples": "64",
        "bake-margin": "16",
        "apply-albedo": "0",
        "export-glb": "1",
        "collision": "1",
        "models-dir": "public/models",
        "max-objects": "0",
    }
    args = dict(defaults)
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
        "collection": args["collection"],
        "albedo_res": int(args["albedo-res"]),
        "light_res": int(args["light-res"]),
        "albedo_samples": int(args["albedo-samples"]),
        "light_samples": int(args["light-samples"]),
        "bake_margin": int(args["bake-margin"]),
        "apply_albedo": args["apply-albedo"] in {"1", "true", "yes"},
        "export_glb": args["export-glb"] in {"1", "true", "yes"},
        "collision": args["collision"] in {"1", "true", "yes"},
        "models_dir": os.path.abspath(args["models-dir"]),
        "max_objects": int(args["max-objects"]),
    }


def setup_cycles(scene, samples):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 2
    scene.cycles.use_fast_gi = True
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    if not any(d.use for d in prefs.devices):
        scene.cycles.device = "CPU"


def is_glass_object(obj):
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.name:
            continue
        if CERAMIC_PATTERN.search(mat.name):
            continue
        if GLASS_PATTERN.search(mat.name):
            return True
    return False


def collect_targets(collection_name, max_objects):
    targets = []
    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        if not obj.visible_get():
            continue
        if collection_name:
            names = {c.name for c in obj.users_collection}
            if collection_name not in names:
                continue
        targets.append(obj)
    if max_objects:
        targets = targets[:max_objects]
    return targets


def apply_geometry(targets):
    """Aplica modificadores, rotacion y escala (hay escalas no uniformes)."""
    bpy.ops.object.select_all(action="DESELECT")
    applied = 0
    for obj in targets:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = targets[0]
    try:
        bpy.ops.object.convert(target="MESH")
        applied = len(targets)
    except RuntimeError:
        pass
    bpy.ops.object.select_all(action="DESELECT")
    for obj in targets:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = targets[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return applied


def join_objects(targets):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in targets:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = targets[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = "Casa_Baked"
    return joined


def unwrap(obj, margin=0.0001):
    """Atlas global: smart project (sin margen, que con decenas de miles de
    islas se come el atlas) y despues pack de islas con margen minimo."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mesh = obj.data
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    mesh.uv_layers.new(name="UVAlbedo")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    used = "smart_project+pack_islands"
    try:
        bpy.ops.uv.smart_project(
            angle_limit=math.radians(89),
            island_margin=0.0,
            correct_aspect=True,
            scale_to_bounds=False,
        )
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=margin, shape_method="CONCAVE")
    except RuntimeError:
        used = "lightmap_pack"
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.lightmap_pack(PREF_CONTEXT="ALL_FACES", PREF_MARGIN_DIV=0.4)
    bpy.ops.object.mode_set(mode="OBJECT")
    return used


def new_bake_image(name, size, is_float=False):
    img = bpy.data.images.get(name)
    if img:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(name, width=size, height=size, alpha=False, float_buffer=is_float)
    img.colorspace_settings.name = "sRGB"
    img.generated_color = (0.0, 0.0, 0.0, 1.0)
    return img


def attach_bake_nodes(obj, image):
    nodes = []
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        node = nt.nodes.get("BAKE_TARGET")
        if node is None:
            node = nt.nodes.new("ShaderNodeTexImage")
            node.name = "BAKE_TARGET"
            node.label = "Bake target"
            node.location = (-900, -600)
        node.image = image
        for other in nt.nodes:
            other.select = False
        node.select = True
        nt.nodes.active = node
        nodes.append(mat.name)
    return nodes


def bake(obj, image, bake_type, pass_filter, samples, margin, label):
    scene = bpy.context.scene
    scene.cycles.samples = samples
    attach_bake_nodes(obj, image)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    scene.render.bake.margin = margin
    scene.render.bake.use_clear = True
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.use_pass_direct = "DIRECT" in pass_filter
    scene.render.bake.use_pass_indirect = "INDIRECT" in pass_filter
    scene.render.bake.use_pass_color = "COLOR" in pass_filter
    started = time.time()
    kwargs = {
        "type": bake_type,
        "margin": margin,
        "use_clear": True,
        "use_selected_to_active": False,
    }
    if pass_filter:
        kwargs["pass_filter"] = pass_filter
    bpy.ops.object.bake(**kwargs)
    elapsed = round(time.time() - started, 1)
    print(f"BAKE_STEP {label} {elapsed}s")
    return elapsed


def save_image(image, path):
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()
    return os.path.getsize(path) if os.path.exists(path) else 0


def apply_albedo(obj, image):
    """Conecta el atlas horneado al Base Color de cada material."""
    changed = 0
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        tex = nt.nodes.get("BAKED_ALBEDO")
        if tex is None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.name = "BAKED_ALBEDO"
            tex.label = "Baked albedo (build)"
            tex.location = (-500, 300)
        tex.image = image
        tex.interpolation = "Linear"
        base = bsdf.inputs.get("Base Color")
        if base is None:
            continue
        for link in list(base.links):
            nt.links.remove(link)
        nt.links.new(tex.outputs["Color"], base)
        changed += 1
    return changed


def duplicate_uv_layer(obj, source_name, new_name):
    mesh = obj.data
    src = mesh.uv_layers.get(source_name)
    if src is None:
        return False
    dst = mesh.uv_layers.get(new_name)
    if dst is None:
        dst = mesh.uv_layers.new(name=new_name)
    for i, loop in enumerate(mesh.loops):
        dst.data[i].uv = src.data[i].uv
    return True


ARCH_RE = re.compile(r"muro|pared|tabique|losa|piso|escal|columna|cochera", re.IGNORECASE)


def make_collision_copy(solid_targets):
    """Copia las mallas arquitectonicas antes del join para exportar colision."""
    arch = [o for o in solid_targets if ARCH_RE.search(o.name)]
    if not arch:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for obj in arch:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = arch[0]
    bpy.ops.object.duplicate(linked=False)
    dups = list(bpy.context.selected_objects)
    bpy.context.view_layer.objects.active = dups[0]
    try:
        bpy.ops.object.convert(target="MESH")
    except RuntimeError:
        pass
    bpy.ops.object.join()
    collision = bpy.context.view_layer.objects.active
    collision.name = "Casa_Collision"
    return collision


def export_glb(objects, path, materials=True):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    kwargs = dict(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_cameras=False,
        export_lights=False,
        export_extras=False,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT" if materials else "NONE",
        export_image_format="AUTO",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=14,
    )
    valid = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    kwargs = {k: v for k, v in kwargs.items() if k in valid}
    bpy.ops.export_scene.gltf(**kwargs)
    return os.path.getsize(path) if os.path.exists(path) else 0


def attach_lightmap_occlusion(obj, light_image):
    """Cuelga el lightmap como occlusionTexture de glTF (TEXCOORD_1).

    El exportador de Blender reconoce un grupo llamado 'glTF Material Output'
    con un socket de entrada 'Occlusion' y lo escribe como occlusionTexture.
    """
    grp = bpy.data.node_groups.get("glTF Material Output")
    if grp is None:
        grp = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        grp.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    wired = 0
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        out_node = nt.nodes.get("glTF Material Output")
        if out_node is None:
            out_node = nt.nodes.new("ShaderNodeGroup")
            out_node.name = "glTF Material Output"
            out_node.node_tree = grp
            out_node.location = (-500, -300)
        uv = nt.nodes.get("BAKED_UV_LIGHT")
        if uv is None:
            uv = nt.nodes.new("ShaderNodeUVMap")
            uv.name = "BAKED_UV_LIGHT"
            uv.uv_map = "UVLight"
            uv.location = (-900, -300)
        tex = nt.nodes.get("BAKED_LIGHT")
        if tex is None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.name = "BAKED_LIGHT"
            tex.label = "Baked lightmap (build)"
            tex.location = (-700, -300)
        tex.image = light_image
        tex.interpolation = "Linear"
        nt.links.new(uv.outputs[0], tex.inputs[0])
        nt.links.new(tex.outputs["Color"], out_node.inputs["Occlusion"])
        wired += 1
    return wired


def main():
    opts = parse_args()
    os.makedirs(opts["out_dir"], exist_ok=True)
    scene = bpy.context.scene
    setup_cycles(scene, opts["albedo_samples"])

    timings = {}
    started_all = time.time()

    targets = collect_targets(opts["collection"], opts["max_objects"])
    if not targets:
        raise SystemExit("No hay objetos malla para hornear con ese filtro")

    glass = [o for o in targets if is_glass_object(o)]
    # El vidrio tambien se hornea: el visor sustituye esos materiales por su
    # shader de vidrio en runtime (por nombre), asi que su textura no se usa.
    # Excluirlos por objeto se llevaba por delante el coche o la tarja, que
    # comparten objeto con alguna ranura de vidrio.
    # Los nombres se leen antes del join: tras fusionar, esos objetos dejan de existir.
    glass_names = [o.name for o in glass]
    solid = targets
    timings["collect"] = round(time.time() - started_all, 2)

    step = time.time()
    apply_geometry(solid)
    timings["apply_geometry"] = round(time.time() - step, 1)

    collision_obj = None
    if not opts["collection"] and opts["collision"]:
        step = time.time()
        collision_obj = make_collision_copy(solid)
        timings["collision_copy"] = round(time.time() - step, 1)

    step = time.time()
    joined = join_objects(solid)
    timings["join"] = round(time.time() - step, 1)

    step = time.time()
    unwrap_method = unwrap(joined)
    timings["unwrap"] = round(time.time() - step, 1)

    albedo_img = new_bake_image("CasaAlbedo", opts["albedo_res"])
    light_img = new_bake_image("CasaLight", opts["light_res"])

    timings["bake_albedo"] = bake(
        joined, albedo_img, "DIFFUSE", {"COLOR"},
        opts["albedo_samples"], opts["bake_margin"], "albedo",
    )
    albedo_path = os.path.join(opts["out_dir"], "casa-albedo.png")
    albedo_bytes = save_image(albedo_img, albedo_path)

    timings["bake_light"] = bake(
        joined, light_img, "DIFFUSE", {"DIRECT", "INDIRECT"},
        opts["light_samples"], opts["bake_margin"], "light",
    )
    light_path = os.path.join(opts["out_dir"], "casa-light.png")
    light_bytes = save_image(light_img, light_path)

    materials = 0
    occluded = 0
    glb_path = ""
    glb_bytes = 0
    collision_path = ""
    collision_bytes = 0

    if opts["apply_albedo"]:
        step = time.time()
        materials = apply_albedo(joined, albedo_img)
        duplicate_uv_layer(joined, "UVAlbedo", "UVLight")
        occluded = attach_lightmap_occlusion(joined, light_img)
        timings["materials"] = round(time.time() - step, 1)

        if opts["export_glb"] and not opts["collection"]:
            os.makedirs(opts["models_dir"], exist_ok=True)
            step = time.time()
            if collision_obj is not None:
                collision_path = os.path.join(opts["models_dir"], "casa-collision.glb")
                collision_bytes = export_glb([collision_obj], collision_path, materials=False)
                bpy.data.objects.remove(collision_obj, do_unlink=True)
            glb_path = os.path.join(opts["models_dir"], "casa.glb")
            glb_bytes = export_glb([joined], glb_path, materials=True)
            timings["export_glb"] = round(time.time() - step, 1)

    report = {
        "collection": opts["collection"] or "(todas)",
        "objects": len(targets),
        "joined_objects": len(solid),
        "glass_objects_baked": glass_names,
        "vertices": len(joined.data.vertices),
        "polygons": len(joined.data.polygons),
        "materials": len(joined.material_slots),
        "materials_rewired": materials,
        "materials_with_lightmap": occluded,
        "unwrap_method": unwrap_method,
        "albedo": {"path": albedo_path, "res": opts["albedo_res"], "bytes": albedo_bytes},
        "light": {"path": light_path, "res": opts["light_res"], "bytes": light_bytes},
        "glb": {"path": glb_path, "bytes": glb_bytes},
        "collision": {"path": collision_path, "bytes": collision_bytes},
        "timings": timings,
        "total_seconds": round(time.time() - started_all, 1),
    }
    report_path = os.path.join(opts["out_dir"], "bake_scene_report.json")
    with open(report_path, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)
    print("BAKE_SCENE_REPORT " + json.dumps(report))


main()
