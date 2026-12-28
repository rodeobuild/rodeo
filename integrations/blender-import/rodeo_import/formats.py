# GPL-3.0-or-later
"""The file types the add-on takes through Rodeo's converter.

Taken from `rodeo formats --json` (Rodeo's read list), leaving out what Blender reads by itself
(glTF, OBJ, FBX, Collada, STL, PLY, USD, 3DS, .blend, VRML) and the 2D image and plot formats
(PDF, SVG, EMF, WMF, HP-GL, DWF). Those keep Blender's own File > Import.
"""

EXTENSIONS = (
    "vwx", "sta", "dwg", "dgn", "dxf", "rvt", "pln", "pla", "tpl", "ndw",
    "ifc", "ifczip", "ifcxml", "ifcjson", "skp", "3dm", "kmz", "zae", "nwd", "nwc",
    "ma", "mb", "jt", "db1", "sh3d", "b3dm", "i3dm", "pnts", "cmpt", "slpk", "abc",
    "c4d", "off", "ac", "acc", "x", "ms3d", "vox", "lwo", "geo", "bgeo", "rvm", "u3d",
    "max", "3mf", "gdtf", "stp", "step", "stpz", "brep", "brp", "igs", "iges", "sat",
    "sab", "amf", "scad", "landxml", "gml", "citygml", "cityjson", "las", "laz", "e57", "gbxml",
    "sldprt", "ipt", "fcstd", "f3d", "prt", "par", "psm", "catpart", "ics", "ad_prt",
    "ad_smp", "eprt", "pvz",
)

# the file picker's filter and the drop handler's list, in Blender's own forms
FILTER_GLOB = ";".join("*." + ext for ext in EXTENSIONS)
DROP_EXTENSIONS = ";".join("." + ext for ext in EXTENSIONS)
