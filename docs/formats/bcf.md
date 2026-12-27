# BCF (BIM Collaboration Format, .bcf, .bcfzip)

BCF is buildingSMART's exchange format for issues raised on a BIM model: a topic (its title, status, comments), the camera it was raised from, which components it concerns (by IfcGuid), what is hidden or coloured, and a snapshot picture. A .bcf or .bcfzip is a zip. Each topic has its own folder with a `markup.bcf` (XML, the topic and its comments), one or more `.bcfv` viewpoint files (XML, the camera and the components), and snapshot pictures; the root holds `bcf.version` and `project.bcfp`. The format is published: the schemas, documentation and test cases are in buildingSMART's BCF-XML repository. Rodeo imports a file's topics into the open drawing (File › Import › Import BCF…, or a drop): each viewpoint's camera becomes a saved view named after its topic, opening in 3D where the issue was raised on the IFC model, and every topic with its status, assignee, description and comments is listed in a BCF Issues worksheet. The components a viewpoint selects, hides or colours are not yet applied to the model.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.bcf`, `.bcfzip` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): 2.0, 2.1 and 3.0 import (topics as saved views and a worksheet), 1.0 not found; see the Versions table below |
| Byte notes | none: it is XML inside a zip, so each version's XSD is the byte source. The schemas used are buildingSMART's release_2_1 and release_3_0 `Schemas/` folders and the 2.0 test copy of `markup.xsd`; the element names below are checked against the public test files, which disagree with the schemas in places (see Open questions) |
| Rodeo code | the package `@rodeo.build/bcf` ([web/packages/bcf](../../web/packages/bcf)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/bcf/src/read.ts` (`readBcf`); placed by `web/packages/bcf/src/bcfViews.ts` (`bcfView`, `bcfViews`, `bcfRows`: cameras as named views in millimetres, the worksheet's rows) and `web/src/app/bcfImport.ts` (`importBcf`: the saved views through `placeNamedViews`, the worksheet, the message), wired as File › Import › Import BCF… and a drop of a `.bcf` or `.bcfzip` (`web/src/app/app.ts`); write: none; the reader is also in Rust (`web/packages/bcf/rust`, `readBcf` step for step, built to `bcf.wasm`, 2026-12-09), which the editor's BCF import fetches the first time a BCF file is read; a model the zip carries comes back as its path and `index.ts` gives it its `inZip.read` (inflated from the same bytes when asked), as read.ts does |
| Checks | 2026-12-14 (measured, not ported): `bcfRows`, `bcfView` and `bcfViews` stay TypeScript. Their input is the parsed file's objects and their output is one object per worksheet cell, so a module would pay to take in and hand back about what the TypeScript spends making them. On synthetic files of 1,000 topics with 3 comments each, the TypeScript takes 0.7 ms for the views and 1.9 ms for the rows; at 10,000 topics 9.5 to 19 ms and 11 to 15 ms. `web/packages/bcf/src/bcf.check.ts` (in-code zips for 2.0, 2.1 and 3.0, field by field; the refusals; the placing: millimetres, up squared to the direction, the vertical field of view, the orthogonal height, BCF 3.0's aspect-ratio rule, view names and the worksheet rows; `BCF_SAMPLES=<folder>` walks public files and prints one row per file). In the browser: buildingSMART's `Architectural.ifc` with the 3.0 perspective, orthogonal and user-assignment files, and `Estructura.ifc` with the 2.1 perspective and orthogonal files; the 3.0 perspective view frames the model as the file's own snapshot does; `web/packages/bcf/src/bcfWasm.check.ts` (2026-12-09): `bcf.wasm` against read.ts, the same issues or error to the bit, on 1,282 inputs (hand-written zips of the three layouts and their errors, 600 made-up zips whole and damaged, the 72 public samples), a 2.1 selection of 200,000 components (read.ts 144 ms, bcf.wasm 117 ms) and 2.0 colours of 60,000 (76 ms, 64 ms) |
| References | buildingSMART/BCF-XML on GitHub: `Schemas/` (markup, visinfo, project, version, extensions, documents, shared-types XSDs per release branch), `Documentation/` (README, the BCF improvements PDF, `bcf.version`) and `Test Cases/`. Licence: GitHub reports none detected (NOASSERTION); the files are published by buildingSMART. No code is taken from another BCF reader |
| Test files | `openvwx-scratch/version-samples/bcf/` (outside the repo): 2.0 (33 files, from the `release_3_0` branch's `Test Cases/v2.0`), 2.1 (20, from `release_2_1`'s `Test Cases/v2.1`) and 3.0 (19, from `release_3_0`'s `Test Cases/v3.0`), each folder with a `SOURCES.tsv`. Read by the check: 72 of 72, none refused, no warnings. The models the test cases were raised on, `Architectural.ifc` (BCF-XML `Test Cases/IFCs`) and `Estructura.ifc` (the 2.0 and 2.1 camera tests), are in `bcf/ifc/`. No xBIM, BIMcollab or IfcOpenShell BCF file has been tried yet |
| Last swept | 2026-12-07 against `3223b6f8` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 2.0 | `bcf.version` `VersionId="2.0"`; 33 public files | Components carry their own `Selected`, `Visible` and `Color` attributes, with no Selection, Visibility or Coloring element; comments carry `Status`, `VerbalStatus`, a `Topic` reference and `ReplyToComment`; a `Topic` may carry `Index`; viewpoints sit at the root in `Viewpoints` | 🟡 camera, selection, the Visible-flag rule, colours, lines, clipping planes and snapshot read. The Visible-flag rule is a reading of the samples (Open questions) |
| 2.1 | `VersionId="2.1"`; 20 public files | `Selection`, `Visibility` (`DefaultVisibility` and `Exceptions`) and `Coloring` inside `Components`; `Index` on `Viewpoints`; comments beside the topic with no `Topic` element; `DocumentReference` and `RelatedTopic` singular; `project.bcfp` is a `ProjectExtension` with an `ExtensionSchema`; `ViewSetupHints`; `Bitmap` at the root of the `.bcfv` | 🟡 all of the above read; the bitmaps and the setup hints counted |
| 3.0 | `VersionId="3.0"`; 19 public files | Comments, viewpoints (`ViewPoint`), labels, reference links, document references and related topics move inside `Topic` and get their own wrappers; `TopicType`, `TopicStatus` and `ServerAssignedId` on the Topic; `Header > Files > File`; `project.bcfp` is a `ProjectInfo`; `documents.xml` and `extensions.xml` at the root; `AspectRatio` on cameras; `Visibility` holds `ViewSetupHints` | 🟡 all read except bitmaps, documents, the extension lists, the header files and the stage; colouring is untested on 3.0 (no public 3.0 file colours a component) |
| 1.0 | not found | not checked beyond the BCF-XML repository, whose branches are `release_2_0`, `release_2_1`, `release_3_0` and `main`, with no 1.0 release | ⬜ no sample, no reader |

## Ledger

Every part of the file, from the outside in. One line per part:
`- [ ] <status> **<part>** — <versions> — Rodeo: <reads, writes, keeps or —> — <what is known; what is unknown, with offsets>`

### Package: zip, bcf.version, project.bcfp

Code: `web/packages/bcf/src/read.ts`, zip through `web/packages/codecs/src/unzip.ts`

- [x] ✅ **Markup and version text encodings** — 2.0 to 3.0 — a markup or version file in UTF-16 (a byte order mark) or ISO-8859-1 / windows-1252 (its XML declaration) was decoded as UTF-8, so titles and comments lost their accents or the topic was dropped. Both readers now decode by the mark or the declaration (2026-12-27, `bcf.check.ts` and `bcfWasm.check.ts`, the two spellings in each)

- [x] ✅ **Zip container with a folder per topic, each holding `markup.bcf`** — all — Rodeo: reads — `unzip` reads stored and deflated entries. `markup.bcf` is found in any folder, at any case, and at the root. Files are inflated only when read, so the 796 KB IFC bundled in a 2.0 file is never inflated. A zip with no `markup.bcf` is refused with "isn't a BCF file"; bytes that are not a zip are refused the same way
- [x] ✅ **`bcf.version`, `Version VersionId`** — all — Rodeo: reads — `VersionId` is the version (`DetailedVersion` is the fallback). A missing or unreadable file gives version "unknown" with a warning. The layout is read from the markup and viewpoints themselves, not from this number
- [ ] 🟡 **`project.bcfp`: `ProjectExtension` (2.x) or `ProjectInfo` (3.0) with `Project ProjectId` and `Name`** — all — Rodeo: reads `ProjectId` and `Name`. 2.x's `ExtensionSchema` (a file name, `extensions.xsd`) is neither read nor counted
- [ ] 🟡 **`extensions.xml` (3.0): TopicTypes, TopicStatuses, Priorities, TopicLabels, Users, Stages, SnippetTypes** — 3.0, 19 of 19 public files — Rodeo: counted as "extensions.xml". The lists name the values a project allows for each field; nothing is checked against them yet
- [ ] 🟡 **`documents.xml` (3.0): `Documents > Document Guid` with `Filename`** — 3.0, 8 public files (one lists a document) — Rodeo: reads — each document's `Guid`, `Filename` and `Description`, so a `DocumentReference` with a `DocumentGuid` finds its file (`documents/<guid>`, no extension) and gets its name. The 3.0 schema's other fields are not checked against a file that has them
- [ ] 🟠 **Files no markup names: schemas and stray pictures** — all — Rodeo: counted by extension ("file .xsd": 11 in the public files, "file .png": 1) and not opened. Files a markup does name are read: a bundled model through `Header > File > Reference` (8 public files carry an `.ifc`: the 2.0 and 2.1 maximum-information files bundle `IfcPile_01.ifc`, 2.1 "Component Selection" bundles `Estructura.ifc`), a document through its reference, a snippet through `BimSnippet`

### Topic: markup.bcf (`Markup > Topic`)

Code: `web/packages/bcf/src/read.ts` (`readTopic`)

- [x] ✅ **`Topic` with `Guid`, `TopicType` and `TopicStatus` attributes** — all — Rodeo: reads. A topic without a `Guid` takes its folder's name, with a warning
- [x] ✅ **`Title`** — all — Rodeo: reads (text, trimmed)
- [x] ✅ **`Priority`** — all — Rodeo: reads (text)
- [x] ✅ **`Index` on the Topic (deprecated in 3.0's schema)** — all — Rodeo: reads (a number, `index`). Present in most public files
- [x] ✅ **`Labels`: one `Labels` element per label (2.0, 2.1), or `Labels > Label` (3.0)** — all — Rodeo: reads both forms, in file order
- [x] ✅ **`CreationDate`, `CreationAuthor`** — all — Rodeo: reads as text. Dates are kept as written: 2.0 writes seven fractional digits and a `Z`, 3.0 writes milliseconds and a `Z`
- [x] ✅ **`ModifiedDate`, `AssignedTo`, `DueDate`, `Description`** — all — Rodeo: reads as text. `DueDate` is in the 2.1 and 3.0 schemas; the 3.0 "Due Date" file carries it
- [x] ✅ **`ModifiedAuthor` on the Topic** — all — Rodeo: reads (text)
- [x] ✅ **`Stage`** — 2.1 and 3.0 — Rodeo: reads (text; the one public 3.0 file with it says "Milestone")
- [x] ✅ **`ReferenceLink` (2.x, direct in Topic) and `ReferenceLinks > ReferenceLink` (3.0)** — all — Rodeo: reads
- [ ] 🟡 **`BimSnippet` (`SnippetType`, `Reference`, `ReferenceSchema`, `isExternal`)** — 2.0, 2.1, 6 public files — Rodeo: reads — the type, reference and schema, and the snippet's text when the zip holds it (`isExternal` false, the default: a path from the topic's folder). 4 of the 6 are in the zip (a JSON element) and read; 2 are external URLs (`bimfiles.example.com`), not fetched. Kept on the topic; the import does not show the snippet
- [ ] 🟡 **`DocumentReference`, `DocumentReferences`** — all, 10 references in the public files — Rodeo: reads — 2.x `ReferencedDocument` (a URL when `isExternal` or a URL in form; else a path from the topic's folder, `../markup.xsd` being at the zip's root) and `Description`; 3.0 `Guid`, `Url` or `DocumentGuid` (through `documents.xml`) and `Description`. 5 are URLs and 5 files in the zip (two `markup.xsd`, two `Requirements.pdf`, one 3.0 document); the files' bytes are kept on the result. Listed in the issues worksheet; the documents are not placed in the drawing. 2.0 files write `DocumentReferences` (plural) with `ReferencedDocument`, which the 2.1 schema does not allow (it says `DocumentReference`); the reader takes both
- [x] ✅ **`RelatedTopic` (2.1, 3.0 in `RelatedTopics`) and 2.0's `RelatedTopics Guid`** — all — Rodeo: reads the Guids (9 in the public files, 6 of them topics in the same file), listed in the issues worksheet by the related topic's title when it is in the file, else by its Guid
- [ ] 🟡 **`Header > File` (`Filename`, `Date`, `Reference`, `IfcProject`, `IfcSpatialStructureElement`, `isExternal` / `IsExternal`)** — 2.0, 2.1 (`Header > File`), 3.0 (`Header > Files > File`); 60 model files in the public topics, 42 with an `IfcProject` — Rodeo: reads every field (`isExternal` defaults to true, as the schemas say), and finds a bundled model's entry in the zip from its `Reference` (8 public files), inflated only when asked. The models are listed in the issues worksheet; a bundled model is not imported with the topics (Next)
- [x] ✅ **`Comment`: `Guid`, `Date`, `Author`, the `Comment` text (line breaks kept)** — all — Rodeo: reads. 2.0 and 2.1 put comments beside the Topic in `Markup`; 3.0 puts them in `Topic > Comments`
- [x] ✅ **`Comment > Viewpoint Guid`** — all — Rodeo: reads as the comment's `viewpointGuid`
- [x] ✅ **`Comment > Status` and `VerbalStatus` (2.0)** — 2.0 — Rodeo: reads (text; values seen: Open, Closed)
- [ ] 🟠 **`Comment > Topic` (2.0)** — 2.0 — Rodeo: counted, not read. The topic a 2.0 comment names is not checked against the folder it is in
- [ ] 🟡 **`Comment > ReplyToComment` (2.0)** — 2.0 — Rodeo: reads its `Guid` (`replyTo`); not shown as a thread. The 2.1 test file's own comment says replies are no longer supported and read as regular comments
- [x] ✅ **`Comment > ModifiedDate`, `ModifiedAuthor`** — all — Rodeo: reads (text)
- [x] ✅ **`Viewpoints` (2.x, at the root) and `Viewpoints > ViewPoint` (3.0): `Guid`, `Viewpoint` (the `.bcfv` name), `Snapshot`, `Index` when present** — all — Rodeo: reads. A missing `.bcfv` keeps the viewpoint's guid and is warned about
- [x] ✅ **`Snapshot` picture (PNG or JPG named in the markup)** — all — Rodeo: reads the bytes beside the markup and keeps the name. The picture's format is not checked. A missing snapshot is warned about

### Viewpoint: .bcfv (`VisualizationInfo`)

Code: `web/packages/bcf/src/read.ts` (`readVisualization`)

- [ ] 🟡 **`VisualizationInfo` with a `Guid` attribute** — 2.0, 2.1, 3.0 — Rodeo: reads the viewpoint's guid from the markup's `Viewpoints`, not this attribute. The two are the same in every public file checked
- [x] ✅ **`PerspectiveCamera`: `CameraViewPoint`, `CameraDirection`, `CameraUpVector`, `FieldOfView`** — all — Rodeo: reads (position, direction, up in metres, field of view in degrees). Values seen: field of view 60 in 2.0, 2.1 and 3.0; 60.0 in 3.0
- [x] ✅ **`OrthogonalCamera`: the same three vectors and `ViewToWorldScale`** — 2.0, 2.1, 3.0 — Rodeo: reads (`kind` "orthogonal", the scale in metres)
- [x] ✅ **`AspectRatio` on either camera** — 3.0 — Rodeo: reads. 2.x files do not write it
- [x] ✅ **`Components > Selection > Component IfcGuid`** — 2.1, 3.0 — Rodeo: reads the selected guids in file order
- [x] ✅ **2.0 `Component Selected="true"`** — 2.0 — Rodeo: reads. Components with `Selected="false"` are not selected
- [ ] 🟡 **Components matched to the model** — 2.0, 2.1, 3.0 — Rodeo: checked offline (not in the app yet, see Next 1) — of the 179 distinct IfcGuids that the public files select, except or colour, 175 are GlobalIds of a model in the corpus: buildingSMART's `Architectural.ifc` (most topics), `Estructura.ifc` (the 2.0 and 2.1 Component Selection cases) and `IfcPile_01.ifc` (bundled inside the 2.0 and 2.1 MaximumInformation files, 7 of 7 each). Four are in none: `0VSwrt2fv2LwdJyikI8wPj` (2.0 HeaderWithSingleFile and MultipleFilesInHeader), `3UVeROy_r0UP$XJczNVszE` (2.0 SingleVisibleWall, whose 2.1 and 3.0 versions name a wall that is in `Architectural.ifc`) and `3D9pjHJ0HCnggyepvsht8s` (one of the five in 3.0 Component selection). Found by reading every file with `readBcf` and matching the guids against each model's GlobalIds (2026-12-07)
- [x] ✅ **`Components > Visibility`: `DefaultVisibility` and `Exceptions > Component`** — 2.1, 3.0 — Rodeo: reads. An absent `DefaultVisibility` is read as false (the 3.0 schema's default; the 2.1 schema gives none). Every 2.1 and 3.0 public file that has a Visibility element writes the attribute
- [ ] 🟡 **2.0 component `Visible` flags (no Visibility element)** — 2.0 — Rodeo: reads. If any component is `Visible="true"` those are the only ones shown (the default is hidden); otherwise the `Visible="false"` ones are exceptions to a default of visible. Checked against the 2.1 and 3.0 pairs by guid (2026-12-07): SingleInvisibleWall (shown, one exception `1E8YkwPMfB$h99jtn_uAjI`), SingleVisibleSpace (hidden, `1bbI761TbBCOoIa5Kt6PXt`) and DecomposedObjectsWithParentGuid against All parts of curtain wall visible (hidden, `2_hQ1Rixj6lgHTra$L72O4`) read the same default and the same guid in all three versions; SingleVisibleWall and DecomposedObjects read the same default and count of exceptions (the 2.0 wall's guid is in no model of the corpus). Not checked in a viewer. The 2.0 "ComponentColoring", "SelectedComponent" and "DecomposedObjects" files mix colours and `Visible="true"` flags, so what they show depends on this rule (Open questions)
- [ ] 🟡 **`Components > Coloring > Color` (`Color` attribute) > `Component` (2.1); `Color > Components > Component` (3.0)** — 2.1 read (3 colourings in the samples); 3.0 read by its schema but untested: no public 3.0 file colours a component. The colour is kept as written
- [ ] 🟡 **2.0 component `Color` attribute** — 2.0 — Rodeo: reads the colour as written, eight hex digits in the samples (`FF00FF00`). The alpha byte is not interpreted
- [ ] 🟠 **`OriginatingSystem` and `AuthoringToolId` under a Component** — all — Rodeo: counted, not read (e.g. "Allplan", "https://bimsync.com")
- [x] ✅ **`Lines > Line` (`StartPoint`, `EndPoint`)** — all — Rodeo: reads each line as two points
- [x] ✅ **`ClippingPlanes > ClippingPlane` (`Location`, `Direction`)** — all — Rodeo: reads
- [ ] 🟠 **`Bitmaps > Bitmap` (`Format`, `Reference`, `Location`, `Normal`, `Up`, `Height`)** — 2.0 (`Bitmap` in `Bitmaps`, one sample), 2.1 (`Bitmap` at the root, PNG or JPG in the schema; no 2.1 sample has one), 3.0 (`Bitmaps`, lowercase `png`/`jpg`; no 3.0 sample has one) — Rodeo: counted, not read
- [ ] 🟠 **`ViewSetupHints` (`SpacesVisible`, `SpaceBoundariesVisible`, `OpeningsVisible`)** — 2.1 (in `Components`), 3.0 (inside `Visibility`) — Rodeo: counted, not read. Most 2.1 and 3.0 public files carry one

### Placing in the drawing

Code: `web/packages/bcf/src/bcfViews.ts`, `web/src/app/bcfImport.ts`

- [x] ✅ **A viewpoint's camera as a saved view** — all — Rodeo: places — each viewpoint with a camera is a saved view named after its topic (numbered `Title (1)`, `Title (2)` when a topic has several, and kept apart from names the drawing has), opening in 3D. Metres become millimetres in the IFC model's own frame, z up: Rodeo's IFC import keeps a model's coordinates (web-ifc's `COORDINATE_TO_ORIGIN` off, y up turned back as (x, −z, y)), so a BCF camera sees what it saw. Checked: the 3.0 perspective test on `Architectural.ifc` frames the building, its terrace and chimney as the file's snapshot does
- [x] ✅ **`FieldOfView` as the angle up the view** — all — Rodeo: places — the vertical extent of the 3.0 perspective test matches its snapshot (chimney top at 17 % of the height, the slab's front corner at 85 %), so the angle is vertical, as BCF 3.0 says
- [ ] 🟡 **`ViewToWorldScale` as the view's height** — all — Rodeo: places — taken as the full height the view shows, in metres, as BCF 3.0's camera figure draws it. The 3.0 orthogonal test's own snapshot shows about twice that height (Open questions). The 2.1 orthogonal test writes 1
- [x] ✅ **`AspectRatio` and a narrower view** — all — Rodeo: places — when the drawing area is narrower than the camera's aspect ratio (1 for a 2.x file, as BCF 3.0's notes say), the view is made taller so the camera's width stays in sight (BCF 3.0's `AdjustToRatio`); a wider area shows more at the sides
- [ ] 🟡 **`CameraUpVector`** — all — Rodeo: — — squared to the direction and kept on the named view, but Rodeo's 3D view keeps z up, so a camera's roll is lost: the 3.0 orthogonal test looks straight down with x as its up and comes in with y up. The orbit point is 10 m ahead of the camera (BCF gives a direction, not a point)
- [x] ✅ **Topics and comments in a worksheet** — all — Rodeo: places — a "BCF Issues" worksheet (`BCF Issues 2`… when one exists), opened after the import: a row per topic (title, status, priority, assigned to, due day, author, day, its saved views), its description beneath, a "Models:" row naming the models it was raised on, a "Document:" row per document (its description and URL or file name), a "Related:" row (the related topics by title, or Guid when not in the file), then a row per comment (the text in quotes, author, day, and the saved view of its viewpoint). Empty comments are left out
- [ ] ⬜ **Selection, visibility and colouring applied to the model** — all — Rodeo: — — counted in the message ("component selection", "visibility list", "colouring"). They name components by IfcGuid; Rodeo's imported IFC objects keep the GlobalId on their `IFC` record (see [ifc.md](ifc.md)), so they can be found, but nothing is applied yet
- [ ] ⬜ **Lines, clipping planes, snapshots and bitmaps in the drawing** — all — Rodeo: — — counted in the message ("line", "clipping plane", "snapshot"); none drawn

### Files not yet read (3.0 and later)

- [ ] 🟡 **Document content, referenced by `DocumentGuid`** — 3.0 — Rodeo: reads — the bytes of `documents/<guid>` (any case), named by `documents.xml`'s `Filename`. The one public document is empty (0 bytes), so a document with content is checked on a built file only

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 72 public samples read the same before and after): lists are gathered in loops, not spread into `push(...)`, which threw past about 100,000 items (a 200,000-component selection lost its viewpoint's selection and visibility to a warning); 2.0 colours are grouped in place rather than copying each colour's list for every component, which was quadratic.
Things seen in files that nobody has explained yet, with where they were seen (a public sample, or "a private sample").

- **2.0 visibility without DefaultVisibility.** The rule the reader uses is the one the test names suggest: a 2.0 viewpoint whose components include `Visible="true"` shows only those. The evidence is the pair `2.0/SingleVisibleWall` (one `Visible="true"` wall) and `2.1/Single visible wall` and `3.0/Single visible wall` (`DefaultVisibility="false"` with that wall as the exception); `2.0/SingleInvisibleWall` (`Visible="false"`) pairs with `DefaultVisibility="true"`. The open cases are `2.0/ComponentColoring` (one `Visible="true"` component, which also carries a colour) and `2.0/SelectedComponent` (four `Visible="true"` components among others), where the rule leaves only those shown. No viewer has been checked; decide this before 2.0 visibility is shown
- **2.0 `DocumentReferences` against the 2.1 schema.** The 2.0 file `MaximumInformation` writes `DocumentReferences` (plural) with `ReferencedDocument`; the 2.1 `markup.xsd` says `DocumentReference`. The reader accepts both; the schema says which is right for 2.1, and 2.0's own schema copy in the test folder was read only for its root and comment shape
- **2.0 comment vocabulary.** `Status`, `VerbalStatus`, `Topic` and `ReplyToComment` appear in 2.0 files; no 2.0 `visinfo.xsd` is in the repo, so their allowed values are only seen (Open, Closed)
- **Colour alpha.** The 2.0 samples write eight hex digits (`FF00FF00`); the 2.1 and 3.0 schemas accept six or eight. The reader keeps the text. What the alpha byte means in a viewer is not checked
- **3.0 colouring and bitmaps are untested.** No public 3.0 file has a `Color` attribute or a `Bitmap`; the 3.0 readers follow the schema only
- **Field of view range.** The 2.1 schema allows 45 to 60 degrees (its comment says it will be dropped); the 3.0 schema allows 0 to 180. The public files use 60. The reader takes any number
- **The documents folder (read 2026-12-07).** In the public 3.0 "Document reference internal" file the document is stored with no extension under `documents/`; `documents.xml` names it `ThisIsADocument.txt`. The entry is empty (0 bytes)
- **The IFC bundled in the zip.** `IfcPile_01.ifc` (2.0 and 2.1 maximum information) and `Estructura.ifc` (2.1 "Component Selection") are the models the GUIDs belong to. Not yet checked that every selected or excepted IfcGuid appears in its model

- **ViewToWorldScale in the 3.0 orthogonal test.** The file writes 12.08 with an aspect ratio of 1.469; its snapshot (1324 by 901) shows `Architectural.ifc`, about 12 m along x (the view's up), over half the picture's height, so the snapshot's view is about 24 m high. BCF 3.0's camera figure draws `ViewToWorldScale` as the full height, which Rodeo follows. Either the tool that wrote the test used half the height, or the figure is read wrongly; a BCF from BIMcollab, Solibri or Bonsai with a known orthogonal view would settle it

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Select, show, hide and colour a viewpoint's components when its saved view opens, finding them by the GlobalId each imported IFC object keeps on its `IFC` record. Moves the selection, visibility and colouring placing line from ⬜, and needs the 2.0 visibility rule below
2. Settle the 2.0 visibility rule for the files that mix colours or selection with `Visible="true"` (ComponentColoring, SelectedComponent, DecomposedObjects): the pure visibility cases agree with their 2.1 and 3.0 pairs by guid, but these have no pair, so they need a viewer (BIMcollab Zoom, Solibri, BlenderBIM) or a writer's own text. Moves the 2.0 Visible-flag line from 🟡 to ✅
3. Import a bundled model with the topics: 8 public files carry the `.ifc` their GUIDs belong to (`Header > File > Reference`, now found in the zip). Importing it first would place the issues' views on their model in one step. Moves the `Header > File` line to ✅
4. Find public BCF files with a 3.0 colouring or a bitmap (xBIM, BIMcollab or IfcOpenShell test folders, which were not searched). Moves the 3.0 colouring line and the bitmap line from 🟡 and 🟠
5. Read `Bitmaps > Bitmap` (2.0, 2.1, 3.0) as pictures placed in the view. Moves the bitmap line from 🟠 to 🟡
6. Look for a BCF 1.0 file. None was found in the buildingSMART repository
