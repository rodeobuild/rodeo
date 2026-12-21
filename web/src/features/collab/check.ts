// Simulation: several editors change one drawing at once through a fake server
// that orders and rewrites changes as the real one does (server/src/collab.ts),
// with messages delayed at random (each direction stays in order, as over a
// socket). At the end every editor and the server must hold the same bytes.
//
// Before the random run, set pieces: changes all made against the same drawing
// before any reaches the server, then delivered. An agent's step (a class added
// at the top of the file and objects drawn in it at the end) against moves
// anywhere must keep every change. So must two people adding classes, or two
// agents' steps, which meet in the name table: the later is made again on top,
// each class keeping its own name and objects. Two renaming the same class is a
// real clash, turned back.
//
// Then lost connections: what the server sent is gone, and the change being sent never arrived,
// arrived with its answer lost, or arrives after the editor is back and has sent it again. Every
// change must be there, once, with none turned back. A second random run loses connections too.
//
//   cd web && npx tsx src/features/collab/check.ts [file.vwx] [editors] [steps] [seed]

import { readFileSync } from "node:fs";
import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { transformRuns, type Splice } from "@rodeo.build/vwx/splice";
import { Replica, type Incoming, type Outgoing } from "./replica.ts";

const file = process.argv[2] ?? new URL("../../../../samples/sample.vwx", import.meta.url).pathname;
const EDITORS = Number(process.argv[3] ?? 3);
const STEPS = Number(process.argv[4] ?? 400);
let seed = Number(process.argv[5] ?? 7);
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

const bytes = new Uint8Array(readFileSync(file));
let failures = 0;

type ToClient = { t: "ack"; id: number; seq: number } | { t: "reject"; id: number } | { t: "op"; seq: number; op: Incoming };

interface Logged extends Incoming {
  readonly seq: number;
  readonly spans: readonly Splice[];
}

interface Editor {
  readonly n: number;
  readonly session: EditSession;
  readonly replica: Replica;
  /** server → editor, in order */
  readonly inbox: ToClient[];
  /** editor → server, in order */
  readonly outbox: Outgoing[];
  /** sent over a connection since lost, and still on its way to the server */
  readonly late: Outgoing[];
  undone: number;
}

const spansOf = (op: Incoming | Outgoing): Splice[] => op.runs.map((r) => ({ start: r.start, del: r.del, add: r.add.length }));

/** A fake server and its editors, each with the drawing as it opened. */
class World {
  readonly server = { session: openVwx(bytes), log: [] as Logged[], seq: 0, accepted: 0, refused: 0 };
  readonly editors: Editor[] = [];

  constructor(count: number) {
    for (let n = 0; n < count; n++) {
      const session = openVwx(bytes);
      const outbox: Outgoing[] = [];
      const ed: Editor = {
        n,
        session,
        inbox: [],
        outbox,
        late: [],
        undone: 0,
        replica: new Replica(session, 0, {
          send: (op) => outbox.push(op),
          undone: () => ed.undone++,
          queued: () => ed.replica.flush(true),
        }),
      };
      this.editors.push(ed);
    }
  }

  /** The server takes the editor's next change: rewritten past those since its base, or refused. */
  receive(from: Editor): boolean {
    const op = from.outbox.shift();
    if (op) this.order(op, from);
    return op !== undefined;
  }

  /** Takes a change sent over a lost connection: there is no one to answer, and its maker hears of it as the others do. */
  receiveLate(from: Editor): boolean {
    const op = from.late.shift();
    if (op) this.order(op, null);
    return op !== undefined;
  }

  /**
   * The editor's connection is lost and made again: what the server had sent it is gone, and the change
   * it was sending was lost, arrived, or is still to arrive. It takes in what was ordered since the last
   * change it holds, as engine.ts does on welcome.
   */
  reconnect(ed: Editor, sending: "lost" | "arrived" | "late"): void {
    const op = ed.outbox.shift();
    if (op && sending === "arrived") this.order(op, ed);
    if (op && sending === "late") ed.late.push(op);
    ed.inbox.length = 0;
    for (const l of this.server.log) {
      if (l.seq > ed.replica.applied && !ed.replica.remote(l.seq, l)) throw new Error(`editor ${ed.n}: a change turned back here was accepted there`);
    }
    ed.replica.resend();
    ed.replica.flush(true);
  }

