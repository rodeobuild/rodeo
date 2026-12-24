// npx tsx src/app/disciplines.check.ts: the tool column's kinds of work hold together: every tool is
// one the All Tools browser files, none is in one kind of work twice, and each starts with tools of its own.
import assert from "node:assert/strict";
import { DISCIPLINES, disciplineOf, isCommand, PLAIN_NAME, workOf } from "./disciplines.ts";
import { SHELF } from "./toolShelf.ts";

const filed = new Set(SHELF.flatMap((g) => g.parts.flatMap((p) => [...p.tools])));
assert.ok(filed.size > 300, "the shelf's tools were read");
const ids = new Set<string>();
for (const d of DISCIPLINES) {
  assert.ok(!ids.has(d.id), `${d.id} is there twice`);
  ids.add(d.id);
  assert.equal(disciplineOf(d.id), d);
  const seen = new Set<string>();
  const runs = new Set<string>();
  let rows = 0;
  for (const part of d.parts) {
    assert.ok(part.length > 0, `${d.id} has an empty part`);
    for (const item of part) {
      rows++;
      if (isCommand(item)) {
        assert.ok(!runs.has(item.run), `${d.id}: ${item.run} twice`);
        runs.add(item.run);
        continue;
      }
      for (const t of item.tools) {
        assert.ok(filed.has(t), `${d.id}: ${t} is no tool`);
        assert.ok(!seen.has(t), `${d.id}: ${t} twice`);
        seen.add(t);
      }
    }
  }
  // what fits a laptop's window without scrolling
  assert.ok(rows <= 20, `${d.id} has ${rows} rows`);
  for (const t of d.start) assert.ok(seen.has(t), `${d.id} starts with ${t}, which its column hasn't got`);
}
assert.equal(disciplineOf(null), DISCIPLINES[0]);
for (const [t, name] of Object.entries(PLAIN_NAME)) {
  assert.ok(filed.has(t as never), `${t} is no tool`);
  assert.ok(name.length <= 18, `${name} is too long for a row`);
}
const of = (type: string, plugin: string | undefined, n: number) => Array.from({ length: n }, () => ({ type, plugin }));
assert.equal(workOf(of("plug-in-object", "Rodeo Instrument", 16)), "theatre");
assert.equal(workOf([...of("wall", undefined, 16), ...of("plug-in-object", "Rodeo Plant", 4), ...of("extrude", undefined, 40)]), "architecture");
assert.equal(workOf(of("extrude", undefined, 5)), "model");
assert.equal(workOf(of("plug-in-object", "Existing Tree", 9)), "site");
assert.equal(workOf(of("plug-in-object", "Rodeo Instrument", 2)), null);
assert.equal(workOf(of("line", undefined, 900)), null);
console.log(`disciplines: ok (${DISCIPLINES.length} kinds of work)`);
