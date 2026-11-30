---
title: Make a channel and dimmer hookup list
summary: Generate the Channel Hookup and Dimmer Hookup worksheets from the lights in the drawing, then read them in the worksheet editor.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting Paperwork › Generate Paperwork…
tool: Lighting Device (Rigging)
keywords: channel hookup, dimmer hookup, hookup list, dimmer schedule, channel schedule, electrician paperwork, lighting paperwork
related: make-an-instrument-schedule-from-your-lights, patch-lights-to-channels-and-dimmers, export-the-patch-for-a-lighting-console
---

The electrician needs two lists to wire a rig: which dimmer feeds each channel, and which lights sit on each dimmer. **Generate Paperwork…** writes both from the lights in the drawing. **Channel Hookup** has one row for each light, sorted by channel. **Dimmer Hookup** has one row for each light, sorted by dimmer.

Each light needs a **Channel** and a **Dimmer** before the lists mean anything. The steps below set them on three lights, which are the ones in the lists.

## Steps

1. Click a light. In **Object Info**, type **Channel** in **Filter by name**, then type its number in **Channel**. Do the same with **Dimmer**. In these steps, the lights have channels 1, 2 and 3, and dimmers 1, 1 and 2.
2. Choose **Stage › Lighting Paperwork › Generate Paperwork…**. Untick **Instrument Schedule**, which is ticked by default. Tick **Channel Hookup** and **Dimmer Hookup**.

   ![The Generate Paperwork dialog with Channel Hookup and Dimmer Hookup ticked and marked](img/make-a-channel-and-dimmer-hookup-list-1.webp)

3. Click **OK**. The two worksheets are made in the Resource Manager.
4. Choose **Tools › Reports › Edit Worksheet…**, and pick **Channel Hookup** in the drop-down at the top of the window. Each light is a row. Its channel is in column A, and its dimmer is in column B.

   ![The Edit Worksheet window showing the Channel Hookup with three rows, one for each light](img/make-a-channel-and-dimmer-hookup-list-2.webp)

5. Pick **Dimmer Hookup** in the same drop-down. The dimmer is in column A now, and the channel is in column B. The two lights on dimmer 1 sit together at the top.

   ![The Edit Worksheet window showing the Dimmer Hookup, with dimmer 1 on two rows](img/make-a-channel-and-dimmer-hookup-list-3.webp)

6. Click **Cancel** to close the window without changes.

## Tips

- Generating again replaces the worksheets made before. One undo takes the whole set away.
- The worksheets do not follow later changes to the lights. Change a light's channel or dimmer, then generate again.
- **Setup…** beside the schedules opens **Schedule Formatting**, where you choose the columns of each schedule, their order and their widths before you generate.
- **Header Configuration** on the same dialog puts the designer, event name and date in the page's header line.
