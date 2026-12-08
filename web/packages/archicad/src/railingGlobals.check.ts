// Checks the railing component globals and built-in railing bodies. Run from web/:
//   npx tsx packages/archicad/src/railingGlobals.check.ts
// A synthetic railing (a rail and a post on one segment) is checked first. Then, with PLN_SAMPLES
// set to a folder of Archicad files (skipped when it isn't set; a file that
// is not there is skipped), "07 Hillside House AC27.pla" and "09 Villa Patio AC27.pla" are read: every rail
// and post owned by a railing is counted by kind, built-in or with GDL, and how many got globals or
// a body. Each rail polyline's ends must lie on its railing's nodes within 5 mm, and every built-in
// body must be closed with a positive signed volume.

import { existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Value } from "./gdl/runtime.ts";
import type { PlacedObject } from "./libparts.ts";
import { builtinComponent, onUprightSegment, railingGlobals, railingLine, staleRailProfile } from "./railingGlobals.ts";
import { ARCHICAD_CLASSES, decodeArchicad, type ArchicadRead } from "./read.ts";
import { readObjects } from "./objects.ts";
import type { Point3, Railing } from "./structure.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Faces = number[][][];

/** Signed volume of closed faces (counter-clockwise from outside): the divergence theorem over fanned triangles. */
function signedVolume(faces: Faces): number {
  let v = 0;
  for (const f of faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      const [a, b, c] = [f[0], f[i], f[i + 1]];
      const cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]];
      v += (a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2]) / 6;
    }
  }
  return v;
}

/** Each edge of the faces used once in each direction (a closed surface). */
function isClosed(faces: Faces): boolean {
  const used = new Map<string, number>();
  const key = (p: number[]) => p.map((x) => x.toFixed(7)).join(",");
  for (const f of faces) for (let i = 0; i < f.length; i++) {
    const a = key(f[i]), b = key(f[(i + 1) % f.length]);
    used.set(`${a}>${b}`, (used.get(`${a}>${b}`) ?? 0) + 1);
  }
  for (const k of used.keys()) {
    const [a, b] = k.split(">");
    if (used.get(`${b}>${a}`) !== used.get(k)) return false;
  }
  return true;
}

const rowsOf = (a: Value | undefined): number[][] => {
  if (!a || typeof a !== "object" || a.kind !== "array") return [];
  const out: number[][] = [];
  // A one-dimensional array (cols 0) is one value per row.
  const width = Math.max(a.cols, 1);
  for (let r = 0; r < a.rows; r++) out.push(a.data.slice(r * width, r * width + width).map((x) => x as number));
  return out;
};

// ---- synthetic railing ------------------------------------------------------------------------

const syntheticRailing: Railing = {
  guid: "rail-synth", story: 0, layer: 0, id: "SYN", floor: null,
  placement: { origin: { x: 0, y: 0, z: 1.0 }, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
  nodes: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }],
  segments: ["seg0"],
  parts: { "VBElem::Rail": ["r1"], "VBElem::RailingPost": ["p1"] },
  componentSegment: { r1: 0, p1: 0 },
};
const synthetic = { structure: { railings: [syntheticRailing], curtainWalls: [] } } as unknown as ArchicadRead;
const basePart = { guid: "x", floor: null, layer: 0, id: "", libPart: null, params: [], group: null, database: null, mirrored: false, a: 0, b: 0, height: null, owner: null, angle: 0 };
const synthRail = {
  ...basePart,
  guid: "r1-symb", position: { x: 0, y: 0, z: 0 },
  owner: { kind: "rail", guid: "r1" },
  params: [
    { name: "ac_railWidth", type: "length", code: 0, value: 0.04, dims: null, flags: 0 },
    { name: "ac_railHeight", type: "length", code: 0, value: 0.04, dims: null, flags: 0 },
    { name: "iProfile", type: "integer", code: 0, value: 1, dims: null, flags: 0 },
  ],
} as unknown as PlacedObject;
const synthPost = { ...synthRail, guid: "p1-symb", owner: { kind: "railing post", guid: "p1" }, params: [
  { name: "ac_postWidth", type: "length", code: 0, value: 0.04, dims: null, flags: 0 },
  { name: "ac_postThickness", type: "length", code: 0, value: 0.04, dims: null, flags: 0 },
] } as unknown as PlacedObject;

