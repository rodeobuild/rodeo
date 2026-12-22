// Checks the collaboration socket (collab.ts) over real WebSockets with two fake editors: that a
// change of several runs is taken and passed on whole, that one made against an older seq is
// rewritten past the changes since run by run, that one with a run touching a run of a change
// since is refused, that malformed runs are refused, that an editor older than the protocol is
// turned away with 4003 "outdated", that a change sent again after a lost connection is taken once,
// and that everyone hears of a version saved from the session, but not of one that isn't the head.
//
// Then, over the real routes of files.ts and a database in a temporary folder: that a save from outside
// a live session (an editor that isn't in it, a script) sends everyone in it to the new version, that no
// save made from the one before replaces it, and that both stay in the version history. The same for a
// restored version.
//
// Run: cd server && node src/collab.check.ts

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocket } from "ws";
import { COLLAB_PROTOCOL, type CloudFile, type ServerMessage, type Version, type WireOp } from "../../web/src/platform/protocol.ts";
import { attachCollab } from "./collab.ts";

let failures = 0;

function expect(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(cond: () => boolean, ms = 2000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await sleep(10);
  }
  return true;
}

let head = { versionId: "v1", collabSeq: 0, size: 1000 };
const server = createServer();
const hub = attachCollab(server, {
  db: new DatabaseSync(":memory:"),
  userFromRequest: (req: IncomingMessage) => {
    const m = /(?:^|;\s*)u=(\w+)/.exec(req.headers.cookie ?? "");
    return m ? { id: m[1], name: m[1], avatarUrl: null } : null;
  },
  roleOf: () => "editor",
  head: () => head,
  saveRefusal: () => null,
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as AddressInfo).port;

interface Editor {
  readonly ws: WebSocket;
  readonly got: ServerMessage[];
  closed: { code: number; reason: string } | null;
}

/** An editor connected and greeted; `proto` null leaves it out of hello, as editors before it did. */
function join(user: string, proto: number | null = COLLAB_PROTOCOL, versionId = "v1"): Promise<Editor> {
  return joinAt(`127.0.0.1:${port}/api/collab/f1`, `u=${user}`, versionId, proto);
}

async function joinAt(address: string, cookie: string, versionId: string, proto: number | null = COLLAB_PROTOCOL): Promise<Editor> {
  const ws = new WebSocket(`ws://${address}`, { headers: { cookie } });
  const ed: Editor = { ws, got: [], closed: null };
  ws.on("message", (data) => ed.got.push(JSON.parse(data.toString()) as ServerMessage));
  ws.on("close", (code, reason) => (ed.closed = { code, reason: reason.toString() }));
  await new Promise<void>((resolve) => ws.on("open", () => resolve()));
  ws.send(JSON.stringify({ t: "hello", versionId, ...(proto === null ? {} : { proto }) }));
  return ed;
}

const last = <T extends ServerMessage["t"]>(ed: Editor, t: T): Extract<ServerMessage, { t: T }> | undefined =>
  ed.got.filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t).at(-1);

const run = (start: number, del: number, n: number, tag: string) => ({ start, del, add: Array.from({ length: n }, (_, i) => `${tag}${i}`) });
const op = (runs: ReturnType<typeof run>[]): WireOp => ({ ...runs[0], ...(runs.length > 1 ? { more: runs.slice(1) } : {}), kind: "objects", ids: [] });

const old = await join("carol", null);
expect("an editor older than the protocol is closed with 4003 outdated", await until(() => old.closed !== null), JSON.stringify(old.closed));
expect("…with the reason", old.closed?.code === 4003 && old.closed.reason === "outdated");

const a = await join("alice");
const b = await join("bob");
expect("both editors are welcomed", await until(() => !!last(a, "welcome") && !!last(b, "welcome")));

