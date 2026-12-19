// Checks the tool groups under Node. Run from web/:
//   npx tsx src/app/toolShelf.check.ts
// Every tool of the Basic palette and the tool sets (toolbar.ts) is in one part of one group, no
// tool is in two, every id a group names is a tool, and each group's columns suit its length.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SHELF, SLOT_GROUPS, groupOf, groupTools, twinOf } from "./toolShelf.ts";
import type { ToolId } from "./state.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the palettes' tools, read from the source: toolbar.ts needs a page to load
const source = readFileSync(resolve(import.meta.dirname, "toolbar.ts"), "utf8");
const palettes = source.slice(source.indexOf("const BASIC"), source.indexOf("const SET_KEY"));
const labels = new Map<string, string>([...palettes.matchAll(/\{ id: "(\w+)", label: "([^"]+)"/g)].map((m) => [m[1], m[2]]));
const known = new Set(labels.keys());

const filed = SHELF.flatMap(groupTools);
const twice = filed.filter((id, i) => filed.indexOf(id) !== i);
check(twice.length === 0, `no tool is filed twice${twice.length ? `: ${twice.join(", ")}` : ""}`);
const unknown = filed.filter((id) => !known.has(id));
check(unknown.length === 0, `every filed id is a tool${unknown.length ? `: ${unknown.join(", ")}` : ""}`);
const missing = [...known].filter((id) => !filed.includes(id as ToolId));
check(missing.length === 0, `every tool is filed (${known.size} tools)${missing.length ? `: ${missing.join(", ")} left out` : ""}`);
check(groupOf("wall")?.id === "building" && groupOf("line")?.id === "draw", "a tool's group is found");
check(SLOT_GROUPS.length === 10 && SLOT_GROUPS.every((g) => g.slot), "ten groups have a slot in the top bar");
check(new Set(SHELF.map((g) => g.id)).size === SHELF.length, "group ids are unique");

// a part of more than 26 tools is a long scroll: split it
const long = SHELF.flatMap((g) => g.parts.filter((p) => p.tools.length > 26).map((p) => `${g.label} › ${p.title} (${p.tools.length})`));
check(long.length === 0, `no part is too long to scan${long.length ? `: ${long.join(", ")}` : ""}`);

// 3D twins pair up by name
const label = (id: ToolId): string => labels.get(id) ?? id;
const machine = SHELF.find((g) => g.id === "machine")!;
const gears = machine.parts[0];
check(twinOf("spurgear", gears, label) === "spurgear3d", "Spur Gear pairs with Spur Gear - 3D");
const springs = machine.parts.find((p) => p.title === "Springs")!;
check(twinOf("extspringfront", springs, label) === undefined, "a tool with no twin of its name has none");

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
