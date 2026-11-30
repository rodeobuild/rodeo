---
title: How lighting devices hang and get patched
summary: What a lighting device's position, channel, unit number, dimmer and DMX address are for, and which of them you set by hand.
kind: concept
area: stage
level: beginner
time: 3 min
tool: Lighting Device (Rigging)
keywords: lighting device, instrument, hanging position, channel, dimmer, patch, DMX address, unit number
related: place-a-lighting-instrument-and-aim-it, set-up-a-hanging-position-for-lights, number-lights-with-spotlight-numbering, patch-lights-to-channels-and-dimmers
---

Each light in a Rodeo stage plan is a lighting device, and it carries several numbers that mean different things. One says where the light hangs, one is the number the electrician uses on the pipe, and others say which channel the lighting console sends it on, which dimmer it is wired to and which DMX address it answers. Knowing which is which makes the paperwork and the patch come out right.

The picture shows the rig from [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md): four instruments on a pipe that is a hanging position called **Electric 1**. The three marks show where to look.

![Four instruments on the pipe Electric 1, with the channel circle, the unit number on the body and the position's name marked](img/how-lighting-devices-hang-and-get-patched-1.webp)

## Where a light hangs

A light hangs from a hanging position: a named place made from a pipe, a truss or any geometry, with **Stage › Lighting › Convert to Hanging Position…**. A light placed over a position takes the position's name in its **Position** field (mark 3), and its height comes from the position's trim. Renaming the position renames its lights.

## What the numbers mean

- **Channel** (mark 1) is the number in the circle in front of the lens. It is the channel the console calls the light. Set it in Object Info, or number the lights with the Numbering tab of the Patch window.
- **Unit Number** (mark 2) is written on the body. It is the number on the pipe that the electrician uses to find the light.
- **Dimmer** is the dimmer the light is wired to. It is a text field in Object Info, so it can hold a number or a name.
- **Universe** and **Address** are the DMX universe and start address. The Patch window sets them. **Footprint** is how many DMX channels the light uses.

## Patching

Patching a rig means giving each light its channel and dimmer, and, for a DMX console, its universe and address. **File › Export › Export ASCII Patch…** writes each light from its channel to its dimmer, or to its DMX address when the dimmer is not a number. Lights with no channel are left out, and the message names them.

## Tips

- The paperwork reads these fields. The Instrument Schedule lists lights by position and unit number, and the Channel Hookup lists them by channel. See [Make an instrument schedule from your lights](make-an-instrument-schedule-from-your-lights.md).
- Set the channel and dimmer before you export, as the export writes what is in the fields when you run it.
