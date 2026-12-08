// Checks the OLE picture reader (olePicture.ts) and the OLEFRAME and OLE2FRAME entities of the DXF reader, under Node.
// Run from web/:
//   npx tsx packages/dxf/src/olePicture.check.ts
// No public DXF or DWG in version-samples holds an OLE picture (its presentation stream is absent or an embedded file),
// so the compound files here are built in this check: a version 3 compound file with a 512-byte sector, its FAT and one
// directory sector, and each stream padded to 4096 bytes (the cutoff for the regular FAT). The presentation stream
// follows MS-OLEDS. The DIB is 8 by 6 pixels, 24 bits, bottom-up, and its PNG is inflated and compared pixel by pixel.

import { inflateSync } from "node:zlib";
import { parseDxf } from "./read.ts";
import { hexBytes, oleFrameCorners, olePictureOf } from "./olePicture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const END = 0xfffffffe;
const FREE = 0xffffffff;
const NOSTREAM = 0xffffffff;
const FATSECT = 0xfffffffd;

/** A version 3 compound file holding the named streams, each stored in the regular FAT (padded to at least 4096 bytes). */
function buildCompound(streams: [string, Uint8Array][]): Uint8Array {
  const size = 512;
  const padded = streams.map(([, d]) => {
    const out = new Uint8Array(Math.max(4096, Math.ceil(d.length / size) * size));
    out.set(d);
    return out;
  });
  const total = 2 + padded.reduce((n, p) => n + p.length / size, 0);
  const out = new Uint8Array(size + total * size);
  const v = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  v.setUint16(0x18, 0x3e, true);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, 1, true); // one FAT sector
  v.setUint32(0x30, 1, true); // the directory is sector 1
  v.setUint32(0x38, 4096, true); // mini stream cutoff
  v.setUint32(0x3c, END, true);
  v.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, i === 0 ? 0 : FREE, true);

  // the FAT (sector 0, at 512): entry 0 is the FAT itself, entry 1 the directory, then each stream's chain
  const fat = size;
  for (let i = 0; i < size / 4; i++) v.setUint32(fat + i * 4, FREE, true);
  v.setUint32(fat, FATSECT, true);
  v.setUint32(fat + 4, END, true);
  const starts: number[] = [];
  let next = 2;
  for (const p of padded) {
    const n = p.length / size;
    starts.push(next);
    for (let k = 0; k < n; k++) v.setUint32(fat + (next + k) * 4, k === n - 1 ? END : next + k + 1, true);
    next += n;
  }

  // the directory (sector 1, at 1024): the root, then one stream entry each
  const dir = 2 * size;
  const entry = (k: number, name: string, type: number, left: number, right: number, child: number, start: number, length: number): void => {
    const at = dir + k * 128;
    for (let i = 0; i < name.length; i++) v.setUint16(at + i * 2, name.charCodeAt(i), true);
    v.setUint16(at + 64, (name.length + 1) * 2, true);
    out[at + 66] = type;
    out[at + 67] = 1;
    v.setUint32(at + 68, left, true);
    v.setUint32(at + 72, right, true);
    v.setUint32(at + 76, child, true);
    v.setUint32(at + 116, start, true);
    v.setUint32(at + 120, length, true);
  };
  entry(0, "Root Entry", 5, NOSTREAM, NOSTREAM, streams.length ? 1 : NOSTREAM, END, 0);
  streams.forEach(([name], j) => {
    // the directory's size is the padded one: a stream under 4096 bytes would sit in the mini stream, which is not built here
    entry(j + 1, name, 2, NOSTREAM, j + 1 < streams.length ? j + 2 : NOSTREAM, NOSTREAM, starts[j], padded[j].length);
  });
  padded.forEach((p, j) => out.set(p, (starts[j] + 1) * size));
  return out;
}

