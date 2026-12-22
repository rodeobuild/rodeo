// The live-collaboration engine: keeps an open cloud drawing in step with
// everyone else editing it, over the server's socket (docs/PLATFORM.md, "Live
// collaboration"). The collab feature's UI (avatars, cursors, follow) and crit
// mode use the API below; the collab feature starts it when a cloud drawing opens.
//
// Every change is the runs of the record list it replaced (packages/vwx/src/splice.ts).
// Local changes apply at once and are sent one at a time; the server orders
// them with everyone else's. A change from someone else that arrives while ours
// are unconfirmed is rewritten past ours (theirs first, as the server ordered
// it); a change of ours that touches the same records as theirs is turned back
// here and refused there, so every editor ends with the same bytes.
//
// Project Sharing: layers checked out by someone else can't be changed here.
// While someone else holds one, the session's layer guard refuses such a change
// before it is made (or sent), with an error naming the layer and its holder.

import { appContext, documentSource } from "../../app/ext.ts";
import { keepCopyOf } from "../../app/recovery.ts";
import { store } from "../../app/state.ts";
import { toast } from "../../app/toast.ts";
import { documentBytes } from "../../app/writeOut.ts";
import type { EditSession } from "@rodeo.build/vwx";
import { ApiError, collabUrl, files, type Progress } from "../../platform/api.ts";
import {
  BIG_DRAWING,
  COLLAB_PROTOCOL,
  type Checkout,
  type Comment,
  type Peer,
  type Presence,
  type Role,
  type ServerMessage,
  type WireOp,
  type WireRun,
} from "../../platform/protocol.ts";
import type { Run } from "@rodeo.build/vwx/splice";
import { Replica, type Incoming, type Outgoing } from "./replica.ts";

export type CollabStatus = "connecting" | "live" | "offline";

/** A copy of the drawing and the last change it holds. */
export interface WrittenOut {
  readonly bytes: Uint8Array;
  readonly seq: number | null;
}

export interface CollabSession {
  readonly fileId: string;
  /** this client as the others see it */
  readonly you: Peer;
  readonly role: Role;
  status(): CollabStatus;
  /** everyone else in the drawing now */
  peers(): readonly Peer[];
  /** where a peer is and what they look at (null before they've said) */
  presence(clientId: string): Presence | null;
  /** Merges into what this client tells the others (sent at most ~15 times a second). */
  setPresence(p: Partial<Presence>): void;
  /**
   * Saves a version holding every change so far (waits for this client's changes to be accepted
   * first, and for a save under way). `written`: the drawing already written out, at `heldSeq()`,
   * which saves writing it out again if nothing has changed since.
   */
  saveVersion(label?: string, onProgress?: Progress, written?: WrittenOut): Promise<void>;
  /** The last change a copy of the drawing written out now holds exactly; null while changes of ours are on their way. */
  heldSeq(): number | null;
  /** Autosave has stopped (with why; `plan`: this user's plan is why), or is working again (null). */
  onAutosave(fn: (stopped: string | null, plan: boolean) => void): () => void;
  /** Called when peers join, leave or move; returns a function that stops it. */
  onPeers(fn: () => void): () => void;
  onStatus(fn: (s: CollabStatus) => void): () => void;
  /** Crit comments created, changed or deleted by anyone (deleted: { id, deleted: true }). */
  onComment(fn: (c: Comment | { id: string; deleted: true }) => void): () => void;
  /** Called when a change of this client's is refused because someone changed the same thing first. */
  onRejected(fn: (reason: string) => void): () => void;
  /** The layers checked out now (Project Sharing), as the server last said. */
  checkouts(): readonly Checkout[];
  /** Checks layers out for this member alone; those someone else holds stay theirs. False when not connected. */
  checkOut(layerIds: readonly string[]): boolean;
  /** Gives layers back: one's own, or anyone's for the drawing's owner. False when not connected. */
  release(layerIds: readonly string[]): boolean;
  /** Called when layers are checked out or released, by anyone. */
  onCheckouts(fn: () => void): () => void;
  /** Whether every change of this client's has been accepted (none queued or on its way). */
  settled(): boolean;
  leave(): void;
}

