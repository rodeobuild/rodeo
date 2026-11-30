---
title: Draw a pipe run with its fittings
summary: Draw a conduit run corner by corner with the Piping Run tool, and read the sections, couplings and elbows it takes.
kind: how-to
area: mep
level: beginner
time: 2 min
tool: Piping Run (MEP)
keywords: piping run, conduit run, EMT, elbows, couplings, conduit length, pipe fittings
related: turn-outlines-into-pipe-runs, size-a-conduit-for-its-wires
---

The **Piping Run** tool draws a conduit run along the corners you click, then works out its length, sections, couplings and elbows.

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **MEP › Piping Run**.

   ![The MEP tool set with Piping Run marked](img/draw-a-pipe-run-with-its-fittings-1.webp)

2. Click each corner in turn, here from the lower left to the right and then up.
3. Press <kbd>Enter</kbd> to end the run. It is drawn with its size and material beside it, for example 25.4 mm EMT.

   ![The run drawn from the lower left to the right and then up, with its size beside it](img/draw-a-pipe-run-with-its-fittings-3.webp)
4. Click the bell at the foot of the window to open the notifications. The run reports its figures, here 6000 mm long, 2 sections, 1 coupling, 1 90° and 0 45° elbows.

   ![The notifications list with the run's length, sections, coupling and elbows](img/draw-a-pipe-run-with-its-fittings-2.webp)

## Tips

- A 90° corner counts as one 90° elbow. A 135° turn counts as a 90° and a 45°.
- **Use Bends** in the tool's Preferences draws each corner as a bend of the **Radius** you set.

## Limits

- The elbows are counted, not drawn. The corners of the run show no fitting symbol.
- Changing the path later does not update the figures. Draw the run again to recount them.
