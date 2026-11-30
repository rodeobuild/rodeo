---
title: Set the sun for a place and date
summary: Type a latitude, a date and a time to find where the sun is, and add a directional light that shines from it.
kind: how-to
area: rendering
level: beginner
time: 3 min
menu: View › Set Sun Position…
keywords: set sun position, sun direction, sunlight, directional light sun, azimuth, elevation, sun for a date
related: place-a-heliodon-sun, place-a-light-in-model, make-a-sun-path-diagram
---

**Set Sun Position** works out where the sun is for a place, a date and a time, and adds a directional light that shines from it. The 3D view then casts the sun's shadows, with the model lit as the real sun lights it.

## Steps

1. Choose **View › Set Sun Position…**.
2. Type the place's latitude in **Latitude** and longitude in **Longitude**, and set **Time Zone Meridian** to the place's time zone. Set **Date** to a month and a day, and **Time** to the clock time.

   The dialog shows the sun's **Azimuth**, **Elevation** and **True Solar Time** as you type. The example is 51.5° N at 16:00 on 21 June.

   ![The Set Sun Position dialog with latitude 51.5, June 21 and 16:00](img/set-sun-for-a-place-and-date-1.webp)

3. Click **OK**. A directional light is added at the centre of the view, shining from the sun. It is selected, and its **Object Info** shows a **Light** section.
4. Choose **View › 3D View**, then **View › Rendering › Realistic**. The shadows fall as the sun casts them.

   ![The model in Realistic mode, lit by the directional light from the sun](img/set-sun-for-a-place-and-date-2.webp)

## Tips

- If a directional light is already selected when you click **OK**, it is aimed at the sun instead of a new one being added.
- Set **Daylight Savings** on if the place uses it on that date.
- To move the sun through a day, use a Heliodon (see [Place a Heliodon sun for a place and time](place-a-heliodon-sun.md)).
