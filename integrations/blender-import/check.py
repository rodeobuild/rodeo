# GPL-3.0-or-later
"""Checks the Rodeo CAD Import add-on inside Blender 4.4 (headless):

    blender -b --factory-startup --python integrations/blender-import/check.py -- <converter> [--out <folder>] [--private <folder>]

<converter> is the rodeo binary or rodeo.mjs to test with (the add-on's preference). --out is where the
picture and scratch files go (default: a temporary folder). --private <folder> imports one .rvt, one .pln or
.pla and one .vwx from that folder, under 100 MB each, and prints counts only: it never prints a file name.

The add-on is enabled from its own folder (no user configuration is written). Exits 1 when a check fails.
"""

import argparse
import math
import os
import re
import shutil
import stat
import sys
import tempfile
import time

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)  # the folder that holds rodeo_import/, so addon_utils finds the add-on

PUBLIC = [
    os.path.join(REPO, "docs/learn/files/small-building.ifc"),
    os.path.join(REPO, "docs/learn/files/small-shed.3dm"),
    os.path.join(REPO, "docs/learn/files/small-shed-symbols.skp"),
    os.path.join(REPO, "docs/learn/files/small-shed.step"),
]
PRIVATE_KINDS = {"rvt": ".rvt", "pln": ".pln", "pla": ".pla", "vwx": ".vwx"}
PRIVATE_MAX = 100 * 1024 * 1024

failures = 0
passes = 0


def check(label, ok, detail=""):
    global failures, passes
    if ok:
        passes += 1
    else:
        failures += 1
    suffix = f"  ({detail})" if detail and not ok else ""
    print(f"{'PASS' if ok else 'FAIL'}  {label}{suffix}", flush=True)


def parse():
    # blender passes its own arguments first; ours come after the "--"
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("converter")
    parser.add_argument("--out", default="")
    parser.add_argument("--private", default="")
    parser.add_argument("--zip", default="", help="install this built zip into the user repository and check the installed copy instead")
    return parser.parse_args(argv)


def enable_addon():
    """Enables the add-on from its folder, as Blender does for an add-on it has been given: the folder is on the
    search path and addon_utils enables it, which also creates its preferences entry. Nothing is written to a
    user configuration."""
    import addon_utils

    addon_utils.enable("rodeo_import", default_set=True, handle_error=lambda exc: print(f"enable error: {exc}"))
    return sys.modules["rodeo_import"]


def run_import(path, results, jobs=None):
    """Starts the import with the operator and drives its timer until the converter has finished."""
    if jobs is None:
        from rodeo_import import jobs
    jobs.last = None
    op = bpy.ops.rodeo_import.cad(filepath=path)
    started = time.monotonic()
    while True:
        wait = jobs.tick()
        if wait is None:
            break
        time.sleep(wait)
    results["seconds"] = time.monotonic() - started
    return op, jobs.last


def mesh_objects(objs):
    return [o for o in objs if o.type == "MESH"]


def world_bounds(objs):
    lo = [math.inf] * 3
    hi = [-math.inf] * 3
    for o in mesh_objects(objs):
        for corner in o.bound_box:
            world = o.matrix_world @ bpy_vector(corner)
            for i in range(3):
                lo[i] = min(lo[i], world[i])
                hi[i] = max(hi[i], world[i])
    return lo, hi


def bpy_vector(v):
    from mathutils import Vector

    return Vector(v)


