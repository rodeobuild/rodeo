# GPL-3.0-or-later
"""Checks the Rhino script's converter code without Rhino: the search order, and a conversion to .3dm that
reads back with rodeo info. Run it with:

    python3 integrations/rhino-import/check.py <converter> <public model>

NOT YET RUN INSIDE RHINO: the file dialog and Rhino's Import command are not checked here.
"""

import os
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import RodeoImport as ri  # noqa: E402  (imports nothing from Rhino at load time)

failures = 0


def check(label, ok, detail=""):
    global failures
    if not ok:
        failures += 1
    print(f"{'PASS' if ok else 'FAIL'}  {label}{'' if ok or not detail else '  (' + detail + ')'}")


def main(argv):
    if len(argv) != 2:
        print("usage: check.py <converter> <model>")
        return 2
    converter, model = os.path.abspath(os.path.expanduser(argv[0])), os.path.abspath(argv[1])
    work = tempfile.mkdtemp(prefix="rodeo-rhino-check-")
    try:
        none = os.path.join(work, "none")
        os.makedirs(none)
        bundle = os.path.join(work, "bundle", ri.platform_dir() or "none")
        os.makedirs(bundle)
        shipped = os.path.join(bundle, ri.binary_name())
        shutil.copy(converter, shipped)
        os.chmod(shipped, 0o755)

        argv1, source, _ = ri.find_converter("", search="", bundle_dir=os.path.join(work, "bundle"))
        check("search 1: a converter inside the script's folder comes first", source == "bundled", source)

        argv2, source, _ = ri.find_converter(converter, search="", bundle_dir=none)
        check("search 2: the preference is used", source == "preference", source)

        path_dir = os.path.join(work, "path")
        os.makedirs(path_dir)
        on_path = os.path.join(path_dir, "rodeo")
        shutil.copy(converter, on_path)
        os.chmod(on_path, 0o755)
        argv3, source, _ = ri.find_converter("", search=path_dir, bundle_dir=none)
        check("search 3: rodeo on the PATH", source == "PATH", source)

        empty = os.path.join(work, "empty")
        os.makedirs(empty)
        try:
            ri.find_converter("", search=empty, bundle_dir=none)
            check("search 4: nothing found raises", False, "a converter was found")
        except ri.ConverterMissing as err:
            check("search 4: nothing found gives the install message", "npm install -g @rodeo.build/cli" in str(err))

        out = os.path.join(work, "out.3dm")
        ri.convert(argv2, model, out)
        check("convert: a .3dm was written", os.path.getsize(out) > 0)
        info = subprocess.run(argv2 + ["info", out], capture_output=True, text=True)
        check("convert: the .3dm reads back with rodeo info", info.returncode == 0 and "triangles" in info.stdout, info.stdout[:120])

        bad = os.path.join(work, "bad.ifc")
        with open(bad, "w", encoding="utf-8") as f:
            f.write("not an IFC file\n")
        try:
            ri.convert(argv2, bad, os.path.join(work, "bad.3dm"))
            check("corrupt file: refused", False, "it converted")
        except ri.ConverterFailed as err:
            check("corrupt file: refused with the converter's own text", str(err).strip() != "")
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print("all checks passed" if not failures else f"{failures} failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
