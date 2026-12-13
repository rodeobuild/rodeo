# GPL-3.0-or-later
"""Runs one conversion at a time: the converter as a subprocess, polled from a Blender timer.

Blender is never blocked: start() launches the converter, tick() is called by a timer every quarter
second, and when the converter has finished tick() imports the .glb with Blender's own glTF importer
into a collection named after the file. The check calls tick() itself, as Blender does, in background mode.
"""

import json
import math
import os
import shutil
import struct
import subprocess
import tempfile
import time

import bpy

from .converter import convert_command, no_window_flag


class ImportFailed(Exception):
    """The converter said no, or wrote nothing Blender could use. The message is shown to the user."""


class Job:
    def __init__(self, path, converter):
        self.path = path
        self.name = os.path.basename(path)
        self.stem = os.path.splitext(self.name)[0]
        self.tmp = tempfile.mkdtemp(prefix="rodeo-import-")
        self.glb = os.path.join(self.tmp, self.stem + ".glb")
        self.errors = os.path.join(self.tmp, "converter-errors.txt")
        self.started = time.monotonic()
        self.log = open(self.errors, "w", encoding="utf-8")
        self.proc = subprocess.Popen(
            convert_command(converter, path, self.glb),
            stdout=subprocess.DEVNULL,
            stderr=self.log,
            creationflags=no_window_flag(),
        )

    def elapsed(self):
        return time.monotonic() - self.started

    def converter_error(self):
        self.log.close()
        with open(self.errors, encoding="utf-8", errors="replace") as f:
            text = f.read().strip()
        return text[-1500:] or f"The converter stopped with exit code {self.proc.returncode}."

    def cleanup(self):
        try:
            self.log.close()
        except OSError:
            pass
        shutil.rmtree(self.tmp, ignore_errors=True)


class Result:
    """What an import brought in: the collection, its objects, and what the converter's glTF held."""

    def __init__(self, name, collection, objects, materials, glb_materials, seconds):
        self.name = name
        self.collection = collection
        self.objects = objects
        self.materials = materials  # Blender materials on the new objects
        self.glb_materials = glb_materials  # materials the converter wrote
        self.seconds = seconds


_active = None  # the Job running now, if any
error_text = None  # (file name, the converter's text) of the last failure, for the error dialog
last = None  # the last Result or ImportFailed, for the check and the status bar
status = ""  # the status-bar line shown while converting


def busy():
    return _active is not None


def start(path, converter):
    """Starts converting path. Raises ImportFailed if another conversion is still running."""
    global _active, status
    if _active is not None:
        raise ImportFailed(f"Rodeo is still converting {_active.name}. Wait for it to finish.")
    job = Job(path, converter)
    _active = job
    status = f"Rodeo: converting {job.name}…"
    wm = bpy.context.window_manager
    wm.progress_begin(0, 100)
    _set_status_text(status)
    if not bpy.app.timers.is_registered(tick):
        bpy.app.timers.register(tick, first_interval=0.25)
    return job


def tick():
    """The timer's callback: returns the seconds until the next call, or None when the job is over."""
    global _active, last, status
    job = _active
    if job is None:
        return None
    code = job.proc.poll()
    if code is None:
        # the converter gives no progress, so the bar climbs towards 90% and the seconds show the wait
        bar = 90.0 * (1.0 - math.exp(-job.elapsed() / 20.0))
        bpy.context.window_manager.progress_update(bar)
        status = f"Rodeo: converting {job.name}… {int(job.elapsed())} s"
        _set_status_text(status)
        return 0.25

    _active = None
    try:
        if code != 0:
            raise ImportFailed(job.converter_error())
        bpy.context.window_manager.progress_update(92)
        last = import_glb(job)
        status = f"Rodeo: {job.name} brought in {len(last.objects)} objects in {last.seconds:.1f} s"
    except ImportFailed as err:
        last = err
        status = f"Rodeo could not import {job.name}"
        _show_error(job.name, str(err))
    finally:
        job.cleanup()
        bpy.context.window_manager.progress_end()
        _set_status_text(status)
    return None


def import_glb(job):
    """Imports the converter's .glb into a new collection named after the file, and returns a Result."""
    if not hasattr(bpy.ops.import_scene, "gltf"):
        raise ImportFailed("Blender's glTF importer is switched off. Turn on Import-Export: glTF 2.0 in Preferences.")
    glb_materials = glb_material_count(job.glb)
    view_layer = bpy.context.view_layer
    scene = bpy.context.scene
    collection = bpy.data.collections.new(job.stem)
    scene.collection.children.link(collection)
    collection["rodeo_source"] = job.name
    previous = view_layer.active_layer_collection
    view_layer.active_layer_collection = view_layer.layer_collection.children[collection.name]
    before = set(bpy.data.objects)
    try:
        bpy.ops.import_scene.gltf(filepath=job.glb)
    except RuntimeError as err:
        bpy.data.collections.remove(collection)
        raise ImportFailed(f"Blender could not read the converted model: {err}") from err
    finally:
        view_layer.active_layer_collection = previous

    new = [o for o in bpy.data.objects if o not in before]
    if not new:
        bpy.data.collections.remove(collection)
        raise ImportFailed("The converter wrote no objects from this file.")
    for obj in new:
        for other in list(obj.users_collection):
            if other is not collection:
                other.objects.unlink(obj)
        if obj.name not in collection.objects:
            collection.objects.link(obj)
    materials = {slot.material for obj in new for slot in obj.material_slots if slot.material}
    return Result(job.name, collection, new, len(materials), glb_materials, job.elapsed())


def glb_material_count(path):
    """The number of materials in a binary glTF's JSON part, read without Blender."""
    with open(path, "rb") as f:
        header = f.read(20)
        if len(header) < 20 or header[:4] != b"glTF":
            return 0
        length, kind = struct.unpack("<I4s", header[12:20])
        if kind != b"JSON":
            return 0
        text = f.read(length)
    return len(json.loads(text.decode("utf-8")).get("materials", []))


def _set_status_text(text):
    workspace = getattr(bpy.context, "workspace", None)
    if workspace is not None:
        try:
            workspace.status_text_set(text)
        except (AttributeError, RuntimeError):
            pass


def _show_error(name, message):
    """Shows the converter's own text in a dialog. The console always gets it; with no window (Blender run with
    -b) there is no dialog, and a popup there crashes Blender, so none is opened."""
    global error_text
    print(f"Rodeo could not import {name}:\n{message}", flush=True)
    error_text = (name, message)
    if not bpy.context.window_manager.windows:
        return
    try:
        bpy.ops.rodeo_import.error("INVOKE_DEFAULT")
    except RuntimeError:
        pass
