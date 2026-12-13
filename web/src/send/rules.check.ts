// Checks for the send rules (rules.ts): the extension list is the converter's read list, the look chips are
// View › Work Like's looks, and the name and token rules hold. Run from web/: npx tsx src/send/rules.check.ts
// The look names are read from looks.ts as text, since that module is the editor's and needs the DOM to load.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FORMATS } from "../convert/formats.ts";
import { extensionOf, isLookId, NOT_SENT, SEND_EXTENSIONS, SEND_LOOKS, SEND_TOKEN, sendable } from "./rules.ts";

let failures = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}\n     ${e instanceof Error ? e.message : String(e)}`);
  }
}

check("SEND_EXTENSIONS is exactly the converter's read extensions but NOT_SENT's (no more, no fewer)", () => {
  const read = [...new Set(FORMATS.flatMap((f) => f.readExtensions))].filter((e) => !NOT_SENT.includes(e)).sort();
  const mine = [...SEND_EXTENSIONS].sort();
  // blend1, blend2... are Blender backups read as Blender: a send takes the plain .blend only
  assert.deepEqual(mine.filter((e) => !read.includes(e)), [], "extensions Rodeo does not read");
  assert.deepEqual(read.filter((e) => !mine.includes(e)), [], "extensions Rodeo reads but a send refuses");
});

check("the look chips are the Work Like looks, in their order (looks.ts LOOKS)", () => {
  const source = readFileSync(join(import.meta.dirname, "../app/looks/looks.ts"), "utf8");
  // the LOOKS table only: the block from its declaration to its closing bracket
  const table = source.slice(source.indexOf("export const LOOKS"), source.indexOf("\n];", source.indexOf("export const LOOKS")));
  const looks = [...table.matchAll(/id: "([a-z]+)",\s*name: "([A-Za-z]+)"/g)].map((m) => ({ id: m[1], name: m[2] }));
  assert.equal(looks.length, 9, `found ${looks.length} looks in looks.ts`);
  assert.deepEqual([...SEND_LOOKS], looks);
});

check("sendable: the kinds Rodeo opens, in any case, and not the rest", () => {
  assert.equal(sendable("House.DWG"), true);
  assert.equal(sendable("plan.pdf"), false, "a PDF is not sent: NOT_SENT");
  assert.equal(sendable("logo.svg"), false);
  assert.equal(sendable("archive.zip"), false);
  assert.equal(sendable("noextension"), false);
  assert.equal(sendable(".dwg"), true, "a dotfile named for its kind counts as that kind");
});

check("extensionOf: lower case, after the last dot, '' without one", () => {
  assert.equal(extensionOf("a.b.DXF"), "dxf");
  assert.equal(extensionOf("plain"), "");
});

check("SEND_TOKEN: 22 to 64 URL-safe characters", () => {
  assert.ok(SEND_TOKEN.test("a".repeat(22)));
  assert.ok(!SEND_TOKEN.test("a".repeat(21)));
  assert.ok(!SEND_TOKEN.test("a/".padEnd(30, "a")));
});

check("isLookId knows the nine looks and no other", () => {
  assert.ok(isLookId("rhino"));
  assert.ok(!isLookId("notalook"));
});

console.log(failures === 0 ? "\nsend rules checks passed" : `\n${failures} send rules check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
