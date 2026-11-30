---
title: What happens to your drawings and who sees them
summary: Where a drawing is kept, who can see it once you share or publish it, and what Rodeo sends to its server and when.
kind: concept
area: collaboration-cloud
level: beginner
time: 4 min
menu: File › Save As…
keywords: privacy, who sees my drawing, cloud, share link, gallery, publish, server, upload, autosave, data
related: what-runs-in-browser-or-online, how-rodeo-keeps-vectorworks-files-intact
---

A drawing you open or save to your computer stays there, and you do not need an account to work that way. The things that put a drawing where other people can see it, or send part of it to Rodeo's server, all need you to choose them. This page lists each one, using the user guide.

![The Save menu with Save As… picked out, on a drawing opened without signing in](img/who-sees-your-drawings-1.webp)

## Where a drawing is kept

- **A file on your computer.** Opening, saving and exporting a file keep it on your computer, unless you save it to the cloud.
- **Autosave copies.** In the browser, a copy of a drawing with unsaved changes is kept every 5 minutes, one for each open drawing. Saving or closing the drawing removes its copy, and a copy no one recovers is deleted after seven days. Turn it off, or change how often it is kept, in **Edit › Preferences…**. In the desktop app, the copies are kept in a folder on your computer instead.
- **The cloud.** With a free account, a drawing can be kept in the cloud, opened on any device, and given a version history (**File › Version History**).

## Who can see a cloud drawing

- **People you share it with.** A cloud drawing shared with editors is edited live, and their changes show as they are made.
- **Share links.** **File › Share › People and Links…** makes a link that anyone can open to see the drawing in 2D and 3D, with no account. With **Allow download** they can also download it, or **Edit a Copy**. **Revoke** turns a link off at once.
- **The gallery.** Publishing a drawing to the gallery puts a snapshot of that version in public. Everything in that version is public, hidden layers and classes too. Earlier versions, comments and the people you share with stay private. **Unpublish** takes the page down at once, though copies people have forked stay theirs.
- **Reports.** **Report this drawing** on a gallery page sends it to Rodeo's admins.

## What is sent to Rodeo's server, and when

Each of these happens only when you do the thing that causes it.

- **A file that won't open.** When you press **Send file**, the file goes to the Rodeo team. Only the team sees it, and it is deleted after 90 days.
- **A converted file you report.** Nothing is uploaded unless you send a report. Attached files are deleted after 90 days. The converter itself runs in your browser, so the file is never uploaded.
- **AI Render.** Once the 3D view rests for a moment, the picture is sent to Rodeo's server to be painted.
- **Voice transcription.** Where your browser cannot turn speech into text, or you choose Rodeo's server, your speech goes to Rodeo's server to be turned into text.
- **Site Context.** Importing a box of site data fetches map data from the OpenStreetMap server.
- **A file opened from a web address.** Your browser fetches the file, not Rodeo's server.
- **Update check.** In the desktop app, with the setting on, one check a week while you are online. Turn it off and the app never contacts the network by itself.

## Tips

- Before you share a link or publish to the gallery, check the drawing's hidden layers and classes. They are public too if the version is published.
- To keep a drawing private on your computer, leave it as a file, and do not save it to the cloud.

For what needs the internet and what runs without it, see [What runs in your browser and what needs the internet](what-runs-in-browser-or-online.md).
