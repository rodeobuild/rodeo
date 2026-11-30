---
title: Select lines that join end to end
summary: Select a whole chain of lines that meet end to end, from one of them, with Edit › Select Connected Objects.
kind: mini
area: editing
level: beginner
time: 1 min
menu: Edit › Select Connected Objects
keywords: select connected, select chain, select joined lines, select lines end to end, select connected objects, select whole wall run
related: select-similar-objects, select-objects-by-click-or-box, join-lines-that-meet-end-to-end
---

Use **Select Connected Objects** when a run of lines, such as the sides of a shape or the segments of a wall, is joined end to end, and you want all of them selected at once rather than clicking each one.

## Steps

1. Click one of the orange lines. Here, the one at the bottom of the chain.

2. Choose **Edit › Select Connected Objects**. The Edit menu is open here, with the command marked 1.

   ![The Edit menu open, with Select Connected Objects marked 1](img/select-connected-lines-1.webp)

3. All three orange lines are selected, because each one meets the next end to end. The teal line is not touched, because it does not meet them.

   ![Three orange lines joined end to end selected, and the teal line left unselected](img/select-connected-lines-2.webp)

## Tips

- The command follows lines, open polylines, polygons and partial arcs that meet end to end. Lines that only cross or touch at a side are not picked.
- To join the selected lines into one polyline, use **Modify › Compose**. See [Join lines that meet end to end](join-lines-that-meet-end-to-end.md).
- It picks objects on the active layer, or in the group you are editing, only.
