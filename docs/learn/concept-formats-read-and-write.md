---
title: Which formats Rodeo reads and which it writes
summary: A table of the file formats Rodeo opens or imports and the ones it saves or exports, with the menu command for each.
kind: concept
area: import-export
level: beginner
time: 3 min
keywords: file formats, import, export, dwg, dxf, ifc, skp, rvt, stl, what opens
related: export-dxf-for-autocad, export-stl-for-3d-printing, export-ifc-for-bim, how-rodeo-keeps-vectorworks-files-intact
---

Rodeo has two sets of commands for other formats. **File › Import** brings a file in as a new object, layer or drawing. **File › Export** writes what you have drawn out to a file. Some formats only go one way. This page lists which is which.

Dropping a file on the window or on the start screen opens it too, and **File › Open…** takes a Vectorworks, DWG, Revit or Archicad file as a new drawing.

![The File › Import menu open, with its formats listed](img/concept-formats-read-and-write-1.webp)

![The File › Export menu open, with its formats listed](img/concept-formats-read-and-write-2.webp)

## The formats

Read means Rodeo brings the file in. Write means Rodeo saves a file in that format.

| Format | Read | Write |
| --- | --- | --- |
| Rodeo `.rodeo` | Yes: **Open**, with every file the drawing came from | Yes: **Save**, what **File › New** makes |
| Vectorworks `.vwx` | Yes, from 2013 on, with the limits in [How Rodeo keeps your Vectorworks files intact](how-rodeo-keeps-vectorworks-files-intact.md) | Yes: **Save** a `.vwx`, **Save As…** |
| Vectorworks template `.sta` | Yes: **New from Template…** | Yes: **Save as Template…** |
| AutoCAD DWG | Yes, R13 to the 2018 format | No: write DXF, or keep it whole in a `.rodeo` |
| AutoCAD DXF | Yes: **Import DXF…** | Yes: **Export DXF** |
| Revit `.rvt` | Yes, as a new drawing of the model | No |
| Revit families and templates `.rfa`, `.rte`, `.rft` | Shows what the file says about itself, not a drawing | No |
| Archicad `.pln`, `.pla`, `.tpl` | Yes, from Archicad 25 to 29 | No |
| Allplan `.ndw` | Yes: **Import Allplan…**, its 3D bodies, macros and 2D lines | No |
| SketchUp `.skp` | Yes: **Import SketchUp…**, from SketchUp 6 to 2027 | Yes: **Export SketchUp…**, for SketchUp 2017 or 2025 |
| Rhino `.3dm` | Yes: **Import Rhino 3DM…** | Yes: **Export Rhino 3DM** |
| STEP and IGES | Yes: **Import STEP…** and **Import IGES…** | Yes: **Export STEP (3D only)…** and **Export IGES (3D only)…** |
| IFC | Yes: **Import IFC…** | Yes: **Export IFC**, as IFC4 |
| PDF | Yes: **Import PDF…**, one page as vector objects | Yes: **Export PDF…** |
| Images (PNG, JPEG) | Yes: **Import Image File(s)…** | Yes: **Export Image File…**, as PNG, JPEG, TIFF or BMP |
| EMF metafile | Yes: **Import Metafile…** | Yes: **Export Metafile** |
| EPS | No | Yes: **Export EPSF…** |
| SVG | No | Yes: **Export SVG…** |
| OBJ | Yes: **Import OBJ…** | Yes: **Export OBJ** |
| glTF | Yes: **Import glTF…** | Yes: **Export glTF…** |
| 3DS | Yes: **Import 3DS…** | Yes: **Export 3DS…** |
| STL | Yes: **Import STL…** | Yes: **Export STL…** |
| USD | Yes: **Import USD…** | Yes: **Export USD…**, as text or a `.usdz` package, not binary `.usdc` |
| FBX | Yes: **Import FBX…** | Yes: **Export FBX** |
| Collada (SketchUp) | Yes: **Import Collada (SketchUp)…** | Yes: **Export Collada (SketchUp)** |
| PLY | Yes: **Import PLY…** | Yes: **Export PLY** |
| 3MF | Yes: **Import 3MF…** | No |
| Blender `.blend` | Yes: **Import Blender…** | No |
| SolidWorks, Inventor, FreeCAD, Fusion 360, NX and Creo parts | Yes: **Import CAD Parts…** | No |
| Shapefile | Yes: **Import Shapefile…** | Yes: **Export Shapefile…** |
| Worksheet (CSV, TSV, DIF, SYLK, XLSX) | Yes: **Import Worksheet…** | Yes: **Export Worksheet…** |
| KML (Google Earth) | No | Yes: **Export KML…** |

## Not read

3ds Max, Cinema 4D and Maya files are not read. Export the model as FBX from that app, then import the FBX.

## Limits to remember

- Rodeo does not write DWG. Export DXF, which AutoCAD opens.
- Whether Vectorworks opens a drawing started with **File › New** has not been confirmed yet. See [Start a new blank drawing](start-blank-drawing.md).
- The export formats say what they leave out. IFC does not carry materials or openings. STL keeps no colours or textures.

For the three exports that most people need, see [Export a DXF file that AutoCAD opens](export-dxf-for-autocad.md), [Export a 3D model as STL for 3D printing](export-stl-for-3d-printing.md) and [Export a building model as IFC for BIM](export-ifc-for-bim.md).
