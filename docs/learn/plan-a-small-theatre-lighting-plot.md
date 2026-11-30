---
title: Plan a small theatre lighting plot with paperwork
summary: Draw a small theatre, hang eight instruments on two positions, number and patch them, then make the instrument schedule from the drawing.
kind: tutorial
area: stage
level: intermediate
time: 30 min
menu: Stage › Lighting Paperwork › Generate Paperwork…
tool: Lighting Device (Rigging)
keywords: lighting plot, light plot, theatre lighting, lighting paperwork, instrument schedule, patch, hanging position, stage lighting
related: set-up-a-new-theatre-venue, set-up-a-hanging-position-for-lights, patch-lights-to-channels-and-dimmers, make-an-instrument-schedule-from-your-lights
---

A lighting plot is the drawing of where every instrument hangs and what it points at. The paperwork is what goes with it: the schedule the electricians work from, and the patch the lighting console is told. This tutorial makes a small plot on a proscenium stage, from an empty drawing, and ends with its schedule.

![The finished plot: a stage with Electric 1 over it and FOH 1 at the back of the house, eight instruments numbered 1 to 8 by their channels](img/plan-a-small-theatre-lighting-plot-1.webp)

## What you need

Rodeo, with a new blank drawing (see [Start a blank drawing](start-blank-drawing.md)). The drawing is in millimetres at 1:100. The centre line runs up the middle of the stage, and the plaster line is where the stage meets the house. The steps give places in metres from those lines. Your clicks need not be exact, so long as your drawing matches the picture.

## Draw the venue

1. Choose **Stage › New Venue…**. Leave **Kind** as **Proscenium**. Type `10000` in **Stage Width**, `8000` in **Stage Depth**, `8000` in **Proscenium Width**, `12000` in **House Depth**, `8` in **Rows of Seats** and `12` in **Seats per Row**. Click **OK**. The room is drawn in plan, with its stage, its seats and a note of how many there are. [Set up a new theatre venue](set-up-a-new-theatre-venue.md) explains each figure.

## Hang two positions

Each position is a pipe turned into a named place to hang from. You need the **Lighting Pipe** tool and **Convert to Hanging Position**.

1. Click the tool sets button in the top bar, and choose **Rigging › Lighting Pipe**. Click on the stage, about 4 m to the left of the centre line and 2 m upstage of the plaster line, then about 4 m to the right of it. Press <kbd>Enter</kbd>.
2. Choose the **Select** tool and click the pipe.
3. Choose **Stage › Lighting › Convert to Hanging Position…**. The menu is shown here.

   ![The Lighting submenu with Convert to Hanging Position… picked out](img/plan-a-small-theatre-lighting-plot-2.webp)

4. Type `Electric 1` in **Position Name** and click **OK**.
5. Draw a second pipe at the back of the house, about 3 m long, centred on the centre line and just in front of the back wall. Press <kbd>Enter</kbd>, select it, and convert it the same way, with the name `FOH 1`.

## Hang eight instruments

1. Click the tool sets button, and choose **Rigging › Lighting Device**.
2. On **Electric 1**, click the pipe where an instrument hangs, then click on the stage where it should focus. Do this four times, spaced about 2 m apart across the pipe. Each one turns to face its focus.
3. On **FOH 1**, do the same four times, spaced about 0.7 m apart and near the centre, with each focus on the stage. Their beams come forward over the house.
4. Choose the **Select** tool.

## Number the instruments

Each instrument has a unit number, which the schedule and the patch use. Spotlight Numbering gives a run of numbers to the instruments you select, left to right.

1. Click the first instrument on **Electric 1**, then <kbd>⇧</kbd>-click the other three.
2. Choose **Stage › Lighting › Spotlight Numbering…**. The dialog says **4 selected Lighting Devices will be numbered**. Type `101` in **Start**, and click **OK**.

   ![The Spotlight Numbering dialog with Start set to 101 and four lights selected](img/plan-a-small-theatre-lighting-plot-3.webp)

3. Select the four instruments on **FOH 1** in the same way, choose **Stage › Lighting › Spotlight Numbering…** again, type `201` in **Start**, and click **OK**.

The unit numbers now run 101 to 104 on **Electric 1** and 201 to 204 on **FOH 1**.

## Patch the instruments

The patch gives each instrument a channel for the console and an address on a DMX universe.

1. Choose **Stage › Lighting Paperwork › Patch…** and click **Patch Wizard**. Leave **Start universe** at 1 and **Start address** at 1. The table lists each instrument with its channel, and the eight instruments fill addresses 1 to 8 of universe 1. Click **Apply Patch**, then close the window with ×.

   ![The Patch Wizard table with eight instruments patched to addresses 1 to 8 of universe 1](img/plan-a-small-theatre-lighting-plot-4.webp)

## Set the dimmers and purposes

A dimmer and a purpose are typed on each instrument in **Object Info**. The steps give dimmers 21 to 24 to the **Electric 1** instruments and 25 to 28 to **FOH 1**.

1. Click an instrument. In **Object Info**, type `Dimmer` in **Filter by name**, then type its dimmer in **Dimmer**.

   ![Object Info for an instrument, filtered to Dimmer, showing 21](img/plan-a-small-theatre-lighting-plot-5.webp)

2. Type `Purpose` in **Filter by name**, and type `Key` in **Purpose** for the **Electric 1** instruments, or `Front` for the **FOH 1** ones.
3. Do the same for each of the other seven instruments.

## Make the instrument schedule

1. Choose **Stage › Lighting Paperwork › Generate Paperwork…**. **Instrument Schedule** and **Channel Hookup** are ticked. Leave them ticked, and click **OK**.

   ![The Generate Paperwork dialog with Instrument Schedule ticked and marked](img/plan-a-small-theatre-lighting-plot-6.webp)

2. Choose **Tools › Reports › Edit Worksheet…**, and pick **Instrument Schedule** in the drop-down at the top of the window. There is one row for each instrument, with its position, unit number, type, purpose, channel and more to the right.

   ![The Instrument Schedule worksheet with the eight instruments in rows](img/plan-a-small-theatre-lighting-plot-7.webp)

3. Click **Cancel** to close the window without changes.

## Tips

- Generating the paperwork again replaces the worksheets made before. One undo takes them away.
- The schedule is not live. It does not change when you move or edit an instrument, so generate it again after any change.
- **File › Export › Export ASCII Patch…** writes the patch for a lighting console.

## What to try next

- Add another position with a new name, then generate the paperwork again to see its instruments in the schedule.
- [Make an instrument schedule from your lights](make-an-instrument-schedule-from-your-lights.md) goes on to the purpose and colour of each instrument, and to the channel hookup.
- [Patch lights to channels and dimmers](patch-lights-to-channels-and-dimmers.md) covers the patch in more detail, with spare addresses after each instrument.

## Limits

- Light and load figures are estimates for planning.
- The instruments are Rodeo's generic ones. All eight here are the same type, Profile 26°, at 750 W each in the schedule.