def check_public(path, out_dir):
    from rodeo_import import jobs

    name = os.path.basename(path)
    stem = os.path.splitext(name)[0]
    print(f"-- {name}", flush=True)
    results = {}
    op, last = run_import(path, results)
    check(f"{name}: the operator started the conversion", op == {"FINISHED"}, str(op))
    if not isinstance(last, jobs.Result):
        check(f"{name}: converted and imported", False, (str(last) if last else "no result").splitlines()[0][:200])
        return None
    check(f"{name}: converted and imported in {results['seconds']:.1f} s", True)
    objs = last.objects
    check(f"{name}: objects were added ({len(objs)})", len(objs) > 0)
    # Blender adds .001 when a collection of that name is already in the file (the same file imported twice)
    named = re.fullmatch(re.escape(stem) + r"(\.\d{3})?", last.collection.name) is not None
    check(f"{name}: the collection is named after the file", named, last.collection.name)
    in_coll = all(o.name in last.collection.objects for o in objs)
    check(f"{name}: every new object is in that collection", in_coll)
    meshes = mesh_objects(objs)
    check(f"{name}: there are mesh objects ({len(meshes)})", len(meshes) > 0)
    empty = [o.name for o in meshes if len(o.data.vertices) == 0]
    check(f"{name}: every mesh has vertices", not empty, f"{len(empty)} empty")
    lo, hi = world_bounds(objs)
    finite = all(math.isfinite(v) for v in lo + hi)
    span = [h - l for h, l in zip(hi, lo)] if finite else [0, 0, 0]
    check(f"{name}: the bounding box is finite", finite)
    check(f"{name}: the bounding box is not zero (span {', '.join(f'{s:.3f}' for s in span)})", finite and max(span) > 0)
    if last.glb_materials > 0:
        check(f"{name}: materials came in ({last.materials} of {last.glb_materials} the converter wrote)", last.materials > 0)
    else:
        print(f"note  {name}: the converter wrote no materials for this file", flush=True)
    return last


def check_picture(last, out_dir):
    """Renders the imported model with Workbench, framed on its bounds, and saves a PNG to out_dir."""
    scene = bpy.context.scene
    view_layer = bpy.context.view_layer
    for child in view_layer.layer_collection.children:
        child.exclude = child.name != last.collection.name
    lo, hi = world_bounds(last.objects)
    centre = [(a + b) / 2 for a, b in zip(lo, hi)]
    radius = max(max(b - a for a, b in zip(lo, hi)) / 2, 1e-3)

    target = bpy.data.objects.new("RodeoCheckTarget", None)
    target.location = centre
    scene.collection.objects.link(target)
    cam_data = bpy.data.cameras.new("RodeoCheckCamera")
    cam_data.lens = 35
    cam_data.clip_end = radius * 100
    cam = bpy.data.objects.new("RodeoCheckCamera", cam_data)
    scene.collection.objects.link(cam)
    cam.location = (centre[0] + radius * 2.2, centre[1] - radius * 2.6, centre[2] + radius * 1.6)
    constraint = cam.constraints.new("TRACK_TO")
    constraint.target = target
    constraint.track_axis = "TRACK_NEGATIVE_Z"
    constraint.up_axis = "UP_Y"
    scene.camera = cam

    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    picture = os.path.join(out_dir, f"picture-{os.path.splitext(last.name)[0]}.png")
    scene.render.filepath = picture
    bpy.ops.render.render(write_still=True)
    ok = os.path.isfile(picture) and os.path.getsize(picture) > 0
    check("picture: a PNG was rendered", ok, picture)
    print(f"picture: {picture}", flush=True)


