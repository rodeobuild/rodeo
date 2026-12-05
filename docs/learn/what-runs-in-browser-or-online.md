---
title: What runs in your browser and what needs the internet
summary: Which parts of Rodeo work in your browser, which work in the desktop app with no connection, and which need the internet or an account.
kind: concept
area: files
level: beginner
time: 3 min
menu: File › Convert Files…
keywords: offline, no internet, browser, desktop app, account, connection, what runs where, local
related: how-rodeo-keeps-vectorworks-files-intact, who-sees-your-drawings
---

Rodeo runs in your browser, with nothing to install, and there is also a desktop app. Most of the editor works without an account. Some features need the internet, because they run on rodeo.build. This page says which is which.

![The start screen with Convert files and Desktop app picked out in the footer](img/what-runs-in-browser-or-online-2.webp)

The footer of the start screen links to the converter and the desktop app.

## Works without an account

In the browser editor, opening, drawing, saving to your computer, importing and exporting need no account.

## Runs in your browser

- The editor runs in the browser. A file you open stays on your computer unless you save it to the cloud.
- **File › Convert Files…** opens the converter in a new tab. It runs in your browser, so the file is never uploaded. Only a report you send about a converted file leaves your computer.
- Autosave copies of unsaved changes are kept in the browser, on your computer.

![The File menu with Convert Files… picked out](img/what-runs-in-browser-or-online-1.webp)

## Works in the desktop app with no connection

The desktop app is the whole editor in a window of its own. It needs no browser and no account, and it works with the network off. With the network off it still:

- opens, edits and saves `.rodeo` and `.vwx` drawings
- shows them in 3D and renders them (Realistic, Path Traced and Render Image)
- runs scripts. Python is inside the app, so Run Script needs no download
- imports every format the web editor imports

## Needs the internet

- **Sign-in and cloud drawings**, editing together, share links and embeds, agents, AI Render and cloud renders, the Gallery, and voice transcription run on rodeo.build. In the desktop app their menu rows are hidden, or greyed out with the reason.
- **Import Site Context…** and the place search in Sun Study need a connection. Without one, the desktop app greys them out with the reason "This needs an internet connection".
- A script has no network. Its `urllib`, `requests` and socket calls fail.
- The desktop app checks for a new version once a week while you are online, if you leave that setting on. Turn it off and the app never contacts the network by itself.

## Tips

- In the desktop app, **Help › Rodeo on the Web…** opens rodeo.build in your browser.
- For what each of these sends to Rodeo's server, and who can see your drawings, see [What happens to your drawings and who sees them](who-sees-your-drawings.md).
