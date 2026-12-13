# GPL-3.0-or-later
"""File > Import > CAD file via Rodeo, the drop handler for the 3D view, and the import operator."""

import os

import bpy

from . import jobs
from .converter import ConverterMissing, find_converter
from .formats import DROP_EXTENSIONS, FILTER_GLOB


def converter_path():
    """The converter path from this add-on's preferences; empty when the add-on has none stored."""
    prefs = bpy.context.preferences.addons.get(__package__)
    return prefs.preferences.converter_path if prefs else ""


class RODEO_IMPORT_OT_cad(bpy.types.Operator):
    bl_idname = "rodeo_import.cad"
    bl_label = "CAD file via Rodeo"
    bl_description = "Convert a CAD file with Rodeo and bring its objects into a new collection"
    bl_options = {"REGISTER"}

    filepath: bpy.props.StringProperty(subtype="FILE_PATH")
    filter_glob: bpy.props.StringProperty(default=FILTER_GLOB, options={"HIDDEN"})

    def invoke(self, context, event):
        if self.filepath:
            return self.execute(context)
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}

    def execute(self, context):
        if not self.filepath or not os.path.isfile(self.filepath):
            self.report({"ERROR"}, "Choose a CAD file to import.")
            return {"CANCELLED"}
        if jobs.busy():
            self.report({"WARNING"}, "Rodeo is still converting a file. Wait for it to finish.")
            return {"CANCELLED"}
        try:
            converter = find_converter(converter_path())
        except ConverterMissing as err:
            self.report({"ERROR"}, str(err))
            return {"CANCELLED"}
        try:
            jobs.start(self.filepath, converter)
        except (OSError, jobs.ImportFailed) as err:
            self.report({"ERROR"}, f"Rodeo could not start the conversion: {err}")
            return {"CANCELLED"}
        self.report({"INFO"}, f"Rodeo is converting {os.path.basename(self.filepath)}. The status bar shows progress.")
        return {"FINISHED"}


class RODEO_IMPORT_OT_error(bpy.types.Operator):
    """The dialog that shows the converter's own text when a file will not import."""

    bl_idname = "rodeo_import.error"
    bl_label = "Rodeo could not import the file"

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self, width=520)

    def draw(self, context):
        name, message = jobs.error_text or ("", "")
        self.layout.label(text=name)
        for line in message.splitlines()[-14:]:
            self.layout.label(text=line)

    def execute(self, context):
        return {"FINISHED"}


class RODEO_IMPORT_FH_cad(bpy.types.FileHandler):
    """Dropping a file of these types onto the 3D view imports it, as File > Import does."""

    bl_idname = "RODEO_IMPORT_FH_cad"
    bl_label = "CAD file via Rodeo"
    bl_import_operator = "rodeo_import.cad"
    bl_file_extensions = DROP_EXTENSIONS

    @classmethod
    def poll_drop(cls, context):
        return context.area is not None and context.area.type == "VIEW_3D"


def menu_import(self, context):
    self.layout.operator(RODEO_IMPORT_OT_cad.bl_idname, text="CAD file via Rodeo (.rvt, .pln, .vwx, …)")


classes = (RODEO_IMPORT_OT_cad, RODEO_IMPORT_OT_error, RODEO_IMPORT_FH_cad)
