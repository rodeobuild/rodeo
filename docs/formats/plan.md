# Chief Architect (.plan)

Chief Architect's home building plan, from Chief Architect, Inc. (Home Designer, its consumer line, saves the same `.plan`). A `.plan` is the building model: walls, floors, roofs, cabinets, fixtures and the library objects they use. Its `.layout` is the sheet set that prints it, and `.calibz` is named in one survey but was not found in any source checked. The format is closed and has no published spec. What is known comes from three public sample plans (X7, X14 and X17) and their headers: the first bytes are a fixed magic, the save version, a PNG preview, and then a run of length-prefixed key and value strings that name the program build that saved the file. Rodeo reads those header bytes only, to refuse the file by its version. The model is not read. The program documents only its DWG and DXF export.

| | |
|---|---|
| Kind | program |
| Extensions | `.plan`, `.layout`, `.calibz` (the last not verified); `.caproj` is Chief's project ZIP that holds `.plan` and `.layout` members |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#chief-architect-plan) has the import/export tick for every version |
| Byte notes | this page (the header, the preview and the key/value run, per version) |
| Rodeo code | the package `@rodeo.build/plan` ([web/packages/plan](../../web/packages/plan)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); refusal only: `web/packages/plan/src/read.ts` (the signature and the message), used by `web/src/convert/read.ts` `readAny` and by `web/src/app/app.ts` `openVwxOrRefuse`; any `.plan` whose bytes are not that layout keeps the converter's refusal by name; `chiefPlanSave` and `chiefPlanRefusal` are also in Rust (`web/packages/plan/rust`, built to `plan.wasm`, 2026-12-09), for Rust programs and the check; the editor keeps the TypeScript, which reads the first bytes in no time |
| Checks | `web/src/import/planSniff.check.ts` (12 built-in cases: the three layouts with their version names, an unlisted save version, a text `.plan`, a `.pln` with the same bytes, the magic without a preview, and `readAny`'s refusal and its text-`.plan` path; with `PLAN_SAMPLES` one row per real `.plan` in a folder); `web/packages/plan/src/planWasm.check.ts` (2026-12-09): `plan.wasm` against read.ts on the public plans whole and cut short and 75,602 calls on made-up first bytes and names |
| References | Chief Architect KB-00013 (DWG and DXF export only); Chief Architect KB-00104 and Home Designer KB-00104 (sample plans, where they come from; the samples are zips, and the `.plan` is inside, with its own README saying the `.plan` opens in X4 or newer); Chief's sample plans page (https://www.chiefarchitect.com/products/samples.html) and the Home Designer sample page (https://www.homedesignersoftware.com/samples.html), which list `.caproj` projects and two zipped plans; the README inside the sample zips (an end-user licence: solely for demonstrative and illustrative purposes). No open reader or spec was found: `gh` search for "chief architect" and "calibz" returned only unrelated repos, and a code search for Chief's header strings found nothing |
| Test files | public sample plans, kept under `version-samples/plan/` (see SOURCES.tsv there): the Chic Cottage plan (X7, 40.9 MB, from Chief's sample page); the Backcountry plan (X17, 18.4 MB, from a Chief Architect sample page hosted by a third party). Two more X17 plans, Austin and Tucson, sit inside `.caproj` projects over 100 MB each; their headers were read by byte range and not kept. The Gardener House plan (X14, 132 MB) was read for its header and not kept. The Chic Cottage and Gardener House zips carry Chief's demonstration-only licence; the Backcountry page states none; all are local tests only |
| Last swept | 2026-12-08 against `c5f6a423` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Chief Architect X7 (HD 2016, build 17.1) | bytes 0-1 `01 CA`; save version 2347 (0x092B) at bytes 2-3; PNG preview at byte 10; the first-save text says `2347 [Chief X7/HD 2016 (17.0)]` | the first version here: the preview length is a 3-byte value at bytes 6-8 (66753 bytes in the Chic Cottage file) | 🟡 header read; refused by name with its version |
| Chief Architect X14 (HD 2023, build 24.1) | bytes 0-1 `01 CA`; save version 3418 (0x0D5A) at bytes 2-3; PNG preview at byte 10 (preview length 3544 at bytes 6-8); the first-save text says `3418 [Chief X14/HD 2023 (24.0)]` | the same layout as X7 as far as the header goes; the key/value run adds a Qt version key and a template version of 3173 | 🟡 header read; refused by name with its version |
| Chief Architect X17 (version 27, build 27.3) | bytes 0-1 `01 CA`; save version 3967 (0x0F7F) at bytes 2-3, repeated as `01 CA 7F 0F 00 00` at bytes 30-35; PNG preview at byte 40, its length a 4-byte value at bytes 36-39 (455 in Backcountry, 1073 in Austin, 26644 in Tucson); the text `Chief Architect Premier X17 (Build 27.3.2.5)` is in the Austin file | the preview moves to byte 40 and the key/value run is not plain text in the header read (see Container); the save version 3967 is matched to X17 by the product string in the Austin and Backcountry files, not by a first-save text | 🟡 header read; refused by name with its version |
| Chief Architect 9 and earlier (`.pl1`) | Extension `.pl1`, per Chief's support articles as found by search (not fetched); no sample found | Not known | ⬜ nothing read; no sample was found in the sample pages, GitHub or archive.org |

## Ledger

Every part of the file, from the outside in. Rodeo reads only the first bytes, to name the version in its refusal. The model after the preview is not decoded.

### Container and header

Code: `web/packages/plan/src/read.ts`.

- [ ] 🟡 **File container** — X7, X14, X17 — Rodeo: reads (the first bytes, for the refusal) — not a ZIP, a compound file, SQLite, XML, gzip or a text file: a fixed magic, then a PNG preview, then a run of length-prefixed key and value strings (X7 and X14); the X17 model data after its preview is not plain text in the header read, so its layout is not known; a zlib-like header is found by search in both, but no stream was proved compressed
- [x] ✅ **Magic and save version** — X7, X14, X17 — Rodeo: reads — bytes 0-1 are `01 CA` in all three; bytes 2-3 are the save version, little-endian (2347, 3418, 3967 in the three samples); the same number is the first-save text in X7 and X14 (`2347 [Chief X7/HD 2016 (17.0)]`, `3418 [Chief X14/HD 2023 (24.0)]`) and is the header value in the X17 files. Only three numbers are known, so `planSniff.ts` names a version for those three and says the save version for any other
- [ ] 🟡 **Preview image (PNG)** — X7, X14, X17 — Rodeo: — — a PNG (256 px wide in the three samples) at byte 10 in X7 and X14, with its length as a 3-byte value at bytes 6-8; at byte 40 in X17, with its length as a 4-byte value at bytes 36-39; the bytes between the magic and the preview are otherwise unknown (X17 bytes 10-29 and 4-9 hold values not yet decoded)
- [ ] 🟠 **Record run (key and value strings)** — X7, X14 — Rodeo: — — each record is a 4-byte length and the key (ending in `:`), a `00`, a 4-byte length and the value, a `00`. Keys seen: First Save Build, First Save File Path, First Save Product Key, First Save Product, First Save Version, First Save OS, First Save Qt Version (X14), Last Save Build, Last Save File Path, Last Save Version, Template Version. Product keys (licence values) are present and are not recorded here
- [ ] 🟠 **Leading word before the first record** — X7, X14 — Rodeo: — — a 4-byte value before the first key, 13 in X7 and 17 in X14; its meaning is not known
- [ ] ⬜ **Record run in X17** — X17 — Rodeo: — — the Backcountry file's header read has no `First Save` text and no `Save Version` text in any encoding; the Austin file has `Chief Architect Premier X17 (Build 27.3.2.5) (internal)` as text inside its first 200 KB, so the X17 run is stored in another form, not known
- [ ] 🟠 **Header block (program build, template, file name)** — X7, X14 — Rodeo: — — the first and last save builds (X7: 17.1.0.30 and 17.2.0.27; X14: 24.1.0.10 and 24.3.0.84), the first save's operating system (Windows 10 in X14), and the template version (X7 2343 and X14 3173, both marked as not a release version); units and the file's own name are not located
- [ ] ⬜ **Thumbnail or preview image** — X7, X14, X17 — Rodeo: — — covered by the preview line above; no second preview found in X7 or X14; X17 files carry a second PNG later in the file (at byte 13005434 in Backcountry, 1920 by 546 px, not decoded)

### Building model

Code: none. The words below were counted as text in the X7 and X17 files; a count is not a proof of a record, so every line is 🟠 at most.

- [ ] 🟠 **Plan and levels (stories)** — X7, X17 — Rodeo: — — the word `Level` appears 16 times in the Chic Cottage file and once in Backcountry; no story height or elevation is located
- [ ] 🟠 **Walls** — X7, X17 — Rodeo: — — `Wall` appears 395 times in Chic Cottage and 766 in Backcountry as text; which records these are is not known
- [ ] 🟠 **Floors, ceilings and roofs** — X7, X17 — Rodeo: — — `Floor` 163 and 253 times, `Roof` 432 and 597 times; `Deck` 101 and 141 times; not decoded
- [ ] 🟠 **Doors and windows** — X7, X17 — Rodeo: — — `Door` 136 and 83 times, `Window` 56 and 113 times; not decoded
- [ ] 🟠 **Cabinets, fixtures and countertops** — X7, X17 — Rodeo: — — `Cabinet` 207 and 1267 times, `Countertop` 20 and 116 times; in Austin, cabinet and fixture sizes are written as text (for example `23 7/8x30 1/2"`), which places the object type in the text; not decoded
- [ ] 🟠 **Stairs, rooms and porches** — X7, X17 — Rodeo: — — `Stair` 46 and 88, `Room` 108 and 140, `Porch` 25 and 3; not decoded
- [ ] 🟠 **Materials, textures and assets** — X7, X17 — Rodeo: — — 94 unique asset file names with an extension in the Chic Cottage file and 60 in Backcountry, as text (for example `Chiefwrap.jpg`, `Asphalt Roofing Black 2016.jpg`, plant images named `Adult -- …(h…).png`); these are located, not decoded
- [ ] ⬜ **Labels, dimensions and annotations** — X7, X17 — Rodeo: — — `Dimension` 189 and 348 times, `Label` 434 and 647 times; not decoded
- [ ] ⬜ **Library object references** — X7, X17 — Rodeo: — — no library object record found; not decoded
- [ ] ⬜ **Model records** (the walls, rooms and openings in their binary form) — X7, X14, X17 — Rodeo: — — the model's binary records and how they sit in the file are not known; a check against Chief's own DWG or DXF export would be the reference

### Layout (`.layout`)

Code: none.

- [ ] ⬜ **Sheet set and sheet size** — X-series — Rodeo: — — sheets, their size and order; `.layout` is a separate file; the layout members of the Austin and Tucson `.caproj` projects are not read
- [ ] ⬜ **Viewports on sheets** — X-series — Rodeo: — — views of a plan placed on a sheet and their scale; not decoded
- [ ] ⬜ **Title blocks and sheet text** — X-series — Rodeo: — — not decoded

### Other extensions

Code: none.

- [ ] 🟠 **`.caproj`** — X17 (Austin, Tucson) — Rodeo: — — a ZIP of a Chief project: `manifest.json` (manifest_version 5, schema_version 14, with the project name and the resources of the project), `Assets/` (textures, pictures, HDRI backdrops), and `Plans and Layouts/<name>.plan` and `.layout` (or `Projects/<name>/<name>.plan` in Tucson); the `.plan` members are the same format as the `.plan` files above; Rodeo does not read `.caproj`
- [ ] ⬜ **`.calibz`** — not verified — Rodeo: — — named in one survey, but no file or source found; treat as unconfirmed
- [ ] 🟠 **Home Designer `.plan`** — Home Designer, same extension — Rodeo: — — the Chic Cottage zip is served from the Home Designer sample path and its `.plan` names Chief Architect Premier X7 as the first saver; no file saved by Home Designer (its own product string) was checked, so whether Home Designer's `.plan` has the same header is not known

## Open questions

- The record run in X17 is not plain text in the Backcountry file. Austin's text includes the build string, so the run is in some other form; its form is not known.
- The meaning of the 4-byte value before the first record (13 in X7, 17 in X14) and of the `1e 00 00 00` at bytes 6-9 in the three X17 files is not known.
- The save version 3967 is matched to X17 by two product strings (Austin and Backcountry), not by a first-save text, because that text was not found in the X17 files read.
- Whether Chief's save versions repeat or skip numbers for other releases is not known: only 2347, 3418 and 3967 were seen.
- Whether `.calibz` exists as a real file type was not verified.
- Whether Home Designer and Chief Architect `.plan` files share the layout is unknown (no Home Designer-saved file checked).
- The `.pl1` extension for Chief Architect 9 and earlier is reported by third-party sites and by a search snippet of Chief's X9 migration note only; whether those files are readable, and what they look like, is not known.
- Chief's X9 migration note (as found by search) says that X9 opens `.plan` and `.layout` files of earlier versions, and that `.pl` and `.la` files are no longer supported; not verified.

## Next

1. Find a `.plan` saved by X8 to X12 or by X4 to X6 (a public file, with its own version name) to test the save-version reading between X7 and X14, and add it to `planSniff.ts` only if its header matches.
2. Decode the record run: compare the key set of the X7 and X14 files and find the 4-byte value before the first record.
3. Find how the X17 header run is stored (its build string is in the Austin file's text, not at the same place as in X7 and X14).
4. Read the `.layout` member of a public `.caproj` by range, to test whether the sheet set is at a fixed place (no conversion needed).
5. Use Chief's own DWG or DXF export of a public sample, once a file is available, as the reference for the model records.
