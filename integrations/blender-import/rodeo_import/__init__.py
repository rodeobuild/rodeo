# GPL-3.0-or-later
"""Rodeo CAD Import: File > Import > CAD file via Rodeo, and drop a Revit, Archicad, Vectorworks or other CAD file on the 3D view.

The files are converted by Rodeo's converter (nothing is uploaded) and brought in through Blender's own glTF
importer. See README.md in the add-on's folder for the converter search and the limits.
"""

import bpy

from . import ops, prefs


def register():
    for cls in (prefs.RodeoImportPreferences, *ops.classes):
        bpy.utils.register_class(cls)
    bpy.types.TOPBAR_MT_file_import.append(ops.menu_import)


def unregister():
    bpy.types.TOPBAR_MT_file_import.remove(ops.menu_import)
    for cls in (*reversed(ops.classes), prefs.RodeoImportPreferences):
        bpy.utils.unregister_class(cls)
