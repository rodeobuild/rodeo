---
title: Copy a plug-in object with the Plug-in Insertion tool
summary: Copy a plug-in object already in your drawing, such as a space, by placing new copies with the Plug-in Insertion tool.
kind: how-to
area: scripting-plugins
level: intermediate
time: 3 min
tool: Plug-in Insertion (Insertion)
keywords: plug-in object, place plug-in, insertion tool, copy object, space object, vectorworks plug-in object
related: concept-plugins-what-runs, manage-installed-plug-ins
---

Some objects are plug-in objects: spaces, doors, windows and others. The **Plug-in Insertion** tool places new copies of a plug-in object that the drawing already has, with the same class, parameters and drawing. You need one in the drawing first, because the tool copies only what is there. This page uses a space.

## Steps

1. Choose the **Space** tool, and drag a rectangle about 4 metres by 3 metres on the drawing. The space shows its name, its number and its area.

2. Press <kbd>Esc</kbd> to finish. Choose the **Plug-in Insertion** tool from the **Insertion** tool set. The mode bar at the bottom says **Click to place a Space, or drag to turn it**.

   ![The whole window with the Plug-in Insertion tool and its mode bar picked out at the bottom](img/place-plugin-object-1.webp)

3. Click where the copy should go. A second space of the same kind appears at that point, with the same parameters as the first.

   ![The drawing with the original space and its copy beside it](img/place-plugin-object-2.webp)

## Tips

- Drag instead of clicking to turn the copy: drag from its insertion point towards the way it should face. Hold <kbd>⇧</kbd> to turn in 15° steps.
- If you use the tool in a drawing with no plug-in object, the mode bar says **This drawing has no plug-in object to copy**. Draw one first.

## Limits

- Rodeo cannot redraw a plug-in object from its parameters, so a copy is the drawing the first one had. Change the copy in **Object Info** when its parameters should differ.
- Tags, section lines, cameras, Heliodons, site models and viewports are not offered, since their own tools place them.