def check_converter_search(converter_arg, scratch):
    """Each step of the search order, on its own: a fake PATH, a fake npx, and no converter at all."""
    from rodeo_import import converter as conv

    shutil.rmtree(os.path.join(scratch, "search"), ignore_errors=True)  # each run starts from empty folders
    node = shutil.which("node")
    check("search: node 22 or later is installed for the test", bool(node) and conv.node_version(node) >= 22, node or "none")

    # 1. a converter shipped in the add-on's bin folder for this platform
    bundle = os.path.join(scratch, "search", "bundle")
    folder = conv.platform_dir()
    os.makedirs(os.path.join(bundle, folder), exist_ok=True)
    shipped = os.path.join(bundle, folder, conv.binary_name())
    shutil.copy(converter_arg, shipped)
    os.chmod(shipped, os.stat(shipped).st_mode | stat.S_IXUSR)
    got = conv.find_converter("", search="", bundle_dir=bundle)
    check("search 1: the bundled binary comes first", got.source == "bundled", got.source)

    # 2. the preference
    got = conv.find_converter(converter_arg, search="", bundle_dir=os.path.join(scratch, "search", "none"))
    check("search 2: the preference's path is used", got.source == "preference", got.source)

    # 3. rodeo on the PATH (only that folder is searched)
    path_dir = os.path.join(scratch, "search", "path")
    os.makedirs(path_dir, exist_ok=True)
    on_path = os.path.join(path_dir, "rodeo")
    shutil.copy(converter_arg, on_path)
    os.chmod(on_path, os.stat(on_path).st_mode | stat.S_IXUSR)
    got = conv.find_converter("", search=path_dir, bundle_dir=os.path.join(scratch, "search", "none"))
    check("search 3: rodeo on the PATH", got.source == "PATH", got.source)

    # 4. npx with node 22: a fake npx that runs the bundle with node, so the argv shape is the real one
    npx_dir = os.path.join(scratch, "search", "npx")
    os.makedirs(npx_dir, exist_ok=True)
    os.symlink(node, os.path.join(npx_dir, "node"))
    fake = os.path.join(npx_dir, "npx")
    bundle_mjs = os.path.join(REPO, "cli", "dist", "rodeo.mjs")
    with open(fake, "w") as f:
        f.write('#!/bin/sh\n# fake npx for the check: npx -y <package> args... runs the bundle with node\n')
        f.write(f'[ "$1" = "-y" ] && [ "$2" = "@rodeo.build/cli" ] || {{ echo "bad npx args: $*" >&2; exit 2; }}\n')
        f.write(f'shift 2\nexec "{node}" "{bundle_mjs}" "$@"\n')
    os.chmod(fake, 0o755)
    got = conv.find_converter("", search=npx_dir, bundle_dir=os.path.join(scratch, "search", "none"))
    check("search 4: npx @rodeo.build/cli with node 22", got.source == "npx" and got.argv[-1] == "@rodeo.build/cli", str(got.argv))
    try:
        version = conv.read_version(got)
        check("search 4: the npx route runs the converter", bool(version), version)
    except conv.ConverterFailed as err:
        check("search 4: the npx route runs the converter", False, str(err))

    # 5. nothing at all: one clear message
    empty = os.path.join(scratch, "search", "empty")
    os.makedirs(empty, exist_ok=True)
    try:
        conv.find_converter("", search=empty, bundle_dir=os.path.join(scratch, "search", "none"))
        check("search 5: nothing found gives the install message", False, "a converter was found")
    except conv.ConverterMissing as err:
        check("search 5: nothing found gives the install message", "npm install -g @rodeo.build/cli" in str(err))

    # a preference that points nowhere says so, rather than falling through to another converter
    try:
        conv.find_converter(os.path.join(scratch, "search", "nowhere", "rodeo"), search=path_dir, bundle_dir=os.path.join(scratch, "search", "none"))
        check("search: a wrong preference path is reported", False, "no error")
    except conv.ConverterMissing as err:
        check("search: a wrong preference path is reported", "No converter at" in str(err))


def check_corrupt(scratch, prefs_path):
    """A file the converter cannot read: the converter's own text comes back and no collection is left behind."""
    from rodeo_import import jobs

    bad = os.path.join(scratch, "not-a-model.ifc")
    with open(bad, "w") as f:
        f.write("this is not an IFC file\n")
    before = set(bpy.data.collections)
    results = {}
    op, last = run_import(bad, results)
    check("corrupt file: the operator starts", op == {"FINISHED"}, str(op))
    check("corrupt file: the import reports a failure", isinstance(last, jobs.ImportFailed))
    text = str(last) if last else ""
    check("corrupt file: the converter's own text is kept", len(text.strip()) > 0, "no text")
    leftover = set(bpy.data.collections) - before
    check("corrupt file: no collection is left behind", not leftover, str(leftover))


def check_drop_handler():
    """The drop handler is registered for the 3D view, and hands its files to the import operator."""
    handlers = [c for c in bpy.types.FileHandler.__subclasses__() if c.bl_idname == "RODEO_IMPORT_FH_cad"]
    check("drop: the file handler is registered", len(handlers) == 1, str(len(handlers)))
    if handlers:
        fh = handlers[0]
        check("drop: it runs rodeo_import.cad", fh.bl_import_operator == "rodeo_import.cad", fh.bl_import_operator)
        check("drop: it takes .rvt, .pln, .vwx and .skp", all(e in fh.bl_file_extensions.split(";") for e in (".rvt", ".pln", ".vwx", ".skp")))


