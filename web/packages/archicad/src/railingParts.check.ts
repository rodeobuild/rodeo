// Checks the railing part bodies on a synthetic railing (no sample file needed). Run from web/:
//   npx tsx packages/archicad/src/railingParts.check.ts
// A railing of two segments (nodes (0,0), (2,0), (2,1)) carries a rail, a post, a panel on segment 0 and
// a connection by node (2,0). Each body must be closed, face outward (positive volume), have the expected
// volume and top at RAIL_HEIGHT; a rail end with no node by it draws nothing.

import type { Body } from "./gdl/runtime.ts";
import type { PlacedObject } from "./libparts.ts";
import { RAIL_HEIGHT } from "./railingGlobals.ts";
import { railingPartBodies, FINISH_THICKNESS } from "./railingParts.ts";
import type { ArchicadRead } from "./read.ts";
import type { Railing } from "./structure.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];

/** Signed volume of closed faces (counter-clockwise from outside): the divergence theorem over fanned triangles. */
function signedVolume(bodies: readonly Body[]): number {
  let v = 0;
  for (const b of bodies) for (const f of b.faces) {
    const pts = f.pts as V3[];
    for (let i = 1; i + 1 < pts.length; i++) {
      const [a, b2, c] = [pts[0], pts[i], pts[i + 1]];
      const cr = [b2[1] * c[2] - b2[2] * c[1], b2[2] * c[0] - b2[0] * c[2], b2[0] * c[1] - b2[1] * c[0]];
      v += (a[0] * cr[0] + a[1] * cr[1] + a[2] * cr[2]) / 6;
    }
  }
  return v;
}

/** Each edge of the faces used once in each direction (a closed surface). */
function isClosed(bodies: readonly Body[]): boolean {
  const used = new Map<string, number>();
  const key = (p: readonly number[]) => p.map((x) => x.toFixed(7)).join(",");
  for (const b of bodies) for (const f of b.faces) for (let i = 0; i < f.pts.length; i++) {
    const k = `${key(f.pts[i])}>${key(f.pts[(i + 1) % f.pts.length])}`;
    used.set(k, (used.get(k) ?? 0) + 1);
  }
  for (const [k, n] of used) {
    const [a, b] = k.split(">");
    if (used.get(`${b}>${a}`) !== n) return false;
  }
  return true;
}

const topOf = (bodies: readonly Body[]): number => Math.max(...bodies.flatMap((b) => b.faces.flatMap((f) => f.pts.map((p) => p[2]))));

const railing: Railing = {
  guid: "rl", story: 0, layer: 0, id: "SYN", floor: null,
  placement: { origin: { x: 0, y: 0, z: 0 }, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
  nodes: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 1, z: 0 }],
  segments: ["s0", "s1"],
  parts: { "VBElem::Rail": ["r1"], "VBElem::RailingPost": ["p1"], "VBElem::RailingPanel": ["n1"], "VBElem::Baluster": ["b1"] },
  componentSegment: { r1: 0, p1: 0, n1: 0, b1: 0 },
};

const part = (guid: string, kind: string, x: number, y: number, angle: number, params: [string, number][]): PlacedObject =>
  ({
    guid: `${guid}-symb`, floor: null, layer: 0, id: "", libPart: null, group: null, database: null, mirrored: false, a: 0, b: 0, height: null,
    position: { x, y, z: 0 }, angle, owner: { kind, guid },
    params: params.map(([name, value]) => ({ name, type: "length", code: 0, value, dims: null, flags: 0 })),
  }) as unknown as PlacedObject;

