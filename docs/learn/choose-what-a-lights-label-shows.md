---
title: Choose what a light's label shows
summary: Make a label legend that shows a light's channel, unit and dimmer, make it the active one, and see it on each light placed after.
kind: how-to
area: stage
level: beginner
time: 4 min
menu: Stage › Lighting › Label Legend Manager…
tool: Lighting Device (Rigging)
keywords: label legend, light labels, instrument labels, lighting labels, channel label, unit number, dimmer label, legend manager
related: number-lights-with-spotlight-numbering, place-a-lighting-instrument-and-aim-it, make-a-label-legend-from-one-light, assign-a-label-legend-to-lights
---

Every light on a plan carries labels: its channel in a circle, its unit number, and the other facts electricians read from the drawing. A **label legend** picks which of the light's fields are drawn, where they go and how big they are. Rodeo starts with one legend, **Rodeo default**, and you can make your own.

In this tutorial you will make a legend that shows the dimmer, make it active, place four lights and number their dimmers.

## Steps

1. Choose **Stage › Lighting › Label Legend Manager…**. The window lists each legend. **Rodeo default** is active, shown by the filled circle in the **Active** column.
2. Click **Add…**. In **Add New Legend**, type `Plan labels` in **Legend Name**.
3. Tick the **Use** box for **Dimmer**. Untick the box for **Color**, so the colour is not drawn.

   ![The Add New Legend dialog with Dimmer ticked, Color unticked and the legend named Plan labels](img/choose-what-a-lights-label-shows-1.webp)

4. Click **OK**. The new legend appears in the list with its labels: **Channel, Unit Number, Purpose, Dimmer**. Click its circle in the **Active** column so it is the active legend, then click **OK**.
5. Click the tool sets button, and choose **Rigging › Lighting Device**. Click at 0, 0 and then at 0, -3000 for the first light. Do the same at 1500, 0, 3000, 0 and 4500, 0. The lights take the active legend as they are placed.
6. Choose the **Select** tool, then press <kbd>⌘A</kbd> to select the four lights. Choose **Stage › Lighting › Spotlight Numbering…**. In **Available Fields**, choose **Dimmer** and click **Add ›**. Click **OK**, which numbers each light's dimmer from 1.
7. Click an empty part of the drawing to clear the selection.

   ![The four lights with their channel in a circle, unit number in the body and dimmer to the right](img/choose-what-a-lights-label-shows-2.webp)

   Each light's channel is in the circle, its unit number is in the body of the light, and its dimmer is to the right.

## Tips

- The **Labels** column in the list shows each legend's fields in order. Click **Edit Fields…** to change a legend, or **Duplicate** to start a new one from it.
- **Use Legend** in **Object Info** changes one light's legend. Lights already on the drawing keep their legend until you change them.

## Limits

- A label shows only the fields that have a value. A light with no **Purpose** draws no purpose, so fill the fields you want to see.
- Labels are drawn on the plan. They are not a list: for one, see [Make an instrument schedule from your lights](make-an-instrument-schedule-from-your-lights.md).
