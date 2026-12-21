// Checks legacy.ts, the container of Archicad files from before 17. Run from web/:
//   npx tsx packages/archicad/src/legacy.check.ts
// With PLN_OLD set to a folder of such files, each is read too and its sections counted by how they are stored; only
// counts are printed, never the files' contents.

import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isTrialLocked, legacyVersion, readLegacyHead, storedAs } from "./legacy.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

// the version word: 13003 is Archicad 13, 12001 Archicad 12, 6500 Archicad 6.5; a 17+ or foreign file is none
const head = (marker: string, word: number): Uint8Array => {
  const b = new Uint8Array(8);
  b.set(bytes(marker));
  new DataView(b.buffer).setUint32(4, word, true);
  return b;
};
check(legacyVersion(head("mm", 13003)) === 13, "a Mac file of 13003 is Archicad 13");
check(legacyVersion(head("WW", 12001)) === 12, "a Windows file of 12001 is Archicad 12");
check(legacyVersion(head("MM", 6500)) === 6.5, "a PowerPC Mac file of 6500 is Archicad 6.5");
check(legacyVersion(head("WW", 17000)) === null && legacyVersion(head("ROF FDB ", 0)) === null, "17 and later, and other files, are no older file");

check(storedAs(new Uint8Array([0x3e, 0x9a, ...bytes("crypt\x01")])) === "crypt", "a section starting 3e 9a crypt 01 is enciphered");
check(storedAs(new Uint8Array([0x3e, 0x9a, 0x9b, 0x93, ...bytes("zip\x01")])) === "zip", "a section starting 3e 9a .. .. zip 01 is zlib");
check(storedAs(new Uint8Array(bytes("RESU\x02\x00\x00\x00"))) === "plain", "any other section is kept as it is");

// a directory of two sections: a plain USER and an enciphered PLAN
const file = new Uint8Array(0x300);
const put = (o: number, v: number[]) => file.set(v, o);
const word = (o: number, v: number) => new DataView(file.buffer).setUint32(o, v, true);
put(0, bytes("mm"));
word(4, 13003);
put(0x100, bytes("lTlM"));
word(0x104, 2);
put(0x114, bytes("RESU"));
word(0x118, 0x200);
word(0x11c, 0x40);
put(0x124, bytes("NALP"));
word(0x128, 0x240);
word(0x12c, 0x40);
put(0x200, bytes("gBlMRESU"));
put(0x240, bytes("gBlMNALP"));
put(0x250, [0x3e, 0x9a, ...bytes("crypt\x01")]);
const read = async (o: number, n: number) => file.slice(o, o + n);
const h = await readLegacyHead(read);
check(h?.platform === "Mac" && h.version === 13 && h.sections.map((s) => `${s.tag} ${s.stored}`).join(", ") === "USER plain, PLAN crypt", "the directory lists USER kept plain and PLAN enciphered");
check(!!h && isTrialLocked(h), "a file whose PLAN is enciphered is a trial copy's");
file.set(bytes("RESU"), 0x250);
const plain = await readLegacyHead(read);
check(!!plain && !isTrialLocked(plain), "a file whose PLAN is kept plain is not");

const folder = process.env.PLN_OLD?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const names = (await readdir(folder)).filter((n) => /\.(pln|pla|tpl)$/i.test(n)).sort();
  for (const [i, name] of names.entries()) {
    const fh = await open(join(folder, name));
    const size = (await fh.stat()).size;
    const r = async (o: number, n: number): Promise<Uint8Array> => {
      const b = new Uint8Array(Math.max(0, Math.min(n, size - o)));
      await fh.read(b, 0, b.length, o);
      return b;
    };
    const lh = await readLegacyHead(r);
    await fh.close();
    if (!lh) {
      console.log(`     sample ${i + 1}: not a file from before Archicad 17`);
      continue;
    }
    const by: Record<string, number> = {};
    for (const s of lh.sections) by[s.stored] = (by[s.stored] ?? 0) + 1;
    check(lh.sections.length > 0, `sample ${i + 1}: Archicad ${lh.version} (${lh.platform}), ${lh.sections.length} sections (${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(", ")})${isTrialLocked(lh) ? ", a trial copy's" : ""}`);
  }
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exitCode = 1;
