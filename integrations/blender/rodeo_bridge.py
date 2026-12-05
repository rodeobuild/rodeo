"""Rodeo's bridge to Blender: renders Render Image's pictures in Blender, or keeps Blender's scene in step with Rodeo's model.

It listens on 127.0.0.1 for two Rodeo plug-ins, and runs one of two ways:

Render (Blender with no window, -b): for render-in-blender.js, which adds Blender to Rodeo's File >
Export > Render Image. For each picture the plug-in sends the visible model as binary glTF (y up,
metres) in the body, and the picture's size, the camera (eye and target in millimetres, z up), the
sun and the samples as JSON in an X-Rodeo-Render header. The bridge opens the model in an empty
scene, places the camera and the sun, renders with Cycles (or EEVEE) on the GPU when Blender finds
one, and answers with the PNG. One picture at a time; nothing is kept.

    blender -b -P integrations/blender/rodeo_bridge.py -- --port 7416

Live (Blender with its window): for live-link-to-blender.js, which sends the model's objects as
they change in Rodeo (POST /scene). Each Rodeo object is one Blender object in a "Rodeo" collection,
a collection per design layer, known by its Rodeo id (the custom property rodeo_id): a changed
object's mesh is replaced in place, so what was added to it in Blender stays (its materials, its
modifiers, where it sits), a new one is added and a deleted one removed. Lights, cameras and anything
else made in Blender are left alone. The scene is changed on Blender's own thread, between redraws.

    blender -P integrations/blender/rodeo_bridge.py -- --port 7416

(or open this file in Blender's Text Editor and Run Script). Add --live to follow Rodeo with no
window (-b), as checks do.

Only pages at the origins allowed may use it: Rodeo's (https://rodeo.build), this computer's own
(http://localhost and http://127.0.0.1, for a Rodeo of your own), and any given with --allow-origin.
"""

import argparse
import json
import math
import os
import queue
import re
import struct
import sys
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
from urllib.parse import urlparse

import bpy
import numpy as np
from bpy.app.handlers import persistent
from mathutils import Vector

DEFAULT_PORT = 7416
ORIGINS = {"https://rodeo.build"}
# a model larger than this isn't taken
MAX_BODY = 1024 * 1024 * 1024
MAX_SIDE = 8192
MAX_SAMPLES = 16384
# the sky behind the model, linear RGB, and how bright it is with the sun on and off
SKY = (0.55, 0.66, 0.82, 1.0)
SKY_STRENGTH = (0.35, 0.15)
SUN_ENERGY = 3.0
# the sun's width, degrees: soft shadow edges as the sky gives them
SUN_ANGLE = 1.0
# the ground under the model: its colour (linear RGB) and how far past the model it reaches, times its size
GROUND = (0.32, 0.32, 0.3, 1.0)
GROUND_REACH = 40
# live: how often Blender's thread takes the changes waiting (seconds), and how long a request waits for it
PUMP_EVERY = 0.05
MAIN_WAIT = 120
# live: the most a change's JSON may take, and what an id and a colour look like
MAX_HEAD = 64 * 1024 * 1024
ID_RE = re.compile(r"^[A-Za-z0-9{}\-_.:]{1,80}$")
COLOUR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
# live: Rodeo's millimetres in Blender's metres; both are z up
M_PER_MM = np.float32(0.001)
# live: how many removed objects' own materials are remembered, for an undo in Rodeo to bring back
GONE_KEPT = 500


def allowed(origin, extra):
    """A page at `origin` may use the bridge: Rodeo's, this computer's own, or one given."""
    if not origin:
        return False
    if origin in ORIGINS or origin in extra:
        return True
    url = urlparse(origin)
    return url.scheme in ("http", "https") and url.hostname in ("localhost", "127.0.0.1", "::1")


def use_gpu():
    """Has Cycles render on the GPU where Blender finds one; its kind ("METAL", "OPTIX"...), or None."""
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
    except KeyError:
        return None
    for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type != "CPU"]
        if gpus:
            for d in prefs.devices:
                d.use = d.type != "CPU"
            return kind
    return None


