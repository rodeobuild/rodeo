---
title: Split a signal with a distribution amplifier
summary: Put a distribution amplifier in a circuit on a ConnectCAD schematic, so one input runs to several outputs of the same signal.
kind: how-to
area: connectcad
level: beginner
time: 3 min
tool: Distribution Amplifier (ConnectCAD Schematics)
keywords: distribution amplifier, DA, split signal, video splitter, fan out, one input several outputs, 1x2 DA
related: connect-two-devices-with-a-circuit, add-input-and-output-sockets, signal-flow-devices-sockets-and-circuits
---

A distribution amplifier, or DA, takes one input and sends it to several outputs of the same signal. On a schematic you put it in a circuit: the circuit runs into the DA's input, and on from its first output. This example splits the circuit from Camera 1 to the Vision Mixer with a two-output video DA.

This example starts with Camera 1 and the Vision Mixer, joined by one circuit, as in [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md).

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Distribution Amplifier**.

2. Click **Tool preferences** in the mode bar. Leave **Video Signal** on **SDI**, the signal of the circuit, and set **Number of Outputs** to `2`. Click **OK**.

   ![The Distribution Amplifier Preferences dialog with Video Signal SDI and Number of Outputs 2](img/split-a-signal-with-a-distribution-amplifier-1.webp)

3. Click the circuit in the gap between the two devices, where the DA should go. The DA is placed in the circuit, named **VDA1**, with its input on the circuit from Camera 1 and its first output on the circuit to the Vision Mixer.

4. Choose the **Select** tool and click empty drawing to clear the selection.

   ![Camera 1 feeding VDA1, a 1×2 Video DA, whose OUT1 runs on to the Vision Mixer, with OUT2 free](img/split-a-signal-with-a-distribution-amplifier-2.webp)

## Tips

- A click on empty drawing places a DA by itself, and **Linear Array** in the mode bar places a row of them.
- The second output, **OUT2**, is free. Join it to another input with the **Connect** tool, as for any socket.
- Pick **Audio** in the mode bar's **Type** to make an audio DA. Its name and signal are set in the same preferences.