const g = railingGlobals(synthetic, synthRail);
check(g !== null, "a rail on a segment whose start node is at its origin gets globals");
if (g) {
  const poly = rowsOf(g.get("RAIL_POLYLINE_GEOMETRY"));
  check(poly.length === 2 && Math.abs(poly[1][0] - 2) < 1e-9 && Math.abs(poly[0][0]) < 1e-9, `its polyline runs from node 0 to node 1 (${JSON.stringify(poly)})`);
  check(g.get("RAIL_TYPE") === 3, "a rail's RAIL_TYPE is RAILING_RAIL");
}
const gp = railingGlobals(synthetic, synthPost);
check(gp !== null && rowsOf(gp.get("RAILINGPOST_TOP_COORD"))[2]?.[0] === 1, "a post's top is the railing's height above its base");
{
  // its ends cut square: points straight below its base and above its top, a height off, which a
  // profiled post runs its tube through (zeros left it no path) and a fixing post's plate lies flat by
  const cuts = gp ? rowsOf(gp.get("RAILINGPOST_CUTS")) : [];
  check(JSON.stringify(cuts) === JSON.stringify([[0, 0, -1, 0], [0, 0, 2, 0]]), `a post's ends are a height below its base and above its top (${JSON.stringify(cuts)})`);
}
const bodies = builtinComponent(synthetic, synthRail);
check(bodies !== null && bodies.length === 1, "a built-in rail gets a body");
if (bodies) {
  const f = bodies[0].faces;
  check(isClosed(f), "the rail's body is closed");
  check(Math.abs(signedVolume(f) - 0.04 * 0.04 * 2) < 1e-9, `the rail body's volume is its section times its length (${signedVolume(f).toFixed(7)})`);
}
const postBody = builtinComponent(synthetic, synthPost);
check(postBody !== null && Math.abs(signedVolume(postBody[0].faces) - 0.04 * 0.04 * 1) < 1e-9, "a post's body is its section times the railing's height");

{
  // a rail's virtual points before its start and after its end lie on its own line, a length off
  const cuts = g ? rowsOf(g.get("RAIL_CUTS")) : [];
  check(cuts.length === 2 && Math.abs(cuts[0][0] + 2) < 1e-9 && Math.abs(cuts[1][0] - 4) < 1e-9 && cuts[0][2] === cuts[1][2], `a rail's cuts lie on its line beyond its ends (${JSON.stringify(cuts)})`);
}
{
  // a stair railing: an upright foot (nodes 0 -> 1), then a flight climbing 1.5 m over 3 m (1 -> 2)
  const stair: Railing = {
    ...syntheticRailing, guid: "stair-synth",
    nodes: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0.2 }, { x: 3, y: 0, z: 1.7 }],
    segments: ["s0", "s1"],
    parts: { "VBElem::Rail": ["sr0", "sr1"], "VBElem::RailingPanel": ["sp0"], "VBElem::RailingPost": ["spost"] },
    componentSegment: { sr0: 0, sr1: 1, sp0: 0 },
    nodeParts: { spost: 2 },
  };
  const read = { structure: { railings: [stair], curtainWalls: [] } } as unknown as ArchicadRead;
  const part = (guid: string, kind: string, params: unknown[] = []) => ({ ...basePart, guid: guid + "-symb", position: { x: 0, y: 0, z: 0 }, owner: { kind, guid }, params }) as unknown as PlacedObject;
  const line = railingLine(read, part("sr1", "rail"));
  check(!!line && Math.abs(line(0, 0) - 0.2) < 1e-9 && Math.abs(line(1.5, 0) - 0.95) < 1e-9 && Math.abs(line(3, 0) - 1.7) < 1e-9, "a part on a climbing segment rises with its reference line");
  check(!!line && Math.abs(line(-1, 0) - 0.2) < 1e-9 && Math.abs(line(5, 0) - 1.7) < 1e-9, "past the segment's ends it keeps the nearer node's height");
  const foot = railingLine(read, part("sr0", "rail"));
  check(!!foot && foot(0, 0) === 0, "a part on an upright segment stands at its lower node");
  check(onUprightSegment(read, part("sr0", "rail")) && onUprightSegment(read, part("sp0", "railing panel")) && !onUprightSegment(read, part("sr1", "rail")), "a rail or panel on an upright segment is one Archicad doesn't build; one on the flight is");
  check(!onUprightSegment(read, part("spost", "railing post")), "a post on an upright segment still stands");
  const owned = railingLine(read, part("spost", "railing post"));
  check(!!owned && owned(9, 9) === 1.7, "a node's own part stands at its node's height");
  // a segment raised off its nodes (S-Office's on the floor finish): its parts, and the rail end of the node it ends at
  const raised = { structure: { railings: [{ ...stair, segmentRaises: [0, 0.25] }], curtainWalls: [] } } as unknown as ArchicadRead;
  const up = railingLine(raised, part("sr1", "rail"));
  const upEnd = railingLine(raised, part("spost", "railing post"));
  check(!!up && Math.abs(up(1.5, 0) - 1.2) < 1e-9 && !!upEnd && Math.abs(upEnd(0, 0) - 1.95) < 1e-9 && railingLine(raised, part("sr0", "rail"))!(0, 0) === 0, "a raised segment's parts stand its raise above its nodes; the others don't move");
  const id = (v: number) => [{ name: "ac_railProfileID", type: "integer", code: 0, value: v, dims: null, flags: 0 }];
  check(staleRailProfile(part("sr1", "rail", id(1))) && staleRailProfile(part("sr1", "rail", id(-1))) && !staleRailProfile(part("sr1", "rail", id(46))) && !staleRailProfile(part("sr1", "rail")), "a profiled rail naming profile 1 or none is drawn plainly; one naming its own profile runs its script");
}

// ---- sample files -----------------------------------------------------------------------------

