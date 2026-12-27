// Checks what a report on an Archicad file carries (fileFacts.ts), under Node. Run from web/:
//   npx tsx packages/archicad/src/fileFacts.check.ts
// A file built here, laid out as Archicad lays one out, holds two walls (one of them in a compressed group), a line, and three
// objects of a class no reader names: each is counted, the version it was saved with is given, and nothing of the objects' own
// bytes (a text among them) is in the answer. The same file cut off in its last block is found to be short, by either walk.

import { archicadFacts, bytesMissing } from "./fileFacts.ts";
import { readObjects } from "./objects.ts";
import { PLAN_META_CLASS } from "./pln.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const le32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const fromHex = (s: string): number[] => s.match(/../g)!.map((x) => parseInt(x, 16));
const pad16 = (b: number[]): number[] => [...b, ...new Array<number>((16 - (b.length % 16)) % 16).fill(0)];
let serial = 0;
/** An allocation holding `payload` as it is: "BL", its size in 16-byte units, a tag, how it is stored, its GUID, its length. */
const allocation = (payload: number[]): number[] => {
  const b = pad16([0x42, 0x4c, 0, 0, 0, 0, 0x30, 0, 1, 0xb3, 0x80, ...new Array<number>(16).fill(++serial), ...le32(payload.length), ...payload]);
  b.splice(2, 4, ...le32(b.length / 16));
  return b;
};
/** A compressed group of one chunk stored as it is. */
const group = (blocks: number[]): number[] => pad16([...fromHex("79a8a99645b44af3983833c33a061b06"), ...le32(blocks.length), 0, 0, 0, 0, ...le32(1), 0, 0, 0, 0, ...le32(blocks.length + 9), 0x46, ...le32(blocks.length + 9), ...le32(blocks.length), ...blocks]);

const WALL = "8245654faf33524eabfcc35d46765ec4";
const LINE = "737dfebd781cca4a809b1b25747e3126";
const UNKNOWN = "c0ffee00112233445566778899aabbcc";
const secret = [..."Smith House"].flatMap((c) => [c.charCodeAt(0), 0]);
const object = (cls: string, rest: number[] = secret): number[] => allocation([...fromHex(cls), ...new Array<number>(23).fill(0), ...rest]);
// the plan's meta information: the version saved with at 60 and started in at 52, times 1000 (pln.ts)
const meta = object(PLAN_META_CLASS, [...new Array<number>(9).fill(0), ...le32(27000), ...le32(25000), ...le32(1.6e9), ...le32(27000), ...le32(1.7e9), 0, 0]);
const whole = Uint8Array.from([..."ROF FDB "].map((c) => c.charCodeAt(0)).concat(new Array<number>(24).fill(0), meta, object(WALL), group([...object(WALL), ...object(LINE)]), object(UNKNOWN), object(UNKNOWN), object(UNKNOWN)));
const reader = (b: Uint8Array) => async (o: number, n: number): Promise<Uint8Array> => b.slice(o, o + n);

const facts = await archicadFacts(reader(whole), whole.length);
check(facts.archicad === 27, `the version it was saved with (${facts.archicad})`);
check(facts.objects === 7 && facts.classes === 4 && facts.classesRead === 3 && facts.groups === 1, `its objects and classes (${JSON.stringify(facts)})`);
check(facts.elements === "walls 2, lines 1", `its elements by kind, a compressed group's too (${facts.elements})`);
check(facts.unread === "c0ffee00 3", `the classes no reader names, by their first digits (${facts.unread})`);
check(facts.missingBytes === undefined && bytesMissing(whole) === 0, "a whole file is not short");
check(!/Smith|house/i.test(JSON.stringify(facts)), "nothing of the objects' own bytes is in it");

const cut = whole.slice(0, whole.length - 48);
const short = await archicadFacts(reader(cut), cut.length);
let walked = -1;
await readObjects(reader(cut), cut.length, null, undefined, (n) => (walked = n));
check(short.missingBytes === 48 && bytesMissing(cut) === 48 && walked === 48, `a file cut off in its last block is 48 bytes short by each walk (${short.missingBytes}, ${bytesMissing(cut)}, ${walked})`);

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
if (failures) process.exit(1);
