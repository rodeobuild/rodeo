---
title: Autosave, recovery and where work is kept
summary: See how Rodeo keeps a copy of your unsaved drawing, how often it does it, and how to get the copy back after a crash or a closed tab.
kind: concept
area: files
level: beginner
time: 3 min
menu: Edit › Preferences…
keywords: autosave, recover drawing, lost drawing, crash recovery, unsaved changes, backup copy
related: recover-drawing-after-crash, save-drawing-back-to-file, who-sees-your-drawings
---

Rodeo keeps a copy of a drawing that has unsaved changes, so a crash or a closed tab does not lose your work. The copy is not your file. It is a backup kept in this browser, and it is offered back to you the next time Rodeo starts.

## Where the copy is kept

While a drawing has unsaved changes, Rodeo keeps one copy of it in the browser, every 5 minutes. Each open drawing has its own copy, including drawings in background tabs.

![The Autosave tab of Preferences, with the copy switched on and set to every 5 minutes](img/autosave-recovery-and-where-work-is-kept-1.webp)

The picture shows the setting in **Edit › Preferences…**, on the **Autosave** tab. **Keep a copy of a drawing with unsaved changes** turns the copies on or off. **Every** sets how many minutes there are between them.

## What happens to the copy

- When you save a drawing, or close it, its copy is removed.
- A copy nobody recovers is deleted after seven days.
- When Rodeo starts after a crash or a closed tab, the copies are offered back. A recovered drawing opens with its changes unsaved, so save it to keep them.
- Another Rodeo window that is still open keeps its own copies.

## What the copy is not

The copy is not your file. Saving still writes the drawing to the file you opened, or downloads it. Until you save, the file on your computer is the version from before your changes. See [Save a drawing back to its file](save-drawing-back-to-file.md).

## Limits

- In the browser, a drawing over 150 MB is not copied, because writing it out takes as much memory again.
- The copy stays in this browser. It does not reach other computers, other browsers or the cloud. A drawing saved to the cloud is kept there, in its version history.
- In the desktop app, every drawing is copied, of any size. A drawing of 256 MB or more is copied at most every 15 minutes. See [Files](../guide/files.md#autosave-in-the-app).
