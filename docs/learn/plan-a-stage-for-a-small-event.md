---
title: Plan a stage and its lights for a small event
summary: Draw a small proscenium theatre, hang lights on a pipe over the stage, then draw its lighting section and read which lights the front row can see.
kind: tutorial
area: stage
level: intermediate
time: 15 min
menu: Stage › New Venue…
tool: Lighting Device (Rigging)
keywords: small event stage, theatre plan, lighting section, sightlines, front row, event lighting, stage plan, venue drawing
related: set-up-a-new-theatre-venue, place-a-lighting-instrument-and-aim-it, plan-a-small-theatre-lighting-plot, show-the-audience-view-from-each-seat
---

A small event, such as a talk, a recital or a school show, needs a stage, a few lights and a check that the lights are where the audience will not see them. This tutorial draws a small proscenium theatre from an empty drawing, hangs four lights on a pipe over the stage, and draws the lighting section. The section shows the lights from the side, and tells you which of them the front row can see.

![The stage plan with four lights hung on a pipe over the stage, each numbered and aimed at the stage floor](img/plan-a-stage-for-a-small-event-2.webp)

## What you need

A new blank drawing. Rodeo works in millimetres at 1:100. The steps give sizes in millimetres, and the venue sits on the drawing's own axes.

## Steps

### 1. Draw the venue

1. Choose **Stage › New Venue…**. Leave the kind as **Proscenium**. Type `10000` in **Stage Width**, `8000` in **Stage Depth**, `8000` in **Proscenium Width**, `12000` in **House Depth**, `8` in **Rows of Seats** and `12` in **Seats per Row**. Click **OK**.

   The room is drawn in plan, with its stage, its seats and a note of how many there are. [Set up a new theatre venue](set-up-a-new-theatre-venue.md) explains each of these figures.

   ![The venue in plan, with its stage, proscenium and rows of seats](img/plan-a-stage-for-a-small-event-1.webp)

### 2. Hang the lights

2. Click the tool sets button in the top bar, and choose **Rigging › Lighting Pipe**. Click on the stage, then click again about 8 m to the right, and press <kbd>Enter</kbd>. The pipe is the bar the lights hang from.
3. Click the tool sets button again, and choose **Rigging › Lighting Device**.
4. Click the pipe where the first light hangs, then click the stage where its beam should land. Do this four times, spaced across the pipe. Each light turns to face the spot you clicked.
5. Choose the **Select** tool.

### 3. Draw the lighting section

6. Choose **Stage › Lighting Section…**. A window lists each light the front row can see, one line each, in amber. If no light is flagged, the window says so.

   ![The Lighting Section window listing four lights that the front row can see](img/plan-a-stage-for-a-small-event-3.webp)

7. Click **Place on Drawing**, then click the drawing where the section should go. The section's origin is the plaster line on the stage floor, so click clear of the plan.
8. The section is drawn at once.

   ![The lighting section placed below the plan, with the pipe, the beams from each light and the front and last row sightlines](img/plan-a-stage-for-a-small-event-4.webp)

The section is one group named **Lighting Section at CL**, with its lines and labels in the active class.

## Read the section

- Each light's beam runs from its lens to the floor. A light without a focus has no beam, and the window tells you how many lights have none.
- The sightlines run from the front row and the last row past the top of the proscenium.
- The flags come first in the **Lighting Section** window, so read them before you move a light. Run **Stage › Lighting Section…** again after you change the lights, and place the new section.

## Tips

- To see the lights from above, look at the plan. To see them from the side, use the section.
- For the lights' numbers, channels and paperwork, go on to [Plan a small theatre lighting plot with paperwork](plan-a-small-theatre-lighting-plot.md).

## Limits

- The section uses the venue's seats and stage. A balcony is not on the drawing, so no balcony sightline is drawn.
- The beams are Rodeo's own simple beams drawn to the floor. They are not photometric, so use them to plan positions, not to set light levels.
