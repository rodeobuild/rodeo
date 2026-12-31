# The .vwx file format (Vectorworks 2018+): working notes

This page describes the Vectorworks `.vwx` format Rodeo reads and writes; Rodeo's own `.rodeo` file is described in [docs/RODEO-FORMAT.md](docs/RODEO-FORMAT.md).

Reverse-engineered from one file: saved by Vectorworks 2022 SP3 (internal
version 27.0.3, build 636848), originally created in VW 2018 (23.0.2). Facts
marked **confirmed** were checked against the whole file (every record parses,
geometry renders correctly). Facts marked **likely** fit the data but could not
be checked in Vectorworks itself.

All multi-byte values are little-endian unless stated otherwise.

## 1. Container

| Offset | Type | Meaning | |
|---|---|---|---|
| 0x00 | u32 **BE** | settings block length (0x9e0) | confirmed |
| 0x08 | u32 **BE** | settings block offset (0x94) | confirmed |
| 0x0c | u16 **BE** + ASCII | `VW23.0.2 VW27.0.3`: created-with / saved-with versions | likely |
| 0x20 | ASCII | serial / licence string | likely |
| 0x3a | ASCII | `VectorWorks` signature | confirmed |
| 0x50 | u32 **BE** | build number (636848) | confirmed |
| 0x54 | u32 **BE** | the file's size, in each of 387 public files and a private sample of 1.7 GB. **Not in a file of 2 GB or more**: one of 3.2 GB (known only from the reader's refusal) had under 0.05 MB here, so most likely 0; no other header field nor any in the settings block holds the size in a smaller file. Such a file is whole when its chunks end where it does and its records where they do | confirmed below 2 GB |
| 0x58 | u32 **BE** | where the preview picture is: the header's length (0x94 + the settings block's) + its offset in the decoded record stream. It is 114 bytes into an aux record of type 76 (`TDMD`, tag `rvpd`), at u32 1 and `gepj` ("jpeg" backwards), then a JPEG and six zero bytes. openvwx preserves it as it is, so it is out of date once records before the preview change length | confirmed (359 of 359 public files) |
| 0x5c | u32 **BE** | the length of that block: the record's length − 120 | confirmed (the same files) |
| 0x60 | u16 | zero | confirmed |
| 0x62 | ASCII | `BUILD: 636848`, zero-padded to 0x8e; the same offset in every save from 2008 to 2027 (blank.ts writes it there too); the byte at 0x8f differs between files | confirmed |
| 0x94 | bytes | settings block (units "Millimeters", area/volume units, display prefs); first u32 is its own length | confirmed |
| 0x94 + 0xfc | f64 × 2 | in the settings block: the document's page, width then height in inches (Letter's printable area, 8.14 × 10.65, in every demo; A1 in a private sample); where design layers' page sits is not known | likely |
| 0x1ac | f64 | the length unit in an inch: 25.4 for Millimeters; 1 for Feet & Inches, which counts in inches | confirmed (a private sample in millimetres, every demo in feet and inches) |
| 0x1b4, 0x1bc | f64 | the area unit in a square inch and the volume unit in a cubic inch (0.0254² for Square Meters, 1/144 for Square Feet; 0.0254³ and 1/1728 for cubic) | confirmed |
| 0x1c4 | u16 | 2 for Feet & Inches, 0 for millimetres | likely |
| 0x1c6 | UTF-16 × 21 | the length unit's name ("Millimeters", "Feet & Inches"), zero-ended; a shorter name leaves the end of a longer one after its zero | confirmed |
| 0x1f0, 0x202, 0x214 | UTF-16 × 9 each | the unit's mark ("mm"; `"` for feet and inches), the feet mark (`'`) and the separator between feet and inches (`-`); the last two are empty in millimetres | confirmed |
| 0x226, 0x242, 0x260 | u16 | inches in a foot, and its square and cube, for feet and inches (12, 144, 1728); 1 in millimetres | likely |
| 0x228, 0x246 | UTF-16 × 13 each | the unit squared and cubed (" sq mm", " cu mm"; " sq ft" and " cu ft" for feet and inches) | confirmed |
| 0x264 – 0x276 | u16s | differ between the two unit sets seen (rounding and display options, probably); left as they are | |
| 0x278, 0x2a2 | UTF-16 × 21, × 13 | the area unit's name and mark ("Square Meters", " sq m") | confirmed |
| 0x2c0, 0x2ea | UTF-16 × 21, × 13 | the volume unit's name and mark ("Cubic Meters", " cu m"); the units end at 0x304 | confirmed |
| 0x94 + len | chunks | body, see below | confirmed |

The units rows are file offsets inside the settings block; they are the same in
every file seen (2023 to 2026). openvwx takes the unit's name from 0x1c6 when
it is printable, zero-ended text, the size at 0x1ac is positive, and a unit
it knows has its own size there; otherwise it falls back to the first word in
the block. File > Document Settings > Units writes 0x1ac to 0x304 for one of
nine units (millimetres to kilometres, inches, feet, feet and inches, yards,
miles), with the area and volume units openvwx shows for it, and leaves the
fields from 0x264 to 0x276 alone (written by openvwx, unconfirmed in VW).
The change is one undo step, and collaboration and timelapses carry it as a
header patch beside the record splice (`WireOp.header`); two header changes
made at the same time clash.

**Body**: repeated `[u32 compressed_size][raw Snappy block]` until end of file.
Each Snappy block decompresses to 1 MiB or more: one long write (a picture, a
mesh) gets a block of its own, up to 23.6 MiB in the 364 public files read. The
last one is shorter.
Concatenated, they form the **record stream** (9.2 MB for a 3.5 MB file).
Chunk boundaries do not line up with records. Any valid Snappy encoding is
accepted when reading; openvwx re-encodes with its own compressor and the
stream round-trips byte-for-byte.

### 1.1 Vectorworks 2013 files (packages/vwx/src/legacy.ts)

Measured on one file saved by VW 18.0.5 (2013, build 208827), 8,602 records;
§1.2 and §1.3 have the 2016 and 2017 layouts. The header up to 0x94 is laid out as above
(here a 0x880-byte settings block, with the length unit as ASCII text, not
UTF-16). The **body is the record stream itself, uncompressed**: walking u32
sizes from the body's start lands exactly on the end of the file. Records
have a **0x28-byte header** and no GUID; the 2018+ header's fields are there,
narrower (2013 → 2018+): size u32 +0x00 → u64 +0x00; next mark u32 +0x04 →
u64 +0x08; aux pointer u32 +0x08 → u64 +0x10; type +0x0d → +0x19; name index
+0x0e → +0x1a; flags +0x13 → +0x1f; class +0x14 → +0x20; by-class +0x18 →
+0x24; owner u32 +0x1a → u64 +0x26; ten bytes +0x1e → +0x2e (meaning not
known). The body starts at +0x28 (2018+: +0x50). A terminator's body is a u32,
the offset of its parent (722 of 723). The tree builds from the owners as in §2.

Bodies, 2013 against 2018+ (record offsets):
* Same layout from the body on: lines (2; a u32 tail at +0x60 is 2018+'s
  +0x88), loci (9, 17), line markers (125, values of the "drawn" byte not
  understood), aux records (76), the palette (80).
* No u32 material slot (2018+ +0x88): rectangles, polygons, polylines, arcs,
  rounded rectangles, symbols, lights; the attribute block and plan box sit
  0x28 earlier, the fields after the slot 0x2c earlier (rectangle origin
  +0x60, polygon count +0x62 and vertices +0x64, symbol matrix +0x6a).
* Type 4 is an oval: a rectangle's layout, the ellipse inside its frame (centre at the frame's centre, radii half its sides along its own axes). In plan it is an arc over the whole ellipse when the axes lie on x and y, else a closed polygon; planar.oval.asym's DWG ellipse matches (2026-12-07).
  Its stored bounds are the frame's corners', turned or not, as a rectangle's.
* Text (10): 16 bytes of point sizes fewer before the font; chars UTF-16LE.
* Name table (55): count at +0x30, entries from +0x78, each 68 bytes: a u32
  index and a 64-byte slot holding a u8 length, that many Mac OS Roman bytes
  and whatever the slot held before (the end of a longer name, colour
  indices, sometimes a braced GUID). The body is exactly 0x50 + 68 × count
  in the 2013 file (419), three 2016 files and a 2017-format file (180).
* Classes (94, 112 bytes), layers (31, 764 bytes, name as a u8 length and Mac
  OS Roman at +0x9c), fonts (74, 262-byte entries of Mac OS Roman) and record
  formats (47, 70-byte fields) are shorter than 2018+'s and are rebuilt.

openvwx converts each body to the 2018+ layout (legacyDoc.ts, legacyShapes.ts;
an oval becomes the arc record of its whole ellipse) and gives the drawing a
2018+ header with the file's units, so saving writes a 2018+ file. Left out,
with what they hold: 3D objects (24, 34, 38, 42, 84, 111 to 114), images (14),
record data (48: plug-ins keep their drawn geometry), worksheets (18),
textures (97), preview images (119), wall styles (127), the document header
(33), and records of other types neither converts that hold nothing. Other
containers of unknown types keep their 2013 bodies.

### 1.1a Vectorworks 2010 files (packages/vwx/src/legacyOld.ts, legacy.ts's 2010 path)

Measured on one private sample (2026-12-12): saved by VW15 (Vectorworks 2010), format 153 (u16
big-endian at 0x36 = 0x0099; 2013 is 175). Its settings block is 0x858 bytes at 0x94, the body
starts at 0x8ec. The body is the 2013 record stream: walking u32 sizes lands exactly on the end of
the file (11,947 records, marks 0x05792ca4 or 0 as in 2013, a 0x28-byte header with type at +0x0d,
name index at +0x0e, flags +0x13, class +0x14, owner +0x1a). The differences are in the bodies,
all 8 bytes or fewer:

* **Attribute block, 16 bytes** (+0x28 to +0x37; 2013's is 24). Style: a signed byte at +0x28 (2
  solid, 0 none, -n the line type n). Weight: a byte at +0x29, in mils (0 on most lines, drawn as
  the thinnest line). Colours: u16 indices into the colour table at +0x2a (fill fore), +0x2c (fill
  back), +0x2e (pen fore) and +0x30 (pen back); 256 is white, 257 black. Opacities: bytes at +0x32
  (fill) and +0x33 (pen). Fill pattern: a byte at +0x34. `attributes2010` lays them out as 2013's
  block. Most objects take their pen and weight from their class (by-class bits on 6,619 of 10,780
  drawables), so the class block below matters as much.
* **Plan box and what follows, 8 bytes early.** The plan box sits at +0x38 (2013: +0x40), and
  everything after it moves the same 8 bytes: a polygon's count is at +0x5a (2013 +0x62), its
  closed byte +0x59, vertices (y, x) from +0x5c; a line's tail (2013 +0x60) is gone, so a line is
  0x5c bytes. The shift holds for the sample's lines, polygons, polylines, arcs, rectangles,
  rounded rectangles, texts and groups (one closed polyline has the area a text beside it states).
* **Texts (10).** A one-line text: origin (y, x) at +0x74, baseline direction (sin, cos) at +0x84
  and +0x8c, vertical and horizontal alignment bytes at +0xb4 and +0xb5, character count at +0xc2,
  line count at +0xcc, font (its place in the font list) at +0xd4 with style bits at +0xd6, and
  the size as an f64 in world units at +0xda (the box height over 1.17 on all 530 texts). The
  characters are at the end as in 2018+: n advances, then n UTF-16 characters. `textBody2010`
  converts these. A text of more than one line (none in the sample, so its wrap width and fields
  are not measured) is left out and counted, not read with the 2013 text converter's offsets.
  Font (+0xd4): the index into the font list, 0 to 4 in the sample (texts: 232 index 1, 25 index 2,
  21 index 0, 17 index 3, 1 index 4; the names in §font list below). **Measured 2026-12-13.**
* **Layers (31), 692 bytes** (2013: 764). Name: length u8 at +0x94, Mac Roman from +0x95 (2013
  +0x9c). Visibility i16 at +0xd4 (2013 +0xdc). Scale f64 at +0xf4 (2013 +0xfc). Kind u8 at
  +0x22e (2013 +0x236): 1 design on all 8. No sheet layer is in the sample, so the fields after
  the kind (page, sheet title) are not measured; a sheet layer is left out with what it holds.
* **Classes (94), 108 bytes** (2013: 112). Name index at the header's +0x0e. Its attribute block
  is laid out as a drawable's, two bytes on: colours at +0x2a, +0x2c, +0x2e and +0x30, style byte
  +0x32, weight byte +0x33, pattern byte +0x34, opacities +0x39 and +0x3a. Visibility i16 at +0x6a
  (2013 +0x6e): -1 on four of 128 classes, 0 on the rest; what is on the hidden ones is not in the
  preview.
* **Name table (55)** reads with the 2013 layout (306 entries, as 2013's 68-byte entries).
* **Font list (74), 1,352 bytes: the 2013 layout** (measured 2026-12-13). A u16 count (5), then
  262-byte entries: u16 0, u16 font id (74, 0x4a, Arial Narrow; then 0 to 2 and others), a u8
  length and the 8-bit name (Arial Narrow, Arial, Arial Rounded MT Bold, Arial Black, Broadway).
  The 2013 converter (legacyDoc.ts fontBody) makes it 2018+'s list. Text fonts are its places.
  The record is exactly 2 + 5 x 262 bytes: nothing follows the entries.
* **Dash table (30), 5,874 bytes: the 2016/2017 layout, 18 entries** (measured 2026-12-13). A u16
  count (18), then 324-byte entries at +2: byte 0 kind (1 on 11 entries, 0 on 7: not known what
  0 means, the dashes are read the same), byte 1 the count of values, then 11 f64 values (90 bytes,
  paper inches as in 2013: a dash, a gap, ...), zeros, a u8 name length at entry +260 and the
  8-bit name at +261. The 18 names: "Dash Style-1" to "Dash Style-14", "Dash Style-16",
  "Dash Style-20", "HIDDEN" and "Dash Style-23". The number in a name is the line type's number:
  a drawable's style -n names "Dash Style-n" (the sample's drawables use -1, -2, -5 and -6, and its
  classes -6, -8, -13 and -14, all of entries that exist). The line types get name indices past
  the name table's (which holds names at the small indices, so the number cannot be the index),
  and the name table gets their names. Each line type's 2018+ body is 274 bytes: its 90 dash bytes
  at +16, the 16 bytes before them and the 2 after them are zeros here, the 2010 file not giving
  them (what they hold is not known). The line types are read as the 2016 path reads them.
  `legacyOld.ts` lineStyles2010. The outer roads of the sample draw dashed, as the preview does.
  Not settled: what the "HIDDEN" entry (no number, no drawable uses it) is for, and the 2010 records
  are not checked against a 2010 line type record (none in the file).
* **Colour table and palette (80).** Colour indices (u16 at +0x2a to +0x30) resolve through the
  file's own colour table: the NDCD aux record (76, 15,652 bytes; 608 entries, the sample's
  largest index in use is 547). The palette (80, 1,576 bytes: 256 RGB16 triples from +0x28) is not
  read: it differs from that table on 156 of its 256 entries (index 1 is #000011 there and #101011
  in the table; 7 is red in both), so it would colour wrongly if it were used. A TDMD aux record of
  57,600 bytes in the same file has "vrpd" where NDCD is: its layout is not read. Indices 256 and
  257 are white and black in the table too. Measured 2026-12-13.
* **Not measured, left out with what they hold:** record formats (47; 7 records), symbol definitions
  (16: 122, none placed, no instance record 15 in the file), line markers (125, 374 records of 60
  bytes: a 20-byte body, two 10-byte markers, the 2018+ body; see below), 3D bodies (112 and the
  rest), images, hatches and their children. The 2013 path converts markers and dimensions; the
  2010 path converts dimensions (63, 2 records: the 2013 converter from the shifted body, 476
  bytes; not checked against the preview, as both sit in the far-off cluster) and not markers.
* **Line markers (125), not converted.** Each 60-byte record's two 10-byte markers read as
  arrows: style 0 (a filled closed arrow in 2018+), size 0x0800 (1/8 inch) at +2, angle 15 at +4,
  and the bytes at +5, +6 are 2, 2. Byte +7 is 0x3f (361 markers), 0x40 (332), 0xbf (29) or 0 (18),
  not the 2018+ "drawn" 1. The converter that read them as 2018+ (byte +7 non-zero is drawn) put
  filled arrows on the north arrow and on the boundary, where the preview has open chevrons
  (checked against the preview 2026-12-13), so the markers are left out until their +4 to +7
  bytes are known.
* **Units.** The settings block names the length unit (display only), but the stored coordinates
  are millimetres (the polyline whose area a text states confirms it).
* **Measured against the preview:** two layers, one at 1:1000 and one in paper coordinates, match
  the preview's positions, proportions, text sizes and text places. One layer lies about 1.3e7 to
  2.3e7 mm from the rest and nowhere in the preview; it is read as the file says and is not
  verified. The 2010 path is taken for savedYear 2010, and for 2009, 2011 and 2012 files whose layer
  and class records have 2010's sizes (692 and 108 bytes, `unmeasuredNarrow`); no such file has
  been seen, and any other sizes are refused with the sizes found. Dimensions (63) are converted
  but not checked: both of the sample's are in the far-off cluster.

### 1.1b Vectorworks 2008 files (packages/vwx/src/legacy2008.ts, legacy.ts's 2008 path)

Measured 2026-12-21 on eleven public saves (`VW13.0.0` and `VW13.0.1`, the second name at 0x0e
being the saver; some created in 12.5 as `VW12.5.0 VW13.0.0`): the VectorScriptTools set, `kludge.vwx`
and an export of the kludge drawing. Not from a private sample.

* **Header.** Like 2010's: u32 BE settings length 0x858 at 0x00, offset 0x94 at 0x08, the version
  names at 0x0e, u16 BE format 146 (0x92) at 0x36 (2010: 153, 2013: 175; not read), build 88670 at
  0x50, the file's length at 0x54, `BUILD: 88670` at 0x62. The body is at 0x8ec in all eleven.
* **Body.** Uncompressed narrow records, the 2013 walk: u32 size, mark 0x05792ca4 (or 0 on a
  terminator), the 0x28-byte header with the object type at +0x0d, name index at +0x0e, flags at
  +0x13, class at +0x14, by-class flags at +0x18, owner pointer at +0x1a. Each file's sizes walk
  exactly to its end (55 to 1,179 records; the largest 2.4 MB). Confirmed on all eleven.
* **Layer (31): 628 bytes** (2010: 692, 2013: 764). Name length u8 at +0x94 and the name (Mac Roman)
  from +0x95, as 2010. Visibility i16 at +0xd4 and scale f64 at +0xf4 (1.0 in the design layers of
  the sample), as 2010. Kind u8 at +0x22e (1 on every design layer seen, as 2010). The 64 bytes
  2010 has after the kind are not in 2008's layer; what 2008's 69 bytes after the kind hold is not
  known (an f64 at the end on one layer, the rest zeros).
* **Class (94): 108 bytes**, the 2010 size. Its attribute block and visibility are read as 2010's
  (colours at +0x2a..+0x30, style byte +0x32, weight +0x33, pattern +0x34, opacities +0x39 and +0x3a,
  visibility i16 at +0x6a). Not checked against a class with a hidden layer, so visibility is by analogy.
* **Drawables: 2010's bodies with the 16-byte attribute block and the plan box at +0x38.** A line (2)
  is 92 bytes (2010's 0x5c), a rectangle (3) 136, polygons (5) 140 and 188, polylines (21) 164 to 308,
  a text (10) 250 to 1,194 bytes, a group (11) 144 and an arc (6) 158 bytes (the sizes seen in the
  eleven files). The copy group file's line has style 2,
  weight 28 mils, fill colours 257 and 256, opacities 100 and 100; the attributes of every
  drawn object of the eleven (rectangles, arcs, polylines, texts, groups) read sane (style 2 on all,
  fill pattern 0 or 1, weights 2 to 10 mils). Coordinates check out where they can: the extrude
  file's site plan steps 914.4 mm (36 in) between its columns of 698.5 mm (27.5 in) squares. The
  small preview pictures (type 119) in the files are of their textures and symbols, not of the
  drawing, so the drawing was not checked against a preview picture.
* **Text (10).** One-line texts read as 2010's (`textBody2010`): origin at +0x74, size an f64 at
  +0xda, the characters at the end. The Icon drawing's three texts "K", "S" and "P" sit inside its
  background rectangle (50.8 by 38.1 mm, two by one and a half inches), on the layers named ICONS.
* **Dash table (30): not read.** Its record is 8,298 bytes in the copy group file, with a u16 count
  of 12 at +0x28 (body start) and entries of 688 bytes (2 + 12 x 688 = 8,258); 2010's entries are 324
  bytes with a name at +260, and 2008's names were not found in the record (no "Dash" text). Every
  drawn object in the eleven takes a solid style (2), so no line type is made and a negative style
  would stay as it is. Not settled: the entries' layout, and what their 2-byte kind and count fields
  mean.
* **Symbol definitions (16) and plug-in objects (86): left out, counted.** Their sizes are 2010's
  (a symbol definition is 282 bytes here, 2013's body 250 bytes plus its 0x28 header: 290), but their
  bodies were not measured here. The lines inside
  them are kept out with their parent: 33 lines under symbol definitions and 76 under plug-in
  objects in the copy group file, and the kludge buttons (kludgebuttons.vwx, 12 plug-in objects) draw
  most of their geometry there, so only the file's five arcs are read.
* **Result.** All eleven public saves open with their layers, classes and drawn objects, none
  throws, and every object's bounds are within 1e6 mm. The object counts by kind are in
  `legacy2008.check.ts`'s output with `OLD_VWX` set. One file has no drawn object outside its symbols
  and plug-in objects (`dialog experiments.vwx`: 0 objects of 456 records).
* **Sheet layers (kind 2)**: three in each of copy group to another, dialog experiments and
  kludgebuttons, and none in the other eight. Like 2010's, they are left out with what they hold,
  and their page fields are not measured.
* **Colour indices past the table.** Drawables name pen colour indices up to 1,255 in those three
  files: 66 of 230 drawables in copy group to another, 46 of 143 in dialog experiments, 38 of 168 in
  extrude and edit method, 331 of 468 in kludgebuttons, and none of the other files (their indices
  stop at 257). The 2010 sample's colour table has 608 entries, and the 2008 files' own table
  (NDCD, aux 76) was not read, so the colours of these drawables are not checked. Whether their
  pen indices resolve through a larger table, or are not colours at all, is not settled.
* **Not settled.** Whether a 2008 file's plug-in objects (86) and symbol definitions (16) convert as
  the 2013 path's do.
* **Writing 2008 (2026-12-21, `write2008.ts`).** Measured on the same eleven saves: the layer's
  bytes after the kind (record +0x22f to +0x273) are constant in all of them except the varying
  ones at +0x230, +0x234, +0x236 and +0x238 to +0x247: +0x272 and +0x273 are 0x59 0x40 (the f64 100
  ending the record) and the rest zero. The header differs between the files in the licence
  serial at 0x20, the names at 0x0e and about 750 to 860 bytes of the settings block, so the writer
  uses the per-byte mode of the eleven header blocks, with the serial and names cleared.
  Not checked: that Vectorworks 2008 opens a file written this way.

### 1.2 Vectorworks 2016 files (packages/vwx/src/legacy.ts, packages/vwx/src/legacyMid.ts)

Measured on three public files saved by Vectorworks 2016 (VW 21.0.1, 21.0.2
and 21.0.3; builds 283922, 288897 and 301288; 95, 83 and 244 records, 422 in
all). **No file saved by 2014 or 2015 has been seen.** The 2017 format is
another layout again (§1.3). "3 of 3" below means every one of the three
files.

**Container** (3 of 3). The header up to 0x94 is §1's; the saved-with version
is at 0x0c as there, and the format number 186 is at 0x36. The major number is at 0x46, not
0x45: 21 in the four public 2016 saves (0x45 is 0 there; 13, 26 and 29 are the other years' values
FORMAT cites, not re-measured). The settings block's units are at 0x190 (§1.2 below). The settings block is 0x8a8 bytes
(2013: 0x880, 2018+: 0x9e0). Measured on the public 2016 saves (21.0.0 to 21.0.3; the circle save is build 278524): the pointers' high halves are nonzero (process addresses), which the reader drops and a 2016 writer cannot restore. The **body is the record stream itself,
uncompressed**, as in 2013: walking the sizes from the body's start lands
exactly on the end of the file.

**Units** (3 of 3, and the 2013 file). The settings block keeps the length
unit as three f64 (the length unit in an inch, the area unit in a square
inch, the volume unit in a cubic inch: §1's 0x1ac to 0x1c4), a u16 style (2
for feet and inches) and then the name as a length byte and 8-bit text. They
start at 0x190 in the 2016 files and 0x178 in the 2013 file. The name is in
the application's language (`Centimeter` in two files saved by a Dutch
Vectorworks) and can be followed by the end of a longer name it replaced
(`Feet & Inches` then `trings`), so openvwx tells the unit by its three sizes
and style (settings.ts `unitsBySize`), wherever in the block they are.

**Records** (422 of 422). Sizes and pointers are u64 and the header is **0x38
bytes: the 2018+ header (§2) without its GUID**, every field at its 2018+
offset (size +0x00, next mark +0x08, aux pointer +0x10, type +0x19, name
index +0x1a, flags +0x1f, class +0x20, by-class +0x24, owner +0x26, ten bytes
+0x2e). The body starts at +0x38. Every next mark is 0x05792ca4 or 0. A
terminator is 0x40 bytes, its body a u64 (37 of 37). The tree builds from the
owners as in §2 and ends with no list left open in each file.

**Bodies** are 2013's (§1.1) with their pointers grown to 64 bits:

| Type | 2013 body | 2016 body | 2018+ body | What differs from 2013 | Seen |
|---|---|---|---|---|---|
| layer (31) | 724 | 732 | varies | the two pointers at body +0x38 (the first and last record it holds) are 8 bytes each, so the name's length byte is at body +0x7c (2013: +0x74) and every later field 8 on | 3 |
| group (11) | 112 | 120 | 124 | the same two pointers; the 3D box follows them | 6 |
| plug-in object (86) | 260 | 268 | 280 (2021) | the same | 3 |
| symbol definition (16) | 250 | 258 | 292 | the same | 4 |
| lists 54 and 57 | 64 | 72 | 76 | the same (they end the body) | 3 each |
| extrude (24) | 232 | 240 | 244 | the same; 2018+ has its u32 material slot before them | 3 |
| sweep (34) | 264 | 272 | 276 | the same | 1 |
| solid (84) | 294 | 302 | 306 or 318 | the same, by its size (not read) | 1 |
| class (94) | 72 | 76 | 108 | the same to +0x29 in all seven; where the 4 more bytes sit is **not known** (none of the seven is hidden or grey, so both candidates for the visibility, +0x46 and +0x4a, are 0) | 7 |
| line (2), polygon (5), loci (9, 17), symbol (15), polyline (21), light (81) | | same size | | nothing: same size and the same field offsets | 3, 3, 1, 1, 6, 3, 3 |
| name table (55) | | | | nothing: count at body +0x08, entries from +0x50, each block within 2013's 64 bytes; the three parse one way to their counts (7, 9 and 30 names, none with a byte past 0x7f, so the 8-bit encoding is unconfirmed) | 3 |
| font list (74), record formats (47), palette (80) | | | | nothing: 262-byte font entries, 70-byte fields (19 formats), 1536 bytes | 3, 19, 3 |

**Not in any of the three files:** rectangles, ovals, arcs, rounded
rectangles, texts, dimensions, viewports, images, worksheets, sheet layers,
hidden or grey classes. Their 2016 layouts are unmeasured.

**What openvwx does.** A body is told by its records, not by the saved-with
version: u32 sizes with 2013's mark is §1.1's layout; u64 sizes is this one
when a list's terminator is 0x40 bytes (0x50: §1.3; 0x58: 2018+ records as
they are, never seen uncompressed in a file). A 2014 or 2015 file opens when
its body reads as one of these from end to end. Each body is made a 2013 one
(legacyMid.ts: the pointers narrowed) and then converted as §1.1 says, with
these differences:

* A layer must be 732 bytes and a class 76; a file with either of another
  size is refused, naming its year and the size, as its fields would be read
  from the wrong places.
* A class's visibility is whichever of +0x46 and +0x4a holds −1 or 2: under
  either reading of the four bytes the other place stays 0.
* Extrudes (240 bytes) and sweeps (272) get the 2018+ material slot at body
  +0x38 and come in as 3D: the three extrudes and the sweep of one file each
  build a solid the size of the 3D box its record stores. Of any other size
  they are left out, as are the other 3D types.
* A line type (96) takes its dashes from the dash table (30), as §1.3 says:
  one of the three files holds one, of the same 18 bytes as the 2017
  format's, and its table entry of the same name.
* The unmeasured types are read as 2013's only where the record itself fits:
  a rectangle, oval, arc or rounded rectangle of 2013's exact size (the 2017
  format's rectangles and arcs do have them); a text whose count and closing
  UTF-16 characters read as text (taken as 2013's one-line layout when its
  length fits that, and otherwise rebuilt from its box and characters, which
  are at the same places in the 2017 format's texts); a viewport whose layer and class list sits
  at 2013's place and ends the record, as it is (the 2017 format's viewports
  have 2013's length) or once two pointers are narrowed. Any other is left
  out, with what it holds. A dimension keeps only its attributes and plan
  box, as in §1.1.

Writing (write2016.ts, `writeFor2016`) inverts these: the 2018+ header's first 0x38 bytes, the body narrowed back to 2013 and its pointers widened to 64 bits, a class 4 bytes longer (its four new bytes are zero: where they sit is still not known), and the settings block of a 2016 save with the units rewritten. Round trip on the four saves: classes, layers, texts and groups differ only where the reader keeps no bytes. A container the year can't hold (a wall, a dimension, a plug-in object, a roof, a curtain wall, a symbol's contents) is written as a group (type 11) of its own children, so its lines and shapes come back; line types (96), dash tables (30), viewports, images and worksheets are left out.

A drawing read this way is marked converted (`DocumentInfo.converted`): it
opens without its file handle, so saving writes a new 2018+ file and the
original stays as Vectorworks wrote it. A file saved in 2014 to 2017 that
still fails says its year, and why in brackets.

### 1.3 The Vectorworks 2017 format (packages/vwx/src/legacy.ts, packages/vwx/src/legacyLate.ts)

Measured on one public drawing that Vectorworks 2022 (build 646432) exported
twice: for Vectorworks 2017 (26 MB, 41,942 records) and for Vectorworks 2021
(8 MB, 42,507 records, the 2018+ layout of §2). **No file that Vectorworks
2017 itself saved has been seen**; six error reports of files that failed to
open (14 to 18 November 2026) fit this layout by their record sizes (a first
record of 0x50 bytes or more, then records of 0x4c and 0x48 bytes: aux
records with a 4-byte body or none), and one of the six was saved by
Vectorworks 2017.

**An exported file's header.** Where a saved file has `VW<created> VW<saved>`
at 0x0e, both exports have `VectorWorks 191` (for 2017) and `VectorWorks 210`
(for 2021): a format number, not a version. The build at 0x50 and the byte at
0x45 (27) are the exporting Vectorworks 2022's. So the saved-with version
names no year for such a file (five of the six reports named none). The
settings block is 0x8b8 bytes, with the units as §1.2's.

**Records** (41,942 of 41,942). The body is the record stream, uncompressed.
Sizes and pointers are u64 and the header is **0x48 bytes: the 2018+ header to
the end of its GUID**, without the 8 zero bytes 2018+ has at +0x48. The body
starts at +0x48; a terminator is 0x50 bytes. Every next mark is 0x05792ca4 or
0, the sizes land exactly on the end of the file, and the tree ends with no
list left open.

**The pairing.** Both exports keep each record's GUID, so 32,720 records
pair by it; 9,135 more (mesh faces and 3D bodies, which have no GUID of their
own) pair by their place under a paired parent. "Every pair" below is every
pair of that type.

**Bodies, 2017 format against 2018+** (body offsets; the 2018+ record offset
is 0x50 more):

| Type | 2017 | 2018+ | Difference | Pairs |
|---|---|---|---|---|
| line (2), loci (9, 17), class (94), line markers (125), aux (76), palette (80), preview image (119), 27, 28, 44, 70, 79, 91, 100, 112, 123, 124 | | same | identical in every pair (aux: 14,627 of 14,676; those that differ are tagged data holding text) | 3,733; 73; 16; 469; … |
| rectangle (3), polygon (5), arc (6), text (10), group (11), polyline (21), extrude (24), mesh (40), solids (84, 111), lists 54, 57, 65, 78, 92 | n | n + 4 | no u32 material slot at +0x38; everything after it identical in every pair (a text but for six bytes of a pointer at 2018+ +0xa8, zero here) | 326; 312; 607; 573; 2,128; 1,979; 5; 3; 1,006; 5 |
| symbol definition (16) | 258 | 266 | the slot, and `01 00 01 00` at the end | 21 |
| plug-in object (86) | 272 | 280 | the slot, and `01 00 01 00` before the last four bytes | 1,026 |
| layer (31) | 742 | varies | no slot; the name in a 52-byte slot at +0x7c (a length byte and 8-bit text, four zero bytes before it) in the middle of the fixed part; the sheet title in a 128-byte slot at +0x266, to the end. 2018+: the slot, the fixed part without the name's 56 bytes, 16 zero bytes, then name and title as `u32 len + UTF-16` and a u32 0 | 19 |
| viewport (122) | n | n + 132 | the slot; two 64-byte text slots at +0xdc and +0x11c that 2018+ has as 128-byte UTF-16 slots (no length byte) at +0xe0 and +0x160. The layer and class list is at +0x264, as in 2013 (2018+: +0x2e8) | 26 (25 exact; one differs in one flag byte) |
| dimension (63) | 524 | 768 | the slot; leader and trailer text (`[` and `]` in all 18) in slots at +0xe6 and +0x126, UTF-16 at 2018+ +0x10a and +0x18a; 24 bytes from +0x166 at +0x1fa; 64 zero bytes at +0x17e that are 128 in 2018+ (+0x212); the rest from +0x1be at +0x292, and 32 zero bytes at the end. What the 32 bytes 2018+ has before the leader are is not known | 18 |
| record format (47) | 16 + 70 n | 16 + 136 n | the 16-byte head identical; each field's type (u16 +0) and name the same in all 3,416 fields, the number format a u16 at +4 (2018+: +6), the name a length byte and 63 8-bit characters at +6 (2018+: UTF-16 at +8). The value offset (u16 +2) differs in 3,120 fields: it counts into the record data, which 2018+ lays out wider | 85 |
| font list (74) | 2 + 262 n | 2 + 518 n | as §1.1: the three fonts made so are the 2021 file's | 1 |
| name table (55) | 0x50 + 68 n | | as §1.1; 172 of 180 names are the 2021 file's under the same index (the other 8 are plug-in names the 2021 export doesn't keep) | 1 |
| mesh face (41) | n | n + 6 | the slot; its u16 vertex count at +0x3a moves to just before its u32 vertex numbers (here from +0x78), leaving a zero u16 | 8,113 |
| 3D body (114) | n | n + 10 | ten more bytes at the start (`01 0d` or `02 0d` and mostly zeros; all zero in 26); the rest identical | 1,012 |
| slab (71) | 184 | 190 | the slot and two zero bytes at the end | 1 |
| line type (96) | 18 | 274 | see below | 1 |
| record data (48) | | | values and text laid out differently; not worked out | 1,151 |

**Line types.** A line type (96) is 18 bytes and holds no dashes. They are in
the drawing's dash table, a type-30 record 2018+ doesn't have: a u16 count,
then 324-byte entries, each 90 bytes of dashes (`01`, a count byte, then up
to 11 f64), zeros, and the name in a slot at +260. The 2018+ line type is the
18 bytes with the entry of its name put in after the first 16, and 166 zero
bytes at the end: the body made so is the 2021 file's, byte for byte.

**Not in the drawing:** ovals, rounded rectangles, symbol instances, sweeps,
multiple extrudes, lights, images, worksheets, textures. Their 2017 layouts
are unmeasured.

**What openvwx does** (legacyLate.ts). Each body is made the 2018+ one the
table gives. Rounded rectangles, symbols and sweeps are taken as 2018+'s
without the slot only at the size 2013 and 2016 files give them (120, 196,
272), a light (81) is 316 bytes with no slot, and an oval (4) is slotted as a
rectangle is (🟠: inferred, no 2017 oval measured). Components (69, one
block), the style lists 102, 107 and 127 at 74 bytes, and types 77 and 26
are read at their 2021 sizes (the scenedock pairs; 🟠 for each shape).
Left out, with what they hold: record data (48), wall and roof style lists
beyond 74 bytes (107 and 127), profile caches (42), a type 2018+ doesn't have
(128), images (14), worksheets (18), multiple extrudes (38) and textures (97).
A layer must be 742 bytes, or the file is refused with the size.

**Writing 2017** (packages/vwx/src/write2017.ts, checked by write2017.check.ts).
Run on the 2021 export of the same drawing, `writeFor2017` makes 42,508 records
against the 2017 export's 41,942; 41,855 pair (by GUID, or by place under the
paired parent). 40,628 of the pairs are byte for byte; the rest are the 2018+
bodies with no 2017 inverse yet (record data 48, the 2021-only groups 11 and
their terminators, 3D bodies 82, the TDMD 76 with its ccDT and ldom keys, and
the 229-byte slabs of roof faces and floors).
Measured on the way: a terminator's 2017 body is the owner pointer at +0x26
(its GUID's first eight bytes are not, as first thought); a text's six-byte
pointer at 2018+ +0xa4 is zero; a font's flag byte at +260 is 1; the name table
drops the empty name at index 0, which 2017 never has. Read back, the 2017
export written by Rodeo again gives 33,809 pairs, all byte for byte, and opens
with the same layers, classes and objects per kind as Rodeo reads the export
(the 2021 file has 50 more groups than the 2017 export does). Not written:
record data (48), the 2021-only records above, and the settings block beyond
its length (not mapped to 2017's fields). A file made so is not opened in
Vectorworks 2017.

**Checked as drawn.** The converted 2017 file and the 2021 file export all 19
layers (5 design layers, 14 sheets with their viewports, sections and
dimensions) to the same SVG, byte for byte, and build the same 3D model (80
meshes, 50,852 triangles, identical).

### 1.4 The Vectorworks 2018 and 2019 format (packages/vwx/src/legacy.ts, packages/vwx/src/legacyEarly.ts)

Vectorworks 2018 and 2019 save the record stream uncompressed, under 2017's
0x48-byte headers (§1.3): u64 sizes, the GUID at +0x38, the body at +0x48, a
terminator of 0x50 bytes. Snappy chunks and the 0x50-byte header of §2 came
later. So a file these versions saved isn't the "2018+" layout openvwx was
written against, though its bodies are close to 2017's.

Measured on four public drawings a newer Vectorworks saved twice, for 2018
(header `VectorWorks 195`, build 679396) and for 2022 (the layout of §2):
243,964 records pair by GUID. Checked against two files Vectorworks 2019
saved itself, which read the
same way.

**Told from 2017** by the name table: 2017's is §1.1's (8-bit names in fixed
entries); this one is UTF-16, and so is all its other text (layers, the font
list, record formats, viewports), which therefore needs no conversion.

**Bodies, 2018/2019 against 2018+** (body offsets, as §1.3):

| Type | 2018/19 | 2018+ | Difference | Pairs |
|---|---|---|---|---|
| line (2), loci (9, 17), class (94), aux (76), palette (80), font list (74), record format (47), preview image (119), texture (97), gradient (120), 26–28, 33, 39, 44, 49, 59, 61, 62, 70, 77, 79, 91, 93, 106, 108, 109, 112, 115, 121, 123–125 | | same | identical, or differing only in bytes openvwx doesn't read: attribute byte +0x05 (0 here), stale pointers and padding, palette colours (2022 has slightly different ones), cell flags | 249; 15,450; 115; 124,097; … |
| rectangle (3), polygon (5), arc (6), group (11), image (14), worksheet (18), polyline (21), extrude (24), layer (31), solids (84), lists 51, 54, 56, 57, 60, 65, 78, 92 | n | n + 4 | no u32 material slot at +0x38 | 159; 76; 50,358; 18,332; 1,198; 4; 11,326; 46; 14; 4; … |
| text (10) | n | n + 4 + 12 r | the slot; u16 line count at +0xac, u16 style-run count r at +0xae, the line table from +0xb4, then one 26-byte block per run whose first four bytes are two u16 point sizes, as every year up to 2021 has them; Rodeo keeps the two f64 of 2022 on (unrounded there, 7.08 for 7) | 20,377 (20,376 exact but for the sizes) |
| 3D polygon (25) | n | n + 6 | the slot; the u16 corner count at +0x3a (after the closed byte) moves to +0x7c, just before the corners | 42 |
| hatch (66) | n | n | u16 line count at +0x04 and ground colour at +0x06, the other way round | 8 |
| name table (55) | | | u32 count at +0x08, then from +0x18 count 12-byte entries (u32 index, 8 zero bytes), 4 bytes, then the names in the same order as `u32 len + UTF-16` | 4 (every name the 2022 file's under the same index) |
| symbol definition (16), plug-in object (86) | 258, 272 | | as §1.3; 2022 has 90 and 98 more bytes, but openvwx reads both shapes | 892; 3,666 |
| line type (96) and dash table (30) | 18 (2018 saves), 274 (2019 saves) | 274 | 2018: as §1.3, but the dash table's entries are 268 bytes and the names follow them as `u32 len + UTF-16`. 2019: the line type already has the 2018+ body (274 bytes, the dashes in it, as §1.3's 2018+ shape) and there is no dash table; kept as it is (measured 2026-12-20 on two public 2019 saves, 5 types) | 14 |
| 3D body (114) | | | 2017's layout (§1.3); 2022 drops the cached body, so the pairs can't compare it. The converted bodies build the same 3D (95 meshes, 688 triangles) as the 2022 file | 30 |
| record data (48) | n | n | kept as it is: a field count of 0 at +0x04 and no per-field bytes, the values from +0x06, as the 2018+ reader takes a count of 0; a count other than 0 is not converted | 55 (every value equal; 2022 keeps a per-field byte in two) |
| slab and wall components (69) | 2 + 280 n | 2 + 284 n | a u16 count, then blocks; in each block the u16 at +0x86 moves to +0x80, the six bytes from +0x80 move to +0x82, and four zero bytes come in at +0x88 (so the layer edges at +0x8a and +0x92 land at +0x8e and +0x96) | 4 (Mac exact; Windows equal but the 128-byte name, zeros in 2018 and a path in 2022) |
| roof, slab and wall styles (102, 107, 127) | 78 (2018), 74 (2019) | 450 | read as 2021's 74 bytes, 2018's without the 4 at +38; the 2022 body only known for the defaults | 6 |
| profile caches (42) | | | left out | |

**Not in the pairs:** viewports (122), slabs (71), meshes (40, 41), NURBS
(111), dimensions. One viewport (Vectorworks 2019) is 2018+'s without the
slot: its scale, view matrix and layer and class list land where §7 has
them. A slab (186 bytes) and mesh faces fit §1.3's rules by their sizes.

**Checked as drawn.** The converted 2018 files export 13 layers to SVG: 9
the same as the 2022 file's byte for byte, the rest differing only where
Vectorworks 2022 itself changed the drawing (palette colours, Marionette
results it computed again).

**Writing them (packages/vwx/src/write2018.ts), measured 2026-12-21.** The reader's
bodies run backwards, type by type. Round trip on the 2018 and 2019 saves Rodeo reads
(four 2018 saves, the 2019 survey drawing and two more 2019 saves): every record that
reads comes back byte for byte, its GUID kept, except that the list mark before a record
the reader drops is set to 0 as the reader sets it. Facts found on the way:

- The name table of 2018 has twelve zero bytes at +0x0c, the index list from +0x18 (index
  u32, eight zero bytes), four zero bytes after the list, then the names.
- A dash table entry is 268 bytes: the 90 dash bytes first, then 178 zeros. The table
  (30) is a record of the document's list, after the name table (55); the Ladybug 2018
  export has none (no line types).
- A 2018 line type keeps 108 bytes of the 274-byte 2021 one (its first 16, the dashes, and
  the two bytes at +0x6a that the reader's 18-byte body holds); the rest of the 2021 bytes
  are lost in 2018, and no 2018 save holds them.
- A terminator is 0x50 bytes on disk (its body the u64 Vectorworks writes; a pointer in the
  export, not zero).
- A 2018 save's settings block is 0x9c0 bytes (its own length field and the header's both
  say so; BeamAngles and the Ladybug export agree); a 2019 save's is 0x9d4. The settings
  block of 2018 differs from 2022's in places (fonts and names shift), so the year writer
  cuts the 2021 block to length and keeps its first bytes: not Vectorworks' own block.
- Exports write `VectorWorks 195` (2018) or `VectorWorks 199` (2019) at 0x0e, the format
  number at 0x36, and the BUILD text zeroed; the file size at 0x54 is the file's.

Compared with Vectorworks' own 2018 export of the Ladybug install (the 2022 save written for
2018 by the same rules, 2022 taken as 2021): the pointers in the record header (+0x10 aux
list, the terminator's body) and the state byte (+0x05 of a body) differ, as session bytes
do; the export writes 1 where the 2022 save has a pointer in the aux list (not checked
further). The 2022 save holds 29 type 11 lists (29 terminators, 116 type 76 records) the
2018 export does not write, and one type 88 record; they are written here and not
identified. Symbol definitions and plug-in objects differ in length between 2022 and 2018 (2022
is 90 and 98 bytes longer), so the 2021 rule is wrong for them.

**Ovals and lights (measured 2026-12-21, oldYearExport.check over the 187 rosetta sources).** An oval (type 4)
is a rectangle's layout, so it has the material slot: 108 bytes in 2021 and 104 in 2018 and 2019. The 2018
reader kept it as type 4 with its 2018 body but then renamed it an arc (type 6) through the 2013 path, which
read the body as a whole-ellipse arc and lost the object; 2018 and 2019 now keep type 4. A light (type 81)
has a 316-byte body in 2021 with no material slot (the 396-byte light records of §1.3), so 2018 and 2019 keep
it at 316 too; the reader had put a slot in, which made openVwx read the light as an unknown object. The
2018 size of a light and of an oval is not measured from a 2018 save (no native 2018 file in the set has
one), only the rule; the check says so. Before and after, per year, the same 187 sources open with the same
objects: 2019 and 2018 went from 157 to 187 (lost: arc 34, polygon 6, light 4, all now kept). 2017 went from
147 to 149 (its 4 lights kept) and 2016 is unchanged at 74.

### 1.4a The Vectorworks 2020 format (packages/vwx/src/legacy2020.ts)

Format number 203 (u16 BE at 0x36). The body is packed as §2 (Snappy chunks,
0x50-byte record headers), but most record bodies are still 2018 and 2019's
(§1.4). Against 2021's:

- Drawn objects have no u32 material slot at body +0x38 (record +0x88), so
  every later field is 4 bytes early. Seen in types 3, 5, 11, 16, 18, 21, 24,
  25, 31, 54, 56, 57, 60, 63, 65, 78, 84, 86 and 122; a rectangle is 184 bytes
  and its frame starts at +0x88.
- Text (10) keeps two u16 point sizes per style run (a 26-byte run), as 2021 does
  too; 2022 on has two f64s (38 bytes), which is what Rodeo keeps.
- Components (69) are 280-byte blocks, 284 in 2021.
- 3D bodies (114) start 10 bytes later.
- 3D polygons (25), symbol definitions (16) and plug-in objects (86) differ
  from 2021's by the slot alone, unlike 2018's.
- The name table, hatches, line types, record formats and the style lists (102,
  107, 127, 74 bytes) are 2021's already.
- The settings block is 0x9dc bytes, 4 fewer than 2021's; which 4 is unknown.

Measured on one public save; it has no twin in another year. Rodeo converts the
records to 2021's as the file opens and saves under format number 210. Files
that Rodeo saved as 2020 before 2026-12-22 can hold some records in 2021's
layout; they are told apart by size where the type allows it.

### 1.5 Saving for an older Vectorworks (packages/vwx/src/yearExport.ts)

Every year from 2021 on uses the layout of §2 (Snappy chunks, 0x50-byte record
headers), but a few record types change shape from one year to the next, and
a Vectorworks won't open a file whose header names a later year. `exportForYear`
makes a drawing the file Vectorworks itself writes with **File › Export ›
Export Vectorworks 20xx**, for 2023, 2024, 2025 and 2026.

**Status: matches Vectorworks' own exports record for record on the public
rosetta corpus; not opened in Vectorworks by these checks.** A Vectorworks
2026 user reported on 2026-12-18 that 2027 drawings exported for 2026 open
there; the other years have no such report. No Vectorworks was at hand, so
every rule below was measured and then checked on files Vectorworks wrote:

- **rosetta** ([github.com/lkraider/vwx-rosetta](https://github.com/lkraider/vwx-rosetta),
  Apache-2.0): 186 small drawings made in Vectorworks 2027, 139 of them also
  exported by Vectorworks for 2023, and four (a rectangle, an extrude, a
  two-layer hatch, a sheet with a viewport) for 2022, 2024, 2025 and 2026 too.
  A source and its export keep each record's GUID, so records pair by GUID
  and type. This is the proof: a rule applied to the 2027 record must give the
  exported record byte for byte.
- **one demo drawing saved by each of Vectorworks 2023, 2024, 2025 and 2026
  itself** (154,558 records, pairing by GUID). These are saves, not exports,
  so they show each year's layout but only confirm a rule; a larger demo set
  whose versions differ in content was used to look at field values only.
- public files saved by 2021, 2022, 2024, 2026 and 2027, for record sizes.

**The header of an exported file** (all 151 exports for the four years):

| Offset | Saved by Vectorworks | Exported for a year |
|---|---|---|
| 0x0e, 18 bytes | `VW<created> VW<saved>` | `VectorWorks <format>`, zero to the end |
| 0x36 u16 **BE** | the format number | the target year's format number |
| 0x60 – 0x8f | `BUILD: <n>`, and a byte at 0x8f (0x23 – 0x29) | zero |
| 0xa58 (in the settings block) | 7 in 2026 and 2027 files | 0 for 2025 and before |

The format number is what tells a file's year: 175 (2013), 186 (2016), 191
(2017), 195 (2018), 199 (2019), 210 (2021), 214 (2022), 217 (2023), 220
(2024), 223 (2025), 228 (2026), 232 (2027); 2020's is 203 (§1.4a). A file
saved by Vectorworks carries it too (service packs keep it: 31.1.0 and 31.5.0
are both 228), so `fileYear` reads a file's layout from it, and from the
saved-with version where it is 0 (a drawing Rodeo started). 0x50 (the build)
stays the exporting Vectorworks' own; 0x58 and 0x5c (where the preview picture
is, §1) are kept as they are.

**What changes, by year.** Body offsets (record offset − 0x50). "→ 2025" is
the step from the 2026 layout to 2025's. Proof columns: pairs whose bytes come
out as Vectorworks wrote them, apart from the session bytes listed further
down.

| Type | Step | Rule | rosetta, each step (4 cases) | rosetta, 2027 → 2023 (139 cases) | demo saves |
|---|---|---|---|---|---|
| layer (31) | → 2025 | 2 zero bytes go in at +0x1ce: 2025 and before have a u16 after the elevation and height (+0x1be, +0x1c6), 2026 doesn't | 6 of 6 | 537 of 537 but for 10 with a saved view Vectorworks moved (9 elevated layers, +0x175; one linked layer) | 12 of 13 (one layer's state bits at +0x88) |
| | → 2024 | 18 bytes go at +0x1ac (zero in every layer seen): 2025 put them before the elevation, which is at +0x1ac in 2024 and before (§5) | 6 of 6 | | 13 of 13 |
| view settings (43) | → 2025 | the u32 at +0xfa goes, the current phase's name index: 2026 added it after the active layer's and class's (§2) | 4 of 4 | 140 of 140 but for the same 9 saved views | 1 of 1 but for a byte at +0x1c that differs in every year's save |
| | → 2024 | 18 zero bytes go at +0xe0 | 4 of 4 | | 1 of 1 |
| components (69) | → 2025 | the record is `u16 count`, then a block per component: 296 bytes from 2026, 294 before. Each block loses the u16 at +0x80 (the component's number, from 0, after its 128-byte name), and the count written again after the last block goes | 12 of 12 | 432 of 432 (two of them two-component wall styles) | 2 of 2 |
| | → 2022 | each 294-byte block loses 10 bytes from +0x82 (nine zeros, and a first byte that is 3 in the third component of each case and 0 in the other eight): 284 bytes | 12 of 12 blocks in the four 2022 saves (the name area left out) | | |
| viewport (122) | → 2025 | 6 bytes go at +0xe0 (`07 00 00 00 00 00`) | 1 of 1 | 2 of 5 whole; 2 more up to the list, where Vectorworks drops hidden layers' entries (below); 1 but for a flag at +0x9d | none in the drawing |
| | → 2024 | 18 zero bytes go at +0x27c, before the scale | 1 of 1 | | |
| | → 2023 | 4 zero bytes go at +0x2e8, before the layer and class list (§7) | 1 of 1 | | |
| style settings (102, 107, 127) | → 2026 | 4 zero bytes go at +0x28; the byte 7 into the last 66 goes | 12 of 12 (default content) | 419 of 419: 416 default, 2 slab styles with the flag the other way, 1 named wall style with 88 more bytes | |
| | → 2025 | the u8 at +0x2e becomes a u16 holding the opposite (1 for 0, 0 for 1); the byte 6 into the last 65 (a flag: 1 in a wall style) goes | 12 of 12 | | 2 of 2 (127 differs in content) |
| | → 2023 | the u16 at +0x30 and the closure name after it (`u32 length + UTF-16`, "Wall Closure-1") go, and the second closure name, which ends 64 bytes before the end | 12 of 12 | | 3 of 3 |
| wall (68) | → 2026 | the four zeros at +0xb0 go, and the zero after the two flags that follow (+0xb4, both 1) | none in the four cases | 4 of 4 through all the steps, from the line at +0x4e on | |
| | → 2025 | the two flags (+0xb0) become 0 | | | |
| | → 2023 | every closure name goes: the u16 1 and the name before the settings (+0xbc), the one after them, and each break's; three flags of a cap (0, 361 and 542 after its name) become 0 | | | |
| symbol definition (16) | → 2026 | its last 18 bytes are `u8 A, f64 D, u64 B, u8 C` in 2027 and `u64 B, u8 C, u8 A, f64 D` in 2026 (A is 1, D 0 or 1000) | none in the four cases; public 2026 and 2027 files have the two orders | 19 of 19 (all with B and C zero) | |
| | → 2025 | A and D go; B's low byte again and 10 zero bytes take their place (292 → 294 bytes) | | | 10 of 10 |
| | → 2023 | B is a u32 (294 → 290 bytes) | | | 10 of 10 |
| plug-in object (86) | → 2026, → 2025, → 2023 | the same fields at +0x127, after seven flag bytes at +0x118 and 8 zero bytes, with its own data after them. 2024 and 2025 also have an eighth flag byte, the fourth: it goes in for 2025 and out for 2023 | as symbol definitions | 394 of 394: 388 with B and C zero, 6 doors, windows and spaces with them set; all with every flag zero | 47 of 47 at each step (flags zero) |

What that leaves open:

- **Plug-in object flags.** That 2024 added the fourth flag byte is measured
  (demo saves: `1 1 1 0 1 1 1 1` in 2024 against `1 1 1 1 1 1 1` in 2023).
  That 2026 took the same byte out again is assumed: the demo drawings'
  2026 and 2025 flags differ in more than one byte, and no export holds a
  plug-in object with a flag set. `exportForYear` counts such objects in its
  notes.
- **Walls (68)** step down to 2023 since 2026-12-27 (§7, "A plain wall as
  Vectorworks has it", has the layout). The whole way from 2027 to 2023 is
  byte for byte Vectorworks' own for the corpus's four walls that are saved
  both ways, a wall with a door and a window and a curtain wall among them.
  Where each change falls between the two is not: no 2024 or 2025 wall is at
  hand, so that the names come in 2024 and the flags in 2026 is by the lengths
  of the breaks (§7) and a 2026 drawing's walls. A curved wall (35 bytes more
  before its flags) and one of a style whose ten texts are filled in are left
  and counted. Nothing is known below 2023. **Materials (19)** lose a u16
  (`00 02`) before a text in 2025, at a place that moves with what comes
  before it; one it isn't found in is left and counted.
- **2022** is written for the default styles only. Against its own 2023 save
  (the four cases): the layers, view settings and viewports agree after the
  session bytes; the components lose 10 bytes from +0x82 in each block (the
  rule in the table, 12 of 12 blocks); and the style records (102, 107, 127)
  are 233 bytes shorter (237 for the roof). That is not a cut: the 2023 default
  wall body is 683 bytes, sharing its first 410 and last 31 with the 2022 body
  of 450; between them the 2023 middle (242 bytes, 11 non-zero) becomes 2022's
  9 bytes (two non-zero, at +0x19e and +0x1a2), and the roof's 351 bytes become
  114. The rule matches the default body exactly (every one of the 139 rosetta
  2023 saves holds it), and a style that differs is left. Five more native 2022
  saves (onokennote) hold walls at 450 bytes in three bodies, so a 450-byte
  style is not the default by its size. **2021**: the default wall style is 74
  bytes in both 2021 saves, starting with five `cc` bytes at +0x0c (the
  exporter's fill): the 2022 default steps to it. The slab and roof differ
  between the two 2021 saves, and so do the 2022 roofs (450, 534, 702, 786).
  Symbol definitions (16) and plug-in objects (86) step too: the Ladybug install
  drawing saved by 2022 and exported for 2018 (mac and win, paired by GUID; the
  export is read by Rodeo, in the 2021 layout) gives the 2021 body as the 2022
  body cut to 266 bytes (symbols) or 280 (plug-ins), with the two flag bytes
  zeroed (symbols at +252, plug-ins at +264). Both 2021 saves hold zeros there.
  View settings (43) are 2022's in 2021 (both 2021 saves here read by the same
  layout, §2), but are still counted as not worked out; the 2018 export's lists
  are laid out another way, told in §2. **2020** (format 203): its settings block is 4 bytes shorter; the 4 bytes are
  not found, so it is not written. Its record bodies are in §1.4a.
- **The 2022 saves' other differences are data**: the name table (55) gains
  `NNA_IfcSlab` (+30 bytes) and one record format (47) with two records (48),
  as the 2023 saves gain their own; the pointer table (33), the tagged
  dictionaries (76) and the terminators (0, whose 8-byte body is a pointer in
  the source and zero in every export) differ as the session bytes do.
- **Component names are not cleared in these exports** (found 2026-12-13, not
  changed). In the 139 rosetta cases the 2027 source has a name in 419 of 432
  components' 128-byte name, and none of the 432 in the 2023 saves holds one
  (nor the 12 in the 2022 saves). The 432-of-432 line above passes because the
  check leaves each name out. What Vectorworks does with the name, and whether
  it is kept elsewhere in its file, is not known.
- A drawing saved by 2026, 2025 or 2024 takes only the steps below its own
  year. The rosetta sources are all 2027; the steps from the other years
  rest on the four cases' exports paired with each other (the 2026 export
  through the 2025 rules against the 2025 export, and so on, where only the
  two pointers differ) and on the demo saves.

**Records Vectorworks adds or changes that Rodeo doesn't.** They are data,
not layout, and a file without them reads the same way:

- 14 record formats (47) named `[HVAC]-…`, `[Security]-…`, `[Privacy]-…` and
  `[Preservation]-…` with their 42 records (48), 8 aux records and one type
  128, in every export for 2025 and before, even of a lone rectangle (2022
  adds `NNA_IfcSlab` too), and their names in the name table (55, 704 bytes).
- The document's pointer table (33): `u32 count`, then 12-byte entries (a
  pointer and a u32). Its count follows the session (19 in every source, 10
  to 28 in the exports).
- Tagged dictionaries (76, self-describing): `TDcc` and `modl` hold cached
  boxes Vectorworks fills in again on export; `rdxo` keeps only its first key
  of six for 2023; one viewport's `vpdn` holds 4 for 2024 where 2025 has 12.
- A viewport's list loses the entries of hidden layers (visibility −1), which
  read the same as unlisted ones (§7).
- The palette (80, 6 files), a byte of 11 classes (94, +0x67), dimension and
  text caches, and the objects plug-ins and dimensions draw: 40 of the 151
  exports hold more drawn objects than their source, because Vectorworks ran
  the plug-ins again.

**Session bytes**, left out of the comparison. Each differs between
Vectorworks' own exports of one drawing, or between the source and every
export alike whatever the year: the two pointers at +0x3c and +0x44 of every
drawn object, layer, list and resource record; the state byte at +0x05; a
drawn object's cached plan box at +0x18; the stale pointer at +0xa8 of a
text (§1.3); a layer's cached box (+0x4c), state bits (+0x8a) and saved view
(+0xb0, +0xf4), and the window's view in type 43 (+0x04, +0x2c); type 44's
+0x18 to +0x1c; the left-over memory after the end of each name in a
component's 128-byte name and in the font list (74), which exports hold as
zeros; a 3D body's u16 at +0x0a (14 in every source, 1 or 3 in every export).

**Read back.** All 186 sources saved for each of the four years (744 files)
open in Rodeo with the layers, classes, objects per layer and 3D triangles of
the source. That shows the files are whole, not that the layouts are right:
Rodeo reads these types in every year's shape.

**Materials and walls, 2027 against 2023 (measured 2026-12-06).** A material (19) in the 2027
source of resource.material.simple is 225 bytes, its 2023 save 223: the 2027 body has a u16 2 at
+0xd2 (body offset) that the 2023 one lacks, and the rest is the same. yearExport.ts takes it out on
the way to 2025, checked on that one material. A wall (68) is 79 bytes longer in 2027 than in its
2023 save in three cases (143 in one with a door and window): two "Wall Closure-1" name blocks,
two 00 00 00 01 words, a 5-byte run and four flag bytes that are 01 in 2027 and 00 in 2023. The
corpus has no 2024 to 2026 wall to split those into steps; since 2026-12-27 they are placed by other
drawings' walls (the table above). The header bytes 0x8f and the record-header bytes are tabled in docs/formats/vwx.md.

**A rule checks before it moves bytes.** A record that isn't laid out as the
year above lays it out (a layer Rodeo made from an older template, a style
with no closure name) is left as it is and counted in the notes, so a drawing
of mixed layouts isn't cut in the wrong place.

## 2. Record stream

The stream is a flat sequence of records, laid end to end with no gaps
(56,923 in the sample). Every record starts with a 0x50-byte header:

| Offset | Type | Meaning | |
|---|---|---|---|
| +0x00 | u64 | record size including header | confirmed |
| +0x08 | u64 | next-sibling marker: 0 = last in list, else constant `0x05792ca4`. In a list closed by a terminator the terminator carries the 0 and the item before it keeps the marker (every terminator in the sample is 0; every symbol definition, the last of each folder too, has the marker) | confirmed |
| +0x10 | u64 | aux-list pointer: non-zero exactly when the record has attached aux records; values are unique | likely |
| +0x18 | u8 | non-zero only on type 0 terminators (and on some type-76 records in 2024 and 2025 files), in every year; it differs between the terminators of one file | not understood |
| +0x19 | u8 | **object type** (table below) | confirmed |
| +0x1a | u16 | **name index** into the name table (0 = unnamed) | confirmed |
| +0x1c | 3 bytes | zero, except on solids (84) and plug-in objects (86), which hold 0x080000 (byte +0x1e = 0x08) in 2021 to 2027 files (`vwxHeaderProbe.ts`) | not understood |
| +0x1f | u8 | flags. Several values occur within one type (0x40, 0x41, 0x48, 0xc0 on the palette, 0x00 on type 0), so it is not one value per type; copied unchanged on clone. Exports keep it except the palette (type 80: 0xc0 in a 2027 source, 0x40 in its 2023 save). Its bits are not tied to lock, hide or class state in any public pair yet (2026-12-07) | not understood |
| +0x20 | u32 | **class index** into the name table | confirmed |
| +0x24 | u16 | **by-class flags** of drawables: which attributes come from the class (§6) | confirmed (2023 and 2026) |
| +0x26 | u64 | **owner pointer**: heap address of the parent at save time | confirmed |
| +0x2e | u8 | first of the ten bytes between the owner pointer and the GUID. 0x20 on 3D bodies (solids 84, extrudes 24, meshes 40, and 5 and 71 in a few files), zero on every other type; the same in a source and its saves | 0x20 measured, meaning not known |
| +0x32 | i32 | **the plane** a 2D object lies in: 0 the Screen Plane, a layer's own name index (+0x1a of its 31) that layer's Layer Plane, −1 the ground of the extrude or sweep it is the profile of, −2147483648 + n another plane (see "Planes" below) | confirmed (389 files, 2020 to 2027; a user's Vectorworks 2026 shows 0 as Screen Plane) |
| +0x38 | 16 B | object GUID (UUID, little-endian fields). Vectorworks' own have the version digit (4) in the byte at +0x3e, Mac and Windows alike; Rodeo's have it at +0x3f, which tells the two apart in all but one record in 16. Files from before 2018 have GUIDs of no version | confirmed |
| +0x48 | 8 bytes | a saved memory address where the saver wrote one: in the same heap range as the owner and aux pointers of the same file, and different in each record. Set in some files of 2021, 2022, 2024 and 2026 and in every 2027 file, zero in every 2023 and 2025 file. Not object state: on a 2026 Vectorworks save the hidden-layer records have it as often as the visible ones | likely a pointer |
| +0x50 | … | type-specific body | |

### Rebuilding the tree

Records do **not** store their own address, but every child stores its
parent's address at +0x26, so siblings share an owner value. Records are
written in pre-order:

```
parent
  aux records (attached data; last one has next=0)
  child records (the last real child still has next≠0: the terminator follows it)
  terminator (type 0), closing a container's child list
