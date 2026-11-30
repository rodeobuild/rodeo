---
title: Import symbols from another drawing
summary: Bring the symbols of another .vwx drawing into this one, ticking the ones you want, so they appear in Resources and can be placed.
kind: how-to
area: symbols-resources
level: intermediate
time: 4 min
menu: File › Import › Import Resources…
tool: Symbol Insertion
keywords: import symbols, import blocks, import resources, symbol library, bring in furniture, copy symbols between drawings, block library
related: place-a-symbol-from-resources, purge-unused-symbols-and-resources
---

If you keep a set of symbols, such as furniture or fittings, in one drawing, you can bring any of them into another drawing without copying each one by hand. Rodeo lists the symbols in the other file, and you tick the ones to import.

## Steps

1. In the drawing that holds the symbols, choose **File › Save a Copy As…** and keep the copy as a Vectorworks file, such as `symbol-library.vwx`. The copy is what you import from; the drawing you are working in does not change.

2. Choose **File › New** to start a drawing. At the moment Rodeo refuses to import symbols into a drawing that has no symbol yet, so draw something, select it, and choose **Modify › Create Symbol…** with any name. The symbol you make here stays in the drawing.

3. Choose **File › Import › Import Resources…** and choose `symbol-library.vwx` in the dialog your browser shows.

4. In the list, tick each symbol you want. The **Comes in as** column gives the name it will have. Click **Import**.

   ![The Import Resources dialog listing the Table symbol, ticked, with Comes in as Table](img/import-symbols-from-another-drawing-1.webp)

5. The symbols are now in the **Resources** palette, where you can pick one and place it with the **Symbol Insertion** tool.

   ![The Resources palette with Chair and the imported Table symbol](img/import-symbols-from-another-drawing-2.webp)

## If a name is already used

A symbol whose name the drawing already has comes in as **Name-2** by default. The **Name taken** menu can replace the drawing's own symbol with the one from the file, or leave it out. A replaced symbol's placed copies draw the new contents.

## Limits

- A new, blank drawing with no symbol in it can't take an import yet: the dialog says "This drawing has no symbol definition to copy settings from yet". Step 2 is the workaround.
- A symbol that holds plug-in objects, such as a door or a window from Vectorworks, is listed with the reason it can't come in yet.
- The imported symbol takes the drawing's nearest colours, because a drawing has its own palette.
