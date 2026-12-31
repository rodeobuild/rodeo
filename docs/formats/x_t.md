# Parasolid (.x_t, .x_b)

Parasolid is the B-rep solid kernel of Siemens Digital Industries Software. Its transmit files, `.x_t` (text) and `.x_b` (binary), carry one part's topology and geometry, and most mid-range CAD programs (SolidWorks, NX, Onshape, Vectorworks, iCAD and others) keep their solids in Parasolid. The format is not published by Siemens; the Parasolid XT reference (October 2006) exists as a third-party archive, cited on Wikipedia. A transmit file is a text or binary header (`**PART1;`, `**PART2;`, `**PART3;`, `**END_OF_HEADER`, or in binary a `PS` magic and a length-prefixed schema name), then a stream of typed nodes (BODY, REGION, SHELL, FACE, LOOP, FIN, EDGE, VERTEX, POINT, and the surface and curve kinds), keyed by a schema (`SCH_<modeller>_<effective>_<base>`). Rodeo reads a `.x_t` or `.x_b` file on its own through cadmpeg's WebAssembly, which turns it into STEP, and the Parasolid bodies other formats hold: Vectorworks' section 19 bodies (a second module decodes the nodes and tessellates the faces), and the bodies inside SolidWorks, NX, Shapr3D and Plasticity files. For all of that Rodeo gets STEP or triangles, not nodes. The nodes themselves it reads in one place, to move a Vectorworks NURBS surface's part with it, in place (`xtMove.ts`, see Node layouts).

