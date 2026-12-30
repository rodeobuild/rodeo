// Checks a layout's page (pagesOf in drafting.ts, pages_of in ../rust/src/drafting.rs). Run from web/:
//   npx tsx packages/archicad/src/layoutPages.check.ts
// Made-up master layouts lead to their page's size by the four records after them; a layout has its master's page; a chain cut
// short, a size no sheet has and a layout with no master have none; and archicad.wasm reads the same.

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { readDrafting, readDraftingTs, SHEET_CLASS } from "./drafting.ts";
import type { ArchicadObject } from "./objects.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const LAYOUT = "3cafac32b8269345926cf81a205550ba";
const MASTER = "dd231e04ca9f534a96338865f82a3a40";
const CHAIN = ["5111de930adce64fb39454d7430988b5", "aace92200d502045b62a63403a643735", "f2ee769dcfa7b243b09b6d83d9607baa", "77c780f02e1ddf4091b4c6169b14e516"];
const guid = (n: number): string => n.toString(16).padStart(32, "a");
const objects = new Map<string, ArchicadObject[]>();
/** An object of `cls` that names `names`, with two f64s at 94 where given. */
function put(cls: string, id: number, names: readonly number[], size?: readonly [number, number]): void {
  const data = Buffer.alloc(size ? 326 : 263);
  Buffer.from(cls, "hex").copy(data, 0);
  names.forEach((n, i) => Buffer.from(guid(n), "hex").copy(data, 147 + 33 * i));
  size?.forEach((v, i) => data.writeDoubleLE(v, 94 + 8 * i));
  objects.set(cls, [...(objects.get(cls) ?? []), { guid: guid(id), data: new Uint8Array(data) } as ArchicadObject]);
}
/** A master layout `id` whose records are id+1 to id+4, the last of them its page. */
function master(id: number, size: readonly [number, number] | null): void {
  put(MASTER, id, [id + 1]);
  put(CHAIN[0], id + 1, [id + 2]);
  put(CHAIN[1], id + 2, [id + 3]);
  // the third names the second again, as the files' do, and its page
  put(CHAIN[2], id + 3, size ? [id + 4, id + 2] : [id + 2]);
  if (size) put(CHAIN[3], id + 4, [], size);
}
const layout = (id: number, of: number | null): void => {
  put(LAYOUT, id, []);
  put(SHEET_CLASS, id + 1, of === null ? [id] : [of, id]);
};
master(100, [0.594, 0.42]);
master(200, [1.2409000000000001, 0.42]);
master(300, null);
master(400, [0, 0.297]);
master(500, [Number.NaN, 0.297]);
layout(600, 100);
layout(610, 200);
layout(620, 300);
layout(630, null);
layout(640, 400);

const ts = readDraftingTs(objects);
const page = (n: number): string => JSON.stringify(ts.pages!.get(guid(n)) ?? null);
check(page(100) === '{"width":594,"height":420}', `a master layout's page is read in millimetres (${page(100)})`);
check(page(600) === page(100) && page(610) === '{"width":1240.9,"height":420}', `a layout has its master's (${page(600)}, ${page(610)})`);
check(ts.pages!.size === 4, `a chain cut short, a side of 0 or NaN and a layout with no master have none (${ts.pages!.size} pages)`);

await wasm.use(readFileSync(new URL("../archicad.wasm", import.meta.url)));
const difference = differ(readDrafting(objects).pages, ts.pages);
check(wasm.inUse() && !difference, `archicad.wasm reads the same${difference ? `: ${difference}` : ""}`);
if (failures) process.exit(1);
