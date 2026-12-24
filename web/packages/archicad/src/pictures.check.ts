// Checks the placed pictures' reader (pictures.ts) on made-up records of each generation: the header and the box where that
// generation keeps them, the owner, the image and its size, a box a metre to a pixel, and those that are refused and counted.
// Its Rust twin is compared on whole projects (archicadBuildingFileRoute.check.ts).
// Run from web/: npx tsx packages/archicad/src/pictures.check.ts

import { DATABASE_CLASSES, DRAFTING_LINKS } from "./drafting.ts";
import type { ArchicadObject } from "./objects.ts";
import { PICTURE_CLASS, PICTURE_DATA_CLASS, readPictures } from "./pictures.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Gen = 25 | 27 | 29;
const hexBytes = (guid: string): number[] => guid.match(/../g)!.map((b) => parseInt(b, 16));
const u32le = (v: number): number[] => [0, 8, 16, 24].map((s) => (v >>> s) & 255);
const f64le = (v: number): number[] => [...new Uint8Array(new Float64Array([v]).buffer)];
let serial = 1;
const newGuid = (): string => `${(serial++).toString(16).padStart(8, "0")}5eed0000aaaa0000bbbb0000`;

/** The version chain of each generation, as Archicad writes it before the class's GUID. */
const CHAINS: Record<Gen, number[]> = {
  25: [0x10, 0, 1, 0, 7, 0, 4, 0, 0x82, 0, 3, 0, 0, 1],
  27: [0x10, 0, 1, 0, 9, 0, 0x82, 0, 3, 0, 0, 1],
  29: [0x11, 0, 1, 0, 9, 0, 0x83, 0, 3, 0, 0, 1],
};

/** A placed picture: its header (order 5, layer 14, story 0, sequence 4242), its box and its links to an owner and an image. */
function placed(gen: Gen, box: readonly number[], owner: string, data: string): ArchicadObject {
  const cls = hexBytes(PICTURE_CLASS);
  const head = gen === 29 ? 24 : 0;
  const body = new Array<number>(head + 120).fill(0);
  const put = (at: number, bytes: number[]): void => bytes.forEach((b, i) => (body[head + at + i] = b));
  put(0, [5]);
  put(3, u32le(14));
  put(gen === 25 ? 0x1b : 0x11, u32le(4242));
  put(gen === 25 ? 39 : 29, box.flatMap(f64le));
  const links = [[DRAFTING_LINKS.owner, owner], [newGuid(), data]].flatMap(([kind, target]) => [0x11, ...hexBytes(kind!), ...hexBytes(target!)]);
  const d = [...cls, 2, 0, 0, ...u32le(7), ...u32le(0), ...u32le(9), ...u32le(0), ...u32le(0), ...CHAINS[gen], ...cls, 2, 0, 1, 0, 1, 0, ...body];
  d.splice(35, 4, ...u32le(d.length - 39));
  return { guid: newGuid(), data: Uint8Array.from([...d, ...u32le(links.length + 3), 1, 0, ...links, 0]) } as ArchicadObject;
}

/** The start and the end of a PNG of w by h, 48 bytes into its record. */
function image(w: number, h: number): ArchicadObject {
  const be = (v: number): number[] => u32le(v).reverse();
  const png = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...be(13), 0x49, 0x48, 0x44, 0x52, ...be(w), ...be(h), 8, 2, 0, 0, 0, ...be(0), ...be(0), 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  return { guid: newGuid(), data: Uint8Array.from([...hexBytes(PICTURE_DATA_CLASS), ...new Array<number>(28).fill(0), ...u32le(png.length), ...png, 1, 2, 3]) } as ArchicadObject;
}

const [SHEETS] = [...DATABASE_CLASSES].find(([, kind]) => kind === "worksheet")!;
const sheet: ArchicadObject = { guid: newGuid(), data: new Uint8Array(64) } as ArchicadObject;
const logo = image(400, 300);
const read = (...list: ArchicadObject[]) => readPictures(new Map([[PICTURE_CLASS, list], [PICTURE_DATA_CLASS, [logo]], [SHEETS, [sheet]]]));

for (const gen of [25, 27, 29] as const) {
  const { placed: [p], problems } = read(placed(gen, [1, 2, 5, 5], sheet.guid, logo.guid));
  check(problems === 0 && p?.x0 === 1 && p.y0 === 2 && p.x1 === 5 && p.y1 === 5, `the ${gen} chain: the box (${p ? [p.x0, p.y0, p.x1, p.y1] : "none"})`);
  check(p?.order === 5 && p.layer === 14 && p.sequence === 4242, `the ${gen} chain: the header (${p?.order}, ${p?.layer}, ${p?.sequence})`);
  check(p?.owner === sheet.guid && p.ownerKind === "worksheet" && p.image?.mime === "image/png" && p.image.width === 400 && p.image.height === 300, `the ${gen} chain: on its worksheet, with its image`);
}
{
  const { placed: got, problems } = read(placed(27, [0, 0, 1695, 942], sheet.guid, logo.guid));
  check(problems === 0 && got[0]?.x1 === 1695, "a picture over a kilometre wide is placed");
}
{
  const { placed: got, problems } = read(placed(29, [0, 0, 1e6, 1], sheet.guid, logo.guid), placed(29, [3, 0, 1, 1], sheet.guid, logo.guid), placed(29, [NaN, 0, 1, 1], sheet.guid, logo.guid));
  check(got.length === 0 && problems === 3, `a box out of all bounds, inside out or not a number is counted (${problems})`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
