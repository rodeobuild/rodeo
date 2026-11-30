---
title: Animate a study through a day or a year
summary: Run a sun path through a day or a year in the Animate window, check its frames, and set it to loop without a jump.
kind: how-to
area: studies
level: intermediate
time: 3 min
menu: Studies › Animate Study…
keywords: animate study, animation, sun path animation, time-lapse, sun through the day, sun through the year, study gif
related: make-a-sun-path-diagram, cast-shadows-on-a-plan
---

Animating a study shows how it changes with time: the sun crossing the sky through one day, or moving along its path through a year. The Animate window plays the study as you set it, so you can check the run before you export anything.

You need a study placed in the drawing first. To place a sun path, follow [Make a sun path diagram](make-a-sun-path-diagram.md).

## Steps

1. Click the sun path diagram to select it. **Animate Study…** is greyed out until a study is selected.
2. Choose **Studies › Animate Study…**.

   ![The Studies menu with Animate Study… picked out, and the sun path selected on the drawing behind it](img/animate-a-study-1.webp)

3. Under **Animate**, choose **Clock time** to run through a day. Set **From** to `06:00`, **To** to `18:00`, and **Frames** to `24`. The line under the preview counts the frames and shows the time of the one on screen, and the foot of the window gives the length of the run at the frame rate.

   ![The Animate window set to Clock time from 06:00 to 18:00, with the preview at 10:42](img/animate-a-study-2.webp)

4. Click **Pause** to stop on a frame, or press it again to play. The preview shows that frame in its picture, with the time under it.
5. Under **Animate**, choose **Date** to run through a year. The window sets **From** to 21 June 2026 and **To** to 20 June 2027, in 53 frames. The preview then shows the sun on the path for each date.

   ![The Animate window set to Date from 21 June 2026, with the first frame in the preview](img/animate-a-study-3.webp)

6. Tick **There and back** if you want the run to return to its start, so that a loop has no jump where it begins again.

When the run looks right, press **Export**, which writes the frames as an animated GIF, a video, or PNG or SVG frames in a zip.

## Tips

- **Label each frame** writes the frame's time or date under the figure. It is on by default.
- **Frames a second** and **Width (pixels)** set the speed and size of the file. Every frame is fitted to the same box, so the diagram holds still while the sun moves.
- The choices under **Animate** depend on the study. A sun path offers **Date**, **Clock time** and **Latitude**.

## Limits

An animation has at most 240 frames, and a date steps by whole days. A video is recorded as it plays, so it takes as long to make as it lasts. Animating a Shadow Plan on a large model draws its shadows again for every frame, which can take a while.
