---
title: Import a STEP file from another CAD program
summary: Bring a STEP (.step or .stp) part or assembly into a drawing with File › Import › Import STEP…, and see its parts in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import STEP…
keywords: step file, stp, import step, cad import, mechanical cad, step part, step assembly, solid model import
related: export-step-for-cad, import-stl-file, import-rhino-3dm
---

Use this when a part or assembly is in a STEP file and you want it in a Rodeo drawing. STEP is the common file for mechanical CAD programs. **File › Import › Import STEP…** reads its solids and surfaces, and places each assembly as a group and each part as a mesh named after it. Units and the up axis come from the file, so nothing is asked.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export STEP (3D only)…**.

## Steps

1. Choose **File › Import › Import STEP…**.

   ![The Import submenu with Import STEP… picked out](img/import-step-from-cad-1.webp)

2. Choose your `.step` or `.stp` file in the dialog your browser shows. There is no options window. The file is read a few seconds later.

3. A card may offer a layout from another program. Choose **Not now** to keep Rodeo's layout.

4. Choose **View › 3D View** to see the part in 3D. Each face keeps the colour the file gives it, so the three boxes come in in colour.

   ![The imported shed in the 3D view, with its three boxes in colour](img/import-step-from-cad-2.webp)

## Tips

- A large or finely curved part makes many triangles.
- To undo the import, press <kbd>⌘Z</kbd>.

## Limits

- At most 250,000 triangles come in at once. A bigger model is triangulated more coarsely to fit.
- A file with no solids or surfaces in it, only wires, is refused, and Rodeo says so.
- Curves come in as flat triangles, so a curved surface shows as facets.
- The guide's [STEP and IGES](../guide/import-export.md#step-and-iges) section lists the rest.