/** A 24-bit bottom-up DIB, width by height, its pixel at (x, y) from the top-left given by px. */
function buildDib(width: number, height: number, px: (x: number, y: number) => [number, number, number]): Uint8Array {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const out = new Uint8Array(40 + stride * height);
  const v = new DataView(out.buffer);
  v.setUint32(0, 40, true);
  v.setInt32(4, width, true);
  v.setInt32(8, height, true);
  v.setUint16(12, 1, true);
  v.setUint16(14, 24, true);
  v.setUint32(20, stride * height, true);
  for (let row = 0; row < height; row++) {
    const y = height - 1 - row;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = px(x, y);
      const at = 40 + row * stride + x * 3;
      out[at] = b;
      out[at + 1] = g;
      out[at + 2] = r;
    }
  }
  return out;
}

/** An OLE presentation stream (MS-OLEDS): a clipboard format, no target device, the picture's size and data. */
function presentation(format: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(40 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0xffffffff, true);
  v.setUint32(4, format, true);
  v.setUint32(8, 4, true); // no target device: the size counts its own 4 bytes
  v.setUint32(12, 1, true); // aspect
  v.setUint32(36, data.length, true); // the data's size
  out.set(data, 40);
  return out;
}

/** The OLE object's data: the header (a word, then the four corners as x, y and z doubles), then the compound file at 128. */
function oleData(corners: [number, number][], compound: Uint8Array | null): Uint8Array {
  const head = new Uint8Array(128 + (compound ? compound.length : 0));
  const v = new DataView(head.buffer);
  v.setUint16(0, 1, true);
  corners.forEach(([x, y], k) => {
    v.setFloat64(2 + 24 * k, x, true);
    v.setFloat64(10 + 24 * k, y, true);
    v.setFloat64(18 + 24 * k, 0, true);
  });
  if (compound) head.set(compound, 128);
  return head;
}

const RECT: [number, number][] = [
  [10, 20],
  [18, 20],
  [18, 26],
  [10, 26],
];

/** The PNG's width, height and raw scanlines (filter byte then RGB per row, as the IDAT inflates to). */
function pngOf(png: Uint8Array): { width: number; height: number; raw: Uint8Array } | null {
  if (png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) return null;
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (at + 8 <= png.length) {
    const len = v.getUint32(at);
    const type = String.fromCharCode(png[at + 4], png[at + 5], png[at + 6], png[at + 7]);
    const data = png.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      width = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
      height = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4);
    }
    if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const z = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
  let o = 0;
  for (const d of idat) {
    z.set(d, o);
    o += d.length;
  }
  return { width, height, raw: new Uint8Array(inflateSync(z)) };
}

function hexLines(bytes: Uint8Array): string[] {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const lines: string[] = [];
  for (let i = 0; i < hex.length; i += 120) lines.push("310", hex.slice(i, i + 120));
  return lines;
}

/** A DXF with one OLEFRAME whose data is the given bytes. */
function dxfWithOle(data: Uint8Array): string {
  return [
    "0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1027", "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES",
    "0", "OLEFRAME", "5", "2A", "8", "0", "100", "AcDbOleFrame", "70", "2", "90", String(data.length),
    ...hexLines(data),
    "0", "ENDSEC", "0", "EOF",
    "",
  ].join("\n");
}

const DIB_PX = (x: number, y: number): [number, number, number] => [x * 30, y * 40, (x + y) * 10];
const dib = buildDib(8, 6, DIB_PX);

// hex chunks and the frame's corners
{
  const bytes = hexBytes(["0a0b", "FF"]);
  check(bytes !== null && bytes.length === 3 && bytes[0] === 10 && bytes[1] === 11 && bytes[2] === 255, "310 chunks join into their bytes (0a0b FF -> 0a 0b ff)");
  check(hexBytes(["0a0"]) === null, "an odd number of hex digits is refused");
  check(hexBytes(["zz"]) === null, "a chunk that is not hex is refused");

  const corners = oleFrameCorners(oleData(RECT, null));
  check(
    corners !== null && corners.every((p, k) => p.x === RECT[k][0] && p.y === RECT[k][1]),
    "the frame's corners are read in the order given (lower left, lower right, upper right, upper left)",
  );
  check(oleFrameCorners(oleData([[5, 5], [5, 5], [5, 9], [5, 9]], null)) === null, "a frame with no width is refused");
  check(oleFrameCorners(new Uint8Array(40)) === null, "a short header is refused");
}