// alice: a run near the top (a class) and one far down (objects), as an agent's step makes
a.ws.send(JSON.stringify({ t: "op", id: 1, base: 0, op: op([run(10, 1, 1, "names"), run(500, 0, 3, "obj")]) }));
expect("a change of two runs is taken", await until(() => last(a, "ack")?.id === 1));
const passed = await until(() => !!last(b, "op"));
const seen = last(b, "op")?.op;
expect("…and passed on whole", passed && seen?.start === 10 && seen.more?.length === 1 && seen.more[0].start === 500 && seen.more[0].add.length === 3);

// bob, against seq 0: a move between alice's runs, and one after them
b.ws.send(JSON.stringify({ t: "op", id: 7, base: 0, op: op([run(200, 1, 1, "m"), run(600, 1, 1, "n")]) }));
expect("a change made against an older seq is taken", await until(() => last(b, "ack")?.id === 7));
const moved = await until(() => last(a, "op")?.op.start === 200);
const fitted = last(a, "op")?.op;
// alice's runs replaced 1 by 1 at 10 and put 3 in at 500: 200 stays, 600 moves to 603
expect("…rewritten past it run by run", moved && fitted?.more?.[0].start === 603, JSON.stringify(fitted && [fitted.start, fitted.more?.[0].start]));

// bob again against seq 0: a run on alice's class record clashes, though its other run is far away
b.ws.send(JSON.stringify({ t: "op", id: 8, base: 0, op: op([run(10, 1, 1, "x"), run(900, 0, 1, "y")]) }));
expect("a run touching a run of a change since is refused", await until(() => last(b, "reject")?.id === 8));

b.ws.send(JSON.stringify({ t: "op", id: 9, base: 2, op: op([run(50, 2, 5, "p"), run(53, 0, 1, "q")]) }));
expect("runs out of order are refused", await until(() => last(b, "reject")?.id === 9) && last(b, "reject")?.reason === "invalid");

b.ws.send(JSON.stringify({ t: "op", id: 10, base: 2, op: { ...op([run(50, 0, 1, "r")]), more: [] } }));
expect("an empty more is refused", await until(() => last(b, "reject")?.id === 10));

// a change named by its maker, then the same one again over a new connection, as after its answer was lost
const named = { ...op([run(1000, 0, 1, "s")]), mark: "alice:1" };
a.ws.send(JSON.stringify({ t: "op", id: 11, base: 2, op: named }));
await until(() => last(a, "ack")?.id === 11);
const again = await join("alice");
await until(() => !!last(again, "welcome"));
expect("the changes since the version come with their marks", last(again, "welcome")?.marks === true && last(again, "welcome")?.ops.at(-1)?.op.mark === "alice:1");
again.ws.send(JSON.stringify({ t: "op", id: 11, base: 3, op: named }));
expect("a change that arrives twice is taken once", (await until(() => last(again, "ack")?.id === 11)) && last(again, "ack")?.seq === 3 && hub.currentSeq("f1") === 3, `seq ${last(again, "ack")?.seq}, last ${hub.currentSeq("f1")}`);
again.ws.send(JSON.stringify({ t: "op", id: 12, base: 3, op: { ...named, mark: "x".repeat(65) } }));
expect("an over-long mark is refused", await until(() => last(again, "reject")?.id === 12));

head = { versionId: "v2", collabSeq: 2, size: 1000 };
hub.versionSaved("f1", "v2", 2);
expect("everyone hears of a version saved from the session", (await until(() => !!last(a, "saved") && !!last(b, "saved"))) && last(b, "saved")?.versionId === "v2" && last(b, "saved")?.seq === 2);
const back = await join("bob", COLLAB_PROTOCOL, "v2");
expect("…and joins from it with the changes since", (await until(() => !!last(back, "welcome"))) && last(back, "welcome")?.ops.map((o) => o.seq).join() === "3");
head = { versionId: "v4", collabSeq: 3, size: 1000 };
hub.versionSaved("f1", "v3", 3);
await sleep(50);
expect("a version another has replaced since isn't told", last(b, "saved")?.versionId === "v2");

a.ws.close();
b.ws.close();
again.ws.close();
back.ws.close();
server.close();