def eevee_id():
    """EEVEE's engine name in this Blender: BLENDER_EEVEE_NEXT in 4.2 to 4.4, BLENDER_EEVEE before and since."""
    names = {item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    return "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in names else "BLENDER_EEVEE"


def add_ground(scene):
    """A plain ground a hair under the model's lowest point, for its shadows; nothing for an empty model."""
    corners = [obj.matrix_world @ Vector(c) for obj in scene.objects if obj.type == "MESH" for c in obj.bound_box]
    if not corners:
        return
    low = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    high = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    size = max((high - low).length, 1.0) * GROUND_REACH
    centre = (low + high) / 2
    bpy.ops.mesh.primitive_plane_add(size=size, location=(centre.x, centre.y, low.z - 1e-4 * size))
    material = bpy.data.materials.new("Rodeo ground")
    material.use_nodes = True
    shader = material.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = GROUND
    shader.inputs["Roughness"].default_value = 0.9
    bpy.context.object.data.materials.append(material)


def look_from(obj, eye, target):
    """Turns `obj` (a camera or a light, which look down their -Z) from `eye` toward `target`."""
    obj.location = eye
    obj.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()


def render(meta, glb, gpu):
    """The picture of the glTF model `glb` that `meta` asks for, as PNG bytes."""
    width = int(meta.get("width", 1920))
    height = int(meta.get("height", 1080))
    if not (16 <= width <= MAX_SIDE and 16 <= height <= MAX_SIDE):
        raise ValueError(f"a picture is 16 to {MAX_SIDE} px a side")
    samples = max(1, min(MAX_SAMPLES, int(meta.get("samples", 128))))
    cam = meta.get("camera") or {}
    # Rodeo's millimetres, z up, are Blender's metres once the glTF importer has turned y up to z up
    eye = Vector(cam.get("eye", (10000, -10000, 6000))) / 1000
    target = Vector(cam.get("target", (0, 0, 0))) / 1000
    if (target - eye).length < 1e-6:
        raise ValueError("the camera's eye and target are the same point")

    bpy.ops.wm.read_homefile(use_empty=True)
    scene = bpy.context.scene
    with tempfile.TemporaryDirectory() as tmp:
        model = os.path.join(tmp, "model.glb")
        with open(model, "wb") as f:
            f.write(glb)
        bpy.ops.import_scene.gltf(filepath=model)
        add_ground(scene)

        data = bpy.data.cameras.new("Rodeo camera")
        data.sensor_fit = "VERTICAL"
        # a far plane well past the model but not the 100 km an orthogonal EEVEE picture loses its depth over
        data.clip_start = 0.01
        data.clip_end = max(1000.0, 50 * (target - eye).length)
        if cam.get("perspective", True):
            data.type = "PERSP"
            data.angle_y = math.radians(float(cam.get("fov", 35)))
        else:
            data.type = "ORTHO"
            data.ortho_scale = 2 * float(cam.get("halfHeight", 5000)) / 1000
        camera = bpy.data.objects.new("Rodeo camera", data)
        scene.collection.objects.link(camera)
        look_from(camera, eye, target)
        scene.camera = camera

        sun = meta.get("sun")
        if sun:
            light = bpy.data.lights.new("Sun", "SUN")
            light.energy = SUN_ENERGY
            light.angle = math.radians(SUN_ANGLE)
            lamp = bpy.data.objects.new("Sun", light)
            scene.collection.objects.link(lamp)
            # the light falls from the sun: along the opposite of the direction toward it
            lamp.rotation_euler = (-Vector(sun)).to_track_quat("-Z", "Y").to_euler()

        world = bpy.data.worlds.new("Rodeo sky")
        world.use_nodes = True
        background = world.node_tree.nodes["Background"]
        background.inputs[0].default_value = SKY
        background.inputs[1].default_value = SKY_STRENGTH[0] if sun else SKY_STRENGTH[1]
        scene.world = world

        if meta.get("engine") == "eevee":
            scene.render.engine = eevee_id()
            scene.eevee.taa_render_samples = samples
        else:
            scene.render.engine = "CYCLES"
            scene.cycles.samples = samples
            scene.cycles.use_denoising = True
            scene.cycles.device = "GPU" if gpu else "CPU"
        scene.render.resolution_x = width
        scene.render.resolution_y = height
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGB"
        out = os.path.join(tmp, "picture.png")
        scene.render.filepath = out
        bpy.ops.render.render(write_still=True)
        with open(out, "rb") as f:
            return f.read()


# ---- live: Blender's scene in step with Rodeo's model ---------------------------------------------


class Live:
    """What the live link keeps between changes: the scene's token, the drawing it shows, and Blender's thread's queue."""

    def __init__(self):
        # a new token each time Blender's scene is new (the bridge starts, a .blend is opened): Rodeo
        # sends everything again when the token it knows isn't this one
        self.scene = uuid.uuid4().hex
        self.drawing = ""
        self.jobs = queue.Queue()


LIVE = Live()


def on_main(fn):
    """`fn()` run on Blender's own thread, where bpy may be used; what it returns, or its error."""
    if threading.current_thread() is threading.main_thread():
        return fn()
    done = threading.Event()
    box = {}

    def run():
        try:
            box["value"] = fn()
            if isinstance(box["value"], dict):
                # how long the change waited for Blender's thread
                box["value"]["waited"] = round((time.perf_counter() - queued) * 1000) - box["value"].get("ms", 0)
        except Exception as err:  # handed back to the request that asked
            box["error"] = err
        finally:
            done.set()

    queued = time.perf_counter()
    LIVE.jobs.put((run, queued))
    if not done.wait(MAIN_WAIT):
        raise TimeoutError("Blender is busy: try again when it's free")
    if "error" in box:
        raise box["error"]
    return box["value"]


def pump():
    """Blender's timer: runs the changes waiting, then redraws the 3D views."""
    ran = False
    while True:
        try:
            run, _queued = LIVE.jobs.get_nowait()
        except queue.Empty:
            break
        run()
        ran = True
    if ran:
        for window in bpy.context.window_manager.windows:
            for area in window.screen.areas:
                if area.type == "VIEW_3D":
                    area.tag_redraw()
    return PUMP_EVERY


@persistent
def new_file(_unused):
    """A .blend opened (or File > New): its scene is new to Rodeo, which sends everything again."""
    LIVE.scene = uuid.uuid4().hex


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rodeo_objects():
    """Blender's objects that stand for Rodeo's, by Rodeo id."""
    return {obj["rodeo_id"]: obj for obj in bpy.data.objects if isinstance(obj.get("rodeo_id"), str)}


def rodeo_materials():
    """The materials the link made, by colour and opacity ("#rrggbb/1")."""
    return {m["rodeo_colour"]: m for m in bpy.data.materials if isinstance(m.get("rodeo_colour"), str)}


def material_for(colour, opacity, made):
    """The link's material for a colour and opacity, made the first time."""
    key = f"{colour.lower()}/{opacity:g}"
    m = made.get(key)
    if m is not None:
        return m
    name = "Rodeo " + colour.lower() + ("" if opacity >= 1 else f" {round(opacity * 100)}%")
    m = bpy.data.materials.new(name)
    m["rodeo_colour"] = key
    r, g, b = (srgb_to_linear(int(colour[i : i + 2], 16) / 255) for i in (1, 3, 5))
    # the colour Solid view shows, and the one renders take
    m.diffuse_color = (r, g, b, opacity)
    m.roughness = 0.8
    m.use_nodes = True
    shader = m.node_tree.nodes.get("Principled BSDF")
    if shader is not None:
        shader.inputs["Base Color"].default_value = (r, g, b, 1.0)
        shader.inputs["Roughness"].default_value = 0.8
        shader.inputs["Alpha"].default_value = opacity
    if opacity < 1:
        try:
            m.surface_render_method = "BLENDED"
        except AttributeError:  # before 4.2
            m.blend_method = "BLEND"
    made[key] = m
    return m


def root_collection(scene):
    """The scene's "Rodeo" collection, made when it has none."""
    for c in scene.collection.children_recursive:
        if c.get("rodeo_root"):
            return c
    c = bpy.data.collections.new("Rodeo")
    c["rodeo_root"] = True
    scene.collection.children.link(c)
    return c


def layer_collection(root, layer_id, layer_name):
    """The collection for one of Rodeo's design layers, in the Rodeo collection, made when missing and renamed with the layer."""
    for c in root.children:
        if c.get("rodeo_layer") == layer_id:
            if c.get("rodeo_layer_name") != layer_name:
                c.name = layer_name or "Layer"
                c["rodeo_layer_name"] = layer_name
            return c
    c = bpy.data.collections.new(layer_name or "Layer")
    c["rodeo_layer"] = layer_id
    c["rodeo_layer_name"] = layer_name
    root.children.link(c)
    return c


def remember_own(scene, rid, obj):
    """Notes the materials of Blender's own on an object being removed, so they go back on it if Rodeo brings it back (an undo)."""
    own = [m.name if m is not None and not m.get("rodeo_colour") else "" for m in obj.data.materials] if obj.data else []
    gone = json.loads(scene.get("rodeo_gone", "{}"))
    gone.pop(rid, None)
    if any(own):
        gone[rid] = own
    # the latest few hundred are enough for undo
    scene["rodeo_gone"] = json.dumps(dict(list(gone.items())[-GONE_KEPT:]))


def restore_own(scene, rid, mesh):
    """Puts back the materials of Blender's own an object had when Rodeo took it away."""
    gone = json.loads(scene.get("rodeo_gone", "{}"))
    own = gone.pop(rid, None)
    if own is None:
        return
    scene["rodeo_gone"] = json.dumps(gone)
    for i, name in enumerate(own):
        m = bpy.data.materials.get(name) if name else None
        if m is not None and i < len(mesh.materials):
            mesh.materials[i] = m


def remove_object(obj):
    """Takes a Rodeo object out of Blender, with its mesh and any of the link's materials no longer used."""
    mesh = obj.data
    bpy.data.objects.remove(obj)
    if mesh is not None and mesh.users == 0:
        used = [m for m in mesh.materials if m is not None]
        bpy.data.meshes.remove(mesh)
        for m in used:
            if m.users == 0 and m.get("rodeo_colour"):
                bpy.data.materials.remove(m)


def set_mesh(obj, parts, arrays, made):
    """Replaces `obj`'s mesh in place with the parts' triangles (millimetres): its material slots kept, the link's own recoloured."""
    counts = [len(a) // 9 for a in arrays]
    corners = np.concatenate(arrays).reshape(-1, 3) * M_PER_MM if arrays else np.zeros((0, 3), np.float32)
    face_part = np.repeat(np.arange(len(parts), dtype=np.int32), counts)
    # corners at one place are one vertex, so the mesh is joined where Rodeo's faces meet
    verts, inverse = np.unique(corners, axis=0, return_inverse=True)
    tris = inverse.reshape(-1, 3).astype(np.int32)
    whole = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 0] != tris[:, 2])
    tris = tris[whole]
    face_part = face_part[whole]
    mesh = obj.data
    mesh.clear_geometry()
    mesh.vertices.add(len(verts))
    mesh.vertices.foreach_set("co", verts.astype(np.float32).ravel())
    mesh.loops.add(tris.size)
    mesh.loops.foreach_set("vertex_index", tris.ravel())
    mesh.polygons.add(len(tris))
    mesh.polygons.foreach_set("loop_start", np.arange(0, tris.size, 3, dtype=np.int32))
    mesh.polygons.foreach_set("material_index", face_part)
    mesh.update(calc_edges=True)
    mesh.shade_flat()
    # slot n is part n's colour, unless a material of Blender's own was put in it
    for i, part in enumerate(parts):
        want = material_for(part["color"], part["opacity"], made)
        if i < len(mesh.materials):
            now = mesh.materials[i]
            if now is None or now.get("rodeo_colour"):
                if now != want:
                    mesh.materials[i] = want
        else:
            mesh.materials.append(want)
    while len(mesh.materials) > len(parts) and (mesh.materials[-1] is None or mesh.materials[-1].get("rodeo_colour")):
        mesh.materials.pop()


