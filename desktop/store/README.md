# The store listings

What the App Store and Google Play show for Rodeo's phone and tablet apps: the text, the pictures, and the
tools that make the pictures. [../README.md](../README.md) ("Publishing to the stores") says what each store
asks beyond a listing.

## What is here

- `listing/app-store.md`, `listing/google-play.md`: every text field of the two listings, under headings that
  carry the store's limit. `node tools/check-listing.mjs` counts them.
- `listing/privacy-answers.md`: what the apps send and what the server keeps, and the two stores' privacy
  forms filled in from it.
- `listing/review-notes.md`: what the reviewers are told, and the answers to the rating questions.
- `panels.json`: the pictures, one entry each: its words, its colours and which screen goes in the device.
- `raw/<device>/`: the screens, as captured (not kept in git: see "Making the screens").
- `out/`: the finished pictures, in the sizes the stores take (not kept in git).

| Folder in `out/` | For | Size | How many |
|---|---|---|---|
| `ios-phone` | App Store, iPhone 6.9" | 1320 × 2868 | 10 |
| `ios-ipad` | App Store, iPad 13" | 2752 × 2064 | 10 |
| `play-phone` | Google Play, phone | 1440 × 2880 | 8 |
| `play-tablet7` | Google Play, 7-inch tablet | 1920 × 1200 | 8 |
| `play-tablet10` | Google Play, 10-inch tablet | 2560 × 1600 | 8 |
| `play-feature.png` | Google Play, feature graphic | 1024 × 500 | 1 |
| `play-icon-512.png`, `app-store-icon-1024.png` | the icons | 512, 1024 | |

Apple takes at most 10 pictures a device size, and refuses a PNG with transparency. Google takes at most 8,
and no picture more than twice as tall as it is wide.

## The rule for the pictures

Every screen in a device is the editor itself, as the app shows it, at that device's size: nothing is drawn
over it, and nothing in it is rearranged. The frame, the status bar and the words around it are the listing's.
The drawings shown are Rodeo's own (a house and a stage, each built by a script from a blank drawing with the
editor's tools) or public files whose terms allow it; never a drawing from a `samples/` folder.

A caption says only what the app does on that device. The picture with the agent shows a house the agent's own
`build` tool made from the request in the picture; the model's words were stood in for, because the pictures are
made with no server.

## Making the pictures

```bash
NODE_PATH=$(npm root -g) node tools/compose.cjs            # every set, from raw/ and panels.json
```

```bash
NODE_PATH=$(npm root -g) node tools/compose.cjs ios-phone hero   # one set, one picture
```

```bash
NODE_PATH=$(npm root -g) node tools/feature.cjs            # Google Play's feature graphic
```

They need Playwright (`npm i -g playwright`, then `npx playwright install chromium`) and `web/node_modules`
(the fonts come from it).

## Putting it in the stores

Both tools need the app's record to exist first (App Store Connect and Play Console make it, by hand), and
neither sends anything to review.

```bash
ASC_KEY_ID=… ASC_ISSUER_ID=… node tools/app-store.mjs all      # text, pictures, review notes; then `build` once a build is processed
```

```bash
GOOGLE_PLAY_SERVICE_ACCOUNT=/path/key.json node tools/google-play.mjs listing
```

```bash
GOOGLE_PLAY_SERVICE_ACCOUNT=/path/key.json node tools/google-play.mjs bundle Rodeo.aab internal draft
```

The builds: `npx tauri ios build --export-method app-store-connect --config '{"bundle":{"iOS":{"bundleVersion":"1"}}}'`
with `APPLE_DEVELOPMENT_TEAM`, `APPLE_API_KEY`, `APPLE_API_ISSUER` and `APPLE_API_KEY_PATH` set (a new
`bundleVersion` for every upload), and `npx tauri android build --aab --target aarch64` after
`scripts/android-prepare.mjs` has found the upload key ([../README.md](../README.md), "Android"). What the
tools cannot do, and a person does in the stores' own pages: Apple's privacy labels and age rating, and
Google's data safety form, content rating and declarations, all from `listing/privacy-answers.md` and
`listing/review-notes.md`.

## Making the screens

`capture/` holds the scripts that took the screens: a headless Chromium at each device's size, less the strips
the system draws (iPhone 440 × 872 points at 3×, Android phone 412 × 867 at 3.5×, iPad 1376 × 988 at 2×, Android
tablet 1280 × 760 at 2×), opening the editor from a development server (`npm --prefix web run dev -- --port 5391`)
that an init script tells it is inside the app. [capture/README.md](capture/README.md) says how to run them and
where the public files come from.

## The files shown, and their terms

| Shown | From | Terms |
|---|---|---|
| Lower Manhattan (374 MB Rhino file, 70,176 objects) | NYC Department of City Planning, "NYC 3D Model by Community District", district MN01 | published as a "publicly available model"; its page's only use limitation is that it comes with no warranty |
| The house and the stage | built for these pictures, in Rodeo | Rodeo's own |

Kept as spares in `raw/` and not in a picture today: the chess set "A Beautiful Game" (Khronos glTF samples,
ASWF and Ed Mackey, CC BY 4.0: credit it if it is used) and the Space Shuttle Discovery scan (Smithsonian
Institution, CC0).
