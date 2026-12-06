# Photoshop (.psd, .psb)

Photoshop's own layered picture format: a header with the picture's size, depth and colour mode; the colour mode data and image resources; the layer and mask information (one record per layer, then each layer's channels); and the merged picture. PSD is version 1, and PSB (version 2) is the large-document form, with 8-byte lengths and sides up to 300,000 pixels. Adobe publishes the layout in its "Photoshop File Formats Specification", and the format is open for reading and writing. Rodeo reads both versions into layers and a merged picture, and writes 8-bit RGB PSD and PSB files for File > Export > Export Photoshop (PSD). Text, shape, smart-object, adjustment and fill layers are read as far as their pixels and a few fields go, and the writer keeps none of those kinds.

| | |
|---|---|
| Kind | page |
| Extensions | `.psd`, `.psb` |
| Versions | docs/VERSIONS.md has no Photoshop row yet. The header's version number tells PSD (1) from PSB (2); see the Versions table below |
| Byte notes | none in FORMAT.md; the layout is Adobe's "Photoshop File Formats Specification" (not in this repo, and the open-source survey has no PSD entry), with the field names as the reader and writer use them |
| Rodeo code | read: `web/src/features/photoshop/psd/read.ts` (`readPsd`, the header, colour mode data, image resources, the merged picture), `web/src/features/photoshop/psd/layers.ts` (`readLayerInfo`, layer records, masks, additional information, the tree), `web/src/features/photoshop/psd/packbits.ts` (`channelRaw`, `unpackBits`, `inflate`, `unpredict`), `web/src/features/photoshop/psd/color.ts` (`rawToPlane`, `toRgba`), `web/src/features/photoshop/psd/descriptor.ts` (`textOfTySh`), `web/src/features/photoshop/psd/bytes.ts` (`Reader`, `LONG_KEYS`); write: `web/src/features/photoshop/psd/write.ts` (`writePsd`, `recordsOf`, `pixelRecord`, `writeRecord`, `mergedPicture`, `rleChannel`), `web/src/features/photoshop/psd/composite.ts` (`compositeLayers`, the merged picture when none is given); callers: `web/src/features/photoshop/open.ts` (File > Open and Import), `web/src/features/photoshop/export.ts`, `web/src/features/photoshop/gather.ts` |
| Checks | `web/src/features/photoshop/psd/read.check.ts` (PSD and PSB built in memory: masks, groups, empty layers, the merged picture, every compression and depth, CMYK, indexed, bitmap, a text descriptor; a `PSD_CORPUS` folder hook for real files, not in the repo); `web/src/features/photoshop/psd/write.check.ts` (writes, reads back, compares every field and pixel; PSB by size; the merged picture built from layers) |
| References | open-source survey: no PSD or Photoshop entry in `dcc-major.json`, `dcc-other.json`, `viz-engines.json` or the format-knowledge files. Outside the survey, Adobe's specification is the reference; the Rust `psd` crate and the Python `psd-tools` library (both MIT, read for facts only; not checked in this pass) are the usual open readers |
| Test files | none in the repo (the checks build their files in memory). Real files come from the `PSD_CORPUS` folder, which is not in the repo; the public Adobe sample documents are the first set to add |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Rodeo reads both and writes both (the PSB by size or by option).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| PSD (version 1) | `8BPS`, then u16 `1` | the base layout; layer, mask and channel lengths are 4 bytes; RLE row counts are 2 bytes; sides up to 30,000 pixels | 🟡 read and written (8-bit RGB written); lengths 4 bytes and RLE counts 2 bytes; checked in memory only |
| PSB (version 2) | `8BPS`, then u16 `2` | the same layout with 8-byte lengths for the layer and mask sections, layer records, channel data, and the additional-information keys in `LONG_KEYS` (`LMsk`, `Lr16`, `Lr32`, `Layr`, `Mt16`, `Mt32`, `Mtrn`, `Alph`, `FMsk`, `lnk2`, `FEid`, `FXid`, `PxSD`); RLE row counts 4 bytes; sides up to 300,000 pixels | 🟡 read (8-byte lengths and counts are read as the reader's `Reader.len` and `LONG_KEYS` give them); written when a side is over 30,000 or the option asks; checked only in memory |

## Ledger

Every part of the file, from the outside in. The status is for the part's understanding and what Rodeo does with it; a part the reader locates by its length and skips is 🟠, not ⬜, because the reader still finds where it is.

### File header

Code: `web/src/features/photoshop/psd/read.ts` (`readPsd`), `web/src/features/photoshop/psd/write.ts` (`writePsd`)

- [x] ✅ **Signature `8BPS`** — PSD and PSB — Rodeo: reads, writes — four bytes at 0x00; anything else is refused ("not a Photoshop file")
- [x] ✅ **Version** — PSD 1, PSB 2 — Rodeo: reads, writes — u16 at 0x04; other values are refused. The writer sets 2 only for a large document (see `big`)
- [ ] 🟠 **Reserved, six bytes at 0x06** — PSD and PSB — Rodeo: writes zeros — the reader skips them without checking that they are zero; the writer writes zeros
- [x] ✅ **Channel count, height, width, depth, colour mode** — PSD and PSB — Rodeo: reads, writes — u16 channels at 0x0C (1 to 56 read; the writer writes 3 or 4), u32 height and width (1 to 30,000, or 300,000 for PSB; the writer writes both), u16 depth (1, 8, 16 or 32 read; the writer writes 8), u16 colour mode (0 bitmap, 1 grayscale, 2 indexed, 3 RGB, 4 CMYK, 7 multichannel, 8 duotone, 9 Lab; the writer writes 3 for RGB)

### Colour mode data

Code: `web/src/features/photoshop/psd/read.ts` (palette), `web/src/features/photoshop/psd/color.ts`

- [ ] 🟡 **Colour mode data length and data** — PSD and PSB — Rodeo: reads, writes — the length is read and the data kept as a sub-reader; the writer writes length 0 (RGB needs none). Duotone's specification and multichannel data are not decoded
- [ ] 🟡 **Indexed palette, 768 bytes** — indexed (mode 2) — Rodeo: reads — 256 entries of R, G and B in three blocks of 256 (`toRgba`); the palette is used only when the length is at least 768; the writer doesn't write indexed files
- [ ] 🟠 **Duotone specification** — duotone (mode 8) — Rodeo: — — the inks and curves in the colour mode data are skipped by length; a duotone picture is read as its first channel, shown as grey

### Image resources

Code: `web/src/features/photoshop/psd/read.ts` (the resource loop)

- [ ] 🟠 **Image resource blocks** — PSD and PSB — Rodeo: — — every block is `8BIM`, a u16 id, a Pascal name padded to an even length, a u32 size, and its data, padded to an even size. The reader reads each block's id, name and size, keeps only id 1005, and skips the rest. A block with another signature ends the list
- [ ] 🟡 **1005 ResolutionInfo** — PSD and PSB — Rodeo: reads, writes — the horizontal resolution (16.16 fixed point, rounded to whole pixels per inch) becomes the file's ppi, 72 when absent. Read: hRes only; the vertical resolution, the unit fields are not read. Written: the same value for both resolutions, with unit fields of 1
- [ ] 🟠 **1039 ICC profile** — PSD and PSB — Rodeo: — — skipped; the pixels are taken as the file's own colour and the profile is not used; nothing is written
- [ ] 🟠 **1033 and 1036 thumbnails** — PSD and PSB — Rodeo: — — skipped. 1036 is the Photoshop 5.0 thumbnail (a JPEG in BGR order); 1033 the Photoshop 4.0 one
- [ ] 🟠 **1032 grid and guides** — PSD and PSB — Rodeo: — — skipped; guides don't reach the drawing
- [ ] 🟠 **1050 slices** — PSD and PSB — Rodeo: — — skipped
- [ ] 🟠 **1024 layer state and 1026 layer group information** — PSD and PSB — Rodeo: — — skipped
- [ ] 🟠 **1058 EXIF and 1060 XMP metadata** — PSD and PSB — Rodeo: — — skipped
- [ ] 🟠 **Other image resources (1006 alpha names, 1010 background colour, 1028 IPTC, 1037 global angle, 1044 spot halftone, 1053 alpha identifiers, 1054 URL list, 1057 version info, 1064 pixel aspect ratio, layer comps)** — PSD and PSB — Rodeo: — — skipped by size; the ids are from the Adobe specification as its author recalls them, not checked against it

### Layer and mask information

Code: `web/src/features/photoshop/psd/read.ts` (the section), `web/src/features/photoshop/psd/layers.ts` (`readLayerInfo`, `readRec`, `parseMask`, `buildTree`), `web/src/features/photoshop/psd/write.ts` (`layerInfo`, `writeRecord`)

- [x] ✅ **Layer and mask information length** — PSD (u32) and PSB (u64) — Rodeo: reads, writes — the length of the section; the writer writes it for a document with layers, and 0 for none
- [x] ✅ **Layer info length** — PSD and PSB — Rodeo: reads, writes — the length of the layer info; the writer writes it, padded to an even length
- [ ] 🟡 **Layer count** — PSD and PSB — Rodeo: reads, writes — i16, its absolute value read as the count; a negative count (the first alpha channel of the merged picture is transparency) is read as positive and that meaning is not used; the writer writes a positive count
- [x] ✅ **Layer record rectangle** — PSD and PSB — Rodeo: reads, writes — four i32 values, top, left, bottom and right, in that order; a layer's width and height come from them
- [x] ✅ **Layer channel count and channel info** — PSD and PSB — Rodeo: reads, writes — u16 channel count, then for each channel an i16 id (-1 transparency, -2 user mask, -3 real mask, 0 to 3 colour and extra channels) and a length (u32, or u64 in PSB)
- [ ] 🟡 **Blend signature and blend key** — PSD and PSB — Rodeo: reads, writes — the signature `8BIM` is read and not checked; the four-letter key goes through `blendOfKey` (`web/src/app/raster/blend.ts`), where an unknown key becomes "normal". The writer writes the key from the layer's blend mode, and `pass` for a group that passes through
- [ ] 🟡 **Opacity, clipping and flags** — PSD and PSB — Rodeo: reads, writes — opacity (u8) and clipping (u8) are read and written; the flags byte's bit 1 (value 2) is read as hidden and written, and the writer also sets bit 3 (value 8), which the code doesn't explain. Bit 0 (transparency protected) is not read from here; the lock comes from `lspf`
- [ ] 🟠 **Filler byte** — PSD and PSB — Rodeo: — — skipped (the spec says zero)
- [ ] 🟡 **Layer mask data: user mask** — PSD and PSB — Rodeo: reads — the rectangle, default colour (u8), and flags (bit 1 value 2 is "disabled") are read; the parameters byte (flag 16) is parsed to skip its densities and feathers. The mask is applied to the layer's alpha, and pixels outside its rectangle take its default. An unreadable mask gives none. The writer writes no mask (length 0)
- [ ] 🟡 **Layer mask data: real mask** — PSD and PSB — Rodeo: reads — read when at least 18 bytes are left after the user mask: flags, default, rectangle. Used when there is no user mask. Its vector mask parts are not read
- [ ] 🟠 **Blending ranges** — PSD and PSB — Rodeo: writes default ranges — skipped by length on read (the blend-if sliders are lost); the writer writes the default ranges (0, 0, 255, 255 for the composite and each channel)
- [ ] 🟡 **Layer name (Pascal)** — PSD and PSB — Rodeo: reads, writes — a length byte and Latin-1 characters, padded so the field is a multiple of 4 bytes. Read as the name only when there is no `luni`. The writer writes Latin-1 and replaces other characters with `?`, and keeps 255 characters at most
- [x] ✅ **Unicode name (`luni`)** — PSD and PSB — Rodeo: reads, writes — a u32 character count, then UTF-16BE code units; read when present and written for every layer
- [ ] 🟡 **Section divider (`lsct`, or `lsdk` for nested layers)** — PSD and PSB — Rodeo: reads, writes — u32 type (0 none, 1 open folder, 2 closed folder, 3 bounding section divider), then `8BIM` and a four-letter key read as the group's blend key. The reader doesn't read the optional sub-type word beyond the key. Folders that never close are kept as loose layers, without a group
- [ ] 🟡 **Protection flags (`lspf`)** — PSD and PSB — Rodeo: reads, writes — the low four bits or bit 31 read as "locked"; the writer writes 1 (transparency locked) for a locked layer. The other lock kinds are not kept apart
- [x] ✅ **Fill opacity (`iOpa`)** — PSD and PSB — Rodeo: reads, writes — one byte, 255 when absent; written for every pixel layer
- [ ] 🟡 **Text layer (`TySh`)** — PSD and PSB — Rodeo: reads — the layer's kind is text and its words come from the descriptor's `Txt ` key (`textOfTySh`; `\r` becomes a line break). Read: the text version, the 48-byte transform and the descriptor's header; the warp data and the bounds are not read. Its pixels are read as the picture. Written as pixels only (see the writer lines)
- [ ] 🟡 **Smart object (`SoLd`, `PlLd`, `SoLE`)** — PSD and PSB — Rodeo: reads — the kind is smart; the embedded file's contents are not read, and the layer's pixels are used. Imported as a picture
- [ ] 🟡 **Vector shape (`vogk`, `vscg`)** — PSD and PSB — Rodeo: reads — the kind is shape; the path and stroke data are not read, and the layer's pixels are used
- [ ] 🟡 **Fill layers (`SoCo`, `GdFl`, `PtFl`)** — PSD and PSB — Rodeo: reads — the kind is fill, the settings are not read; the layer is skipped on import (`open.ts`), with a count of what was left out
- [ ] 🟡 **Adjustment layers (`levl`, `curv`, `brit`, `blnc`, `hue2`, `hue `, `vibA`, `selc`, `mixr`, `grdm`, `phfl`, `thrs`, `post`, `nvrt`, `expA`, `blwh`, `CgEd`, `clrL`)** — PSD and PSB — Rodeo: reads — the kind is adjustment, and its settings are not read; the layer is skipped on import with the fill layers
- [ ] 🟠 **Other additional information** — PSD and PSB — Rodeo: — — every other key is read as a block and skipped by its length. The first block of each key is the one kept, and the later ones are ignored. Keys the code doesn't name include `lfx2` (layer effects), `vmsk` (vector mask), `Txt2` (the newer text data), `lyid`, `clbl`, `shmd` and `tsly`
- [ ] 🟡 **Lr16 and Lr32 layer blocks** — 16-bit and 32-bit PSD and PSB — Rodeo: reads — used when the layer info is empty: a length then the layer info, or the layer info without a length (both are tried)
- [ ] 🟠 **Global layer mask information** — PSD and PSB — Rodeo: — — its length is read and the data skipped
- [ ] 🟠 **Top-level additional information after the global mask** — PSD and PSB — Rodeo: — — each block's key and length are read and its data skipped; the reader stops at the first block that doesn't start with `8BIM` or `8B64`

### Layer channel image data

Code: `web/src/features/photoshop/psd/layers.ts` (`readPlanes`, `layerRgba`), `web/src/features/photoshop/psd/packbits.ts` (`channelRaw`), `web/src/features/photoshop/psd/color.ts` (`rawToPlane`, `toRgba`), `web/src/features/photoshop/psd/write.ts` (`rleChannel`, `pixelRecord`)

- [ ] 🟡 **Channel compression: raw (0)** — PSD and PSB — Rodeo: reads — the bytes are copied for the bounds of the channel; a short channel is refused
- [ ] 🟡 **Channel compression: PackBits RLE (1)** — PSD and PSB — Rodeo: reads, writes — a row count per row (u16 in PSD, u32 in PSB), then the PackBits rows; a short or over-long row is cut at the row's end. The writer packs each row (runs of two or more equal bytes, then literal runs of up to 128)
- [ ] 🟡 **Channel compression: ZIP (2)** — PSD and PSB — Rodeo: reads — zlib data inflated with the browser's `DecompressionStream`; a short result is refused
- [ ] 🟡 **Channel compression: ZIP with prediction (3)** — 16-bit and 32-bit — Rodeo: reads — undoes the prediction: 16-bit adds each sample to the one before it in its row; 32-bit adds each byte to the one before and puts the planes back in pixel order. 8-bit prediction is not defined, and the bytes are read as they are
- [ ] 🟡 **Sample depths** — 1, 8, 16 and 32 bits — Rodeo: reads; writes 8 — 1-bit rows (1 is white); 8-bit as they are; 16-bit keeps the high byte only; 32-bit floats are scaled to 0–255, colour through the sRGB curve and alpha linearly. The writer writes 8 only, so a 16-bit or 32-bit source is saved at 8 bits
- [ ] 🟡 **Colour mode: RGB, grayscale, bitmap** — 3, 1, 0 — Rodeo: reads — RGB as is, grayscale as one channel shown as grey, bitmap 1-bit with 1 white. The writer writes RGB only
- [ ] 🟡 **Colour mode: indexed (2)** — Rodeo: reads — the first channel indexes the palette (see Colour mode data)
- [ ] 🟡 **Colour mode: CMYK (4)** — Rodeo: reads — stored values are inverted (255 is no ink), and each colour is the value times the key plane's value, the "naive" mapping the code names; not Photoshop's profile conversion
- [ ] 🟡 **Colour mode: Lab (9)** — Rodeo: reads — L from 0 to 100, a and b offset by 128, converted through D65 to sRGB (`labPixel`); no profile
- [ ] 🟡 **Colour mode: multichannel (7) and duotone (8)** — Rodeo: reads — multichannel's first three channels as RGB when there are at least three, else one channel; duotone's first channel only
- [ ] 🟡 **User and real masks, channels -2 and -3** — PSD and PSB — Rodeo: reads — decoded like the colour channels over the mask's own rectangle; applied as described under the layer mask lines
- [ ] 🟡 **Transparency channel (-1)** — PSD and PSB — Rodeo: reads — the layer's alpha; a layer with no alpha channel is opaque

### Merged picture

Code: `web/src/features/photoshop/psd/read.ts` (`readComposite`), `web/src/features/photoshop/psd/composite.ts` (`compositeLayers`), `web/src/features/photoshop/psd/write.ts` (`mergedPicture`)

- [ ] 🟡 **Merged picture compression code** — PSD and PSB — Rodeo: reads, writes — u16 after the layers: 0 raw, 1 RLE, 2 ZIP, 3 ZIP with prediction; any other value is refused. The writer writes 1 (RLE)
- [ ] 🟡 **Merged picture planes** — PSD and PSB — Rodeo: reads, writes — the planes follow each other (colour, then the extra channels), with the same decoders as the layers; the fourth plane is the alpha. The writer writes 3 channels, or 4 when the picture has any pixel below full alpha
- [ ] 🟡 **Merged picture when the file has none** — Rodeo: writes — when no picture is given, the writer flattens the layers (`compositeLayers`), with their opacity, fill, blend, clipping, pass-through and hidden flags

### Descriptors (TySh text)

Code: `web/src/features/photoshop/psd/descriptor.ts` (`descriptor`, `value`, `skipRef`, `textOfTySh`)

- [ ] 🟡 **Action descriptor: name, class and items** — PSD and PSB — Rodeo: reads — the descriptor's name, its class id, then each item's key and type. Only the text layer's `Txt ` key is kept
- [ ] 🟡 **Descriptor value types read** — Rodeo: reads — `obj ` (references: `prop`, `Clss`, `Enmr`, `rele`, `Idnt`, `indx`, `name`), `VlLs`, `Objc`, `Descr`, `GlbO`, `TEXT`, `long`, `doub`, `UntF`, `UnFl`, `bool`, `enum`, `GlbC`, `type`, `comp`. `alis`, `tdta` and `Pth ` are skipped by length. Any other type throws, and the text is then dropped
- [ ] ⬜ **Text engine data other than the descriptor** — PSD and PSB — Rodeo: — — the warp descriptor, the bounds (four u32 after the warp), and the newer `Txt2` block are not read

### Not read at all

Code: none

- [ ] ⬜ **Layer effects (`lfx2`)** — PSD and PSB — Rodeo: — — drop shadows, strokes and other effects are not read; the layer's own pixels are used, with the effect missing
- [ ] ⬜ **Vector masks (`vmsk`)** — PSD and PSB — Rodeo: — — not read; the layer's raster mask (when there is one) is used
- [ ] ⬜ **Smart object contents** — PSD and PSB — Rodeo: — — the embedded file (`SoLd` data and the linked file's records) is not read
- [ ] ⬜ **Adjustment and fill settings** — PSD and PSB — Rodeo: — — the settings of the adjustment and fill layers are not decoded (see their lines)

### Writer, as a whole

Code: `web/src/features/photoshop/psd/write.ts` (`writePsd`, `recordsOf`, `writeRecord`)

- [ ] 🟡 **Layer kinds on write** — PSD and PSB — Rodeo: writes — every non-group layer is written as a pixel record with its pixels; text, shape, smart object, adjustment and fill layers lose their kind
- [ ] 🟡 **Groups on write** — PSD and PSB — Rodeo: writes — a bounding divider (type 3, key `norm`), the children bottom first, then the folder record (type 1 open or 2 closed) with its blend key; pass-through groups use `pass`
- [ ] 🟡 **Layer count limit on write** — Rodeo: writes — refused above 32,767 layers
- [ ] 🟡 **Colour and depth on write** — Rodeo: writes — 8-bit RGB (colour mode 3) only, with no colour mode data and no ICC profile
- [ ] ⬜ **Masks, text, effects, guides, thumbnails, metadata on write** — Rodeo: — — none written; the image resources are only the resolution

## Open questions

- Adobe's specification is cited in the code and in both checks, but its text is not in this repo or in the open-source survey. The resource ids, the additional-information keys and the flag bits are the names the code uses. Each needs checking against the specification text before its line is ticked.
- The layer flags byte: the reader reads bit value 2 as hidden, and the writer sets value 8 without a comment. What bit 8 means is not explained in the code.
- `parseMask` decides whether the mask's parameters byte exists by the flag value 16 and the byte not being zero ("a zero byte is the real mask's flags"). A file where that is wrong would read the real mask at the wrong offset, and the parse failure is silent (it returns no masks).
- Layer names without `luni` are read as Latin-1. The specification's text for the Pascal name's encoding (MacRoman or Latin-1, by file) is not checked.
- The CMYK and Lab conversions are "naive" by the code's own comment. Their colours differ from Photoshop's profile conversion, and the guide says pictures stay 8-bit RGB.
- Duotone reads as its first channel, grey, and the duotone inks are not read.
- The reader ignores the resolution's vertical value and unit fields, and the writer writes units of 1 without a comment on what 1 means.
- `Lr16` and `Lr32` are read after the layer info is found empty, by trying a length first. Which Photoshop versions write them, and whether the two tries ever pick the wrong data, is not checked.
- No file written by Rodeo has been opened in Photoshop itself; the guide's Limits say so for export.

## Next

1. Check the header, layer record and channel lines against Adobe's specification text, and open a few Photoshop-written files (a private corpus through `PSD_CORPUS`, or Adobe's public samples) with `read.check.ts`; moves the ✅ and 🟡 lines in this page to ✅ once checked.
2. Read `lfx2` layer effects enough to tell which layers have effects and warn on import; moves Layer effects from ⬜ to 🟡.
3. Read the `TySh` warp and bounds, and the `Txt2` block, so text layers keep their box and font size; moves Text layer and Text engine data.
4. Read the adjustment settings (`levl`, `curv`, `brit`, `hue2`, `vibA`, `blnc`) and apply them on import instead of skipping; gives the adjustment lines a use (`Rodeo: reads, applies`) and moves them to ✅ for the ones applied.
5. Read the ICC profile (1039) and convert colour through it on read and write it on save; moves ICC profile from 🟠 to 🟡.
6. Read `vmsk` vector masks; moves Vector masks from ⬜.
7. Write 16-bit RGB when the source was 16-bit; moves Sample depths (write) from 8-only.
8. Keep guides (1032) and slices (1050) on import; moves both from 🟠.