def read_change(body):
    """A change's JSON head and its triangles (float32 millimetres), checked."""
    if len(body) < 4:
        raise ValueError("the change is empty")
    (size,) = struct.unpack_from("<I", body, 0)
    if size > MAX_HEAD or 4 + size > len(body):
        raise ValueError("the change's head is the wrong size")
    head = json.loads(body[4 : 4 + size].decode("utf-8"))
    if not isinstance(head, dict):
        raise ValueError("the change's head isn't an object")
    start = (4 + size + 3) // 4 * 4
    data = np.frombuffer(body, dtype="<f4", offset=start) if start < len(body) else np.zeros(0, np.float32)
    want = 0
    for o in head.get("objects") or []:
        if not isinstance(o, dict) or not isinstance(o.get("id"), str) or not ID_RE.match(o["id"]):
            raise ValueError("an object has no id")
        if not isinstance(o.get("parts", []), list):
            raise ValueError("an object's parts aren't a list")
        for part in o.get("parts", []):
            n = part.get("count") if isinstance(part, dict) else None
            if not isinstance(n, int) or n < 0 or n % 9:
                raise ValueError("a part's count isn't whole triangles")
            if not isinstance(part.get("color"), str) or not COLOUR_RE.match(part["color"]):
                raise ValueError("a part's colour isn't #rrggbb")
            op = part.get("opacity", 1)
            if not isinstance(op, (int, float)) or not 0 <= op <= 1:
                raise ValueError("a part's opacity isn't 0 to 1")
            part["opacity"] = float(op)
            want += n
    if want != len(data):
        raise ValueError(f"the change holds {len(data)} numbers for {want}")
    for key in ("keep", "remove"):
        ids = head.get(key)
        if ids is not None and (not isinstance(ids, list) or not all(isinstance(i, str) for i in ids)):
            raise ValueError(f"{key} isn't a list of ids")
    return head, data