| | |
|---|---|
| Kind | exchange |
| Extensions | `.x_t`, `.x_b`, `.xmt_txt`, `.xmt_bin`; the survey also lists partition `.x_p` and delta `.x_d` (not read) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#parasolid-x_t-x_b) has the import/export tick for every version |
| Byte notes | the binary file's bytes and the layouts of 41 node types: Node layouts, below |
| Rodeo code | read, a file on its own: `web/packages/mcad/src/read.ts` (`xt`), `web/packages/mcad/src/info.ts` (the version row; a file is told by its banner), `web/vendor/cadmpeg/shared/`; bodies in a Vectorworks file: `web/packages/vwx/src/parasolid.ts` (queue, fit, faces by body), `web/src/convert/xtNode.ts` (Node mesher), `web/vendor/cadmpeg-xt/` (`xt_mesh`, `xt_last_report`), the bridge `web/scripts/cadmpeg-wasm/src/lib.rs` and `web/scripts/cadmpeg-wasm.patch` (exposes the bare stream's header and decoder); worker `web/src/app/parasolid.worker.ts` (not this page's); a part moved, turned, mirrored or scaled in place: `web/packages/vwx/src/xtMove.ts` and `web/packages/vwx/rust/src/xt_move.rs`; write: none |
| Checks | `web/src/convert/parasolid.check.ts` (queueing, box fit, area rule, triangle cap, held tokens, trap, worker round trip, public demos), `web/scripts/cadmpeg-wasm.test.mjs` (both builds), `web/packages/vwx/src/vwxNurbsSurface.check.ts` (a made-up part of every node type moved, damaged parts, the public surfaces' parts, TypeScript against Rust) |
| References | open-source survey (`kernels-neutral`, Parasolid entry): [monozukuri-ai/parasolid-kit](https://github.com/monozukuri-ai/parasolid-kit) (Python, MIT; the schema-key catalogue, SolidWorks 2014 to 2024 keys), [41Opty41/xtopen](https://github.com/41Opty41/xtopen) (Python, MIT; clean-room framing: header keys, `SCH_a_b_c`, form-1 and form-2 edits; also writes STEP AP214 and AP242), [khoanguyen-3fc/ps-parser](https://github.com/khoanguyen-3fc/ps-parser) (Python, MIT; binary, schema 13006, embedded schema deltas), [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Rust, Apache-2.0; Rodeo's reader), [41Opty41/solidcraft-parasolid](https://github.com/41Opty41/solidcraft-parasolid) (Rust WASM; licence not stated, facts only), [akiselev/xt-parser](https://github.com/akiselev/xt-parser) (Rust WIP with an `xt-reference.md`; no licence, facts only) |
| Test files | public: the bodies `parasolid.check.ts` builds by hand, the public demo model that commit db9717a3 measures, and the public NIST, FreeCAD, SolidWorks, NX and Creo parts `native.check.ts` runs (their bodies inside the parts) |
| Last swept | 2026-12-27, cadmpeg 4d75f541 |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows. The schema keys are the versions a file can carry; VERSIONS.md has one row for the format.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Parasolid text and binary | `**PART1;` ... `**END_OF_HEADER` (text); `PS` magic and a length-prefixed schema name (binary) | VERSIONS.md has one row: import 🟡, export ⬜. The bodies inside Vectorworks, SolidWorks and NX files are read, and a file on its own since 2026-12-27 | 🟡 read through cadmpeg; a text file whose schema cadmpeg has no base for comes in empty |
| Schema 13006 (base for embedded schemas) | `SCH_..._13006` base key | the common base; embedded schemas are deltas on it (form-1 and form-2 edits, per xtopen and ps-parser). The bodies in Vectorworks files read so far have 2500176 to 3801180 on it, whose edits touch only types 12, 19, 70, 74 and 80 (2,978 bodies) | 🟡 read by cadmpeg; binary, 41 node types' layouts read by Rodeo |
| Schemas 26105 to 37102 (SolidWorks 2014 to 2024, iCAD 34101 and 37102) | `SCH_2700199_26105_13006`, `SCH_3501251_35102_13006`, `SCH_3701229_37102_13006` and others | survey (parasolid-kit): exact profiles for these keys; an unknown key falls back to its family | 🟡 SolidWorks bodies read through cadmpeg; per-key coverage not measured |
| Schema 3000000 (Onshape) and 25001 (Parasolid 8 to 16 standard keys) | `SCH_3000000_30000` and others | survey: exact profiles in parasolid-kit | ⬜ not tested |
| Text transmit `.xmt_txt` and binary `.xmt_bin` | `**PART1;` | the same as `.x_t` and `.x_b` under the other suffix (survey) | 🟡 opened as those are |

## Ledger

Every part of a Parasolid transmit file, from the outside in, and the node types cadmpeg decodes. But for the binary layouts Rodeo moves a part by (Node layouts), Rodeo doesn't decode any of it; the lines say what cadmpeg hands Rodeo and what Rodeo does with it. A tessellated face is 🟡 because Rodeo checks it against the body's box and area.

### Container and header

Code: `web/packages/vwx/src/parasolid.ts`, `web/scripts/cadmpeg-wasm/src/lib.rs` (`xt_mesh` requires the `PS` signature first)

- [ ] 🟡 **Bare stream signature `PS`** — binary — Rodeo: reads (through cadmpeg) — `xt_mesh` takes "one bare Parasolid stream (`PS` signature first)" and fails when the header is not there. The bridge's `transfer_bare_parasolid` reads the header with the sldprt reader's parser (patch)
- [ ] 🟡 **Header lines `**PART1;` `**PART2;` `**PART3;` and `**END_OF_HEADER`** — text and binary files — Rodeo: reads (through cadmpeg) — a file opens with a banner line of the character set, by which Rodeo tells it, then these; checked on a public body given a header (`cadmpeg-wasm.test.mjs`: 139 faces, one solid). A bare stream with no header is not a file and is refused
- [ ] 🟡 **Binary header: schema name, length-prefixed, after `PS`** — binary — Rodeo: reads (through cadmpeg) — the schema name picks the node layout; the schema's key is not kept by Rodeo
- [ ] 🟡 **GUISE=transmit and SCH=`<key>`** — text and binary — Rodeo: reads (through cadmpeg) — keys read by cadmpeg; Rodeo records none
- [ ] 🟡 **Schema key `SCH_a_b_c`** (modeller, effective schema, base) — both — Rodeo: reads (through cadmpeg) — the key's four parts are the survey's (xtopen); which keys cadmpeg knows is not measured here
- [ ] 🟡 **Embedded schema deltas (form-1 and form-2 edits on the base schema)** — both — Rodeo: reads (through cadmpeg) — applied inside cadmpeg's decoder (xtopen and ps-parser describe the same rules); a file whose schema doesn't match the base fails inside cadmpeg
- [ ] ⬜ **Partition stream (`.x_p`) and delta stream (`.x_d`)** — both — Rodeo: — not read as standalone files. The same record decoder reads the partition and delta streams inside a `.sldprt` (the patch's comment), so this is the sldprt path, not a `.x_p` opener
- [ ] 🟡 **Length units in the stream (metres)** — both — Rodeo: reads (through cadmpeg) — cadmpeg converts metres to millimetres as it decodes; Rodeo's `fitXt` then scales by the power of ten that brings the mesh to the body's section-0 box, within 1%
- [x] ✅ **End-of-stream marker and trailing bytes** — binary — Rodeo: reads (`xtMove.ts`, 2026-12-31) — type 1 and a node number (0) at the very end of the data: nothing follows in the 2,978 bodies read

### Node layouts (binary, base schema 13006)

Code: `web/packages/vwx/src/xtMove.ts` (`XT_FIELDS`, `readNodes`, `moveXt`). Read from the bodies of Vectorworks NURBS surfaces (vwx-objects, 113), 2,978 in the public and private files, every one to its last byte (2026-12-31); the field names in brackets are the survey's.

- [x] ✅ **The binary file** — binary — Rodeo: reads — big-endian: `PS`, two zero bytes, a text with a u16 length, the schema's name with an i32 length, the highest node type (u16), the size of the user's fields (i32) and those, then the nodes
- [x] ✅ **A node** — binary — Rodeo: reads — its type (u16); the first time a type comes, its layout: 0xff for the base schema's, else the count of its fields (u8) and the edits that make them from the base's (`C` keep one, `D` leave one out, `I` or `A` a new one: name with a u8 length, u16 class of what it points to, u16 count, and when the class is 0 its type as a text with a u8 length; `Z` the end); an i32 count when the last field's values vary in number; its own number; its fields. A pointer is an i16, or below 0 two: −first − 1 + 32767 × second
- [ ] 🟡 **An attribute definition's owners in an edited layout** — binary — Rodeo: reads — the edited layout of type 80 says `legal_owners` holds 17 or 18 bytes and each node holds one fewer (16 or 17), in every schema seen; why isn't known
- [ ] 🟡 **The layouts of 41 types** — binary — Rodeo: reads — `XT_FIELDS` lists the fields of 12 to 19, 29 to 32, 45, 50 to 54, 70, 74, 79 to 84, 98, 124 to 128, 133 to 137 and 141 in the base schema. Two of type 70's in the base are of a size not known: every schema seen leaves them out. Not known: the types other bodies hold (38, 60, 67 and 68 in about 93 of 6,731 in the public Dover Dam's solids) and what is in neither, so a part with one is left alone
- [ ] 🟡 **What is a place or a direction, and what isn't** — binary — Rodeo: reads, moves — lengths are 10 m (a mm is 1e-4). Places: a point (29), the origin of a line, circle, ellipse, plane, cylinder, cone, sphere and torus, the ends of a trimmed curve (133), and the vertices (45) of a NURBS curve or surface, times their weight. Directions: the axes of the same. Radii stay. The vertices of a curve on a surface (137 → 134 → 136 → 45) are in the surface's own u and v: they stay but for a stretched plane, and a mirrored round surface's angle runs the other way. −31415800000000 is a number left out. Tolerances (14, 16, 18, 137) grow with a stretch
- [ ] 🟡 **Mirroring and stretching a part** — binary — Rodeo: writes — a mirror leaves a sheet body facing the other way (its edges run round it as they did) and turns over the sense of its round faces; a solid would be inside out, so only sheets (body type 3) are mirrored. A stretch is refused with a circle, ellipse, cylinder, cone, sphere or torus in the part. Checked by meshing 516 bodies after eight moves each against their own meshes moved: the same but for 5 stretched ones, on bodies whose own mesh changes as much with the chord (cadmpeg's)

### Node types (decoded by cadmpeg)

Code: `web/vendor/cadmpeg-xt/cadmpeg_xt.d.ts`, `web/scripts/cadmpeg-wasm/src/lib.rs` (`face_groups`, `bounding_diagonal`)

- [ ] 🟡 **BODY** — both — Rodeo: reads (through cadmpeg) — `face_groups` walks each body's regions and shells to group faces, so the faces of one body are meshed together under the cap (1/(2n) each)
- [ ] 🟡 **REGION** — both — Rodeo: reads (through cadmpeg) — walked from a body to its shells in `face_groups`; regions of a body with no shells contribute no faces
- [ ] 🟡 **SHELL** — both — Rodeo: reads (through cadmpeg) — `shell.faces()` gives each shell's faces; a face on two shells is counted once
- [ ] 🟡 **FACE** — both — Rodeo: reads (through cadmpeg) — tessellated (`tessellator.face(id)`), corners as flat x, y, z in millimetres, nine numbers a triangle. A refused face is filled from its boundary when the caller gives the body's wireframe (`patched`, `wire.rs`; see below), else skipped and reported (`refused`, the reason, up to 200 reasons then `... N more`). No face takes more than 20,000 vertices: one with a crease the angle limit can't meet took 124 s to reach 200,000 (2026-12-27). Face colour and attributes not read
- [ ] 🟠 **LOOP** — both — Rodeo: — cadmpeg builds loops for the tessellator; its layout is known (15), its fields aren't used
- [ ] 🟠 **FIN (fin, the coedge of an edge in a loop)** — both — Rodeo: — cadmpeg builds them; its layout is known (17), its fields aren't used
- [ ] 🟠 **EDGE** — both — Rodeo: — cadmpeg builds them for the tessellator; its tolerance is known (16); Rodeo's own edges in `core/faces3d` are Vectorworks', not Parasolid's
- [ ] 🟠 **VERTEX** — both — Rodeo: — cadmpeg builds them; its tolerance is known (18)
- [ ] 🟡 **POINT** — both — Rodeo: reads (through cadmpeg) — the points of all vertices give the model's bounding box, whose diagonal sets the chord tolerance (`bounding_diagonal`); a body with no extent is an error
- [ ] 🟡 **PLANE surface** — both — Rodeo: reads (through cadmpeg) — tessellated; refusals counted and reported
- [ ] 🟡 **CYLINDER, CONE, SPHERE, TORUS surfaces** — both — Rodeo: reads (through cadmpeg) — tessellated; which of these the tessellator refuses is not recorded by Rodeo (the report gives the reason per face, which Rodeo doesn't keep)
- [ ] 🟡 **B-spline surface (rational and not)** — both — Rodeo: reads (through cadmpeg) — tessellated; whether the tessellator refuses some spline faces is measured per body only through the `refused` count
- [ ] ⬜ **Offset, sweep, spun, blend and other procedural surfaces** — both — Rodeo: — cadmpeg may tessellate or refuse; not measured here. The Vectorworks check "a body that is a sweep's is not queued" is about Vectorworks' own edges, not these
- [ ] ⬜ **Line, circle, ellipse, B-spline curves (the edges' curves, pcurves)** — both — Rodeo: — cadmpeg uses them for the tessellator's edges; Rodeo doesn't read them
- [ ] ⬜ **Attributes (ATTRIB_DEF, ATTRIB records on faces, edges, bodies)** — both — Rodeo: — their layouts are known (79 to 84, 98); what an attribute does when its owner turns, scales, moves or is mirrored is the first four of eight bytes of its definition, 0 in every body seen (a part with another isn't moved). Colours, names and PMI kept as attributes are not read
- [ ] ⬜ **TRANSFORMATION records** — both — Rodeo: — not read; the bodies come in untransformed in their own frame, and Vectorworks' section 0 box is what Rodeo checks against
- [ ] ⬜ **Sheet and wire bodies** — both — Rodeo: — a body with faces that don't close is meshed as far as its faces go; no check that sheet bodies are meshed whole
- [ ] 🟠 **Tolerances (per vertex, edge or face)** — both — Rodeo: — where they are is known (14, 16, 18, 137), and a stretch scales them; not used to mesh: the tessellator's chord and angle are Rodeo's own (0.002 of the diagonal, 20 degrees)

### Rodeo's use: triangles, fitting and the cap

Code: `web/packages/vwx/src/parasolid.ts` (`fitXt`, `xtScale`, `applyXt`, `meshJobs`, `drainXt`), `web/src/convert/xtNode.ts`

- [ ] 🟡 **Tessellation settings** — both — Rodeo: reads — chord 0.002 of the body's diagonal (`XT_CHORD_REL`), normals up to 20 degrees (`XT_ANGLE_DEG`), a cap of 5,000,000 triangles per body (`XT_MAX_TRIANGLES`; over it the body keeps its edges' faces)
- [ ] 🟡 **Power-of-ten fit to the body's box** — both — Rodeo: reads — the scale is the power of ten nearest the ratio of the body's box diagonal to the mesh's; the scaled mesh must lie within 1% of the diagonal of the section-0 points' box at both corners, or reach past it by up to 3% (a face bows out past the edges the points lie on), else refused (`box`)
- [ ] 🟡 **Area rule** — both — Rodeo: reads — decoded faces are kept only where they cover at least 1.01 times the area of the faces the body's edges make (`XT_MORE_AREA`); the same area means the same faces made finer, less means cadmpeg left faces out
- [ ] 🟡 **Batches and trapping** — both — Rodeo: reads — 50 bodies a batch (`XT_BATCH`); a WebAssembly trap (cadmpeg is built with `panic = "abort"`) fails its batch and no later body is meshed in that page (`stopsAfterTrap`)
- [ ] 🟡 **Held tokens for big files** — both — Rodeo: reads — a body whose Parasolid data is held in a source file of over 256 MB is read back from its held token (checked in `parasolid.check.ts`)
- [ ] 🟡 **Drawing's use of the faces** — Vectorworks section 19 (see vwx-objects) — Rodeo: reads — a body's edges' faces are drawn first; the decoded faces replace them only when they pass the fit and the area rule

## Open questions

- **Text `.x_t`.** cadmpeg at 4d75f541 knows the node layouts of base schemas 11000, 11004 and 13006, and a few others' by number. The one public text file tried, a cylinder IronCAD wrote in a newer schema with no embedded base, comes in with no faces, so Rodeo refuses it as empty. A text file on base 13006 is not checked: none public was found.
- **Which programs' files read.** Bodies on base 13006 with their schema embedded read (SolidWorks, NX and Onshape write those). Which text schemas NX, Solid Edge and SolidWorks export by default is not measured.
- **Schema keys in use.** The bodies of Vectorworks NURBS surfaces are on base 13006, schemas 2500176 to 3801180 (2,978 bodies, 2026-12-31); the other solids' keys aren't listed. The survey's catalogue (parasolid-kit) lists the keys SolidWorks, iCAD and Onshape write; a Vectorworks key would tell which profile applies.
- **Refusals.** Measured 2026-12-27 on the 446 bodies of the public Dover Dam drawing whose edges don't make all their faces (6,593 faces). The module of 2026-11-09 refused 230 faces and decoded nothing of 11 bodies; the one at cadmpeg 98f2ce90 refuses 30 of all 6,593 and decodes every body, and the wireframe fills 22 of the 30. What it refuses: a face with an edge whose curve is undecoded ("the edge has no parameter range"), a blend or undecoded surface it can't run a point back onto, and a face with a loop left out ("does not state its boundary in full"). The 8 left are the last kind, on a cone, a cylinder and six planes: the loop left out isn't looked into. Which node keeps it is open.
- **Units.** Metres are converted to millimetres inside cadmpeg, and Rodeo's fit then accepts only a power-of-ten factor. A body whose stream is in a different unit than its section 0 gives no faces (`box`), and nothing says which unit the stream holds.
- **Procedural surfaces.** Whether cadmpeg tessellates offset, sweep, spun and blend surfaces, and how the Vectorworks bodies that are such surfaces come out, is not measured.
- **Text and binary parity.** Whether the same body in `.x_t` and `.x_b` tessellates the same is not checked.

## Next

1. Try real `.x_b` files from SolidWorks, NX and Onshape, whole parts and assemblies. Moves the version row.
2. Give a text file whose schema has no known base a layout (the survey's catalogues list the profiles), starting with IronCAD's cylinder. Moves the text open question.
3. Keep the schema key of each body in the drawing's record (not only the body's bytes), and check Vectorworks' keys against parasolid-kit's catalogue. Moves the schema-key line from 🟡 to ✅.
4. Find why a face's loop is left out ("does not state its boundary in full", 8 faces of 6,593 on Dover Dam). Moves the refused-face lines.
5. Read the partition and delta streams of a standalone `.x_p` and `.x_d`, starting from the sldprt decoder. Moves the partition and delta lines from ⬜.
6. Read the TRANSFORMATION record and check a body placed by a transform against its section-0 box. Moves the transformation line.
7. Test the procedural surfaces (offset, sweep, spun, blend) with a public corpus body, and say which are tessellated. Moves the procedural-surface lines from ⬜.