```

Algorithm (see `records.build_tree`): keep a stack of (owner, parent).
For each record, if its owner is on top of the stack it's a sibling. If the
owner is deeper in the stack, pop back to it. If the owner is new, the
**previous record** is the parent; push. A type-0 record pops its list.
This reproduces a consistent tree for all 56,923 records.

**Aux part vs. objects.** A child list starts with attached aux records, and
the first record with next=0 ends that part, unless it is the terminator (a
list with objects but no aux records). Everything after it is objects. One
exception: symbol definitions (16) and plug-in objects (86) keep some groups
of drawn geometry in their aux part, so drawn types (2, 3, 5, 6, 10, 11, 14,
15, 21, 86) count as objects wherever they appear.

### Writing new records (what openvwx does; works in openvwx, unconfirmed in VW)

* Clone an existing record of the same type (with its aux children) as a
  template, give every cloned record a new GUID, and give a fresh unique
  value to +0x10 wherever the template's was non-zero.
* The root of the clone takes the parent's child-list owner (the +0x26 value
  shared by the parent's existing children) and next≠0. Each container inside
  the clone gets a fresh, unused address for its own children.
* Insert objects just before the container's terminator. All objects in a
  list carry next≠0, so no neighbour has to change.
* Deleting a subtree needs no other change for the same reason.
* Size fields (+0x00) must match the new length; nothing else stores offsets
  (the container is re-chunked on save).
* A new polyline (21) writes each vertex's kind into the kind byte of its
  vertex word (1 bezier, 2 cubic, 3 arc, 4 point on arc; an open polyline's
  ends stay corners). An arc vertex writes its radius at +20 when one is given
  (an edited one keeps its own), else 0 (as large as fits); a point-on-arc
  vertex caches the radius of the circle through it and its neighbours at +20.
  A cubic vertex writes the control point it is drawn from at +20 (y) and +28
  (x), placed as Vectorworks places it (see type 21 in the table); moving,
  turning, scaling or mirroring a polyline carries its controls with the
  vertices, which leaves them where placing them again would. Rewriting the vertices sets every edge's 0x80 bit, so hidden edges
  are shown again.
* Simplify Polys takes vertices out of a polygon (5), polyline (21) or 3D
  polygon (25) and keeps the rest byte for byte: the record up to its first
  vertex, then each kept vertex's whole entry (16, 36 or 24 bytes), the count
  (+0x8e; +0xd0 in a 3D polygon) and size following, and the box (+0x68; a 3D
  polygon's 3D box at +0x9c too) set to the kept vertices' (as every one of
  the samples' 9,229 polygons, 3,876 polylines and 119,952 3D polygons has
  it, curved polylines included, and every record ends after its vertices).
  A polyline corner joining a shown and a hidden edge stays, so each edge
  keeps its 0x80 bit; a textured 3D polygon keeps its second vertex, since its
  texture is laid along its first edge (§7.1). Read back and reopened in
  openvwx; not yet checked in Vectorworks.
* A new extrude (24) copies an extrude in the drawing (one saved without a
  body and holding only TDMD aux records, when there is one), keeping its
  TDMD aux records (its texture parts set to none) and terminator. It takes
  the profile's class, attribute block, by-class flags and material (+0x88),
  an identity frame (rows at +0xcc, offset +0x114 zero), the profile's bounds
  as its plan box and as its 3D box from z 0 to the height, and holds the
  profile record itself (next≠0) before the terminator. It has no body (114):
  every extrude on a design layer in the demos has one, but those inside
  groups, plug-ins and solids often don't (see §7, 3D). A drawing with no
  extrude gets a built-in one: the 324-byte header with header flags 0x40,
  0x11 at +0x2f, 0x6000 as the u32 at +0x98 (14,882 of the four demo
  drawings' 15,297 extrudes) and at +0x12c the 24 bytes most of them share
  (12 zeros, f64 3.175, u32 0x44); then the two TDMD aux records every one
  of them holds, SCDT (the same 41-byte body in all 15,297) and the commonest
  ttwr (289 bytes, its texture part none), each with 0x12 at +0x2f; then an
  88-byte terminator. Multiple extrudes, sweeps and solids are made from it
  as from one of the drawing's. Read back and reopened in openvwx (a wall
  extrude with a window subtracted shows its hole); not yet checked in
  Vectorworks.
* A new multiple extrude (38) is a new extrude's records with the type byte
  (+0x19) set to 38: in the demos the two kinds' headers (324 bytes each)
  differ in no other byte that is the same across every bodiless one of
  either kind. It takes the backmost profile's class, attributes and
  material, the profiles' joint bounds as its plan box and 3D box (z 0 to the
  height), and holds the profiles in stacking order (the first at the bottom,
  as in the demos' bodies). It leaves out the 306-byte type-42 record every
  saved multiple extrude has, which lists its profiles' corners at the bottom
  and top heights (the second profile's at the bottom, the first's at the
  top, in every demo one whose profiles differ), as a new extrude's profile
  leaves out the 42 that lists its vertices at both heights (2023 demo: all
  5,193 2D shapes holding a 42 are extrude profiles but for 7 sweep
  profiles; 2025: all 413); like a new extrude it has no body.
* A new solid (84, Add Solids and Subtract Solids) is a new extrude's
  records with a 386-byte header: the extrude's 324 bytes with the type byte
  set to 84 (in the demos the first 324 bytes of both kinds differ in no
  other byte the same across all of either, but the record size at +0x00),
  then 62 bytes that are 0 but for +0x17c = 1 (in every solid in the demos),
  the operation at +0x17d (1 add, 3 subtract, §3D) and a u32 at +0x17e of all
  1s (1,221 of the 2023 demo's 1,319 adding or subtracting solids; small
  numbers in the rest, unknown). It takes the backmost operand's class,
  attributes and material, an identity frame, and as its plan and 3D box
  the bounds of what the 3D view draws of its operands (of the first alone
  for a subtraction); the operands follow its TDMD records in stacking
  order, the backmost first. Like a new extrude it has no body until it is saved as
  .vwx: every genuine solid (84) has one, so saving works out what the operands make and
  writes it, where its triangles close (`completeSolid`, formObjects.ts).
* A new point cloud (Rodeo's own, 2026-12-21) is a plug-in object (86) of
  the plug-in "Rodeo Point Cloud", made as any new plug-in object is (its
  matrix at +0xf0, its parameter record), holding one more aux record (76)
  tagged `CPDR` after its parameters: the scan's points packed as 32-bit
  floats with their colours, intensities and classes. The layout is in
  [docs/RODEO-FORMAT.md](docs/RODEO-FORMAT.md#point-clouds). Vectorworks
  has no such plug-in; it should keep the object as an unknown plug-in
  object (not yet opened in Vectorworks).

### Top level

The root has two lists back to back:

1. **Document data**: aux data (76), header/prefs (33), **name table (55)**,
   symbol library (54 → symbol folders 92 → symbol definitions 16), class
   list (57 → classes 94, record formats 47, …), …, ending with type 80 (next=0).
2. **Layer list**: the layers (31) in stacking order, then a terminator.
   Each layer and everything under it is one contiguous run of records, so
   reordering layers means permuting those runs.

### What a genuine file always has

Learned on 2026-12-27 from 370 files Vectorworks 2020 to 2027 saved (342 of them
rosetta's), 1.1 million records, with no exception but those named. Nobody here
has Vectorworks, and a user's drawing of plain Rodeo records crashed it, so these
are the rules a .vwx Rodeo writes keeps to (17 small drawings that kept to them opened
in that user's Vectorworks 2026 with no warning; `vectorworksForm.ts`, which every save,
export and conversion to .vwx goes through; `vectorworksLint.ts` lists what breaks
them, `vectorworksForm.check.ts` runs it). They are what the files show, not what
Vectorworks is known to need.

* **The lists.** A record with a non-zero +0x10 is followed by its aux list, which
  ends at the record whose +0x08 is 0 and has no terminator. A container (11, 16,
  24, 31, 34, 38, 40, 51, 54, 57, 63, 65, 68, 71, 78, 83, 84, 86, 92) then holds its
  members, always up to a terminator. A viewport (122) is not a container: it has
  aux records only. The document list reads as an aux list, the layer list as
  members.
* **+0x2f**, low four bits: 1 for a member, 2 for an aux record. A record's aux
  list and its members share one owner (+0x26), which no other record's use. Type
  128 has neither: 0 and no owner.
* **The directory of names (33)**: u32 count at +0x50, then an entry of 12 bytes for
  every name index from 0 to count − 1: u64 the address its record is known by, the
  owner (+0x26) its aux records and members carry, and a u32 (3, 1, 4 and 2 for
  indices 2 to 5, else 0). The record is as long as its count says, the count is past
  every index in use, each of the 19,555 indices in use has an address, and no two
  records have one index. A class number (+0x20), a symbol, a format and a style are
  all such indices, so this is where they lead. An index nothing has is 0. A few
  lines, texts and symbols are entered under another address than their aux
  records'. Rodeo kept its blank's directory whatever was added since.
* **A terminator** is 0x58 bytes.
* **The document list** always has 33, 54, 55, 57, 65, 74, 79, 80, 88, 102, 107, 124,
  127 and the dictionaries NCLS, NCVS, NDCD, lgdr, lpVU, ocwr, olts, orwr, pOfW, shsm,
  spVU, tsBD, vrpd and xsae; from 2021 NCSW and TCMB, from 2023 1CFI, oxdr and rOSC.
* **The class list (57)** always has aux OUER, TMFH and TSKS (TCMB from 2021) and
  members 78, 94, 112, VtlM, LTLL, LTLS and LRTS, from 2026 LSHP too (the phases: its
  aux records are tagged SAHP, each with a name index). None (2) is the first class.
  Record formats, textures, line
  types, gradients and worksheets are its members, not its aux records; hatches (66)
  are members of the hatch list (65).
* **A layer** always has aux mgpl, ccDT and ldom, and a name index of its own.
* **A viewport's** annotation settings (`mnna`) are the first member of the group
  tagged `onna`.
* **Lengths** that never vary from 2021 to 2027: 0 is 88, 2 140, 3 188, 6 210, 9 126,
  11 and 13 204, 17 120, 24 324, 34 356, 38 324, 54, 57 and 65 156, 56 192, 80 1616,
  81 396, 94 188. By year (2021, 2022, 2023, 2026, 2027): 16 is 346, 436, 370, 372,
  372; 86 is 360, 458, 431, 433, 433.
* **What an object has attached** (from 2022; "or" where a few have the other):
  5 ldom; 21 ldom or IhPO; 11 something, nearly always ccDT, ldom and SCDT; 16 lacs, a
  group (11) tagged `paws`, ldom, ccDT and SCDT; 24 and 34 SCDT and ttwr; 38 a
  42, SCDT and ttwr; 40 ttwr, or ccDT and ldom; 68 a group, nbSO, ccDT, ldom and ttwr;
  81 svwr; 84 SCDT, a body (114) and ttwr; 86 a 48, ldom, ccDT and ttwr; 116 ldom;
  122 ndpv.
* **Planes** (+0x32). A line, rectangle, oval, polygon, arc, text, rounded rectangle,
  image, locus, polyline or dimension on a design layer names that layer, in a group or a
  dimension too; the exceptions are what a drawing from an old version kept on the Screen
  Plane (0). On a sheet layer, in a symbol definition and in a plug-in object it is 0. The
  profile in a 24, 34 or 38 has −1 (0 in one inside a plug-in object). A wall, a 3D object
  and a viewport have 0. A symbol instance names its layer when its definition is 2D alone,
  and a plug-in object when it is (+0x155 below). A group has either.
* **What is in it.** u8 +0x155 of a plug-in object (86) and u8 +0xcd of a symbol
  definition (16): 0 2D objects alone, 1 3D alone, 2 both. With 0 the 3D box at +0x9c is
  (−MAX × 3, MAX × 3), and none of the 712 plug-in objects that hold a 3D object has that
  or a 0. An 86's 3D box is in its own coordinates, its plan box (+0x68) in the layer's.
  Lights don't count as 3D for the box.
* **Texts (10)** add up: see §4.1.
* **An extrude (24) or multiple extrude (38)** says how far it goes twice: from f64 +0x130
  to f64 +0x138 (either way round) and by its 3D box's z, in its own frame (all 2,455).
  i32 +0x140 is its texture, the one part 3 of its `ttwr` names (−1 its class's, or 0). A
  sweep (34) and a solid (84) have 0 at +0x130 and +0x138; the sweep's texture is at +0x160.
* **A body (114)** has a Parasolid part (section 19), but for those of a dictionary
  (76) and of a NURBS curve (111). Bit 0x08 at +0x51 says it is closed, not a sheet.
  Its lengths are in units of 10 m (1 mm is 1e-4).

**Tagged dictionaries (`TDMD`)**, all 33,253 of them read this way: +0x50 `TDMD`, u16 5,
the tag, +0x5a u16 count, +0x5c u32 size, +0x60 count × (u16 key, u32 offset from
+0x60), 6 bytes, then for each key u16 kind (6 f64, 8 u32, 1 u8), u32 count and its
values, and 6 bytes. The record is 0x66 + size bytes.

**Kept bounds.** `ldom` holds rectangles (left, top, right, bottom), `ccDT` boxes (high
and low y, then x, then z); none is (MAX, −MAX, −MAX, MAX) and (−MAX, MAX) × 3. Key 0 of
a 5's or 21's ldom is its own box (+0x68), key 2 a group's, symbol's or mesh's; keys 3
and 4 are mostly none. Key 2 of a ccDT is the record's 3D box (+0x9c). A plug-in's ldom
key 2 is its members' box in its own coordinates. A moved object of Vectorworks' own
sometimes keeps the old numbers, as one moved in Rodeo does.

**A multiple extrude's 42** (seen for two outlines of n corners each): the head
`02000000 02000101 00010101 0001`, +0x1b 0x0c, u16 n, 2, 2n, then for each corner the
second outline's (x, y, high z) and the first's (x, y, low z); its aux is `r33d`.

#### What a drawing says of its layers and classes

Three kinds of record name layers and classes by their name index (+0x1a), away from the
layers and classes themselves. In all 365 files here that Vectorworks saved from 2020 to
2027 they agree with them (measured 2026-12-27; `formViews.ts` makes a saved file's agree).

* **The drawing's view (43)** is the first record attached to the class list's member
  VtlM; a second 43 there, and those under 51s, are saved views. At +0x130 (+0x142
  from 2025, after 18 zeros): **u32 the active layer, u32 the active class**, from
  2026 **u32 the current phase** (an SAHP record), u16 flags (0x3c42, 0x0842, 0x1442,
  0x3842 seen), then `u16 count` and (u32 index, u8 how it shows: 0, 2 or 255) for
  each layer, the same for each class, and the record ends. The first view lists every
  layer and every class of the drawing, once each and in the drawing's own order, and
  the layer it names is the one flagged active (+0x1f). A saved view may have 0 for
  the layer or class and may miss one made since; it never lists one there isn't.
  In 2018 and 2019 the lists are laid out as u32 the count of classes, u32 where the
  classes begin (in that format's own record, whose head is 8 bytes shorter), the
  layers, the classes, each made even with a zero; a drawing saved for 2018 and for
  2022 comes out the same byte for byte.
* **OUER**, attached to the class list, holds what is picked in the palettes: at +0x68
  and again after it, `u16 1, u32 size, u32 2, u16 type (31 layers, 94 classes), u32 4,
  u32 count, (u32 4, u32 index) each, u32 0`; the u32s at +0x56 and +0x60 are the bytes
  left after +0x54 and +0x5e. It names one layer and one class there is at the least,
  mostly the active ones; one file names a deleted class besides.
* **A viewport's** lists (§7) may miss layers and classes, but never have one there isn't.

A drawing Rodeo began before 2026-12-05 had no view and no OUER at all, and until
2026-12-27 a layer or class made or deleted in Rodeo didn't reach the view's lists.

#### Records of an older layout

A file of Vectorworks 2019 or before opens in Rodeo as a 2026 drawing whose records keep
the layout they had about 2021 (`legacy.ts`), which Rodeo reads as well as today's.
Vectorworks goes by the year in the header, so `formLayouts.ts` lays them out as that
year has them when the drawing is saved (from 2023 on): the steps of §1.5 run the other
way, for 16, 31, 43, 69, 71, 86, 102, 107, 122, 127 and the lists 54, 65 and 78. The
2022 saves of the corpus's four cases come out as Vectorworks' 2026 saves of them.

* **Styles (102 roof, 107 slab, 127 wall; their materials' settings are `frew`, `lsew`
  and `lwew` in all 1,163 styles of the files above, and a 107 has a 70 too)** by year, the default's body in bytes:
  72 to 2017, 74 from 2018 to 2021, 450 in 2022, 683 in 2023, 729 in 2024 and 2025,
  749 in 2026, 754 in 2027; a wall style has a layer's worth more for each of its layers
  (84 in 2022, 88 after): 837 for the default in 2026. The old bodies have the thickness (f64)
  at +0x0c, and 127 a second f64 (1000) at +0x38; from 2022 the thickness is at +0x0b and
  127's second f64 58 bytes from the end. Four lists of a wall style, `u16 count` and 22
  bytes a layer with 2 between two lists, start at +0x27e in 2026. An old style is given
  a new drawing's 2026 body with its own thickness and number of layers: the pens and fills in the
  old bytes aren't worked out, so those come out as the default's.
* **Lists (54, 57, 65, 78)** are 156 bytes: after the common fields 24 zeros, an empty box, 4 zeros, two
  pointers. Read from an older file they lack the u32 at +0x88 (152), or are 136.
* **A slab or roof face (71)** has 39 zeros more at its end from 2023 on (270 bytes before, 309
  after); likely, as no slab is here saved both ways.
* The texts of `frew`, `lsew` and `lwew` are UTF-16 from 2018, 8-bit before.

Rodeo's own blank from before 2026-12-05 had 11 records: its class list and layer
said they had aux records and had none, and most of the document list was missing.
A drawing started from it is completed on saving from today's blank.

## 3. Name table (type 55)

```
+0x58  u32 count
+0x5c  count × { u32 index; u32 byte_len; UTF-16LE name[byte_len/2] }
```

Holds classes, symbols, record formats, line types, hatches… (235 entries).
Objects point at it via the header's name index (+0x1a) and class index
(+0x20). Layer names are **not** in it; they are stored inline (see below).

Layers still have name indices (e.g. 334, 183) that are missing from the
table, so the index space is shared. To add a class, openvwx takes an index
above the highest one used anywhere in the file (2092 in the sample; the
table's own maximum is only 1811), appends `{index, name}` to the table, and
inserts a cloned class record (94) with that name index into the class list
(57). Deleting a class moves records whose class index (+0x20) points at it
to "None", then removes the record and the table entry.

Naming an object (a viewport's name is its object name) works the same way:
an unnamed object (+0x1a = 0) takes a fresh index and a new table entry; a
named one has its entry rewritten, unless another record points at the same
index, when it takes a fresh one instead; clearing the name sets +0x1a to 0
and drops an entry nothing else uses. Names are unique across the table.

## 4. Object types

| Type | Object | Body layout (offsets from record start) | |
|---|---|---|---|
| 0 | terminator | none | confirmed |
| 2 | line | +0x68 `y1 x1 y2 x2` (f64) | confirmed |
| 3 | rectangle | +0x68 bbox `top left bottom right` (axis-aligned bounds of the turned rectangle); +0x88 u32 material (below); +0x8c origin `(y, x)`, the rectangle's own bottom-left corner; +0x9c / +0xa4 its x axis stored (sin, cos), (0, 1) unrotated; +0xac width; +0xb4 height. Corners are origin + s·(cos, sin) + t·(−sin, cos) for s in [0, w], t in [0, h]. A mirrored frame keeps a negative width or height (ix.planar.7108ea3f547f's oval: height −15), the same rectangle from its other corner, read with both sides positive. Door and window plug-ins leave some frames stale (sized ×90); the bbox is right, so a frame that does not span it is ignored, except in an extrude's profile, where the extrude's own 3D box settles it: in the 2023 demo it fits the bbox for 24 of the 27 profiles whose frame doesn't span theirs, and the frame for 3 (bodied: the body agrees). The bbox is the bounds in the view last drawn (a layer left in perspective: another size, or empty), so a frame with a unit axis and positive sides whose box is another size than the bbox wins; types 4, 13 and whole-turn arcs likewise | confirmed (88 sample rects turned by 2e-6 rad match the bbox exactly; the opposite sign misses by 2e-3) |
| 5 | polygon | +0x68 bbox, not always the vertices' (below); +0x8d u8 closed; +0x8e u16 n; +0x90 n × `(y, x)` f64; record ends after the vertices | confirmed |
| 6 | arc/circle | +0x68 bbox; +0x90 and +0xa0 the two end points; +0xb0 center `(y,x)`; +0xc0 start°, +0xc8 sweep° (QuickDraw angles; math start = 90 − qd start, math sweep = −qd sweep). **The bbox of a part turn is the box of the part drawn, not the whole circle's**, and it takes in the centre too when the arc is a filled wedge: 2,089 of 2,560 part-turn arcs in 387 public files and four private samples (formats 191 to 232) have the drawn part's box, 459 the drawn part's with the centre, and only the 12 Rodeo wrote the whole circle's. So a part turn's radius is its ends' distance from the centre (both ends at the same distance in all 2,560, and at the record's angles); only a whole turn's box gives the radius. Vectorworks keeps the end at math start + sweep at +0x90 and the one at math start at +0xa0 (2,547 of 2,560); Rodeo keeps them the other way round, with the whole circle's box (`encode.ts`), and puts them right on saving (`formArcs.ts`). **The sweep is never below zero (clockwise), the start is between -270° and 180°, and the `u16` at +0xd0 says how much of a turn it is: 0xc002 a whole one, 0x8003 part of one, 0x8002 more than half (at 180° either is seen)**: all 6,334 arcs of 389 files of 2021 to 2027 (2026-12-29). Rodeo left that 0 and wrote sweeps below zero, and a user's Vectorworks 2026 drew a door's 45° swing as the rest of the circle. A plug-in object's or group's bounds go round the part drawn. Reading: `partArcRadius` in `geometry.ts`, `arcRadius.check.ts`. Vectorworks' own arcs are always circular (no type-6 record in any file seen has its ends at two distances). Ellipses and elliptical arcs as Rodeo writes them use the same record: the bbox is the whole ellipse's, centred on the centre, so its half-sizes are the x and y radii, and the angles are relative to that box (45° points at its corner), i.e. parametric. Ellipses written this way decode and round-trip here; Vectorworks keeps an ellipse as an oval (type 4), and what it makes of one said so isn't known, so saving leaves them | confirmed (circles and their arcs, read), likely (ellipses) |
| 10 | text | §4.1 | confirmed; a text on a layer with a fill pattern is a WIPEOUT over its frame in the DWG (`vwxTextFill.ts`, 2026-12-07) |
| 13 | rounded rectangle | laid out as a rectangle (+0x68 bbox, +0x8c origin `(y, x)`, +0xac width, +0xb4 height), then f64 corner diameters at +0xbc / +0xc4 (taken as y, x; equal in every sample). Viewport crops and the 2026 tags (diameter a third of the height, as published). Every sample's is upright: a turned one is written with a turned rectangle's frame (+0x9c / +0xa4) and each diameter scaled with the side it lies along (+0xc4 with the width, +0xbc with the height), unconfirmed against one Vectorworks turned | likely |
| 11 | group | +0x68 plan bbox (top, left, bottom, right), ±DBL_MAX when it has no plan drawing; +0x9c 3D bbox stored `x1 y1 z1 x0 y0 z0`, ±DBL_MAX when it has no 3D content (groups of plan drawing; see **Top/Plan** below); aux records, children, terminator | confirmed (2026 door plug-ins: a hinge-marker group's 3D box is the leaf's face, 711 × 0 × 2032, its plan box the line that face makes) |
| 14 | image | +0x68 bbox; +0xd4 / +0xdc top-left origin `(x, y)`; +0xec / +0xf4 width and height in world units; +0x128 / +0x12c u32 pixel width and height, +0x130 u32 depth (32); +0x13a a QuickTime image description, little-endian, 0x56 bytes: its length, the codec's four-character code stored back to front (`gepj`, ` gnp`), vendor `lppa`, quality 0x200, u16 pixel width and height at +0x15a / +0x15c, 16.16 resolutions (72 or 300 dpi), the stream's length at +0x166, frame count 1, the codec's name as a Pascal string at +0x16c ("Photo - JPEG", "PNG"), depth 32 at +0x18c, colour table −1; then the PNG/JPEG stream from +0x190, the record padded to an even length. An 8-bit picture has depth 8 and colour table 0, and its description is 0x85e bytes: a 0x808-byte QuickTime colour table follows (u32 seed, u16 flags, u16 count 255, 256 entries of u16 index and u16 red, green, blue), and the stream starts at +0x13a plus the description's length (+0x998). Such a picture whose fill is none has its white clear (every 8-bit picture in the 2022 and 2025 test files is a palette PNG of a tree or plant with fill none, the photos and logos beside them JPEGs with a solid fill); openvwx draws it so by marking the palette's white entries clear (a tRNS chunk), as Vectorworks is understood to openvwx adds images (File > Import Image…, Edit > Paste as Picture) by copying an image record of the file (in a drawing with none, the built-in picture in web/packages/vwx/src/builtins.ts) and writing these fields (a 32-bit description, whatever the copied record's depth) | confirmed (layout, all six images in the 2026 sample; 8-bit pictures in 46 of 262 images across four 2022–2026 files); adding not yet checked in Vectorworks |
| 15 | symbol instance | +0x68 bbox (cache); +0x8e u16 symbol name index; +0x96 4×3 f64 matrix: 3×3 linear part as row vectors (x' = x·m00 + y·m10), then the translation (x, y, z) at +0xde / +0xe6 / +0xee; +0xfe u16 how it is scaled (1 not, 2 symmetric, 3 asymmetric); +0x100 x/y/z scale, of which a symmetric instance uses only the first, for every axis. Definitions are in symbol coordinates (insertion point 0,0); the sample's two instances are identity with zero translation and their bbox equals the matrix applied to the union of the definition's objects' stored bboxes. openvwx keeps a definition's bbox and its instances' in step with edits inside it only where they followed these rules before the edit | likely (no moved or rotated instance in the sample) |
| 16 | symbol definition | name via header name index; +0x68 bbox = union of its objects' stored bboxes (22 of 23 in the sample; the other holds only a plug-in object whose stored bbox is 100 times the definition's, and the definition's matches the plug-in's drawing). One of the aux children is an empty group (11) holding only aux records, which object lists show as a group; 7 aux children (types 11, 119, 76 in varying order), then the objects (owner = the terminator's +0x26), then a terminator; bytes past +0xcc look like stale heap data. Lives in the resource library (54), at its top level or in a folder (92). openvwx creates new ones by cloning a top-level definition's record, aux records and terminator (one with no records attached and no drawing in its aux groups when there is one; any drawing in the aux groups it keeps is left out, their boxes written empty: ±DBL_MAX in plan and 3D, as all 176 empty aux groups of the sample and the 2023 demo store them) | confirmed (layout), likely (what VW needs) |
| 9 | 3D locus | 0x7e bytes: the header and attribute block (constant in the demos: `02 00 00 00 02 00 01 01 00 01 01 01 00 01 64 64`, then a 1 at +0x64), then three f64 at +0x66 to the end of the record, taken as its point `(x, y, z)` as a 3D polygon's. All ten in the demos, under symbols and a group, hold zeros there, so the order is by analogy and unconfirmed. Vectorworks' renders draw none (a private sample: their class visible in every viewport, none in the cached renders), so openvwx leaves out of the 3D model the cross of a locus in a symbol or plug-in object that shows faces, and draws the others. openvwx writes these. |
| 17 | 2D locus | 0x78 bytes: the header and attribute block (constant in the demos: `02 00 00 00 01 00 01 01 00 01 01 01 00 01 64 64`, then zeros), then its point `(y, x)` at +0x68, laid out as a line's first point. Header flags 0x40 and by-class 0. Most carry aux records (76 and 48), one in each demo none; parents are layers and groups. openvwx copies a locus of the file, or writes this layout when the file has none. A sweep may hold one beside its profile, as its axis (§3D) | confirmed (the point's order by the six demo sweeps that hold one: each one's 3D box is centred on its x) |
| 18 | worksheet | §7.2 | confirmed (2023 tables match the published sheets row for row) |
| 21 | polyline | like polygon, but 36-byte vertices: `y, x (f64), u32 kind, f64 radius, f64` (a cubic vertex's +20 and +28 are its control point, y then x); kind = (word >> 8) & 0xff: 0 corner, 1 bezier, 2 cubic (a point the curve passes through: drawn as a bezier vertex at its control point, a quadratic from the previous vertex, or the midpoint of the two controls when that one bends too, to the next likewise; Vectorworks starts each control on its vertex, then makes 5 rounds, all controls at once, of c += 4/3·(v − (m0 + 2c + m1)/4), m0 and m1 the ends of the bend, which leaves 3⁻⁵ of the first gap), 3 arc (a fillet tangent to both edges, of the radius at +20; 0 is the largest that fits, reaching the nearer neighbour or half way to one that curves too), 4 a point on an arc from the previous vertex to the next (+20 caches its radius); bit 0x80 of the word set = the edge to the next vertex is drawn (clear on hidden edges: section viewports use them for hatch strokes and outlines whose closing edge is not drawn); the last vertex's is the side back to the first, and Vectorworks takes a polyline as closed by it, whatever +0x8d says (its closed ones mostly have 0 there; their DWG exports are closed, and open where the bit is clear), and so does Rodeo since 2026-12-29 (`polylineClosed`, records.ts), but for open ones it drew itself before then, which have the bit set and are told by their GUID; record ends after the vertices | likely (kinds), confirmed (2: the 69 cubic vertices in the 2023, 2024 and 2026 demo files hold the controls this places, to 1e-12, and their bounds match; none has a cubic neighbour, so runs of them are likely; 0x80: the long diagonals in the demo files' section viewports all leave a vertex without it; 4: the radius of the circle through the three vertices matches +20; 3: the batt tile's loops round its corners as the published sections print them) |
| 25 | 3D polygon | +0x68 plan box (1,311 of the 2023 demo's 1,318 match their points); +0x8d u8 closed; +0x9c 3D box, highs then lows as a group's (the z range there in all 979 that aren't flat); +0xd0 u16 n; +0xd2 n × `(x, y, z)` f64, in the frame of the layer or group holding it, heights as in the model (the layer's elevation is already in them, §5); the record ends there. openvwx writes new ones (Convert to 3D Polygons, Create Contours, whose open ones have 0 at +0x8d, and add3DPolygons) from one of the drawing's, or, when the file has none, from a built-in head (plain attributes, header flags 0x40, 0x11 at +0x2f as in 59,744 of the 2023 demo's 59,976, closed), with both boxes fitted, +0x10 cleared and no aux records, and moves, turns, mirrors and scales them through their points in plan, refitting both boxes. Top/Plan draws one as its outline seen from above, edges only | confirmed |
| 29 | a design-layer viewport's layer entry | §7, **Design-layer viewports** | confirmed |
| 40 | mesh | +0x68 plan box; +0x9c 3D bbox as a 3D polygon's; +0xd0 u32 vertex count; +0xd4 28-byte vertices `(x, y, z)` f64 + 4 flag bytes, in the frame of the layer or group holding it. Faces are type-41 children after its aux records (TDMD dictionaries: every mesh has a "ttwr" texture one), each with its own attributes and texture, and a terminator ends them. +0 is the record's length; the u64s at +0x8c and +0x94 look like memory addresses saved with it. The 4 bytes after each point are 00 01 00 00 on every vertex of 138 of the 197 meshes and 01 01 00 00 on 55's (meaning not known). openvwx moves, turns, mirrors and scales a mesh through its vertices, refitting both boxes, and writes new ones (Convert to Mesh, imports, addMeshes) with a mesh of the drawing's record up to its points, the 138's vertex bytes and no aux records. When the file has no mesh it writes a built-in one with what every mesh in the 2023 and 2026 demos shares: header flags 0x41, 0x11 at +0x2f (the faces' and terminator's too), the u32 at +0xcc all 1s, a solid fill (pattern 1) and plain pen; faces as below with flags 0x40, and an 88-byte terminator with no flags at +0x1f. Read back and reopened in openvwx; not yet checked in Vectorworks | confirmed (all 197 meshes in the demos) |
| 41 | mesh face | +0 its length; +0x68 plan box and +0x9c 3D box as a 3D polygon's, both left empty (±DBL_MAX, the 3D box's highs below its lows) in the 40,419 faces with 1 at +0x8d, while the other 1,772 have 0 there and a 3D box round their corners; +0xcc u16 corner count; +0xce u32 vertex numbers, counted from 1. Faces are convex (openvwx draws each as a fan from its first corner). Every face has the mesh's class (all 197 meshes), the mesh's attributes in 193, and its next mark set; 214 hold a 121 record. openvwx writes them as the 40,419 are, of at most 10 corners | confirmed (42,191 faces, 3–10 sides) |
| 66 | hatch definition | +0x51 u8 flags: bit 0 set, the lengths are paper sizes (a layer or viewport at 1:n draws the hatch n times larger); clear, world sizes (a viewport's drawing shrinks them with its scale). +0x54 u16 colour index of the hatch's ground; +0x56 u16 line count; +0x58 60-byte lines: base, period (along the line; its length is the dash repeat) and offset to the next parallel line, each stored `(y, x)`, dash fraction (1 = solid), all f64 with lengths in inches; then u16 colour index at +56 and u8 pen weight in mils at +58 (+59 a pad byte); the record ends after the lines. Children: two 119 previews (256 and 64 px PNGs of the pattern) and in some an aux 76 tagged "SGAT" (its tags); its parent is a type-65 record in the sample. A hatched object draws in these colours, not its own fill colours. openvwx writes an edited hatch's changed lines only (an unchanged line keeps its 60 bytes, so 11 of 11 sample hatches write back byte for byte), draws its previews anew at the sizes it had, and makes a new one by copying a hatch's records (without its tags unless duplicating) | confirmed (2026-12-07: the DWG export of `resource.hatch.placed` has four strokes on the two lines' angles, one spacing apart, one starting at base + offset, `vwxHatch.check.ts`; drawn hatches match the names, e.g. "Wood Flooring 3in": lines 3" apart, "Exterior Deck Boards 3in Horiz": horizontal boards; the 2023 wall components print their concrete, insulation and gypsum hatches on their own grounds at paper size, whatever the objects' fill colours) |
| 108 | tile fill | repeat vectors stored `(y, x)` f64 at +0x5a and +0x6a; the motif is ordinary objects in type-11 child groups, in world units (mm), drawn in the pen colour. A rectangle with a weight-0 pen frames the repeat cell and is not printed | confirmed ("Wall Insulation Batt": a 6" repeat across the batt; its frame never prints) |
| 109 | text style | always 110 bytes: +0x52 u16 font (its place in the font list, as a text's), +0x58 f64 size in inches (points ÷ 72), +0x62 u8 vertical and +0x63 u8 horizontal alignment (a text's values, §4.1); +0x56, +0x57, +0x60, +0x61 and +0x64 unknown (+0x56, +0x57 and +0x64 are 1 in all 10 demo styles; +0x60 and +0x61 are 0xff in 8 and 0, 1 in the other 2); two 119 previews as children (256 and 64 px PNGs of "ABCD", "abcd" and "0123" in the style's font, centred, black on clear). Texts name it by its name index (§4.1), classes at their +0xb8 (§5). openvwx edits the four known fields in place, draws the previews anew, and makes a new one by copying a style's records, or in a drawing with none, from a hatch's or gradient's header and previews with the unknown bytes as most demo styles have them | confirmed (the 499 texts in the 2026 demo that name one of its 4 styles all have that style's font and alignment) |
| 120 | gradient fill | +0x52 u16 stop count; +0x54 24-byte stops: f64 position (0..1), f64 midpoint (where the blend to the next stop is half way, as a fraction of the gap), u16 R, G, B (0..255), u16 opacity (0..100). Each object lays it out with its type-121 child | confirmed (the cover sheet's fades to clear match the published sheet) |
| 121 | fill mapping (child of a filled object) | 136 bytes: three points stored `(y, x)` at +0x50, +0x60, +0x70 in the object's coordinates; +0x86 u16 gradient shape: 1 linear (from the first point to the second), 2 radial (centred on the first, radius to the second). For tiles and hatches the second and third points are the ends of the pattern's two axes; their length does not set a hatch's size (the 2023 walls' axes are 25.4 or 1219.2 mm long, and print the same), but it does a tile's: one repeat cell, the one centred on the tile's origin, spans the parallelogram from the first point along both axes, the first taking the tile's more nearly horizontal repeat. A few stale ones lie far off their object. openvwx gives an object without one a copy of another, first among its aux records, where the file's own sit; in a drawing with none to copy it writes its own (header flags 0x40, 0x12 at +0x2f, u16 1 at +0x86, as every public sample's gradient mapping; the u16s at +0x80 and +0x84, 1 in the samples' image and tile mappings, left 0), and an object with no aux records gets it as a list of its own under a new owner, its next mark 0 (a rectangle's list in the rosetta gradient sample ends with its last aux record, no terminator). Read back and reopened in openvwx; not yet opened in Vectorworks | likely (gradients drawn this way match; hatches are laid from the origin along the axes; every batt in the section caches spans exactly 0 to 1 of its second axis, whose length keeps the cell's 59.5:152.4 ratio, and prints one loop across its depth) |
| 91 | texture mapping, the older form (aux child of an extrude, solid, multiple extrude, 3D polygon or plug-in object) | always 226 bytes: +0x50 u16 mapping kind, +0x52 12 × f64 axes and offset, +0xb2 f64 offset across, +0xba up, +0xc2 scale, +0xca rotation, +0xd2 radius, then bytes: +0xda two, not known (1, 1; 0, 0 in 41), +0xde repeats across and up, +0xe0 two of 0. The same values as the whole object's part in the object's `ttwr` dictionary (§7.1 keys 4 to 7): kind and axes agree in over 98 % of 6,114 beside such a part, across the 2023 Dover Dam demo, two public files and a private sample; where they differ the dictionary is what shows (an image's scale 5.4 there, 1 here). openvwx reads the dictionary alone and keeps these | confirmed |
| 97 | texture (RenderWorks) | +0x5a f64 image size in inches; image via its 48 → 93 → 119 children (PNG/JPEG); the 119 preview stands in when there is no image. The 48's format names the shader: "NNAMaxon Image Color" holds the image shown (bump and reflectivity image shaders are stored before it and are not the picture), "NNAMaxon Image Mask Transparency" a mask that cuts it out (black clear, white solid; image props and Laubwerk plants, 67 of a private sample's 279 textures), and comes before it. Lives in the class list (57), at its top level or in a folder (92). Its children are previews (119), tagged type-76 records and its shaders' settings as 48 records of data record formats (§7.3); none holds the texture's own name index, and classes name it by that index. openvwx imports one from another file by copying its records, pointing each 48 at the drawing's format of the same name, or a copy of the other file's when the drawing has none. A texture Vectorworks makes from one image (16 in the four JohnMosbyHwy demos) is 97 → 119 (256 px preview), 119 (64 px), 48 "NNAMaxon Image Color" (i32s 1, 41, 1, 4, 1, then the image's average R, G, B, then a boolean true) → 93 → 119 (the image: the holder is a child of its shader's record, whose +0x10 is then non-zero, in all 382 holders of the corpus), 48 "NNAPreview Object Options" (8, 2, 1, 1, then a dimension: twice the image size) and 48 "NNAShadow Options" (8, 1, 1, true, true); its 93 holds f64s 0, 0, height/2, 0, height/2, width − 1 (pixels) and the size in inches from +0x50, then bytes 1, 1. The last five are the "set size" line: its two end points (up, across, in pixels) and the length in inches it stands for, so the image size at the 97's +0x5a is that length × width ÷ (the line's pixels − 1); the first two (0, 0 or 1e100, 1e100) are not known. openvwx makes new ones so (SketchUp import), with the shader formats as the demos define them (field names kept only where every file has the same, stale bytes left out) in a TMFH list it starts at the top of the class list when the drawing has none; read back by openvwx, not yet opened in Vectorworks. Every shader's record starts with three i32s, Family, Prototype and Version, as Vectorworks' scripting reference names them (`CreateShaderRecord`): family 1 colour (40 Plain, 41 Image, 42 Fresnel, 43 Noise, 44 Tiles, 45 Bricks, 46 Pavement), 2 reflectivity (30 Image, 31 Mirror, 32 Fresnel, 33 Noise, 34 Tiles, 35 Plastic, 36 Bricks, 37 Pavement, 38 Glow, 39 Backlit, 40 Anisotropic; 41 in one record of a format named Cloth), 3 transparency (10 Plain, 11 Color, 12 Image, 13 Glass, 14 Noise, 15 Tiles, 16 Bricks, 17 Pavement, 18 Rectangular Mask, 19 Image Mask), 4 bump (41 Image, 42 Noise, 43 Tiles, 44 Bricks, 45 Pavement), 7 sketch, 8 the preview (2) and shadow (1) options, which come last. A texture without reflectivity, transparency or bump has no record of that family (217, 367 and 392 of the corpus's 477 textures). Across the ten files that hold textures every family and prototype has one field layout, except Noise bump (its field 16 a number in two files, a dimension in three); the fields' names are in the language of the Vectorworks that saved the file, so fields are read by position. Plain colour ("NNAMaxon Plain Color"): R, G, B as i32s (0–255 in most records; some hold 16-bit values, read as such when any is above 255), then a brightness (number, 1 unchanged). Image colour: the filter at field 4 (unnamed: 1 the image as it is, whatever colour the next fields hold, often its average; 3 the image multiplied by that colour, as each of the 4 coloured ones' own previews shows; 57 and 5 of 62 image textures in the samples), its R, G, B at fields 5–7. Plain transparency: an opacity fraction at field 3. Glass transparency (13): named fields in the 2023 and 2027 drawings, field types 1,1,1,3,3,1,1,1,3,1,1,1,7: what it lets through as a fraction ("Transmission (%)", 0.95 on a clear glass, 0.1 on a black one) at field 3, index of refraction 4, its colour 5–7, blurriness 8, absorption colour 9–11 and distance 12; openvwx shows it as solid as 1 less its transmission, and at least 0.05; a glass with an absorption distance (609.6 mm on the Dover Dam demo's water, 0 on panes) takes on colour with its depth and stays solid. A texture's other children (type-76 records tagged TDMD and SGAT, type 124) aren't read. openvwx edits a texture's size (and its image holders' +0x80 where that held the same size), a Plain or Image colour, any shader field by its own type, removes a reflectivity, transparency or bump shader's record, adds a Plain transparency as a copy of the drawing's own format's defaults, makes a plain-colour texture (a Plain Color record with the two options records, its format written from that one layout where the drawing has none), replaces a texture's previews and deletes an unused texture; it makes an image texture cut out by a mask (glTF MASK/BLEND imports): after the two previews, a 48 "NNAMaxon Image Mask Transparency" (i32s 3, 19, 1, 4, 0, 0, 1, then Opacity 100; the layout of the JohnMosbyHwy demos' masks) → 93 → 119 (the mask), then the colour shader as above; none of it opened in Vectorworks | likely |
| 114 | 3D body (extrude, sweep, solid, wall/slab cache) | +0x5a u16 section count; +0x60 u32 offsets; section 0 points `(x, y, z)` (in the owner's own frame for extrudes and sweeps, in its parent's for multiple extrudes and solid additions, §3D), 13 curves, 14 lines (edges), 19 Parasolid XT (not decoded). Faces are rebuilt from the edges (see §7) | likely |
| 122 | viewport (on a sheet; none sits on a design layer in any sample, where design-layer viewports are plug-ins, below) | §7 | confirmed |
| 31 | layer | see §5 | confirmed |
| 33 | document header / preferences | | |
| 47 | record format (data record definition) | §7.3 | confirmed |
| 48 | record (data attached to an object; a plug-in's parameters) | §7.3 | confirmed (every record in the four demo years reads) |
| 56 | worksheet image (a worksheet placed on a sheet) | §7.2 | confirmed |
| 60 / 61 | worksheet database block / its sort order (under a block, a type-124 record lists its objects) | §7.2 | confirmed |
| 63 | dimension | always 848 bytes. +0x68 bbox: its drawing and its two measured points; the points stored `(y, x)` at +0x9e / +0xa6 and +0xae / +0xb6, the second further along the line than the first; +0xbe f64 how far the dimension line lies from the first point along the left-hand normal (-u.y, u.x) of +0xc6 / +0xce, the unit direction `u` it runs in, `(y, x)` (a horizontal or vertical one keeps x or y there whatever way its points lie; an aligned one, theirs); +0xe6 f64 and +0x10e f64 sizes that follow the dimension standard (76.2 and 135.47 in most demo dimensions; in the rosetta cases +0xe6 is 79.375 (mm and inch) or 1.5875 (1:1 units) and +0x10e varies by case, 176.4 to 246.9 mm and 4.94 at 1:1 units, its rule not known; +0x2f2 and +0x2fa repeat +0xe6), +0x9c u16 kind, the two bytes before the first point: 0 linear, 3 radius, 4 diameter, 5 three-point angular (matched to the DWG DIMENSION kinds 160, 164, 163 and 165 of the rosetta cases, 2026-12-07; a two-line angular kind is not in the corpus; private samples' 15,482 dimensions hold 0 in all but 3, which hold 4 and have one or two line children and no arc, as a diameter's leaders are); +0xee to +0x10d an empty box (±DBL_MAX); +0x250 and +0x254 u32 marker codes, (0, 3) in the units, associative and radial records, (2, 3) in one linear, (6, 6) in the angular, not decoded (2026-12-07). No flag for constrained against aligned was found in the record or its aux. Aux: 76 (a 121-byte one holding an id in every dimension; in 2024 and later often a nested 63 too in the Dover Dam demos, none in the rosetta corpus, whose 2023 saves and 2027 sources hold one 63 per dimension; 110 record data). A plain linear one's children: an extension line from each point (starting a gap off it, on the side the dimension line is, a point on the line counting as the negative side, and running past the line), the dimension line's run past each extension line (before the first along `u`, after the second), the dimension line itself foot to foot (the only one with markers, 125), then a group holding its value text. Its two 45-degree ticks, one at each end of the dimension line with half their length at +0xe6, are not children: `vwxDimension.ts` makes them (2026-12-07). See **Linear dimensions** below | confirmed (the Dover Dam demos 2023, 2024 and 2026: the dimension line lies where the points, offset and direction put it in 742 of 746, 3,312 of 3,316 and 7,617 of 7,631 dimensions; the text reads along `u` in 99 %, and is the length in the document's units in 94 %; the box is the drawing's and the points' in all but 1 % (those, the drawing's alone); the whole drawing matches that layout in 470 of 492 and 3,902 of 3,944 plain linear dimensions in 2023 and 2026, the rest having extension lines dragged off their points) |
| 54 / 92 | symbol library / folder | | likely |
| 55 | name table | §3 | confirmed |
| 57 | class list | also holds record formats (47) and the folders (92) of textures, tiles and gradients | confirmed |
| 68 | wall | +0x68 plan box (§4.2; ±DBL_MAX in the 2026 demo's walls, and the view's box on a layer saved in a 3D view); +0x9e the ends of its control line, `(y, x)` f64 each, laid out as a dimension's measured points; +0xbf f64 thickness; +0xc7, +0xd7, +0xe7 f64 top and +0xcf, +0xdf, +0xef f64 bottom, z in the model, the layer's elevation in them (§5) (the first pair the wall's own, the others nearly always the same); +0xf7 u32 the name index of its wall style (127). Children: aux records (76, 69 components, 110, 116, 124, 91), then its plan drawing (polygons, lines, polylines, loci), a group of bodies and its solid additions (§7, Walls in 3D), and the doors and windows in it (86) | likely (the Dover Dam demos, 2023 to 2026: the line lies inside the wall's 3D in 191 of 246, 180 of 237, 178 of 235 and 146 of 201 walls; the thickness is the 3D's width across 136 of 149, 120 of 129, 118 of 127 and 68 of 77 walls along x or y; the top and bottom match it in 70 to 92 %; doors, joins and components set off from the line account for the rest) |
| 71 | slab: the 2023 demo's sloped roofs, fascias and ceilings, and the component pieces inside slab plug-ins and inside other slabs | aux 69 components; +0x104 u32 the name index of its style (a type-102 slab style; 0 inside plug-ins); children a polygon (the outline), a slab per component with its polyline, and an overlay group | confirmed (2023: the three roof slabs name the standing seam roof style, the fascias and ceilings theirs) |
| 71 | slab, continued: the fields | 309 bytes in every demo year. +0x9c three plan points `(y, x)` f64: on a roof face its eave line's two ends and a point up its slope; +0xcc f64 thickness; +0xd4 and +0xf8 f64 heights, z above its layer; its body (114, with Parasolid data) is an aux child in its parent's coordinates, so it moves with the slab as a solid addition's does | likely (the 2023 demo's flat pieces: the thickness is the 3D's height in 86 of 98, +0xd4 and +0xf8 its bottom in 86 and 90; the later demos' 9 roof faces: the three points within 2 m of the 3D in 8 or 9) |
| 71 | slab, its layers: a roof face's body and its component slabs | a roof face's body (114 child) and each component slab (71 child, no body) carry a TDMD `dcep` aux record whose key 0 is an i32 index; a body and the component with the same index are one layer, the body's solid being the component's. The component's `ttwr` (key 3, first i32) is that layer's texture: index 0 is the outermost layer in a reported 2022 house (its body tops out highest, the shingle texture on it), the highest index the innermost. The slab's own `ttwr` is -1 there, so its bodies show nothing without the component's | likely (one roof of five layers in a reported 2022 file: the five bodies' z ranges nest in the index order, the shingle texture is the outermost; the 2023 demo has 15 such bodies, not checked by eye) |
| 76 | aux data, sub-tagged by a 4-char code at +0x50 (`TDMD`, `NCSW`, `NCVS`, `NCLS`, `lgdr`, `xsae`, …) | | |
| 80 | end of document-data list; body is the classic 256-entry palette, RGB16 × 3 per entry from +0x50 | likely |
| 86 | plug-in object (parametric) | +0x68 bbox (often not the drawing's: some types store other bounds); +0xf0 4×3 f64 matrix laid out as a symbol instance's (row vectors, translation at +0x138 / +0x140), in all four demo years. Children hold the cached 2D drawing (its text drawn right way up: turned past 90° up to 270° by the matrix, as tags on plug-ins turned half a turn are, it turns half a turn about its own box, as published) in the plug-in's own coordinates, placed by that matrix, as are its 3D parts (§7, 3D), z included; aux-position groups can be part of it (a title block logo). Moving one moves its bbox and translation only. Its parameters are a type-48 record (§7.3). A design-layer viewport is one, with type-29 children (§7). Simple Stair and Column2 (2023 samples) keep their cached 3D blocks, whose bounds match the exports but whose faces are mostly wound inward; their parameter fields are read in `simpleStair.ts` and `column2.ts` (see `docs/formats/vwx-objects.md`) | confirmed (title block logos, room labels, grid bubbles and site trees land in place; of the turned plug-ins, 237 match their bbox read as row vectors against 37 transposed) |
| 94 | class | §6 | confirmed |
| 101 | drop shadow (aux child of the object that casts it) | always 112 bytes: +0x50 u8 1 = the shadow is drawn (0 keeps the settings unused); +0x54 f64 blur radius and +0x5c f64 offset, paper inches; +0x64 f64 angle°, the direction the shadow falls, counter-clockwise from +x; +0x6c u16 colour index; +0x6e u8 opacity %. Defaults 0.1, 0.05, 135°, black, 75 %. See **Drop shadows** below | confirmed (2023 demo against its published PDF: the cover title falls below right at 315°, the 45 site trees left at 163°); the 2027 `option.drop_shadow` case sets 2.5 and 1.5 at 315°, colour 1236, 60 %, and 0.05 and 0.03 at 30°, colour 1237, 85 %, which read as set, so the angle, colour and opacity are confirmed; which of the two f64s is the blur is likely only (equal in every shadow drawn) |
| 119 | preview image (PNG/JPEG at +0xea) | u32 width at +0x7c and height at +0x80; from +0x94 a QuickTime image description: its size (u32: 0x56, or 0x66 when a 16-byte "gama" atom follows it), the codec at +0x98 (`png ` or `jpeg`, stored backwards), the size again as u16 at +0xb4 and +0xb6, 72 dpi, u32 image length at +0xc0, the compressor's name as a 32-byte Pascal string at +0xc6 ("PNG", "Photo - JPEG"; stale bytes often follow it), u16 depth at +0xe6 (32, or 24 for some JPEGs) and −1 at +0xe8. An 8-bit image has depth 8 and 0 at +0xe8, and a 0x808-byte colour table after the description (its size then 0x85e, the image at +0x8f2; 121 of 4,103 in four 2022–2026 files). The image follows the description; when the record's length would be odd, one pad byte ends it (its value can be anything). Hatches and gradients keep two (256 and 64 px square), line types a 256 square and a 128 by 32 (PNG or JPEG). The byte at +0x7b tells a texture's large preview (2) and small one (1) from its image (0) in all 16 of the demos' image textures | confirmed (85 of 85 previews in the sample end where the description and length say; written back with their own PNG, all 85 match but for the pad byte) |
| 127 | wall style | named by its header name index; children its components (69), aux records (76) and a preview (119) | likely (2023: 38 styles; every wall on a layer names one, and walls naming the same style share one thickness, 37 of 37) |
| 125 | line markers (aux child of a line, polygon, arc or polyline) | always 100 bytes: two 10-byte markers, the start's (first point) at +0x50 and the end's (last point) at +0x5a; no child, no markers. Each: +0 u8 style (0 filled closed arrow, 2 filled dot, 3 slash; others not drawn); +1 u8 unknown; +2 u16 size in 1/16384 inch on paper (0x0800 = 0.125"): an arrow's length tip to base along the line, a slash's whole length, a dot's diameter; +4 u8 angle°: each side of an arrow against the line (its base is 2·size·tan(angle) wide), a slash's turn from the line, counter-clockwise; +5, +6 u8 unknown; +7 u8 1 = drawn (0, 0xff, 0x6d and the rest hide it); +8 u16 width (a dot's equals its size, else 0). See **Line markers** below | confirmed (2023 demo against its published PDF: 106 of 106 visible arrows, 1 of 1 dot, 1,492 of 1,492 dimension slashes) |

Named by their header name index, so their role is fairly clear: 66 hatch
definitions (layout above; 29 in the Dover Dam demo, 11 unused ones in a private
sample), 96 line types (dash styles, see §4.2), 18 worksheet (a drawing
issue sheet), 74 font list (see §4.1). A fill pattern −n (§4.2) names the
hatch, tile or gradient resource whose name index is n.

Unidentified types in the sample: 26–28, 39, 43, 44, 62, 65, 69, 70,
77–79, 88, 102, 107, 112, 123, 124, 127. (102 holds the roof styles roof
faces (71) name; 107 the slab styles of slab plug-ins; 127 wall styles.)

**Stored bounds.** A polygon's or polyline's bbox (+0x68) is not always its
vertices': 1,703 of the 19,390 in the 2023 demo differ, and 991 lie
elsewhere altogether, among them the sloped roof slabs' faces and imported
site linework, while the vertices draw where the published sheets print
them. openvwx takes their bounds from the vertices (polylines' flattened
curves), so the drawing is culled, hit and hatched where it is; a hatch
laid only over the stored box covered one band of the roof.

**Line markers** (type 125, confirmed). An arrow's tip sits on the end
point, pointing out of the shape along it: along the first or last segment
of a polygon or polyline (closed ones too, from their first and last
vertex), along the tangent at an arc's ends. Dots and slashes are centred
on the end point. Markers draw in the object's pen colour, arrows and dots
filled; openvwx strokes slashes at the pen's weight and leaves markers out
where the pen draws nothing. Their sizes are paper sizes, like line-type
dashes: a design layer or plan viewport at 1:n draws them n times larger in
its own units, and annotations inside a viewport, already on the sheet, at
size. openvwx skips markers of size 0 (some 2023 polygons have arrows
marked drawn with size 0). Plug-in objects (86) carry type-125 children as
well; openvwx draws only the markers of the geometry in their cached
drawing. openvwx writes markers into the object's type-125 record, adding
one ahead of its drop shadow (101) when it has none, as the samples order
them (76, 125, 101): the header copied from a type-125 record in the file,
both ends Vectorworks' hidden default arrow (1/8", 15°, +5 and +6 = 2)
until set. A shown marker gets +7 = 1, a hidden one +7 = 0; its other
settings stay.

**Linear dimensions** (type 63, layout confirmed; written ones unconfirmed
in VW). With `u` the dimension's direction (+0xc6), `n` = (-u.y, u.x), `d`
its offset (+0xbe) and `g`, `o`, `e` the standard's gap, overshoot and
run-on (76.2, 152.4 and 76.2 mm in most demo dimensions): each point `p`'s
foot `f` is its projection onto the line through the first point along `u`,
moved `d` along `n`; its extension line runs from `p + s·g·n` to
`f + s·o·n`, `s` the side of `p` the foot is on (−1 when it is on `p`); the
runs past are `f₁ − e·u` to `f₁` and `f₂` to `f₂ + e·u`; the dimension line
`f₁` to `f₂`. Vectorworks' DWG export does not write these runs (2026-12-07): it redraws the dimension line from the size at +0xe6 (`s`) and `g` = 181/128 · `s`, in three pieces when the text is no wider than the span and five when it is wider (the rule is `web/src/import/vwxDimension.check.ts`'s model of the export, equal to the DWG on the ten public linear dimensions; see [docs/formats/vwx-objects.md](docs/formats/vwx-objects.md)). Rodeo draws the stored children, which follow the dimension standard: in private samples the runs past the ends are mostly 1, 0.02 or 0.04 times `s`. The value's box is centred on the dimension line's middle
along it and set off it towards the text's own up (it reads left to right,
or upwards), 231 mm to the box's top in most demo dimensions. openvwx makes
a new linear dimension by copying a plain one (aux records only of type 76
on it and its text group; nothing else attached) in the text size most
share, design-layer ones first, then annotations' and plug-ins': it writes
the points, offset and direction, redraws the five lines from the copied
one's own gap, overshoot and run-on, sets the value with the copied text's
size and alignment so its box sits as the copied one's does, and fits the
group's box and the dimension's (drawing and points). The demos have no
dimension on a design layer; the one copied comes from a viewport
annotation or plug-in at its own scale, so its spacing and text size are
that scale's. Editing a plain linear dimension redraws it the same way from
its own spacing and value: its new points (the second kept further along
`u`, the two swapped when not), direction and offset written, its lines laid
again, its value sized and set as it was beside the middle of its line, and
its box and its group's fitted. A value that stays the same keeps its own
characters' widths and is moved and turned with the line; a new one is laid
out with widths Rodeo estimates. Redrawn unchanged (43 of the 2023 demo's
470 plain ones), the lines stay within 0.0001 mm and the value where it was. A
turned or mirrored one is laid again the same way with its points and
direction through the map and its offset's side kept (the value still reads
left to right); scaling one is refused, as its spacing is its standard's.

**Drop shadows** (type 101, confirmed). An object whose type-101 child has
its flag set casts a blurred copy of itself, offset by the distance along
the angle, in the shadow's colour and opacity, under it. Sizes are paper
sizes, as marker sizes are: the site trees' 0.5" shadows reach four times
as far, against the trees, in the 1:192 site plan as on their 1:48 layer. A
plug-in, symbol or group with a shadow casts it from its whole drawing as
one shape, so overlapping parts do not darken it twice. Of the 378 type-101
records in the 2023 demo, 46 are set (a title text and 45 tree plug-ins);
the other 332 carry the defaults unused. The type-101 record is always
the last of the aux part (next = 0), groups' too, where objects follow it.
openvwx sets the flag and the settings in place, and for an object without
one appends a record holding the defaults there (the header copied from one
in the file; +0x10 of the object made non-zero, as for any record with aux
records).

**Container opacity.** A plug-in's own fill and pen opacity apply to its
cached drawing on top of the drawing's own: the 2023 site trees are plug-ins
at 65 % whose canopy polygons are at 100 %, and the published site plan
shows the canopies at 65 % over their shadows.

**Top/Plan.** A polygon or polyline (5, 21) that is open but has a fill
paints it as if closed; its pen leaves out the closing edge. Plug-in
outlines often are such polylines: the 2023 kitchen counters are a slab
plug-in whose dark component lies under a white open top outline, and they
print white. A plug-in or symbol with 2D geometry besides its 3D solids
(extrudes 24, 3D polygons 25, sweeps 34, multiple extrudes 38, meshes 40,
solid additions 84, NURBS surfaces 113) prints only that 2D part: the
cabinet plug-ins keep their footprint beside the extruded panels of their
3D model, whose profiles, drawn flat, land up to a metre outside it, where
the published plan shows bare floor. Every plug-in with 3D solids in the
2023 demo has 2D geometry too. Instances (15) of symbols that hold no 2D
geometry are 3D parts as well: in 2026 the door plug-ins place their
hardware as all-3D symbols, which would otherwise print as crossed boxes.
2D objects can belong to the 3D model too, drawn on a vertical plane: a
group that holds part of a 3D model has 3D bounds that rise (above), and a
2D object in it that reaches outside the group's plan bounds, or an area
flattened to a line, stands on such a plane and Top/Plan sees it edge on.
Doors and casement windows hold their hinge markers so, on the leaf, for
elevations (2023: 76 lines; 2026: 145 lines and polygons, in doors,
windows, door-and-window assemblies and cabinets), and a sectional sofa
symbol a side-view line; drawn flat, they stand out of the wall or land
beside the sofa, and the published plans print none of them. The plan parts
of the same plug-ins lie inside the bounds, whose union they are, and the
groups of plan drawing have no 3D bounds, or flat ones (stair treads, site
modifiers). A 3D solid outside such a container prints
as wireframe: its profile without a fill (an extruded cabinet on a design
layer prints as an outline).

### 4.1 Text record (type 10)

| Offset | Meaning | |
|---|---|---|
| +0x68 | bbox; height = lines × 1.14 × text size, width = sum of advances | confirmed |
| +0xa4 | u16 number of tab stops t (1 in most) | confirmed |
| +0xa6 | u16 character count n, again | confirmed |
| +0xa8 | origin `(y, x)`, placed by the justification (top-left in about a third of the sample) | confirmed |
| +0xb8 / +0xc0 | f64 baseline direction `(sin, cos)`; 138 of 320 sample texts are turned (7 at 90°, several at ±84–88° and 1–4°) | confirmed |
| +0xe8 | u8 vertical alignment: 1 top, 3 centre, 5 bottom (2 / 4 top / bottom baseline, by Vectorworks' menu order; not in the sample) | confirmed |
| +0xe9 | u8 horizontal justification: 1 left, 2 centre, 3 right | confirmed |
| +0xf6 | u16 character count n | confirmed |
| +0xc8 | the box of the writing in the text's own frame, from its origin: f64 top, left, bottom, right. Turned by +0xb8 and moved to +0xa8 it is the bbox (all 2,780 but 16 in symbols) | confirmed |
| +0xea | u16 1 (4 in 90 texts of one file) | not understood |
| +0xed | u8 flags: 0x08 in nearly all, 0x20 in about half, 0x02 where the text wraps at its width | 0x02 likely |
| +0x100 | u16 number of laid-out lines (wrapped paragraphs count every line) | confirmed |
| +0x102 | u16 number of styles s | confirmed |
| +0x104 | u16 number of runs r (the same as s but for one text of 3 styles and 5 runs) | confirmed |
| +0x108 | (lines − 1) × u16: the character index each line after the first starts at | confirmed |
| +0x108 + 2·(lines − 1) | s styles of 38 bytes, the first of which the next five rows and an f32 1.0 make up (at +0x11c + 2·(lines − 1), two u8s, 1 and 1 in nearly all). Up to and in 2021 a style is 26 bytes: its two point sizes are u16s (`text2021.ts` reads and writes 2021's) | confirmed (2,807 texts of 2022 to 2027; 602 of two 2021 files) |
| | two f64 point sizes, size ÷ (0.3528 mm × layer scale), mostly the same twice; both 0 in some texts. openvwx scales them with the size | confirmed (the ratio, in all four files) |
| +0x118 + 2·(lines − 1) | u16 font: its place in the font list (type 74), from 0 | confirmed (each text's advances fit Arial or Arial Narrow as this says, for all but a few bold ones in four files: 2 fonts in the demos, 3 in the sample) |
| +0x11a + 2·(lines − 1) | u16 style bits: 1 bold, 2 italic, 4 underline (worksheet cells' bits, §8) | confirmed for bold (wider advances); 3 is on the narrow texts the 2023 demo's PDF sets in Arial Narrow Bold Italic; 4 is on one text, with plain advances |
| +0x11e + 2·(lines − 1) | f64 text size in world units = point size × 0.3528 mm × layer scale (moves with the line table) | confirmed (every text in the 2023 and 2026 demos and a private sample) |
| +0x126 + 2·(lines − 1) | i32 text style: the name index of a text style (type 109), 0 for none, −2 likely its class's text style (the class record's +0xb8) | confirmed (502 texts in the 2026 demo name one, 3 hold −2) |
| after the styles | r × (u16 first character, u16 style), then t × (f64 where the tab stop is, 12.5 mm × layer scale until someone sets it; u8 1; u8 spare). A few texts count one tab stop and have none | confirmed |
| end − 10n | n × f64 per-character advance (world units), then n × UTF-16LE characters; newlines are `\r` | confirmed |

So a text is 0x108 + 2·(lines − 1) + 38·s + 4·r + 10·t + 10·n bytes. Rodeo wrote n for s
and r, and left +0xa4, +0xa6 and the box 0, until December 2026: it read them back by the
end of the record, and Vectorworks 2026 took the advances for styles and drew every letter
over the last. `formTexts.ts` lays them out as this says when a drawing is saved.

The bbox is the axis-aligned bounds of the turned text box: width along the
baseline, height lines × 1.14 × size, placed about the origin by the two
alignment bytes. 288 of the 320 sample texts reproduce their bbox exactly from
these fields (the rest carry stale bounds).

**Font list** (type 74, a root record): u16 count at +0x50, then 518-byte
entries from +0x52, each u16 0, u16 font id, the name in UTF-16LE
(NUL-terminated, zero-padded to +0x202), u16, u8 1, u8 (the record ends with
the last entry; the u16 and the last u8 vary). The ids differ from file to file
for the same font (69 "Arial", 412 "Helvetica", 80 "Arial Narrow" in the sample;
33 "Arial", 44 "Arial Narrow" in the 2023 demo), and no text holds one: a text
names its font by its place in the list (+0x118 above). openvwx adds a font the
list lacks as a new last entry, id one above the largest, u8 1, the rest 0.

Public entries, measured 2026-12-06 (344 entries in 343 files; Arial, Meiryo UI, Helvetica Neue, Osaka): the u8 at +0x204 (the entry's +516) is 1 in every entry, and the u16 at +0x202 and the last u8 at +0x205 (+514 and +517) are 0 in every entry but one. That one is a 2022 Ladybug drawing's Meiryo UI entry, where those bytes and the rest of the entry after the name hold 8-byte pointers from the program's memory. They are padding the file keeps, not fields.

### 4.2 Common attribute block (drawables)

| Offset | Meaning | |
|---|---|---|
| +0x50 | i32 line style: 0 none (no outline), 2 solid, −n = the line type whose name index is n (see below) | confirmed |
| +0x54 | u16 line weight in mils (10 = 0.254 mm; 0 on most text) | likely |
| +0x56 / +0x58 | u16 fill foreground / background colour | likely |
| +0x5a / +0x5c | u16 pen foreground / background colour (coloured dashed lines vary here) | likely |
| +0x5e / +0x5f | u8 fill / pen opacity, 0–100 | likely |
| +0x64 | i32 fill pattern: 0 none, 1 solid, 2 and up an 8×8 bitmap pattern from the application's own table (see below), −n the hatch/tile/gradient resource with name index n. Below zero its upper half is 0xffff in every file (190 of them, 2018 to 2027); with 0 there, as Rodeo wrote it until 2026-12-30, Vectorworks 2026 draws the object solid black | confirmed |

**Material** (confirmed). Rectangles, arcs, polygons, polylines, extrudes,
3D polygons, solids and plug-ins (types 3, 5, 6, 21, 24, 25, 84, 113, 86)
hold a u32 at +0x88: the name index of the material resource (type 19) they
are made of, 0 for none. Lines, text and bodies use the slot otherwise. A
wall (68) has none itself; its component pieces do (2023: 2,960 polygons,
350 polylines, 131 rectangles, 203 extrudes, 1,161 solids, every non-zero
value a material; a material's own 2D fill, a fill resource's −n, is an i16 at +0x52 in 18 of the 2023 demo's materials). The components are a type-69 aux child of walls, wall,
slab and roof styles, roof faces and slabs: +0x50 u16 count, then 0x126-byte
blocks with the name (zero-ended UTF-16) at +0, the class name index at +0x90
(0 = the wall's), the material at +0x94, two f64 edge offsets at +0x98 /
+0xa0, and fills (i16, −n a hatch, tile or gradient) at +0xf4 and +0xf8: all
998 fill-resource values in the 2023 demo's 859 component blocks sit at those
two. Not every negative value there is a fill: 121 more at +0xf8 name no fill
resource (117 match a worksheet's name index, 4 nothing), so Rodeo leaves
those bytes as they are. A structural member's material is also its `MemberMaterial` parameter,
and its 2D fill piece carries it at +0x88.

**Bitmap fill patterns** (likely). A fill pattern of 2 or more picks an 8×8
bitmap: set bits in the fill foreground colour, clear ones in the background.
The bits are not in the file; Vectorworks keeps the table in the application
(the type 79 record's 36 patterns, identical in 2023 and 2026, are not it).
Pattern 35 is a diamond lattice, rows `88 05 02 05 88 50 20 50`, read off a
published 2026 sheet where wall components use it; it prints at about 1/216 in
per bit. Pattern 2 is not QuickDraw's all-set black: black-on-white shapes
with it print white, so it draws like 1. Older files hardly use either; the
2026 demo has about 14,000 objects on 2 and 230 on 35.

**Colours** (confirmed against the classic palette). Attribute colour values
index the **document colour table**, a root aux record tagged `TDMD` with
subtag `NDCD`:

```
+0x50  "TDMD", u16 5, "NDCD"
+0x5a  u16 section count (10)
+0x5c  u32 size of the section data
+0x60  count x { u16 id; u32 offset }   offsets are relative to +0x60
section: u16 element type (8 = 4 bytes, 1 = byte), u32 count, data
```

| Section | Contents |
|---|---|
| 1 | one u32: number of colours in use (1350) |
| 2, 3, 4, 5 | float32 C, M, Y, K (0..1), one per colour index (1376 slots) |
| 6 | u8 per colour (1 = document colour?) |
| 7 | u32 per colour: byte offset of its name in the pool (section 10) |
| 8 | u32 per colour: byte length of its name including the 2-byte terminator (2 = unnamed) |
| 9 | one u32: bytes of the pool in use (2956 of 3094) |
| 10 | UTF-16LE name pool ("Gray 30%", "Black", "White", …), indexed by colour (270 "Gray 30%" is #b3b3b3) |

RGB = 255 × (1 − C)(1 − K), etc. Index 256 is (0,0,0,0) white and 257 is
(0,0,0,1) black: the default fill and pen on almost every object. Entry 286
converts to #000011, exactly entry 1 of the classic RGB16 palette stored in
the type-80 record, which is how the CMYK reading was confirmed.

Public files, measured 2026-12-06 (`web/packages/vwx/src/vwxMeasure.ts`; all 346 files of the rosetta corpus and the Ladybug drawings): section 1 is the number of slots in use (1,236 in a default palette, 1,237 to 1,261 once a drawing adds colours), and it counts the slots whose name length is above 0 in every file. Section 6 is a flag per slot: 1 on 256 and 257 in every file, and on the slots a drawing adds past 1,235 (27 files), 0 elsewhere. Sections 7 and 8 give each slot's name as a byte offset and length in the pool (section 10, UTF-16LE, 2,594 bytes in every file); a length of 2 is an unnamed slot and 0 a free one. Section 9 is the pool's bytes in use, the end of the last name, in every file. What the flag means on an added slot, and why about 16 slots in each file are named "1", are not known.

**Line types** (dash styles) are type-96 records beside the class records
(under the type-57 list), named through the name table: style −13 is the
record with name index 13, "ISO-02 Dashed". Each has two type-119 children
holding PNG previews.

| Offset | Meaning | |
|---|---|---|
| +0x58 | f64 −1 in every sample record | unknown |
| +0x60 | u8 0 or 1 (maybe "scale with line weight") | unknown |
| +0x61 | u8 n, number of dash/gap entries (2, or 4 for dash-dot) | likely |
| +0x62 | 11 × f64 slots: n alternating dash and gap lengths in paper inches; unused slots repeat the first entry (in 6 of the sample's 7; the seventh leaves them 0) | likely |
| +0xba | 168 bytes, 0 in four of the sample's 7; in the other three (those with +0x60 = 0) an f64 equal to the first dash at +0xba, and in one 2.5433 at +0xca | unknown |

openvwx edits a line type by writing n and the slots (unused ones repeating
the first entry) and keeps the bytes after them; 7 of 7 write back byte for
byte unchanged. Its two previews are drawn anew at their own sizes.

The sample defines 7: ISO-02 Dashed [0.15, 0.12], VW-01 Short Dashed
[1/12, 1/24], ISO-10 Dashed Dotted [0.185, 0.12, 0.15, 0.155], and four
more. On a design layer at 1:s a dash of d inches is d × 25.4 × s mm in
world units, the same paper-to-world rule as text size.

### Coordinate conventions (confirmed)

Inherited from MiniCAD/QuickDraw: **points are stored (y, x)**, bounding boxes
are **(top, left, bottom, right)** with y up, and arc angles are QuickDraw
angles (0° = 12 o'clock, clockwise). Units are document units (mm here).
Free space inside records often holds uninitialised heap bytes (e.g. ASCII
text from other allocations), so ignore anything outside known fields.

## 5. Layer record (type 31)

| Offset | Meaning | |
|---|---|---|
| +0xd8 | i16 visibility: 0 visible, −1 hidden, 2 grayed | likely |
| +0xf4 | u16 name index of the design layer's story (a type-76 record of that name), 0 for none | confirmed (2023: every layer of a floor names it, e.g. 1-* First Floor; 2026 the same, 56 layers 0) |
| +0xf8 | f64 scale denominator (48, 100, 50, 200; sheet layers 1) | confirmed |
| +0x14c | 3 × f64, varies per layer (extent?) | |
| +0x168 | 3 × 3 f64 matrix M, row by row, of the layer's saved view: its columns are the screen's right, up and toward-the-viewer directions in the model, so model = M · (screen − t); the identity in Top/Plan | likely (orthonormal in every layer of all four demo years and a private sample; the identity on every sheet layer and every layer saved in Top/Plan) |
| +0x1b0 | f64 × 3 t, mm: −M·t is the point an orthogonal view is centred on, or the origin of the plane a perspective is drawn on, whose eye is the distance at +0x1cc behind it (−M·t + distance · toward); 0 in Top/Plan | likely (a private 2026 sample left in a perspective: seen from that eye the model falls on the picture of the window the file keeps, seen from −M·t it is below the ground; orthogonal centres fall inside the model) |
| +0x1c8 | u8 projection of the saved view: 6 Top/Plan (every sheet layer), 0 orthogonal, 1 perspective | likely |
| +0x1ca | u8 render mode of the saved view: 0 wireframe (always in Top/Plan), 11 OpenGL (every 3D view in the demos); 6 hidden line and 7 dashed hidden line as Vectorworks' scripting numbers them, not seen in the files | likely |
| +0x1cc | f64 a perspective's eye distance from the plane of +0x1b0, mm: 247.904 (9.76 in on paper) or 221.5 times the layer's scale in every perspective layer seen (92); layers never seen in one hold that, 247.904 alone, or 0 | likely (as +0x1b0) |
| +0x1d4 | f64 0.99 of +0x1cc (0.981 to 0.992 in 8 layers): the near side? | |
| +0x1dc | f64 × 4 top, left, bottom, right of a rectangle on that plane, mm: ±135.47 (half of 10.67 in) in new drawings, ±5,080 × ±6,773 (4:3) or ±5,949.7 square in the demos' perspectives at 1:48; the crop frame? Not what the window showed in the private sample | |
| +0x1fc | f64 elevation of a design layer (mm); +0x20e in 2025 and 2026 files. Objects are saved at their heights in the model, the elevation already in them, so 3D adds nothing for it: in the 2023 demo each story's walls, slabs, symbols and lights start at their layer's elevation (the basement layer's at −1,524 run −1,524 to 0, a ceiling layer's lights hang just under its 2,743), and two private 2025 samples do the same (floors as far apart as their layers, hedges at the terrain's height on a layer at it). Rodeo writes what it places the same way: a new object at its height above its layer plus the elevation (a light, a camera's matrix and eye, an extrude, sweep or multiple extrude, an imported mesh, a symbol instance's z; Create Contours' level planes), and a copy of one on another layer (a wall, slab, plug-in or Heliodon it copies, a paste, Move to Layer) as high above this layer as it was above its own; Create Symbol puts the objects in the definition at their heights above the layer and the instance at its elevation | confirmed |
| +0x23c | u8 layer kind: 1 design, 2 sheet, 3 viewport annotations, and the top-level copies of a referenced file's layers (§7, **Design-layer viewports**) | confirmed |
| +0x246 | f64 × 2 a sheet layer's page (Page Setup), width then height in inches, moving with the kind byte; the page is centred on the sheet's origin | likely (every sheet layer holds one: 36 × 24 in all 141 demo sheets, A1 in a private sample's; on 110 of the 141 demo sheets and both of the private sample's sheets with content, the drawing lies inside that page centred on the origin, the rest reaching off it with stray objects) |
| +0x292 | `u32 len + UTF-16` name (design) or sheet number (sheet) | confirmed |

The kind byte and the strings move by 18 bytes in Vectorworks 2025 files and
16 in 2026; openvwx finds the shift per record (the first even shift where the
kind is 1–3 and both strings fit).
| … | `u32 len + UTF-16` sheet title (empty for design layers) | confirmed |
| end | u32 trailer | |

Renaming changes the record length; only the record's own size field needs
updating. Besides the record itself, only a story's levels (§5.1) store a
design layer's name; openvwx renames them with the layer.

### 5.1 Stories (type 76 `YRTS`)

Confirmed in the four demo files that have stories (2023 to 2026, five each;
the others have none) and only read and written back here, not yet checked in
Vectorworks.

Each story is a type-76 record tagged `YRTS` at +0x50; its name is the header
name index, which design layers name at +0xf4 (§5). The stories are the
children of one type-76 record tagged `LRTS` (84 bytes: the header and the
tag), under the class list's root; every demo file has one, empty in files
without stories, and an empty one has 0 at +0x10. As in any list, the children
are those whose new owner value follows the list record (§2), the last with a
0 next mark. From +0x54 a story holds a tree laid out as the data
visualisations' (§7.4): a node is u16 kind, u32 length from its start, fields
until a u32 0, then child nodes to its end; a field is u32 length and the
bytes; strings are FF FE, UTF-16LE and 00 00.

| Node | Fields | |
|---|---|---|
| root, kind 0 | none; one child | confirmed |
| story, kind 0x1100 | [0] suffix (string), [1] f64 elevation, mm; one child, the levels | confirmed |
| levels, kind 2 | [0] u32 count; one child per level, of kind 0, 1, 2… in order | confirmed |
| level | [0] level type (`Finish Floor`, `Top of Slab`…), [1] f64 elevation above the story, [2] the name of the design layer at the level (empty string for none), [3] u32 the level's id, [4] [5] u32 (not decoded: 1 and 209 on the 2023 slab and footing levels, 1 and 0 on 2026's, 0 and 0 on the others) | confirmed; [3] likely (unique among a story's levels in all ten 2023 and 2026 stories, not across them, and not in order: one story's run 0–7 skips 2; a new level takes the story's highest plus one, and 0 and 0) |

A design layer on a story is stored at its own elevation (+0x1fc): the story's
plus the level's, for each layer a level names (the story's other layers sit
at elevations of their own). Bytes after the
tree (95 or 105 in three of the five) are stale copies of level nodes, kept as
they are. The tree writes back byte for byte in all twenty demo stories.
Deleting or renaming a demo story is refused: 34 other records name each
story as text (data visualisations test a story by name, §7.4).

## 6. Class record (type 94)

| Offset | Meaning | |
|---|---|---|
| header +0x1a | name index | confirmed |
| +0x52 / +0x54 | u16 fill foreground / background colour | likely |
| +0x56 / +0x58 | u16 pen foreground / background colour | confirmed (grid lines take the Grid class's teal) |
| +0x5a | i32 line style (as §4.2: 0 none, 2 solid, −n a line type) | confirmed |
| +0x5e | u8 line weight, mils | confirmed |
| +0x60 | i32 fill pattern (as an object's +0x64) | likely |
| +0x65 / +0x66 | u8 fill / pen opacity | likely |
| +0xb6 | i16 visibility: 0 visible, −1 hidden, 2 grayed | likely |
| +0x9e | i32 RenderWorks texture name index (0 none), used by objects set to "by class" | confirmed (2023 and 2026) |
| +0xb8 | i32 text style name index (type 109; 0 none), which texts set to the class's text style follow | likely (7 of 139 classes in the 2023 demo and 7 of 159 in 2026 name one, nothing else there; in 2026 the 3 texts holding −2 are in such a class, and 114 texts name their class's style directly) |
| +0x68 / +0x72 | the class's start and end line markers, 10 bytes each, laid out as in type 125 | likely (every class in the 2023 demo has them hidden; openvwx ignores them) |

openvwx edits a class's attributes, texture and text style (Organization >
Edit…) by writing the fields above in place, at the offsets it reads them
from (the texture as the i32 at +0x9e, a type 97 name index or 0; the text
style as the i32 at +0xb8, a type 109 name index or 0); the class record's
length does not change and objects keep their by-class flags, so every object
taking a group from the class draws with the new value. Not yet checked by
reopening in Vectorworks.

**By class.** An object's header +0x24 u16 says which attributes it takes
from its class ("Class Style"). For each set bit the object's own value is a
stale placeholder (weight 0, style 0, black on white, opacity 0 or 100) and
the class's applies:

| Bit | Attributes | Evidence |
|---|---|---|
| 3 (0x8) | line weight | weight 0 on 100% of objects with it set |
| 4 (0x10) | pen colours (fore and back) | pen fore at the default on 100% of shapes whose class differs |
| 5 (0x20) | line style | style 0 on every text and 88% of shapes with it set |
| 6 (0x40) | fill: pattern and both colours | 2023 counter tops (class solid white) occlude the floor stipple; 2026 tags (pattern 0 of their own, bit 2 clear) are filled |
| 9 (0x200) | fill and pen opacity | 2024–2026 objects with it clear keep their own odd opacities (47, 49, 86) |

Bits 2, 7, 8 and 10 are not drawn here (likely markers, drop shadow, text
style); 0xffff sets every bit. Setting an attribute clears its bit, keeping
the rest of its group as drawn. Grid lines (bits 3–5) come out teal and
dashed, grid bubbles and tags (0xffff) take their class's teal fill, as
published.

**No outline.** A shape draws no outline when its line style is 0 or its
weight is 0: the published PDFs leave out the borders of the grid bubbles and
tags, whose class pen is solid at weight 0.

**Containers.** A plug-in, symbol or viewport whose class is hidden hides
everything inside it, whatever their own classes (a Space plug-in in a hidden
class hides its occupancy fill, a light-fixture symbol vanishes); a grayed one
grays it. Groups (11) and walls (68) do not: their contents keep to their own
classes. The 2023 demo's A1.2 viewport hides the structural-wall class, yet
the exterior walls print, their component lines and fills (component
classes) and the doors in them included; it hides the class of the groups
inside the folding doors, and the panels inside still print. Inside a
plug-in, symbol or viewport, an object in the None class goes by its
container alone, and so does a None-class container inside another: A1.3's
viewport hides None, yet the toilets, basins and tubs (None geometry in
symbols of visible fixture classes) print, and so do the None-class texts in
its wall tags.

A viewport's class list governs what it shows of its design layers: A1.2
hides the space-label tag class of the design layer, whose labels print only
from the viewport's annotations, and A5.2's detail viewports show the notes
class their callouts are in. (Read one entry off, as openvwx once did, the
list hid the notes and showed the design layer's labels as well.)

## 7. Viewports, 3D and rendering data

**Viewport (122).** A section, elevation or 3D viewport caches its drawing as
type-11 groups of ordinary objects in the coordinates of its view: the section
plane's, with the view's rotation already applied. A plan viewport (identity
view matrix) caches none; its drawing is the design layers it lists, drawn
live through the rotation at +0x8c, the shift and the scale, and cropped to
the box. Each group says what it holds in one of its aux records (76), by a
reversed four-letter tag at +0x50:

| Tag | Group | Coordinates |
|---|---|---|
| `onna` (with `mnna`) | annotations | sheet × scale, no shift |
| `porc` | crop object (a rectangle, rounded rectangle, polygon, or nothing) | sheet × scale, no shift |
| `vlei` | interior elevation marker | sheet × scale, no shift |
| `hccb`, `hcsc`, `ncsp` | cached drawing (lines and hatches of a section or elevation) | view, through the shift |
| `hcac` | cached render: an image record (14, a PNG with alpha in the demos) the size of the crop, at the render's resolution (150 dpi in the 2023 demo), or empty when not rendered. Stored after the cached lines; the published sheets paint it first, under them | view, through the shift |
| `ntcs` | section line | not settled |
| `lted` | the detail callout a detail viewport was made from (a Detail Callout plug-in; not printed) | — |

The crop object only bounds what the viewport shows and is not printed in any
sample (Crop Visible, which prints it, is off in all; its byte is unknown):
73 of the 108 crop objects in the 2023 demo are filled solid white, yet the
published section sheets show the drawing they would cover, with no outline.
openvwx crops the drawing to the crop object's outline (42 polygons, 13
rounded rectangles and one polyline in 2023, all in section and detail
viewports; plan viewports there use rectangles) and the annotations to the
box only.

Annotations are at sheet position × scale with no shift: in 2023 their texts
match the published A1.2 on 144 of 147 only so, and every annotation group in
all four demo years fits its box only so, while every cached drawing group
fits only through the shift. Crop rectangles equal the box × scale when the
box is just the crop; the box is otherwise wider (it takes in the annotations
too). So the crop object alone says what the drawing is cropped to, and Rodeo
writes the box as the crop and the annotations together; a drawing Rodeo saved
before 2026-12-21 can hold a crop larger than its box, which is still the crop.

| Offset | Meaning | |
|---|---|---|
| +0x68 | f64 × 4 crop box on the sheet: top, left, bottom, right (mm) | confirmed |
| +0x8c | 3 × 3 f64 plan rotation, design → view, row vectors as symbol matrices (translation in the last row) | likely (only two turned viewports in the demos, both 30°) |
| +0xd4 | f64 × 2 shift: view point p lands on the sheet at (p + shift) / scale | confirmed (all four demo years: plan, section, elevation and detail viewports) |
| +0x238 | 3 × 3 f64 view matrix, contiguous; identity for plan views. At +0x23e in 2026 files | confirmed (1,179 viewports, all four years) |
| +0x2cc | f64 scale (48 for 1:48); at +0x2de in 2025 files and +0x2e4 in 2026 | confirmed |
| +0x338 | layer and class list (below); at +0x33c in 2024, +0x34e in 2025, +0x354 in 2026 files | confirmed |

The list: a header `u16 0, u16 layers, u16 classes`, then one 8-byte entry
per layer and per class: `u16 name index, i16 0, i16 visibility (0 visible,
−1 hidden, 2 grayed), u16 flags`. The layers are the design layers the
viewport shows (a first-floor plan lists the first-floor layers and the grid;
the second floor adds a first-floor layer grayed, which the published plan
shows in gray; the site plan lists the site layer first); the classes are its
class overrides. The list
ends at the end of the record, which is how it is found. Every class list's
first entry is None, and the last ends the record exactly, which settles
where entries start: read from two bytes later, each name takes the
visibility of the entry before it (and the site plan loses its site layer,
the foundation plan its footings).

Moving a viewport moves its box and its shift (shift += move × scale), and
its annotations and crop by move × scale; its drawing stays in view
coordinates. openvwx changes the scale about the box's centre c: the box
shrinks by old / new, shift += c × (new − old), annotations move by
c × (new − old), and the type-31 annotation layer child's scale follows when
it matched. Unlisted design layers are hidden in the viewport; openvwx adds a
layer or class override as a new 8-byte entry (flags 1) and bumps the count.

A copy of a viewport (Duplicate, a copy by Move by Points, a paste) keeps its list, box, rotation and cached groups, and its on-sheet groups (`onna`, `porc`, `vlei`) move by the offset times the scale, as a move moves them. A paste into another drawing writes the layer and class names its list shows as that drawing's name indices, and is refused when the drawing lacks one; a viewport holding visualisations (the cSCV list) is not pasted into another drawing yet, since their GUIDs name that drawing's records.

A new plan viewport (`createViewport`) copies a plan viewport of the drawing's,
less the objects in its annotation and crop groups, and writes the box, an
identity rotation, the shift (box centre × scale − the design point there), the
scale and the list. A drawing with none gets built-in records: the 122 at the
+0x2cc/+0x338 layout, then an annotation group (`onna`, `mnna`), a crop group
(`porc`) and a terminator. Rodeo reads these back, and Vectorworks 2026 opens
them (its Viewer, 2026-12-30).

Vectorworks crops by the crop object alone. A viewport whose crop group is empty
shows all of its layers' drawing there, whatever its box, while Rodeo crops a
viewport it made to the box. So a drawing saved for Vectorworks gets the box ×
scale as a rectangle in that group (`formCrops.ts`); shown right in 2026's Viewer
on plan, elevation and detail sheets. The group tells whose viewport it is: an
empty one of Vectorworks' has `ccDT`, `ldom` and `SCDT` before `porc` (17 in the
public samples, all uncropped), Rodeo's has `porc` alone.

Worksheet images (56) and record data (47/48): §7.2, §7.3.

Detail viewports on a wall-section sheet share one section's cache and differ
only in shift and crop.

**Design-layer viewports.** A viewport on a design layer is not a 122 but a
plug-in object (86) whose parameters (48) are of the format
`NNA_DesignLayerViewport`: fLockPosition, fHasCrop, fProject2D, fSource (the
file it shows, or "Current Document"), fDescription, fPlanarObjs,
fCropVisible and fDetailLevel, with fPhase and four fLowDetail… fields from
2026. It is the only plug-in with type-29 children, which is how openvwx
knows one. Its matrix at +0xf0 (§4, 86) places what it shows on its own
layer as it places a plug-in's parts, z included, and its +0x68 box is the
union of its entries' boxes, unplaced (7 of the 8 in the samples; the 2023
demo's is a few metres stale). Its children: TDMD dictionaries (`0SHC`,
`ASOB`, `ldom`, `ccDT`, `SCDT`, `pvld`), one or two empty groups (11), one
tagged `porc` for its crop (empty in all 8: none sets fHasCrop), then

* an aux record tagged `TVLD`: +0x56 u16 1 when it shows another file, 0 for
  the current document; +0x58 u16 that file's reference number n (below; 0
  for the current document); +0x5a u16 layer count, +0x5c u16 class count;
  +0x5e `pvld`; from +0x72 one 8-byte entry per layer, then per class, as a
  sheet viewport's list has them: u32 name index, i16 visibility (0 visible,
  −1 hidden, 2 grayed), then byte 1 and a byte that is 0 on classes and
  varies on layers. The record ends after the entries (all 8). The classes
  are its class overrides; a class it does not list keeps the drawing's
  visibility;
* its parameters (48) and a TDMD `ttwr`;
* one type-29 record per layer it shows: every layer the list does not hide,
  and no other (a private 2025 sample: 55 entries for the 69 layers its four
  viewports list, 14 hidden; the demos: 1 or 2 of 13); then the terminator.

Type 29, 246 bytes: +0x50 attribute block; +0x68 box of the layer's content
(top, left, bottom, right) in the coordinates of the file shown, ±DBL_MAX
when empty, and not always right (7 of a private sample's 55 are empty, one
of them for a layer of 149 objects); +0x8c 4×3 f64 matrix, the identity in
all 60 entries of the samples; +0xec u32 the layer's name index; +0xf0 flags,
0x80 fProject2D and 0x40 fPlanarObjs (0xc0 in 6 of the 8; the one with
fProject2D off has 0x40, the 2023 demo's, with fPlanarObjs off, 0x80). Its
children are TDMD dictionaries (`ldom`, `ASOB`).

A file shown from another is copied into the drawing: its layers become
top-level layers named `NNA#n_` and the layer's name, of kind 3 and hidden,
holding its objects at the other file's coordinates (44 in a private sample,
13 in each demo; the 2024 demo's hold only the one shown), and its classes
`NNA#n_` classes, which the list's class entries name. The prefix's n is the
reference number in `TVLD` (all 8). A current-document viewport names the
drawing's own layers.

