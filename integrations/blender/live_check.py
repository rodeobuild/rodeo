"""Checks the bridge's live scene code inside Blender, with no Rodeo and no network:

    blender -b --factory-startup -P integrations/blender/live_check.py

Changes packed as live-link-to-blender.js packs them go through read_change and apply_change: objects
added on their layers' collections, one replaced in place keeping what was added to it in Blender (a
material of its own, a modifier, where it was moved), recoloured, renamed, moved to another layer,
removed with its layer's collection, a change for a scene Blender no longer has, and changes the
bridge refuses. Exits 1 when a check fails.
"""

import json
import os
import struct
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rodeo_bridge as bridge  # noqa: E402  (after the path, and without starting a server)

failures = 0
passes = 0


def check(label, ok, detail=""):
    global failures, passes
    if ok:
        passes += 1
    else:
        failures += 1
    print(f"{'PASS' if ok else 'FAIL'}  {label}{'  (' + str(detail) + ')' if not ok and detail else ''}")


def box(x0, y0, z0, x1, y1, z1):
    """A box's 12 triangles, millimetres, as Rodeo's model gives them."""
    p = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    faces = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return np.array([c for f in faces for i in f for c in p[i]], dtype=np.float32)


def pack(head, objects):
    """A change as the plug-in sends it: the JSON head's length, the head, then each part's triangles."""
    floats = []
    head = dict(head)
    head["objects"] = []
    for o in objects:
        parts = []
        for colour, opacity, tris in o.pop("parts"):
            parts.append({"color": colour, "opacity": opacity, "count": len(tris)})
            floats.append(tris)
        head["objects"].append({**o, "parts": parts})
    text = json.dumps(head).encode()
    pad = (-(4 + len(text))) % 4
    data = np.concatenate(floats).astype("<f4").tobytes() if floats else b""
    return struct.pack("<I", len(text)) + text + b" " * pad + data


def send(head, objects):
    return bridge.apply_change(*bridge.read_change(pack(head, objects)))


def find(rid):
    return bridge.rodeo_objects().get(rid)


scene = bpy.context.scene
A = "{11111111-aaaa-4aaa-8aaa-000000000001}"
B = "{11111111-aaaa-4aaa-8aaa-000000000002}"

# the first change: everything, with the ids that stay
r = send({"keep": [A, B], "drawing": "check.vwx"}, [
    {"id": A, "name": "", "kind": "Wall", "layer": "Ground", "layerId": "L1", "parts": [("#c03020", 1, box(0, 0, 0, 5000, 200, 2700))]},
    {"id": B, "name": "Table", "kind": "Extrude", "layer": "Furniture", "layerId": "L2", "parts": [("#2060c0", 1, box(1000, 1000, 0, 2000, 1800, 750)), ("#ffffff", 0.5, box(1000, 1000, 750, 2000, 1800, 760))]},
])
check("the first change adds both", r["added"] == 2 and r["objects"] == 2, r)
a, b = find(A), find(B)
check("an object is named for Rodeo's (its kind with no name)", a is not None and a.name == "Wall" and b is not None and b.name == "Table", [a and a.name, b and b.name])
check("a box is 8 vertices and 12 faces in metres", a is not None and len(a.data.vertices) == 8 and len(a.data.polygons) == 12, a and (len(a.data.vertices), len(a.data.polygons)))
xs = [v.co.x for v in a.data.vertices]
zs = [v.co.z for v in a.data.vertices]
check("millimetres become metres, z up", abs(max(xs) - 5.0) < 1e-5 and abs(max(zs) - 2.7) < 1e-5, (max(xs), max(zs)))
check("flat shaded", not any(p.use_smooth for p in a.data.polygons))
root = [c for c in scene.collection.children if c.get("rodeo_root")]
check("a Rodeo collection with a collection per layer", len(root) == 1 and sorted(c.name for c in root[0].children) == ["Furniture", "Ground"], root and [c.name for c in root[0].children])
check("each object is in its layer's collection", [c.name for c in a.users_collection] == ["Ground"] and [c.name for c in b.users_collection] == ["Furniture"])
check("a part per material slot, in the parts' colours", [m.name for m in b.data.materials] == ["Rodeo #2060c0", "Rodeo #ffffff 50%"], [m.name for m in b.data.materials])
check("faces take their part's slot", sorted(set(p.material_index for p in b.data.polygons)) == [0, 1])
glass = b.data.materials[1]
check("a see-through part's material lets light through", abs(glass.diffuse_color[3] - 0.5) < 1e-6 and abs(glass.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value - 0.5) < 1e-6)
red = a.data.materials[0].diffuse_color
check("colours are linear in Blender", abs(red[0] - bridge.srgb_to_linear(0xC0 / 255)) < 1e-4 and red[0] < 0.6, red[:])

# what the user did in Blender: their own material on the wall, a bevel, the wall moved, a light
mine = bpy.data.materials.new("Plaster")
a.data.materials[0] = mine
a.modifiers.new("Bevel", "BEVEL")
a.location.z = 0.01
lamp = bpy.data.objects.new("Lamp", bpy.data.lights.new("Lamp", "POINT"))
scene.collection.objects.link(lamp)
pointer = a.as_pointer()