const rail = part("r1", "rail", 0, 0, 0, [["ac_railWidth", 0.04], ["ac_railHeight", 0.04], ["iProfile", 1]]);
const post = part("p1", "railing post", 0, 0, 0, [["ac_postWidth", 0.04], ["ac_postThickness", 0.04], ["iProfile", 1]]);
// a baluster placed half way along segment 0, at (1, 0)
const baluster = part("b1", "railing post", 1, 0, 0, [["ac_postWidth", 0.02], ["ac_postThickness", 0.02], ["iProfile", 1]]);
const panel = part("n1", "railing panel", 0, 0, 0, [["ac_panelThickness", 0.01]]);
const connection = part("c1", "railing connection", 1.95, -0.05, 0, [["ac_railWidth", 0.04], ["ac_railHeight", 0.04], ["iProfile", 1]]);
const railEnd = part("e1", "rail end", 5, 5, 0, [["ac_railWidth", 0.04], ["ac_railHeight", 0.04]]);
const objects = [rail, post, panel, connection, railEnd];
const read = { structure: { railings: [railing], curtainWalls: [] }, libparts: { objects }, attributes: { buildingMaterials: [] } } as unknown as ArchicadRead;

const rb = railingPartBodies(read, rail);
check(rb.length === 1 && isClosed(rb), "a rail's body is one closed body");
check(Math.abs(signedVolume(rb) - 0.04 * 0.04 * 2) < 1e-9, `the rail is its section times its segment's length (${signedVolume(rb).toFixed(7)})`);
check(Math.abs(topOf(rb) - RAIL_HEIGHT) < 1e-9, `the rail's top is the rail height (${topOf(rb)})`);

const pb = railingPartBodies(read, post);
check(pb.length === 1 && isClosed(pb), "a post's body is one closed body");
check(Math.abs(signedVolume(pb) - 0.04 * 0.04 * RAIL_HEIGHT) < 1e-9, "a post is its section from the floor to the rail height");

const bb = railingPartBodies(read, baluster);
const bx = bb.flatMap((b) => b.faces.flatMap((f) => f.pts.map((p) => p[0])));
check(bb.length === 1 && Math.abs(Math.min(...bx) + 0.01) < 1e-9 && Math.abs(Math.max(...bx) - 0.01) < 1e-9, "a baluster placed along its segment stands where it is placed, not at the segment's node");

const nb = railingPartBodies(read, panel);
check(nb.length === 1 && isClosed(nb), "a panel's body is one closed body");
check(Math.abs(signedVolume(nb) - 0.01 * 2 * (RAIL_HEIGHT - 0.1)) < 1e-9, `a panel is its thickness by its segment, from 0.1 m to the rail height (${signedVolume(nb).toFixed(7)})`);

// two panels placed along segment 0, at x 0.5 and 1.5: each runs from where it stands to the next one (the last to the segment's end)
{
  const n2 = part("n2", "railing panel", 0.5, 0, 0, [["ac_panelThickness", 0.01]]);
  const n3 = part("n3", "railing panel", 1.5, 0, 0, [["ac_panelThickness", 0.01]]);
  const placedRead = { ...read, structure: { ...read.structure, railings: [{ ...railing, componentSegment: { ...railing.componentSegment, n2: 0, n3: 0 } }] }, libparts: { objects: [...objects, n2, n3] } } as unknown as ArchicadRead;
  const v2 = signedVolume(railingPartBodies(placedRead, n2));
  const v3 = signedVolume(railingPartBodies(placedRead, n3));
  check(Math.abs(v2 - 0.01 * 1 * (RAIL_HEIGHT - 0.1)) < 1e-9 && Math.abs(v3 - 0.01 * 0.5 * (RAIL_HEIGHT - 0.1)) < 1e-9, `placed panels run to the next one, not each the whole segment (${v2.toFixed(7)}, ${v3.toFixed(7)})`);
}

const cb = railingPartBodies(read, connection);
check(cb.length === 1 && isClosed(cb), "a connection's body is one closed body");
check(Math.abs(signedVolume(cb) - 0.04 * 0.04 * 0.1) < 1e-9, "a connection is a 0.1 m piece of its section");
check(railingPartBodies(read, railEnd).length === 0, "a rail end with no railing node by its position (here 5, 5) draws nothing");

