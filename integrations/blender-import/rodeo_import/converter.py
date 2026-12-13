# GPL-3.0-or-later
"""Finds Rodeo's converter and builds the commands that run it. No bpy in here, so the check can use it alone.

The search order is the one the README gives: a converter shipped inside the add-on, the path set in
the preferences, `rodeo` on the PATH, then `npx @rodeo.build/cli` when Node 22 or later is installed.
"""

import os
import platform
import re
import shutil
import subprocess

PACKAGE = "@rodeo.build/cli"
INSTALL_HINT = (
    "Rodeo's converter was not found. Install Node 22 or later (nodejs.org), then run "
    "npm install -g @rodeo.build/cli, or set the converter's path in the add-on's preferences."
)

# Finder and Blender started from the Dock do not get the shell's PATH, so the usual install folders are added.
EXTRA_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", os.path.expanduser("~/.local/bin")]


class ConverterMissing(Exception):
    """No converter could be found or started; the message says what to install or set."""


class Converter:
    def __init__(self, argv, source, where):
        self.argv = argv  # the command up to the subcommand: [binary] or [node, rodeo.mjs] or [npx, -y, package]
        self.source = source  # "bundled", "preference", "PATH" or "npx"
        self.where = where  # what the preferences and the status line show
        self.version = None


class ConverterFailed(Exception):
    """The converter ran and said no; the message is its own error text."""


def platform_dir():
    """The bin/<platform> folder name for this computer, or None when no binary is shipped for it."""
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


def which(name, path):
    return shutil.which(name, path=path)


def node_version(node):
    """The major version of a node binary, or 0 when it will not say."""
    try:
        out = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return 0
    match = re.match(r"v(\d+)", out.strip())
    return int(match.group(1)) if match else 0


def find_node(path):
    """A node 22 or later on the search path, or None."""
    node = which("node", path)
    if node and node_version(node) >= 22:
        return node
    return None


def find_converter(preferred="", search=None, bundle_dir=None):
    """The converter to run, or raises ConverterMissing with the message to show.

    `search` and `bundle_dir` default to the real PATH and the add-on's own bin folder; the check
    passes its own to test each step of the order.
    """
    path = search if search is not None else search_path()
    if bundle_dir is None:
        bundle_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bin")

    # 1. a converter shipped inside the add-on
    folder = platform_dir()
    if folder:
        shipped = os.path.join(bundle_dir, folder, binary_name())
        if os.path.isfile(shipped):
            # an extension's unzip can drop the execute bit, so it is put back before the binary is run
            if not os.access(shipped, os.X_OK):
                os.chmod(shipped, os.stat(shipped).st_mode | 0o755)
            return Converter([shipped], "bundled", shipped)

    # 2. the path set in the preferences: a binary, or a rodeo.mjs run by node
    preferred = os.path.expanduser((preferred or "").strip())
    if preferred:
        if not os.path.isfile(preferred):
            raise ConverterMissing(f"No converter at {preferred}. Set the right path in the add-on's preferences.")
        if preferred.endswith((".mjs", ".js")):
            node = find_node(path)
            if not node:
                raise ConverterMissing("The converter is a .mjs file and needs Node 22 or later. " + INSTALL_HINT)
            return Converter([node, preferred], "preference", preferred)
        return Converter([preferred], "preference", preferred)

    # 3. rodeo on the PATH
    on_path = which("rodeo", path)
    if on_path:
        return Converter([on_path], "PATH", on_path)

    # 4. npx, when Node 22 or later is installed
    node = find_node(path)
    if node:
        npx = which("npx", path) or os.path.join(os.path.dirname(node), "npx")
        if os.path.isfile(npx):
            return Converter([npx, "-y", PACKAGE], "npx", PACKAGE)

    raise ConverterMissing(INSTALL_HINT)


def read_version(converter):
    """Runs `--version` once and remembers it. Raises ConverterFailed when the converter will not run."""
    if converter.version is not None:
        return converter.version
    try:
        done = subprocess.run(
            converter.argv + ["--version"], capture_output=True, text=True, timeout=180,
            creationflags=no_window_flag(),
        )
    except (OSError, subprocess.SubprocessError) as err:
        raise ConverterFailed(f"The converter would not start: {err}") from err
    if done.returncode != 0:
        raise ConverterFailed((done.stderr or done.stdout).strip() or f"exit {done.returncode}")
    converter.version = done.stdout.strip() or "unknown"
    return converter.version


def convert_command(converter, source, target):
    """The command that converts one file to another, with the converter's own output kept quiet."""
    return converter.argv + ["convert", source, target, "--quiet"]


def no_window_flag():
    """On Windows a console program would otherwise open its own window beside Blender."""
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)
