---
title: Turn symbols into lighting devices
summary: Make a symbol from a drawn fixture, convert it to a lighting device, and check its type in Object Info.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting › Convert To Lighting Device
tool: Lighting Device (Rigging)
keywords: convert symbol, lighting symbol, fixture symbol, instrument symbol, symbol to light, light from symbol
related: place-a-lighting-instrument-and-aim-it, swap-one-light-type-for-another, how-lighting-devices-hang-and-get-patched
---

A lighting device is what the Stage menu counts, numbers and patches. If you have drawn a fixture as shapes, or already have a symbol of one, you can turn it into a lighting device without drawing it again. The device keeps the symbol's drawing and is aimed the way the symbol was turned.

## Steps

1. Choose the **Rectangle** tool and drag two boxes, side by side, to stand for the fixture.

2. Choose the **Select** tool and drag a box round both boxes.

3. Choose **Modify › Create Symbol…**. In **Create Symbol**, type a **Name** such as LED Profile and keep **Insertion point** on **Centre of selection**. Click **Create**. The two boxes are now one symbol.

   ![The Create Symbol dialog with the name LED Profile typed in](img/turn-symbols-into-lighting-devices-1.webp)

4. With the symbol still selected, choose **Stage › Lighting › Convert To Lighting Device**. The symbol is replaced by a lighting device that shows it.

5. Press <kbd>⌘A</kbd> to select everything. The device is the only object in the drawing, and **Object Info** shows it as a **Rodeo Instrument**. **Instrument Type** reads **LED Profile 26°**.

   ![Object Info for the converted device with Instrument Type set to LED Profile 26°](img/turn-symbols-into-lighting-devices-2.webp)

## Tips

- Here the symbol's name, LED Profile, gave the type LED Profile 26°. Change the type in **Object Info** whenever you like.
- The device is aimed the way the symbol was turned, so turn the symbol before you convert it.
- To change the type of many devices at once, see [Swap one light type for another](swap-one-light-type-for-another.md).

## Limits

Convert To Lighting Device works on symbols only. For other shapes, first choose **Modify › Create Symbol…** with them selected, as in step 3. If nothing that can be converted is selected, Rodeo says so and leaves the drawing as it is.