  private order(op: Outgoing, from: Editor | null): void {
    const server = this.server;
    const had = server.log.find((l) => l.mark === op.mark);
    if (had) {
      from?.inbox.push({ t: "ack", id: op.id, seq: had.seq });
      return;
    }
    let s: Splice[] | null = spansOf(op);
    for (const prior of server.log) {
      if (prior.seq <= op.base || !s) continue;
      s = transformRuns(s, prior.spans, false);
      if (op.header && prior.header) s = null;
    }
    if (!s) {
      server.refused++;
      from?.inbox.push({ t: "reject", id: op.id });
      return;
    }
    const seq = ++server.seq;
    const runs = op.runs.map((r, i) => ({ start: s[i].start, del: r.del, add: r.add }));
    const incoming: Logged = { seq, spans: s, runs, kind: op.kind, ids: op.ids, header: op.header, mark: op.mark };
    server.log.push(incoming);
    server.accepted++;
    const [first, ...more] = runs;
    server.session.applyRemote({ ...first, ...(more.length ? { more } : {}), kind: op.kind, ids: [...op.ids], header: op.header });
    from?.inbox.push({ t: "ack", id: op.id, seq });
    for (const ed of this.editors) if (ed !== from) ed.inbox.push({ t: "op", seq, op: incoming });
  }

  /** The editor takes the next message from the server. */
  deliver(ed: Editor): boolean {
    const msg = ed.inbox.shift();
    if (!msg) return false;
    if (msg.t === "ack") {
      if (!ed.replica.ack(msg.id, msg.seq)) throw new Error(`editor ${ed.n}: a change turned back here was accepted there`);
    } else if (msg.t === "reject") ed.replica.refused(msg.id);
    else if (!ed.replica.remote(msg.seq, msg.op)) throw new Error(`editor ${ed.n}: a change turned back here was accepted there`);
    ed.replica.flush(true);
    return true;
  }

  /** Lets everything arrive: the server takes each editor's changes in turn, then each editor its messages. */
  settle(): void {
    for (let guard = 0; guard < 100_000; guard++) {
      let moved = false;
      for (const ed of this.editors) moved = this.receiveLate(ed) || moved;
      for (const ed of this.editors) moved = this.receive(ed) || moved;
      for (const ed of this.editors) moved = this.deliver(ed) || moved;
      if (!moved) break;
    }
  }

  /** Whether every editor is idle and holds the server's bytes; logs each. */
  converged(label: string): boolean {
    const want = Buffer.from(this.server.session.doc.toBytes());
    let ok = true;
    for (const ed of this.editors) {
      const same = want.equals(Buffer.from(ed.session.doc.toBytes()));
      if (!same || !ed.replica.idle()) ok = false;
      if (!same || !ed.replica.idle()) console.log(`  ${label}: editor ${ed.n} ${same ? "same as server" : "DIFFERS"}, idle ${ed.replica.idle()}`);
    }
    return ok;
  }
}

/** The first design layer with drawn objects, and its top-level drawn objects. */
function objectsOf(s: EditSession): { layer: string; ids: string[] } {
  const layer = s.doc.layers().find((l) => l.kind === "design" && s.doc.objects(l.id).some((o) => o.shape && !o.parentId))!;
  return { layer: layer.id, ids: s.doc.objects(layer.id).filter((o) => o.shape && !o.parentId).map((o) => o.id) };
}

/** What an agent's script does in one step: a class, and objects drawn in it. */
function agentStep(s: EditSession, name: string, objects = 6): void {
  const { layer } = objectsOf(s);
  s.batch(() => {
    const c = s.createClass(name);
    for (let i = 0; i < objects; i++) s.addObject(layer, { kind: "rect", x0: i * 100, y0: 0, x1: i * 100 + 50, y1: 50 }, c);
  });
}

/**
 * A set piece: each editor makes its changes against the drawing as it opened, before any of them
 * reaches the server; then everything arrives. `undone` is how many changes each editor should
 * have turned back; `classes`, the classes the drawing should end with and how many objects each
 * holds; `symbols`, symbol definitions it should end with.
 */
