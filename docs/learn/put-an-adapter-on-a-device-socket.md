---
title: Put an adapter on a device socket
summary: Put a breakout adapter on a device's socket, so its circuit moves onto the adapter's own L and R sockets and the adapter follows the device.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Adapter (ConnectCAD Schematics)
keywords: adapter, breakout, socket adapter, L R breakout, connector adapter, device socket, connectcad
related: add-input-and-output-sockets, connect-two-devices-with-a-circuit, split-a-signal-with-a-distribution-amplifier
---

An adapter sits on a device's socket. It changes the socket's connector, or splits it into several sockets, such as the L and R of a breakout. The circuits on the socket move onto the adapter's own sockets, and the adapter moves with its device.

This example starts with Camera 1 and Vision Mixer joined by a circuit, from [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md).

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Adapter**.

2. Click **Tool preferences**. Type `Breakout` in **Make/Model**, and type `L, R` in **Sockets (names, a comma between)**. Choose the **Connector** the adapter's sockets take, and click **OK**.

   ![The Adapter Preferences dialog with Make/Model set to Breakout and the sockets named L, R](img/put-an-adapter-on-a-device-socket-1.webp)

3. Click the **OUT1** socket on the right of **Camera 1**. The adapter is placed on the socket, with its sockets **L** and **R**. The circuit that left **OUT1** now leaves **L**, and it still reaches **IN1** on **Vision Mixer**.

   ![Camera 1 with the Breakout adapter on OUT1: the circuit now leaves its L socket and reaches Vision Mixer's IN1](img/put-an-adapter-on-a-device-socket-2.webp)

4. Choose the **Select** tool.

## Tips

- Leave **Sockets** empty to put on an adapter with one socket and no name.
- An adapter follows its device when the device moves. If you drag it off a socket, it shows a warning until you drop it on another socket.