r = send({"scene": r["scene"]}, [{"id": A, "name": "", "kind": "Wall", "layer": "Ground", "layerId": "L1", "parts": [("#30c020", 1, box(0, 0, 0, 6000, 200, 3000))]}])
a = find(A)
check("a changed object is replaced in place", r["changed"] == 1 and r["added"] == 0 and a is not None and a.as_pointer() == pointer, r)
check("its new shape", abs(max(v.co.x for v in a.data.vertices) - 6.0) < 1e-5 and abs(max(v.co.z for v in a.data.vertices) - 3.0) < 1e-5)
check("a material of Blender's own stays", a.data.materials[0] == mine, a.data.materials[0] and a.data.materials[0].name)
check("its modifier and where it was moved stay", "Bevel" in a.modifiers and abs(a.location.z - 0.01) < 1e-9)
check("lights of Blender's own stay", bpy.data.objects.get("Lamp") is not None)

r = send({"scene": r["scene"]}, [{"id": B, "name": "Desk", "kind": "Extrude", "layer": "Furniture", "layerId": "L2", "parts": [("#e0a000", 1, box(1000, 1000, 0, 2400, 1800, 750))]}])
b = find(B)
check("a renamed object takes its new name", b.name == "Desk")
check("a recoloured part takes the link's material for its colour", [m.name for m in b.data.materials] == ["Rodeo #e0a000"], [m.name for m in b.data.materials])
check("a part gone takes its slot with it", len(b.data.materials) == 1 and all(p.material_index == 0 for p in b.data.polygons))

r = send({"scene": r["scene"]}, [{"id": B, "name": "Desk", "kind": "Extrude", "layer": "Ground", "layerId": "L1", "parts": [("#e0a000", 1, box(1000, 1000, 0, 2400, 1800, 750))]}])
b = find(B)
check("an object moved to another layer moves collection", [c.name for c in b.users_collection] == ["Ground"])
check("a layer with nothing left goes", sorted(c.name for c in root[0].children) == ["Ground"], [c.name for c in root[0].children])

r = send({"scene": r["scene"], "remove": [B, "{not-sent}"]}, [])
check("a removed object goes, an unknown id is nothing", r["removed"] == 1 and find(B) is None and find(A) is not None, r)
check("its mesh goes with it", not any(m.name.startswith("Desk") for m in bpy.data.meshes))

# Rodeo takes the wall away (deleted, or grouped) and brings it back (undo): Blender's own material goes back on it
r = send({"scene": r["scene"], "remove": [A]}, [])
check("the wall with a material of Blender's own goes", find(A) is None and r["removed"] == 1)
r = send({"scene": r["scene"]}, [{"id": A, "name": "", "kind": "wall", "layer": "Ground", "layerId": "L1", "parts": [("#30c020", 1, box(0, 0, 0, 6000, 200, 3000))]}])
a = find(A)
check("brought back, it has Blender's own material again", a is not None and a.data.materials[0] == mine, a and [m.name for m in a.data.materials])
check("a kind with no name is capitalised", a is not None and a.name == "Wall", a and a.name)

# one change that removes the last object of a colour and adds another of it: the link's material is made again, not reused removed
C = "{11111111-aaaa-4aaa-8aaa-000000000003}"
D = "{11111111-aaaa-4aaa-8aaa-000000000004}"
r = send({"scene": r["scene"]}, [{"id": C, "kind": "slab", "layer": "Ground", "layerId": "L1", "parts": [("#123456", 1, box(0, 0, -200, 1000, 1000, 0))]}])
r = send({"scene": r["scene"], "remove": [C]}, [{"id": D, "kind": "slab", "layer": "Ground", "layerId": "L1", "parts": [("#123456", 1, box(0, 0, -200, 2000, 1000, 0))]}])
d = find(D)
check("a colour's last object removed and another added in one change", find(C) is None and d is not None and d.data.materials[0].name == "Rodeo #123456", r)
send({"scene": r["scene"], "remove": [D]}, [])

r = send({"scene": "an-older-scene"}, [{"id": B, "name": "", "kind": "Wall", "layer": "Ground", "layerId": "L1", "parts": []}])
check("a change for a scene Blender no longer has asks for everything again", r.get("resync") is True and find(B) is None, r)
bridge.new_file(None)
check("opening a .blend makes the scene new", bridge.LIVE.scene != r["scene"])

r = send({"keep": [A]}, [])
check("everything again with only the ids that stay keeps the wall", r["removed"] == 0 and find(A) is not None and r["scene"] == bridge.LIVE.scene)
r = send({"keep": []}, [])
check("keeping nothing removes every Rodeo object, and only those", find(A) is None and bpy.data.objects.get("Lamp") is not None)


def refused(body):
    try:
        bridge.read_change(body)
        return False
    except (ValueError, json.JSONDecodeError):
        return True


good = pack({"keep": [A]}, [{"id": A, "parts": [("#000000", 1, box(0, 0, 0, 1, 1, 1))]}])
check("a change packed whole is read", not refused(good))
check("a change missing numbers is refused", refused(good[:-4]))
check("a colour that isn't #rrggbb is refused", refused(pack({}, [{"id": A, "parts": [("red", 1, box(0, 0, 0, 1, 1, 1))]}])))
check("an id with odd characters is refused", refused(pack({}, [{"id": "a b/../c", "parts": []}])))
check("a head longer than the body is refused", refused(struct.pack("<I", 999) + b"{}"))
check("a part that isn't whole triangles is refused", refused(pack({}, [{"id": A, "parts": [("#000000", 1, np.zeros(10, np.float32))]}])))

print(f"\n{passes} passed, {failures} failed")
sys.exit(1 if failures else 0)
