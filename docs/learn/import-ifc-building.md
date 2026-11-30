---
title: Import an IFC building model
summary: Bring an IFC building model into a drawing with File › Import › Import IFC…, one group for each storey, and look at it in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import IFC…
keywords: ifc, import ifc, bim model, ifc4, archicad ifc, revit ifc, building model import, storey
related: export-ifc-for-bim, import-fbx-model, import-gltf-model
---

Use this when a building is in an IFC file, the format BIM programs such as ArchiCAD and Revit exchange, and you want to see it in Rodeo or build on it. **File › Import › Import IFC…** reads IFC2X3, IFC4 and IFC4X3 in the file's own units. Each element comes in as a mesh, grouped by the building storey that holds it.

The example here is a small building of four walls, saved from Rodeo with **File › Export › Export IFC**.

## Steps

1. Choose **File › Import › Import IFC…**.

   ![The Import submenu with Import IFC… picked out](img/import-ifc-building-1.webp)

2. Choose your `.ifc` file in the dialog your browser shows. There is no options window. The model comes onto the active layer, with one group for each storey in the file.

3. Choose **View › 3D View** to see the building in 3D.

   ![The four walls of the imported building in the 3D view](img/import-ifc-building-2.webp)

## Limits

- Spaces are left out and counted when the import finishes.
- Elements come in as meshes, not as walls, slabs or doors.
- Property sets are not carried over.
