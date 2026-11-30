---
title: Draw a rack-mount panel layout from a schematic
summary: Draw a term panel from the schematic as a rack-mount panel layout, with a connector for each of its ports, at the panel's actual size.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Stage › ConnectCAD › Create Panel View…
tool: Term Panel (ConnectCAD Schematics)
keywords: panel view, rack-mount panel, panel layout, term panel, connector layout, panel drawing, connectcad
related: combine-and-split-panel-ports, place-panel-ports-on-a-jackfield, draw-an-equipment-rack-in-3d
---

**Create Panel View** draws a panel device from your schematic as a rack-mount panel, with a connector for each of its ports. Use it when the panel needs a drawing of its own, to show where its ports sit.

This example uses one panel with three ports. Make it first with the **Term Panel** tool, as in [Combine ports into one panel and split it back](combine-and-split-panel-ports.md).

## Steps

1. Draw a term panel with three ports in a row. Choose the **Term Panel** tool, set **Placement** to **Linear Array**, and click twice. Then choose **Edit › Select All** and **Stage › ConnectCAD › Combine Panels**, so the three ports are one device, **TPA1**, with a row for each port.

2. Keep the panel selected, and choose **Stage › ConnectCAD › Create Panel View…**.

3. In the dialog, check that **Search for panel-type devices in** is **Selected objects**, and that the panel is ticked in the list with its **Ports** count.

4. Under **Panel**, keep **Rack-mount, 19 in**. Under **Select Layer to use for Panel Views**, keep **New Design Layer**.

   ![The Create Panel View dialog with the Panel and Select Layer to use for Panel Views drop-downs marked](img/draw-a-rack-mount-panel-layout-1.webp)

5. Click **OK**. Rodeo makes a new design layer, **Panel Views 1**, and draws the panel on it, with a connector for each port.

   ![The panel layout on Panel Views 1, with three connectors on each side and the label 01](img/draw-a-rack-mount-panel-layout-2.webp)

## Tips

- Create Panel View works on every panel device in the drawing, or on those you select. Leave **Selected objects** for one panel, or choose **The current design layer** or **All layers** for more.
- **Select Type** chooses one kind of panel device, such as **Video Term Panel**. Tick the panels to draw, or use **Select All** and **Deselect All**.
- Choose **No graphics** under **Panel** to leave out the rack-mount panel's graphics.
- With more than one panel, each layout is drawn under the one before it.