// ---- saves from outside a live session, over the real routes ----

const dir = mkdtempSync(joinPath(tmpdir(), "collab-check-"));
// read when config.ts loads, so the modules that use it load after
process.env.DATA_DIR = dir;
process.env.PUBLIC_URL = "http://127.0.0.1";
process.env.NODE_ENV = "development";
const { database, get, openDatabase, run: sql } = await import("./db.ts");
const { inMs, nowIso, sha256Hex } = await import("./util.ts");
const { onError } = await import("./http.ts");
const { userFromRequest } = await import("./auth.ts");
const { registerFiles, saveRefusal } = await import("./files.ts");
const { setHub } = await import("./hub.ts");

openDatabase();
for (const who of ["ann", "ben"]) {
  sql("INSERT INTO users (id, email, name, avatar_url, created_at, plan) VALUES (?, ?, ?, NULL, ?, 'free')", who, `${who}@example.com`, who, nowIso());
  sql("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", sha256Hex(who), who, nowIso(), inMs(3_600_000));
}
const app = new Hono();
app.onError(onError);
registerFiles(app);
const files = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }) as Server;
await until(() => files.listening);
const site = `127.0.0.1:${(files.address() as AddressInfo).port}`;
const headOf = (id: string): { versionId: string; collabSeq: number; size: number } | null =>
  get<{ versionId: string; collabSeq: number; size: number }>("SELECT v.id AS versionId, v.collab_seq AS collabSeq, f.size FROM files f JOIN versions v ON v.id = f.head_version_id WHERE f.id = ?", id) ?? null;
setHub(attachCollab(files, { db: database(), userFromRequest, roleOf: () => "editor", head: headOf, saveRefusal }));

const as = (who: string): string => `ovx_session=${who}`;
/**
 * Saves `body` as a drawing's new version; with `seq` as its live session does, with `base` as an editor
 * outside it. `replacing`: a big drawing's autosave, which takes the place of the autosave before it.
 */
function save(who: string, id: string, body: BodyInit, from: { seq?: number; base?: string; replacing?: boolean } = {}): Promise<Response> {
  const headers: Record<string, string> = { cookie: as(who) };
  if (from.seq !== undefined) headers["x-collab-seq"] = String(from.seq);
  if (from.base !== undefined) headers["x-base-version"] = from.base;
  if (from.replacing) headers["x-autosave"] = "replace";
  return fetch(`http://${site}/api/files/${id}/content`, { method: "PUT", headers, body, duplex: "half" } as RequestInit);
}
const read = async (who: string, id: string, version = ""): Promise<string> => (await fetch(`http://${site}/api/files/${id}/content${version && `?version=${version}`}`, { headers: { cookie: as(who) } })).text();
/** What each version of a drawing holds, newest first. */
const history = async (id: string): Promise<string[]> => {
  const res = await fetch(`http://${site}/api/files/${id}/versions`, { headers: { cookie: as("ann") } });
  return Promise.all(((await res.json()) as { versions: Version[] }).versions.map((v) => read("ann", id, v.id)));
};
/** A new drawing of Ann's that Ben can edit. */
const drawing = async (body: string): Promise<CloudFile> => {
  const res = await fetch(`http://${site}/api/files`, { method: "POST", headers: { cookie: as("ann"), "x-file-name": "check.vwx" }, body });
  const { file } = (await res.json()) as { file: CloudFile };
  sql("INSERT INTO members (file_id, user_id, role, added_at) VALUES (?, 'ben', 'editor', ?)", file.id, nowIso());
  return file;
};
const enter = async (who: string, id: string): Promise<Editor> => {
  const ed = await joinAt(`${site}/api/collab/${id}`, as(who), headOf(id)!.versionId);
  await until(() => !!last(ed, "welcome"));
  return ed;
};
/** A body whose end is sent when asked, as an upload that takes its time. */
function slowly(body: string): { readonly body: ReadableStream<Uint8Array>; finish(): void } {
  const bytes = new TextEncoder().encode(body);
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      out = c;
      c.enqueue(bytes.slice(0, 1));
    },
  });
  const finish = (): void => {
    out.enqueue(bytes.slice(1));
    out.close();
  };
  return { body: stream, finish };
}

