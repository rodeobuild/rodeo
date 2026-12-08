// Checks the hand reads of a .3dm file's settings (rhinoSettings.ts, and the views and layouts that rhinoPages.ts takes
// them into): the document's grid defaults, each view's construction plane, grid and show flags, the layouts' page
// settings (margins, printer), the viewport locks and symmetries, and the font table of archives before 60. Run from web/:
//   npx tsx packages/rhino/src/rhinoSettings.check.ts
// Built bytes come first: a whole file is laid out in code by the rules openNURBS writes (its 4-byte or 8-byte chunk
// lengths, the CRC bit's 4 bytes, the short chunks' values, the version bytes and the int-versioned page settings and
// font records), and every value is read back. Damaged chunks (a body cut short, a missing child) must cost only their
// own setting. With RHINO_SAMPLES naming the folder of public files, every file is read and a tally printed of which
// settings it has and the values seen; the values are asserted where the file is known (layouts.3dm, V4 example_file).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readRhinoPages } from "./rhinoPages.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- building bytes the way openNURBS writes them ----

const CRC = 0x8000;
const SHORT = 0x80000000;
const END = 0xffffffff;
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_UUID = 0x0002fffb | CRC;
const CLASS_DATA = 0x0002fffc | CRC;

/** a little-endian byte writer */
class Out {
  bytes: number[] = [];
  i32(v: number): this {
    const d = new DataView(new ArrayBuffer(4));
    d.setInt32(0, v, true);
    this.bytes.push(...new Uint8Array(d.buffer));
    return this;
  }
  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }
  f64(v: number): this {
    const d = new DataView(new ArrayBuffer(8));
    d.setFloat64(0, v, true);
    this.bytes.push(...new Uint8Array(d.buffer));
    return this;
  }
  v3(a: number, b: number, c: number): this {
    return this.f64(a).f64(b).f64(c);
  }
  /** a count-prefixed UTF-16 string, the count including a closing null (none when empty) */
  wide(s: string): this {
    if (!s) return this.i32(0);
    this.i32(s.length + 1);
    for (let i = 0; i < s.length; i++) this.bytes.push(s.charCodeAt(i) & 0xff, s.charCodeAt(i) >> 8);
    this.bytes.push(0, 0);
    return this;
  }
  /** a UUID in its Windows layout: data1 (4), data2 (2), data3 (2), then 8 bytes */
  uuid(text: string): this {
    const hex = text.replace(/-/g, "");
    const d1 = parseInt(hex.slice(0, 8), 16);
    const d2 = parseInt(hex.slice(8, 12), 16);
    const d3 = parseInt(hex.slice(12, 16), 16);
    this.i32(d1);
    this.bytes.push(d2 & 0xff, d2 >> 8, d3 & 0xff, d3 >> 8);
    for (let i = 0; i < 8; i++) this.bytes.push(parseInt(hex.slice(16 + 2 * i, 18 + 2 * i), 16));
    return this;
  }
  raw(a: number[]): this {
    this.bytes.push(...a);
    return this;
  }
  get array(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

/** A chunk: typecode, length (4 bytes before archive 50, 8 from it), the body and, with the CRC bit, 4 checksum bytes. */
function chunk(code: number, body: Uint8Array, wide: boolean): number[] {
  const withCrc = (code & CRC) !== 0 ? [...body, 0, 0, 0, 0] : [...body];
  const head = new DataView(new ArrayBuffer(4 + (wide ? 8 : 4)));
  head.setUint32(0, code >>> 0, true);
  if (wide) head.setBigInt64(4, BigInt(withCrc.length), true);
  else head.setInt32(4, withCrc.length, true);
  return [...new Uint8Array(head.buffer), ...withCrc];
}

/** a short chunk: no body, its value in the length field */
function short(code: number, value: number, wide: boolean): number[] {
  const head = new DataView(new ArrayBuffer(4 + (wide ? 8 : 4)));
  head.setUint32(0, (code | SHORT) >>> 0, true);
  if (wide) head.setBigInt64(4, BigInt(value), true);
  else head.setInt32(4, value, true);
  return [...new Uint8Array(head.buffer)];
}

/** the end-of-table mark: a 4-byte code and a length field of zero */
function endOfTable(wide: boolean): number[] {
  return [...chunk(END, new Uint8Array(0), wide)].slice(0, 4 + (wide ? 8 : 4));
}

function header(archive: number): number[] {
  const text = "3D Geometry File Format ";
  const marker = String(archive).padStart(8, " ");
  return [...new TextEncoder().encode(text + marker)];
}

const bodyOf = (o: Out): Uint8Array => o.array;

/** the grid defaults body: the chunk version (1.0), two doubles, five ints */
function gridBody(spacing: number, snap: number, lines: number, thick: number, flags: [boolean, boolean, boolean]): Uint8Array {
  const o = new Out().u8(0x10).f64(spacing).f64(snap).i32(lines).i32(thick);
  for (const f of flags) o.i32(f ? 1 : 0);
  return bodyOf(o);
}

/** an ON_3dmConstructionPlane body (version 1.1): the plane, the grid, the name and the depth flag */
function planeBody(name: string, spacing: number, lines: number, depth: boolean): Uint8Array {
  const o = new Out().u8(0x11).v3(1, 2, 3).v3(1, 0, 0).v3(0, 1, 0).v3(0, 0, 1);
  for (const x of [0, 0, 1, -3]) o.f64(x); // the plane's equation
  o.f64(spacing).f64(1).i32(lines).i32(5).wide(name).u8(depth ? 1 : 0);
  return bodyOf(o);
}

/** an ON_3dmPageSettings body (version 1.0 as two ints): number, paper, margins and printer */
function pageBody(number: number, w: number, h: number, margins: [number, number, number, number], printer: string): Uint8Array {
  const o = new Out().i32(1).i32(0).i32(number).f64(w).f64(h);
  for (const m of margins) o.f64(m); // left, right, top, bottom
  o.wide(printer);
  return bodyOf(o);
}

/** an ON_Viewport body (version 1.3): a valid camera and frustum, its id, the locks, and the target */
function viewportBody(opts: { valid: boolean; minor: number; locks: [boolean, boolean, boolean, boolean, boolean]; target: [number, number, number] }): Uint8Array {
  // validCamera, validFrustum, validPort, projection (0: parallel)
  const o = new Out().u8(0x10 | opts.minor).i32(opts.valid ? 1 : 0).i32(opts.valid ? 1 : 0).i32(1).i32(0);
  o.v3(10, -20, 30).v3(0, 1, 0).v3(0, 0, 1).v3(1, 0, 0).v3(0, 1, 0).v3(0, 0, 1);
  for (const x of [-5, 5, -4, 4, 1, 1000]) o.f64(x);
  for (let i = 0; i < 6; i++) o.i32(0);
  o.uuid("0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9");
  for (const l of opts.locks) o.u8(l ? 1 : 0);
  o.v3(...opts.target);
  return bodyOf(o);
}

/** a view record: name, plane, grid and show flags, viewport, attributes with page settings */
function viewRecord(opts: { name: string; plane?: Uint8Array; page?: Uint8Array; viewport?: Uint8Array; kind: number; wide: boolean }): number[] {
  const { wide } = opts;
  let body: number[] = [];
  body.push(...chunk(0x20008a3b, bodyOf(new Out().wide(opts.name)), wide)); // TCODE_VIEW_NAME
  if (opts.plane) body.push(...chunk(0x2000813b, opts.plane, wide)); // TCODE_VIEW_CPLANE
  body.push(...short(0xa000033b, 1, wide)); // TCODE_VIEW_SHOWCONGRID
  body.push(...short(0xa000043b, 0, wide)); // TCODE_VIEW_SHOWCONAXES
  body.push(...short(0xa000053b, 1, wide)); // TCODE_VIEW_SHOWWORLDAXES
  if (opts.viewport) body.push(...chunk(0x2000823b, opts.viewport, wide)); // TCODE_VIEW_VIEWPORT
  const attrs = new Out().u8(0x1c).i32(opts.kind).f64(297).f64(210);
  attrs.uuid("11111111-2222-3333-4444-555555555555").v3(0, 0, 0).v3(297, 210, 0).uuid("66666666-7777-8888-9999-aaaaaaaaaaaa");
  const attrBody = [...attrs.array, ...(opts.page ? chunk(0x40008000, opts.page, wide) : [])];
  body.push(...chunk(0x20008c3b, Uint8Array.from(attrBody), wide)); // TCODE_VIEW_ATTRIBUTES
  return chunk(0x2000803b, Uint8Array.from(body), wide); // TCODE_VIEW_RECORD
}

/** a whole archive: the header, a settings table with grid defaults and a view list, and a font table */
function file(archive: number, opts: { grid?: Uint8Array; views: number[][]; fonts?: number[][]; named?: Uint8Array[] }): Uint8Array {
  const wide = archive >= 50;
  const list = new Out().i32(opts.views.length);
  const settings: number[] = [];
  if (opts.grid) settings.push(...chunk(0x2000803f, opts.grid, wide));
  settings.push(...chunk(0x20008037, Uint8Array.from([...list.array, ...opts.views.flat()]), wide)); // VIEW_LIST
  if (opts.named) {
    // TCODE_SETTINGS_NAMED_CPLANE_LIST: a count, then each plane as a TCODE_VIEW_CPLANE chunk
    const planes = new Out().i32(opts.named.length).array;
    settings.push(...chunk(0x20008035, Uint8Array.from([...planes, ...opts.named.flatMap((b) => chunk(0x2000813b, b, wide))]), wide));
  }
  settings.push(...endOfTable(wide));
  const out: number[] = [...header(archive)];
  out.push(...chunk(0x10000015, Uint8Array.from(settings), wide)); // settings table
  if (opts.fonts) {
    const records = opts.fonts.flat();
    out.push(...chunk(0x10000019, Uint8Array.from([...records, ...endOfTable(wide)]), wide)); // font table
  }
  out.push(...endOfTable(wide));
  return Uint8Array.from(out);
}

/** an ON_Font::WriteV5 body (version 1.2) for a font record in a class wrapper; `cut` keeps only that many body bytes */
function fontRecordBytes(index: number, description: string, face: string, weight: number, italic: boolean, id: string, wide: boolean, cut?: number): number[] {
  const o = new Out().u8(0x12).i32(index).wide(description);
  for (let i = 0; i < 64; i++) o.bytes.push(i < face.length ? face.charCodeAt(i) & 0xff : 0, i < face.length ? face.charCodeAt(i) >> 8 : 0);
  o.i32(weight).i32(italic ? 1 : 0).f64(0.5).uuid(id);
  // the class wrapper: the class record, its uuid, and its data (the font's body)
  const data = cut === undefined ? bodyOf(o) : bodyOf(o).slice(0, cut);
  const cls = [...chunk(OPENNURBS_CLASS, Uint8Array.from([...chunk(CLASS_UUID, new Uint8Array(16), wide), ...chunk(CLASS_DATA, data, wide)]), wide)];
  return chunk(0x20008074, Uint8Array.from(cls), wide); // TCODE_FONT_RECORD
}

// ---- the built file ----

const wide = true;
const planeA = planeBody("Top", 1, 70, true);
const viewTop = viewRecord({
  name: "Top",
  plane: planeA,
  viewport: viewportBody({ valid: true, minor: 3, locks: [true, false, true, false, true], target: [1, 2, 3] }),
  page: pageBody(1, 297, 210, [10, 12, 14, 16], "None"),
  kind: 1,
  wide,
});
const viewFront = viewRecord({
  name: "Front",
  viewport: viewportBody({ valid: false, minor: 3, locks: [false, false, false, false, false], target: [0, 0, 0] }),
  kind: 0,
  wide,
});
const built = file(80, {
  grid: gridBody(2.5, 0.5, 40, 4, [true, false, true]),
  views: [viewTop, viewFront],
  fonts: [
    fontRecordBytes(0, "Bauhaus 93 Italic", "Bauhaus 93", 400, true, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", wide),
    fontRecordBytes(1, "Arial CE Bold", "Arial CE", 700, false, "bbbbbbbb-cccc-dddd-eeee-ffffffffffff", wide),
  ],
  named: [planeBody("Named A", 1, 10, false), planeBody("Named B", 2, 20, true)],
});

const pages = readRhinoPages(built, false);
check(pages !== null, "a built archive 80 file reads");
if (pages) {
  const grid = pages.grid;
  check(grid !== null && grid.spacing === 2.5 && grid.snapSpacing === 0.5, "grid defaults: spacing 2.5 and snap 0.5");
  check(grid?.lineCount === 40 && grid?.thickFrequency === 4, "grid defaults: 40 lines, every fourth thick");
  check(grid?.showGrid === true && grid?.showGridAxes === false && grid?.showWorldAxes === true, "grid defaults: grid on, grid axes off, world axes on");

  const top = pages.views[0];
  check(top.plane?.name === "Top" && top.plane.grid.spacing === 1 && top.plane.grid.lineCount === 70, "view plane: name Top, grid 1 by 70");
  check(top.plane?.depthBuffered === true && top.plane.xAxis[0] === 1 && top.plane.origin[2] === 3, "view plane: depth on, origin (1, 2, 3), axes read");
  check(top.showGrid === true && top.showGridAxes === false && top.showWorldAxes === true, "view show flags: grid, axes off, world on");
  check(top.setup?.number === 1 && top.setup.width === 297 && top.setup.height === 210, "page settings: number 1, paper 297 by 210");
  check(
    top.setup?.margins.left === 10 && top.setup.margins.right === 12 && top.setup.margins.top === 14 && top.setup.margins.bottom === 16,
    "page settings: margins left 10, right 12, top 14, bottom 16",
  );
  check(top.setup?.printerName === "None", "page settings: printer None");
  check(top.page?.number === 1 && top.page.width === 297, "the layout's page record still reads (number 1, paper 297)");

  const locks = top.camera?.locks;
  check(locks?.cameraUp === true && locks.cameraDirection === false && locks.cameraLocation === true, "viewport locks: up and location locked, direction free");
  check(locks?.frustumLeftRight === false && locks.frustumTopBottom === true, "viewport symmetries: top and bottom symmetric, left and right not");
  check(top.camera?.target?.[0] === 1 && top.camera.target[2] === 3, "viewport target (1, 2, 3) after the locks");

  const front = pages.views[1];
  check(front.camera === null && front.plane === null && front.showGrid === true, "an invalid camera is dropped, its show flags still read");
  check(front.setup === null, "a view with no page settings chunk has none (not zeros)");

  check(pages.fonts.length === 2, "font table: two records");
  check(pages.fonts[0]?.faceName === "Bauhaus 93" && pages.fonts[0].italic === true && pages.fonts[0].weight === 400, "font 0: Bauhaus 93, italic, weight 400");
  check(pages.fonts[0]?.description === "Bauhaus 93 Italic" && pages.fonts[0].index === 0, "font 0: description and index");
  check(pages.fonts[1]?.faceName === "Arial CE" && pages.fonts[1].weight === 700 && pages.fonts[1].italic === false, "font 1: Arial CE, weight 700, upright");
  check(pages.fonts[1]?.id === "bbbbbbbb-cccc-dddd-eeee-ffffffffffff", "font 1: its id");

  // the named construction planes, in the file's order, with their origin, axes and grid
  const named = pages.namedPlanes;
  check(named.length === 2 && named[0].name === "Named A" && named[1].name === "Named B", "named planes: two, Named A then Named B, in the file's order");
  check(named[0]?.origin.join() === "1,2,3" && named[0].xAxis[0] === 1 && named[0].yAxis[1] === 1 && named[0].zAxis[2] === 1, "named plane A: origin (1, 2, 3) and its axes");
  check(named[0]?.grid.spacing === 1 && named[0].grid.lineCount === 10 && named[1]?.grid.spacing === 2 && named[1].depthBuffered === true, "named planes: grid spacing and depth buffer read per plane");
}

// an archive 4 file (4-byte lengths, no page settings chunk inside the attributes' version 1.1 layout)
const old = file(4, { grid: gridBody(1, 1, 70, 5, [true, true, true]), views: [viewRecord({ name: "Top", plane: planeA, kind: 0, wide: false })] });
const oldPages = readRhinoPages(old, false);
check(oldPages?.grid?.lineCount === 70 && oldPages.grid.thickFrequency === 5, "archive 4: grid defaults read with 4-byte lengths");
check(oldPages?.views[0]?.plane?.grid.spacing === 1 && oldPages.views[0].plane.name === "Top", "archive 4: view plane read with 4-byte lengths");

// ---- damaged chunks cost only their own setting ----

{
  const shortGrid = file(80, { grid: new Uint8Array(10), views: [viewTop] }); // the grid's body cut short
  const p = readRhinoPages(shortGrid, false);
  check(p !== null && p.grid === null, "a short grid chunk gives no grid, and the file still reads");
  check(p?.views[0]?.camera !== null && p?.views[0]?.page?.width === 297, "a short grid chunk leaves the views as they were");
}
{
  // a view whose plane body is cut short: the plane is null, the view stays with its camera and page
  const badPlane = viewRecord({ name: "Bad", plane: new Uint8Array(30), viewport: viewportBody({ valid: true, minor: 3, locks: [false, false, false, false, false], target: [0, 0, 0] }), kind: 1, wide: true });
  const p = readRhinoPages(file(80, { views: [badPlane, viewTop] }), false);
  check(p?.views.length === 2 && p.views[0].plane === null, "a short plane leaves that view's plane null");
  check(p?.views[0]?.camera !== null && p?.views[1]?.plane?.name === "Top", "the views around a short plane still read");
}
{
  // a font record whose class data is cut short inside its own chunk: no font from it, the next record still reads
  const p = readRhinoPages(
    file(80, {
      views: [viewTop],
      fonts: [
        fontRecordBytes(0, "Cut", "Cut", 400, false, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", true, 60),
        fontRecordBytes(1, "Arial", "Arial", 400, false, "bbbbbbbb-cccc-dddd-eeee-ffffffffffff", true),
      ],
    }),
    false,
  );
  check(p !== null && p.fonts.length === 1 && p.fonts[0].faceName === "Arial", "a cut font record gives no font and the next one still reads");
}
{
  // garbage and empty input read as no pages at all, and never throw
  check(readRhinoPages(new Uint8Array(0), false) === null, "an empty file reads as null");
  check(readRhinoPages(new TextEncoder().encode("not a 3dm file at all, not a 3dm file ....."), false) === null, "a file without the magic reads as null");
  const noise = new Uint8Array(400);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 37) & 0xff;
  noise.set(new TextEncoder().encode("3D Geometry File Format       80"), 0);
  let threw = false;
  try {
    readRhinoPages(noise, true);
  } catch {
    threw = true;
  }
  check(!threw, "a noisy archive 80 body reads without throwing");
}

// ---- the public files, when RHINO_SAMPLES names them ----

const samples = process.env.RHINO_SAMPLES;
if (samples) {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : n.endsWith(".3dm") ? [p] : [];
    });
  const tally = { files: 0, read: 0, grid: 0, fonts: 0, planes: 0, setups: 0, locks: 0, validCameras: 0, margins: 0, printers: new Map<string, number>(), faces: new Map<string, number>(), showCombos: new Map<string, number>(), archives: new Map<string, number>() };
  for (const f of walk(samples).sort()) {
    tally.files++;
    const b = new Uint8Array(readFileSync(f));
    const arch = Buffer.from(b.subarray(24, 32)).toString().trim();
    tally.archives.set(arch, (tally.archives.get(arch) ?? 0) + 1);
    const p = readRhinoPages(b, false);
    const name = f.slice(samples.length + 1);
    if (!p) {
      console.log(`  ${name}\tarchive ${arch}\tnot read`);
      continue;
    }
    tally.read++;
    if (p.grid) tally.grid++;
    if (p.fonts.length) tally.fonts++;
    for (const font of p.fonts) tally.faces.set(font.faceName, (tally.faces.get(font.faceName) ?? 0) + 1);
    for (const v of [...p.views, ...p.named]) {
      if (v.plane) tally.planes++;
      if (v.setup) {
        tally.setups++;
        if (v.setup.margins.left || v.setup.margins.right || v.setup.margins.top || v.setup.margins.bottom) tally.margins++;
        tally.printers.set(v.setup.printerName, (tally.printers.get(v.setup.printerName) ?? 0) + 1);
      }
      if (v.camera?.locks) {
        tally.locks++;
        const l = v.camera.locks;
        const key = `up ${+l.cameraUp} dir ${+l.cameraDirection} loc ${+l.cameraLocation} lr ${+l.frustumLeftRight} tb ${+l.frustumTopBottom}`;
        tally.showCombos.set(key, (tally.showCombos.get(key) ?? 0) + 1);
      }
      if (v.camera) tally.validCameras++;
    }
    const detail = p.views.length + p.named.length;
    console.log(
      `  ${name}\tarchive ${arch}\tviews ${detail}\tgrid ${p.grid ? `${p.grid.spacing}/${p.grid.snapSpacing} x${p.grid.lineCount} every ${p.grid.thickFrequency}` : "none"}\tfonts ${p.fonts.map((x) => `${x.faceName}${x.italic ? " italic" : ""} ${x.weight}`).join(", ") || "none"}\tlayouts ${p.views.filter((v) => v.page).length}`,
    );
  }
  console.log(`\npublic files: ${tally.files} found, ${tally.read} read`);
  console.log(`  grid defaults in ${tally.grid}; font table in ${tally.fonts} files; views with a plane ${tally.planes}; with page settings ${tally.setups} (margins not all zero in ${tally.margins})`);
  console.log(`  viewport locks read in ${tally.locks} views (of ${tally.validCameras} with a valid camera)`);
  console.log(`  lock and symmetry combinations (up, direction, location, left-right, top-bottom): ${[...tally.showCombos].map(([k, n]) => `${k} x${n}`).join("; ") || "none"}`);
  console.log(`  printers: ${[...tally.printers].map(([k, n]) => `"${k}" x${n}`).join(", ") || "none"}`);
  console.log(`  font faces: ${[...tally.faces].map(([k, n]) => `${k} x${n}`).join(", ") || "none"}`);
  console.log(`  archives: ${[...tally.archives].map(([k, n]) => `${k} x${n}`).join(", ")}`);

  // the known files: the layouts of rhino3dm's layouts.3dm and the V4 example's font table
  const layouts = readRhinoPages(new Uint8Array(readFileSync(join(samples, "rhino3dm-tests", "layouts.3dm"))), false);
  const page = layouts?.views.find((v) => v.kind === "page");
  check(page?.setup?.width === 297 && page.setup.height > 209.9 && page.setup.printerName === "None", "layouts.3dm: its page is 297 by 210 for printer None");
  check(layouts?.grid?.spacing === 1 && layouts.grid.lineCount === 70, "layouts.3dm: grid 1 by 70");
  const example = readRhinoPages(new Uint8Array(readFileSync(join(samples, "V4", "v4_example_file.3dm"))), false);
  check(example?.fonts.some((x) => x.faceName === "Bauhaus 93" && x.italic) === true, "v4_example_file: font table has Bauhaus 93 (italic flag set)");
  check(example?.fonts.some((x) => x.faceName === "Arial CE" && x.weight === 700) === true, "v4_example_file: font table has Arial CE at weight 700");
}

console.log(failures === 0 ? "\nall checks pass" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