// the picture of each presentation kind
{
  const pic = olePictureOf(oleData(RECT, buildCompound([["\u0002OlePres000", presentation(8, dib)]])));
  check(!("reason" in pic), "a DIB presentation gives a picture");
  if (!("reason" in pic)) {
    check(pic.width === 8 && pic.height === 6, `the DIB picture is ${pic.width} by ${pic.height} pixels, 8 by 6`);
    const png = pngOf(pic.png);
    check(png !== null && png.width === 8 && png.height === 6, "its PNG is 8 by 6");
    if (png) {
      let ok = png.raw.length === 6 * (1 + 8 * 3);
      for (let y = 0; ok && y < 6; y++) {
        if (png.raw[y * 25] !== 0) ok = false;
        for (let x = 0; ok && x < 8; x++) {
          const [r, g, b] = DIB_PX(x, y);
          const at = y * 25 + 1 + x * 3;
          if (png.raw[at] !== r || png.raw[at + 1] !== g || png.raw[at + 2] !== b) ok = false;
        }
      }
      check(ok, "every pixel of the PNG is the DIB's pixel at the same place (top row first)");
    }
  }

  const meta = olePictureOf(oleData(RECT, buildCompound([["\u0002OlePres000", presentation(3, new Uint8Array(22))]])));
  check("reason" in meta && meta.reason === "OLE picture in a metafile", "a metafile presentation is counted as \"OLE picture in a metafile\"");

  const enhanced = olePictureOf(oleData(RECT, buildCompound([["\u0002OlePres000", presentation(14, new Uint8Array(40))]])));
  check("reason" in enhanced && enhanced.reason === "OLE picture in a metafile", "an enhanced metafile presentation is counted the same way");

  const embedded = olePictureOf(oleData(RECT, buildCompound([["\u0001Ole10Native", new Uint8Array([1, 2, 3])]])));
  check("reason" in embedded && embedded.reason === "an embedded file, no picture", "an embedded file with no presentation has no picture");

  const none = olePictureOf(oleData(RECT, null));
  check("reason" in none && none.reason === "no OLE compound file in its data", "data with no compound file has no picture");
}

// the DXF reader: an OLEFRAME with a DIB is drawn as a picture at its corners; a metafile one is counted as skipped
{
  const drawn = parseDxf(dxfWithOle(oleData(RECT, buildCompound([["\u0002OlePres000", presentation(8, dib)]]))));
  const ents = drawn.entities.filter((e) => e.type === "OLEFRAME");
  check(ents.length === 1, "a DIB OLEFRAME is drawn as one entity");
  const shape = ents[0]?.shape;
  if (shape && shape.kind === "picture") {
    check(
      shape.corners.every((p, k) => p.x === RECT[k][0] && p.y === RECT[k][1]),
      "the picture sits at the frame's four corners",
    );
    const png = pngOf(shape.bytes);
    check(png !== null && png.width === 8 && png.height === 6, "the picture's bytes are the 8 by 6 PNG");
  } else {
    check(false, "the drawn OLEFRAME is a picture shape");
  }

  const meta = parseDxf(dxfWithOle(oleData(RECT, buildCompound([["\u0002OlePres000", presentation(3, new Uint8Array(22))]]))));
  check(meta.entities.filter((e) => e.type === "OLEFRAME").length === 0, "a metafile OLEFRAME draws nothing");
  check(meta.skipped["OLE picture in a metafile"] === 1, "a metafile OLEFRAME is counted under \"OLE picture in a metafile\"");

  const bad = parseDxf(dxfWithOle(oleData(RECT, null)));
  check(bad.skipped["OLEFRAME (no OLE compound file in its data)"] === 1, "an OLEFRAME with no compound file is counted with its reason");
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall OLE picture checks pass");
