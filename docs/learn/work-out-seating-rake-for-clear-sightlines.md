---
title: Work out seating rake for clear sightlines
summary: Use the Seating Rake Solver to set each row's floor rise and eye height so every seat clears the heads in front, then draw the section.
kind: how-to
area: stage
level: intermediate
time: 5 min
menu: Stage › Sightlines › Seating Rake Solver…
keywords: seating rake, rake, raked seating, sightline, clearance over heads, C-value, isoptic, audience riser
related: work-out-masking-for-sightlines, show-the-audience-view-from-each-seat
---

Rake is the rise of the seating floor from row to row, so that people behind can see past the heads in front. The Seating Rake Solver works out how much each row must rise for a chosen clearance, measured from the stage's focal point, and draws the result as a section.

## Steps

1. Choose **Stage › Sightlines › Seating Rake Solver…**. Set **First Row from Focal Point**, **Row Spacing** and **Rows**, and the eye height of a seated person in **Seated Eye Height above Floor**. Under **Clearance over Heads**, choose a clearance such as **90 mm: good**. Click **OK**.

   ![The Seating Rake Solver inputs with Clearance over Heads marked](img/work-out-seating-rake-for-clear-sightlines-1.webp)

2. The Seating Rake Solver window shows a table with one row for each seat row: its distance, **Floor Rise**, **Riser**, **Eye Height** and **C Actual**, the clearance that row gets. Its **Flags** column says where a row needs a look, such as a riser over 190 mm, which needs an intermediate step for safe access.

3. Read the sketch under the table. It shows the focal point, each row's eye and its sightline from the focal point.

4. Click **Draw Section**, then click on the drawing where the section should go. Rodeo draws the section there: the stage, the floor, the rows numbered and the sightlines.

   ![The Seating Rake Solver window with Draw Section marked](img/work-out-seating-rake-for-clear-sightlines-2.webp)

   ![The section drawn on the plan, with the stage, the rising rows and the sightlines from the focal point](img/work-out-seating-rake-for-clear-sightlines-3.webp)

## Tips

- **Clearance over Heads** has three choices: 60 mm for staggered seats, 90 mm for good sight lines, and 120 mm for excellent ones. The lowest clearance any row gets is shown at the top of the window.
- To change a value, click **Change Inputs…** in the window and solve again.
- **Riser Step** rounds each riser up to whole steps, so every row gets at least the clearance you chose.

## Limits

The solver uses the isoptic, or C-value, method, from the focal point. It works out the floor and the eyes for one section only, and it does not place seats or stairs for you.