/** The server's copy of a drawing as one here holds it: a version, and the last change made since that is in it. */
export interface ServerCopy {
  readonly versionId: string;
  readonly collabSeq: number;
}

let active: CollabSession | null = null;
/** the live session being joined, until the server has welcomed this client */
let joining: CollabSession | null = null;
/** settles when the last join started has ended, however it went */
let joinEnded: Promise<unknown> = Promise.resolve();
/** the longest a save waits for that */
const JOIN_WAIT_MS = 10_000;

/**
 * Which copy of the server's each open cloud drawing holds exactly, by its edit session: the version it was
 * opened from, then where it left its live session. Null while it is in one, and once it has changes the
 * server never had (edited outside a live session, or left one with some unsent): it can't join then, as
 * those changes would never be sent and later ones would land on the wrong records.
 */
const copies = new WeakMap<EditSession, { readonly at: ServerCopy | null; readonly stop: () => void }>();

function holdCopy(session: EditSession, at: ServerCopy | null): void {
  copies.get(session)?.stop();
  copies.set(session, { at, stop: at ? session.onStep(() => holdCopy(session, null)) : () => {} });
}

/** Notes the version a cloud drawing was opened from, the first time it is shown. */
export function openedFrom(session: EditSession, at: ServerCopy): void {
  if (!copies.has(session)) holdCopy(session, { versionId: at.versionId, collabSeq: at.collabSeq });
}

/** The server's copy `session` can join its live session from, or null when it can't. */
export function resumeOf(session: EditSession): ServerCopy | null {
  return copies.get(session)?.at ?? null;
}

const listeners = new Set<(s: CollabSession | null) => void>();

/** The live session for the open drawing, or null. */
export function collab(): CollabSession | null {
  return active;
}

/** Calls `fn` now and whenever a live session starts or ends. */
export function onCollab(fn: (s: CollabSession | null) => void): () => void {
  listeners.add(fn);
  fn(active);
  return () => listeners.delete(fn);
}

export function setActive(s: CollabSession | null): void {
  active = s;
  for (const fn of [...listeners]) fn(s);
}

/** Leaves the live session, one still being joined included. */
export function leaveCollab(): void {
  joining?.leave();
  active?.leave();
}

/**
 * A drawing's live session for a save to go through, once a join under way has ended; null when it has none.
 * A save that went up on its own meanwhile would come from outside the session, and send this client, which
 * has joined by then, back to the server's copy along with everyone else.
 */
export async function collabToSave(fileId: string): Promise<CollabSession | null> {
  if (joining?.fileId === fileId) {
    let timer = 0;
    await Promise.race([joinEnded, new Promise((r) => (timer = window.setTimeout(r, JOIN_WAIT_MS)))]);
    clearTimeout(timer);
  }
  return active?.fileId === fileId ? active : null;
}

/** Whether the drawing in front has changes its live session hasn't accepted, or that wait for it to be joined. */
export function sendingChanges(): boolean {
  return (joining ?? active)?.settled() === false;
}

/** Joins the live session of a cloud drawing that holds the server's copy `at`. Null when it was left before it was joined. */
export function startCollab(fileId: string, session: EditSession, at: ServerCopy): Promise<CollabSession | null> {
  leaveCollab();
  const live = new Live(fileId, session, at);
  joining = live;
  const joined = live.connect().then(
    (welcomed) => {
      if (!welcomed) return null;
      joining = null;
      setActive(live);
      return live;
    },
    (err: unknown) => {
      live.leave();
      throw err;
    },
  );
  joinEnded = joined.catch(() => undefined);
  return joined;
}

// ---- records on the wire --------------------------------------------------------

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A change as the server sends it, records and header bytes decoded. */
function incoming(op: WireOp): Incoming {
  const header = op.header && { at: op.header.at, bytes: fromBase64(op.header.bytes) };
  const run = (r: WireRun): Run<Uint8Array> => ({ start: r.start, del: r.del, add: r.add.map(fromBase64) });
  return { runs: [run(op), ...(op.more ?? []).map(run)], kind: op.kind, ids: op.ids, header, mark: op.mark };
}

