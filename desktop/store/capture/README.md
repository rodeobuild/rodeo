# Capturing the listing's screens

These scripts take the screens that `../tools/compose.cjs` frames. Each opens the editor in a headless Chromium
at one device's size, tells the page it is inside the app (the `window.__rodeoShell` a shell would set, with
answers that need no device), does what a person would do to reach the screen, and saves it to
`../raw/<device>/<screen>.png`.

## Before running

```bash
npm --prefix web run dev -- --port 5391 --strictPort
```

Run that from the repository's root and leave it running (another address: `RODEO_URL=http://localhost:1234`).
Playwright must be installed globally (`npm i -g playwright`, `npx playwright install chromium`), and every
command below starts `NODE_PATH=$(npm root -g) node …`.

What the scripts make and the public files they open live in `work/` here (or `STORE_WORK`), which git ignores.

## The order

```bash
NODE_PATH=$(npm root -g) node house.cjs iphoneS     # builds the house from a blank drawing; writes work/house/scene.vwx
```

```bash
NODE_PATH=$(npm root -g) node stage.cjs iphoneS     # builds the stage and its rig; writes work/stage/scene.vwx
```

Put the public files in `work/models/`:

| File | From |
|---|---|
| `NYC_3DModel_MN01.3dm` | NYC Department of City Planning, "NYC 3D Model by Community District", Manhattan CD 01: <https://www.nyc.gov/content/planning/pages/resources/datasets/nyc-3d-model> (a 58 MB zip, 374 MB unpacked) |
| `ABeautifulGame.glb` (a spare) | <https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ABeautifulGame> (CC BY 4.0) |
| `shuttle-discovery.glb` (a spare) | Smithsonian Open Access, Space Shuttle Discovery, the 150k GLB (CC0) |

Then, for each of `iphoneS`, `androidS`, `ipadS` and `tabletS`:

```bash
NODE_PATH=$(npm root -g) node screens.cjs iphoneS start,house-hero,house-above,house-plan,house-selected,stage-hero,stage-front,stage-plan,stage-split,nyc
```

```bash
for s in chat voice result; do OUT_DIR=../raw/iphone NODE_PATH=$(npm root -g) node agents.cjs iphoneS $s; done
```

```bash
for s in render export worklike search layers; do OUT_DIR=../raw/iphone PRESET="Golden hour" DIR='[1,-0.72,0.42]' NODE_PATH=$(npm root -g) node interface.cjs iphoneS $s; done
```

The tablets also take `look-autocad`, `look-revit`, `look-rhino` and `look-sketchup` from `interface.cjs`.
`OUT_DIR` is `../raw/android`, `../raw/ipad` or `../raw/atablet` for the other three.

## What the scripts stand in for

- **The shell.** `lib.cjs` defines `window.__rodeoShell` with `os` "ios" or "android": no recent files, nobody
  signed in, pickers that answer "cancelled".
- **The server**, in `agents.cjs` only: `/api/config`, `/api/me` and the model's stream. The stream's tool calls
  are run by the editor's real tools, so the house in that picture is what the `build` tool makes; the words
  around them are the script's. Keep the models named there in step with the live server's `/api/config`.
- **"Try sample"**, a button development builds alone show, is hidden, as it is in the app.
- The offer a Vectorworks or Rhino file brings up ("Used to Vectorworks?") is answered "Not now".

## Traps

- A big file must come from a local web server (`serveFile` in `lib.cjs`): handed over through the browser
  harness's own request routing, 374 MB ends the page.
- A script's own web server must be `unref()`ed or the script never exits.
- Import an editor module through `appModule(page, "/src/…")` (the address the app itself loaded it from): a
  plain `import("/src/…")` gives a second, empty copy.
- The stage's dark backdrop and beams are view settings, not saved in the file: `screens.cjs` turns them on
  after opening it.
- A file of more than about 400 MB may not open in a browser on a computer, and a phone has far less memory:
  before a caption promises a size, open that file on a real device.