The placement is right in 3D: the 2024–2026 demos' viewport lowers the
highway file's site model by 111,467.8 mm, which lands it on the copy of that
site model the drawing's own Site layer holds (the same 3D box to the
millimetre in 2026). In a private sample a building shown from another file is
turned and raised, which sets its ground floor on the referenced terrain
among the site's hedges and furniture; a current-document viewport there
raises the drawing's own building layers by the same height to the same
floor.

openvwx draws a design layer's viewports under the layer's own objects: the
layers each shows, through its matrix, grayed when the list or the
viewport's class grays them, hidden with its class. A sheet viewport that
shows such a layer shows the viewport's layers in it too, with its class
overrides (the site plan, A0.1, of the 2023 and 2026 demos, where the
drawing's own Site layer is hidden in 2026; five of a private sample's sheets), and
3D builds them in place. It ignores the entries' matrices, crops, fProject2D
and fPlanarObjs, and the detail and phase fields.

**NURBS curves (111).** After the bounds (+0x68 to +0x88), a u32 curve count
at +0x8c, then each curve: u32 point count n, u32 knot count k (= n + degree +
1), u32 degree, u32 kind, n points as (x·w, y·w, z·w, w) f64s, weighted, and k
f64 knots. The kind is 0, or 2 for a straight line kept as its start and its
run: its second point is the way from the first to the end, and 48 bytes
follow its knots, the same start and run (a private sample).
A free NURBS curve holds one, or several end to end that are one outline (the
same sample's 4 to 8); a NURBS surface's (113) holds what it is trimmed by, one to
four, in the surface's u and v and not in mm. The lengths add up on all 19 in the
public 2023 saves, and the free curve, unweighted, runs through its body's
cached edges and its DWG export's SPLINE (`vwxNurbs.ts`). Plan draws a free
curve as its projection.

**NURBS surfaces (113).** After the bounds, u32 point counts u and v at +0x98, u32
knot counts at +0xa0 (points + degree + 1 each), u32 degrees at +0xa8, then u × v
points from +0xb0 as (x·w, y·w, z·w, w) f64s and the u and v knots, f64s, to the
end of the record (all 3,806 in the public and private files). The points along v
come together. Beside it are its trim (111), its body (114) and a dictionary (76)
of kind `bcns` whose one key holds its 3D box, six f64s; that box and the plan one
are the body's when it is trimmed, else the control points'. All but the trim move
with it, the body's Parasolid part (section 19) too: `xtMove.ts`,
docs/formats/x_t.md. The meshes saved of the body (below) are left out of one that
moves. openvwx draws its body. Vectorworks draws one with no body
from its points, and nothing of one that has a trim and no body; so does openvwx.

**Saved meshes (TDCT).** A body (114) of a solid holds two dictionaries (76) with
`TDCT` at +0x50 and nothing after it, each with a body of its own whose one section
is 17: a mesh of the solid's faces, a fine one and a coarse one (271 bodies in the
public files, of types 24, 34, 38, 84, 95 and 113; none has one or three). They
are in the coordinates of the body that holds them. Vectorworks 2026 shades a solid
from them as they are, so a NURBS surface moved without them kept its faces where
it was, its edges and points moved on; without them it makes them again from the
Parasolid part (seen in the free Viewer: surfaces moved, turned, mirrored, raised,
tilted and stretched). The additions (84) and multiple extrudes (38) openvwx moves
show right with theirs kept.

