# Photoshop (.psd, .psb)

Photoshop's own layered picture format: a header with the picture's size, depth and colour mode; the colour mode data and image resources; the layer and mask information (one record per layer, then each layer's channels); and the merged picture. PSD is version 1, and PSB (version 2) is the large-document form, with 8-byte lengths and sides up to 300,000 pixels. Adobe publishes the layout in its "Photoshop File Formats Specification", and the format is open for reading and writing. Rodeo reads both versions into layers and a merged picture, and writes 8-bit RGB PSD and PSB files for File > Export > Export Photoshop (PSD). Text, shape, smart-object, adjustment and fill layers are read as far as their pixels and a few fields go, and the writer keeps none of those kinds.

| | |
|---|---|
| Kind | page |
| Extensions | `.psd`, `.psb` |
| Versions | docs/VERSIONS.md has no Photoshop row yet. The header's version number tells PSD (1) from PSB (2); see the Versions table below |
| Byte notes | none in FORMAT.md; the layout is Adobe's "Photoshop File Formats Specification" (not in this repo, and the open-source survey has no PSD entry), with the field names as the reader and writer use them |
| Rodeo code | read: `web/src/features/photoshop/psd/read.ts` (`readPsd`, the header, colour mode data, image resources, the merged picture), `web/src/features/photoshop/psd/layers.ts` (`readLayerInfo`, layer records, masks, additional information, the tree, shape kinds, adjustment settings), `web/src/features/photoshop/psd/packbits.ts` (`channelRaw`, `unpackBits`, `inflate`, `unpredict`), `web/src/features/photoshop/psd/color.ts` (`rawToPlane`, `toRgba`), `web/src/features/photoshop/psd/descriptor.ts` (`readTySh`, `textOfTySh`, `fontOfEngineData`, `descriptor`), `web/src/features/photoshop/psd/effects.ts` (`effectsOf`, the `lfx2` block), `web/src/features/photoshop/psd/vector.ts` (`vectorMaskOf`, the `vmsk` path records), `web/src/features/photoshop/psd/resources.ts` (`guidesOf` for 1032, `slicesOf` for 1050), `web/src/features/photoshop/psd/bytes.ts` (`Reader`, `LONG_KEYS`); write: `web/src/features/photoshop/psd/write.ts` (`writePsd`, `recordsOf`, `pixelRecord`, `writeRecord`, `mergedPicture`, `rleChannel`), `web/src/features/photoshop/psd/composite.ts` (`compositeLayers`, the merged picture when none is given); callers: `web/src/features/photoshop/open.ts` (File > Open and Import), `web/src/features/photoshop/export.ts`, `web/src/features/photoshop/gather.ts` |
| Checks | `web/src/features/photoshop/psd/read.check.ts` (PSD and PSB built in memory: masks, groups, empty layers, the merged picture, every compression and depth, CMYK, indexed, bitmap, a text descriptor, the `UnFl` item, text font and bounds from engine data, effects with the master switch, vector mask paths in pixels, guides, slices and a brightness adjustment; a `PSD_CORPUS` folder hook for real files, not in the repo, which prints one row per file and read all 60 public files); `web/src/features/photoshop/psd/write.check.ts` (writes, reads back, compares every field and pixel; PSB by size; the merged picture built from layers) |
| References | open-source survey: no PSD or Photoshop entry in `dcc-major.json`, `dcc-other.json`, `viz-engines.json` or the format-knowledge files. Outside the survey, Adobe's specification is the reference (its text is not in the repo). `psd-tools` 1.27 (MIT; installed in the team venv) is the oracle for the 60 public files, and its source was read for the layouts of `lfx2`, `vmsk`, the guides, slices, text and the descriptor types (`UnFl` is a unit, a count and that many doubles). The Rust `psd` crate was not used |
| Test files | none in the repo (the checks build their files in memory). 60 public PSD and PSB files from the test folder of psd-tools upstream (MIT; not in this repo) are in `openvwx-scratch/version-samples/psd/` with `SOURCES.tsv` (46 PSD, 14 PSB), chosen to cover layers, groups, masks, text, effects, vector masks, adjustments, guides, slices and 8, 16 and 32-bit, grey and CMYK. Adobe's own sample documents are not in the set: none was found under a stated licence |
| Last swept | 2026-12-07 against `e29b252d` |

## Versions

How each version is told apart and what changed in its layout. Rodeo reads both and writes both (the PSB by size or by option).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| PSD (version 1) | `8BPS`, then u16 `1` | the base layout; layer, mask and channel lengths are 4 bytes; RLE row counts are 2 bytes; sides up to 30,000 pixels | 🟡 read and written (8-bit RGB written); 46 public PSD files agree with psd-tools on the header, layer records, masks, guides, slices, text and effects (8, 16 and 32-bit, grey, CMYK, with and without groups); the writer is only checked in memory |
| PSB (version 2) | `8BPS`, then u16 `2` | the same layout with 8-byte lengths for the layer and mask sections, layer records, channel data, and the additional-information keys in `LONG_KEYS` (`LMsk`, `Lr16`, `Lr32`, `Layr`, `Mt16`, `Mt32`, `Mtrn`, `Alph`, `FMsk`, `lnk2`, `FEid`, `FXid`, `PxSD`); RLE row counts 4 bytes; sides up to 300,000 pixels | 🟡 read (8-byte lengths and counts are read as the reader's `Reader.len` and `LONG_KEYS` give them); 14 public PSB files agree with psd-tools on the same things as the PSD files, vector masks included (`vmsk` is not in `LONG_KEYS` and agrees); written when a side is over 30,000 or the option asks; the writer is only checked in memory |

## Ledger

Every part of the file, from the outside in. The status is for the part's understanding and what Rodeo does with it; a part the reader locates by its length and skips is 🟠, not ⬜, because the reader still finds where it is.

### File header

Code: `web/src/features/photoshop/psd/read.ts` (`readPsd`), `web/src/features/photoshop/psd/write.ts` (`writePsd`)

- [x] ✅ **Signature `8BPS`** — PSD and PSB — Rodeo: reads, writes — four bytes at 0x00; anything else is refused ("not a Photoshop file"). All 60 public files open with it, and psd-tools reads the same signature
- [x] ✅ **Version** — PSD 1, PSB 2 — Rodeo: reads, writes — u16 at 0x04; other values are refused. The writer sets 2 only for a large document (see `big`). Agrees with psd-tools on all 60 public files (46 PSD, 14 PSB)
- [ ] 🟠 **Reserved, six bytes at 0x06** — PSD and PSB — Rodeo: writes zeros — the reader skips them without checking that they are zero; the writer writes zeros. The public files' bytes here were not checked
- [ ] 🟡 **Channel count, height, width, depth, colour mode** — PSD and PSB — Rodeo: reads, writes — u16 channels at 0x0C (1 to 56 read; the writer writes 3 or 4), u32 height and width (1 to 30,000, or 300,000 for PSB; the writer writes both), u16 depth (1, 8, 16 or 32 read; the writer writes 8), u16 colour mode (0 bitmap, 1 grayscale, 2 indexed, 3 RGB, 4 CMYK, 7 multichannel, 8 duotone, 9 Lab; the writer writes 3 for RGB). Width, height, depth and mode agree with psd-tools on all 60 public files (RGB, grey and CMYK are in the set; no bitmap, indexed, Lab or multichannel file). The channel count is read but not kept in the read data, so it is not compared

### Colour mode data

Code: `web/src/features/photoshop/psd/read.ts` (palette), `web/src/features/photoshop/psd/color.ts`

- [ ] 🟡 **Colour mode data length and data** — PSD and PSB — Rodeo: reads, writes — the length is read and the data kept as a sub-reader; the writer writes length 0 (RGB needs none). Duotone's specification and multichannel data are not decoded. The public files checked have none to compare
- [ ] 🟡 **Indexed palette, 768 bytes** — indexed (mode 2) — Rodeo: reads — 256 entries of R, G and B in three blocks of 256 (`toRgba`); the palette is used only when the length is at least 768; the writer doesn't write indexed files. No indexed file in the public set, so not checked
- [ ] 🟠 **Duotone specification** — duotone (mode 8) — Rodeo: — — the inks and curves in the colour mode data are skipped by length; a duotone picture is read as its first channel, shown as grey

### Image resources

Code: `web/src/features/photoshop/psd/read.ts` (the resource loop)

- [ ] 🟠 **Image resource blocks** — PSD and PSB — Rodeo: — — every block is `8BIM`, a u16 id, a Pascal name padded to an even length, a u32 size, and its data, padded to an even size. The reader reads each block's id, name and size, keeps only id 1005, and skips the rest. A block with another signature ends the list
- [ ] 🟡 **1005 ResolutionInfo** — PSD and PSB — Rodeo: reads, writes — the horizontal resolution (16.16 fixed point, rounded to whole pixels per inch) becomes the file's ppi, 72 when absent. Read: hRes only; the vertical resolution and the unit fields are not read. Written: the same value for both resolutions, with unit fields of 1. Not compared with psd-tools yet
- [ ] 🟠 **1039 ICC profile** — PSD and PSB — Rodeo: — — skipped; the pixels are taken as the file's own colour and the profile is not used; nothing is written
- [ ] 🟠 **1033 and 1036 thumbnails** — PSD and PSB — Rodeo: — — skipped. 1036 is the Photoshop 5.0 thumbnail (a JPEG in BGR order); 1033 the Photoshop 4.0 one
- [ ] 🟡 **1032 grid and guides** — PSD and PSB — Rodeo: reads — the guides only (`guidesOf`): version, grid spacing, a count, then each guide's location in 1/32 pixel and its direction (0 vertical, 1 horizontal), as `doc.guides` in pixels. The grid spacing is read and dropped. The 4 public files with guides (`masks.psd`, `advanced-blending.psd`, `metadata.psd`, `passthrough_blendmodes1.psd`) agree with psd-tools on every guide; the app does not keep them yet (see the report's diffs)
- [ ] 🟡 **1050 slices** — PSD and PSB — Rodeo: reads — version 6 only (`slicesOf`): the set's box and each slice's id, origin, name, type and box (top, left, bottom, right), as `doc.slices`; URLs, cell text and colours are skipped. Versions 7 and 8 (a descriptor) are not read. All 51 public files with slices (version 6) agree with psd-tools on the count and every box
- [ ] 🟠 **1024 layer state and 1026 layer group information** — PSD and PSB — Rodeo: — — skipped
- [ ] 🟠 **1058 EXIF and 1060 XMP metadata** — PSD and PSB — Rodeo: — — skipped
- [ ] 🟠 **Other image resources (1006 alpha names, 1010 background colour, 1028 IPTC, 1037 global angle, 1044 spot halftone, 1053 alpha identifiers, 1054 URL list, 1057 version info, 1064 pixel aspect ratio, layer comps)** — PSD and PSB — Rodeo: — — skipped by size; the ids are from the Adobe specification as its author recalls them, not checked against it

### Layer and mask information

Code: `web/src/features/photoshop/psd/read.ts` (the section), `web/src/features/photoshop/psd/layers.ts` (`readLayerInfo`, `readRec`, `parseMask`, `buildTree`), `web/src/features/photoshop/psd/write.ts` (`layerInfo`, `writeRecord`)

- [x] ✅ **Layer and mask information length** — PSD (u32) and PSB (u64) — Rodeo: reads, writes — the length of the section; the writer writes it for a document with layers, and 0 for none. Agrees with psd-tools on all 60 files
- [x] ✅ **Layer info length** — PSD and PSB — Rodeo: reads, writes — the length of the layer info; the writer writes it, padded to an even length. Agrees on all 60 files
- [x] ✅ **Layer count** — PSD and PSB — Rodeo: reads, writes — i16, its absolute value read as the count; a negative count (the first alpha channel of the merged picture is transparency) is read as positive and that meaning is not used; the writer writes a positive count. The count of layers and groups agrees with psd-tools on all 60 files
- [x] ✅ **Layer record rectangle** — PSD and PSB — Rodeo: reads, writes — four i32 values, top, left, bottom and right, in that order; a layer's width and height come from them. Agrees with psd-tools' pixel boxes on every pixel and text layer of the 60 files; a vector shape's record is empty and its box comes from its vector mask (see the vector line)
- [x] ✅ **Layer channel count and channel info** — PSD and PSB — Rodeo: reads, writes — u16 channel count, then for each channel an i16 id (-1 transparency, -2 user mask, -3 real mask, 0 to 3 colour and extra channels) and a length (u32, or u64 in PSB). The ids are kept on the layer (`channels`) and agree with psd-tools' channel lists on every non-group layer of the 60 files
- [ ] 🟡 **Blend signature and blend key** — PSD and PSB — Rodeo: reads, writes — the signature `8BIM` is read and not checked; the four-letter key goes through `blendOfKey` (`web/src/app/raster/blend.ts`), where an unknown key becomes "normal". The writer writes the key from the layer's blend mode, and `pass` for a group that passes through. The key agrees with psd-tools' blend mode on every layer of the 60 files (a group's `pass` is its pass-through flag), except the one broken group in `broken-groups.psd` (see Open questions); the signature is not checked
- [ ] 🟡 **Opacity, clipping and flags** — PSD and PSB — Rodeo: reads, writes — opacity (u8) and clipping (u8) are read and written; the flags byte's bit 1 (value 2) is read as hidden and written. Opacity and clipping agree with psd-tools on every layer of the 60 files, and so does hidden (compared with psd-tools' visibility, which also takes the parent group into account; the one difference is a layer in a hidden group). The writer also sets bit 8 (value 8), which is Photoshop's "Photoshop 5.0 or later" flag (psd-tools' `photoshop_v5_later`); the reader gives it no meaning. Bit 16 (value 16) is "pixel data irrelevant", which the reader now uses to tell shapes from pixel layers. Bit 0 (transparency protected) is not read from here; the lock comes from `lspf`
- [ ] 🟠 **Filler byte** — PSD and PSB — Rodeo: — — skipped (the spec says zero)
- [ ] 🟡 **Layer mask data: user mask** — PSD and PSB — Rodeo: reads — the rectangle, default colour (u8), and flags (bit 1 value 2 is "disabled") are read; the parameters byte (flag 16) is parsed to skip its densities and feathers. The mask is applied to the layer's alpha, and pixels outside its rectangle take its default. An unreadable mask gives none. The writer writes no mask (length 0). Its rectangle, default and disabled flag agree with psd-tools on every layer that has a mask in the 60 files (66 layers in 20 files, user or real), including `mask_parameters.psd`; the mask is kept on the layer (`mask`). Group masks (`masks3.psd`) are not read
- [ ] 🟡 **Layer mask data: real mask** — PSD and PSB — Rodeo: reads — read when at least 18 bytes are left after the user mask: flags, default, rectangle. Used when there is no user mask (and kept as the layer's mask, flagged real). Its vector mask parts are not read. Its box is compared with psd-tools' mask box only where the layer has no user mask
- [ ] 🟠 **Blending ranges** — PSD and PSB — Rodeo: writes default ranges — skipped by length on read (the blend-if sliders are lost); the writer writes the default ranges (0, 0, 255, 255 for the composite and each channel)
- [ ] 🟡 **Layer name (Pascal)** — PSD and PSB — Rodeo: reads, writes — a length byte and Latin-1 characters, padded so the field is a multiple of 4 bytes. Read as the name only when there is no `luni`. The writer writes Latin-1 and replaces other characters with `?`, and keeps 255 characters at most. Every public file has `luni`, so the fallback is not exercised
- [x] ✅ **Unicode name (`luni`)** — PSD and PSB — Rodeo: reads, writes — a u32 character count, then UTF-16BE code units; read when present and written for every layer. Names agree with psd-tools on all 60 files (Latin, Cyrillic and other names)
- [ ] 🟡 **Section divider (`lsct`, or `lsdk` for nested layers)** — PSD and PSB — Rodeo: reads, writes — u32 type (0 none, 1 open folder, 2 closed folder, 3 bounding section divider), then `8BIM` and a four-letter key read as the group's blend key. The reader doesn't read the optional sub-type word beyond the key. Folders that never close are kept as loose layers, without a group. The group tree agrees with psd-tools on 59 of 60 files; `broken-groups.psd` does not agree (see Open questions)
- [ ] 🟡 **Protection flags (`lspf`)** — PSD and PSB — Rodeo: reads, writes — the low four bits or bit 31 read as "locked"; the writer writes 1 (transparency locked) for a locked layer. The other lock kinds are not kept apart. Not compared with psd-tools' lock flags
- [x] ✅ **Fill opacity (`iOpa`)** — PSD and PSB — Rodeo: reads, writes — one byte, 255 when absent; written for every pixel layer. Agrees with psd-tools' fill on every layer of the 60 files
- [ ] 🟡 **Text layer (`TySh`)** — PSD and PSB — Rodeo: reads — the layer's kind is text; the words, the transform, the font's PostScript name and size (from the first style run of the engine data) and the bounds after the warp come from `readTySh`. The words agree with psd-tools on all 27 text layers in 8 public files, and the size, font name and transform agree too; the bounds are all zero in the public files (point text), which agrees with psd-tools. The text's box is the layer's record rectangle, which Rodeo already keeps and which agrees. Written as pixels only (see the writer lines). Not checked: paragraph text (no public file has a text box), the newer `Txt2` block (not in the public files), and runs after the first
- [ ] 🟡 **Smart object (`SoLd`, `PlLd`, `SoLE`)** — PSD and PSB — Rodeo: reads — the kind is smart; the embedded file's contents are not read, and the layer's pixels are used. Imported as a picture. The 4 smart-object layers in 2 public files agree on kind and colour
- [ ] 🟡 **Vector shape (`vogk`, `vscg`)** — PSD and PSB — Rodeo: reads — the kind is shape when the record says its pixel data is irrelevant (flag 16) and the layer has vector data (`vogk`, `vscg`, `vmsk`, `vsms` or `vstk`), which is Photoshop's own rule. The kind agrees with psd-tools on all 92 shape layers of the public files. A shape's geometry is its vector mask (below), and its record is empty. Its stroke and fill colour (`vstk`, `SoCo`) are not read
- [ ] 🟡 **Fill layers (`SoCo`, `GdFl`, `PtFl`)** — PSD and PSB — Rodeo: reads — the kind is fill, the settings are not read; the layer is skipped on import (`open.ts`), with a count of what was left out. A fill with a vector mask and the pixel-irrelevant flag is a shape (see above). The 4 fill layers in 3 public files agree with psd-tools' kind; their bounds come from the fill's vector mask and are not compared
- [ ] 🟡 **Adjustment layers (`levl`, `curv`, `brit`, `blnc`, `hue2`, `hue `, `vibA`, `selc`, `mixr`, `grdm`, `phfl`, `thrs`, `post`, `nvrt`, `expA`, `blwh`, `CgEd`, `clrL`)** — PSD and PSB — Rodeo: reads — the kind is adjustment. Brightness and contrast (`brit`: brightness, contrast, mean, lab-only; 2 layers) and colour balance (`blnc`: three triples and the luminosity flag; 1 layer) are read into typed data (`adjustment`) and agree with psd-tools' values. The other settings are kept by key only (`kind: "other"`) and not read, so 16 layers in 3 files are counted, not applied. Nothing is applied to the pixels; the layer is skipped on import with the fill layers
- [ ] 🟠 **Other additional information** — PSD and PSB — Rodeo: — — every other key is read as a block and skipped by its length. The first block of each key is the one kept, and the later ones are ignored. Keys the code doesn't name include `lyid`, `clbl`, `shmd`, `tsly`, `fxrp`, `knko`, `lclr`, `lnsr`, `infx`, `artb` (artboards) and the legacy `lrFX` (the public files with it also have `lfx2`, which is read). `Txt2` is not in the public files
- [ ] 🟡 **Lr16 and Lr32 layer blocks** — 16-bit and 32-bit PSD and PSB — Rodeo: reads — used when the layer info is empty: a length then the layer info, or the layer info without a length (both are tried). Not found in the public files, so not checked
- [ ] 🟠 **Global layer mask information** — PSD and PSB — Rodeo: — — its length is read and the data skipped. Not checked
- [ ] 🟠 **Top-level additional information after the global mask** — PSD and PSB — Rodeo: — — each block's key and length are read and its data skipped; the reader stops at the first block that doesn't start with `8BIM` or `8B64`

### Layer channel image data

Code: `web/src/features/photoshop/psd/layers.ts` (`readPlanes`, `layerRgba`), `web/src/features/photoshop/psd/packbits.ts` (`channelRaw`), `web/src/features/photoshop/psd/color.ts` (`rawToPlane`, `toRgba`), `web/src/features/photoshop/psd/write.ts` (`rleChannel`, `pixelRecord`)

- [ ] 🟡 **Channel compression: raw (0)** — PSD and PSB — Rodeo: reads — the bytes are copied for the bounds of the channel; a short channel is refused. 245 raw channels in the public files; the 8-bit and 16-bit ones agree with psd-tools (pixel colour), the 32-bit ones are not compared
- [ ] 🟡 **Channel compression: PackBits RLE (1)** — PSD and PSB — Rodeo: reads, writes — a row count per row (u16 in PSD, u32 in PSB), then the PackBits rows; a short or over-long row is cut at the row's end. The writer packs each row (runs of two or more equal bytes, then literal runs of up to 128). 601 RLE channels in the public files (PSD and PSB); the 8-bit and 16-bit ones agree with psd-tools (pixel colour), the 32-bit ones are not compared
- [ ] 🟡 **Channel compression: ZIP (2)** — PSD and PSB — Rodeo: reads — zlib data inflated with the browser's `DecompressionStream`; a short result is refused. No public file uses plain ZIP (no code 2 in the 60 files), so it is not checked against a file
- [ ] 🟡 **Channel compression: ZIP with prediction (3)** — 16-bit and 32-bit — Rodeo: reads — undoes the prediction: 16-bit adds each sample to the one before it in its row; 32-bit adds each byte to the one before and puts the planes back in pixel order. 8-bit prediction is not defined, and the bytes are read as they are. 76 channels in the public files use it; the 16-bit layers agree with psd-tools (`16bit5x5` files, 6 layers within a level), the 32-bit ones are not compared
- [ ] 🟡 **Sample depths** — 1, 8, 16 and 32 bits — Rodeo: reads; writes 8 — 1-bit rows (1 is white); 8-bit as they are; 16-bit keeps the high byte only; 32-bit floats are scaled to 0–255, colour through the sRGB curve and alpha linearly. The writer writes 8 only, so a 16-bit or 32-bit source is saved at 8 bits. Checked: 8-bit colour is exact on 53 layers in 39 files; 16-bit is within a level on 6 layers. 1-bit and 32-bit are not compared (no 1-bit layer in the set; psd-tools' float conversion for 32-bit differs from the sRGB curve)
- [ ] 🟡 **Colour mode: RGB, grayscale, bitmap** — 3, 1, 0 — Rodeo: reads — RGB as is, grayscale as one channel shown as grey, bitmap 1-bit with 1 white. The writer writes RGB only. RGB is exact on the 8-bit layers; grey files (`gray0`, `gray1`) are in the set but their pixels are not compared; no bitmap file
- [ ] 🟡 **Colour mode: indexed (2)** — Rodeo: reads — the first channel indexes the palette (see Colour mode data). No indexed file in the public set
- [ ] 🟡 **Colour mode: CMYK (4)** — Rodeo: reads — stored values are inverted (255 is no ink), and each colour is the value times the key plane's value, the "naive" mapping the code names; not Photoshop's profile conversion. The four CMYK public files are read (`cmyk-spot`, `cmyk-gray-ramp` and others), but their pixels are not compared, since psd-tools' CMYK values are not in RGB
- [ ] 🟡 **Colour mode: Lab (9)** — Rodeo: reads — L from 0 to 100, a and b offset by 128, converted through D65 to sRGB (`labPixel`); no profile. No Lab file in the public set
- [ ] 🟡 **Colour mode: multichannel (7) and duotone (8)** — Rodeo: reads — multichannel's first three channels as RGB when there are at least three, else one channel; duotone's first channel only. No public duotone or multichannel file in the set
- [ ] 🟡 **User and real masks, channels -2 and -3** — PSD and PSB — Rodeo: reads — decoded like the colour channels over the mask's own rectangle; applied as described under the layer mask lines. The mask rectangles agree with psd-tools (see the user mask line); the mask's pixel values are not compared
- [ ] 🟡 **Transparency channel (-1)** — PSD and PSB — Rodeo: reads — the layer's alpha; a layer with no alpha channel is opaque. Alpha of the background layers (all 255) agrees with psd-tools; other alpha values are not compared

### Merged picture

Code: `web/src/features/photoshop/psd/read.ts` (`readComposite`), `web/src/features/photoshop/psd/composite.ts` (`compositeLayers`), `web/src/features/photoshop/psd/write.ts` (`mergedPicture`)

- [ ] 🟡 **Merged picture compression code** — PSD and PSB — Rodeo: reads, writes — u16 after the layers: 0 raw, 1 RLE, 2 ZIP, 3 ZIP with prediction; any other value is refused. The writer writes 1 (RLE). Not compared with psd-tools' merged picture yet
- [ ] 🟡 **Merged picture planes** — PSD and PSB — Rodeo: reads, writes — the planes follow each other (colour, then the extra channels), with the same decoders as the layers; the fourth plane is the alpha. The writer writes 3 channels, or 4 when the picture has any pixel below full alpha. Not compared with psd-tools yet
- [ ] 🟡 **Merged picture when the file has none** — Rodeo: writes — when no picture is given, the writer flattens the layers (`compositeLayers`), with their opacity, fill, blend, clipping, pass-through and hidden flags. Not compared with a Photoshop flattening

### Descriptors (TySh text)

Code: `web/src/features/photoshop/psd/descriptor.ts` (`descriptor`, `value`, `skipRef`, `textOfTySh`)

- [ ] 🟡 **Action descriptor: name, class and items** — PSD and PSB — Rodeo: reads — the descriptor's name, its class id, then each item's key and type (a key is four letters, or a length and the letters). `TySh` keeps the `Txt `, `EngineData`, warp and bounds it needs; `lfx2` keeps the effects' present and enabled flags. Descriptors read on all public text and effect layers (27 text layers in 8 files, 27 effect layers in 5 files)
- [ ] 🟡 **Descriptor value types read** — Rodeo: reads — `obj ` (references: `prop`, `Clss`, `Enmr`, `rele`, `Idnt`, `indx`, `name`), `VlLs`, `Objc`, `GlbO`, `ObAr`, `TEXT`, `long`, `comp`, `doub`, `UntF`, `UnFl` (a unit, a count and that many numbers; this was read as one number before the pass that added the effects reader), `bool`, `enum`, `GlbC`, `type`, `Clss`, `tdta` (raw bytes, kept for the engine data), `alis` and `Pth ` are skipped by length. Any other type throws, and the text or effects are then dropped (the public files have no such type)
- [ ] 🟡 **Text engine data other than the descriptor** — PSD and PSB — Rodeo: reads — the warp (its version, a descriptor, not kept) and the four bounds after it (`left, top, right, bottom`, all zero in the public files). The engine data (the `EngineData` raw bytes) is read for the first style run's font size and the font's name (the font set entry at that index); the rest of the engine data (paragraph settings, colours, the text's runs) is not. The newer `Txt2` block is not read (not in the public files)

### Not read at all

Code: none

- [ ] 🟡 **Layer effects (`lfx2`)** — PSD and PSB — Rodeo: reads — `effectsOf` lists the effects a layer has (drop shadow, inner shadow, outer glow, inner glow, bevel and emboss, colour, gradient and pattern overlay, satin, stroke) when their entry is present, with the entry's own switch (`enabled`) and whether it is drawn (`shown`: its switch and the layer's master switch). The effects' settings (colours, sizes, angles, blend modes) are not read, so the layer's pixels are used with the effects missing. The layers with effects agree with psd-tools' present effects and their enabled flags (27 layers in 5 files). The legacy `lrFX` block is not read. The app's note "N layers have effects" is in the report
- [ ] 🟡 **Vector masks (`vmsk`)** — PSD and PSB — Rodeo: reads — `vectorMaskOf` reads version 3, the flags (bit 0 inverted, bit 2 disabled) and the path records: closed or open subpaths (selectors 0–5) with each knot's preceding control point, anchor and leaving control point, as canvas pixels (each 8.24 value is a fraction of the width or height). Fill-rule and clipboard records are skipped. Subpaths agree with psd-tools' knots on every vector mask of the 31 public files that have one (98 layers, anchors within a hundredth of a pixel), and the inverted and disabled flags agree. The mask is kept on the layer (`vectorMask`) and is not yet applied to the layer's pixels (see the report's diffs)
- [ ] ⬜ **Smart object contents** — PSD and PSB — Rodeo: — — the embedded file (`SoLd` data and the linked file's records) is not read
- [ ] 🟡 **Adjustment and fill settings** — PSD and PSB — Rodeo: reads (brightness and contrast, colour balance) — the other adjustment and fill settings are not decoded (see their lines)

### Writer, as a whole

Code: `web/src/features/photoshop/psd/write.ts` (`writePsd`, `recordsOf`, `writeRecord`)

- [ ] 🟡 **Layer kinds on write** — PSD and PSB — Rodeo: writes — every non-group layer is written as a pixel record with its pixels; text, shape, smart object, adjustment and fill layers lose their kind
- [ ] 🟡 **Groups on write** — PSD and PSB — Rodeo: writes — a bounding divider (type 3, key `norm`), the children bottom first, then the folder record (type 1 open or 2 closed) with its blend key; pass-through groups use `pass`
- [ ] 🟡 **Layer count limit on write** — Rodeo: writes — refused above 32,767 layers
- [ ] 🟡 **Colour and depth on write** — Rodeo: writes — 8-bit RGB (colour mode 3) only, with no colour mode data and no ICC profile
- [ ] ⬜ **Masks, text, effects, guides, thumbnails, metadata on write** — Rodeo: — — none written; the image resources are only the resolution

## Open questions

- Adobe's specification is cited in the code and in both checks, but its text is not in this repo or in the open-source survey. The resource ids, the additional-information keys and the flag bits are the names the code uses. Each needs checking against the specification text before its line is ticked.
- The layer flags byte: bit value 2 is hidden (checked on the public files). Value 8 is the "Photoshop 5.0 or later" flag in psd-tools' naming, and the writer sets it; value 16 is "pixel data irrelevant", which marks a shape (checked: 92 shape layers in 30 files). Both are now named in the code's comments.
- Broken-groups (`broken-groups.psd`): Rodeo reads `anne` as an empty group and `bebek` as a pixel layer, while psd-tools reads `bebek` as a pass-through group. The cause is not found. Group masks (`masks3.psd`) are not read.
- The legacy `lrFX` block is not read. The files that have it also have `lfx2`, so the effects are complete for those files; a file with `lrFX` only is not in the set.
- `Txt2` is not in the public files, so the newer text block is not read. A Photoshop file with only `Txt2` would show its text as a plain layer.
- Plain ZIP (compression 2) is not in the public files; the reader's code for it is unchecked against a file.
- Shape bounds from the vector mask agree with psd-tools within 2.5 px on 85 of 92 shape layers. The other 7 (curved shapes, and a `layer_mask_data` of type 2 whose record box is the canvas) differ by up to about 5 px, and the cause is not found.
- `parseMask` decides whether the mask's parameters byte exists by the flag value 16 and the byte not being zero ("a zero byte is the real mask's flags"). A file where that is wrong would read the real mask at the wrong offset, and the parse failure is silent (it returns no masks).
- Layer names without `luni` are read as Latin-1. The specification's text for the Pascal name's encoding (MacRoman or Latin-1, by file) is not checked.
- The CMYK and Lab conversions are "naive" by the code's own comment. Their colours differ from Photoshop's profile conversion, and the guide says pictures stay 8-bit RGB.
- Duotone reads as its first channel, grey, and the duotone inks are not read.
- The reader ignores the resolution's vertical value and unit fields, and the writer writes units of 1 without a comment on what 1 means.
- `Lr16` and `Lr32` are read after the layer info is found empty, by trying a length first. Which Photoshop versions write them, and whether the two tries ever pick the wrong data, is not checked.
- No file written by Rodeo has been opened in Photoshop itself; the guide's Limits say so for export.

## Next

1. Apply the adjustment settings that are read (`brit`, `blnc`) on import instead of skipping them; read `levl`, `curv` and `hue2` into typed data first. Moves those adjustment lines to ✅ for the ones applied (app change in `open.ts`, not in this team's files).
2. Find the cause of the broken-groups difference (`anne` and `bebek`) against psd-tools' group tree; then read group masks (`masks3.psd`).
3. Compare 32-bit pixels and 1-bit layers, which are not checked yet (psd-tools' float conversion differs from the sRGB curve; no 1-bit layer in the set).
4. Compare the merged picture (the composite) with psd-tools' merged image for all 60 files; it is written by Rodeo and read back, but has not been compared with a Photoshop picture.
5. Check the layer-mask bounds against psd-tools for `layer_mask_data` type 2, where the record box is the canvas (the 5 px shape difference above).
6. Read the ICC profile (1039) and convert colour through it on read and write it on save; moves ICC profile from 🟠 to 🟡.
7. Write 16-bit RGB when the source was 16-bit; moves Sample depths (write) from 8-only.
8. Apply the vector mask to the pixels of a clipped pixel layer (the mask is read and kept on the layer); moves Vector masks to ✅ with an applied mask check.
9. Keep guides (1032) and slices (1050) on import (read, kept in `PsdDoc` as optional fields; `gather.ts` and `open.ts` do not yet use them).