def check_preferences_panel():
    """The preferences draw the converter path and one read-only line with the converter found."""
    from rodeo_import import prefs

    lines, props = [], []

    class Layout:
        def prop(self, owner, name):
            props.append(name)

        def label(self, text=""):
            lines.append(text)

    class Panel:
        layout = Layout()
        converter_path = ""

    prefs.RodeoImportPreferences.draw(Panel(), bpy.context)
    check("preferences: the converter path field is drawn", "converter_path" in props)
    check("preferences: the status line says what was found", any(l.startswith("Found:") or "not found" in l for l in lines), str(lines))


def check_menu_entry():
    """The File > Import entry: its function adds the operator to a menu layout (the append itself is Blender's)."""
    from rodeo_import import ops

    calls = []

    class Layout:
        def operator(self, idname, text=""):
            calls.append((idname, text))

    class Menu:
        layout = Layout()

    ops.menu_import(Menu(), bpy.context)
    check("File > Import: the entry opens rodeo_import.cad", any(c[0] == "rodeo_import.cad" for c in calls), str(calls))


def check_missing(scratch, addon_name):
    """No converter at the preference path: the path is read back, and the search refuses it."""
    from rodeo_import import ops, converter as conv

    prefs = bpy.context.preferences.addons[addon_name].preferences
    wrong = os.path.join(scratch, "nowhere", "rodeo")
    saved = prefs.converter_path
    try:
        prefs.converter_path = wrong
        path = ops.converter_path()
        check("missing: the preference path is read", path == wrong, path)
        try:
            conv.find_converter(path, search="")
            check("missing: a wrong path is refused", False, "converter found")
        except conv.ConverterMissing:
            check("missing: a wrong path is refused", True)
    finally:
        prefs.converter_path = saved


def check_status_line(converter_arg):
    from rodeo_import import prefs

    text = prefs._status(converter_arg)
    check("status line: says the converter found and its version", "Found:" in text and "·" in text, text)
    print(f"status line: {text}", flush=True)


def check_private(folder, scratch):
    """Counts only. Names of the files are never printed: each result is labelled with its kind.

    For each kind, up to three files under 100 MB are tried, largest first, until one imports with objects.
    """
    from rodeo_import import jobs

    found = {}
    for root, _dirs, files in os.walk(folder):
        for name in files:
            ext = os.path.splitext(name)[1].lower()
            kind = next((k for k, e in PRIVATE_KINDS.items() if e == ext), None)
            path = os.path.join(root, name)
            if kind and os.path.isfile(path) and os.path.getsize(path) <= PRIVATE_MAX:  # a broken link is skipped
                found.setdefault(kind, []).append(path)
    counts = {k: len(v) for k, v in found.items()}
    print(f"private: files under 100 MB by kind {counts}", flush=True)
    for label, kinds in (("rvt", ("rvt",)), ("pln", ("pln", "pla")), ("vwx", ("vwx",))):
        candidates = sorted(
            (p for k in kinds for p in found.get(k, [])), key=os.path.getsize, reverse=True
        )
        if not candidates:
            check(f"private {label}: a sample was found", False, "none under 100 MB")
            continue
        imported = False
        for index, path in enumerate(candidates[:3], start=1):
            # a link under a neutral name: the file's own name never reaches the converter's messages or the console
            tmp = os.path.join(scratch, "private")
            os.makedirs(tmp, exist_ok=True)
            staged = os.path.join(tmp, f"private-sample.{label}")
            if os.path.lexists(staged):
                os.remove(staged)
            os.symlink(path, staged)
            results = {}
            _op, last = run_import(staged, results)
            os.remove(staged)
            if isinstance(last, jobs.Result):
                meshes = len(mesh_objects(last.objects))
                print(
                    f"private {label} ({index} of {len(candidates)} tried): {len(last.objects)} objects, "
                    f"{meshes} meshes, {last.materials} materials, {results['seconds']:.1f} s, "
                    f"{os.path.getsize(path) // 1048576} MB",
                    flush=True,
                )
                check(f"private {label}: objects were added", len(last.objects) > 0)
                imported = True
                break
            reason = (str(last) if last else "no result").splitlines()[0][:200]
            print(f"private {label} ({index}): FAILED ({reason})", flush=True)
        if not imported:
            check(f"private {label}: converted and imported", False, "no candidate imported")