def apply_change(head, data):
    """Makes Blender's scene show the change: objects added, replaced in place or removed. What it did."""
    started = time.perf_counter()
    if head.get("keep") is None and head.get("scene") != LIVE.scene:
        # Blender's scene is new to Rodeo (the bridge restarted, a .blend was opened): it sends everything
        return {"resync": True, "scene": LIVE.scene}
    scene = bpy.context.scene
    index = rodeo_objects()
    added = changed = removed = 0
    gone = set(head.get("remove") or [])
    if head.get("keep") is not None:
        keep = set(head["keep"])
        gone |= {rid for rid in index if rid not in keep}
    for rid in gone:
        obj = index.pop(rid, None)
        if obj is not None:
            remember_own(scene, rid, obj)
            remove_object(obj)
            removed += 1
    objects = head.get("objects") or []
    # read after the removals, which take out the link's materials nothing uses any more
    made = rodeo_materials()
    root = root_collection(scene) if objects else None
    at = 0
    for o in objects:
        arrays = []
        for part in o.get("parts", []):
            arrays.append(data[at : at + part["count"]])
            at += part["count"]
        kind = str(o.get("kind") or "Object")
        name = str(o.get("name") or kind[:1].upper() + kind[1:])[:60]
        obj = index.get(o["id"])
        fresh = obj is None
        if fresh:
            obj = bpy.data.objects.new(name, bpy.data.meshes.new(name))
            obj["rodeo_id"] = o["id"]
            obj["rodeo_name"] = name
            index[o["id"]] = obj
            added += 1
        else:
            changed += 1
            if obj.get("rodeo_name") != name:
                obj.name = name
                obj.data.name = name
                obj["rodeo_name"] = name
        set_mesh(obj, o.get("parts", []), arrays, made)
        if fresh:
            restore_own(scene, o["id"], obj.data)
        home = layer_collection(root, str(o.get("layerId", "")), str(o.get("layer", "")))
        if home not in obj.users_collection:
            home.objects.link(obj)
        # off the collections of the layers it is no longer on (the user's own collections are left)
        for c in list(obj.users_collection):
            if c != home and c.get("rodeo_layer") is not None:
                c.objects.unlink(obj)
    # layers with nothing left in them go, unless something of Blender's own was put in them
    for root in [c for c in scene.collection.children_recursive if c.get("rodeo_root")]:
        for c in list(root.children):
            if c.get("rodeo_layer") is not None and len(c.all_objects) == 0 and len(c.children) == 0:
                bpy.data.collections.remove(c)
    if isinstance(head.get("drawing"), str):
        LIVE.drawing = head["drawing"]
    return {
        "scene": LIVE.scene,
        "added": added,
        "changed": changed,
        "removed": removed,
        "objects": len(index),
        "ms": round((time.perf_counter() - started) * 1000),
    }


