// Model.rebuild finds the tree again after the records changed: by splices, and by walking the lists when it is told
// nothing. Seeded random edits of public drawings' records (subtrees taken out, moved, replaced by copies, put in, several
// at once), each checked against a Model made afresh of the same records: every record's place, holder and children, the
// layers and the symbols. A record that stays in the drawing must also keep its Rec, moved or not. Run from web/:
//   npx tsx packages/vwx/src/rebuildWalk.check.ts        (ROUNDS=n edits a drawing, default 150)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Model } from "./model.ts";
import type { Rec } from "./records.ts";

let seed = 5;
const random = (n: number): number => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % n;
};
let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else if (++failed <= 20) console.log(`FAIL ${what}`);
}

/** Where the tree differs from one made afresh of the same records, or null. */
function differs(m: Model, fresh: Model): string | null {
  const [a, b] = [m.recs, fresh.recs];
  if (a.length !== b.length) return `${a.length} records against ${b.length}`;
  for (let i = 0; i < a.length; i++) {
    const [r, f] = [a[i]!, b[i]!];
    if (r.data !== f.data) return `record ${i} is another`;
    if (r.index !== i) return `record ${i} says it is at ${r.index}`;
    if ((r.parent?.index ?? -1) !== (f.parent?.index ?? -1)) return `record ${i} hangs in ${r.parent?.index}, not ${f.parent?.index}`;
    if (r.children.length !== f.children.length || r.children.some((c, k) => c.index !== f.children[k]!.index)) return `record ${i} holds other records`;
  }
  const at = (l: readonly Rec[]): string => l.map((r) => r.index).join();
  if (at(m.roots) !== at(fresh.roots)) return "other top-level records";
  if (at(m.layerRecs) !== at(fresh.layerRecs)) return "other layers";
  return null;
}

/** The last record of the subtree at `r`, as an edit cuts it: with its list's terminator. */
const endOf = (r: Rec): number => (r.children.length ? endOf(r.children.at(-1)!) : r.index);

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
const rounds = Number(process.env.ROUNDS ?? 150);
// four small drawings and three of more than a thousand records
const left = { small: 4, big: 3 };
let drawings = 0;
for (const file of walk(SAMPLES)) {
  if (statSync(file).size > 12e6 || !(left.small || left.big)) continue;
  let m: Model;
  try {
    m = new Model(new Uint8Array(readFileSync(file)), "sample.vwx");
  } catch {
    continue;
  }
  if (m.recs.length > 20000 || !left[m.recs.length > 1000 ? "big" : "small"] || !m.layerRecs.some((l) => l.children.length > 5)) continue;
  left[m.recs.length > 1000 ? "big" : "small"]--;
  drawings++;
  let bad = 0;
  for (let round = 0; round < rounds && bad < 3; round++) {
    const recs = m.recs;
    const kids = m.layerRecs.flatMap((l) => l.children.slice(0, -1)).filter((r) => r.type !== 0);
    if (kids.length < 4) break;
    // one to three subtrees, apart and in order, each taken out, copied over itself, or moved into another's place
    const picks = [...new Set(Array.from({ length: 1 + random(3) }, () => random(kids.length)))].sort((a, b) => a - b).map((k) => ({ s: kids[k]!.index, e: endOf(kids[k]!) + 1 }));
    const blocks = picks.map(({ s, e }) => recs.slice(s, e).map((r) => r.data));
    const how = random(4);
    const add = blocks.map((b, k) =>
      how === 0 ? [] : how === 1 ? b.map((d) => d.slice()) : how === 2 ? blocks[(k + 1) % blocks.length]! : k === 0 && blocks.length > 1 ? [...blocks.at(-1)!, ...b] : k === blocks.length - 1 && blocks.length > 1 ? [] : [...b.map((d) => d.slice()), ...b],
    );
    const splices = picks.map(({ s, e }, k) => ({ start: s, del: e - s, add: add[k]!.length }));
    const datas: Uint8Array[] = [];
    let at = 0;
    picks.forEach(({ s, e }, k) => {
      for (; at < s; at++) datas.push(recs[at]!.data);
      datas.push(...add[k]!);
      at = e;
    });
    for (; at < recs.length; at++) datas.push(recs[at]!.data);
    const was = new Map(recs.map((r) => [r.data, r]));
    const told = random(2) === 0;
    m.datas = datas;
    if (told) m.rebuild(splices);
    else m.rebuild();
    const fresh = new Model(m.toBytes(), "sample.vwx");
    // the same bytes, not the file's own copies of them
    fresh.datas = datas;
    fresh.rebuild();
    const d = differs(m, fresh);
    const lost = m.recs.filter((r) => was.has(r.data) && was.get(r.data) !== r).length;
    const what = `${file.split("/").pop()}, round ${round}, edit ${how} of ${picks.length}, ${told ? "with" : "without"} its splices`;
    check(d === null, `${what}: ${d}`);
    check(lost === 0, `${what}: ${lost} records that stayed have another Rec`);
    if (d || lost) bad++;
  }
  console.log(`${file.split("/").pop()}: ${m.recs.length} records after the edits`);
}
check(drawings > 0, "at least one public drawing was edited");
console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