// a rail end and a connection that nodes own, their Symbs left far off (as Water Educational Center's are): drawn on
// their nodes at their rails' heights, the end into its segment, the connection half back and half on
{
  const far = (guid: string, kind: string): PlacedObject => part(guid, kind, -200, 2200, Math.PI / 3, [["ac_railWidth", 0.04], ["ac_railHeight", 0.04], ["iProfile", 1]]);
  const end = far("e2", "rail end");
  const joint = far("c2", "railing connection");
  const owned: Railing = { ...railing, parts: { ...railing.parts, "VBElem::Handrail": ["h1"] }, componentSegment: { ...railing.componentSegment, h1: 0 }, railHeights: { h1: 0.9 }, nodeParts: { e2: 0, c2: 1 }, partRails: { e2: "h1", c2: "r1" } };
  const ownedRead = { ...read, structure: { ...read.structure, railings: [owned] }, libparts: { objects: [...objects, end, joint] } } as unknown as ArchicadRead;
  // back to plan: the part's frame turned by its angle and moved to its Symb
  const world = (bodies: readonly Body[], o: PlacedObject): [number, number, number][] =>
    bodies.flatMap((b) => b.faces.flatMap((f) => f.pts.map((p): [number, number, number] => [o.position.x + Math.cos(o.angle) * p[0] - Math.sin(o.angle) * p[1], o.position.y + Math.sin(o.angle) * p[0] + Math.cos(o.angle) * p[1], p[2]])));
  const eb = railingPartBodies(ownedRead, end);
  const ep = world(eb, end);
  check(eb.length === 1 && isClosed(eb) && Math.abs(signedVolume(eb) - 0.04 * 0.04 * 0.1) < 1e-9, "an owned rail end is one closed 0.1 m piece");
  check(ep.every((p) => p[0] > -1e-9 && p[0] < 0.1 + 1e-9 && Math.abs(p[1]) < 0.02 + 1e-9), "it runs from its node (0, 0) into its segment, not where its Symb was left");
  check(Math.abs(Math.max(...ep.map((p) => p[2])) - 0.9) < 1e-9, "at its rail's height (its handrail's 0.9 m)");
  const jb = railingPartBodies(ownedRead, joint);
  const jp = world(jb, joint);
  check(jb.length === 2 && Math.abs(signedVolume(jb) - 0.04 * 0.04 * 0.1) < 1e-9, "an owned connection is two half pieces");
  check(jp.every((p) => p[0] > 1.95 - 0.02 - 1e-9 && p[0] < 2.02 + 1e-9 && p[1] > -0.02 - 1e-9 && p[1] < 0.05 + 1e-9), "back along the segment it ends and on along the next, at its node (2, 0)");
  check(Math.abs(Math.max(...jp.map((p) => p[2])) - RAIL_HEIGHT) < 1e-9, "at its rail's height (the segment's)");
  // the end's finish (its cap) on the same node, facing out of the railing
  const cap = part("f2", "railing finish", -200, 2200, 0.4, [["ac_railendWidth", 0.025], ["ac_railendHeight", 0.025], ["iProfile", 1]]);
  const capRead = { ...ownedRead, structure: { ...ownedRead.structure, railings: [{ ...owned, nodeParts: { ...owned.nodeParts, f2: 0 }, partRails: { ...owned.partRails, f2: "h1" } }] } } as unknown as ArchicadRead;
  const fb = railingPartBodies(capRead, cap);
  const fp = world(fb, cap);
  check(fb.length === 1 && isClosed(fb) && Math.abs(signedVolume(fb) / (0.025 * 0.025 * FINISH_THICKNESS) - 1) < 1e-4, "a railing finish is a closed plate of its section (to 1e-4: its Symb is kilometres off)");
  check(fp.every((p) => p[0] < 1e-9 && p[0] > -FINISH_THICKNESS - 1e-9) && Math.abs(Math.max(...fp.map((p) => p[2])) - 0.9) < 1e-9, "on its end's node, facing out of the railing, at its rail's height");
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all railing part checks passed");
