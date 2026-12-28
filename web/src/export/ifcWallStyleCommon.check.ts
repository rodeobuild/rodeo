// Checks a wall's Pset_WallCommon when the wall has a style (its Reference) and keeps a Pset_WallCommon of its own (from
// an import or a Vectorworks record): one set with both, the wall's own values as they are, and no second set of the same
// name. The style is put on the wall through the document's wall info, as a drawing's own wall style would give it.
// Run from web/:
//   npx tsx src/export/ifcWallStyleCommon.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument, WallInfo } from "@rodeo.build/vwx/types";
import { exportIfc } from "@rodeo.build/ifc/write";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const PLAIN = [{ color: "#b07a5a", thickness: 300 }];
type Case = { name: string; style: string | null; record: Record<string, boolean | string> | null };
const CASES: Case[] = [
  { name: "style and a kept set", style: "Brick 300", record: { LoadBearing: true, IsExternal: true, FireRating: "REI 60" } },
  { name: "style only", style: "Brick 300", record: null },
  { name: "kept set with its own Reference", style: "Brick 300", record: { Reference: "Own", LoadBearing: false } },
  { name: "kept set, no style", style: null, record: { LoadBearing: true } },
];

const s = openVwx(blankDrawing("mm"), "ifc-wall-style-common.vwx");
const layer = s.doc.layers()[0].id;
const ids = CASES.map((_, i) => s.addWall(layer, { x: 0, y: i * 2000 }, { x: 3000, y: i * 2000 }, `plain-wall:300:2700:${encodeURIComponent(JSON.stringify(PLAIN.map((l) => [l.color, l.thickness, 0, 0])))}`));
const FIELDS = [
  { name: "LoadBearing", kind: "boolean" as const, value: false },
  { name: "IsExternal", kind: "boolean" as const, value: false },
  { name: "FireRating", kind: "text" as const, value: "" },
  { name: "Reference", kind: "text" as const, value: "" },
];
const fmt = s.createRecordFormat("Pset_WallCommon", FIELDS);
CASES.forEach((c, i) => {
  if (c.record) s.attachRecords([{ id: ids[i], format: fmt, fields: c.record }]);
});

const real = s.doc;
const doc = new Proxy(real, {
  get(target, key) {
    if (key === "wall") {
      return (id: string): WallInfo | null => {
        const w = target.wall(id);
        const c = CASES[ids.indexOf(id)];
        return w && c ? { ...w, style: c.style } : w;
      };
    }
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

for (const version of ["4", "2x3"] as const) {
  const text = exportIfc(doc, new Set([layer]), `ifc-wall-style-${version}.ifc`, undefined, version);
  const lines = text.split("\n");
  CASES.forEach((c, i) => {
    const wallLines = lines.filter((l) => /^#\d+=IFCWALL(STANDARDCASE)?\(/.test(l));
    const wallId = wallLines[i] ? /^#(\d+)=/.exec(wallLines[i])![1] : "";
    const rels = lines.filter((l) => /IFCRELDEFINESBYPROPERTIES/.test(l) && new RegExp(`\\(#${wallId}\\),#\\d+\\);$`).test(l));
    const setIds = rels.map((l) => /,#(\d+)\);$/.exec(l)![1]);
    const sets = setIds.map((sid) => lines.find((l) => l.startsWith(`#${sid}=IFCPROPERTYSET(`)) ?? "");
    const common = sets.filter((l) => /'Pset_WallCommon'/.test(l));
    check(common.length === 1, `IFC ${version}: ${c.name}: one Pset_WallCommon on the wall (${common.length})`);
    const members = common.length ? [...common[0].matchAll(/#\d+/g)].map((m) => m[0]) : [];
    const valueOf = (name: string): string | null => {
      for (const ref of members) {
        const l = lines.find((x) => x.startsWith(`${ref}=IFCPROPERTYSINGLEVALUE('${name}'`));
        if (l) return l;
      }
      return null;
    };
    if (c.style) {
      const want = c.record && "Reference" in c.record ? "Own" : c.style;
      const ref = valueOf("Reference");
      check(!!ref && new RegExp(`IFC(IDENTIFIER|LABEL)\\('${want}'\\)`).test(ref), `IFC ${version}: ${c.name}: Reference is ${want}`);
    }
    for (const [name, value] of Object.entries(c.record ?? {})) {
      if (name === "Reference") continue;
      const token = typeof value === "boolean" ? `IFCBOOLEAN(.${value ? "T" : "F"}.)` : `IFCLABEL('${value}')`;
      const l = valueOf(name);
      check(!!l && l.includes(token), `IFC ${version}: ${c.name}: ${name} is ${token}`);
    }
  });
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
