// Checks how a cloud drawing leaves and joins its live session again (engine.ts), against the real
// server socket (server/src/collab.ts) with its log in memory:
//
// - a save made while it is being joined waits for that, so that it goes through the session;
// - left while still being joined, as when a reload for a new version opens every tab in turn and then
//   brings back the front one, it joins again from where it was, with nothing said to be unsent;
// - edited outside a live session, it doesn't join from where it left: that copy isn't the server's;
// - cut off by a deploy after a version was saved, it carries on from that version, and what was drawn
//   meanwhile goes out;
// - on a connection that died unnoticed, what was drawn goes out once the drawing is back, once.
//
// After each, the drawing here must hold the same bytes as the server's version and changes make.
// It needs the server's packages (npm ci in server/):
//
//   cd web && npx tsx src/features/collab/rejoin.check.ts

import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { WireOp, WireRun } from "../../platform/protocol.ts";

setTimeout(() => {
  console.log("FAIL not finished after 30 s");
  process.exit(1);
}, 30_000).unref();

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail && !ok ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}
async function until(cond: () => boolean, ms = 4000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 5));
  }
  return true;
}

/** the page's address, which the engine finds the server by */
const location = { protocol: "http:", host: "", search: "", pathname: "/", origin: "", href: "" };

// ---- the server: the real socket over a database and a version kept here ----

interface Hub {
  versionSaved(fileId: string, versionId: string, collabSeq: number): void;
}
interface Database {
  prepare(sql: string): { all(...args: unknown[]): unknown[] };
}
// imported by address: the server's packages aren't this one's to typecheck
const serverFile = new URL("../../../../server/src/collab.ts", import.meta.url).href;
const { attachCollab } = (await import(serverFile)) as { attachCollab(server: Server, deps: unknown): Hub };
const { DatabaseSync } = (await import("node:sqlite" as string)) as { DatabaseSync: new (path: string) => Database };

const FILE = "f1";
let hub: Hub | null = null;
let db: Database;
let version: { versionId: string; collabSeq: number; bytes: Uint8Array };
let server: Server | null = null;
const wires = new Set<Socket>();

async function startServer(): Promise<void> {
  const s = (server = createServer());
  s.on("connection", (wire: Socket) => {
    wires.add(wire);
    wire.on("close", () => wires.delete(wire));
  });
  hub = attachCollab(s, {
    db,
    userFromRequest: () => ({ id: "u1", name: "Ann", avatarUrl: null }),
    roleOf: () => "owner",
    head: () => ({ versionId: version.versionId, collabSeq: version.collabSeq, size: version.bytes.length }),
    saveRefusal: () => null,
  });
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  location.host = `127.0.0.1:${(s.address() as AddressInfo).port}`;
}

/** Stops the server, cutting its connections, as a deploy does. The database and the version stay. */
async function stopServer(): Promise<void> {
  const s = server;
  server = null;
  if (!s) return;
  const closed = new Promise((resolve) => s.close(resolve));
  for (const wire of wires) wire.destroy();
  await closed;
}

/** The drawing as anyone else opens it: the version, and the changes since. */
function serversCopy(): Uint8Array {
  const s = openVwx(version.bytes);
  const decode = (r: WireRun): { start: number; del: number; add: Uint8Array[] } => ({ start: r.start, del: r.del, add: r.add.map((x) => new Uint8Array(Buffer.from(x, "base64"))) });
  for (const row of db.prepare("SELECT seq, op FROM collab_ops WHERE file_id = ? ORDER BY seq").all(FILE) as { seq: number; op: string }[]) {
    if (row.seq <= version.collabSeq) continue;
    const op = JSON.parse(row.op) as WireOp;
    s.applyRemote({
      ...decode(op),
      ...(op.more ? { more: op.more.map(decode) } : {}),
      kind: op.kind,
      ids: [...op.ids],
      header: op.header && { at: op.header.at, bytes: new Uint8Array(Buffer.from(op.header.bytes, "base64")) },
    });
  }
  return s.doc.toBytes();
}

// ---- the editor: its engine, with the little of a page it asks for ----

const page = globalThis as unknown as Record<string, unknown>;
page.window ??= globalThis;
page.addEventListener ??= () => {};
page.removeEventListener ??= () => {};
page.location = location;

/** what a connection does to messages: "deaf" loses what the server sends, "dead" what the editor sends too */
let line: "up" | "deaf" | "dead" = "up";
const sockets: WebSocket[] = [];
page.WebSocket = class extends WebSocket {
  constructor(url: string) {
    super(url);
    sockets.push(this);
  }
  override send(data: string): void {
    if (line !== "dead") super.send(data);
  }
  override set onmessage(fn: ((e: MessageEvent) => void) | null) {
    super.onmessage = fn && ((e) => void (line === "up" && fn(e)));
  }
};

