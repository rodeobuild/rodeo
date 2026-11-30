---
title: Detail a wall section with insulation
summary: Fill the cavity of a wall section with batt insulation along its centre line, sized to the cavity's width.
kind: how-to
area: detailing-machine
level: intermediate
time: 5 min
tool: Insulation (Detailing)
keywords: wall section, insulation, cavity wall, batt insulation, rigid insulation, wall detail, building section, detail drawing
related: draw-a-break-line-with-its-zigzag, lay-out-bricks-or-blocks-in-courses, draw-insulation-band-along-a-line
---

A wall section is a drawing of a wall cut through its height, with each layer drawn on its own. Insulation in a cavity is a band that runs the length of the wall. The **Insulation** tool draws that band, and you set its thickness to match the cavity.

## What you will make

A short length of wall section with two layers: an outer leaf, a cavity 50 mm wide, and an inner leaf. The cavity is filled with batt insulation, drawn as a band of loops that runs from end to end.

![The two leaves of a wall section, with a 50 mm cavity between them, before any insulation is drawn](img/detail-a-wall-section-with-insulation-1.webp)

## What you need

- The wall's layers drawn as rectangles with the cavity between them, as in the picture. Draw them with **Rectangle**.
- The width of the cavity. Here it is 50 mm, from the top of the lower leaf to the bottom of the upper one.

## Steps

1. Click the tool sets button in the top bar, choose **Detailing**, and pick **Insulation**.
2. Click **Tool preferences** in the mode bar. Type `50` in **Thickness** and leave **Insulation** on **Batt** and **Line** on **Centre**. Click **OK**.

   ![The Insulation Preferences dialog with Thickness set to 50 mm, Insulation on Batt and Line on Centre](img/detail-a-wall-section-with-insulation-2.webp)

3. Drag along the middle of the cavity, from one end of the wall to the other. Because the line is at the centre, the band spreads evenly to both sides of it and fills the cavity.
4. Press <kbd>Esc</kbd> and choose the **Select** tool. The insulation is drawn as loops across the cavity, from the upper leaf to the lower one.

   ![The wall section with the batt insulation drawn as loops filling the cavity between the two leaves](img/detail-a-wall-section-with-insulation-3.webp)

## Batt, rigid, and where the band sits

Batt is drawn as loops, which reads as a quilt of insulation on a section.

The mode bar holds the choices you change while the tool is active. It is shown here with the tool active.

![The Insulation mode bar with Batt and Rigid, and Left, Centre and Right](img/detail-a-wall-section-with-insulation-4.webp)

- **Batt** draws the insulation as one polyline of loops running end to end. Press <kbd>1</kbd> for it.
- **Rigid** draws the band as its outline with a cross from corner to corner, grouped. Press <kbd>2</kbd> for it.
- **Left** and **Right** put the band on one side of the line instead of centred on it. Use these when the insulation sits against one leaf.

## Tips

- Hold <kbd>Shift</kbd> while you drag to keep the line to 15° steps, which keeps a level wall level.
- Keep the insulation and the leaves on separate layers or classes while you work, so each can be hidden on its own. Layers and classes are set up in the **Navigation** palette.

## Limits

- The leaves are only the rectangles you draw. This tutorial does not draw brick or block coursing. For that, see [Lay out bricks in courses](lay-out-bricks-or-blocks-in-courses.md).
- The tutorial does not place studs or other lumber. The **Lumber** tool, in the same tool set, does that.
