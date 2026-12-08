// Checks the animation.cfg colour table reader under Node. Run from web/:
//   npx tsx packages/allplan/src/allplanColours.check.ts
// The files are built here, in memory, as the format's §10.3 lays them out: a version field, then
// per entry a name `*N` in UTF-16 with its byte length before it, a gap of 2 or 4 bytes, the u32 N
// and R, G, B. Nothing is read from disk, so this proves the parser on the layout it was written
// from, not on a real Allplan project folder (none is in the sweep yet).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readColourTable } from "./allplanColours.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** An animation.cfg with the given entries and gap (2 or 4 bytes between the name and the number). */
function cfg(version: number, gap: number, entries: Array<[number, [number, number, number]]>): Uint8Array {
  const out: number[] = [0x01, 0x00, version & 0xff, version >> 8, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11];
  for (const [n, rgb] of entries) {
    const name = [...`*${n}`].flatMap((c) => [c.charCodeAt(0), 0]);
    out.push(name.length & 0xff, name.length >> 8, ...name);
    for (let i = 0; i < gap; i++) out.push(0);
    out.push(n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff, ...rgb, 0x40, 0x00, 0x00);
  }
  return Uint8Array.from(out);
}

const near = (a: [number, number, number] | undefined, b: [number, number, number]): boolean =>
  !!a && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

// Both gaps read: the file's own gap wins by matching count.
for (const gap of [2, 4]) {
  const t = readColourTable(cfg(2, gap, [[1, [255, 255, 255]], [21, [73, 73, 73]], [130, [10, 200, 30]]]));
  check(t.size === 3, `gap ${gap}: three colours read`);
  check(near(t.get(1), [255, 255, 255]), `gap ${gap}: colour 1 is white`);
  check(near(t.get(21), [73, 73, 73]), `gap ${gap}: colour 21 is grey 73`);
  check(near(t.get(130), [10, 200, 30]), `gap ${gap}: colour 130 is green`);
  check(!t.has(0), `gap ${gap}: colour 0 is not in the table`);
}

// Two-digit and longer numbers: the name length, not the digits, bounds the entry.
{
  const t = readColourTable(cfg(3, 2, [[1234, [1, 2, 3]]]));
  check(near(t.get(1234), [1, 2, 3]), "a four-digit number reads");
}

// The first entry for a number wins when a file repeats it.
{
  const t = readColourTable(cfg(2, 2, [[5, [1, 1, 1]], [5, [9, 9, 9]]]));
  check(near(t.get(5), [1, 1, 1]), "a repeated number keeps its first colour");
}

// Hostile or cut input never throws and gives what it can.
{
  const whole = cfg(2, 2, [[1, [255, 255, 255]], [2, [0, 0, 0]]]);
  let threw = false;
  for (let cut = 0; cut <= whole.length; cut++) {
    try {
      readColourTable(whole.slice(0, cut));
    } catch {
      threw = true;
      break;
    }
  }
  check(!threw, "every truncation of the file is read without throwing");
  // Cutting the last 6 bytes takes the last entry's colour as well as its trailer: it isn't read.
  const t = readColourTable(whole.slice(0, whole.length - 6));
  check(t.has(1) && !t.has(2), "a file cut inside the last entry keeps the entries before it");
  let garbage = 0x5eed;
  const noise = new Uint8Array(20000);
  for (let i = 0; i < noise.length; i++) {
    garbage = (garbage * 1103515245 + 12345) >>> 0;
    noise[i] = garbage >>> 24;
  }
  let noiseThrew = false;
  try {
    readColourTable(noise);
  } catch {
    noiseThrew = true;
  }
  check(!noiseThrew, "random bytes give a table, not an exception");
}

// An empty file gives an empty table.
check(readColourTable(new Uint8Array(0)).size === 0, "an empty file has no colours");

// the real project folder's animation.cfg, when ALLPLAN_SAMPLES names the folder (the .tprj one): its table is counted, never printed
const samples = process.env.ALLPLAN_SAMPLES;
if (samples) {
  const cfg = readdirSync(samples).find((f) => f.toLowerCase() === "animation.cfg");
  if (!cfg) {
    check(false, "the folder has an animation.cfg");
  } else {
    const bytes = new Uint8Array(readFileSync(join(samples, cfg)));
    const table = readColourTable(bytes);
    const keys = [...table.keys()].sort((a, b) => a - b);
    const complete = keys.length === 256 && keys.every((k, i) => k === i);
    check(table.size > 0, `animation.cfg (${bytes.length} bytes): ${table.size} colours read`);
    check(complete, `animation.cfg: the colours are numbered 0 to 255, every one read (${keys.length} read)`);
    check(keys.every((k) => table.get(k)!.every((c) => c >= 0 && c <= 255)), "every colour is three bytes of RGB");
  }
}

console.log(failures ? `${failures} check(s) failed` : "all allplanColours checks passed");
process.exit(failures ? 1 : 0);