function setPiece(label: string, edits: ((s: EditSession) => void)[], undone: number[], classes: Record<string, number> = {}, symbols: string[] = []): void {
  const w = new World(edits.length);
  edits.forEach((edit, i) => edit(w.editors[i].session));
  w.settle();
  const got = w.editors.map((ed) => ed.undone);
  const have = new Map(w.server.session.doc.classes().map((c) => [c.name, c.objectCount]));
  const wrong = Object.entries(classes).filter(([name, n]) => have.get(name) !== n);
  for (const [name, n] of wrong) console.log(`  ${label}: class ${name} holds ${have.get(name) ?? "nothing (missing)"}, not ${n}`);
  const defs = new Set(w.server.session.doc.symbolDefs().map((d) => d.name));
  const missing = symbols.filter((name) => !defs.has(name));
  for (const name of missing) console.log(`  ${label}: no symbol ${name}`);
  const ok = w.converged(label) && undone.every((u, i) => u === got[i]) && !wrong.length && !missing.length;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${w.server.accepted} accepted, ${w.server.refused} refused, turned back ${got.join("/")}`);
  if (!ok) failures++;
}

const picks = objectsOf(openVwx(bytes)).ids;
const first = picks[0];
const middle = picks[Math.floor(picks.length / 2)];
const last = picks[picks.length - 1];

setPiece(
  "agent step × moves (first, middle and last object)",
  [(s) => agentStep(s, "Agent A"), (s) => s.moveObjects([first], 10, 0), (s) => s.moveObjects([middle], 0, 10), (s) => s.moveObjects([last], -10, 0)],
  [0, 0, 0, 0],
);
setPiece(
  "moves × agent step (theirs first)",
  [(s) => s.moveObjects([middle, last], 5, 5), (s) => agentStep(s, "Agent B")],
  [0, 0],
);
setPiece(
  "agent step × deletes and moves",
  [(s) => s.deleteObjects([middle]), (s) => agentStep(s, "Agent C", 20), (s) => s.moveObjects([first], 3, 3)],
  [0, 0, 0],
);
setPiece("two people add classes", [(s) => s.createClass("Mine"), (s) => s.createClass("Yours")], [0, 0], { Mine: 0, Yours: 0 });
setPiece("two agents' steps", [(s) => agentStep(s, "Agent D"), (s) => agentStep(s, "Agent E", 4)], [0, 0], { "Agent D": 6, "Agent E": 4 });
setPiece("an agent step × a class added", [(s) => agentStep(s, "Agent F"), (s) => s.createClass("Plain")], [0, 0], { "Agent F": 6, Plain: 0 });
setPiece("three agents' steps", [(s) => agentStep(s, "G1", 2), (s) => agentStep(s, "G2", 3), (s) => agentStep(s, "G3", 4)], [0, 0, 0], { G1: 2, G2: 3, G3: 4 });
setPiece("two classes of one name are one", [(s) => agentStep(s, "Roofs", 2), (s) => agentStep(s, "Roofs", 3)], [0, 0], { Roofs: 5 });
setPiece(
  "one class of a name both added, then changed by the second",
  [
    (s) => agentStep(s, "Trees", 2),
    (s) => {
      agentStep(s, "Trees", 3);
      s.setClassVisibility(s.doc.classes().find((c) => c.name === "Trees")!.index, "grayed");
    },
  ],
  [0, 1],
  { Trees: 5 },
);
setPiece(
  "a name both added, a class and a layer's object",
  [(s) => agentStep(s, "Shared", 1), (s) => s.setObjectName(objectsOf(s).ids[0], "Shared")],
  [0, 0],
  { Shared: 1 },
);
setPiece(
  "two steps each, the second on the first's class",
  [
    (s) => {
      agentStep(s, "H1", 2);
      s.renameClass(s.doc.classes().find((c) => c.name === "H1")!.index, "H1 renamed");
    },
    (s) => {
      agentStep(s, "H2", 3);
      const { layer } = objectsOf(s);
      s.addObject(layer, { kind: "rect", x0: 0, y0: 900, x1: 10, y1: 910 }, s.doc.classes().find((c) => c.name === "H2")!.index);
    },
  ],
  [0, 0],
  { "H1 renamed": 2, H2: 4 },
);
const someClass = (s: EditSession): number => s.doc.classes().find((c) => c.name !== "None")!.index;
setPiece("a rename × a class added", [(s) => s.renameClass(someClass(s), "Renamed"), (s) => s.createClass("Added")], [0, 0], { Renamed: openVwx(bytes).doc.classes().find((c) => c.name !== "None")!.objectCount, Added: 0 });
setPiece("two renames of one class", [(s) => s.renameClass(someClass(s), "One"), (s) => s.renameClass(someClass(s), "Other")], [0, 1], { One: openVwx(bytes).doc.classes().find((c) => c.name !== "None")!.objectCount });
setPiece("two people make symbols", [(s) => s.createSymbol([first], "Sym A"), (s) => s.createSymbol([last], "Sym B")], [0, 0], {}, ["Sym A", "Sym B"]);
setPiece("a symbol × an agent step", [(s) => s.createSymbol([middle], "Sym C"), (s) => agentStep(s, "Agent S")], [0, 0], { "Agent S": 6 }, ["Sym C"]);
setPiece("two symbols of one name", [(s) => s.createSymbol([first], "Bench"), (s) => s.createSymbol([last], "Bench")], [0, 0], {}, ["Bench", "Bench (2)"]);

// ---- lost connections ----

for (const sending of ["lost", "arrived", "late"] as const) {
  const w = new World(2);
  const [a, b] = w.editors;
  // the first is being sent when the connection goes; the others are made on top of it meanwhile
  agentStep(a.session, "Offline", 2);
  a.session.moveObjects([first], 7, 0);
  agentStep(a.session, "Later", 3);
  b.session.moveObjects([last], 0, 7);
  w.receive(b);
  w.reconnect(a, sending);
  w.settle();
  const have = new Map(w.server.session.doc.classes().map((c) => [c.name, c.objectCount]));
  const label = `connection lost, the change being sent ${sending === "late" ? "arrives late" : sending}`;
  const ok = w.converged(label) && have.get("Offline") === 2 && have.get("Later") === 3 && w.server.accepted === 4 && a.undone === 0 && b.undone === 0;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${w.server.accepted} accepted of 4, turned back ${a.undone}/${b.undone}, classes hold ${have.get("Offline")} and ${have.get("Later")}`);
  if (!ok) failures++;
}