/** A change of ours as the server takes it: its first run, the others in `more`, records base64. */
function outgoing(op: Outgoing): WireOp {
  const header = op.header && { at: op.header.at, bytes: toBase64(op.header.bytes) };
  const [first, ...rest] = op.runs.map((r): WireRun => ({ start: r.start, del: r.del, add: r.add.map(toBase64) }));
  return { ...first, ...(rest.length ? { more: rest } : {}), kind: op.kind, ids: op.ids, header, mark: op.mark };
}

const OUTDATED = "Rodeo was updated: reload the page to keep editing with others";

const PRESENCE_MS = 66;
const RETRY_MS = [1000, 2000, 5000, 10000];
const QUIET_WAIT_MS = 10_000;

const EMPTY_PRESENCE: Presence = { mode: "2d", layerId: null, cursor: null, selection: [], view: null, camera: null, pointer3d: null };

class Live implements CollabSession {
  you: Peer = { clientId: "", userId: "", name: "", color: "#888", avatarUrl: null, role: "viewer" };
  private ws: WebSocket | null = null;
  private state: CollabStatus = "connecting";
  private readonly others = new Map<string, Peer>();
  private readonly where = new Map<string, Presence>();
  private readonly replica: Replica;
  private mine: Presence = EMPTY_PRESENCE;
  private presenceTimer = 0;
  private presenceDue = false;
  private retry = 0;
  private retryTimer = 0;
  private closed = false;
  /** ends connect(): true once the server has welcomed this client, false when it left first */
  private joined: ((welcomed: boolean) => void) | null = null;
  private readonly peerFns = new Set<() => void>();
  private readonly statusFns = new Set<(s: CollabStatus) => void>();
  private readonly commentFns = new Set<(c: Comment | { id: string; deleted: true }) => void>();
  private readonly rejectFns = new Set<(reason: string) => void>();
  private readonly autosaveFns = new Set<(stopped: string | null, plan: boolean) => void>();
  /** saves under way or waiting their turn */
  private saving = 0;
  private lastSave: Promise<unknown> = Promise.resolve();
  /** autosave has stopped, and the user has been told */
  private autosaveStopped = false;
  /** the drawing is more than the cloud takes: nothing can be done by asking again */
  private tooLarge = false;
  private readonly checkoutFns = new Set<() => void>();
  private held: readonly Checkout[] = [];
  private readonly onUnload = (e: Event): void => {
    // the changes are on the server: closing the tab loses nothing, so the editor's own "unsaved changes" prompt stays quiet
    if (this.state === "live" && this.replica.idle()) e.stopImmediatePropagation();
  };

  /** the latest version whose changes are all in this copy: where a lost connection is taken up from */
  private versionId: string;
  /** the server last connected to keeps each change's mark */
  private marks = false;

  constructor(
    readonly fileId: string,
    private readonly session: EditSession,
    at: ServerCopy,
  ) {
    this.versionId = at.versionId;
    this.replica = new Replica(session, at.collabSeq, {
      send: (op) => this.send({ t: "op", id: op.id, base: op.base, op: outgoing(op) }),
      undone: (why) =>
        this.rejected(
          why === "clash"
            ? "Your change clashed with someone else’s edit and was undone"
            : why === "lost"
              ? "Your last change didn't reach the server and was undone"
              : this.role === "viewer" || this.role === "reviewer"
                ? "This drawing is view only for you"
                : "Your change couldn't be applied and was undone",
        ),
      queued: () => this.replica.flush(this.state === "live"),
    });
    // from here the replica keeps track of what the copy holds
    holdCopy(session, null);
    window.addEventListener("beforeunload", this.onUnload, true);
  }

  get role(): Role {
    return this.you.role;
  }

  status(): CollabStatus {
    return this.state;
  }

  peers(): readonly Peer[] {
    return [...this.others.values()];
  }

  presence(clientId: string): Presence | null {
    return this.where.get(clientId) ?? null;
  }

  onPeers(fn: () => void): () => void {
    this.peerFns.add(fn);
    return () => this.peerFns.delete(fn);
  }

