---
title: Make one wall cross another
summary: Make two walls that cross each other between their ends, with the first broken where they meet and each part running to the second wall's face.
kind: how-to
area: architecture
level: intermediate
time: 3 min
tool: Wall Join (Building Shell)
keywords: cross walls, X join, wall crossing, wall intersection, wall join, tee walls
related: join-a-wall-to-another-wall-side, join-two-walls-at-a-corner, move-a-wall-and-keep-its-joins
---

Sometimes one wall runs straight across another, between its ends, as an internal wall meets a corridor wall. The **Wall Join** tool's **X Join** makes that crossing: it breaks the first wall where they meet, and runs each part up to the face of the second.

## Steps

1. Draw the first wall with the **Wall** tool, from **Tool sets › Building Shell › Wall**. Click 0, 1500 mm, then 6000, 1500 mm. Press <kbd>Esc</kbd>.

2. Draw the second wall across it. Click 3000, 0 mm, then 3000, 3000 mm. Press <kbd>Esc</kbd>. The two walls cross, with neither end touching the other.

   ![The two walls crossing before they are joined](img/make-one-wall-cross-another-1.webp)

3. Choose **Tool sets › Building Shell › Wall Join**.

4. In the mode bar, choose **X Join**.

5. Click the first wall, the one that is broken, at 1500, 1500 mm. Then click the second wall, the one it runs to, at 3000, 2500 mm.

6. Choose the **Select** tool and drag a box round both walls. Each part of the first wall now ends at the face of the second wall, so the crossing is two tees.

   ![The walls after X Join, selected to show where each part ends](img/make-one-wall-cross-another-2.webp)

## Tips

- Where the walls meet at their ends rather than crossing, use **T Join** (the first wall runs to the second's face) or **L Join** (the ends meet at a mitred corner) instead.
- Each join is one undo step, so <kbd>⌘Z</kbd> undoes it.

## Limits

- Walls that never meet, or an end that another wall already meets, are refused, with a message that says why.
- The wall that is met keeps its face lines across the joint: Vectorworks' clean-up there is not drawn yet.

The [Architecture](../guide/architecture.md) page of the user guide describes every wall join.
