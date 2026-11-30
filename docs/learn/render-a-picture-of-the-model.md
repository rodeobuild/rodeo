---
title: Render a picture of the model
summary: Open Render Studio, choose a picture size and an engine, and render the 3D view to a picture you can keep as a file.
kind: how-to
area: rendering
level: intermediate
time: 5 min
menu: View › Render Studio
keywords: render, render picture, render image, export picture, PNG, photorealistic render, render studio, output size
related: render-modes-which-to-use-when, show-model-in-realistic-materials, light-and-render-a-small-room
---

Render makes a picture of the 3D view as a file, PNG or JPEG, at the size you choose. Use it for a picture to show a client or to put in a report. Render Studio is where you set the size and the engine, and it shows the frame the picture will be taken from.

## Steps

1. Choose **View › 3D View**, and orbit and zoom until the model looks as you want it in the picture. Then choose **View › Render Studio**. A rectangle frames the part of the view the picture will show.

2. In the palette on the right, choose **Output**. Under **Size**, choose **Custom**, then type a **Width** and a **Height** in pixels. The line under the sizes gives the picture's size and shape.

   ![The Output tab with Custom picked, a width of 900 and a height of 600, and the Fast engine chosen](img/render-a-picture-of-the-model-1.webp)

3. Under **Engine**, choose **Fast** for a quick picture, which is the 3D view's Realistic picture. Choose **Photoreal** for a picture where light is traced as it really falls. Photoreal takes longer, and its **Quality** sets the number of samples.

4. Click **Render**. The picture is drawn in the background, and the editor stays free while it works. When it is finished it opens in the viewer. **Info** shows the picture's size, engine and time, and the file's size.

   ![The finished picture in the render viewer, with its size and engine in the panel on the right](img/render-a-picture-of-the-model-2.webp)

5. Click **Save** to keep the picture as a file, or **Copy** to put it on the clipboard. Click the close button to return to Render Studio, then **Done** to leave it.

## Tips

- Use a small size and **Fast** while you are still moving the model. Make the final picture with **Photoreal** and the size you need.
- **File** under Output sets PNG or JPEG. PNG keeps every pixel; JPEG is smaller.
- **Shots** is set to **Current view**, which renders the 3D view as it was when you pressed Render. You can go on working while it renders.
- Keep **Render on** set to **This computer** to render on your own machine.

## Limits

- Render makes pictures of the 3D view only. It does not render a plan drawing.