def scene_state():
    """What Blender shows of Rodeo's model, object by object, in metres: for checks and for a plug-in that asks."""
    out = []
    for rid, obj in sorted(rodeo_objects().items()):
        mesh = obj.data
        corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
        out.append(
            {
                "id": rid,
                "name": obj.name,
                "collections": [c.name for c in obj.users_collection],
                "vertices": len(mesh.vertices),
                "faces": len(mesh.polygons),
                "materials": [m.name if m else None for m in mesh.materials],
                "slots": [s.material.name if s.material else None for s in obj.material_slots],
                "min": [round(min(c[i] for c in corners), 4) for i in range(3)],
                "max": [round(max(c[i] for c in corners), 4) for i in range(3)],
            }
        )
    return {"scene": LIVE.scene, "drawing": LIVE.drawing, "objects": out}


# ---- the HTTP side ---------------------------------------------------------------------------------


def handler_for(extra, gpu, live):
    class Handler(BaseHTTPRequestHandler):
        server_version = "RodeoBlenderBridge/2"

        def cors(self):
            origin = self.headers.get("Origin", "")
            if allowed(origin, extra):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Rodeo-Render")
                # Chrome asks before a public page reaches this computer
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Access-Control-Max-Age", "600")

        def answer(self, status, body, kind="application/json"):
            self.send_response(status)
            self.cors()
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def refuse(self, status, message):
            self.answer(status, json.dumps({"error": message}).encode())

        def answer_json(self, value, status=200):
            self.answer(status, json.dumps(value).encode())

        def from_allowed(self):
            """False (and refused) for a page at an origin not allowed; a request with no Origin is this computer's own."""
            origin = self.headers.get("Origin", "")
            if origin and not allowed(origin, extra):
                self.refuse(403, f"{origin} may not use this bridge: start it with --allow-origin {origin}")
                return False
            return True

        def body(self, what):
            """The request's body, or None when it was refused."""
            size = int(self.headers.get("Content-Length") or 0)
            if size <= 0 or size > MAX_BODY:
                self.refuse(413, f"Send {what}, under 1 GB")
                return None
            return self.rfile.read(size)

        def do_OPTIONS(self):
            self.send_response(204 if allowed(self.headers.get("Origin", ""), extra) else 403)
            self.cors()
            self.end_headers()

        def do_GET(self):
            if not self.from_allowed():
                return
            if self.path == "/status":
                return self.answer_json({"ok": True, "blender": bpy.app.version_string, "gpu": gpu, "live": live, "scene": LIVE.scene if live else None})
            if self.path == "/scene":
                if not live:
                    return self.refuse(409, "This bridge renders only: start Blender with its window to follow Rodeo")
                return self.answer_json(on_main(scene_state))
            return self.refuse(404, "Not found")

        def do_POST(self):
            if self.path == "/render":
                return self.post_render()
            if self.path == "/scene":
                return self.post_scene()
            return self.refuse(404, "Not found")

        def post_scene(self):
            if not self.from_allowed():
                return
            if not live:
                return self.refuse(409, "This Blender renders only (it was started with -b): start Blender with its window to follow Rodeo live, blender -P rodeo_bridge.py")
            body = self.body("the change")
            if body is None:
                return
            try:
                head, data = read_change(body)
            except (ValueError, json.JSONDecodeError, UnicodeDecodeError) as err:
                return self.refuse(400, f"The change isn't one the bridge reads: {err}")
            try:
                result = on_main(lambda: apply_change(head, data))
            except Exception as err:  # Blender's fault or the change's: said to the plug-in, the bridge stays up
                print(f"[rodeo] change failed: {err}", file=sys.stderr)
                return self.refuse(422, f"Blender couldn't take the change: {err}")
            if result.get("resync"):
                return self.answer_json({"error": "Blender's scene is new: send everything again", "scene": result["scene"]}, 409)
            print(f"[rodeo] +{result['added']} ~{result['changed']} -{result['removed']}: {result['objects']} objects, {result['ms']} ms (waited {result.get('waited', 0)} ms for Blender)", file=sys.stderr)
            self.answer_json(result)

        def post_render(self):
            if not self.from_allowed():
                return
            if live:
                return self.refuse(409, "This Blender is following Rodeo live, and a render here would replace its scene: render from Blender itself, or start a second bridge for Render Image with blender -b -P rodeo_bridge.py -- --port 7417")
            body = self.body("the model as binary glTF")
            if body is None:
                return
            try:
                meta = json.loads(self.headers.get("X-Rodeo-Render") or "{}")
            except json.JSONDecodeError:
                return self.refuse(400, "X-Rodeo-Render isn't JSON")
            if body[:4] != b"glTF":
                return self.refuse(400, "The body isn't binary glTF")
            try:
                picture = render(meta, body, gpu)
            except Exception as err:  # the request's fault or Blender's: said to the plug-in, the bridge stays up
                print(f"[rodeo] render failed: {err}", file=sys.stderr)
                return self.refuse(422, f"Blender couldn't render it: {err}")
            self.answer(200, picture, "image/png")

        def log_message(self, fmt, *args):
            print("[rodeo] " + fmt % args, file=sys.stderr)

    return Handler