def check_zip(zip_path, converter_arg, scratch):
    """Installs the built zip the way Blender installs an extension (into the user repository, which the check
    keeps under BLENDER_USER_RESOURCES, never the user's own), enables it, and imports one public model with it."""
    import importlib

    prefs = bpy.context.preferences
    repo = next((r for r in prefs.extensions.repos if r.module == "user_default"), None)
    check("zip: the user repository is there", repo is not None)
    if repo is None:
        return
    try:
        bpy.ops.extensions.package_install_files(filepath=zip_path, repo="user_default", enable_on_install=True)
        installed = True
    except RuntimeError as err:
        check("zip: installed", False, str(err).splitlines()[0][:200])
        installed = False
    pkg = "bl_ext.user_default.rodeo_import"
    if installed:
        check("zip: installed and enabled as an extension", pkg in prefs.addons, pkg)
    if pkg not in prefs.addons:
        return
    prefs.addons[pkg].preferences.converter_path = converter_arg
    import zipfile

    conv = importlib.import_module(pkg + ".converter")
    shipped = any(n.startswith("bin/") for n in zipfile.ZipFile(zip_path).namelist())
    search = conv.find_converter("")  # the preference is not used when a shipped binary is found first
    if shipped:
        check("zip: the converter shipped inside the zip is found first", search.source == "bundled", search.source)
    else:
        check("zip: no converter shipped, the search goes on to the PATH or npx", search.source in ("PATH", "npx"), search.source)
    jobs = importlib.import_module(pkg + ".jobs")
    path = next((p for p in PUBLIC if os.path.isfile(p)), None)
    results = {}
    op, last = run_import(path, results, jobs)
    check("zip: the installed copy imports a public model", op == {"FINISHED"} and isinstance(last, jobs.Result), str(last))
    if isinstance(last, jobs.Result):
        check(f"zip: {len(last.objects)} objects in the collection", len(last.objects) > 0)


def main():
    args = parse()
    converter_arg = os.path.abspath(os.path.expanduser(args.converter))
    scratch = os.path.abspath(args.out) if args.out else tempfile.mkdtemp(prefix="rodeo-blender-check-")
    os.makedirs(scratch, exist_ok=True)
    if not os.path.isfile(converter_arg):
        print(f"FAIL  converter not found: {converter_arg}")
        return 1

    if args.zip:
        check_zip(os.path.abspath(args.zip), converter_arg, scratch)
        print(f"\n{passes} passed, {failures} failed", flush=True)
        return 1 if failures else 0

    addon = enable_addon()
    from rodeo_import import prefs

    check("the add-on registers its operator", hasattr(bpy.ops.rodeo_import, "cad"))
    check_menu_entry()
    check_drop_handler()
    check_preferences_panel()

    bpy.context.preferences.addons[addon.__name__].preferences.converter_path = converter_arg
    check_status_line(converter_arg)

    print("-- converter search", flush=True)
    check_converter_search(converter_arg, scratch)
    check_missing(scratch, addon.__name__)

    print("-- public models", flush=True)
    picture_model = None
    for path in PUBLIC:
        if not os.path.isfile(path):
            check(f"{os.path.basename(path)}: the public file is in the repo", False, path)
            continue
        last = check_public(path, scratch)
        if picture_model is None and last is not None:
            picture_model = last

    print("-- corrupt input", flush=True)
    check_corrupt(scratch, converter_arg)

    if picture_model is not None:
        check_picture(picture_model, scratch)

    if args.private:
        print("-- private samples (counts only)", flush=True)
        check_private(os.path.expanduser(args.private), scratch)

    print(f"\n{passes} passed, {failures} failed", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    try:
        code = main()
    except Exception:
        import traceback

        traceback.print_exc()
        code = 1
    print(f"exit {code}", flush=True)
    sys.exit(code)