const { collab, collabToSave, leaveCollab, openedFrom, resumeOf, sendingChanges, startCollab } = await import("./engine.ts");

const layerOf = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;
const count = (s: EditSession): number => s.doc.objects(layerOf(s)).length;
const draw = (s: EditSession, n: number): string => s.addObject(layerOf(s), { kind: "rect", x0: n * 100, y0: 0, x1: n * 100 + 50, y1: 50 });
const live = (): boolean => collab()?.status() === "live" && collab()!.settled();
const same = (s: EditSession): boolean => Buffer.from(s.doc.toBytes()).equals(Buffer.from(serversCopy()));

/** A new cloud drawing, opened here as index.ts does. */
async function opened(): Promise<EditSession> {
  leaveCollab();
  await stopServer();
  db = new DatabaseSync(":memory:");
  version = { versionId: "v1", collabSeq: 0, bytes: blankDrawing("mm") };
  await startServer();
  const s = openVwx(version.bytes, "check.vwx");
  openedFrom(s, version);
  return s;
}

{
  const s = await opened();
  const first = startCollab(FILE, s, resumeOf(s)!);
  leaveCollab();
  check("left while being joined, it can join again", resumeOf(s)?.versionId === "v1" && resumeOf(s)?.collabSeq === 0, JSON.stringify(resumeOf(s)));
  check("…and the first join ends without a session", (await first) === null && collab() === null);
  await startCollab(FILE, s, resumeOf(s)!);
  draw(s, 1);
  check("…then its changes go out", (await until(live)) && same(s) && count(s) === 1);
}
{
  const s = await opened();
  const joining = startCollab(FILE, s, resumeOf(s)!);
  draw(s, 1);
  check("a change made while joining counts as unsent", sendingChanges());
  await joining;
  check("…and goes out once joined", (await until(live)) && !sendingChanges() && same(s) && count(s) === 1);
  leaveCollab();
  check("left with everything sent, it can join again", resumeOf(s)?.collabSeq === 1, JSON.stringify(resumeOf(s)));
  await startCollab(FILE, s, resumeOf(s)!);
  draw(s, 2);
  check("…and carries on", (await until(live)) && same(s) && count(s) === 2);
  leaveCollab();
  draw(s, 3);
  check("edited outside a live session, it can't join from where it left", resumeOf(s) === null, JSON.stringify(resumeOf(s)));
}
{
  const s = await opened();
  check("a save goes up on its own when no session is being joined", (await collabToSave(FILE)) === null);
  const joining = startCollab(FILE, s, resumeOf(s)!);
  const saving = collabToSave(FILE);
  check("…waits for the one being joined", (await saving) !== null && (await saving) === (await joining) && collab()?.status() === "live");
  leaveCollab();
  void startCollab(FILE, s, resumeOf(s)!);
  const left = collabToSave(FILE);
  leaveCollab();
  check("…and goes up on its own if that is left first", (await left) === null);
}
{
  const s = await opened();
  draw(s, 1);
  check("edited before it was joined at all, it can't join from the version it was opened from", resumeOf(s) === null);
}

{
  const s = await opened();
  await startCollab(FILE, s, resumeOf(s)!);
  draw(s, 1);
  await until(live);
  // an autosave, as files.ts takes one: the version holds every change so far
  version = { versionId: "v2", collabSeq: 1, bytes: s.doc.toBytes() };
  hub!.versionSaved(FILE, "v2", 1);
  draw(s, 2);
  await until(live);
  await stopServer();
  await until(() => collab()?.status() === "offline");
  draw(s, 3);
  draw(s, 4);
  const mine = collab();
  await startServer();
  check("cut off by a deploy after a version was saved, it goes on in the same session", (await until(live)) && collab() === mine, String(collab()?.status()));
  check("…and what was drawn meanwhile goes out", count(s) === 4 && same(s), `${count(s)} of 4 here`);
}
for (const how of ["deaf", "dead"] as const) {
  const s = await opened();
  await startCollab(FILE, s, resumeOf(s)!);
  const undone: string[] = [];
  collab()!.onRejected((why) => undone.push(why));
  line = how;
  draw(s, 1);
  draw(s, 2);
  draw(s, 3);
  await new Promise((r) => setTimeout(r, 50));
  line = "up";
  sockets.at(-1)!.close();
  await until(() => collab()?.status() !== "live");
  check(
    how === "deaf" ? "a change that arrived with its answer lost isn't made twice, and the ones after it go out" : "changes on a dead connection go out once it is back",
    (await until(live)) && count(s) === 3 && same(s) && undone.length === 0,
    `${count(s)} of 3 here, ${undone.join("; ") || "none undone"}`,
  );
}

leaveCollab();
await stopServer();
console.log(failures ? `\n${failures} FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