def stop_earlier():
    """A bridge this Blender started before (the script run again from the Text Editor) stops, freeing its port."""
    earlier = bpy.app.driver_namespace.pop("rodeo_bridge", None)
    if not earlier:
        return
    server, timer = earlier
    server.shutdown()
    server.server_close()
    if timer is not None and bpy.app.timers.is_registered(timer):
        bpy.app.timers.unregister(timer)
    for h in list(bpy.app.handlers.load_post):
        if getattr(h, "__name__", "") == "new_file":
            bpy.app.handlers.load_post.remove(h)


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(prog="rodeo_bridge.py", description="Renders Rodeo's pictures in Blender, or follows Rodeo's model live.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--allow-origin", action="append", default=[], help="another address of Rodeo allowed to use the bridge")
    parser.add_argument("--live", action="store_true", help="follow Rodeo's model with no window (-b), as checks do")
    args = parser.parse_args(argv)
    windowed = not bpy.app.background
    live = windowed or args.live
    stop_earlier()
    gpu = None if live else use_gpu()
    what = "follows Rodeo live" if live else "renders for Rodeo"
    if not windowed:
        server = HTTPServer(("127.0.0.1", args.port), handler_for(set(args.allow_origin), gpu, live))
        print(f"[rodeo] Blender {bpy.app.version_string} {what} on http://127.0.0.1:{args.port} ({gpu or 'CPU'})", file=sys.stderr)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        return
    # with Blender's window: requests are read on a thread of their own, and the scene is changed on Blender's, by a timer
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(set(args.allow_origin), gpu, live))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, name="rodeo-bridge", daemon=True).start()
    bpy.app.timers.register(pump, first_interval=PUMP_EVERY, persistent=True)
    bpy.app.handlers.load_post.append(new_file)
    bpy.app.driver_namespace["rodeo_bridge"] = (server, pump)
    print(f"[rodeo] Blender {bpy.app.version_string} {what} on http://127.0.0.1:{args.port}", file=sys.stderr)


# run as a script (blender -P, or Run Script in the Text Editor); live_check.py imports it instead
if __name__ == "__main__":
    main()
