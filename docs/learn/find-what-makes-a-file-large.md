---
title: Find what makes a drawing's file large
summary: Open File X-ray to see how much of a drawing's file each kind of record takes up, and what it found that could be tidied.
kind: how-to
area: files
level: intermediate
time: 2 min
menu: Window › File X-ray…
keywords: large file, file size, why is my file big, file x-ray, drawing size, tidy drawing, bloat
related: check-a-drawing-for-problems, make-the-images-in-a-drawing-smaller
---

A drawing can grow large for reasons you cannot see on the drawing. **File X-ray** shows how the file is made up, bar by bar, so you can see which part is taking the room and whether anything in it can be tidied.

## Steps

1. Choose **Window › File X-ray…**.

   ![The Window menu with File X-ray picked out](img/find-what-makes-a-file-large-1.webp)

2. Read the bar across the top. Each colour is a share of the file: **Other records**, **Design layers** and **Container**. The shares are estimates from the file's size once compressed.

   ![The File X-ray dialog with the size bar and the Contents table](img/find-what-makes-a-file-large-2.webp)

3. In the **Contents** table, each row is a kind of record with its count, its size in bytes and its share of the file. Click a row's arrow to open it. Type in **Filter by name** to find one kind by its name, such as `aux` for the **aux-data** rows.

4. Click **Findings** to see what can be tidied: stray or duplicate objects, empty layers, large images and unused resources. A drawing with nothing to tidy says so.

5. Click **Done**.

## Tips

- **Export CSV** saves the Contents table as a CSV file, which a spreadsheet opens.
- Stray objects far from the rest of the drawing are checked by [Check a drawing for problems](check-a-drawing-for-problems.md).

## Limits

- The sizes are estimates. The file is measured on disk, and each share is worked out from how far its records compress. The totals may not match the size your computer shows.
- Nothing changes in the drawing until you use a fix on a finding, such as **Delete Stray Objects**, **Delete Duplicates** or **Delete Empty Layers**.
