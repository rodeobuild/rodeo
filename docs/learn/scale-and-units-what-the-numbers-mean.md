---
title: Scale and units: what the numbers mean
summary: Tell apart a drawing's units, which only change how lengths are written, and its layer scale, which sets how large the plan prints.
kind: concept
area: getting-started
level: beginner
time: 3 min
menu: File › Document Settings › Units…
keywords: scale, 1:100, units, millimetres, feet and inches, drawing scale, print scale
related: set-the-units-of-a-drawing, print-your-first-drawing, first-room-plan-in-ten-minutes
---

Two numbers in a drawing get mixed up: its **units** and its **scale**. The units say how lengths are written, such as 4000 mm or 13'-1 1/2". The scale says how big the plan is on paper. Changing either one does not move anything you have drawn.

## Units only change how lengths are written

A drawing is always at real size. Say you draw a rectangle 4000 mm wide and 3000 mm high. It is that size, whatever units the drawing shows.

![A rectangle 4000 mm by 3000 mm in millimetres, with its width in Object Info and the layer's scale 1:100 in the View bar](img/scale-and-units-what-the-numbers-mean-1.webp)

A new drawing is in millimetres, or in feet and inches where your browser's region measures in feet. To change the units, choose **File › Document Settings › Units…**. Pick a **Length unit** and click **OK**. The choices run from millimetres and metres to feet and inches, inches, yards and miles, and the area and volume units follow.

The same rectangle, in feet and inches, reads 13'-1 1/2" wide and 9'-10 1/8" high. Nothing moved. The lengths are shown in the new unit, and you can type them in it.

![The same rectangle with its sides written in feet and inches](img/scale-and-units-what-the-numbers-mean-2.webp)

## Scale sets how the plan prints

Each design layer has its own scale. The number after **1:** is the ratio of the drawing to paper: at 1:100, 1 metre of the drawing is printed as 10 mm. The scale shows in two places: the View bar at the top of the drawing, and the **Scale** field under **Navigation › Layers** in the right-hand dock.

Type **50** in **Scale** and press <kbd>Enter</kbd>. The layer is now 1:50, so the same plan prints twice as large: the 4000 mm side that printed 40 mm at 1:100 prints 80 mm. **View › Normal Scale** shows the plan at the size it prints at its layer's scale, so the zoom doubles, from 3.8% to 7.6% here.

![The same rectangle at 1:50, after View › Normal Scale](img/scale-and-units-what-the-numbers-mean-3.webp)

Dimensions are sized for their layer's scale too, so their ticks and figures stay a sensible size on paper.

## Which to change

- **Units** are for the people who read the drawing. Change them to match a client's or a supplier's drawings. A drawing in feet and inches and the same drawing in millimetres are the same drawing.
- **Scale** is for the sheet you print. Choose the scale that fits the paper, then check the plan with **View › Normal Scale**. Each design layer keeps its own scale, so one drawing can hold plans at two scales on two layers.

## Tips

- A scale is a ratio, so it has no unit. 1:100 means the same whether the drawing shows millimetres or feet.
- To check a length, select the object: **Object Info** gives its size in the drawing's units, not on paper.
