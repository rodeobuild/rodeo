---
title: Export a 360 panorama of the model
summary: Export a 360° picture from the 3D view's eye as a JPEG, or as a viewer page to look round in by dragging.
kind: how-to
area: rendering
level: intermediate
time: 3 min
menu: File › Export › Export Panorama…
keywords: panorama, 360 picture, 360 view, equirectangular, look around, export panorama, spherical picture
related: render-a-picture-of-the-model, walk-at-eye-height-in-model, render-modes-which-to-use-when
---

Use **File › Export › Export Panorama…** for a 360° picture of the model, taken from where the 3D view's eye is. You can save it as a JPEG, or as one page that people can look round by dragging. It needs the 3D view on screen, so the command is greyed out while the plan is the only view.

## Steps

1. Model a small building, and choose **View › 3D View** so the model is on screen. Orbit and walk until the eye is where you want the panorama taken from. Its heading is the middle of the picture.

   ![The 3D view from the eye the panorama will be taken from](img/export-panorama-or-hdri-2.webp)

2. Choose **File › Export › Export Panorama…**.

3. Under **Render Mode**, choose **Realistic** for a quick picture. Choose **Path Traced** for the truer light, and set **Path Traced samples**.

4. Under **Resolution**, choose the size, here **4096 × 2048**.

5. Under **Save as**, choose **Viewer page** for one `.html` page to look around in by dragging, the wheel or a pinch, or choose **JPEG** for a picture file.

   ![The Export Panorama dialog with Render Mode, Resolution and Save as marked](img/export-panorama-or-hdri-1.webp)

6. Click **OK** to export it, or **Cancel** to leave without exporting.

## Tips

- The panorama uses the Render palette's settings, so set the sky, sun and fog in the palette first (**View › Render Settings**).
- Keep the eye at about head height for a picture a person would see. Walk the eye there with the Walkthrough tool first.

## Limits

- The panorama is one picture from the 3D view's eye. It is not a set of pictures from several places.
- There is no 360° video.
