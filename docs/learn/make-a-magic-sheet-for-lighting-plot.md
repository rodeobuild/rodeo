---
title: Make a magic sheet for the lighting plot
summary: Draw a magic sheet of the lighting plot, with a box for each system of lights and a bubble for each channel, on its own sheet layer.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting Paperwork › Magic Sheet…
keywords: magic sheet, lighting plot, channel bubbles, lighting systems, focus sheet, lighting paperwork, magic sheet lighting
related: make-a-channel-and-dimmer-hookup-list, make-an-instrument-schedule-from-your-lights, make-a-gel-cut-list-per-position
---

A magic sheet is the lighting designer's one-page map of the plot. Each box is a system of lights, such as the back light in one colour, and each bubble is a channel, placed where its lights focus. A board operator can read it at a glance. **Magic Sheet…** draws it from the lights in the drawing.

The steps use four lights, each with a **Purpose**, a **Color** and a **Channel**, the same set-up as [Make an instrument schedule from your lights](make-an-instrument-schedule-from-your-lights.md).

## Steps

1. Give each light its **Channel**, **Purpose** and **Color** in **Object Info**. Click a light, type the name in **Filter by name**, then type the value. In these steps, channel 1 is a **Key** light in **R80**, and channel 4 is a **Back** light in **L201**.
2. Choose **Stage › Lighting Paperwork › Magic Sheet…**. The dialog asks for the **Page Width**, the **Bubble Size** and how the systems are grouped.

   ![The Magic Sheet dialog with Group Systems By and Bubble Size marked](img/make-a-magic-sheet-for-lighting-plot-1.webp)

3. Under **Group Systems By**, leave **Purpose and Colour** chosen, or pick **Colour** or **Position**. Click **OK**.
4. Rodeo makes a new layer called **Magic Sheet** and makes it the active layer. The sheet is drawn on it at scale 1, as one group, and the whole sheet is fitted to the window.
5. Zoom in to read it. Each box is headed by its purpose and colour, with its colour chip, and its bubble holds the channel number.

   ![The magic sheet with four boxes, one for each system, and a numbered bubble in each](img/make-a-magic-sheet-for-lighting-plot-2.webp)

## Tips

- Each run makes a new layer, **Magic Sheet 2**, **Magic Sheet 3** and so on, so an earlier sheet stays as it was.
- The sheet has a note at the top that says how to read it, from the audience's point of view.
- To make the sheet again after you change a light, delete its layer first, or the new sheet stands beside the old one.
- **Group Systems By** set to **Colour** puts every light of one gel in one box. Set it to **Position** to see each hanging position on its own.

## Limits

- The sheet is drawn at scale 1, so its text is small at the 1:100 scale of a plan. Zoom in to read it.
- A sheet needs at least one light with a channel. Otherwise Rodeo says so and draws nothing.