**Solids in Top/Plan.** Vectorworks draws a NURBS surface (113), and an addition
or subtraction (84), as all the edges of its body from above, hidden ones too:
the polylines of the body's sections 13 and 14 over section 0's points, in the
coordinates of what holds the solid (a private sample's plan preview); a surface with
no body is its four sides. `solidPlanLines.ts` leaves out an edge
seen end on and draws edges over one another once.

**3D.** Bodies (114) hold points and edges; openvwx rebuilds planar faces by
grouping edges into planes, tracing half-edge loops, resolving holes by
nesting, and triangulating, and builds ruled faces between twin curves. A
body whose edges are only three or more meridians from one pole to another
and closed rings round them is swept round the axis through the poles instead,
each meridian's height and distance from the axis blending into the next's (a
private 2025 sample's 80 existing trees: canopies of four meridians and two
rings, as edges with no faces; likely).
Points within 0.005 of each other on every axis are one vertex, and planes
within 0.00005 of each other in each component of their normal and within
their tolerance in offset are one plane, wherever the body lies, so a body moved with
its object rebuilds the same faces (2023 demo: 368 of 374 solid additions
the same after a move, 5 more within 1% of their area; a turn or mirror
leaves about 95% the same, nearly all of the rest within 1%).
Extrudes, sweeps, multiple extrudes and solid additions (24, 34, 38, 84) carry
an owner matrix: three rows at +0xcc (the images of the x, y and z axes) and
the offset at +0x114. What they hold (an extrude's profile, a solid's operands)
and their 3D box at +0x9c (`x1 y1 z1 x0 y0 z0`) are in that frame. Their
bodies' points are not always: an extrude's or sweep's are, but a multiple
extrude's or solid addition's are already in its parent's coordinates (2023
demo: all 81 bodied multiple extrudes and 752 solid additions whose frame
isn't the identity fit their plan box that way and none through their frame;
2026: 4 and 1,086), so openvwx draws those as they are and moves their points
with them. Their
plan box at +0x68 is that box's eight corners as the matrix places them (2023
demo: 4,664 of 4,779 extrudes, all 7 sweeps, all 92 multiple extrudes, 2,179
of 2,726 solid additions). Every such matrix there is a turn, or a turn and a
mirror (177 of 7,604); none scales. openvwx moves them by their offset and
plan box, turns and mirrors them through their matrix with the plan box
fitted to the turned 3D box, and leaves what they hold as it is. It scales
extrudes and multiple extrudes only: seen in the extrude's frame (the frame's transpose, the plan
scale with z kept, the frame), a scale must keep the profile's plane and the
axis apart, as it does for any scale of an upright extrude and for an even one
of an extrude lying on its side. The profile then takes the plane's part, the
3D box's heights the axis's part, the frame keeps its turn and its offset
moves, and the body (114) goes, the one aux record bodiless extrudes lack
(2023 demo: bodied ones keep 91, the TDMD dictionaries and the rest beside
it, as bodiless ones do). A multiple extrude's profiles all take the plane's
part and its 3D box their joint bounds; its body goes too, and it is lofted
from then on: scaled 1.5 × 0.7 in plan, each of the 12 bodied ones in the
2023, 2024 and 2026 demos that can be picked (the rest are in plug-ins) lofts
to its old body put through the scale, bounds and surface area alike. The
type-42 records, a multiple extrude's own and its profiles', keep their old
corners. It raises them by their offset's z (3D polygons and meshes by
their points' z and 3D box, groups by their 3D box, symbol instances and
plug-ins by their matrix's z offset at +0x96 + 88 and +0xf0 + 88), as
Convert to Group does to what a raised symbol or plug-in holds. Top/Plan draws an extrude's profile through the plan part of its
frame (the first two rows and the offset), at the plane its body starts from
(+0xc4, its 3D box's low z). An upright extrude's profile then lands on its
stored plan box wherever it did without the frame, and on 133 more in the
2023 demo (506 more in 2026); 3,186 of the 3,304 tilted ones fall inside
theirs, against 191 without the frame. A few stored plan boxes are stale: 30 extrudes on the 2023
demo's layers keep one metres from their body, so picking and moving go by
the 3D box through the frame instead. Symbol instances use their 4 × 3
matrix at +0x96, and plug-in objects (86) the 4 × 3 matrix at +0xf0 (§4),
for their 3D as for their 2D drawing: their own bodies, the solids, extrudes
and groups they hold, and a site model's terrain are all in the plug-in's
coordinates. Placed so, 2,192 of the 2023 demo's 3,195 bodied 3D parts of
plug-ins on its layers fall inside the plug-in's own 2D drawing as plan places
it (padded by a tenth of its size), against 479 as stored (2026: 4,671 of
5,791, against 764); in walls 799 of 964 (1,483 of 1,690), against 23 (26). A
plug-in's own body (only in walls, on these layers) meets its drawing in 6 of
6, 9 of 9 and 6 of 6 cases in 2023, 2024 and 2026, and in none as stored. The matrix's z
puts all 60 doors and windows in the 2023 demo's walls within their wall's
height (54 of 60 in 2026), against 24 (21) without it.

Extrudes are often saved without a body: 3,381 of 4,779 in the 2023 demo,
4,979 of 9,692 in 2026. Most are operands of a solid that has one; the rest are
mostly plug-in objects' parts. openvwx sweeps the profile (the extrude's first
drawable child, in its own frame) from its 3D box's low z to its high z. A
polyline's holes are the polylines and polygons inside it (an outline with
holes keeps its own closed flag at 0); an open polygon or polyline extrudes
closed, as it fills. On extrudes that do have a body, the sweep has the body's
bounding box for 1,371 of 1,373 with a profile (4,662 of 4,709 in 2026) and its
surface area within a fifth for 1,366 (4,705); most of the rest have curved
profiles, which the body tessellates differently. A multiple extrude (38) holds
306-byte type-42 records with no bounds (one in each bodiless one, 6 to 147 in
bodied ones), its body if it has one, its aux records, and then its profiles:
two rectangles or polygons in every demo, in its own frame, the first at its 3D
box's low z and the last at its high z, their points paired in order. 11 in the
2023 demo have no body, all inside groups; openvwx lofts those through their
profiles (more than two evenly between; unequal point counts split the longer
edges, opposite windings turn round, and each ring starts where it twists
least against the one below). Lofted so, every bodied multiple extrude in the
2023, 2024 and 2026 demos (81, 4 and 4) has its body's bounding box and surface
area, and every bodiless one lands on its plan box. A solid (84) says how it
combines its operands at +0x17d: 1 adds them, 3 takes the later ones from the
first, and 26 has none (generic solids, Parasolid only). The body of every
two-operand one with 1 whose operands' bounds tell spans both (23 in the 2023
demo, 174 in 2026); with 3 it lies inside the first (716 of 1,050 in 2023;
the operands of most of the rest are solids whose own bounds don't place
them). 8 and 9 (two operands, the body inside the second's bounds), 16, 17
and 19 (one operand) aren't identified. Its operands are in its own frame.
openvwx draws a solid without a body (only those it makes) from its
operands: an addition as they are, a subtraction by cutting the first with
the rest (BSP trees, after csg.js, over at most 4,000 triangles; past that
the first uncut), each operand's triangles first turned to face outward.
Drawn so without their bodies, all 378 bodied two-extrude subtractions in
the 2023 demo (623 in 2026) have their body's bounding box, 276 (547) its
surface area within 2% and nearly all the rest within a fifth (curved
profiles, tessellated more finely in the body); 57 of 58 additions (89 of
90) have its bounding box.

A sweep (34) has an extrude's header and 32 bytes more (356 in every
demo): f64s at +0x140 and +0x150 (0 in all 69 sweeps of the 2023, 2024 and
2026 demos: its start angle and pitch, in some order), the segment angle at
+0x148 (5.625, 10 or 20) and the arc at +0x158 (360, or 180), and a u32 at
+0x160 that is all ones in the 2023 demo's two without a body (9 of the 69
have none) and a small number or 0 in those with one. Its profile, its first
drawable child after the aux records (among which a bodied sweep keeps its
body), is in its own frame, and turns about a line parallel to its y axis:
through the 2D locus (17) the sweep holds beside it, at the locus's x (six of
the 69 hold one, some with the profile wholly to one side), or without one
through the profile's left edge (its plan box's x0). Every sweep's 3D box is
centred on that line across the turn. A point dx right of the line goes to
(x0 + dx sin θ, y, −dx cos θ) for θ from 0 to the arc: the 180° sweeps' bodies
fill the half on the profile's side, centred on the profile's own plane,
which settles the turn for 180° and 360° but not which way a smaller arc
starts. openvwx draws every sweep whose start and pitch are 0 that way, in
segments of its segment angle, with or without a body (its body's curved
faces don't rebuild: drawn so, three of the five bodied 2023 sweeps showed
1 to 8% of the lathe's area, and the one whose body rebuilds whole has the
lathe's surface area within 0.1%). 68 of the 69 then fill their 3D box
within 1%, and the other reaches 95% of its box's radius, centred on it.
Scaled evenly in plan (Scale Objects), a sweep whose axis stands upright
keeps its segments: its frame's offset takes the scale, the profile's points
take it across the axis and keep their height along it (as an extrude keeps
its height), its 3D box with them, and it drops its body, with 0xffffffff at
+0x160 as a bodiless one. A scale that isn't the same all round the axis
(any plan scale of a sweep lying down, or an uneven one) is refused for now. Model > Sweep makes them
bodiless like the demos' (an extrude's aux records, the profile, 0xffffffff
at +0x160), the profile stood up (frame rows x, z and −y, offset
(0, the profile's middle y, −its low y)) so it stands on the layer and turns
about the upright through its left edge.

Public sweeps, measured 2026-12-06 (`web/packages/vwx/src/vwxMeasure.ts`): the f64 at +0x140 is the pitch and the one at +0x150 the start angle, not the other way round. `spatial.sweep.asym` is recorded as `vs.BeginSweep(12.5, 287.5, 7.5, 4.25)`, titled "Sweep of 287.5 degrees with pitch 4.25"; its 2027 source and 2023 save hold 4.25 at +0x140, 12.5 at +0x150, 7.5 at +0x148 and 287.5 at +0x158. The case's title and argument order (start, arc, segment, pitch) say so, `solid.sweep.circle` (0, 360, 7.5, 0) agrees, and Vectorworks' STEP export of `spatial.sweep.asym` settles the sense: the turn runs from the sweep's own +z toward +x, starting at the start angle, and the profile rises along the axis by the pitch each whole turn (its start cap's outer corner is at (19.89, 2.5, 8.54), 12.5 degrees from +z, and its top is 3.39 higher at 300 degrees). The segment angle at +0x148 takes 3.6, 5, 6, 7.5, 10 and 18 in the public sweeps, and the arc at +0x158 takes 90, 180, 287.5 and 360.

Meshes (40)
are drawn face by face with each face's own colour and texture. A design
layer's elevation is not added to what it holds: objects are saved at their
heights in the model (§5).

**A plain wall** (what Rodeo draws with; a drawing with none to copy starts from
it. Saved as .vwx it becomes the wall below). A 256-byte wall record holding only the fields
named in §4 under 68 (the demos' are over 2,000 bytes, most of it not understood), with a
filled polygon for its plan drawing and a group holding one body: 12 straight
edges, each with its own two points in section 0, entered in section 14, and no
Parasolid section, so its faces come from its edges. It has no aux records,
components or solid additions, and all its children carry next≠0.

**A plain wall of layers** (Rodeo's own, packages/vwx/src/wallLayers.ts; unconfirmed in
Vectorworks). The same 256-byte record, with a filled polygon in plan for each
layer, side by side across the wall from its left, and a group (11) for each
layer in place of the one, each holding that layer's solid as a body of 12
edges and carrying the layer's fill colour in its own attributes, which is the
colour its body is shaded with. A layer's solid may stop below the wall's top
or run below its foot. The wall has no component record (69) and names no wall
style: what the layers are called and made of is kept in a "Rodeo Wall" data
record attached to the wall (Type, Layers, Side). Joins, cut ends, splits and
openings treat each polygon and each group's body as they treat a plain
wall's one.

**A plain wall as Vectorworks has it** (`formWalls.ts`, 2023 to 2027; built since
2026-12-27 round every plain wall Rodeo saves, and equal byte for byte, from the line on,
to the corpus's straight wall in 2027 and 2023; not opened in Vectorworks). Its record
after the fields of §4 (to +0xf7): `u32 style, u8, u32`, in 2027 four zeros, two flags (1
in 2026 and 2027, 0 before), in 2027 a zero, `f64 1000`, from 2024 `u16 1` and the
closure's name (u32 length, UTF-16 "Wall Closure-1"), its settings (557 bytes, then four
lists of `u16 count` and 22 bytes a layer, 2 between two), the name again, ten texts
(u32 length each, of the style; empty here), `u16 count` and the breaks. That is 2,262
bytes in 2027, 2,257 in 2026 and 2,183 in 2023 for one layer, and 88 for each more. Its aux
records: a group of the plan's outline, its layers (69), `lwew` (785 bytes and 39 for each
layer more), nbSO, ccDT, ldom, ttwr and a group of the layers' solids; its members the plan
(a polygon a layer, without a pen, then a line a side) and a solid (84) a layer with its
body. A layer (69) of 296 bytes has its two edges at +0xec and +0xf4 of the record for the
first, measured from the line. A door or window's break holds the wall's settings again.
How it is filled and textured, and which walls join which, follow ("A wall's fill, layers and
textures", "Wall joins"). A 2022 file's walls (1,728 bytes) are not worked out; saved for
2022 or before, a wall stays Rodeo's plain one.

**A wall's fill, layers and textures** (confirmed, 2023 to 2027, on every wall of the 405
public files; `formWallLooks.ts` writes them round the walls Rodeo made, `wallLookFaults`
checks them). A wall whose layers aren't filled by class has a fill in its own record too
(+0x64), and the outline of its plan (the polygon with 6 at +0x63) carries the wall's own
look, not a layer's; each layer's polygon (1 there) and solid (84) carry the layer's. The
wall's `ttwr` has parts 3, 7 and 8 (the whole, the left and the right side), then 14, 15, …,
one a layer from the wall's left: its texture, or 0 for a layer with none. A layer's solid
has the same parts. Its 3, 7 and 8 are −5, −4 and −3, which are the wall's own whole, left
and right, unless the layer has a texture: then all three name it; its parts from 14 list
every layer's again. A wall of one layer may hold part 3 alone (one public drawing's), its
solid still holding 3 and 14. In a new wall of one layer or two the dictionaries Rodeo writes
are Vectorworks' byte for byte, but for the spare entry and the last six bytes, which hold
whatever was in memory. A user's Vectorworks 2026 showed walls without this as having no fill,
and a layered one textured as a whole; that it now shows each layer's is not confirmed.
Byte +0x10a of the wall is 1 when it is drawn layer by layer, 0 when all of it takes the
wall's own fill and texture (2022 to 2027; `formWallLooks.ts` sets it on Rodeo's walls of two
layers and more).

