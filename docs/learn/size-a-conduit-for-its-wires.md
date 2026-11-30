---
title: Size a conduit for its wires
summary: Add the wires that go in a conduit, then read off the smallest EMT, RMC or PVC conduit that holds them at a set fill.
kind: how-to
area: mep
level: intermediate
time: 3 min
menu: AEC › MEP › Conduit Sizing Calc…
keywords: conduit size, conduit fill, EMT size, wire fill, conduit sizing calculator, NEC conduit, trade size
related: size-a-wire-for-a-circuit, draw-a-pipe-run-with-its-fittings
---

The **Conduit Sizing Calc…** dialog works out the conduit a set of wires needs. You add the wires that go in it, choose the kind of conduit, and it gives the smallest trade size that holds them at the fill you allow. It needs no drawing, so it works on a blank page. It reports what the editor's calculator shows and is not a substitute for a code check.

## Steps

1. Choose **AEC › MEP › Conduit Sizing Calc…**. The Conduit Sizing Calculator opens with no wires in the conduit.

   ![The AEC menu with MEP open and Conduit Sizing Calc picked out](img/size-a-conduit-for-its-wires-1.webp)

2. Leave **Type** on **THHN, THWN, THWN-2**. Set **Size** to **10 AWG** and **Number of conductors** to 3, then click **Add >>**. The wires go into **Conductors Currently in Conduit** with their area.

3. Set **Size** to **8 AWG** and **Number of conductors** to 2, then click **Add >>**. Each size is its own line in the list.

4. Leave **Conduit Type** on **EMT** and **Number of conduits** on 1. The answer is worked out as you change the figures.

   ![The calculator with five wires listed, and EMT's required trade size of 3/4 inch (21 mm) in the result](img/size-a-conduit-for-its-wires-2.webp)

The result shows the wires' total area, the actual inside diameter the conduit needs, and the nominal (trade) size to buy. In the picture, five wires need 0.659 inch inside, so the conduit is 3/4 inch (21 mm) EMT, filled to 25.6%.

## Tips

- **Conduit stuff percentage** starts at the fill the NEC's Table 1 suggests: 53% for one wire, 31% for two, and 40% for more. It follows the wire count and the number of conduits. Type a figure to change it.
- With more than one conduit, set **Number of conduits** and the wires are shared between them.
- **Remove** takes out the selected line in the list, or the last line if none is selected. **Clear All** empties the list.
- For a wire that is not listed, choose **Other** under **Type** and type its area in **C-S Area of conductor in sq inches**.

## Limits

- The wire areas and conduit sizes are the NEC's Chapter 9 tables (Tables 4 and 5), and the fill is from Table 1. Check them against the code edition that applies to you.
- Vectorworks' database of manufacturers and part numbers is not here, so the calculator works from the table sizes, not from a catalogue wire.
