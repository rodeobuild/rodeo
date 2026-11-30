---
title: Number every hanging position at once
summary: Number the lights on every hanging position in the drawing in one command, each position counting its units from its own start.
kind: mini
area: stage
level: intermediate
time: 1 min
menu: Stage › Lighting › Auto Number Positions
tool: Lighting Device (Rigging)
keywords: auto number, unit number, number lights, hanging position, electric, lighting numbers, renumber lights
related: set-up-a-hanging-position-for-lights, number-lights-with-spotlight-numbering, place-a-lighting-instrument-and-aim-it
---

When your lights hang on several positions, **Auto Number Positions** gives each position's lights unit numbers 1, 2, 3 and so on, counted along that position. Each position's own settings decide where its count starts and which way it runs.

## Steps

1. Make two hanging positions, each from a pipe, as in [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md). This drawing has **Electric 1** and **Electric 2**, with lights hung on both.
2. Choose **Stage › Lighting › Auto Number Positions**. Nothing else needs choosing. With no position selected, every position in the drawing is numbered. Select one or more positions first to number only those.

   ![Two hanging positions, each with its lights numbered from 1 along the pipe](img/number-every-hanging-position-at-once-1.webp)

3. Check the result. The unit numbers on **Electric 1** run 1 to 3, and those on **Electric 2** start again at 1. The channel numbers in the circles are not changed by this command.

## Tips

- Select a position and open **Object Info** to change its **Starting Number**, **Increment** and **Numbering Direction**. The next time you run **Auto Number Positions**, its lights follow those settings.
- The status line reports how many lights were numbered and on how many positions.