const SAMPLES = process.env.PLN_SAMPLES ?? "";
const FILES = ["07 Hillside House AC27.pla", "09 Villa Patio AC27.pla"];
const OWNER_KINDS = new Set(["rail", "railing post", "railing panel", "rail end"]);
const BUILTIN = /built|embut/i;

/** Plan distance from a point to a segment. */
function distToSeg(p: { x: number; y: number }, a: Point3, b: Point3): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

async function sampleFile(name: string): Promise<void> {
  const path = join(SAMPLES, name);
  if (!existsSync(path)) {
    console.log(`skip ${name}: not in ${SAMPLES}`);
    return;
  }
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  const read = async (off: number, len: number) => {
    const b = Buffer.alloc(len);
    readSync(fd, b, 0, len, off);
    return new Uint8Array(b.buffer, b.byteOffset, len);
  };
  const objects = await readObjects(read, size, ARCHICAD_CLASSES);
  const arch = decodeArchicad(objects);

  type Tally = { parts: number; builtin: number; withGdl: number; segment: number; produced: number; unplaced: number; atOrigin: number; onLine: number; offLine: number };
  const kinds: Record<string, Tally> = {};
  const tally = (kind: string): Tally => (kinds[kind] ??= { parts: 0, builtin: 0, withGdl: 0, segment: 0, produced: 0, unplaced: 0, atOrigin: 0, onLine: 0, offLine: 0 });
  let railEnds = 0, railEndBad = 0, closedBad = 0, volumeBad = 0;
  const world = (p: PlacedObject, x: number, y: number): { x: number; y: number } => ({ x: p.position.x + Math.cos(p.angle) * x - Math.sin(p.angle) * y, y: p.position.y + Math.sin(p.angle) * x + Math.cos(p.angle) * y });
  for (const p of arch.libparts.objects) {
    const kind = p.owner?.kind;
    if (!kind || !OWNER_KINDS.has(kind)) continue;
    const t = tally(kind);
    t.parts++;
    const builtin = BUILTIN.test(p.libPart?.fileName ?? "");
    if (builtin) t.builtin++;
    else t.withGdl++;
    const r = arch.structure.railings.find((x) => x.componentSegment[p.owner!.guid] !== undefined);
    const k = r ? r.componentSegment[p.owner!.guid] : undefined;
    const seg = r && k !== undefined && r.nodes[k] && r.nodes[k + 1] ? { a: r.nodes[k]!, b: r.nodes[k + 1]! } : null;
    if (seg) t.segment++;
    if (Math.hypot(p.position.x, p.position.y) < 1e-9) t.atOrigin++;

    // Globals or body produced?
    const placedPoints: { x: number; y: number }[] = [];
    let made = false;
    if (!builtin && kind === "rail") {
      const g = railingGlobals(arch, p);
      if (g) {
        t.produced++;
        made = true;
        const poly = rowsOf(g.get("RAIL_POLYLINE_GEOMETRY"));
        for (const q of poly) {
          railEnds++;
          const w = world(p, q[0], q[1]);
          placedPoints.push(w);
          const ok = seg !== null && distToSeg(w, seg.a, seg.b) < 0.005;
          if (!ok) railEndBad++;
        }
      }
    } else if (kind === "railing post" && !builtin) {
      if (railingGlobals(arch, p)) {
        t.produced++;
        made = true;
      }
    }
    if (builtin) {
      const bodies = builtinComponent(arch, p);
      if (bodies) {
        t.produced++;
        made = true;
        for (const body of bodies) {
          if (!isClosed(body.faces)) closedBad++;
          if (!(signedVolume(body.faces) > 0)) volumeBad++;
          for (const f of body.faces) for (const v of f) placedPoints.push(world(p, v[0], v[1]));
        }
      }
    }
    if (!made) t.unplaced++;
    // Every placed point of a produced part must lie on its segment's line, between the nodes (5 mm).
    if (seg && placedPoints.length) {
      const dev = Math.max(...placedPoints.map((w) => distToSeg(w, seg.a, seg.b)));
      const section = builtin ? 0.12 : 0.005;
      if (dev <= 0.005 + section) t.onLine++;
      else t.offLine++;
    }
  }
  console.log(`${name}: railing parts by owner kind (segment found through the owner chain; globals or body produced; unplaced; at the origin)`);
  for (const [kind, t] of Object.entries(kinds)) {
    console.log(`  ${kind}: ${t.parts} (built-in ${t.builtin}, with GDL ${t.withGdl}); segment ${t.segment}; produced ${t.produced}; unplaced ${t.unplaced}; stored at origin ${t.atOrigin}; within a segment's line ${t.onLine}, off ${t.offLine}`);
  }
  console.log(`  rail polyline ends: ${railEnds}, off the segment line ${railEndBad}; built-in bodies not closed ${closedBad}, non-positive volume ${volumeBad}`);
  check(railEndBad === 0, `${name}: every rail polyline end lies on its segment's line within 5 mm`);
  check(closedBad === 0 && volumeBad === 0, `${name}: every built-in body is closed with a positive volume`);
}

for (const f of FILES) await sampleFile(f);

if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all passed");
