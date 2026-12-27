// Checks crit threads as BCF issues (bcf.ts), written in both versions and read back: state, authors, replies, Guids that
// stay the same, and each kind of place's camera, cut and lines. Run from web/:
//   node_modules/.bin/tsx src/features/crit/bcf.check.ts

import { bcfView, readBcf, writeBcf } from "@rodeo.build/bcf";
import type { Comment } from "../../platform/protocol.ts";
import { critBcf, guidOf, planSpot } from "./bcf.ts";
import type { Thread } from "./state.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

const comment = (id: string, more: Partial<Comment>): Comment => ({ id, fileId: "f", parentId: null, authorId: "u", authorName: "Ana", createdAt: "2026-12-01T09:00:00.000Z", body: "", anchor: null, strokes: [], audio: null, resolved: false, ...more });
const PLAN_ID = "AAECAwQFBgcICQoLDA0ODw"; // the bytes 0 to 15
const threads: Thread[] = [
  { number: 1, root: comment(PLAN_ID, { body: "Door clashes <with> stair\nMove it 200 & recheck", anchor: { kind: "2d", layerId: "up", x: 4000, y: -2500 } }), replies: [comment("reply", { parentId: PLAN_ID, authorName: "Bo", body: "Moved", createdAt: "2026-12-02T10:00:00.000Z" })] },
  { number: 2, root: comment("redline", { resolved: true, strokes: [{ layerId: "ground", color: "#e5484d", width: 2, points: [[0, 0], [1, 0], [20_000, 0], [20_000, 8000]] }] }), replies: [] },
  { number: 3, root: comment("model", { body: "Crack here", anchor: { kind: "3d", x: 1000, y: 2000, z: 3000 } }), replies: [] },
  { number: 4, root: comment("above", { body: "Skylight", anchor: { kind: "3d", x: 0, y: 0, z: 0 } }), replies: [] },
  { number: 5, root: comment("nowhere", { audio: { id: "a", durationMs: 65_000 } }), replies: [] },
];
const elevation = (id: string): number => (id === "up" ? 3000 : 0);
const make = (from: [number, number, number] | null) => critBcf({ title: "House", fileId: "file", threads, elevation, from, model: "house.ifc" });

check(guidOf(PLAN_ID) === "00010203-0405-0607-0809-0a0b0c0d0e0f", "a server id's 16 bytes are the Guid");
check(guidOf("reply") === guidOf("reply") && guidOf("reply") !== guidOf("replz") && guidOf("reply", 1) !== guidOf("reply"), "another id hashes to a Guid of its own, the same each time");
check(planSpot(threads[2].root.anchor, [], elevation) === null, "a pin on the model has no place on a plan");

for (const version of ["2.1", "3.0"] as const) {
  const back = readBcf(writeBcf(make([0, -10_000, 0]), version), "x.bcf");
  const [plan, red, model, , voice] = back.topics.slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const say = (s: string): string => `${version}: ${s}`;
  check(back.version === version && back.topics.length === 5 && back.project?.name === "House", say("five issues in the project"));
  check(plan.title === "Door clashes <with> stair" && plan.description === "Door clashes <with> stair\nMove it 200 & recheck" && plan.status === "Open" && plan.creationAuthor === "Ana", say("title, text, state and author"));
  check(plan.comments.length === 1 && plan.comments[0].text === "Moved" && plan.comments[0].author === "Bo" && plan.modifiedAuthor === "Bo", say("a reply is a comment"));
  check(plan.files[0]?.filename === "house.ifc", say("the IFC it was raised on"));
  const cam = plan.viewpoints[0].camera!;
  check(cam.kind === "orthogonal" && near(cam.position, [4, -2.5, 5]) && near(cam.direction, [0, 0, -1]) && near(cam.up, [0, 1, 0]) && cam.viewToWorldScale === 10, say("a pin on a plan looks down from 2 m over its layer, 10 m high"));
  check(near(plan.viewpoints[0].clippingPlanes[0].location, [4, -2.5, 5]) && near(plan.viewpoints[0].clippingPlanes[0].direction, [0, 0, 1]), say("what is over the cut is taken away"));
  check(red.title === "Redline 2" && red.status === "Closed" && red.viewpoints[0].camera!.viewToWorldScale === 30, say("a resolved redline is closed, its view 1.5 times its size"));
  check(red.viewpoints[0].lines.length === 2 && near(red.viewpoints[0].lines[0][1], [20, 0, 0]) && near(red.viewpoints[0].lines[1][1], [20, 8, 0]), say("its strokes are the view's lines, less the points that add nothing"));
  const see = model.viewpoints[0].camera!;
  check(see.kind === "perspective" && near(see.position, [1, -8, 3]) && near(see.direction, [0, 1, 0]) && near(see.up, [0, 0, 1]), say("a pin on the model is seen as the 3D view looks"));
  check(voice.title === "Voice note 5" && voice.description === "Voice note, 1:05." && voice.viewpoints.length === 0, say("a voice note with no place says so"));
  check(back.topics.every((t) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(t.guid)), say("every Guid is well formed"));
}
const down = make([0, 0, 8000]).topics[3].viewpoints[0].camera!;
check(near(down.direction, [0, 0, -1]) && near(down.up, [0, 1, 0]), "looking straight down, north is up");
const home = make(null).topics[2].viewpoints[0].camera!;
const seen = bcfView("v", home)!;
check(near(seen.location, [6000, -4000, 7000]) && Math.abs(home.direction[0] * home.up[0] + home.direction[1] * home.up[1] + home.direction[2] * home.up[2]) < 1e-12, "with no 3D view the pin is seen from above, up square to the view");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