// ---- the random runs ----

function edit(ed: Editor): void {
  const s = ed.session;
  const layer = s.doc.layers().find((l) => l.kind === "design")!;
  const objs = s.doc.objects(layer.id).filter((o) => o.shape && !o.parentId);
  const o = objs.length ? pick(objs) : null;
  const r = rand();
  try {
    if (r < 0.3 && o) s.moveObjects([o.id], Math.round(rand() * 200 - 100), Math.round(rand() * 200 - 100));
    else if (r < 0.5) s.addObject(layer.id, { kind: "rect", x0: rand() * 1e4, y0: rand() * 1e4, x1: 1e4 + rand() * 1e3, y1: 1e4 + rand() * 1e3 });
    else if (r < 0.6 && o) s.deleteObjects([o.id]);
    else if (r < 0.7 && o) s.duplicateObjects([o.id], 50, 50);
    else if (r < 0.8 && s.canUndo()) s.undo();
    else if (r < 0.85 && s.canRedo()) s.redo();
    else if (r < 0.87) s.createClass(`Sim ${ed.n}-${Math.floor(rand() * 1e6)}`);
    // agents often pick the same names: those make one class
    else if (r < 0.91) agentStep(s, rand() < 0.5 ? pick(["Trees", "Roofs", "3D"]) : `Agent ${ed.n}-${Math.floor(rand() * 1e6)}`, 3);
    else if (r < 0.92) s.renameClass(pick(s.doc.classes().filter((c) => c.name !== "None")).index, `Renamed ${ed.n}-${Math.floor(rand() * 1e6)}`);
    else if (r < 0.96 && objs.length > 1) s.groupObjects([objs[0].id, objs[1].id]);
    else if (o) s.setAttributes([o.id], { penColor: Math.floor(rand() * 200) } as never);
  } catch (err) {
    // some edits don't apply to some objects (a group's attributes...): that's the editor's business, not the sync's
    if (!(err instanceof Error)) throw err;
  }
}

/** Random edits, sends and deliveries, then everything arrives; `losses` is how often a step is a lost connection instead. */
function randomRun(label: string, losses: number): void {
  const t0 = performance.now();
  const w = new World(EDITORS);
  let lost = 0;
  for (let i = 0; i < STEPS; i++) {
    const ed = pick(w.editors);
    if (losses && rand() < losses) {
      w.reconnect(ed, pick(["lost", "arrived", "late"]));
      lost++;
      continue;
    }
    const r = rand();
    if (r < 0.35) edit(ed);
    else if (r < 0.7) w.deliver(ed);
    else if (!w.receiveLate(ed)) w.receive(ed);
  }
  w.settle();
  const marks = new Set(w.server.log.map((l) => l.mark));
  const ok = w.converged(label) && marks.size === w.server.log.length;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${label}: ${w.server.accepted} accepted, ${w.server.refused} refused, ${lost} connections lost, turned back ${w.editors.map((ed) => ed.undone).join("/")}, ${((performance.now() - t0) / 1000).toFixed(1)} s`,
  );
  if (!ok) failures++;
}

randomRun("random run", 0);
randomRun("random run with lost connections", 0.08);
console.log(failures ? `${failures} FAILED` : "converged");
process.exitCode = failures ? 1 : 0;
