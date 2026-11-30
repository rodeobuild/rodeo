---
title: Check a drawing for problems
summary: Run File Health Check to find objects far from the origin, very large drawings and other things that slow a drawing down, then delete or fix what it finds.
kind: how-to
area: files
level: intermediate
time: 3 min
menu: Tools › Check File Health…
keywords: file health, check drawing, far from origin, stray objects, slow drawing, file problems, bounding box
related: find-what-makes-a-file-large, make-the-images-in-a-drawing-smaller, find-the-drawings-internal-origin
---

A drawing can grow slow, or go wrong in 3D, because of a few objects nobody can see: a stray line a long way from the rest, or a shape with far too many points. **File Health Check** runs a set of tests over the whole drawing and lists what fails, so you can find and fix it.

## Steps

1. Choose **Tools › Check File Health…**.

   ![The Tools menu with Check File Health picked out](img/check-a-drawing-for-problems-1.webp)

2. Click **Run All**. Each test shows a result: a green tick when it passes, or a red number for the number of things that fail. The list under the tests names each object that failed and how far away it is.

   ![The File Health Check dialog listing a rectangle far from the origin](img/check-a-drawing-for-problems-2.webp)

3. Tick the objects you want to deal with. Here both rows name the same rectangle, far off to the side.

4. Click **Delete Objects** to remove them, or **Locate Object and Resolve Issue Manually** to find the object in the drawing and fix it yourself.

   ![The two rows ticked, with Delete Objects picked out](img/check-a-drawing-for-problems-3.webp)

5. Click **OK**. The drawing shows only what you meant to keep.

   ![The drawing after the far rectangle was deleted](img/check-a-drawing-for-problems-4.webp)

## Tips

- Untick a test you do not need, such as **Too Many Document Colors**, and click **Run Selected** to run only the others.
- The limits, such as 10000000 mm for **Bounding Box Far from Origin**, are kept in this browser. Change one by typing a new number in its field.
- **Hide resolved issues** leaves out of the list any issue that has already been resolved.
- **Run Selected** runs only the tests you have ticked in the list.

## Limits

- The check looks for what slows a drawing down or makes it inaccurate.
- Only the tests listed in the dialog are run. A file that passes them can still be large.
