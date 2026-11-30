---
title: Show which seats can see the stage
summary: Add the seats of an audience, show them on the plan, map how much of the stage each seat sees, and look through the 3D view from a worst seat.
kind: how-to
area: stage
level: intermediate
time: 5 min
menu: Stage › Sightlines › Seat Coverage Map
keywords: sightlines, seat view, audience view, seat coverage, sight lines, theatre seats, worst seat, masking
related: work-out-masking-for-sightlines, set-up-a-new-theatre-venue
---

Every seat in a house needs a view of the stage, and the ones behind a pillar or a rail often have none. Rodeo works out how much of the stage each seat can see, from the audience you draw, and shows the result on the plan. You can also look through the 3D view from the seat that sees the least.

The steps use a stage, a pillar in the house, and one block of 200 seats.

## Steps

1. Draw the stage as a closed rectangle, and click it to select it. Choose **Stage › Event › Create Stage…**, and click **OK**. The stage is built in 3D as decks. The rectangle stays in the drawing unless you tick **Delete the shape after**.

2. Choose **Stage › Sightlines › Audience…**. Click **Add Block**. A block of 10 rows of 20 seats is added, 2000 mm down from the plaster line, and the window reads **200 seats in 1 block**. Close the window with its **×**.


3. Draw a small rectangle in the house, such as a pillar, and select it.

4. Choose **Stage › Sightlines › Show Seats**. Each seat is drawn as a dot on the plan.

5. Choose **Stage › Sightlines › Seat Coverage Map**. The window opens with the figures for the seats, and the plan is shaded: red where fewer than half the seats see a point of the stage, amber where half do, and clear where all of them do.

6. Click **Use Selection as Masking**. The pillar's edges now block the view, and the window reads **Masking: 4 selected edges**.

   ![The plan with the stage decks, the seats as dots, and the pillar in the house, with the Seat Coverage Map window moved aside](img/show-the-audience-view-from-each-seat-1.webp)

   ![The Seat Coverage Map window with its figures and the Worst Seats list](img/show-the-audience-view-from-each-seat-2.webp)

7. Under **Worst Seats**, click a row. The 3D view opens from that seat, so you can see what it sees.

   ![The 3D view from a worst seat, with the stage decks in view](img/show-the-audience-view-from-each-seat-3.webp)

## Tips

- The **Worst Seats** list is sorted by the share of the stage each seat sees, from the lowest. The window gives the average and the worst figures above it.
- Use **Clear Masking** to take the selected edges back out of the view.
- A seat's **Across from CL** and **Down from PL** are measured from the stage origin, so set the origin first with **Stage › Set Stage Origin** if the house is not in the right place.

## Limits

- With no venue set, Rodeo measures the stage as a default 14 m by 10 m with no proscenium, so the map is a guide. **Stage › New Venue…** sets the real one.
- The map is in plan. It does not test the seats' heights, or the rake of the audience.
