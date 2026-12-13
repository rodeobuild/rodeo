# GPL-3.0-or-later
"""Rodeo CAD Import for Rhino 8 (Python 3): asks for a CAD file, converts it with Rodeo's converter to a
temporary .3dm, and imports that into the open document with Rhino's own Import command.

Run it from Rhino's Script editor, or with the command RunPythonScript, or give the script a toolbar button.
The command is RodeoImport. Its converter setting is kept in ~/.rodeo-rhino.json; RodeoImportSetConverter asks
for the path. NOT YET RUN INSIDE RHINO.

The conversion and the search do not need Rhino, so check.py can test them on their own.
"""

import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile

PACKAGE = "@rodeo.build/cli"
INSTALL_HINT = (
    "Rodeo's converter was not found. Install Node 22 or later (nodejs.org), then run "
    "npm install -g @rodeo.build/cli, or run RodeoImportSetConverter to point at the converter."
)
EXTRA_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", os.path.expanduser("~/.local/bin")]
CONFIG = os.path.join(os.path.expanduser("~"), ".rodeo-rhino.json")
EXTENSIONS = (
    "rvt", "pln", "pla", "tpl", "vwx", "sta", "dwg", "dxf", "dgn", "ifc", "3dm", "ndw",
    "step", "stp", "iges", "igs", "sat", "skp",
)
FILE_FILTER = "CAD files (Rodeo)|" + ";".join("*." + e for e in EXTENSIONS) + "||"


class ConverterMissing(Exception):
    pass


class ConverterFailed(Exception):
    pass


def platform_dir():
    system = platform.system()
    machine = platform.machine().lower()
    if system == "Darwin":
        return "macos-arm64" if machine in ("arm64", "aarch64") else "macos-x64"
    if system == "Windows":
        return "windows-x64"
    if system == "Linux":
        return "linux-arm64" if machine in ("aarch64", "arm64") else "linux-x64"
    return None


def binary_name():
    return "rodeo.exe" if platform.system() == "Windows" else "rodeo"


def search_path(extra=True):
    parts = [os.environ.get("PATH", "")]
    if extra:
        parts.extend(EXTRA_DIRS)
    return os.pathsep.join(p for p in parts if p)


def node_version(node):
    try:
        out = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return 0
    digits = out.strip().lstrip("v").split(".")[0]
    return int(digits) if digits.isdigit() else 0


def find_converter(preferred="", search=None, bundle_dir=None):
    """The command to run the converter with, as a list, and where it was found. Raises ConverterMissing."""
    path = search if search is not None else search_path()
    if bundle_dir is None:
        bundle_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bin")
    folder = platform_dir()
    if folder:
        shipped = os.path.join(bundle_dir, folder, binary_name())
        if os.path.isfile(shipped):
            return [shipped], "bundled", shipped

    preferred = os.path.expanduser((preferred or "").strip())
    if preferred:
        if not os.path.isfile(preferred):
            raise ConverterMissing("No converter at " + preferred + ". Run RodeoImportSetConverter.")
        if preferred.endswith((".mjs", ".js")):
            node = shutil.which("node", path=path)
            if not node or node_version(node) < 22:
                raise ConverterMissing("The converter is a .mjs file and needs Node 22 or later. " + INSTALL_HINT)
            return [node, preferred], "preference", preferred
        return [preferred], "preference", preferred

    on_path = shutil.which("rodeo", path=path)
    if on_path:
        return [on_path], "PATH", on_path

    node = shutil.which("node", path=path)
    if node and node_version(node) >= 22:
        npx = shutil.which("npx", path=path) or os.path.join(os.path.dirname(node), "npx")
        if os.path.isfile(npx):
            return [npx, "-y", PACKAGE], "npx", PACKAGE

    raise ConverterMissing(INSTALL_HINT)


def stored_converter():
    try:
        with open(CONFIG, encoding="utf-8") as f:
            return json.load(f).get("converter", "")
    except (OSError, ValueError):
        return ""


def convert(argv, source, target):
    """Runs the converter; raises ConverterFailed with its own text when it says no."""
    done = subprocess.run(argv + ["convert", source, target, "--quiet"], capture_output=True, text=True)
    if done.returncode != 0 or not os.path.isfile(target):
        text = (done.stderr or done.stdout or "").strip()
        raise ConverterFailed(text[-1500:] or "The converter stopped with exit code %d." % done.returncode)


def import_into_document():
    """Asks for a CAD file, converts it and imports the .3dm into the open document."""
    import rhinoscriptsyntax as rs

    chosen = rs.OpenFileName("Import a CAD file via Rodeo", FILE_FILTER)
    if not chosen:
        return
    try:
        argv, _source, _where = find_converter(stored_converter())
    except ConverterMissing as err:
        rs.MessageBox(str(err), 16, "Rodeo CAD Import")
        return
    work = tempfile.mkdtemp(prefix="rodeo-rhino-")
    try:
        stem = os.path.splitext(os.path.basename(chosen))[0]
        target = os.path.join(work, stem + ".3dm")
        convert(argv, chosen, target)
        # Rhino's own Import command adds the file's layers and objects to the open document
        rs.Command('-_Import "%s" _Enter' % target, False)
        rs.MessageBox("Imported %s." % os.path.basename(chosen), 0, "Rodeo CAD Import")
    except ConverterFailed as err:
        rs.MessageBox("Rodeo could not import %s:\n\n%s" % (os.path.basename(chosen), err), 16, "Rodeo CAD Import")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def RodeoImport():
    import_into_document()


def RodeoImportSetConverter():
    import rhinoscriptsyntax as rs

    path = rs.OpenFileName("Choose the rodeo command (a binary or rodeo.mjs)", "All files (*.*)|*.*||")
    if not path:
        return
    with open(CONFIG, "w", encoding="utf-8") as f:
        json.dump({"converter": path}, f)
    rs.MessageBox("Rodeo will use " + path, 0, "Rodeo CAD Import")


if __name__ == "__main__":
    RodeoImport()
