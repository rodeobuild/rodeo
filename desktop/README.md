# Rodeo desktop

The whole editor as an app for macOS, Windows and Linux: one installer, no browser, no account, no server. With the network off it opens, edits and saves `.rodeo` and `.vwx` files, shows them in 3D, renders, runs scripts and imports every format the web editor does. Nothing in it checks a licence, phones home or can be switched off from outside; a newer version is offered, never required.

The app is the web build (`web/dist`) in a native window, plus a small shell that does what a page cannot: read and write files where they are, keep recovery copies on disk, list recent files, and take the files the system hands over.

## How it is put together

- `web/src/platform/shell.ts` is the whole page-to-shell API: 29 commands and 4 events, defined there and nowhere else. A browser has no shell, and the editor then works exactly as it always has.
- `web/src/app/shellFiles.ts` makes the shell's files look like the browser's own `File` and `FileSystemFileHandle`, so the editor's streaming open and save run unchanged on top of native reads by byte range and chunked writes. A file whose reader takes slices (`.vwx`, `.sta`, `.rodeo`, Archicad's `.pln`/`.pla`/`.tpl`, `.dxf`) stays on disk and is never held whole; a worker reads one through the page (`web/src/app/rangePort.ts`), since posted to a worker the page's `File` would arrive empty. Any other file is read into memory once.
- When macOS ends the page (WebKit checks a page's memory every 30 seconds and ends it past 4 GB once it has been out of sight for 8 minutes or was never shown, and past 16 GB while in view, 8 GB on a Mac with 16 GB or less), the shell loads it again in place of Tauri's own reload and answers `page_stopped` once, so the page says why it is back at the start in one line naming the job it was doing; files handed over meanwhile wait for the new page (one handed over in the few milliseconds before WebKit says the page is gone still goes to the old one), and saves the old one left unfinished are thrown away.
- `desktop/src-tauri` is the shell, in Rust on Tauri 2. It implements those commands and nothing else. Another shell (or another backend of this one) is a second implementation of the same list; nothing in the editor changes.
- `desktop/scripts/stage.mjs` copies the web build into `desktop/app`, without source maps or the web-only pages, and adds Python's runtime (Pyodide) from `web/node_modules`, so Run Script never fetches it.

What the page can and cannot do:

- It never gets a path. A file is an id the shell made up when the user chose the file (a dialog, a drop, a double click, the recent list); the shell keeps the path.
- It can call the 29 commands and no others: no Tauri plug-in is open to it (the dialogs and the updater are called from Rust), and `capabilities/default.json` lists exactly those commands.
- It never gets the kept sign-in. The shell holds the long-lived token and hands the page a one-hour one when it asks (`auth_token`); see "Signing in" below.
- The window loads the app's own pages only. Links go to the system's browser (`https:` and `mailto:` only); new windows and downloads are refused.
- The content policy lets scripts come from the app alone. `'unsafe-eval'` is allowed because the STEP/IGES mesher's glue code builds functions from strings; nothing from the network can reach it.

## Building it

```bash
cd web && npm ci && npm run build
```

```bash
cd desktop && npm ci && npm run build
```

The installers land in `desktop/src-tauri/target/release/bundle/`. Rust (stable) and, on Linux, the WebKitGTK 4.1 development packages are needed; the release workflow (`.github/workflows/desktop-release.yml`) lists them. A release is a `desktop-v<version>` tag: the workflow builds all three systems and attaches the installers, their checksums and the plain web build (a folder any static file server can serve to any browser) to a GitHub Release. Builds are unsigned until the certificates in [SIGNING.md](SIGNING.md) exist.

## Quick Look (macOS)

Two app extensions in `quicklook/` show, in Finder, the picture a CAD file saved inside itself: a thumbnail, and the picture at its own size for Space-bar. The picture is found without opening the file in a program: Revit's `RevitPreview4.0` stream, Vectorworks' drawing JPEG (the first JPEG of at least 512 pixels near the start of the decompressed record stream, a rule tested on 402 private files, not on a documented record), FreeCAD's `thumbnails/Thumbnail.png`, and the VFF thumbnail of a SketchUp 2021-or-later file. `quicklook/EmbeddedPreview.swift` does the finding, in pure Foundation, and `quicklook/probe.swift` is a command-line tool built from it (`quicklook/build/probe file…`).

`sh desktop/scripts/quicklook.sh` builds both `.appex` bundles and the probe into `quicklook/build/`, universal, signed with `APPLE_SIGNING_IDENTITY` or ad-hoc. `npm run build:mac` runs the script and then builds the app with `src-tauri/tauri.quicklook.conf.json`, which copies the two bundles into `Rodeo.app/Contents/PlugIns`; `src-tauri/Info.plist` declares the file types they route on. A plain `npm run build` leaves the extensions out, so it still works on a Mac that never ran the script. Releases build them in the macOS job, and carry on without them if that step fails. The Space-bar preview is built but has not been seen working yet: only the thumbnail was checked, through `QLThumbnailGenerator` with a stand-in app. Not built: Windows (no Explorer previews), and the formats without a picture finder yet (DWG, 3DM, Archicad, Blender, SketchUp before 2021): they keep the generic icon.

## Signing in

The app works with no account and, signed out, asks rodeo.build nothing. Signing in turns on what runs on the server: the agents, voice commands and the account's AI credit.

- The server is an OAuth 2.1 server already (`server/src/oauth`, made for MCP). The apps are its built-in client `rodeo-app`: public, PKCE, redirects `http://127.0.0.1:<any port>/signed-in` (desktop) and `build.rodeo.app:/signed-in` (phones and tablets), resource `<origin>/api`, scope `account`. A token signs in on `/api/*` only, never on the sign-in pages, and never with an admin's powers.
- **Desktop:** `auth_sign_in` opens Rodeo's sign-in page in the system's browser and waits on a loopback listener for the answer (`src-tauri/src/auth.rs`). **iPhone and iPad:** the system's sign-in sheet (`ASWebAuthenticationSession`, in the Swift plugin), which hands the answer straight back to the app.
- The shell trades the answer for tokens and keeps the refresh token: in the Keychain on iOS, in a file only the user can read (`account.json` in the app's data folder) elsewhere. The page asks for an access token (`auth_token`) and `web/src/platform/shellNet.ts` sends the editor's `/api/…` requests to the server with it. With nobody signed in those requests stay inside the app and fail as they always have.
- On iOS the sign-in page offers email only (`signin=email`): an app with other companies' sign-in buttons must also offer Sign in with Apple. The email carries a six-digit code beside its link, because a link opened from Mail lands in Safari, which shares no session with the sign-in sheet; the code is typed into the sheet.
- The server answers the apps' origins (`APP_ORIGINS`: `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`) with CORS and no credentials: they send a token, never the cookie.
- Signed in, the app still leaves out what needs more than a token or what an app may not do: editing together, cloud renders, connected drives, donations, and buying anything. Credit and Rodeo Plus are bought on the web; the phone and tablet apps do not mention where (`sellsHere()` in `web/src/features/account/credit.ts`), the desktop app opens the browser.

Checked: the desktop flow end to end against a local server through the test seam (`RODEO_SERVER` and `RODEO_SIGN_IN_FILE`, both only in `testhook` builds): the sign-in page, the emailed code, consent, the loopback answer, `/api/me` as that account, sign-out. On the iPad Simulator by hand: the sheet, the code, consent, back in the app signed in, still signed in after a restart, an agent's answer streamed into the Agents panel, a spoken command recorded, turned into text by the server and answered.

## iPhone and iPad

The same shell is the iPhone and iPad app (Tauri 2's iOS target): the same web build, the same commands of `shell.ts`. What only a computer has (a window to size and close, a menu bar, a second launch, replacing itself with a newer version) is marked `desktop` in the Rust and left out; the two update commands answer "unsupported" and `shell_info` says `os: "ios"`. The page knows it is on a phone or tablet before its first script runs (`inMobileShell()` in `shell.ts`).

Files work as iOS wants them to, behind the same commands (`src-tauri/src/ios.rs`, and Rodeo's own Swift in `src-tauri/native/`, a Tauri plugin the page is granted none of):

- **Open** is the system's file picker. A file is opened where it is (iCloud Drive, On My iPad, another app's storage), not copied in, with the grant that lets the app read and write it. Any file can be picked: the system knows few CAD formats by type, and the editor says what it can't open.
- **Save** over a file the user picked puts the bytes together in the app's own temp folder, then puts them in the file's place through the system (a coordinated write, so iCloud Drive hears of it).
- **Save As** has no dialog to ask a place first. The editor asks the name and format, the file is written in the app's own folder, and the system's "Save to Files" sheet moves it where the user says; the file's id then names it there, so the next Save goes back to it. Putting the sheet away is a cancel ("cancelled" from `write_end`), and says nothing.
- **Exports** (`file_pick_save` with `share`) go to the share sheet: Save to Files, AirDrop, Mail, another app.
- **Recent files** are found again in a later run through bookmarks kept beside the recent list (`bookmarks.json`): a path alone reaches nothing after a restart, and the app's own folder moves with every update.
- The app's Documents folder shows in Files as "On My iPad › Rodeo" (`Info.ios.plist`).

Running it, on a Mac with Xcode and the Rust targets `aarch64-apple-ios` and `aarch64-apple-ios-sim` (rustup's `cargo` must come before any other on the `PATH`):

```sh
cd web && npm run build && cd ../desktop && npm run stage
npm run ios:init                  # once: writes the Xcode project to src-tauri/gen/apple (not kept in git)
npm run ios -- "iPad Pro 11-inch (M5)"
```

`npm run ios` is `tauri ios dev`: a dev build that loads the editor from `desktop/app` through `scripts/serve-app.mjs` on this Mac in place of files built into the app (the command starts that server; run without a terminal it ends once the app is up and can leave the server running). The app is then small and quick to build, and a new `npm run stage` shows at the next launch with no native build. A build with the editor inside it (`tauri ios build`) is what a release is; in a debug build its Rust library alone was 1.3 GB (the web files, uncompressed, more than once), and a release build is 138 MB (see "Not checked" below).

`npm run ios:test` adds the test bridge (`testhook`). The Simulator shares the Mac's loopback, so the bridge of "Testing it" below drives the app there too:

```sh
SIMCTL_CHILD_RODEO_TEST_PORT=17456 xcrun simctl launch --terminate-running-process <device> build.rodeo.app
curl -X POST --data-binary 'return document.title' http://127.0.0.1:17456/eval
```

Checked in the iPad Simulator (iPadOS 26.4): the editor starts, draws by touch, shows 3D; a file opens from the picker and saves back to itself; Save As through "Save to Files", then Save again to the file there; an export to the share sheet; the recent list and a recent file after a restart; a `.rodeo` tapped in the Files app opens in Rodeo; signing in, the agents and voice commands ("Signing in" above); on an upright tablet the palettes are one drawer that slides in from the side (`web/src/app/dock.ts`, `web/src/features/touch`).

Not checked, or not there yet:

- **A real device.** The Simulator does not hold an app to its sandbox, so the grants (security-scoped access, bookmarks) ran but were never needed. They must be tried on an iPad before anything else is believed.
- **Memory.** An iPhone's or iPad's page is ended far sooner than a Mac's; nothing was measured.
- A file handed over by another app's share sheet, the other formats tapped in Files (`.rodeo` is Rodeo's own type and Rodeo offers itself for any file, `tauri.ios.conf.json`; untried), iCloud Drive, another app's storage, a file changed elsewhere while open.
- A signed release build on a device. An unsigned one for the Simulator was made on 20 December 2026 (`npx tauri ios build --target aarch64-sim --no-sign`, after `npm run stage`): the app is 138 MB with the editor inside it (the 405 MB of staged files are compressed into the library), starts in the iPad Simulator in about three seconds, opens a new drawing and shows the plan and the 3D view. The build leaves about 5.5 GB in `src-tauri/target`, and its last step (the library, with the editor's files in it) takes several minutes. Not yet measured: start-up time and memory on a real iPhone or iPad.
- Signing, an App Store record, review: see "Publishing to the stores".

## Publishing to the stores

What is in the repository for it, and what each store will ask.

**In place**

- One identifier for both apps, `build.rodeo.app` (`tauri.ios.conf.json`, `tauri.android.conf.json`). It is a placeholder until the first upload, and permanent after it.
- iOS: the privacy manifest (`src-tauri/ios/PrivacyInfo.xcprivacy`: no tracking, what a signed-in account's use collects, the two system calls Apple asks a reason for), copied into the Xcode project with the icons by `scripts/ios-prepare.mjs`; `ITSAppUsesNonExemptEncryption` is false (only the system's TLS); the microphone's words; document types (Rodeo drawings as their owner, any file as an alternate); no purchases and no pointers to any; no self-update (`update_mobile.rs`); email-only sign-in.
- Accounts can be deleted from inside the app (the account button › Account… › Delete Account…), which both stores require of an app that makes accounts.
- A sign-in for the stores' reviewers, who cannot read a mailbox: with `STORE_REVIEW_EMAIL` and `STORE_REVIEW_CODE` (six digits) set on the server, a code asked for that address is that code and no mail is sent (`server/src/auth.ts`; tries, limits and single use as for any code).
- Sun Study's "Use My Location" is left out of the phone and tablet apps: they declare no location permission.

**What the listings must say about data** (the same answers for App Store privacy and Play's data safety form)

- [store/listing/privacy-answers.md](store/listing/privacy-answers.md) is the list, row by row, with the two stores' forms filled in from it; the iOS privacy manifest declares the same types. Change the three together.
- In short: signed out, nothing goes to Rodeo's server (a place search, Site Context and a plug-in still reach the hosts they name). Signed in: the account's email and name; what an agent, voice command or AI render is asked to work on, passed to the model provider and not kept; drawings saved to the account; error reports and visits kept with the account's id (30 and 400 days); feedback when it is sent. None of it is used to follow people across apps, and none is sold.
- A public privacy policy address is needed by both stores, and Play asks for an address where an account's deletion can be asked for.

**The listings themselves** are in [store/](store/README.md): the text for both stores, the pictures (the editor's own screens, captured at each device's size and framed by `store/tools/compose.cjs`), and how to make them again.

**Still to do, each needing the owner**

- Apple: an App ID and a distribution certificate under the team that will own the app, `tauri ios build` with that team, an App Store Connect record, screenshots (iPhone 6.9", iPad 13"), an age rating, a review note saying how to sign in (a test account that receives the emailed code).
- Google: an upload keystore, a Play Console app, an `.aab` from `tauri android build`, the data safety form, a content rating, screenshots. Play asks new personal accounts for a closed test with 12 testers for 14 days before production.
- Both: a decision on selling credit or Rodeo Plus inside the apps (it would have to be each store's own purchase); a look at the licence, since the App Store's terms and the AGPL need the copyright holders' say-so.
- A run on a real iPhone, iPad and Android device: the simulators do not hold an app to its sandbox.

## Android

The same shell on Android (`src-tauri/src/android.rs`, and Rodeo's own Kotlin in `src-tauri/native/android/`, the same plugin crate as iOS). Files differ because Android has no paths for what the user picks, only content addresses with a grant the system keeps:

- **Open** is the system's document picker. Each document is copied into the app's cache, and the copy is what the editor works on; the copy's place is the file's id.
- **Save** puts the new bytes in the copy, then writes the document from it through its descriptor. A document changed by another app since it was copied is not written ("changed"); one that cannot be written keeps the copy, and the error says why.
- **Save As** makes the document through "Create document", then writes it as above. **Exports** go to the share sheet through the app's FileProvider (`cache-path`).
- **Recent files** keep the document's address (`documents.json`) and copy it in again when it is opened, or when its copy is gone.
- **Sign-in** opens the browser; the browser returns to `build.rodeo.app:/signed-in`, which the app's intent filter hands back to the kept call. The refresh token stays in `account.json`, as on the desktop, with backups off (`allowBackup="false"`).

Running it, with the Android SDK, NDK and Java installed:

```sh
cd desktop && npm run android:init     # once: writes the project to src-tauri/gen/android (not kept in git)
npm run android -- "Pixel_8_Pro_API_VanillaIceCream"
```

`npm run android:init` runs `scripts/android-prepare.mjs` after `tauri android init`: launcher icons from `src-tauri/icons/android`, the intent filters, the microphone permissions and the backup flag. `npm run android:test` adds the test bridge, which listens on port 17458 on the device (`adb forward tcp:17458 tcp:17458`) and talks to a Rodeo server on the machine at 127.0.0.1:8091 (`adb reverse tcp:8091 tcp:8091`). A ship build contains none of it.

Checked in the emulator (a Pixel 8 Pro image, 19 December 2026), through the test bridge and the system's own screens: the app starts and a new drawing opens; the picker opens an IFC; Save As makes a `.rodeo` in Downloads with its bytes, Save writes it again after a change, and after the app is stopped and started the file is under Recent and opens; an export shows the share sheet; the microphone records once allowed. Sign-in was not checked there: the emulator's browser stops at its first-run screen.

Two things Android does differently, which cost a save each until found:

- Tauri's Android bridge carries a command's bytes as JSON, not raw: `write_chunk` takes them as base64 there (`init.js`, `files.rs`).
- `std::io::copy` from the copy to the document (both on the shared storage) never returned: the document is written with a plain read and write loop (`android.rs`).

A release build was made on 20 December 2026 (`npx tauri android build --apk --target aarch64`): 139 MB, unsigned, asking for the network and the microphone and nothing else; it was not run. `scripts/android-prepare.mjs` gives the release Google Play's upload key when its settings are on the machine (`~/.config/rodeo/android/keystore.properties`, or the file `RODEO_ANDROID_KEYSTORE` names: `storeFile`, `storePassword`, `keyAlias`, `keyPassword`).

Not yet checked on a real device: the emulator's picker and browser stand in for the system's; the share sheet's completion is not known (the chooser is shown, and the export counts as sent); documents from providers that cannot persist a grant last only while the app runs; a write that fails part way through a provider's truncation (`wt`) can leave the document empty, while the copy keeps the work.

## Updating itself

An installed copy can replace itself with a newer release (`src-tauri/src/update.rs`, on Tauri's updater plug-in):

- The page learns that a newer release exists from GitHub's releases list, and offers it. Nothing is downloaded until the user chooses **Update**.
- The page then names the release by its version, and nothing else. The shell reads that release's `latest.json`, downloads the file for this system, and keeps it only if its signature was made with the update key (its public half is in `tauri.conf.json`) for that same version, and the version is newer than the one running.
- **Restart Now** asks about unsaved changes as closing does, installs the file and starts the app again. On macOS the app bundle is swapped for the new one (the system asks for a password when the app is somewhere only an administrator may write), on Windows the setup program runs over the installed copy, on Linux the AppImage is replaced or the `.deb` installed.
- A copy that can't replace itself is pointed at the download page: one run straight from the disk image, one macOS runs from a read-only place of its own because it was never moved out of Downloads, an AppImage that doesn't know its own file, or a build that is none of the installers.

The release workflow signs the update files and writes `latest.json` when the update key is in the repository's secrets; see [SIGNING.md](SIGNING.md). A local `npm run build` makes no update files and needs no key.

## Testing it

There is no WebDriver for the Mac's WKWebView, which is what the app runs in on macOS. So a test build carries its own bridge, compiled in only with `--features testhook` (a normal build has none of it, and `strings` on the binary shows so): a loopback port that runs a script in the page and returns its result, hands the app a file as a double click does, and asks it to close or quit. Chrome and the Electron comparison are driven through Playwright, and all three run the same in-page scripts.

```bash
cd desktop && npm run build:test
```

```bash
node test/gates.mjs tauri --work /tmp/rodeo-gates --demo /tmp/rodeo-gates/demo.vwx --archicad /tmp/rodeo-gates/house.pla
```

- `test/gates.mjs` runs the gates below against the real app. Give it drawings from a folder the app may read without asking: macOS asks before an app reads Desktop, Documents or Downloads, and a test cannot answer.
- `test/measure.mjs` measures one run: memory across all of the app's processes at each stage, time to open, frame rate.
- `test/mem.py` is how memory is counted: `phys_footprint` (Activity Monitor's Memory column) summed over every process macOS holds the app responsible for, which is what catches WebKit's helper processes.
- The test build has its own identifier (`build.rodeo.desktop.test`), so its settings and recovery copies are apart from the real app's. Its window floats above others and never takes the keyboard, because a covered WebKit view draws nothing.
- `test/update.mjs` runs an update for real on a Mac: an old copy of the test build refuses releases that are not what they say, then downloads a newer one, installs it over itself and starts again. Its head says how to make the two builds.
- `web/scripts/shell-check/opens.cjs` checks what becomes of files the shell hands the page, opened or dropped, one or several, through a stand-in shell and a dev editor. The shell marks a file let go over the window `dropped`; the page brings it into the drawing there, and opens any other as a drawing of its own.
- Unit checks: `cargo test` in `src-tauri`, and in `web/`: `npx tsx src/app/shellFiles.check.ts`, `src/app/openGroups.check.ts`, `src/app/recoveryShell.check.ts`, `src/platform/shell.check.ts`, `src/features/desktop/update.check.ts`.

Not automated: real keystrokes (⌘Q, ⌘S, ⌘Z, ⌘C/⌘V in a text field), the native Open and Save dialogs, a double click in the Finder, a drop on the window, and anything on Windows or Linux. Try those by hand before a release.

## Which shell, and why

Tauri was the first choice, to be used on every system where it passes every gate. Measured on a MacBook Pro (M3 Max, 36 GB, macOS 26.4, 120 Hz display), 22 November 2026: Tauri 2.12 (system WKWebView), Electron 45.4 (Chromium 156) and a Chrome 157 tab with a fresh profile, all on the same web build, window 1440 × 900 at 2×.

### Memory

Megabytes across all of the app's processes, lowest and highest of two runs each. "Dover Dam" is Vectorworks' public demo project (314 MB); the largest drawing is a private 1.6 GB file.

| | Chrome tab | Electron | Tauri |
|---|---|---|---|
| **Nothing open** (the start screen) | 442–462 | 248–255 | 250 |
| **Blank drawing**, idle | 495–528 | 383–386 | 236–237 |
| Blank, 3D shown | 745–749 | 584–614 | 403–404 |
| Blank, after orbiting | 916–939 | 744–831 | 513–528 |
| Blank, Path Traced (settled / peak) | 3024–3100 / 3592–3709 | 2894–2985 / 3542–3634 | 2964–3013 / 4655–4745 |
| **Dover Dam**, idle | 1570–1986 | 1342–1410 | 2262–2442 |
| Dover Dam, 3D shown | 3003–3086 | 2798–2954 | 3354–3664 |
| Dover Dam, after orbiting | 2840–3138 | 3419–4401 | 2779–3015 |
| Dover Dam, Realistic | 3647–4084 | 4122–5058 | 3640–3650 |
| Dover Dam, Path Traced (settled / peak) | 8870–9723 / 9558–10468 | 9805–11714 / 10040–11745 | 8909–9032 / 12703–12994 |
| **Largest drawing**, idle | 1356–1396 | 1208–1611 | 1007–1036 |
| Largest, 3D shown | 6662–6756 | 6286–6697 | 4173–4346 |
| Largest, after orbiting | 7576–7638 | 7601–8452 | 5502–7334 |
| Largest, Path Traced (settled / peak) | 10390–10725 / 10693–10865 | 9497–10861 / 10741–10905 | 8263–19036 / 9436–19173 |

| | Chrome tab | Electron | Tauri |
|---|---|---|---|
| Dover Dam: time to open | 1.7–2.3 s | 2.7–3.2 s | 1.3–1.5 s |
| Largest drawing: time to open | 6.3–6.4 s | 3.4–4.0 s | 2.4–2.5 s |
| Largest drawing: time to build 3D | 8.5–10.4 s | 8.8–10.7 s | 8.0–8.2 s |
| Blank: frames a second, orbiting | 119–120 | 119–120 | 60 |
| Dover Dam: frames a second, orbiting | 95 | 92–98 | 48–52 |
| Largest drawing: frames a second, orbiting | 73–76 | 63–72 | 38–48 |
| The app on disk | – | 253 MB of Electron, plus the editor's 178 MB | 64 MB with the editor inside (a 62.5 MB `.dmg`) |

What the numbers say, plainly:

- **With little open, Tauri is lighter:** about 150 MB less than Electron and 270 MB less than a Chrome tab with a blank drawing. At the start screen Tauri and Electron are level.
- **With a big drawing open, the shell stops mattering.** The drawing and its 3D model are gigabytes; the shell is a few hundred megabytes of that. Tauri is the lightest with the largest drawing open in 2D (about 1.0 GB against 1.4 in Chrome: the done-when bar) and in 3D, but the *heaviest* with Dover Dam open in 2D (2.3–2.4 GB against 1.3–2.0), and its Path Traced peaks are higher than Chromium's (12.7–13 GB on Dover Dam against 9.6–11.7; one run on the largest drawing peaked at 19 GB). WebKit keeps more memory around than Chromium does for the same page; it is not a smaller engine once it is busy.
- **Tauri opens big files fastest.** Reading by range through the shell beats Chrome's own file slicing: 2.4 s against 6.3 s for the largest drawing.
- **WebKit draws at 60 frames a second at most.** On this 120 Hz display Chromium ran Dover Dam at 92–98 and WebKit at 48–52, with some frames missed. On a 60 Hz display the two are level. Turning the resolution down did not change WebKit's rate, so it is the cap and frame pacing, not the GPU.
- **The real lever on memory is the editor, not the shell:** path tracing costs 3 GB on a blank drawing in every shell, and the largest drawing's 3D model costs 5 GB in every shell.

### The gates on macOS (Tauri)

| Gate | Result |
|---|---|
| 3D is correct, at a comparable frame rate | The picture matches Chromium's (same triangles, same colours sampled). The rate is capped at 60 a second: 48–52 against 92–98 on a 120 Hz display, level on a 60 Hz one. **Passed with that caveat.** |
| Realistic and Path Traced render, WebGL and WebGPU | Passed: Realistic draws; Path Traced reached "34 of 256 samples" on WebGL and "20 of 256 samples · WebGPU" within the check's time. |
| The largest sample opens | Passed, in 2.2–2.5 s, and draws in 3D. In the first five runs WebKit's web process died once while orbiting it in 3D (at about 5.9 GB; cause not found, not seen again in four runs). |
| Pyodide runs | Passed: Run Script starts Python from the app's own copy in about a second and draws objects. WebKit has no JSPI, so scripted dialogs that wait for an answer (`StrDialog`, `YNDialog`) raise, as they do in Safari. |
| The wasm importers run | Passed: a DWG (own reader), a Revit project (rvt-rs, 387k objects) and a SolidWorks part (cadmpeg, then the STEP mesher). |
| Workers, and cross-origin isolation where needed | Passed: module and blob workers run. Nothing in the editor needs cross-origin isolation or shared memory. |
| Save writes back to the same file | Passed: open, change, Save, start again, and the change is in the file; no temporary file left beside it. |
| Nothing is reached on the network | Passed: over the whole run the app's processes opened no socket to another machine and the page asked for no outside address. (The one thing the app asks the network for by itself is whether a newer version is out, 20 seconds after starting, at most weekly, and only when Help › Check for Updates Automatically is on; the check turns that off. A newer version is downloaded only when the user chooses Update.) |

Kept on disk after a kill (`kill -9` with unsaved changes), the recovery copy is offered at the next start and opens.

### The decision

- **macOS: Tauri.** It passes every gate, with the frame-rate caveat above. If 60 frames a second on a 120 Hz display is not good enough, the choice is a bundled Chromium; see the next section.
- **Windows: Tauri.** Its webview there is WebView2, which is Chromium, the engine Rodeo is tested in, so the gates are expected to pass. **Not run:** there was no Windows machine. The installer carries the WebView2 installer inside it (`offlineInstaller`), so it installs with the network off.
- **Linux: Tauri for now, unproven.** Its webview there is WebKitGTK, which has no WebGPU and a slower WebGL than WKWebView. **Not run:** there was no Linux machine. CI builds a `.deb` and an AppImage; they are not to be called supported until `test/gates.mjs` passes on a Linux desktop with a GPU.

### If Tauri fails a gate on a system: what was checked

- **Tauri's CEF backend** (Chromium inside the same shell): only in the Tauri 3.0 alpha (`tauri-runtime-cef` 3.0.0-alpha.7, 6 November 2026). Tauri's own guide says "Keep production apps on 2.x" and that the runtime's API "may still change". Open Linux bugs on that date include keyboard input lost at start or after switching windows, an idle main thread at 100% CPU, WebGPU limited to a software renderer, and AppImage bundling failing. Not stable enough for an installer that has to last. Worth another look when Tauri 3 is stable, since it would keep one shell everywhere.
- **Electrobun with bundled CEF:** 2.0.7 is its stable line (20 November 2026), with macOS 14+, Windows 11+ and Ubuntu 24.04+ as its supported systems and a Bun main process. It still needs WebKitGTK's packages on Linux, and its compatibility notes were not reachable. Too young to stake ten years on.
- **Deno's `deno desktop`** with `--backend cef`: marked experimental in Deno 2.9.
- **Electron:** the fallback that works today. It measured the same as Chrome above, minus about 100–200 MB. The shell API has one implementation to write for it (the comparison spike that was measured here loads the same web build from a locked-down `app://` scheme with no Node in the page).

### Ten years

The bar is that an installer kept today still opens, edits and saves a drawing in ten years with the network off. What that rests on, and what guards it:

- The app holds everything it runs: the editor, the twelve wasm readers, Python, the denoiser's weights, the materials. Nothing is fetched, checked or licensed at run time.
- On macOS and Windows the engine is the system's (WKWebView, WebView2). It will be a newer engine in ten years. The web platform keeps old pages working far more reliably than operating systems keep old binaries working, but it is a moving part this app does not control.
- So every release also carries the web build as a plain folder (`Rodeo-<version>-web.zip`). Unzipped and served by any static file server, it is the same editor in whatever browser exists then, with nothing to install.
- And the shell is replaceable: a different engine is a second implementation of 24 commands.

## Known limits

- ⌘Q and the window's close button ask about unsaved changes. Dock › Quit, logging out and a forced quit do not: the copy autosave kept is offered at the next start (by default at most 5 minutes old).
- Online features need a sign-in ("Signing in"). Signed in, the app has the agents, voice commands, AI credit and cloud drawings (saving one to the cloud was tried on the iPad Simulator; opening, versions, share links, Publish and the gallery go through the same requests and were not tried). Not in the app: editing together, cloud renders, connected drives, signing in with another company's button, and buying credit or a plan. Site Context and Sun Study's place search talk to OpenStreetMap directly and work when online.
- Print saves a PDF to print from; there is no print dialog.
- The first time the app reopens a recent file from Desktop, Documents or Downloads, macOS asks whether it may. An unsigned build is asked again after each update.
- An update is held in memory from its download until the restart: about 150 MB on macOS and Linux, about 365 MB on Windows, whose setup program carries the WebView2 installer.
- Updating from inside the app has been run on macOS only. The Windows and Linux paths are Tauri's own and are built by the release workflow, but nobody has run them yet.
- Unsigned builds: see [SIGNING.md](SIGNING.md).
