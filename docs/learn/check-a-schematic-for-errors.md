---
title: Check a schematic for errors
summary: Run Check Drawing to mark duplicate names, mismatched signals and broken circuits on a ConnectCAD schematic, then read them in the status palette.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Stage › ConnectCAD › Check Drawing…
keywords: check drawing, schematic errors, duplicate device name, signal mismatch, connectcad status, markup, clear markup
related: number-the-cables-by-signal-or-sequence, connect-two-devices-with-a-circuit, signal-flow-devices-sockets-and-circuits
---

**Check Drawing** looks through a schematic for the mistakes that cause trouble on site: two devices with the same name, two sockets with the same name, a circuit joining sockets of different signals, and two circuits with the same number. It marks each problem on the drawing, and lists them in the ConnectCAD Status palette.

To give the check something to find, this example starts with the three devices and their circuits from the tutorials before this one, and then makes two mistakes: the Monitor's input is set to HDMI, and the Monitor is renamed Camera 1.

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Socket**, then click the Monitor's input socket, IN1. In **Edit Sockets: Monitor**, change the **Signal** of IN1 to **HDMI**, and click **OK**.

2. Choose the **Select** tool, click the Monitor's box, and in Object Info change **Device Name** to `Camera 1`.

3. Choose **Stage › ConnectCAD › Check Drawing…**. The dialog lists the four things it checks, and where: **Active layer** or **All layers**. Leave them all ticked and click **OK**.

   ![The Check Drawing dialog with all four checks ticked](img/check-a-schematic-for-errors-1.webp)

4. Read the markup on the drawing. Each problem is outlined in its own colour: red for an error, orange for a warning and blue for a note. Here both devices called Camera 1 are outlined in orange, and the circuit to the Monitor carries a blue note.

   ![Camera 1 and the renamed Monitor outlined in orange on the drawing](img/check-a-schematic-for-errors-2.webp)

5. Choose **Stage › ConnectCAD › ConnectCAD Status** to see the same problems as a list. The status palette says what each one is and which object it is on. The **View** buttons zoom to it. **Ignore** greys it at the foot of the list and it is not counted again, until you choose **Restore**.

   ![The ConnectCAD Status palette listing two warnings and a note](img/check-a-schematic-for-errors-3.webp)

## Tips

- Fix a problem, then run **Check Drawing** again. The markup from the last check on those layers is taken away first.
- **Stage › ConnectCAD › Clear Markup** removes every mark the check has made.
- The check only marks problems. It does not change any device, socket or circuit.

## Limits

- A signal mismatch is marked as a note (blue), not as a warning or an error. Whether the two signals really need a converter is for you to decide.