try {
  const f = await drawing("first");
  const ben = await enter("ben", f.id);
  ben.ws.send(JSON.stringify({ t: "op", id: 1, base: 0, op: op([run(10, 0, 1, "o")]) }));
  await until(() => last(ben, "ack")?.id === 1);
  expect("a save from outside is refused while the live session has changes no version holds", (await save("ann", f.id, "outside")).status === 409);
  await save("ben", f.id, "bens", { seq: 1 });
  await until(() => !!last(ben, "saved"));

  // Ben sits idle; Ann, not in the session, saves
  expect("…and taken once a version holds them", (await save("ann", f.id, "outside", { base: headOf(f.id)!.versionId })).status === 200);
  expect("whoever is in the session is told to open the new version", await until(() => !!last(ben, "reload"), 500));
  const late = await save("ben", f.id, "bens again", { seq: 1 });
  let now = await read("ben", f.id);
  expect("a save from the version before doesn't replace it", late.status === 409 && now === "outside", `${late.status}, the drawing is now "${now}"`);
  const back = await enter("ben", f.id);
  back.ws.send(JSON.stringify({ t: "op", id: 2, base: last(back, "welcome")?.seq ?? 0, op: op([run(20, 0, 1, "p")]) }));
  await until(() => !!last(back, "ack"));
  const next = await save("ben", f.id, "outside, then bens", { seq: last(back, "ack")?.seq });
  now = await read("ann", f.id);
  expect("…and one from the new version does", next.status === 200 && now === "outside, then bens", `${next.status}, the drawing is now "${now}"`);
  const kept = await history(f.id);
  expect("every version stays in the history", kept.join(" | ") === "outside, then bens | outside | bens | first", kept.join(" | "));

  // a restored version is one from outside the session as well
  const { versions } = (await (await fetch(`http://${site}/api/files/${f.id}/versions`, { headers: { cookie: as("ann") } })).json()) as { versions: Version[] };
  await fetch(`http://${site}/api/files/${f.id}/versions/${versions.at(-1)!.id}/restore`, { method: "POST", headers: { cookie: as("ann") } });
  const stale = await save("ben", f.id, "bens again", { seq: last(back, "ack")?.seq });
  now = await read("ann", f.id);
  expect("a restored version is opened and kept the same way", (await until(() => !!last(back, "reload"), 500)) && stale.status === 409 && now === "first", `${stale.status}, the drawing is now "${now}"`);
  ben.ws.close();
  back.ws.close();

  // both autosaves of a big drawing, the live session's on its way up when the outside one lands. Nothing has
  // been changed in the session yet
  const g = await drawing("first");
  const idle = await enter("ben", g.id);
  const slow = slowly("bens");
  const going = save("ben", g.id, slow.body, { seq: 0, replacing: true });
  await sleep(50);
  await save("ann", g.id, "outside", { base: g.headVersionId!, replacing: true });
  slow.finish();
  const landed = await going;
  now = await read("ann", g.id);
  expect("nor does one that was already on its way up", landed.status === 409 && now === "outside", `${landed.status}, the drawing is now "${now}"`);
  const left = await history(g.id);
  expect("…so an autosave from outside isn't taken for the one to replace", left.join(" | ") === "outside | first", left.join(" | "));
  idle.ws.close();

  // nobody to tell: the next to open it joins from the new version
  const h = await drawing("first");
  await save("ann", h.id, "outside", { base: h.headVersionId! });
  const fresh = await enter("ben", h.id);
  expect("saved with nobody in the session, it is joined from the new version", last(fresh, "welcome")?.seq === headOf(h.id)!.collabSeq, JSON.stringify(last(fresh, "welcome")));
  fresh.ws.close();
} finally {
  files.close();
  database().close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
