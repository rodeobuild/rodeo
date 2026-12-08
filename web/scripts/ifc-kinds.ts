// Writes web/packages/ifc/src/ifcKinds.ts: for each entity of each IFC schema web-ifc ships (IFC2X3, IFC4,
// IFC4X3), the kind of each attribute, in the schema's order, for the IFC-JSON and IFC-XML readers
// (ifcText.ts). Run from web/:
//   npx tsx scripts/ifc-kinds.ts
// The attribute names and order come from web-ifc's own classes at run time (the same order the
// writer uses), and the kinds from web-ifc's declarations (ifc-schema.d.ts): a `Handle<...>` type is an
// entity reference (the first one named is the declared class), a type ending `Enum` is an
// enumeration, a type alias (a SELECT, which takes a typed value) is `x`, and the others are read through
// the basic types web-ifc builds for each one (an INTEGER type, a REAL type, a BOOLEAN or LOGICAL). A list
// is one `L` per level.
// The generator stops when the declarations and the runtime disagree on an attribute's name or count.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as lib from "web-ifc";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..");
const dts = readFileSync(join(web, "node_modules/web-ifc/ifc-schema.d.ts"), "utf8").split("\n");

// the name of each entity and type, in capitals, as web-ifc's exports give them
const codeOf = new Map<string, number>();
for (const [k, v] of Object.entries(lib)) if (/^IFC[A-Z0-9]+$/.test(k) && typeof v === "number") codeOf.set(k, v);
const T = (lib as unknown as { TypeInitialisers: Record<number, Record<number, (v: number) => { type: number }>> }).TypeInitialisers;
const C = (lib as unknown as { Constructors: Record<number, Record<number, (a: unknown[]) => Record<string, unknown>>> }).Constructors;

// the basic types web-ifc writes inside Handle<...>, and their kinds
const BASIC_HANDLE: Record<string, string> = { boolean: "b", logical: "b", string: "s", number: "n" };

const schemas: [number, string][] = [[1, "IFC2X3"], [2, "IFC4"], [3, "IFC4X3"]];
const out: string[] = [];
const problems: string[] = [];
// the enumerations of all three schemas, by name (IfcSIPrefix and the like do not end in Enum)
const enumerations = new Set<string>();
// the selects, by name, with the declaration they are made of: a type alias, not a class
const selects = new Map<string, string>();

