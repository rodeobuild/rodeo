---
title: Score a plan by how well rooms adjoin
summary: Link the rooms that should sit together, then place an Adjacency Score that adds up their links, the lower the better.
kind: mini
area: architecture
level: intermediate
time: 3 min
tool: Adjacency Score (Space Planning)
keywords: adjacency score, room adjacency, space planning, room links, plan score, adjacency diagram
related: show-room-links-as-matrix-or-stack, draw-a-room-by-its-corners
---

**Space Link** says which rooms should sit close together. **Adjacency Score** adds up each link's length times its strength, so a plan with linked rooms close together scores lower.

## Steps

1. Draw three rooms with the **Space** tool, as in [Draw a room by its corners](draw-a-room-by-its-corners.md).
2. Click the tool sets button, and choose **Space Planning › Space Link**. Click one room, then the room to link it to. Link the next pair the same way, then press <kbd>Esc</kbd>.

   ![Two heavy lines linking three rooms, and the Adjacency Score beside them](img/score-a-plan-by-room-adjacency-1.webp)

3. Click the tool sets button, and choose **Space Planning › Adjacency Score**. Click where the score goes, then click again to set its rotation. It reads **Score:** and a number.
4. Click a link, then read or change its **Strength (1 to 18)** in **Object Info**. A stronger link counts for more in the score.

   ![Object Info for a Space Link, with Strength 5](img/score-a-plan-by-room-adjacency-2.webp)

## Tips

- The score is in the drawing's units. The two links above are 5000 mm and 4000 mm, at strength 5, so the score is 45000.
