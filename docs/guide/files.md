# Files: opening, saving and tabs

This page covers the start screen, opening and saving drawings, autosave, accounts and signing in, working with several drawings in tabs, starting new drawings and templates, a drawing's units and file information, sharing and embedding drawings, and the desktop app. Bringing in other formats is covered in [Importing, exporting and printing](import-export.md).

## The start screen

Rodeo opens on its **Start** tab: a page in the drawing's place, with the bars and panels round it as they are round a drawing. The Start tab stays first in the strip of tabs, so a click on it shows the page again while drawings are open (they stay open in their tabs), and a click on a drawing's tab goes back to it as it was left. **Window › Home Screen** shows the page too, and <kbd>Esc</kbd> on it returns to the drawing.

At its head, a house, a stage and a gearbox take turns: each is drawn as a plan, raised into a model and rendered, beside the ways to start:

- **Open file…** opens a drawing, and a file dropped anywhere on the window opens too. It takes Vectorworks, Revit, AutoCAD, SketchUp, Rhino and Archicad files among others: see [Importing, exporting and printing](import-export.md).
- **New drawing** and **From template…** start one. **Open from Cloud…** is there once you are signed in.

Under the head, **Recent** lists the drawings opened lately from this computer and, when you are signed in, from the cloud. Beside it:

- **Create a free account** is there while you are not signed in, and only where the server offers accounts (a copy run without the server, such as the editor alone on a development machine, has no such block): **Continue with Google** and **Continue with email**. See [Your account](#your-account).
- **What's new** takes its place once you are signed in: the three newest releases, and **See all** for the whole list.

Before any drawing has been opened, these blocks share the row where Recent will be.

Under them, **Work like the app you know** has a picture of each layout of [Work Like](workspace.md#work-like): Rodeo's own, Archicad, AutoCAD, Illustrator, Photoshop, Revit, Rhino, SketchUp and Vectorworks. A click puts that layout on, and the editor rearranges itself round the page. It is the same choice as **View › Work Like**, and is left out on a phone, which keeps Rodeo's touch layout.

The links along the foot open What's new, the user guide, the gallery, the desktop app's downloads, feedback and donations, and the list at their end changes the interface's language. With reduced motion on in the system's settings, the head shows one finished picture.

The Start tab is in Rodeo's own layout and in Work Like AutoCAD. The other layouts show the same page before a drawing is open and from **Window › Home Screen**; where a layout has no strip of tabs (Rhino, SketchUp), **Back to drawing** on the page returns.

## Opening and saving

### Open, Save and Open Recent

**Open** opens any file Rodeo reads, and files dropped on the window with no drawing open do too: Vectorworks, Revit, AutoCAD, SketchUp, Rhino and Archicad files among others, as [Importing, exporting and printing](import-export.md) describes. Each opens as a drawing named after its file, so `house.3dm` is "house.3dm", not "Untitled 2", and a freshly opened file has no unsaved changes. **File › Open from Google Drive…** and **Open from OneDrive…** open any such file too.

**Save** writes the drawing back in the format its name shows, when Rodeo writes that format: a `.3dm` as Rhino, a `.vwx` as Vectorworks. The first time, it asks **Overwrite the original file?**. Where the browser allows it (Chrome/Edge File System Access API) it writes back to the same file; otherwise it downloads a copy. In the desktop app, **Save** always writes back to the same file. If another program changed the file since you opened it, Rodeo asks first: **Overwrite**, or **Save a Copy**. A file Rodeo reads but doesn't write (DWG, Revit, Archicad, 3MF, Blender, CAD parts, pictures, Photoshop, spreadsheets) is named after the file, and **Save** asks where to write, starting on Rodeo's own `.rodeo` file, which keeps everything Rodeo read (see [Rodeo files](#rodeo-files)). If a file can't be read, the drawing named after it is not tied to that file, so **Save** can't write over it.

Files saved by Vectorworks 2021 or later open as they are. A file saved by Vectorworks 2018, 2019 or 2020, or in the Vectorworks 2008, 2010, 2013, 2016 or 2017 format, opens converted to the current format, in the file's units, and **Save** asks where to write, so the original file stays as it was. That includes a file a newer Vectorworks exported for one of those versions.

- **Vectorworks 2018 and 2019:** the drawing comes in whole, 2D and 3D, with its images, worksheets and textures. The data attached to objects (record fields, plug-in settings) comes in too; only wall and slab styles aren't read yet.

- **Vectorworks 2017:** the drawing comes in whole, 2D and 3D: lines, shapes, text, dimensions, dashed line types, groups, symbol definitions, plug-in objects as drawn, meshes, extrudes and solids, layers, sheets with their viewports, and classes.
- **Vectorworks 2016:** lines, polygons, polylines, symbols, plug-in objects as drawn, layers and classes, and extrudes and sweeps in 3D.
- **Vectorworks 2013:** its 2D only: lines, shapes, text, symbols, plug-in objects as drawn, layers, sheets and classes.
- **Vectorworks 2010:** its 2D only: lines, polygons, polylines, arcs, rectangles, text and groups, with their colours, line weights, dashed line styles and fonts, on their layers and classes. Arrowheads, symbols, sheet layers and text of several lines aren't read yet. This is checked on one drawing, against the preview picture Vectorworks saved in it. Files from Vectorworks 2009, 2011 and 2012 aren't read yet.
- **Vectorworks 2008:** as 2010: its 2D on its layers and classes, every line drawn solid. Symbols, plug-in objects and sheet layers aren't read yet. This is checked on eleven public drawings.

  Layers at different scales are laid out on the page, as Vectorworks lays them out: a 1:1000 plan and a 1:200 title block sit side by side on one sheet. The layers you are not working on are shown for reference and can't be picked or snapped to. Click a layer in the Layers list to work on it; the others then sit around it at their scales.
- **MiniCAD 7 (.mcd, 1997):** each layer at its scale, with its lines, arcs, polylines, rectangles (rounded ones with their corners), ovals, polygons, texts and placed symbols. Texts come in at one size, since their size and font aren't read yet.

**Limits:** images, worksheets, textures and the data attached to objects (record fields, plug-in settings) aren't read from the 2013, 2016 and 2017 formats. This is checked on four drawings exported for Vectorworks 2018 (each draws the same as the same drawing exported for 2022), two files saved by Vectorworks 2019, one drawing exported for Vectorworks 2017 (it draws the same as the same drawing exported for 2021, in every layer and in 3D), three files saved by Vectorworks 2016 and one saved by Vectorworks 2013. No file saved by Vectorworks 2014 or 2015 has been tested: one laid out as one of those formats opens the same way, and any other is refused with the year it was saved in and the reason. None of the 2016 files holds a rectangle, oval, arc, text, dimension or viewport, so in a 2016 file those are read as Vectorworks 2013 wrote them where the record fits that layout and left out where it doesn't. Files from before 2013 are refused with the year they were saved in. A file cut short, such as one only partly downloaded, is refused with a message saying so.

### When a file doesn't open

When a file won't open, a card over the drawing says why in a line and asks for the file. Give your email under **Email me when it opens**, then **Send file**: the file goes to the Rodeo team, and when a fix lands that opens it, you get an email. Everyone whose file failed the same way hears at once. Only the Rodeo team sees the file, and it's deleted after 90 days. A file too large to send can't go with it, but **Tell me** still puts you on the list. **Not now** closes the card; each file is asked about once on a device.

**File › Open Recent** lists the drawings opened or saved that way (the browser keeps their file handles, not the drawings). **File › Revert** reopens the saved file, in any format.

If opening or saving stops partway, try the command again. A save that fails leaves the file as it was and your changes unsaved, so keep the drawing open until a save goes through. When **Save** downloads a copy, changes you make while it is being written stay unsaved, and the next save includes them.

### Save As…, Save a Copy As… and Save All

**File › Save As…** (<kbd>⇧⌘S</kbd>) and **File › Save a Copy As…** offer every format Rodeo writes: Rodeo (`.rodeo`) first, then Vectorworks, template (`.sta`), DXF, PDF, SVG, EPS, EMF, IFC, SketchUp, Rhino 3DM, glTF, OBJ, FBX, Collada, STL, PLY, 3DS, USDZ, STEP and IGES. The drawing's own format comes first. The file type picked, or the name's extension, picks the format. A name typed with no extension, or with one Rodeo doesn't write, asks which **Format** to save in. Each format asks which version to write, as its **Export** command does, with the same options (PDF; STL; USD; STEP and IGES): Vectorworks 2026 down to 2008, AutoCAD Release 12 to 2018, Rhino 2 to 8 and so on, and the one version Rodeo writes where there is one (SketchUp 2017). **Save** over that file later writes the same version again. **Save As…** then works on the new file. **Save a Copy As…** writes the drawing as it stands, and the window goes on with its own file. Where the browser has no save dialog (Safari, Firefox), **Save As…** asks for a file name and a **Format**, then downloads the file.

**File › Save All** saves every open drawing with unsaved changes, asking where for one never saved.

### Rodeo files

A `.rodeo` file is Rodeo's own drawing file. It keeps the drawing and every file the drawing came from, unchanged. Open a SketchUp, Archicad, Rhino or any other file, or import one into a drawing (**File › Import** or a drop), save it as `.rodeo`, and nothing in that file is lost. If you haven't changed the drawing since the file came in, Rodeo can write that file back exactly as it was.

**File › New** makes a `.rodeo` file. **Save As…** offers Rodeo first.

**File › Export › Original Files…** gets a kept file back out, picked from a list when there are several.

A `.rodeo` file is a ZIP file, so anyone can open it with an unzip tool. The layout is in [The Rodeo file](../RODEO-FORMAT.md).

**Limits:** Vectorworks doesn't open `.rodeo` files. A drawing saved to Rodeo's cloud, and an autosaved copy, keep the drawing only, not the files it came from.

### Autosave

While a drawing has unsaved changes, a copy of it is kept in the browser every 5 minutes, one for each open drawing, those in background tabs too. When Rodeo starts after a crash or a closed tab, one Recover Drawing dialog lists the copies, newest first: tick the ones to open, and a recovered drawing opens with its changes unsaved: save it to keep them. **Edit › Preferences…** sets how often, or turns it off.

Each copy is offered at startup once. One you close the dialog on stays in **File › Recover Drawings…**, which lists every copy kept; tick **Delete the copy** (or **Delete the copies not opened**) to remove them instead. Saving or closing a drawing removes its copy, and a copy no one recovers is deleted after seven days. Another Rodeo window that is still open keeps its own copies.

**Limits:** in the browser, drawings over 150 MB are not copied, since writing one out takes as much memory again. The desktop app copies drawings of any size; see [The desktop app](#the-desktop-app).

### When Rodeo is updated

A page open while a new version of Rodeo comes out shows **Rodeo was updated** with a **Reload** button. Reloading brings back every open drawing in its tab, as you left it: unsaved changes, the layer you were on, the view, and the 3D view if it was showing. Close the notice with **×** to carry on and reload later; it comes back only for a newer version.

**Limits:** a drawing with unsaved changes over 150 MB, or a cloud drawing whose changes haven't reached the server, can't come back with its changes: Rodeo names it so you can save it first. A drawing from Google Drive or OneDrive comes back as a copy. If the browser asks again before Rodeo may read a file, an **Open Again** button reopens it.

### Restore a cloud version

**File › Version History** lists the saved versions of a cloud drawing. Choose **Restore** on an older version to make a new current version from it. Once the restore succeeds, everyone in the live session reloads that version.

If the restore is refused because there is no room on the owner's plan, or the server cannot save it, the current version and pending live edits stay intact. Make room or resolve the error before trying again.

## Your account

### What an account adds

Rodeo works without an account: opening, drawing, saving to your computer, importing and exporting need none. A free account adds drawings kept in the cloud that open on any device, a version history for each, share links and embeds, editing together with comments, and the AI agents, AI renders, cloud renders and voice commands (those are paid for as they are used). Files you open stay on your computer unless you save them to the cloud.

### Signing in

**Sign in** is the person in a circle at the end of the top bar, where your picture shows once you are signed in, and the start screen's free-account block has it too. In a [Work Like](workspace.md#work-like) layout without the top bar it is at the end of the menu bar or title bar, where those applications have theirs. Signing in for the first time makes the account; there is no password.

While you are not signed in, a thin orange bar runs along the very top of the window, in every layout: **Sign in to hide this bar** at its left, and the sponsor at its right. Signing in takes it away. It isn't shown on a phone or in an embedded drawing.

- **Continue with Google** signs in with a Google account.
- **Email me a sign-in link** sends a link that works once, for 15 minutes.

Signing in never costs you the drawing that is open. With a drawing open, Google's pages open in a small window of their own, and the editor signs in by itself when that window is done. An emailed link opens in a new tab, and the tab you asked from signs in too, as long as the link is opened in the same browser. Whatever asked you to sign in (saving to the cloud, sharing, an agent) then carries on. With no drawing open, the page goes to Google and comes back signed in.

### The offer to save to the cloud

When you are not signed in and have worked on a drawing for a while (a few changes, or a few minutes), a card over the foot of the drawing offers **Save to Cloud**. Taking it asks you to sign in and then saves the drawing, as **File › Save to Cloud…** does. **Not now** or its × puts the offer off for a week, and it shows at most once a visit.

**Limits:** the sign-in window needs pop-ups allowed for Rodeo; where the browser refuses it, the page goes to Google instead, and the browser asks before leaving a drawing with unsaved changes. A link opened in another browser, or in a private window, signs in there and not in the tab that asked.

## The desktop app

### Getting it

The desktop app is the whole editor in a window of its own, for macOS, Windows and Linux. It needs no browser and no account, and it works with the network off.

Downloads are on the project's releases page at [github.com/rodeobuild/rodeo/releases](https://github.com/rodeobuild/rodeo/releases). Look for the release titled "Rodeo desktop". Each installer has a `.sha256` checksum file to compare the download against, to check that it arrived whole.

- **Mac:** a `.dmg`, for Apple Silicon and Intel Macs alike.
- **Windows:** a setup `.exe`.
- **Linux:** a `.deb` and an AppImage.
- **Any browser:** `Rodeo-<version>-web.zip`, the same editor as a plain folder. Unzip it and serve the folder with any static file server.

The builds are not signed yet, so the first launch needs one step. On a Mac, open Rodeo, press **Done** on the warning, then go to **System Settings › Privacy & Security**, scroll down to **Security**, press **Open Anyway** and enter your password. The button is there for about an hour after you try to open it. On Windows, when SmartScreen stops the app, choose **More info**, then **Run anyway**.

### What works with no connection

With the network off, the app opens, edits and saves drawings in every format it reads and writes, shows them in 3D, renders them (Realistic, Path Traced and Render Image), runs scripts and imports every format the web editor imports. Python is inside the app, so Run Script needs no download.

Some features run on rodeo.build and need an account. Choose **Sign in** on the start screen or in the corner: your browser opens Rodeo's sign-in page, and the app is signed in when you come back to it. Signed in, the app has the agents, voice commands, your AI credit and your cloud drawings. Signed out, the app sends rodeo.build nothing.

Editing together, cloud renders and connected drives are not in the app, and AI credit and Rodeo Plus are bought on rodeo.build. **Help › Rodeo on the Web…** opens rodeo.build in your browser.

**File › Import › Import Site Context…** and the place search in Sun Study work when you are online. Without a connection they are greyed out with the reason "This needs an internet connection".

### Files in the app

**File › Open…** and **File › Save As…** use the system's own file dialogs. **Save** writes back to the same file, and no temporary copy is left beside it.

**File › Open Recent** and the start screen list recent files with the folder each one is in. The app keeps that list itself.

Double-click a file to open it in Rodeo, or choose **Open With › Rodeo**. Rodeo offers itself as an editor for every format it writes, and as a viewer for the rest of the formats it reads. It takes none of them over from another app.

A file opened this way gets a tab of its own, whatever is already open. Select several and they open one after another, a tab each. The parts of a model (an OBJ's `.mtl` and pictures, a glTF's `.bin`) go with it when they are selected with it. A file that is open already comes to the front.

Drop files on a drawing to bring them into it, or on the start screen to open them. Vectorworks, Rodeo, Archicad, Revit and Photoshop files always open in tabs of their own. Every export and download asks where to save the file.

### Previews in Finder

On a Mac with the desktop app installed, Finder shows the picture that a Revit, Vectorworks, FreeCAD or SketchUp file saved inside itself as the file's thumbnail. Neither the program that made the file nor Rodeo has to be open.

**Limits:** only that saved picture is shown, not the model. A file saved without one shows the generic icon, and so do SketchUp files from before 2021.

### Autosave in the app

The app keeps its autosave copies in a folder on the computer. They are streamed from the drawing, so a drawing of any size is copied, and the 150 MB limit of the browser does not apply. A drawing of 256 MB or more is copied at most every 15 minutes.

After a crash, the copy is offered when Rodeo next starts. A window out of sight for half a minute has its unsaved changes copied at once.

### Big drawings and memory

A Mac lets the window Rodeo runs in hold up to about 16 GB while it can be seen, and only about 4 GB once it has been hidden or covered for 8 minutes, however much memory the Mac has. Two or three big projects are more than that. So:

- When the window has been out of sight for 3 minutes, big drawings (files of 10 MB or more) in the tabs behind the front one go to sleep. Their tabs stay, with a moon. Click one and Rodeo opens the drawing from its file again, at the layer and view you left. Only a drawing with nothing changed since it opened sleeps: one you have edited stays awake.
- If Rodeo runs out of memory all the same, it restarts, says so, and puts your drawings back in their tabs. The one you were in opens again, unsaved changes come back from the autosave copies, and the others open when you click them.

### Updates

Nothing installs itself. **Help › Check for Updates…** looks for a newer version and offers it. Choose **Update** and Rodeo downloads it, showing how far it has got, and checks that it is a real Rodeo release. You can keep working meanwhile. When it is ready, **Restart Now** installs it and starts Rodeo again; if a drawing has unsaved changes it asks first, so save and press **Restart Now** again. Leave the notice alone and nothing changes: the update is dropped when you quit.

**Help › Check for Updates Automatically** is on by default. With it on, Rodeo makes one quiet check a week while you are online, and shows a notice with an **Update** button if a newer version is out. Close the notice with **×** and that version is not offered again; **Help › Check for Updates…** still finds it. Turn the check off and the app never contacts the network by itself. An older version keeps working.

Where the app can't replace itself, the update is offered as its download page instead. That is the case for a copy run straight from the disk image it came on (drag Rodeo to Applications first), and for a copy that was not installed with one of the installers.

**Limits:** versions before 0.3.0 can't update themselves: download 0.3.0 or newer once. On a Mac, updating an app that only an administrator may change asks for a password; on Linux, updating a copy installed from the `.deb` does too. Updating from inside the app is new on Windows and Linux and has been tried less than on the Mac. The builds are not signed yet, so the first launch needs the step under Getting it. Print saves a PDF to print from, and there is no print dialog. <kbd>⌘Q</kbd> and the window's close button ask about unsaved changes. Quitting from the Dock, logging out and a forced quit do not, and the autosave copy is offered at the next start, by default at most 5 minutes old. On a Mac the 3D view draws at up to 60 frames a second. A very large file can take more memory than macOS gives the app's page (less while the window has been out of sight a while): macOS then ends it, and the app starts again on the start screen and says what it was doing; drawings with unsaved changes come back as their autosave copies. The Windows and Linux builds are new and have been tested less than the Mac one. The first time the app reopens a recent file from Desktop, Documents or Downloads, macOS asks whether it may, and an unsigned build is asked again after each update.

## Sharing and embedding

### Editing together

A cloud drawing shared with editors is edited live: everyone's changes, and their agents', show as they are made. Changes to different things all stand, wherever they are in the drawing, so an agent can build while you move things elsewhere. Two people or agents adding classes, symbols or names at the same moment both keep theirs. A class both add under one name becomes one class holding what each put in it; a name both give to different things gets "(2)" on the later one.

Only two changes to the same thing at the same moment clash, such as two renames of one class: the later one is undone, with a message saying so.

If the connection drops or Rodeo is updated, keep drawing: your changes go out once it's back. If someone saved a version in the meantime, the drawing opens again from it, and your copy with the unsent changes is kept in **File › Recover Drawings…**.

Should a change from someone else fail to apply here, editing together stops with a message: keep a copy of your work and reopen the drawing. A version saved from outside the live session, such as by someone whose connection to it is blocked, is refused if someone edits the drawing live meanwhile; reopen the drawing to see their changes first. Otherwise it opens for everyone in the session, on the layer and view they were on, and the version before it is kept in **File › Version History** as after any save.

**Limits:** when a change of yours is made again because someone else's came first, Undo can't take it back, nor what you did before it. A Rodeo page open since before an update stops editing live and asks to be reloaded.

### Share links

**File › Share › People and Links…** on a cloud drawing you own or edit makes public view-only links. Anyone with the link sees the drawing in 2D and 3D in their browser without an account. With **Allow download** they can also download it, or **Edit a Copy** as a drawing of their own. Pasted into Slack, Discord, iMessage, X or LinkedIn, a link shows the drawing's name, who shared it and a picture of it. **Revoke** turns a link off at once.

### Previews

Each link has a still picture and, when its embed starts in 3D, a turning one. Rodeo makes them from what you see the first time a link's panel opens with the drawing open, or when you press **Make Preview**; **Update Preview** makes them again after the drawing changes, and the dialog says when it has.

### Embedding a drawing

Under a link, **Embed and preview** sets how an embed starts: in 2D or 3D, on a layer or sheet, fitted or from the view you see now, turning slowly, light or dark, and with full, minimal or no controls. Copy the **Embed** code (an iframe) into a web page, the **Web component** (`<rodeo-viewer>`, which sizes itself to the page), the **Viewer link** for Notion's /embed block, or **Markdown** (a picture that opens the drawing, for READMEs). An embed has 2D and 3D, Fit, Turn, Full screen and **Open in Rodeo**, and works on phones.

### Opening a file from a web address

`https://rodeo.build/?url=` followed by a file's address opens a public drawing in any format Rodeo reads, such as `https://rodeo.build/?url=https://github.com/you/house/blob/main/house.vwx`. `https://rodeo.build/?embed&url=…` shows it in an embed. Your browser fetches the file, not Rodeo's server, so the site must allow it, as raw files on GitHub do.

**Limits:** previews don't update by themselves when the drawing changes. An embed loads the whole editor, so its picture shows first and the drawing a few seconds later. In 2D an embed pans and zooms but doesn't select. WordPress needs a plug-in that allows Rodeo's embeds, and Notion and Medium show a link card until they list Rodeo as a provider. Files opened from an address must be under 300 MB, and nothing an embed changes is saved.

### Send a file

Go to `rodeo.build/send`, drop a file on the box, and you get a link. Whoever opens the link gets the file in their browser, and nobody needs an account. The link page shows the drawing's picture, its name and size, and when it is gone.

**Open** opens the drawing in Rodeo. **Open as** opens it with a Work Like look, such as Rhino or AutoCAD, so it comes up in the menus the person knows. **Download** saves the file as it was sent.

The sender keeps a manage key in the browser that made the send, so **Delete** on `/send` works from that browser. A signed-in sender also sees their sends in a list on `/send`.

**Limits:** only the kinds Rodeo opens can be sent. A guest's file is up to 100 MB and kept for 7 days; a free account's is up to 250 MB and kept for 30 days. Rodeo Plus sends up to the server's upload limit, kept for a year, and can add a password, a logo and a name to the link page, and see who opened the send. A link is hidden after three reports until the team looks at it.

## Tabs

Each drawing opened goes in a tab of its own, so you can work on several at once. A strip of tabs shows over the drawing, after the [Start tab](#the-start-screen), and each comes back to the front as it was left (layer, class, selection, view and undo). A dot on a tab means unsaved changes.

- The **+** at the end of the strip starts a new drawing, or opens one (**New Drawing**, **New from Template…**, **Open…**, **Open Recent**).
- A click brings a tab to the front; a middle-click closes it; <kbd>←</kbd> and <kbd>→</kbd> move between tabs once one has the focus.
- **File › Close** or a tab's × closes one, asking first about unsaved changes, and about an agent at work in it.
- **File › Close All** closes them all (Cancel on one stops there).
- **File › Quit Rodeo** (**Exit** on Windows and Linux) closes every drawing the same way and then the window. In a browser tab the browser may not let a page close itself: the tab then stays on the start screen.
- **Window › Drawings** lists them.
- In the desktop app, a moon on a tab means its drawing is asleep to save memory: a click opens it again (see [Big drawings and memory](#big-drawings-and-memory)).
- **Window › Show Document Tabs** hides the strip.
- **Window › Home Screen** brings [the Start tab's page](#the-start-screen) to the front, as a click on the Start tab does (a drawing's tab or <kbd>Esc</kbd> returns).

Each drawing has an agent of its own in the Agents panel, and they work at the same time: see [The Agents panel](workspace.md#the-agents-panel). A tab shows what its agent is doing: a spinner while it works, an amber pause when it is waiting for the tab to come to the front, and a spark when it finished while you were in another tab (red if it stopped with an error).

## New drawings and templates

### New

**File › New** (New drawing on the start screen) starts a blank drawing, "Untitled 1.rodeo": one design layer and the class None, in feet and inches where the browser's region measures in them and millimetres elsewhere (**File › Document Settings › Units** changes that). With **View › Work Like › Photoshop** on, the new drawing comes with a white canvas to paint on, as Photoshop's does (see [Work Like Photoshop](pictures.md#work-like-photoshop)).

Its lines, rectangles, polygons, polylines, arcs, text and groups are written from Rodeo's own records rather than copied from the drawing.

A new drawing is saved as a `.rodeo` file until you choose another format. Saved as a `.vwx`, it is a Vectorworks 2026 file: it starts from a blank drawing Vectorworks saved itself (from the public [Vectorworks Rosetta](https://github.com/lkraider/vwx-rosetta) set, Apache-2.0), with every record a 2026 file has. A `.vwx` saved from a new drawing before 5 December 2026 named no Vectorworks version and lacked some of those records, and Vectorworks 2026 may refuse it. Saved again from Rodeo it names its version, but only a new drawing has the records: if Vectorworks still refuses it, copy its objects into a new drawing and save that. **Limits:** Vectorworks doesn't open `.rodeo` files. A new drawing's `.vwx` has been checked against Vectorworks' own 2026 files, header and records, but not yet opened in Vectorworks 2026 itself.

### New from Template…

**File › New from Template…** opens a Vectorworks template (`.sta`, or any `.vwx`) as a new drawing in the same way, leaving the template as it was. **Save** asks where the new drawing goes. Another kind of file is taken as **File › Open** takes it: a DWG, DXF, PDF or picture starts a new drawing, and a file Rodeo can't read is refused by its own name.

### Save as Template…

**File › Save as Template…** writes the drawing as a `.sta` for that (**New from Template…**), while the window goes on working on its own file.

## Units and file information

### Units

**File › Document Settings › Units…** sets the length unit, from millimetres to miles or feet and inches, with its area and volume units. Nothing moves: lengths show and are typed in the new unit.

### File Info

**File › File Info…** lists the open file's name, size and format (such as Rhino 3DM (.3dm)), its units and what it holds. For a `.vwx` or `.sta` it also lists the Vectorworks versions and build the file names.

## The Gallery

### Publish to Gallery…

**File › Share › Publish to Gallery…** puts a cloud drawing in the public gallery at [rodeo.build/gallery](https://rodeo.build/gallery). Only the drawing's owner can publish it; a drawing that isn't in the cloud asks to be saved there first.

Give it a title, a description, up to six tags and the name to credit, choose a licence (CC BY 4.0 unless you choose CC BY-SA 4.0, CC BY-NC 4.0 or CC0) and a cover: the drawing, or the 3D view as it is on screen.

The gallery shows a snapshot of the version you publish, saved first if it has unsaved changes. Later changes stay private until you open the dialog again and choose **Publish This Version**. The same dialog changes the details, replaces the cover or unpublishes it.

Everything in the published version is public, hidden layers and classes too. Earlier versions, comments and the people you share the drawing with stay private.

### Browsing and forking

Anyone can browse the gallery without an account: search, pick a tag, and sort by Trending, Newest or Most forked. A drawing's page has a viewer (**Look round**), **Open in Rodeo** and **Download .vwx**.

**Fork** copies the drawing into your cloud drawings (signing in first if needed) and opens it. The original doesn't change. Your copy keeps its credit: the top bar shows **Fork of** and the original's title, and its credit and licence on hover. If you publish your fork, it can only use a licence the original's allows, and it shows in the original's remixes.

### Unpublishing and reporting

Unpublish from the dialog or the drawing's gallery page. Its page goes at once; forks people have already made stay theirs, with their credit. Deleting the drawing or your account unpublishes it too.

**Report this drawing** on a gallery page sends it to Rodeo's admins. A drawing that several people report is taken out of the gallery until an admin looks.

**Limits:** drawings over 100 MB can't be published. Forks count towards your plan's drawings and storage. Only the owner is credited, not others who edited the drawing.