for (const [s, ns] of schemas) {
  // the declarations inside the namespace of this schema
  const start = dts.findIndex((l) => l.startsWith(`export declare namespace ${ns} {`));
  let end = start + 1;
  while (end < dts.length && dts[end] !== "}") end++;
  const names: string[] = [];
  const nameIndex = new Map<string, number>();
  const index = (n: string): string => {
    let i = nameIndex.get(n);
    if (i === undefined) {
      i = names.length;
      names.push(n);
      nameIndex.set(n, i);
    }
    return i.toString(36);
  };
  // each class's own declarations, before its `type` line (the inverse attributes come after it); a class
  // redeclares only the attributes it narrows, so its full list is its parent's with those replaced, then its new ones
  const own = new Map<string, { parent: string; fields: { name: string; type: string }[] }>();
  for (let i = start + 1; i < end; i++) {
    // a SELECT is a type alias: `type IfcValue = IfcMeasureValue | ...`
    const sel = /^    type (\w+) = (.+);$/.exec(dts[i]);
    if (sel) selects.set(sel[1], sel[2]);
  }
  for (let i = start + 1; i < end; i++) {
    // an enumeration is a class of static members with no constructor (a plain class of values has one)
    const en = /^    class (\w+) \{$/.exec(dts[i]);
    if (en) {
      let k = i + 1;
      while (k < end && dts[k] !== "    }") k++;
      const body = dts.slice(i + 1, k);
      if (body.some((l) => l.startsWith("        static ")) && !body.some((l) => l.includes("constructor("))) enumerations.add(en[1]);
    }
    const cls = /^    class (\w+) extends (\w+) \{$/.exec(dts[i]);
    if (!cls) continue;
    const fields: { name: string; type: string }[] = [];
    for (let j = i + 1; j < end && !dts[j].includes("constructor("); j++) {
      if (dts[j] === "        type: number;") break;
      const f = /^        (\w+): (.+);$/.exec(dts[j]);
      if (f) fields.push({ name: f[1], type: f[2] });
    }
    own.set(cls[1], { parent: cls[2], fields });
  }
  const full = (name: string): { name: string; type: string }[] => {
    const c = own.get(name);
    if (!c) return [];
    const inherited = full(c.parent);
    const list = inherited.map((f) => c.fields.find((g) => g.name === f.name) ?? f);
    for (const f of c.fields) if (!list.some((g) => g.name === f.name)) list.push(f);
    return list;
  };
  const entries: string[] = [];
  for (const name of own.keys()) {
    const upper = name.toUpperCase();
    const code = codeOf.get(upper);
    if (code === undefined || !C[s][code]) continue; // a class that is not an entity in this schema
    const fields = full(name);
    const runtime = Object.keys(C[s][code]([])).filter((k) => k !== "expressID" && k !== "type");
    if (runtime.join(",") !== fields.map((f) => f.name).join(",")) {
      problems.push(`${ns} ${name}: declarations and runtime attributes differ`);
      continue;
    }
    const kinds = fields.map(({ type }) => {
      const depth = (type.match(/\[\]/g) ?? []).length + (type.match(/Array</g) ?? []).length;
      const body = type.replace(/\[\]/g, "").replace(/Array</g, "").replace(/>/g, "");
      const handle = /Handle<(\w+)>/.exec(type);
      // a select of entities is a reference too: its first entity names its declared class
      const selectOf = selects.get(/[A-Za-z]\w*/.exec(type.replace(/\[\]|\| null|null/g, ""))?.[0] ?? "");
      const selectHandle = selectOf !== undefined ? /Handle<(\w+)>/.exec(selectOf) : null;
      let base: string;
      // web-ifc declares a plain BOOLEAN, LOGICAL or STRING attribute as a Handle of its basic type
      // (`Handle<boolean> | boolean`), which is a value, not a reference
      const basic = handle ? BASIC_HANDLE[handle[1]] : undefined;
      if (basic) base = basic;
      else if (handle) base = "r" + index(handle[1]);
      else if (selectHandle) base = "r" + index(selectHandle[1]);
      else {
        const word = /[A-Za-z]\w*/.exec(body.replace(/\| null|null/g, ""));
        const w = word ? word[0] : "";
        if (w.endsWith("Enum") || enumerations.has(w)) base = "e";
        else {
          const tc = codeOf.get(w.toUpperCase());
          const init = tc !== undefined ? (T[s] ?? {})[tc] : undefined;
          // a list type's initialiser takes an array, and its kind is left to the writer's own rule
          let kind = -1;
          try {
            kind = init ? init(0).type : -1;
          } catch {
            kind = -1;
          }
          base = selects.has(w) ? "x" : kind === 10 ? "i" : kind === 4 ? "n" : kind === 3 ? "b" : "s";
        }
      }
      return "L".repeat(depth) + base;
    });
    entries.push(`${upper}:${kinds.join(",")}`);
  }
  out.push(`  ${s}: { names: ${JSON.stringify(names.join(" "))}, entities: ${JSON.stringify(entries.join(";"))} },`);
  console.log(`${ns}: ${entries.length} entities, ${names.length} declared classes, ${entries.join(";").length} characters`);
}

if (problems.length) {
  console.error(problems.slice(0, 20).join("\n"));
  process.exit(1);
}

const source = `// The attribute kinds of every entity in the IFC schemas web-ifc ships, for the IFC-JSON and IFC-XML
// readers (ifcText.ts). Generated by web/scripts/ifc-kinds.ts from web-ifc's ifc-schema.d.ts (2026-12-08);
// do not edit by hand. Each entity is NAME:kinds, its kinds in the schema's attribute order, comma-separated:
// e an enumeration, i an INTEGER, n a REAL (or NUMBER), b a BOOLEAN or LOGICAL, s any other basic value,
// rX an entity reference whose declared class is names[X] (base 36), and one L before a kind per list level.
// Entities are separated by ";". Names are in capitals.
export const IFC_KINDS: Record<1 | 2 | 3, { names: string; entities: string }> = {
${out.join("\n")}
};
`;
writeFileSync(join(web, "packages/ifc/src/ifcKinds.ts"), source);
console.log(`wrote packages/ifc/src/ifcKinds.ts, ${source.length} characters`);
