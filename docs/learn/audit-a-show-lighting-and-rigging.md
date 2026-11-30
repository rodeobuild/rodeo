---
title: Audit a show's lighting and rigging
summary: Run Show Audit to list what the drawing is missing for a show, click a finding to find its objects, and clear it by hanging the lights.
kind: how-to
area: stage
level: beginner
time: 5 min
menu: Stage › Show Audit…
keywords: show audit, preflight, lighting check, rigging check, hanging position, stage checks, show checks
related: set-up-a-hanging-position-for-lights, check-the-load-on-a-rig, where-stage-measurements-start, plan-a-small-theatre-lighting-plot
---

Before a show, you want to know what the drawing still lacks: a light with no hanging position, a stage with no origin, a venue with no seats. **Show Audit** reads the drawing and lists each thing it finds, with its severity. Run it again after each fix until the list is as short as you need.

![The Show Audit window listing a note for each light that has no hanging position](img/audit-a-show-lighting-and-rigging-1.webp)

## Steps

1. Draw two lights to test it. Click the tool sets button, choose **Rigging › Lighting Device**, then click at 1000, 0 and at 1000, -3000 for the first light, and at 3000, 0 and at 3000, -3000 for the second. Choose the **Select** tool.
2. Choose **Stage › Show Audit…**. The window opens with a line for each finding. The line above the table says how many errors, warnings and notes there are.
3. Click the finding **Unit 1 has no hanging position, so its load is not checked.** The drawing centres on that light and selects it. Close the window with its **×** to see it on the drawing.

   ![The drawing with the first light selected, found from its finding in the audit](img/audit-a-show-lighting-and-rigging-2.webp)

4. Click the tool sets button, choose **Rigging › Lighting Pipe**, and click at -500, 0 and then at 4500, 0. Press <kbd>Enter</kbd>, then choose the **Select** tool.
5. Click the pipe at 2000, 0. Choose **Stage › Lighting › Convert to Hanging Position…**, type `Electric 1` in **Position Name**, and click **OK**. The lights on the pipe now hang from **Electric 1**.
6. Choose **Stage › Show Audit…** again. The two findings about the lights have gone, and two notes are left, about the stage origin and the venue.

   ![The Show Audit window after the lights are on a hanging position, with two notes left about the venue](img/audit-a-show-lighting-and-rigging-3.webp)

## Tips

- The **All**, **Errors**, **Warnings** and **Notes** buttons show one severity at a time.
- **Export CSV** saves the findings listed, so you can share them.
- **Run Again** reads the drawing afresh. Close the window to fix something, then open it again or click **Run Again**.
- Notes are not faults. The venue notes say what the audit skips until a stage origin and a venue are set.

## Limits

- The audit checks the drawing. It does not check the building, the electrics or the rigging in real life.
- It skips the stage, grid and door checks while there is no venue. Use [Set up a new theatre venue](set-up-a-new-theatre-venue.md) to add one.
- A hanging position is needed for a light's load to be checked. See [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md), and [Check the load on a rig](check-the-load-on-a-rig.md) for the load figures.
