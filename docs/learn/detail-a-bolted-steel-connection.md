---
title: Detail a bolted steel connection
summary: Detail a steel beam flange bolted to a seat angle, with M12 bolts through both and a fillet weld symbol at the joint.
kind: tutorial
area: detailing-machine
level: intermediate
time: 10 min
tool: Steel Section (Detailing)
keywords: steel connection, seated connection, seat angle, angle cleat, bolted steel joint, weld symbol, steel detail, bolts
related: bolt-two-plates-together-in-a-detail, add-a-weld-symbol-to-a-joint, place-steel-section-in-2d-or-3d, fasten-a-plate-with-a-screw
---

A bolted steel connection joins one piece of steel to another with bolts, and often a weld where they meet. This tutorial draws a beam's bottom flange sitting on a seat angle, bolted down through both, with a fillet weld symbol at the inside corner of the joint. It is a detail in elevation, drawn at 1:100.

## What you will make

A 240 mm flange on the horizontal leg of a 100 × 100 angle, two M12 bolts through the flange and the leg, and a fillet weld symbol on the reference line that points at the corner.

![The seated connection with its two bolts, the angle and a fillet weld symbol](img/detail-a-bolted-steel-connection-5.webp)

## What you need

- The status bar at the bottom left shows the pointer's position in millimetres, so you can check each point as you go.
- The Detailing tool set, from the tool sets button in the top bar.

## Steps

1. Choose the **Rectangle** tool in the top bar. Drag from `X -40 Y -40` to `X 200 Y -28` in the status bar. This is the beam's flange: 240 mm long and 12 mm thick, sitting on top of the seat angle's horizontal leg.
2. Press <kbd>Esc</kbd> and choose the **Select** tool.
3. Click the tool sets button, choose **Detailing**, and pick **Steel Section**. Press <kbd>3</kbd> for the **Angle** shape.
4. Click at `X 0 Y 0`. The angle is placed centred on that point, 100 mm each way: its horizontal leg runs along the bottom and its upright leg rises on the left, just beside the flange's left end.

   ![The flange lying on the top of the angle's horizontal leg, with the upright leg rising on the left](img/detail-a-bolted-steel-connection-1.webp)

5. Press <kbd>Esc</kbd> and choose **Select**.
6. Click the tool sets button, choose **Detailing**, and pick **Bolt and Nut - mm**. Click **Tool preferences** in the mode bar. Choose `M12 × 1.75` in **Bolt Size**, type `22` in **Bearing Length** (the flange plus the angle's leg, 12 mm and 10 mm), and tick **Adjust Bolt Length**. Click **OK**.

   ![The Bolt and Nut - mm preferences with the size, bearing length and adjust box marked](img/detail-a-bolted-steel-connection-2.webp)

7. Click **Front** in the mode bar. Click the top of the flange at `X -20 Y -28`, then at `X 25 Y -28`. Each bolt's head sits on the flange and its nut is below the angle's leg.
8. Press <kbd>Esc</kbd> and choose **Select**.

   ![Two bolts with their washers and nuts through the flange and the angle leg](img/detail-a-bolted-steel-connection-3.webp)

9. Click the tool sets button, choose **Detailing**, and pick **Weld**. Click **Tool preferences** in the mode bar, type `1` in **Symbol height**, and click **OK**.

   ![The Weld Preferences dialog with Symbol height set to 1 mm](img/detail-a-bolted-steel-connection-4.webp)

10. Press <kbd>1</kbd> for **Fillet** and <kbd>3</kbd> for **Arrow Side**. Click the joint's inside corner at `X -40 Y -40`, where the flange meets the upright leg. Then click `X 40 Y -120`, where the arrow meets the reference line.
11. Press <kbd>Esc</kbd> and choose **Select**. The weld symbol sits on the reference line, which runs on away from the arrow.

## Tips

- A weld symbol is drawn at its height on paper times the scale, so 1 mm at 1:100 is 100 mm in the drawing. Its arrow has to be at least that long: a shorter arrow is refused with "Drag a longer arrow for the welding symbol".
- The **Bearing Length** in the bolt preferences is the thickness of everything the bolt clamps. With **Adjust Bolt Length** on, the bolt is lengthened to carry the joint and two threads past it.