  onStatus(fn: (s: CollabStatus) => void): () => void {
    this.statusFns.add(fn);
    return () => this.statusFns.delete(fn);
  }

  onComment(fn: (c: Comment | { id: string; deleted: true }) => void): () => void {
    this.commentFns.add(fn);
    return () => this.commentFns.delete(fn);
  }

  onAutosave(fn: (stopped: string | null, plan: boolean) => void): () => void {
    this.autosaveFns.add(fn);
    return () => this.autosaveFns.delete(fn);
  }

  onRejected(fn: (reason: string) => void): () => void {
    this.rejectFns.add(fn);
    return () => this.rejectFns.delete(fn);
  }

  // ---- project sharing ---------------------------------------------------------------

  checkouts(): readonly Checkout[] {
    return this.held;
  }

  checkOut(layerIds: readonly string[]): boolean {
    return this.sendIfLive({ t: "checkout", layers: [...layerIds] });
  }

  release(layerIds: readonly string[]): boolean {
    return this.sendIfLive({ t: "release", layers: [...layerIds] });
  }

  onCheckouts(fn: () => void): () => void {
    this.checkoutFns.add(fn);
    return () => this.checkoutFns.delete(fn);
  }

  private setCheckouts(list: readonly Checkout[]): void {
    this.held = list;
    // guarded only while someone else holds a layer, so other edits don't pay for the look-up
    const others = list.some((c) => c.userId !== this.you.userId);
    this.session.setLayerGuard(others ? (ids) => this.refusal(ids) : null);
    for (const fn of [...this.checkoutFns]) fn();
  }

  /** Why a change touching these layers can't be made here: the first held by someone else, by name. */
  private refusal(layerIds: readonly string[]): string | null {
    const k = this.held.find((c) => c.userId !== this.you.userId && layerIds.includes(c.layerId));
    if (!k) return null;
    const layer = this.session.doc.layers().find((l) => l.id === k.layerId)?.name ?? "That layer";
    return `${layer} is checked out by ${k.name}`;
  }

  private sendIfLive(msg: unknown): boolean {
    if (this.state !== "live" || this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  // ---- connection ----------------------------------------------------------------

  /** Opens the socket and resolves once the server has welcomed this client (true), or it has left (false). */
  connect(): Promise<boolean> {
    return new Promise((resolve, reject) => {
      this.joined = resolve;
      this.open(reject);
    });
  }

  private open(failed?: (err: Error) => void): void {
    this.setStatus("connecting");
    const ws = new WebSocket(collabUrl(this.fileId));
    this.ws = ws;
    let welcomed = false;
    ws.onopen = () => ws.send(JSON.stringify({ t: "hello", versionId: this.versionId, proto: COLLAB_PROTOCOL }));
    ws.onmessage = (e) => {
      if (this.closed || this.ws !== ws) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.t === "welcome") welcomed = true;
      try {
        this.receive(msg);
      } catch (err) {
        this.leave();
        const error = new Error("A shared edit couldn't be applied. Keep a copy, then reopen the cloud drawing.");
        this.rejected(error.message);
        failed?.(error);
        console.warn("openvwx: collaboration stopped after an application failure", err);
      }
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      const outdated = e.code === 4003 && e.reason === "outdated";
      if (!welcomed && failed) {
        failed(new Error(outdated ? OUTDATED : e.code === 1006 ? "the server could not be reached" : e.reason || `closed (${e.code})`));
        return;
      }
      // 4003: removed from the drawing, or this page is older than the server ("outdated")
      if (e.code === 4003) {
        if (outdated) this.rejected(OUTDATED);
        this.leave();
        return;
      }
      this.setStatus("offline");
      this.retryTimer = window.setTimeout(() => this.open(), RETRY_MS[Math.min(this.retry++, RETRY_MS.length - 1)]);
    };
  }

  settled(): boolean {
    return this.replica.idle();
  }

  leave(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.presenceTimer);
    this.replica.stop();
    // a change still unsent is dropped, so the copy is no longer the server's at `applied`
    if (this.replica.idle()) holdCopy(this.session, { versionId: this.versionId, collabSeq: this.replica.applied });
    this.session.setLayerGuard(null);
    window.removeEventListener("beforeunload", this.onUnload, true);
    this.ws?.close(1000);
    this.ws = null;
    this.setStatus("offline");
    if (joining === this) joining = null;
    if (active === this) setActive(null);
    this.joined?.(false);
    this.joined = null;
  }