In 2026 and 2027 a layer's block (296 bytes, the first at +0x52 of the 69) starts with its
name (UTF-16, up to 63 letters and a zero), then `u16` its number +0x80, `u8` whether it is
the core +0x82, `u16` what it is for +0x90 (0 other, 1 load-bearing, 2 insulation, 3 inner
finish, 4 outer finish, 5 air gap; from layers named so, likely), `u32` class +0x92,
`u32` material +0x96 and, its last four bytes, `u32` texture +0x124. A layer's bottom offset
is measured from the wall's foot, down being negative.

**Wall joins** (confirmed on 112 joins of five files of 2026 and 2027, three of them public
drawings; `formJoins.ts` writes them from 2026 on, and gives the corpus's three walls that
meet the records Vectorworks gave them). A join is in both walls, as an aux record 110 of
120 bytes each, with no GUID. Its body: `u16` the wall's own number for the join (from 1,
never two alike in a wall), `u16` its kind (14 a corner, 15 a tee; 16 and 17 are seen too:
17 two walls end to end in one line, 16 not worked out, its other wall not naming it back),
`u32` the other wall's name index, `u32` the other's number for the join, six zeros, `u16` 1
in the first wall of the two and 2 in the second (a tee's first is the wall that ends), `i16`
where it is in this wall: 1 its start, 2 its end, −2 along its side; zeros. Attached to it is
an `ndoc`: which layers meet which, 12 bytes a pair (at +3 `u8` 0 in the first wall and 1 in
the second, then `u16` the kind, `u16` and `u16` the two layers), the core's pair first.

The wall's break there (below) holds at +12 the name index of its cut and at +16 the join's
number. A joined end has flags 0 and its last 16 bytes say how far the wall's right face and
then its left run past the end of its line; an end with a cap has flags 0x20 and zeros, one
with none has 0 and zeros. A wall met along its side has a break of kind 2 where the other's
line meets its own, flags 0x80 when that is on its right side, its last 8 bytes how wide the
other is there. A wall that ends on another's side has its line run on to the other's line
(every one of 60), its drawing and solids stopping at the face.

The cut (116) is a polyline of points as a 21 holds them, x along the wall from its end or
the break and y across it: for an end, (far, width), a point at each layer's edge from the
left, the last twice (0x80 at +16 of the first of the two), (far, −width), `far` being the
furthest any face of the wall reaches past the end against the other's; for a side, the two
sides of the other wall where they meet the face, the first twice and the second three
times. It has an empty `ldom`, and in a tee an `ndle` in both walls: the edge the walls
share, at the foot and the top of the wall that ends, twice over, and 1e100, 1e100 turned as
the wall is. A cut is made when Vectorworks draws the wall: two files brought from an older
year have joins with neither cut nor `ndoc` (+12 is 0), so Rodeo writes a join so where no
file shows what its cut would hold: walls of unlike thickness, a line not in the middle of
the wall, a slanted tee, a tee of walls with more layers than one, and one wall's end meeting
another's end with layers in other order. Walls on different layers may be joined; which
walls three or more at one point join, and crossing walls, are not worked out.

**Walls in 3D** (confirmed, 2023 and 2026). A wall (68) holds its 3D twice:
a group child (11) of bodies, per component one solid plus zero-thickness
quads on the component's faces and centre line, and one solid addition (84)
per component holding that component's fill, class, material and texture.
The component solids are the same triangles in both (2023: 246 walls, 11,885
triangles in the components, 12,669 in the groups), so drawing both makes
every wall face fight for the same pixels in two colours; openvwx draws the
components and keeps the group only for walls without them. Moving a wall
shifts its box, its control line, its plan drawing, the points of the bodies
its group caches (not their Parasolid section, as for solid additions' bodies)
and its doors and windows; lifting one shifts its six heights and the same 3D.
Turning or mirroring one puts the same through the transform, the group's
boxes by their corners (it holds only bodies, which have no plan box to fit
it to); mirrored, its line's ends swap, so the components keep the side its
drawing and 3D show them on. A plug-in object turns by its matrix, each axis
row's plan part and the origin through the turn, its parameters left as they
are (a camera's eye and look-to point excepted). Mirroring one puts the
mirror into its matrix the same way, as Vectorworks saves mirrored ones: in
the 2023 demo 20 doors, 12 windows, a data tag and a batt insulation have a
matrix whose plan part mirrors (its z axis kept), and in the 2026 demo 14
framing members, 11 tapered extrudes, 4 data tags and a batt insulation. A
door or window set in a wall has its x axis along or against the wall's
line from start to end, mirrored or not, and the 2023 demo's doors take all
four ways (9, 8, 6 and 4); a mirrored wall swaps its ends, so each goes from
one of them to another. Cameras and Heliodons, which look or shine one way,
don't mirror. A slab mirrors its three points, outline, components and body:
the demos' slabs turn their points either way (3 and 5 on layers) and wind
their outlines either way, so neither is a rule a mirror breaks.
Editing a wall's ends moves each point of its plan drawing and its bodies
(the group's and the solid additions', which are aux records) with the end
it lies at, keeping how far it lies from that end along and across the
line; the line's ends are written at +0x9e. An end holds the points within
four times the wall's reach across the line of it (a tee's cut reaches
1/tan 15° times it), stopping short of the doors and windows set in it.
They are plug-in objects and symbols directly below the wall (63 on the
2023 demo, in 37 of its 205 walls; 61 in 36 of the 2026 demo's 201), their
matrices in the drawing's frame, turned with the line. They, their openings
in its drawing and bodies, and the points between its ends where walls meet
it or it breaks (19 and 62 walls without doors) keep their place from the
end that stays put, the start when both move: one plan transform, the
line's turn and that end's shift, moves them all. Where a door lies along
the wall is the box round its plan drawing (lines, rectangles, polygons,
arcs, loci and polylines, through its groups) through its matrix; its
stored box is its own frame's, its groups' and extrudes' reach metres past
it, and an extrude's profile is in the extrude's frame. One wholly within
an end's reach (an end cap) goes with that end. An end that moves can't
have one reaching over it, nor pass through one: 201 of the 2023 demo's
walls take a longer start and end (4 doors reach over an end) and 195 of
the 2026 demo's (11 ends refuse), whose walls also keep groups of lines,
some as aux records, moved with them.
Its heights map every z through the stretch from the old bottom and top to
the new (Object Info shows and takes them above the layer, and writes them
with its elevation in, §5): the six heights (its top and bottom, then likely each end's), the
group's and solid additions' 3D boxes and the bodies' points. With doors or
windows in it, every z below its top keeps its height above the bottom, so
the openings keep their sills and heads, those at its top go with it, and
the doors and windows rise with the bottom; its six heights must then be
its top and bottom alone (2 and 4 such walls on the demos slope over their
doors), and its top can't come down through an opening. Boxes are refitted
only where they were what they hold: a 2023 wall's own box is never its
drawing's (off by 0.1 to over 10 m), and its group's and solid additions'
seldom their bodies', so they stay as they are. Likely; untested in
Vectorworks.
A wall follows one it is mitred to: exactly two walls' ends within 1 mm of
each other on one layer or in one group, each end cut straight across (its
points there within 1 mm of a line lying along the wall from its end by k
times how far across it, and m) along the line through where their left
faces cross and where their right faces cross, a face being the least or
most any of a wall's points lies across its line (the bisector of the turn
when the lines lie alike in both), or both square in a straight run. 72 of
the 2023 demo's corners are, and 92 of the 2026 demo's; three or more
walls meet at 14 and 5 points, and the rest are tees, butts or cut
otherwise (the editor reads no join records; "Wall joins"). A wall lying on another
with the same ends, top and bottom (a copy made in place) can't be told from
it, so it takes no wall along; the demos' 29 walls sharing a line with
another are stacked at other heights, none alike. When a wall's end moves
(in Object Info, or the wall dragged, nudged, moved, turned or mirrored),
the end of the wall mitred to it there goes to the same point, as setting its ends would take
it, and every corner of a wall that moved, turned or followed is mitred
again: each end's points slide along their wall from the old cut to the
new. A straight run, a turn past 150° or a cut reaching past a wall's
middle leaves it square, as the Wall tool does. An end brought within a
door's trim of the door (a wall point more than 1 mm outside the door's
drawing, at 4 sides of the demos' 121 doors and windows) is no longer read
as cut straight, so that corner doesn't follow again. A wall's solid
additions take a move in their frame's offset (they hold nothing in it),
their bodies in the drawing's coordinates, so a moved wall still reshapes.
Likely; untested in Vectorworks.
A wall tees into another's side when, on one layer or in one group, its
line ends between the other's ends and its points at that end all lie
beside the other's side, between its faces (within 1 mm), its other end
beyond the face nearer it, the two crossing at 15° or more. Vectorworks
runs the line to the met wall's middle and each component (its lines,
polygons and bodies) to its own depth, short of the middle; the Wall
tool's tee runs it to the face, cut along it. The 2023 demo has 53 such
ends and the 2026 demo 62. The met wall's own plan drawing is saved cleaned
up there: at 47 of the 2023 demo's 53, its face lines stop at the teeing
wall's sides and its component polygons turn back into it between them
(where the other's components run in), so no line crosses the joint (2
keep a line across, 3 have both, 1 none on that face). Rodeo's tees and X
joins leave the met wall's drawing as it is. Split walls (Rodeo's Split)
are two walls whose ends meet at one point, square, on one line; how
Vectorworks keeps a wall it splits isn't known. When the met wall moves, turns, mirrors or
follows a corner, each point at the teeing wall's end slides along its
line until it lies as deep behind the met wall's face toward it as it lay
behind the face it met (the same face unless a mirror or a turn has
brought the other round), so every component stays as deep in it, the
line's end and an end cap going with them; a turn leaving them under 15°,
or bringing the met wall down on the teeing wall's far end, refuses. A
mirror swaps a wall's ends (so its components stay on the side its
drawing shows them), so the wall mitred at what was its start meets its
end. Likely; untested in Vectorworks.
Walls meet a wall's end in two more ways, at heights it stands at too: their
line's end at the same point (within 1 mm) without the mitre Rodeo cuts, three
or more there or two cut as Vectorworks cuts its own corners (the 2023 demo
has 101 such ends: 62 of two, 39 of three or more), or butted, their end
alone within its end zone between its faces and not a tee (33). When the
wall moves, turns or mirrors, an end at its point goes to where its end
went and a butted one as the end did (along and across it, across the other
way under a mirror), each keeping its cut, so the joint stays closed; how
Vectorworks then cleans the joint up isn't known. Walls stacked on it at
other heights (their height ranges not overlapping) stay.
A new wall is a copy of a straight wall on a design layer whose plan drawing
(lines, polygons, polylines and loci only) and 3D all lie on the cross lines
through its two ends, with no doors, windows or symbols in it: square ends,
without the joins that mitre most walls (the demos have 19, 14 and 10 such
kinds by style, thickness and height in 2023, 2024 and 2026). Rodeo stretches the copy from
its line onto the new one, along the line only, so the thickness and
components keep their width: the line, the drawing, the group's bodies and
boxes, and its solid additions, whose frames are bare in these walls (the
identity at the origin, nothing in them: their bodies are in the wall's
coordinates), so their 3D boxes take the stretch by their corners. A lift
(Move 3D, a layer's elevation, a copy onto a raised layer) keeps those
frames bare too and raises their 3D boxes, their bodies going up with the
wall's: Vectorworks keeps them bare at any elevation (15 of the 2023 demo's
19 wall kinds Rodeo can copy are on raised layers). The
copy's name is cleared and its class set; its aux records stay the template's, and a
body's Parasolid part is written again on saving when it is one Rodeo wrote (flat faces,
as long as the new edges make), else it stays the template's. Untested in Vectorworks.
**Openings in walls** (the Dover Dam demos of 2023 to 2026 and a reported 2022
house; likely, and nothing Rodeo writes of it has been opened in Vectorworks).
A door, window or symbol set in a wall is a plug-in object (86) or symbol
instance (15) directly below the wall, after its plan drawing and bodies, its
matrix in the drawing's frame: its origin on or beside the wall's line, its x
axis along or against the line and its z the wall's bottom (a window's sill is
in its parameters, not its matrix). The wall records it three times: in its
record's list of breaks, in its plan drawing and in its bodies.

