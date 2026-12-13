# GPL-3.0-or-later
"""The add-on's preferences: the converter's path, and a line saying which converter was found."""

import bpy

from .converter import ConverterFailed, ConverterMissing, find_converter, read_version

_cache = {"key": None, "text": ""}


def _status(preferred):
    """The read-only line. Runs the converter's --version once per path, not on every redraw."""
    if _cache["key"] == preferred:
        return _cache["text"]
    try:
        converter = find_converter(preferred)
        version = read_version(converter)
        text = f"Found: {converter.where} · {version} ({converter.source})"
    except ConverterMissing as err:
        text = str(err)
    except ConverterFailed as err:
        text = f"Found a converter but it did not run: {err}"
    _cache["key"] = preferred
    _cache["text"] = text
    return text


def _path_changed(self, context):
    _cache["key"] = None


class RodeoImportPreferences(bpy.types.AddonPreferences):
    bl_idname = __package__

    converter_path: bpy.props.StringProperty(
        name="Converter",
        description="The rodeo command: a binary, or rodeo.mjs. Empty uses the one found automatically",
        subtype="FILE_PATH",
        update=_path_changed,
    )

    def draw(self, context):
        layout = self.layout
        layout.prop(self, "converter_path")
        layout.label(text=_status(self.converter_path))