  private send(msg: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private setStatus(s: CollabStatus): void {
    if (this.state === s) return;
    this.state = s;
    for (const fn of [...this.statusFns]) fn(s);
  }

  private peersChanged(): void {
    for (const fn of [...this.peerFns]) fn();
  }

  // ---- messages --------------------------------------------------------------------

  private receive(msg: ServerMessage): void {
    switch (msg.t) {
      case "welcome":
        this.welcome(msg);
        break;
      case "reload":
        void this.reload();
        break;
      case "ack":
        // accepted there after being turned back here: the copies differ, so start again from the server's
        if (!this.replica.ack(msg.id, msg.seq)) void this.reload();
        else this.replica.flush(true);
        break;
      case "reject":
        if (msg.reason === "stale") {
          void this.reload();
          break;
        }
        this.replica.refused(msg.id);
        this.replica.flush(true);
        break;
      case "op":
        if (!this.replica.remote(msg.seq, incoming(msg.op))) void this.reload();
        else this.replica.flush(true);
        break;
      case "saved":
        if (this.replica.applied >= msg.seq) this.versionId = msg.versionId;
        break;
      case "presence":
        this.where.set(msg.clientId, msg.p);
        this.peersChanged();
        break;
      case "join":
        this.others.set(msg.peer.clientId, msg.peer);
        this.peersChanged();
        break;
      case "leave":
        this.others.delete(msg.clientId);
        this.where.delete(msg.clientId);
        this.peersChanged();
        break;
      case "save-request":
        if (this.role === "owner" || this.role === "editor") void this.autosave();
        break;
      case "save-blocked":
        if (this.role === "owner") this.setAutosaveStopped(msg.error, true);
        else this.setAutosaveStopped("The drawing's owner has no room left on their plan.");
        break;
      case "comment":
        for (const fn of [...this.commentFns]) fn(msg.comment);
        break;
      case "comment-deleted":
        for (const fn of [...this.commentFns]) fn({ id: msg.id, deleted: true });
        break;
      case "checkouts":
        this.setCheckouts(msg.checkouts);
        break;
      case "error":
        console.warn("openvwx: collaboration server:", msg.error);
        break;
      case "pong":
        break;
    }
  }

  private welcome(msg: Extract<ServerMessage, { t: "welcome" }>): void {
    this.you = msg.you;
    this.others.clear();
    for (const p of msg.peers) this.others.set(p.clientId, p);
    this.where.clear();
    for (const [id, p] of Object.entries(msg.presence)) this.where.set(id, p);
    // a change sent before the connection dropped may or may not have reached the server: its mark tells it
    // from the others' in the catch-up, and it is sent again if it isn't there. Without marks it (and what
    // was built on it) is turned back
    if (!this.marks) this.replica.dropInFlight();
    this.marks = msg.marks === true;
    for (const { seq, op } of msg.ops) {
      if (this.replica.remote(seq, incoming(op))) continue;
      void this.reload();
      return;
    }
    this.replica.applied = Math.max(this.replica.applied, msg.seq);
    this.replica.resend();
    this.setCheckouts(msg.checkouts ?? []);
    this.retry = 0;
    this.setStatus("live");
    this.peersChanged();
    this.sendPresence();
    this.replica.flush(true);
    this.joined?.(true);
    this.joined = null;
  }

  /**
   * The room has moved past what this copy can be caught up from: open the drawing again. Changes here
   * that the server never had can't go into the new copy, so this one is kept for File > Recover Drawings….
   */
  private async reload(): Promise<void> {
    const ctx = appContext();
    const source = documentSource();
    const name = store.fileName;
    this.leave();
    if (!ctx || !source || store.session?.doc !== this.session.doc) return;
    try {
      const content = await files.content(this.fileId);
      if (!resumeOf(this.session)) {
        await keepCopyOf(this.session, name);
        toast("Some changes couldn't be sent. They're kept in File › Recover Drawings…", "error");
      }
      this.session.markSaved();
      await ctx.openDocument(content.bytes, name, {
        source: { ...source, versionId: content.versionId, collabSeq: content.collabSeq } as typeof source,
        keepPlace: true,
      });
    } catch (err) {
      console.warn("openvwx: could not reopen the drawing", err);
      if (!resumeOf(this.session)) toast("Some changes never reached the live session. Reopen it from the cloud.", "error");
    }
  }

  private rejected(text: string): void {
    for (const fn of [...this.rejectFns]) fn(text);
  }

  // ---- presence ----------------------------------------------------------------------

  setPresence(p: Partial<Presence>): void {
    this.mine = { ...this.mine, ...p };
    this.presenceDue = true;
    if (!this.presenceTimer) this.presenceTimer = window.setTimeout(() => this.sendPresence(), PRESENCE_MS);
  }

  private sendPresence(): void {
    this.presenceTimer = 0;
    if (!this.presenceDue && this.state === "live") return;
    this.presenceDue = false;
    this.send({ t: "presence", p: this.mine });
  }

  // ---- versions ----------------------------------------------------------------------

  saveVersion(label?: string, onProgress?: Progress, written?: WrittenOut): Promise<void> {
    return this.queueSave(false, label, onProgress, written);
  }

  heldSeq(): number | null {
    return this.replica.idle() ? this.replica.applied : null;
  }

  /** The server asked for a version. It asks again if none has arrived, as during a long upload: that one is still coming. */
  private async autosave(): Promise<void> {
    if (this.saving > 0 || this.tooLarge) return;
    try {
      await this.queueSave(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "too_large") {
        this.tooLarge = true;
        this.setAutosaveStopped(`${err.message}.`);
      }
      // refused for the owner's plan: the server has heard, and answers with save-blocked
      console.warn("openvwx: autosave failed:", err);
    }
  }

  private setAutosaveStopped(why: string | null, plan = false): void {
    if (this.autosaveStopped === (why !== null)) return;
    this.autosaveStopped = why !== null;
    for (const fn of [...this.autosaveFns]) fn(why, plan);
  }

  /** Saves run one at a time: each writes all of the drawing out, and a large one takes minutes to send. */
  private queueSave(autosave: boolean, label?: string, onProgress?: Progress, written?: WrittenOut): Promise<void> {
    this.saving++;
    const run = this.lastSave.then(() => this.writeVersion(autosave, label, onProgress, written));
    this.lastSave = run.catch(() => undefined);
    return run.finally(() => {
      this.saving--;
    });
  }

  private async writeVersion(autosave: boolean, label?: string, onProgress?: Progress, written?: WrittenOut): Promise<void> {
    // a version must hold exactly the changes up to a confirmed seq: wait until ours are all confirmed
    const until = Date.now() + QUIET_WAIT_MS;
    while (!this.replica.idle()) {
      if (this.closed || Date.now() > until) throw new Error("changes are still being sent");
      await new Promise((r) => setTimeout(r, 100));
    }
    const seq = this.replica.applied;
    const bytes = written?.seq === seq ? written.bytes : await documentBytes(this.session);
    let versionId: string;
    try {
      const kind = !autosave ? undefined : bytes.length > BIG_DRAWING ? "replace" : "keep";
      versionId = (await files.save(this.fileId, bytes, { collabSeq: seq, label, autosave: kind, onProgress })).version.id;
    } catch (err) {
      // someone else in the session saved a newer version, which holds every change of ours confirmed by now
      if (label || !(err instanceof ApiError && err.code === "conflict")) throw err;
      if (seq === this.replica.applied && this.replica.idle()) this.session.markSaved();
      return;
    }
    this.tooLarge = false;
    this.setAutosaveStopped(null);
    // edits made while the bytes were sent are newer than the saved version
    if (seq === this.replica.applied && this.replica.idle()) this.session.markSaved();
    this.send({ t: "saved", seq, versionId });
  }
}