*The break list.* A wall record (68) ends with `u16 count` and that many
blocks, running exactly to the record's end. All numbers little-endian. A block
starts `f64 off` (mm along the wall's line from its start), `u16 flags`,
`u8 kind` at +10 (1 symbol, 2 half, 3 peak, 4 cap, Vectorworks' own wall-break
kinds), a byte of no meaning at +11, `u32` at +12 and +16 (0 in symbol breaks;
in caps and half breaks a cut's name index and a join's number: "Wall joins"), and at +20 a `u32` length of what follows it before the block's
fixed part: 1 in every 2022 and 2023 block, and in 2024 to 2026 a UTF-16 name
(a cap's wall closure, 28 bytes; a symbol break's, 28, 42 or 46). The first
block is always a cap at -1 and the last a cap past 1e90; those between are in
order of `off`. A block's size is a base for its kind plus 4 plus that length:

| | cap | half | peak | symbol | a wall's component record (69) |
|---|---|---|---|---|---|
| 2022 | 409 | 401 | 401 | 413 + 84 per component | 82 + 284 per component |
| 2023 | 602 | 594 | 594 | 606 + 88 per component | 82 + 294 per component |
| 2024, 2025 | 607 | 599 | 599 | 611 + 88 per component | 82 + 294 per component |
| 2026 | 607 | 599 | 599 | 611 + 88 per component | 84 + 296 per component |

Measured 2026-12-07 on the public vwx-rosetta walls (docs/formats/vwx-objects.md): the 2023 caps are 607 bytes with the u32 at +20 0, where the drawings above hold 1 with the same 607, so in a 2023 cap that u32 does not count bytes (what it is there is open); a 2023 symbol of one component is 699 (694 + 4 + 1). The 2027 sources: caps 611 (607 + 4, u32 0), a symbol of one component 731 (699 + 4 + its 28-byte UTF-16 name), a half 603 (599 + 4) and component records of 84 + 296 a component. A drawing whose walls share one component count gives the solver one record length and no stride, so the 2023 and 2027 figures are kept as a year table (`YEAR_BREAK_SIZES`) for it, taken only when every wall walks exactly under it.

Component layers of styles (2026-12-07, `web/packages/vwx/src/styleRecords.ts`, checked by `styleRecords.check.ts`): a 69 child's blocks start at +0x52 with 284 bytes in 2022 (edges f64 at +0x8e and +0x96 in the block), 294 in 2023 to 2025 (edges at +0x98 and +0xa0, fills at +0xf4 and +0xf8), and in 2026 and 2027 start at +0x54 with 296 bytes each, the 2023 fields at the same places in each block. The two edges are a layer's start and end from the style's line (mm in the public files), so a layer's thickness is start − end and the layers chain end to start. The 2027 wall style's two layers (100 to 40 and 40 to −100) and slab style's one (125 to −125) match their IFC exports.

The sizes differ by version, so Rodeo solves them from a drawing's own walls
(two-cap walls give the cap, three-break walls the others, symbol walls of
different component counts the rest) and takes a list only when walking it by
those sizes ends exactly at the record's end; found so, without reading the
strings before it (the style's name and description, a fire rating and
classification texts, each `u32` byte length and UTF-16), every wall of the five
drawings reads: 246, 237, 235, 201 and 64. A wall with no component record has
none. A symbol break's last 20 bytes are `f64` the insert's matrix z (equal for
all 244 plug-ins checked), `u32 ref` and 8 zero bytes: `ref` is the u16 at
+0x1a of the insert's own record, the place of an object's name index, though
no name stands in the name table for it. So an insert copied without that
number (Rodeo used to clear it, as a name) is one its wall's break no longer
names. `off` is the insert's origin along the wall (all 254 in the demos; two
of the house's 21 lie 29 and 124 mm from it, why isn't known). Flags of a
symbol break: 0x04 a plug-in object, 0x20 a symbol; 0x40 when its matrix
mirrors; 0x80 when its y axis points to the wall's right, taking start to end
as forward; 0x200 and 0x400 only where the origin lies off the wall's centre
line (at a face, or by a component), so likely how it is set across the wall;
0x2021 on Wall End Cap objects. Between the block's header and tail lies a
copy of the wall's own attributes with its components (565 bytes and 88 a
component in 2023), like the one in the record's head from +0x112 but not
equal to it (21 to 27 bytes differ in every block), so Rodeo doesn't make one
from the head: a new break copies a symbol break of the same wall, of the wall
the insert came from, or of any wall of the drawing with as many components,
with its own `off`, flags, z and `ref`. In a drawing with no such break the
list is left as it is, and Vectorworks would likely not know the new opening.
Moving an insert rewrites its break's `off` (and its place in the order),
flipping it its flags, and taking it out removes the block and lowers the count.
The half, peak and cap breaks (walls meeting the side, peaks, ends) are kept
byte for byte.

*The plan drawing* stops at an opening: each polygon (the wall's whole outline
and each component's) is two pieces, one each side, the face and component
lines stop at the jambs, and short lines cross the wall there, often two or
three on top of each other in the classes of the wall and its components.
Finishes are often wrapped round the jamb, so a component's piece reaches up to
60 mm further into the opening than the core's, with a return. A swing door
914.4 wide with 19.05 jambs stands in a core gap of 952.5, the door's width and
both jambs, centred on its origin; a barn door of 2286 in one of 2286.
Rodeo cuts by taking the strip between the jambs out of every polygon and line
of the wall and adding a line across each piece's new end, drawn as a line of
the wall already is; it wraps nothing. It closes by removing the lines that lie
wholly within the opening and 60 mm either side, joining each pair of pieces
that face each other across it (one way of drawing, the same reach across the
wall) into one polygon, and each pair of lines along the wall into one.

*The bodies.* The wall's group holds each component whole, without its
openings, and one more solid spanning each opening (three in a wall of two
windows and a door, each as long as its opening and as high); the components
as they are cut are the solid additions' bodies, which is what Rodeo draws. A
finish wrapped round a jamb is part of its component's solid: a return across
the wall's depth at the jamb and, for some layers, up to 45 mm outside the gap
the plan drawing shows (a 12.7 mm finish returning 25.4 mm before the core's
jamb, in the 2023 demo), so the core's own hole is that much wider than the
plan's. Many solids' triangles, as their faces are rebuilt, don't close edge
to edge (a face's side meets two shorter ones); a house's gable walls have
tops that slope along them, and its eave walls tops bevelled across them.
Rodeo therefore changes only the piece of a solid round the opening and
keeps the rest of its triangles as they are. The piece is cut off 70 mm
either side of the opening and, first, 70 mm above its head and below its
sill too (25 and 5 mm are tried where a slope starts that close): what is left
is nearly always level and upright faces, whichever way the upright ones turn
in plan, and is taken as a stack of plan outlines up the wall. A piece that
isn't (the opening reaches the slope) is taken at its full height as a stack
of outlines across the wall, each in the wall's elevation, which a top sloping
along the wall allows, or as sections along the wall, which a top bevelled
across it allows; one whose faces lean both ways is left. To cut, the
opening's rectangle is taken out of each outline. To close, what stands
between the jambs and 60 mm past them (the returns) gives way to the wall as
it runs just outside on either side, carried straight across; a layer that
differs on the two sides is left rather than guessed. The piece is built
again from its outlines and joined to what was kept (points within 0.01 mm
made one, sides split where another's corner lies on them). The result is
written back as a body of straight edges (its Parasolid part is made from them on saving,
`xtBody.ts`), as a plain wall's is (§7), where those edges give the solid back when read: its faces
come from its edges, an edge wherever two faces meet at more than 0.1°. Where
they don't (faces that never met edge to edge), Rodeo keeps the component as a
mesh in its solid addition in the body's place, in the solid's own frame: a
solid addition with no body draws what it holds in its own class, fill and
texture, as Rodeo's own solids do. That is Rodeo's own reading:
Vectorworks 2026 opens such a wall but draws nothing for that component (its
Viewer, 2026-12-30), so a body is kept wherever its edges give the solid back to
0.01% of its volume and 0.1 mm of its extents. A mesh-kept component moves
and lifts with its wall (the solid's frame takes the move), but doesn't
follow when the wall's end is stretched or mitred again. On the reported
house every one of its 33 doors and windows in walls deletes; all of the
wall's components close for 21, some for 10 (the rest stay as they were, and
the edit says how many), none for 2. On the 2023 demo, 43, 7 and 1 of 51. A closed opening's own solid is taken
out of the group; a new opening gets none there, and the group's whole
components stay. A wall with no solid additions (a plain wall) has its one
solid in the group, and that is cut. The sheets cached beside the solids
(faces and centre lines, no volume) are left as they are.

*Openings per component* (a 2026 cavity wall): a window with a rebate cuts the
outer leaf narrower and lower than the insulation and the inner leaf, so its
frame sits behind the brick. The component solids and plan polygons hold each
opening; the wall also draws the whole stepped opening as a polygon, and keeps
lines in groups that draw with its own. Rodeo reads each component's opening
(its plan gap, or where the plan shows it whole the level cut of its solid;
its height from its own solids) and moves, closes and cuts each by its own.

*The hole is read from the wall*, not kept beside it: the gap in its plan
polygons about the insert's origin (the widest within the wraps' reach of the
narrowest, on nine lines along the wall), and in height the widest stretch its
solids leave free at the middle of that gap (the wall stands below a sill and
over a head), which gives a round window's hole its whole height. So an
opening Vectorworks cut and one Rodeo cut move and close alike, and a moved
door keeps the opening's size; Rodeo's own cuts are square, so a round window
moved has a square hole.

Walls drawn in one run are mitred where they meet: as every point of such a
wall lies on one of its two ends, each point at the joined end moves along
the wall by its distance across the line (left positive) times tan(turn/2),
less at the end of the wall coming in and more at the start of the one going
out, so both ends lie on the bisector of the corner and their faces meet
there (walking a wall from its end to its start turns both its along and its
across, so a wall already drawn meeting the corner with its start takes the
same factor). A wall ending on another's side between its ends (a tee) runs
only to the face of that wall nearer its own other end, the faces taken
from how far the other's plan drawing reaches across its line, and its end
is cut along that face: each point moves along it by its distance across
times −(n·f)/(u·f), u its direction, n its left normal, f the face's normal.
The wall met is left as it is (its face line still crosses the joint), and
a tee is refused when the walls cross at under 15°. The drawing's points and the bodies' points move alike; the group's
and solid additions' boxes are fitted to their bodies and the wall's own box
grows to hold the cut. A .vwx says they are joined ("Wall joins"), and there
the line of a wall that ends on another's side runs on to the other's line.
Its aux records stay as they are: its `TDMD` ones (its texture parts) hold
numbers near the line in about a quarter of the 2023 walls, not explained yet.
Untextured faces
take their fill as Top/Plan paints it, with class attributes resolved: a
hatch's ground, not the object's fill background, which hatch-filled
components often leave black.

**Site model terrain** lives in aux records (76) of the site model plug-in,
tagged at +0x50:

| Tag | Contents |
|---|---|
| `pNIT` | u32 version at +0x54; points from +0x58, 32-byte `(x, y, z, pad)` or, in newer files, 40-byte `(x, y, z, u32, u32, z)` |
| `eNIT` | one f64 per point, so its length gives the point count (and hence the stride) |
| `tNIT` | 51-byte triangles from +0x58: 3 × i64 point indices, 3 × i64 neighbours, 3 flag bytes |

The plug-in's own body is only its bounding box, and `DMT` records hold a 2D
topology without heights.

Hardscapes, landscape areas and site modifiers hold the same `pNIT`/`tNIT`
records, but theirs are not what they show: in a private 2025 sample whose
terrain lies well above zero, 18 hardscapes and 24 landscape areas hold one,
and those looked at lie flat between 0 and 91 mm while their slab meshes,
extrudes and plants stand at the terrain's height. openvwx draws a TIN only for the site model (`DTM6`)
and builds the others from their parts (confirmed in that file and the 2026
demo).

**Groups a plug-in keeps but does not show** are marked by an aux record
(76) among the group's own: an 84-byte one whose tag at +0x50 names the
group, or a TDMD dictionary of a telling kind. Stored backwards:

| Tag | Group | |
|---|---|---|
| `gorp` (prog) | profile group: what the plug-in is rebuilt from. A plant's symbol at 0 while the plant itself (an instance among its parts, and a `gles` copy) stands on the terrain; a door's handle symbol unplaced at the door's origin; a door-and-window assembly's frame and mullion plug-ins, the panels it shows being its other parts; a tapered extrude's profile; a massing model 5.9 m below itself; a landscape area's plant mix, one of each at its origin, its scattered plants being another group. In a plant symbol's plant, the image prop at its own size (2 m for a plant shown 500 mm tall), the plant showing a copy at its set height beside it; 22 of a private sample's 107 such symbols, placed nowhere, keep no copy | likely (a private 2025 sample: 25 plants, 31 landscape areas, 141 massing models; 2026 demo: 17 doors, 15 assemblies) |
| `gtap` (patg) | path group: a path plug-in's path, 2D, in the plug-in's frame: a hardscape's, landscape area's or massing model's outline, a plant's or hedgerow's run, a curb's line. Its first corner is the plug-in's origin for most. openvwx reads it as the object's path (VwxDocument.pluginPath), Reshape moves it, and drawing a plug-in again keeps it | likely (a private 2025 sample: every one of its hardscapes, landscape areas, massing models, plants, hedgerows and curbs) |
| TDMD `htap` (path) | a hardscape's or landscape area's boundary draped on the terrain, as a 3D polygon; 4 of a private sample's hardscapes have 4 or 5 corners left at 0 where draping failed. Every one of the 36 with such a group has other 3D | likely |
| `gles` (selg) | selection group: a copy of what the plug-in shows, or a box round it (a plant's tree, a hardscape's whole thickness as one extrude, a Laubwerk plant's ring and box), which Vectorworks doesn't draw: the Dover Dam demo's published PDF shows its Laubwerk plants with no ring | likely |
| `gchw` (whcg) | wall hole component group: the solids Vectorworks cuts a wall with where a door or window sits in it, and the same group in a symbol's definition. Its extrudes are deeper than the wall (a reported file's windows: 5.3 m deep for parts 0.3 m deep); Vectorworks doesn't draw them | likely (a reported file: every door and window in a wall has one) |
| `rcll` (llcr) | crop of a placed PDF (`__PDF`, below): its first object is the outline the page is cut to | confirmed (8 objects) |
| `ggcw` (wcgg) | wall hole box: a group holding one solid box the size of the frame's outer size (a door's frame extrudes have the same extent). Not drawn | likely (a reported file) |

openvwx leaves profile groups and draped paths out of 3D, and selection groups
out of plan and 3D where the plug-in shows something else there; wall hole groups
(`gchw`, `ggcw`) are left out of 3D wherever they sit, and an object's 3D height
and the model's bounding box don't include them. The rest it still builds.

**A placed PDF page** (File > Import PDF) is a plug-in of the format `__PDF`
with a TDMD record (76) of kind `_fdp` (pdf_) that holds the PDF file:

| Offset | Field | |
|---|---|---|
| +0x50 | `TDMD`, u16 5, `_fdp` | confirmed |
| +0x5a | u16 entry count n (3 saved by 2022, 5 in the 2017 and 2021 files) | confirmed |
| +0x5c | u32 length of what follows, counted from +0x60 (the record ends 6 bytes later) | confirmed |
| +0x60 | n × (u16 key, u32 offset from +0x60) | confirmed |
| at an entry | u16 value type (1 bytes, 8 i32, 0x13 f64), u32 count, the values | confirmed |

Key 1 is the PDF (one page, the one placed), key 4 an i32 that is 1 everywhere
(likely the page's number in it), key 5 an i32 1 (unknown); keys 3 (i32 0) and
6 (f64 0) are only in the five-entry blocks (unknown). The page's crop box is
stretched onto the plug-in's last rectangle child, x 0 to `LineLength`, y
±`BoxWidth`/2 in its own frame, and cut to the shape in its `rcll` group (whose
left, top, width and height a TDMD `niap` record holds too, as 4 f64). It is
drawn over the plug-in's own fill, and the plug-in's own line goes round it
when there is no crop (likely: one file's preview).

**Placing a slab** copies a slab plug-in (`Slab`, parameters `Style`,
`Bounding`, `Texture Set`, `Height`: none holds the outline, which is its
first polyline) whose outline is a rectangle and whose parts are only
polylines, polygons, groups, slab pieces (71) and bare solid additions (the
2023 demo's pieces are slabs, the 2026 demo's solid additions), with its 3D
inside the outline in plan. Its parts are stretched in the plug-in's own
frame along the outline's two sides about its first corner, the pieces'
three points, boxes and bodies with them; the plug-in then turns and moves
as a whole (by a quarter turn at most, to the axis nearest its first side)
onto the rectangle drawn, and its box is its parts' as the matrix places
them. The 2023, 2024 and 2026 demos offer 6, 9 and 6 such kinds by style
and thickness; each lands on its rectangle in plan and 3D to 0.01 mm.
Untested in Vectorworks.

**Placing a plug-in object** copies one the drawing has, as Duplicate does
(every object record unnamed), on the layer, then turns it about its
insertion point (the matrix's translation) and sets it down: the matrix's
rows and translation and its box go through the turn (§4, 86), and its
drawing and 3D, in its own frame, follow. Its parameters are the copy's as
they are. The 2023 and 2026 demos' 16 kinds on design layers each place,
turn and reopen this way. Untested in Vectorworks.

**Renderworks cameras** are plug-in objects (86) whose parameters' format is
named `RenderWorks Camera`; a sheet viewport's camera sits in a group inside
the viewport. Its view is in the parameters, in the model's frame (mm):
`__Point3DCameraX/Y/Z` the eye and `__Point3DLookToX/Y/Z` the point looked
at; `ViewAngle` the angle across the picture in degrees, `AspectCustom` its
width over its height, `Projection` (`Perspective`), `Name`. The eye's z is
the matrix's z (§4, 86) plus `CameraZPos`. Confirmed on the 2024 and 2025
demos' one camera each (its eye lies inside the model, 1.5 m above its
matrix's z).

The plug-in stands where the camera does, turned the way it looks: the
matrix's translation is the eye's x and y, its rotation the pan toward the
look-to point in plan, and `LookToZPos` the look-to point's z less the
matrix's z. `LineLength` is the plan distance from the eye to the look-to
point. The grips: `ControlPoint02` lies on that line a quarter of the way
along, where the name is, and `ControlPoint01` on an edge of the view, half
the `LineLength` from the eye at half the `ViewAngle`. The plug-in's box is
its children's boxes placed by its matrix. Rodeo writes these when it points
a camera, and puts a move or turn through the matrix and the `__Point3D*`
points (and a lift to the matrix's z) when it moves, turns or duplicates
one; `__LookToXPos/YPos` and `Tilt` (0, though the view tilts 4°) are
unexplained and left as they are.

The `__CameraCorner_*` points are the picture's corners as far from the eye
as the point looked at: with D the distance to that point in 3D, the picture
is `2 D tan(ViewAngle / 2)` across and that over `AspectCustom` high, square
to the view. X is ahead of the eye in plan (`LineLength` less, for the top,
half the height by the sine of the view's tilt), Y across (−half the width at
the top left) and Z a height as `LookToZPos` is. Those of the demos' camera
come out to 1e-11 mm.

The format has 64 parameters, the same in the same order in the files of
2021, 2022, 2024 and 2025 (`formCameras.ts` lists them with what a new one
has in each). The plug-in's number is 0x1cc (§7.3b) and it holds both 2D and
3D: beside its drawing (its line of sight, the edges of its view and an arc)
a 3D locus at its origin, so its 3D box is that point, and its name as a
text 10 points high on paper, level however the camera is turned, centred
at `ControlPoint02`.

A new camera is a copy of one the drawing has, the plug-in and its
children (its records, parameters and plan drawing), with no name of its
own (+0x1a 0), the matrix's z its layer's elevation (§5) so its heights
above the layer are all in `CameraZPos` and `LookToZPos`, and `Name` and
`__PrevName` set to "Camera n" and `__Active` false (likely whether the
view is looking through it, so it isn't copied). It is then pointed as
above. In a drawing with none, Rodeo makes one of 15 parameters. Vectorworks
2026 opened that with an empty Plane field and no name, and made other
heights of it once it was double-clicked, so saving a drawing gives each of
Rodeo's cameras the 64 (`settleCameras`), the corners of its picture, the
locus and the name; opening it takes the last two off again. Not tried in
Vectorworks since. Not known: what `Aspect` says of a picture that isn't 4:3
(Rodeo leaves it `1.33(4:3)` with the real one in `AspectCustom`), and how
`FocalLength` follows from the angle (left at a new camera's 31 mm).

**Light objects (81)** are 396 bytes in every demo, with an attribute block
and plan box (§4.2) and then: +0x8c its position `(x, y, z)` f64; +0xa4 u8 1
when on (0 in the Heliodons' own lights, whose copies in their groups are 1);
+0xa6 colour `(r, g, b)` f64 0..1 (1, 0.98, 0.96 for a warm white); +0xbe
f64 brightness, 1 = 100 %; +0xcc f64 (100 to 4000: lumens?) and +0xd4 f64
a colour temperature in kelvin (2700, 3000, 3400); +0xe2 u16 kind, 0
directional, 1 point, 2 spot (Vectorscript's numbers); +0xe4 a directional
light's direction and +0xfe a spot's, unit `(x, y, z)` f64; +0x116 and
+0x11e f64 a spot's spread and beam, radians (70° and 30°, 85° and 45°: the
spread is always the wider). In the demos they sit in symbol definitions
(light fixtures, placed 75 to 134 times in each large demo) and Heliodons,
whose lights are directional along the sun. Likely (every placed light lands
inside the model, 85 to 93 % of the spots aiming down; the Heliodons' lights
are kind 0, the bare bulbs 1 with default directions, the downlights 2).
openvwx writes the on byte, kind, colour, brightness, spread and beam in
place (Object Info's Light section), leaving the lumens and kelvin fields as
they were; whether Vectorworks then lights by the colour or the temperature
is not known. A move shifts the plan box and the position's x and y, and a
lift its z; aiming writes a unit vector into the direction the kind reads.
The position's order is `(x, y)` as written above, not the plan box's
`(y, x)`. Likely: in two demos' small boxes (the fixtures', under 500 mm),
read so it lies inside 15 of 16 and at the centre of 7; read the other way,
inside 13. A new light (the Light tool) is a copy of one the drawing has, a
fixture's in preference to a Heliodon's, with its position (its z the
layer's elevation plus the height above it), kind, direction and on byte
written and its plan box carried along as a move would. A drawing with no light gets one from a built-in 396-byte record (a point light, on, warm white at 100 %, 1000 lumens, 3000 K, a spot's 85° and 45°, both directions straight down; `lightTemplate`), added only when a light is placed; Vectorworks has not opened one made so. The
fixtures' lights have a white pen (colour 256), so plan draws light objects
in a colour of its own rather than their pen's.

**Heliodons** are plug-in objects (86) named `Heliodon`, their sun in the
parameters: `__Latitude` (degrees, positive) with `__NorthSouth` `N` or `S`,
`__Longitude` with `__EastWest`, `StdMeridian` the time zone (`GMT -05:00
...`), `DaylightSavings`, `UseSolarTime`, `Month` (`June`), `Day` (`21`) and
`Time` (`16:30`, solar time when `UseSolarTime` is set, else clock time). It
writes what it works out from them alongside: `SolarTime`, `SolarAltitude`
(`61° 39' `, a trailing space), `SolarAzimuth` (`226° 16' [133° 44' west]`:
from north clockwise, then the angle from north to the east or west),
`Sunrise` and `Sunset` (clock time) and `__C4DHours`, `__C4DMinutes`,
`__C4DDay` and `__C4DMonth` (1 to 12, the solar time and date again). Its
directional lights (81) inside shine away from the sun:
`(-sin az cos alt, -cos az cos alt, -sin alt)`, level when the sun is below
the horizon; turning the plug-in doesn't turn north. The demos' altitudes and
azimuths agree to a hundredth of a degree with the usual declination
(`-23.44° cos(360°(n + 10)/365)`) and hour-angle sums, and the sunrises and
sunsets to the minute with the sun's centre 0.833° down, the time zone's
meridian against the longitude and the equation of time
(`9.87 sin 2B - 7.53 cos B - 1.5 sin B`, `B = 360°(n - 81)/364`) taken in.
Likely (six Heliodons in each of two demos; set to their own sun again,
every shown figure comes back the same but one azimuth a minute out, and the
older demo's `__C4D` hours and minutes, which differ there, and the lights
turn under 0.01°). Rodeo writes these
and the lights when a Heliodon's sun is set.

Its plan drawing is a compass with an `N` and one label, a text (10) among
its children whose lines are `Time`, the `City` (empty in most) and
`Day. Month` (`21. June`), as every demo Heliodon's are. Rodeo prints the
label's first and last lines again when they still read as the parameters
did, leaving the city line and the rest of the drawing; which time the
label shows when `UseSolarTime` is off is not known (Rodeo prints `Time`).
The plug-in's own box isn't its drawing's as the matrix places it (off by
1.5 to 6 m in the 2023 demo, empty in 2026), so it stays as it was.
Setting the longitude writes `__Longitude` and `__EastWest`, and daylight
saving `DaylightSavings`; a clock `Time` then stays and the sun moves.
`StdMeridian` names the zone as `GMT -05:00 ...`, followed by text from a
list Rodeo doesn't have. A new Heliodon is a copy of one the drawing has; a drawing with none gets one made from built-in parameters (`heliodonParams`, Greenwich on 21 June at noon), a compass drawing and a directional light, as a first camera is (`cameraFields`: a 60° perspective lens, a body, a lens and the edges of its view), in `viewObjects.ts`, added only when one is placed. Untested in Vectorworks: it has 19 of the 61 parameters Vectorworks' own has (the same 61 in 2022 to 2026), and what of `__Region`, `Position`, `__StdMerid` and `__HeliodonSymName` a made-up one may say is not known.
Untested in Vectorworks.

**Typed dictionaries** (`TDMD` aux, also used for the colour table, §4.2):
4-char kind at +0x56, u16 entry count at +0x5a, u32 end at +0x5c, then
`(u16 key, u32 offset)` entries from +0x60 (offsets from +0x60); each value
is u16 type (8 = i32, 1 = byte, 6 = f64), u32 count, values. Kind `ttwr`
is an object's RenderWorks texture, one value per texture part under each
key, the parts in the same order under every key:

| Key | Type | Meaning | |
|---|---|---|---|
| 1 | i32 | the part's id (table below) | confirmed |
| 2 | i32 | the texture layer: 0 the part's base texture. The scripting reference gives decals layers above 0; every one of the 227,583 parts in the corpus holds 0, so how a decal is stored isn't known | likely |
| 3 | i32 | the texture: a texture's name index, 0 none, −1 the class's (the class record's +0x9e). −5, −4 and −3 in a wall's layer: the wall's own, of the whole, its left and its right side | confirmed |
| 4 | byte | flags (below) | likely |
| 5 | i32 | the mapping kind (below) | confirmed |
| 6 | 6 × f64 | offset across and up (mm), the scale, the scale again (the two are equal in every part), the rotation (radians), a radius (mm) | confirmed |
| 7 | 12 × f64 | the object's space to the texture's, as every matrix here is held: the images of the object's x, y and z axes, then an offset (below) | confirmed |
| 8 | i32s | one 0 in most; some dictionaries lack it. 20 plug-in objects of the Dover Dam demos hold `0, 3000` or `0, 3000, 3001` and then a second (and third) group of parts under keys 9–15 (17–23), laid out as keys 1–7 are: what the groups are isn't known, and openvwx leaves them as they are | |

Which value means none and which the class's was settled two ways: the
scripting reference says 0 is None and −1 Class Texture, and in the corpus an
object holding −1 sits in a class that has a texture thousands of times
(3,664 of the 2023 Dover Dam demo's 4,248 such extrudes), while one holding 0
almost never does. A part showing none of its own shows what holds it shows: a
part other than the whole object the whole object's texture, an object its
container's.

The names and numbers below are Vectorworks' own, from the header
`RenderOptionsValues.h` of its public SDK (github.com/VectorworksDeveloper/SDKExamples)
and its public scripting reference (github.com/Vectorworks/developer-scripting:
`SetTextureRefN`, `SetTexMapIntN`, `SetTexMapRealN`, `SetTexMapBoolN`); how
the file holds them, and which objects hold which, is from the corpus.

Part ids: 3 the whole object (Overall); 4 Top, 5 Bottom, 6 Sides of an extrude
or sweep; 7 Left, 8 Right, 9 Start Cap, 10 End Cap, 11 Top, 12 Bottom, 13 Holes
of a wall; 14 Top, 15 Bottom, 16 Sides of a slab or roof face; 17 Top, 18
Bottom, 19 Sides, 20 Gable Walls, 21 Fascia, 22 Attic, 23 Soffit, 24 Dutch
Walls, 25 Dormer Walls of a roof; 26 Frame Cap, 27 Panel Face of a curtain
wall; 100 and up a plug-in's own parts, which it names (1000 on 28 plug-in
objects; some plug-ins use 10 and 20). Two uses the header doesn't give: a
mesh's parts from 4 up are its materials, each face naming its part in the
`TeMe` map's key 3; and in a wall, and in the component solids (84) inside it,
the parts from 14 up are the wall's components in order (a wall with N
component solids holds N of them, in every wall of the corpus). Walls, slabs
and their component solids hold all their parts whether or not each was
textured apart; an extrude, sweep or solid holds part 3 and a part 4, 5 or 6
only for a face textured on its own (624 extrudes hold one such part).

Flags (key 4), bit 0 the lowest, in the order of the scripting reference's
selectors: 0 the mapping was set (clear on a part still mapped by default), 1
flipped, 2 repeats across, 3 repeats up, 4 aligned to the face's longest edge,
5 world Z, 6 auto-aligned to each face, 7 measured from the world's origin
(the header's `fUseWorldOrigin`, new in 2022, which has no selector; its bit
is a reading of the one bit left). Bits 2 and 3 are set in all but 7 parts.
Common bytes: 0x0c (never set), 0x0d, 0x4d, 0xcd, 0x5d.

Mapping kinds (key 5): 0 Plane, 1 Sphere, 2 Cylinder, 3 Algorithmic (Perimeter
on an extrude or sweep, Roof on a roof), 4 Shader (in no file), 5 Imported (a
mesh's own UV map, below), 6 Default by object type (image props), 7 Surface
UV. Object Info's Auto-Align Plane is kind 0 with flag bit 6.

The radius is a sphere's or cylinder's; on other mappings it holds a size of
the object when the mapping was last set by default (half its width, or 1000),
or 0. The offset in key 7 is likewise set from the object's box when a default
mapping is made (minus the middle of an extrude's box in its own frame, in x
and y), and goes stale when the object is reshaped: an extrude scaled to three
quarters keeps the offset and radius of its old size.

A dictionary can hold no parts (key 8 alone: 470 extrudes in the 2023 demo).
The directory has a spare entry after the last (zero in most, stale bytes in
some) and the values end 6 bytes before the record's end, at the u32 at
+0x5c; rebuilt from the values read with that entry and those bytes kept,
every one of the 30,497 dictionaries of the 2026 JohnMosbyHwy demo and all
but 5 of the 2023 Dover Dam demo's that hold parts come out byte for byte
(the 5 hold the further key groups). openvwx edits
a part's values in place; adds or removes an extrude's, sweep's or multiple
extrude's Top, Bottom or Sides part by rebuilding the dictionary, only when it
rebuilds byte for byte and holds no keys above 8; and writes a new dictionary
with the whole object's part for a 3D object that has none or an empty one,
mapped as most objects of its type in the drawing are. None of what it
writes has been opened in Vectorworks.

Key 7 takes a point p of the object to the texture's space: t = p.x·r0 +
p.y·r1 + p.z·r2 + offset. There the image runs along t.x and up t.z, and t.y
is the depth a plane mapping looks along; a plane shows (t.x − offset across,
t.z − offset up). So identity axes face the front, and the axes (1,0,0),
(0,0,1), (0,−1,0) with an offset whose middle number is the face's height lie
on a floor. p is in the object's own frame for an extrude, solid or plug-in;
for a 3D polygon in its own (its first vertex, x along its first edge, y up
its face, z along its normal), and for a mesh in that of its first face, made
the same way. Four things say so. In the 2026 JohnMosbyHwy demo 98 % of the
35,085 corners the leaves' triangles share get one (u, v) from every triangle
(11 % when the rows are read as the texture's axes). The 2023 Dover Dam
demo's eight plane-mapped ground meshes, turned and tilted, come out as plain
plan coordinates, their first faces' frames undone exactly. Its rug, laid
flat, shows its image once, edge to edge. And a repeating image on the floor
of a private sample matches Vectorworks' own render of it to a pixel. Until 2026-12-29 openvwx read the rows as the texture's
axes, which agrees only for an unturned polygon with no offset: floors came
out as streaks.

How openvwx draws each kind is its own reading (the sources name the kinds
and their settings, not the arithmetic): see `texcoords.ts`. Three things in it
are measured from real drawings. A plane follows key 7 (above). A Perimeter's
heights are measured from the object's top: an image taller than its wall
lines up with the wall's top and runs out at the bottom in Vectorworks' own
render (one private sample; a wall with surface UV starts at the bottom in
the same render). And Surface UV on a level face runs from the far
side of the object's box: eight thin panel extrudes of one drawing each hold
an image as wide as the panel, flipped, with an offset of the image's width,
which reads the right way round only if the unflipped coordinate runs from
the box's far x backwards. That is the panel's top; across its bottom it runs
from the near side, so either end reads the same way seen from outside (a
private sample's three flipped panels, two seen from the top and one from the
bottom, all read right in its author's render, 2026-12-27). Perimeter likewise
runs clockwise round the outline seen from above: a flipped panel of the same
drawing reads right only so. Triangles are not trusted to be wound outward (an
extrude's sides and caps come either way), so no direction is taken from a
face's normal.
Mapping 5 is UV: a mesh (Laubwerk plants) holds its texture in a part of
its own with mapping 5 (part 4; its whole-object part 3 has none), and its
UV map in a TDMD of kind `TeMe` (stored `eMeT`): key 1 a normal per vertex
(3 f64), key 2 `(u, v)` per vertex (2 f64, fractions of the image, v up),
key 3 two i32 per face: the texture part it shows, front and back (4, 5
or 6 in the plants, whose dictionaries hold parts 3–6: openvwx draws each
face with its front part's texture), key 4 one i32 (1, 2 or 3 across the
610 maps of the corpus: 3 in these), key 5 one f64 (50 here, 70 in others), key 6 three f64 (the vertex count, then two numbers not
worked out: they aren't sums of the points, normals, areas or (u, v)), key 7
twelve f64 (an unturned frame at the origin) in all 46 of the 2026 JohnMosbyHwy
demo's. openvwx writes new UV-mapped meshes (SketchUp import) so, with one
texture in part 4, a vertex for each distinct corner, (u, v) and face normal,
0 for key 6's unknowns, and the map before the ttwr among the aux records, as
the plants have them; read back, simplified and drawn by openvwx, not yet
opened in Vectorworks. Mapping 0 on a
3D polygon is a plane measured in the polygon's own frame (key 7, above),
and the image spans the texture's size
× scale across and that × the image's height over width up. Every image prop's panel in a private sample (about
5,000) comes out exactly 0..1 across and up so.
Objects without their own texture show their container's. An image prop is
mapped 6, and a panel of it with no texture of its own (30 in The Cube's
plant symbols, placed thousands of times) shows the image once across and up
the panel in that same frame, not tiled at the texture's size (25.4 mm for
most props); the 112 panels with their own mapping come out the same so. An Image
Prop (the plug-in of that name) shows its picture once on each such panel
whatever mapping its own record gives (a 2026 drawing's say 0, plane, at
scale 1 on a one-inch texture, which would tile it hundreds of times). A
window's and a door's glass is the same case the other way: its `ttwr` holds no
texture, and it shows its class's.

### 7.2 Worksheets (18) and worksheet images (56)

A worksheet and each of its database blocks (type-60 children) hold a grid
laid out the same way:

| Part | Layout |
|---|---|
| counts | u16 columns, u16 rows (worksheet +0xc0, block +0x8c) |
| table | from worksheet +0x22a or block +0x98: 8-byte entries `u32 flags, u32 offset` (from the table start − 8): one per column, then per row its header and one per cell (offset 0 = empty), then one whose offset is the record's end. The items follow the table in the entries' order with nothing between them (all 48 sample worksheets: laid out again from their items they are the same bytes) |
| column | u16 1, u16 width (points), u16 left (the widths before it added up) |
| row | u16 kind (2 plain, 4 database, 3 database subrow), u16 height (points), u16 top, u16; a row's top is the top of the row before plus its height plus the heights of its subrows when it is a database row (all 48). A database row goes on with u32 the name index of its block, u16 subrow count, u32 criteria length in bytes, the criteria (a formula, below) |
| cell format | +0x02 u8 alignment (0 general, 1 left, 2 right, 3 centre); +0x06 u16 font size; +0x08 u16 style (1 bold, 2 italic); +0x0a u8 number format (0 general, 5 dimension, 11 area, …); +0x0b u8 accuracy (decimal places, or fractions of 1/2ⁿ inch); +0x0d u8 wrap; +0x11 u8 merged, then u16 top, bottom, left, right (1-based); +0x1b u8 filled, +0x1c u16 fill colour |
| worksheet cell value | at +0x6a: u8 kind (0 text, 1 formula, 2 number), u8 (uninitialised: it differs between copies of one worksheet), u32 length, 34 bytes of cached result, then the text (UTF-16; an empty cell keeps 2 zero bytes), the number or the formula's tokens |
| cached result | u8 kind: 0 = f64 at +2, 7 = i32 at +2, 5 = text. A formula cell holds no text: for kind 5 the f64 at +2 is a number (below) and the text is nowhere in the cell. The bytes after the first 10 are uninitialised |
| number cell | its tail is 14 bytes: u16 0x065a, the value as an 80-bit x87 extended float, u16 0x0690 (all 33 in the sample rebuild byte for byte): a formula of one number |
| block cell value | at +0x6a: u8 kind (5 text: u32 characters, UTF-16, then 2 uninitialised bytes; 0 f64; 7 i32), u8 uninitialised. Six cells of kind 4 in the 2026 demo are not decoded |

**Formulas.** A formula cell and a database row's criteria hold the same
thing: u16 tokens, ending 0x0690, in postfix order (operands, then the
operator) except that a function's token comes before its arguments. Read from
the 384 formulas and criteria of the public demo files (2023 to 2026), which
decode and encode back to their own bytes (`formula/corpus.check.ts`):

| Token | Payload | Meaning |
|---|---|---|
| 0x065a | 10 bytes, 80-bit float | a number |
| 0x0295 | i32 | a whole number |
| 0x065b | u32 name index, UTF-16 zero-ended | 'text'. The index is the name table's for that text (a layer's own for a layer name) in 110 of 137 with a name there; 27 hold 0 though the text is a name |
| 0x0695 | u32 0, UTF-16z | 'text' naming an option, first in a function's arguments ('gross', 'finish') |
| 0x0696 | u32 0, UTF-16z | 'text' after the 2026 keyword 0x0348 |
| 0x029b | UTF-16z | a bare word with wildcards in criteria (EF_*) |
| 0x0291 | | TRUE |
| 0x029c / 0x029d | u32 name index of the record format, UTF-16z | a record's name, bare / in quotes |
| 0x029e / 0x029f | u16 field type, u16 value offset, UTF-16z | a field's name, bare / in quotes, straight after a record's. Type and offset are the record format's own (§7.3) in 202 of 255; the rest hold 0 or another value, so they are a hint |
| 0x0299 | u32 name index of the worksheet, UTF-16z, i16 rows, i16 columns | another worksheet's cell, as rows and columns away from the cell holding the formula |
| 0x0665 | | brackets, after what they hold |
| 0x02a5 | | closes a function's arguments |
| 0x02a6 | | straight after a function's token: no arguments (`=COUNT`); two cells close an empty call with 0x02a5 instead |
| 0x0661 | | opens a set `[…]`, which `0x0308 0x0641` (R, IN) closes |
| 0x0296 | | before a bare criteria keyword, always; before some bracketed terms. What it says isn't known: kept as read, written before bare keywords |
| 0x0647, 0x0646 | | = and <>, after their two operands |
| 0x064f, 0x0648 | | & (and) and \| (or) |
| 0x0654 | | × |
| 0x0641 | | IN: the set, the keyword R, then this |
| 0x0682 | | IF, after its three operands |
| 0x00e4 | | after an area field: its cells are whole numbers near the field (rounding fits 25 of 28 in the 2023 demo), not settled |

Functions: 0x029a DATABASE, 0x02c7 COUNT, 0x02e8 AREA, 0x02f3 VOLUME, 0x02ee
LENGTH, 0x00f3 CONCAT (named from Vectorworks' scripting documentation and
their use); 0x01e8 (called with 'finish', 'classification', 'MEMBER PHYSICAL
LENGTH': taken to be OBJECTDATA), 0x039b (compared with 'Polyline',
'Countertop': an object's type name), 0x02c2, 0x01ef, 0x01e0 and 0x01af are
not named. Criteria keywords: 0x0308 R, 0x0305 L, 0x0328 PON, 0x031e
NOTINDLVP, 0x0319 NOTINREFDLVP; 0x031d, 0x0345, 0x0346, 0x0348, 0x034d and
0x0350 (2025 and 2026 files) are not named. The door schedule of every demo:

```
=DATABASE(((R IN ['Door']) & ('Door'.'OnSched'=TRUE)))
029a | 0661 065b 'Door' 0308 0641 0665 | 029d 'Door' 029f 'OnSched' 0291 0647 0665 | 064f 0665 | 02a5 0690
```

No file seen holds + − ÷ ^ < > ≤ ≥, FALSE, a cell of the same worksheet (A1),
a range, SUM or the maths functions, or the criteria keywords for type, class,
symbol and name, so their tokens are unknown and openvwx can't write them.

**Database rows.** The cells of a database row (its header row) are its
columns' formulas. A cell's table-entry flags say how its column behaves: 0x8
Summarize (one subrow for the objects that agree in it), 0x10 sorted
ascending with the sort's precedence in the high word (1 in all 36 sorted
rows), 0x40 Sum; 0x4 is on nearly every header cell (meaning unknown), and no
descending bit occurs. The row's own entry has flags 6 (37 rows) or 0 (16);
what that says isn't known. A header cell caches its column's total for a
number column (every case: fields, COUNT, AREA, VOLUME); for a text column it
caches a number the files don't agree on a rule for (the count of non-empty
subrows fits 18 of 22).

The block (60) holds the subrows: +0x50…+0x97 its header (the same in every
block but its counts and three bytes that take two values), then the table.
A subrow is a 12-byte header (u16 3, u16 height, u16 top, u16, u32
0xffffffff when it stands for several objects, else 0) and a cell per column.
Every subrow cell of the four demos (13,837) has one and the same format, not
its header cell's: a worksheet image draws it in the header cell's. The
block's children: type 61, the display order (u32 count + 1, then u16 1-based
subrow numbers: ascending by the sort column under a natural,
case-insensitive comparison in all 36 sorted rows, ties in the order they had);
type 124, the objects (u16 n, then n × `u16 7, u16 subrow, u32 name index`),
grouped by subrow. An object a block lists has a name index at +0x1a (§3),
with no entry in the name table unless it is named (18,938 of 18,944 entries;
6 are 0). All 53 database rows and their blocks rebuild byte for byte from
this (`worksheetDb.check.ts`, `worksheetItems.check.ts`). 30 of the 83 blocks
belong to no row (left behind by edited rows, it seems); nothing draws them.

Cached numbers are in document units (lengths in feet in an imperial file;
areas and volumes in its square and cubic units). Worked out from the
drawing's records, 4,098 of 4,112 subrow cells openvwx claims equal the
files'; the other 14 are in the 2024 demo, whose worksheets were saved stale
(the same columns match in the other three years).

**What openvwx writes.** A formula made of the tokens above, with its cached
number. A database row: its header, its header cells (flags 0x4 and the
column's), its block with the files' block header and subrow format, its
order and objects lists; an object with no name index is given one with no
name. A formula it can work out but can't write (+, A1, SUM…), or that comes
to text, is saved as a plain cell holding its value, and its text is kept in
a "Rodeo Show Data" object so that openvwx goes on working it out; Vectorworks
reads the value. None of this has been opened in Vectorworks yet.

A worksheet's other children: a type-62 record (82 bytes in most: 2 zero
bytes after its header; longer ones not decoded), a type-112 print-setup
record (166 bytes in the 2024 to 2026 files; longer ones hold a printer's
name and driver data) and, in two, a type-76. Worksheet +0x8c has bit 0x20
set when a worksheet image shows it (38 of 38) and clear when none does;
+0xa8…+0xb8 are three (row, column, offset) triples, the active cell and
selection; +0xba the zoom (100). A worksheet lives in the class list (57),
directly (the sample) or in a folder (92) named "Worksheets" (the demos).

A worksheet image (56) on a layer shows the grid with database header rows
left out and their subrows in their place, each subrow cell in its header
cell's format: 192 bytes; +0x50 the object's attributes; +0x68 its bounds
(top, left, bottom, right, mm); +0x8c u32 the worksheet's name index; +0x90
the whole grid's frame; +0xb0 f64 scale (a point is 25.4 / 72 mm × scale).
The frame equals the bounds up to 2025; in 2026 it can be taller, the bounds
showing the first rows only. Not decoded: cell borders (four 10-byte entries
at +0x24…+0x42), text colour, font, vertical alignment. openvwx draws each
image as its cells' fills and texts (no borders: the published sheets show
none).

openvwx makes a worksheet (Tools > Reports) by copying one of the file's with
its children but its database blocks, or, in a drawing with none, from its
own (`worksheetNew.ts`: the header bytes every sample worksheet shares, the
commonest public values where they differ, the shortest type-62 and type-112
children, and the public files' commonest plain cell format), and laying a
new grid: the selection at A1; the items straight after the table in its
order; 6-byte columns; 8-byte plain rows; every plain entry's flags 0; each
cell in a plain text cell's format, unmerged and unfilled. It reads back, and
survives a save, in openvwx; not yet checked in Vectorworks.

### 7.3 Record formats (47) and records (48)

A record format (47) defines a data record; a plug-in object's parameters are
one too:

| Offset | Meaning |
|---|---|
| +0x50 | u16 field count |
| +0x58 | u16: 1 for a plug-in's parameters, 0 for a data record |
| +0x5a | u16 flags: bit 0 is set on most plug-in formats, not all (the cabinets, framing members and break lines lack it) |
| +0x60 | 136 bytes per field: u16 type, u16 value offset, u16, u16 number format, then the field name (UTF-16, zero-ended) |

Its own type-48 child holds the defaults. A record (48) under an object holds
values for one format:

| Offset | Meaning |
|---|---|
| +0x50 | u16 name index of its format |
| +0x54 | u16 n: the field count, or 0 |
| +0x56 | n bytes, one per field: 1 from 2022 on (§7.3a) |
| +0x56 + n | the values, each at its field's offset from here |

Values by field type: integer (1, 16, 23–27, 29, 30) i32; boolean (2) and
colour (28) u16; number (3), dimension (7, 10, 11), angle (20), area (21) and
volume (22) f64 plus 2 spare bytes, dimensions in mm; text (4, 14), choice
(8, 9), class (18) and layer (19) a u32 byte length and a u32 offset (from the
same start) into a UTF-16 pool after the fixed values. Some records keep stale
bytes after the pool. A plug-in object's parameters are its 48 child whose
format has 1 at +0x58: every plug-in object in the four demo years has
one at most (a few have none), and its format's name is the plug-in's. Every record in the four demo years reads this
way (3,247 in the 2023 Dover Dam file, 7,954 in 2026). openvwx writes numbers
in place and rebuilds the pool (and the record's size) for text.

In a private sample every data record format (47 of them) is exactly
0x60 + 136 × fields bytes long; each field's third u16 is 0 and its value
offset follows the fields before it in order (sizes as above); dimensions
have number format 5. Every record's per-field bytes and its u16 at +0x52 are
0, and some keep a true boolean as a value other than 1. A few formats have a
tagged type-76 child (`FSBT`, then UTF-16 text after a byte-order mark) or
type-119 children besides their defaults; openvwx copies neither. A new format
is a copy of one with only its defaults under it, with new fields laid out as
above; editing a format rewrites its field table and every record of it, a kept
field keeping its definition and, unchanged, its value's bytes (all 47 rebuild
byte for byte).

Formats sit in the class list (57) or in a type-76 list tagged `TMFH`; the
formats of textures' shader settings are data record formats in the latter
(about 20 to a demo file, 9 of them needed by the 2026 demo's textures).
Their field names can differ between files (one demo file's are another
language's, some left blank) while the types and value offsets are the same;
openvwx compares two same-named formats by kind, field types and offsets only
when bringing a texture in.

Attached records sit in their object's aux list (before its first record
without a next mark), mixed with aux records of type 76 in no fixed order in
the demo files. openvwx attaches one as a copy of its format's default record,
ahead of any drop shadow (101), which Vectorworks keeps last; detaching removes
it, moves the end mark to the record before it when it was last, and clears the
object's +0x10 when no aux record is left.

### 7.3a Doors and windows (plug-ins `Door` and `Window`)

Their format only grows, each year's fields the start of the next year's, in name, kind and order: a door has 430 in 2021,
442 in 2023, 672 in 2026 and 706 in 2027, a window 356, 385, 618 and 724. A file Vectorworks 2027 saves back to 2023 keeps all of
them. `__version` is the plug-in's (2100, 2804, 3140 and 3210 for those four; 2800 in that 2023 save). What 2026 added: a
material (type 24, 0 none) and a texture (29, −1 by class) for each part, eight fields of how each part looks in plan
(`2DFrameClass` to `2DFrameFill`: "By Object" throughout, the pen colour a place in the drawing's own palette), which way a door
opens (`SwingHingeSide`, `SwingDirection`, `rtFlipState`, `rtRightSideState`), and how much each part shows at each level of
detail. Named classes needn't be in the drawing (`Sills`, `Ceiling-Overhead` hardly ever are).

A door says its kind twice, by `Config` (the older) and by `Configuration` with an operation:

| `Config` | `Configuration` | operation | seen in |
|---|---|---|---|
| Swing Simple | Swing | `SwingOperation` Single | public files, 37 doors |
| Swing Bi-part | Swing | `SwingOperation` Bi-part | private samples |
| Barn Bypass | Barn | `BarnOperation` Bypass | private samples |
| Barn Simple | Barn | `BarnOperation` Inline | the default of the field; a user's Vectorworks showed it so |
| Bi-fold Simple | Folding | `FoldingOperation` Bi-fold Single | the default of the field |
| Bi-fold Bi-part | Folding | `FoldingOperation` Bi-fold Double Bi-part | private samples |
| Pocket Simple, Pocket Bi-part | Pocket | ? | Pocket Simple in private samples, the operation Simple before 2026 and Single from then |
| Overhead | Overhead | none | private samples |

Not seen, so not written: Slider, Swing Double Acting, Swing Dutch, Revolving, Opening, Cased Opening. Where the two differ
Vectorworks goes by `Configuration`: Rodeo's swing doors said Barn there until 2026-12-29, and became barn doors when touched. A
window's `Configuration` is its `SashOperation` (Casement, Opening and Custom seen).

A single swing door is drawn, in its own frame, hinged at +x and opening to −y when it is Left and In (`rtFlipState` false,
`rtRightSideState` true), −x and +y when Right and Out (false, false), +x and +y when Left and Out (true, false), −x and −y when
Right and In (true, true): all 40 seen, turned in their walls but never mirrored.

The sizes a door or window holds beside its own (`packages/vwx/src/openings.ts`; every one of the 49 in the public files and 51 in
private samples): a door's unit is its leaf and two jambs wide, one jamb high (and with side lights, those and two
`SLMullWidth` wider); a window's is its width and height. The rough opening is a `ShimGap` more on each side (a door's: not
under it), the masonry opening that made up to whole `MasonMod`. `Width` and `Height` are the leaf's, the unit's or the rough opening's
as `SizeReference` says. Areas are in mm², perimeters in mm, clear ones the leaf's (a window's: inside its frame). How a transom counts isn't
shown by any file.

A window made of panes (`SashOperation` Custom) lists something for each of its `Rows` × `Cols`, `;` after every one:
`CustSashOp`, `CustomSashConfiguration` and `CustomSashOperation` (1, 2 and 16 for a fixed pane), `CustSashWdth` and `CustSashHght` (six
decimals; 16 panes a field, the next in `CustSashWdth2` to `4`), `CustSashLock`, `CustSashUnequal`, `CustMuntins`, `CustSashLouvers`
(`false`), `CustSashScaleFactor` (`0.250000`), `CustSashSliderOp` (`0`). A pane is what the frame leaves less `CustMullWidth` between
two, evenly. A window of one sash leaves them empty.

u8 +0x154 of the object is 8 on every door and window, 0x40 on most other plug-in objects. A record's byte for each field is
1 in everything Vectorworks 2022 and later made, 0 in records carried on from older files (one door has 442 of 0 and 230 of 1: a
2023 record and what 2026 added).

### 7.3b A slab as Vectorworks has it (plug-in `Slab`)

From the 243 slabs of the public files and the 2023 to 2026 demos, of one to eight layers (2026-12-29). An older layout, a 2026 file's
slabs with their layers as type 71 and a 360-byte object, is in one public file and isn't described here.

It lies in no frame of its own: the matrix is always the identity, the outline is where it is in its layer, and its solids are at
their height in the model, the layer's elevation in it. The object (86) has the look of the slab, its plan box twice (+0x68, +0xcc) and
the number of the plug-in, 0x1cb, in the u16 at +0x152. It ends with ten texts, each a u32 of bytes and then UTF-16: the first is the
slab's mark, the second a description, the third its function (`FLOOR`).

Its parameters are four: `Style` (a name index, 0 for none), `Bounding`, `Texture Set`, and `Height`, an f64: the z in the model of the
layer face the slab is set out from. Attached, in this order in a new one: the data records, `lsew`, 69, `nbSO`, `ldom` and `ccDT` with
key 2, `SCDT`, `IhPO` (from 2026), the parameters (48), `ttwr`, 70, and a 100 for each side of the outline and of the holes.

| record | what it holds |
|---|---|
| 69 | a block for each layer from the top down, as a wall's: its edges (+0x9a, +0xa2) from the slab's middle, half its thickness to minus half; +0x83 is 1 on the layer whose top is at `Height` (on none when that is the slab's foot) |
| `lsew` (`frew` in slabs of older files) | the slab's materials: a body of constant length, then 39 bytes a layer, its thickness in metres an f64 27 bytes in, the layer's number at its start; the u32 at +6 is the length less 4, the one 8 bytes before the blocks is 10 and the blocks' length |
| `nbSO` | the story level it stands on ("Layer Elevation" as none); its last f64 but 4 bytes is the height above it, which is `Height` less the layer's elevation when it is bound to its layer |
| 70, with 26, 27 and 28 | the same in every slab and slab style |
| 100 | a side: a u16 count of layers, then 34 bytes for each, zero but `07 00 09 00 00 00 07` 18 bytes in |
| `ttwr` | part 3 the whole, 17 and on its layers; of a layer's solid, 14 top, 15 foot, 16 edge too |

Its members: a group whose aux is `gtap` and which holds the outline, a closed polyline (21) with the holes as polylines attached to
it; then for each layer from the bottom up its solid (84, with `SCDT`, `PBUS`, its body 114, `dcep` with the layer's number, `ttwr`) and
its outline again, holes and all; then, in some, a group tagged `gorp` of what cuts it, and one tagged `hnHA` of texts and dimensions
that belong to it.

Rodeo's own slab (plug-in `Rodeo Slab`, a build-up and an outline in its own frame) is saved as one of these from 2023 on
(`packages/vwx/src/formSlabs.ts`, `src/features/building/slabSave.check.ts`): a rectangle of one layer comes out as
`building.slab.profile` has it, record for record, but for its colours, the Parasolid part's names and the `vacs` cache. What Vectorworks
has no field for is in a data record, `Rodeo Slab Data`, with where the slab was and a digest of the slab as saved; a slab that still answers to
that is Rodeo's again when the file is opened. Left out and not known to matter: the IFC record (`NNA_TIfcSlab`) every genuine slab has.

### 7.4 Data visualisations

A data visualisation redraws the objects that match its criteria with the
fill and pen of their value. The document keeps them all in one aux record
(76) tagged `rOSC` at +0x50, a tree from +0x54. A node is u16 kind, u32
length (from its start), fields up to a u32 0, then child nodes to its end;
a field is u32 length and bytes, and strings are `FF FE`, UTF-16LE, `00 00`.
The root's first child holds the visualisations, as kind-1 nodes:

| Field | Meaning |
|---|---|
| 0 | GUID, as text (`8-4-4-4-12` hex digits) |
| 1 | name |
| 2 | what the values are: "" (all objects, one value `<All Objects>`), `C` (class name), `OSTYLE` (object style), `MATERIAL` |
| 14 | criteria (below) |

Their kind-0 children are the values: field 1 enabled (byte), 3 the value,
7 fill (0 none, 1 solid, 2 pattern, 3 hatch, 7 unchanged), 8 and 9 fill
foreground and background as `"r,g,b"` (a solid fill is 9), 14 the
pattern's index, 16 pen (0 none, 1 solid, 3 line type, 4 unchanged), 17 its
colour, 27 the hatch's name, 28 the line type's name, 33 a texture's name
(32 says whether it changes). Fields 34–45 look like opacities and a drop
shadow; they are not read.

Criteria are u16 tokens in postfix; token 0 is followed by a zero-ended
UTF-16 string. A test is a field (0x328 plug-in type, 0x305 layer, 0x306
class, 0x332 story, 0x327 object type), an operator (0x65b `=`, 0x2a3 for
classes), the name's index and the name; 0x647 ends it and 0x648 ORs the
two before. A story test matches the objects on the layers that name the
story (§5, +0xf4). The object type test takes one u16 code of the
application's own: 0x1fd (509) is the slab (71), which the floor finish
visualisations test for beside the Slab plug-in, listing the roof slabs'
styles among their values; no other code appears in the demos. A slab's
object style is the one named at its +0x104. The
tokens around them (0x29a, 0x296, 0x302, 0x319, 0x31d, 0x32b, 0x64f at the
start, 0x64f 0x2a5 0x690 at the end) vary with where it looks: in symbols,
plug-ins, viewports.

A viewport lists the ones it applies in a `TDMD` aux record of kind `cSCV`
(§7): key 2 is a byte array of their GUIDs, 16 bytes each in the order the
text writes them. openvwx applies them to plan viewports in that order: an
object takes the first whose criteria it meets and that has an enabled
value for it, and a value that changes nothing it draws (a texture) passes
to the next. A plug-in or symbol is tested before what it holds and
decides for all of it; what a plug-in draws is never tested on its own;
groups and walls decide nothing for what they hold. A plug-in's object
style is the name index in its parameters' `Style` field (a slab plug-in's names its slab style).

Evidence, 2023: A1.2's wall cabinets print dashed in a line type with no
fill, and its floors carry the hatch of their finish; the roof plan prints
the lower floors' objects white with grey pens by story, its green roof in
the finish's sand stipple and its sloped roof slabs in standing seams 12"
apart across every face (by the slab type test); A2.5's key plan
prints its steel columns solid black by material; A5.2's first wall
section prints its cut framing grey by material, its batt insulation's loops
over the grey; A5.1's shading
devices print in the visualisation's pink (blue in 2026); A1.7's floor
slabs and joists vanish and its exposed beams print white with black pens.

Section, elevation and detail viewports list theirs the same way, and they
restyle the copy the viewport caches: each cut piece by its own class and
material (+0x88 of a polygon or polyline, §6), its annotations untouched. A
solid colour given to a tile-filled piece becomes the ground the tile is
drawn on; the tile stays.

**By a record field.** A visualisation's `by` may also be the name of a data
record format, with the field of that format in the visualisation's field [3]:
`Space_Finish` and `FinishKey`, `Countertop 2D Edge` and `Edge Type` (the 2025
and 2026 demos; none in 2023 or 2024). Its values are that field's text, and
it restyles each object that carries a record of the format: the finish lines
inside Space plug-ins (§7.5), not the Spaces, whose own `Floor Key` is always
among their lines' keys (28 of 28 in 2026). A choice field holds its value,
then a NUL and its list; the value is the text before the first NUL, and an
empty one is no value. The visualisation's criteria are tested on the plug-in
the object sits in. Not settled: fields [13] (2 for a by-field visualisation,
4 by class, material or style, 0 for every object), [15] and [16] (1 for
by-field), and criteria tests of field 0x348 (`space_wall`, `space_floor`,
`space_base`, `space_ceiling`), which openvwx doesn't read. openvwx applies
these in sheet viewports as it does the others (261 more objects restyled on
the 2026 demo's sheets, none changed on 2023's). Its Colour Spaces view
setting makes visualisations of the same shape in memory, by a Space
parameter, and writes none.

### 7.5 Space objects

A room is a plug-in object (86) whose parameters (48) are of the format
`Space`. Measured on the public Dover Dam demo of each year from 2023 to 2026:
28 Spaces a file, 14 on each of two design layers of their own, the walls on
other layers of the same elevation. Everything here is from those 112 objects;
no other sample holds one.

**The format.** 369 fields in 2023, 376 in 2024, 377 in 2025 and 2026. No
field is ever removed. New ones go in ahead of the last two (`__NEW`,
`space_cw_uniq_id`): `Project`, `Site`, `Flat`, `NetElevTopBoundNum`,
`NetElevBottomBoundNum`, `GrossElevTopBoundNum` and `GrossElevBottomBoundNum`
in 2024, `NumberingStyleCombination` in 2025. Eleven change type in 2024:
`Area`, `Gross Area`, `MeasuredNetAreaNum`, `SubtractionAreaNum`,
`Glazing Area Num` and `Window Area Num` from number (3) to area (21),
`Volume` and `Gross Volume` to volume (22), and `11_NameDisplay`,
`Occ Type Disp` and `11_OccupantDisplay` from text (4) to static text (14).
The format's default record holds the settings of the last Space placed, the
file's own class names and class indices among them. web/src/app/space/fieldTable.ts
lists all 377 with their types and the 2026 file's defaults.

Many parameters are kept twice, once plainly and once with an `11_` prefix
(`Number` and `11_Number`, `Extrusion Height` and `11_Net Height`,
`Show 3D Detail` and `11_Show 3D Detail`); the pairs agree wherever both are
set. The parameters a reader needs:

| Parameter | Holds |
|---|---|
| `11_NameDisplay` | the room's name as Vectorworks shows it: the choice of its name popup `11_Name`, or the text `11_Space Name Cust` where the popup says `Custom` (all 112: 14 custom, 98 the popup's). The plain `Name` is that name on 16, 8, 7 and 28 of the 28 by year and another room's on the rest |
| `Number` | the room's number (`NumberIncrementingValue` and `11_Number` repeat it) |
| `11_OccupantDisplay` | what it is used as (`Residential`), as shown: the popup `11_Occupant`'s choice, or `11_Occupant Custom` where that says `Custom` (all 112). The plain `Occupancy` is the same in 2023 to 2025 and differs on all 28 in 2026 |
| `Occupancy Type`, `Space Type` | `Space Type` is `Room` in all 112 |
| `Area`, `Gross Area`, `Volume`, `Gross Volume` | in 2023 plain numbers in the drawing's own area and volume units (square and cubic feet in the demo); from 2024 mm² and mm³. The field's type says which |
| `Perim`, `Gross Perim` | mm |
| `Length`, `Width` | metres; `11_Length` and `11_Width` the same in mm. The sides of the smallest rectangle round the net boundary on 20 of the 28 in 2023; larger on the rest by 57 mm or more, not settled |
| `Extrusion Height` (`11_Net Height`) | the clear height, mm; `Volume` is `Area` times it |
| `Floor2Floor Height` (`11_Gross Height`), `Finish Floor Elev` | mm; `Gross Volume` is 0 where the first is 0 |
| `NetElevBottomBoundNum`, `NetElevTopBoundNum` (2024 on) | the heights its 3D volume spans, mm (28 of 28 and 27 of 28) |
| `Floor Finish`, `Base Material`, `North`/`East`/`South`/`West Wall Finish`, `Ceiling Material`, `Finish Remarks` | finishes, text; empty in 2023 and 2024, filled in 2025 and 2026 |
| `Floor Key`, `Base Key`, `North Key` … `Ceiling Key` | each finish's key on a schedule (`FL-2T`); `Finish Floor`, `Finish WallN` … hold both as `[FL-2T] Terrazzo …` |
| `Auto-Boundary` (`11_Auto-Boundary`: `Auto Boundary` or `Manual`) | whether the boundary is kept to the walls round it |
| `Show Poly`, `Boundary2DClass` | the plan boundary shown, and the class it takes its fill and pen from (five occupancy classes in the demo, solid fills) |
| `Show 3D Detail`, `Boundary3DClass` | the 3D volume shown, and its class; `GraphicAttr_3DBound_Class` is that class's index |
| `11_Gross Definition` | `Wall Centerlines` in all 112 |
| `Config`, `Show Area`, `Show Dims`, `Show Occupancy`, `Show Volume`, `11_Display Stamp` | the label: `Config` is `Name and Number` and `11_Display Stamp` and every `Show` flag false in all 112, whose labels are Data Tags (below) |
| `ControlPoint01X`/`Y` (`03` the same) | a point from the insertion point that lies inside the room on 24, 24, 25 and 28 of the 28 by year: likely the label's handle. `02` and `04` to `06` hold one constant, `07` to `09` zero |
| `Matrix Order` | its place in an adjacency matrix |
| `space_cw_uniq_id` | a UUID as text, its own; it is not the object's id and nothing else in the file holds it |

openvwx reads the shown name and occupancy, falling back to the plain ones,
and sets one as a custom one: the plain parameter, the shown text, the custom
text and `Custom` in the popup.

There is no parameter named Department. openvwx reads the occupant
organisation's name (`GSA_Occ_Org_Name`, empty in all 112) as a room's
department.

**What a Space holds.** In its aux list: records tagged `psew` (about 1,000
bytes), `OrWC` (about 2,250), `nbSO` (390 to 420), `frWC` and `IhPO` (2026),
several TDMD dictionaries, a 124, its parameters, and two polylines (21), open,
unfilled, in the Space's class. The polylines are its boundaries on the
drawing, the gross one first and the net one second: the second's area is
`Area` and its length `Perim` on 27 of the 2023 file's 28 and the first's is
`Gross Area` on the same 27 (in 2026, where every Space's gross figures equal
its net ones, both are on 26). On the one or two left over each year the
stored area is 0.2 % to 1.8 % less than the net polyline's, and no subtraction
parameter (`SubtractionAreaNum`, `SubtractionArea1` to `4`, `11_Net_Modi`)
holds the difference: not settled. One 2023 Space's `Volume` is 1.42 times
its `Area` by its `Extrusion Height`. None of the tagged records has been
read, and none holds another object's id: nothing stored ties a Space to the
walls round it.

Where a Space is kept to its walls (`Auto-Boundary`, 19 of 28 in 2023) its net
boundary runs along the walls' inner faces and steps out into the walls in
places, as at door openings: the rooms openvwx finds from the same walls'
outlines (wallPolys) have the stored net area to 0.01 % in the rooms without
such steps (8 of the 19) and are 1 % to 7 % smaller in 10 more, with 4 to 13
corners where the stored boundary has 8 to 34 (the last holds several of
openvwx's rooms). What the steps follow isn't settled (57 mm past the wall's
face on the ones looked at).

Then its groups, each marked by an 84-byte aux record (as §7's path and
profile groups are, tags stored backwards):

| Tag | Group |
|---|---|
| `gtap` | the path group: one polyline, the boundary as drawn or found, in the plug-in's frame. It is the net boundary on 19 of 28 in 2023 and 26 of 28 in 2026; on the 2023 Spaces kept to walls whose net and gross boundaries differ it lies between the two (15.9 m² for a net of 15.6 and a gross of 17.4) |
| `ghps` | one polyline, the same outline as the path's |
| `GSps` | what it shows: a group tagged `D2ps` (sp2D) holding a filled polygon in the `Boundary2DClass` class, and one tagged `D3ps` (sp3D) holding extrudes between its net heights and 3D loci |
| `FRps` (2025 on) | groups tagged `PBUS` of lines and polygons along the boundary's sides: its finishes drawn in plan. Each line carries a data record of the format `Space_Finish` whose `FinishKey` field is the finish's key (837 such records in the 2026 file's 33 Space plug-ins), which the file's finish visualisations colour them by (§7.4) |
| `gles`, `gorp` | on a few (§7) |

The plug-in is never turned (0° on all 112). Its insertion point is a corner
of the path on 25 of 28 in 2023 and on none in 2025: no rule found.

**Labels.** No Space holds text. The room names and numbers on the plans are
Data Tag plug-in objects (400 in the 2023 file), their text in their own
groups, and nothing in a tag or a Space names the other (searched for each
Space's id and unique id as ASCII, UTF-16 and bytes).

**What openvwx does.** It reads any Space's parameters, and takes the net
polyline as its boundary where it has one, else the path. Drawing one again (a
parameter or the boundary changed) replaces its `ghps`, `GSps` and `FRps`
groups with its own drawing: the boundary as a polygon in the
`Boundary2DClass` class, a prism between `Finish Floor Elev` and that plus
`Extrusion Height` in the `Boundary3DClass` class when `Show 3D Detail` is
set, and a label of text when `11_Display Stamp` is set. The measured
parameters of a Space Vectorworks made stand as they are until its boundary
moves (its volumes follow a height that is changed); then the path and both
aux polylines take the new boundary and the figures are measured from it, the
`11_` texts with them. The tagged aux records and every other parameter are
left as they were. A Space it makes is the object, its parameters (a format
made from fieldTable.ts for the saving version when the drawing has none), a
path group of the 84-byte `gtap` record and one polygon, and that drawing; it
has none of the tagged aux records or aux polylines. It keeps a room to its
walls by where the room is, taking the walls on design layers at the Space's
layer's elevation, and reshapes one only when the room its walls close has
changed. The label's extra fields are openvwx's own: a data record of the
format `Space Label` attached to the Space, its `Fields` text the parameter
names. Untested in Vectorworks.
### 7.6 Marionette (visual script networks)

Read by `web/packages/vwx/src/marionette.ts` and checked by `web/packages/vwx/src/marionette.check.ts` on the 2023 demo drawing
(189 plug-in objects, 134 scripts, 153 wires) and by counts alone on its 2026 save. What every record of the kind
agrees on is marked **confirmed**; the rest **likely** or **unknown**.

* **Node.** A plug-in object (type 86) whose type-48 child has the record format `MarionetteNode` or `MarionetteObject2D` (a wrapper). Counts in the demo: 127 and 62. **confirmed**
* **Parameters.** The type-48 record is read with the ordinary record-format reader (`readValues`), field types
  as in §7.3: `NodeType`, `NodeName` (blank in 117 of 189), `NodeWidth`, `NodeDef_DataPorts` and
  `NodeDef_OIPControls` (text, JSON with a `data` list), `ParametricWrapper`. Port counts in the JSON equal
  `NumPortsIn` / `NumPortsOut` in 189 of 189. **confirmed**
* **Script.** A type-76 aux child of the node with tag `CSPM` at +0x50. UTF-16LE text from +0x56 to a final
  0x0000 (+0x54 holds 0x0009, not text). 134 records in the demo, 127 under `MarionetteNode` and 7 under wrappers;
  40 distinct texts. Wrappers without `CSPM` hold no script (see Networks). **confirmed**
* **Ports.** Type-6 arcs in the node's own drawing, centre (y at +0xb0, x at +0xb8) in node-local units. Input
  arcs have x = 0, output arcs x = `NodeWidth`. Inputs (and outputs) sorted by y, top first, matched to the JSON
  entries of that direction in order. The arc count equals the port count in 189 of 189 nodes. The port order
  itself is **likely** (not checked against Vectorworks).
* **Node placement.** The node's matrix at +0xf0 (row vectors, as `readPluginMatrix`): world = local × linear
  part + translation at +0x138 / +0x140. **confirmed** by the wire ends.
* **Wires.** An open polyline (type 21, closed flag +0x8d = 0, vertex count u16 at +0x8e, 36-byte vertices from
  +0x90, y then x) inside its source node's drawing: first vertex on one of the source's output arcs, last vertex
  on an input arc of another node. Each wire is drawn twice (once under the node, once in one of its groups); the
  reader keeps one per (output, input) pair. 153 wires in the demo; 306 polylines of this kind. **confirmed**
  There is no link record. Output ports fan out. Each input with a wire has one, except one input (`list`) with two,
  which is **unknown**.
* **Networks.** A network is the set of nodes in one container: a layer, a group or a symbol definition. The
  demo has two networks with wires, of 36 and 91 nodes (39 and 114 wires), both inside wrapper groups in
  symbol definitions; both are acyclic. Wrappers on layers (60) and in symbol definitions (2) hold no network in
  the file. **confirmed** for the counts; the reading "network in the style" is **likely**.
* **Wrapper controls.** A wrapper's controls are named `<name>_<N>_Lifted`, where `N` is the name index (+0x1a) of
  an inner node. Which network a layer-level wrapper draws from is **unknown**.
* **Typed controls.** `NodeDef_OIPControls` entries carry `varName`, `text` (the label), `type` and `value`. The
  meaning of the type codes (1, 2, 3, 4, 8, 11, 16, 17) is **unknown**; values are shown as read.
* **Reading cost.** Opening the 330 MB demo takes about 1.6 s in Node (decompress included). Listing the 189 nodes
  takes about 35 ms (plug-in objects only). The wires of both networks take about 10 ms. Scripts are decoded
  only when read.
* **Not read.** `FNIP` (39 fields, 77 unexplained bytes), `TDMD` children, the runtime that evaluates the
  networks, and the `Marionette` Python module the scripts import. The scripts are not run.

### 7.7 Scripts kept in the drawing

A script palette is a type-51 record in the class list (57), beside the record formats (47). Its name index names the palette. Its children are its scripts. Only the one layout below is read as text. Samples: one Python script, in a public Vectorworks 2022 drawing. Every other type-49 layout found is listed at the end.

| Offset | Type | Meaning | |
|---|---|---|---|
| 51: +0x26 | u64 | owner: the class list (57) | confirmed |
| 51: +0x1a | u16 | name index: the palette's name (table §3) | confirmed |
| 51: +0x8c | u64 | the child script's heap address (its owner value for children and aux) | likely |
| 51: +0xa6 | u64 | the palette's child-list owner (its own address) | likely |
| 51: body (0x80 bytes) | | no text, no length | confirmed |
| 49 (script): +0x26 | u64 | owner: the palette's child-list address; the record before it is the palette | confirmed |
| 49: +0x1a | u16 | name index: the script's name (table §3, UTF-16LE) | confirmed |
| 49: +0x10 | u64 | aux-list pointer (non-zero: the script has aux records) | confirmed |
| 49: +0x50 | u64 | n = text length + 1: record size − 0x58 | confirmed |
| 49: +0x58 | u8 | flag, 0x5f in the one sample (not part of the text) | confirmed (value meaning unknown) |
| 49: +0x59 to end | 8-bit text | the script: 7-bit ASCII, LF line ends, no terminator, no trailing NUL; read as UTF-8 | confirmed (sample) |
| 49 aux: type 59 × 5 | | 162 bytes, body zero; meaning unknown | confirmed (layout) |
| 49 aux: type 76, tag `TDMD` | | 124 bytes | confirmed (tag) |
| 0 | terminator, owner = the palette's child list, closes the scripts | | confirmed |

Language: no marker is visible. A Python script has `import vs` near its top (`vs` is the module Vectorworks scripts import). Whether the flag byte gives the language is a guess; no Vectorscript sample is known.

Palettes in older files: the 2018-format drawings tried have a name table that does not parse in this reader, so their palettes are unknown.

Other type-49 layout (not read as script text): 89 bytes (body 9 bytes, first byte 0), one child of type 43 (about 1.3 KB of binary). Seen in the 2023, 2024 and 2025 demo drawings, 60, 32 and 79 under one palette each. What the 43 holds is unknown (not text). Vectorworks has long kept saved views among its palette entries, so these are probably the drawing's saved views (a guess: the counts weren't compared with the views).

## 8. Open questions

* Data visualisations by object type codes other than 0x1fd (slabs), and
  whether a material visualisation restyles a wall's component
  lines and outline, which carry no material; the criteria's
  scope tokens; the opacity and drop-shadow fields. Whether one applied to
  design layers is stored anywhere.
* Line markers (type 125): what bytes +1, +5 and +6 of a marker hold (a
  thickness or "by line weight" setting, perhaps), what the type-125
  children of plug-in objects (86) do, and markers by class: classes hold
  the same 20 bytes (§6), but none in the samples shows any and no by-class
  bit for them is known.
* Why the 2023 detail sheet (A5.2) prints the cut concrete of its first and
  third wall sections solid #777777 while the second prints the cached
  hatch (Concrete CIP HF on its #eeeeee ground): the three viewports cache
  the same pieces with the same attributes, apply no visualisation that
  names concrete, and their records differ only in title and class list.
* Design-layer viewports (§7): what a type-29 entry's matrix does (the
  identity in all 60 in the samples), how a crop is stored (none in the
  samples), and what the varying last byte of a `TVLD` layer entry means.
* Where a 2D object of a 3D model keeps its plane: the hinge markers'
  coordinates are in the leaf's plane, but no record found so far places
  that plane, so openvwx can tell such objects apart (Top/Plan) but not
  draw them in 3D or in elevations.

* What the header has at 0x54 in a file of 2 GB or more (§1), and what
  Vectorworks makes of 0 there; no such file is at hand.
* The settings block beyond its page and units
  (the rounding fields at 0x264 – 0x276 and the display preferences).
* Terminator payload (u64 at +0x50, close to but not equal to stream offsets).
* Viewports name their layers and classes by name index (§7), and
  symbol instances their definition (+0x8e).
* What the 7 aux records of a symbol definition hold (insertion options,
  thumbnails?); new definitions copy them from an existing one.
* Colour table section 6, Parasolid data (free-form surfaces show only their
  edges), the site model's NURBS drape (113), what a hatch's axis length means,
  and how a tile's mapping places a cell when the tile's repeats are not
  axis aligned (the demos have one tile), the hatch flags
  other than bit 0 (gypsum sets 0x80, the world-sized library hatches 0x08),
  the bits of bitmap fill patterns other than 35, and what pattern 2 is, what the
  viewport list's flags mean, why some
  plug-ins' +0x68 bounds do not match their drawing, the section-line group
  (`ntcs`) of a viewport, worksheet cell borders and text colour, fill by
  class.
* Text: the baseline-alignment values 2 and 4 are inferred, not observed; what
  the font list's u16 and last u8 per entry are; whether the 10-byte entries
  after the size carry style runs (one font for the whole text is all that is
  read and written).
* Whether a class or layer count is cached anywhere (creating and deleting
  classes and layers re-reads cleanly in openvwx, but VW may keep a count).
* Where the active class is stored. The active layer is a flag on its own
  record: bit 0x01 of the byte at +0x1f (0x41, the other layers 0x40), set on
  exactly one layer or sheet in 393 of 394 files (2013 to 2027), and the one
  the file's saved preview shows in the three checked. The other file has none
  and was saved by Rodeo, which also used to copy the bit to every layer it
  made. Bit 0x04 is set on one hidden design layer of a file saved on a sheet
  (perhaps the design layer last active), and two layers of one file have 0xc0;
  neither is understood.
* Whether Vectorworks accepts files edited by openvwx (renamed/reordered
  layers, new objects cloned from templates, new classes and layers). They
  re-read cleanly in both the TypeScript and Python readers; they still need
  opening in Vectorworks or the free Vectorworks Viewer.
