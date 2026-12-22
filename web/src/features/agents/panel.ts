// The Agents panel: a chat with the agent that works in the open drawing. The user's messages
// (with pictures and files attached, and the objects they had selected) go to the planner. Its
// reply streams in as it is written; what it does on the way (its thinking, each tool it calls,
// its subagents) is a short list that folds away into one line when the answer is in, with the
// pictures it took and the files it made left out beside the answer. The chat knows where the
// user is: the selection shows as a chip in the message box and goes with the message, the agent
// can ask them to point at something in the drawing and waits while they do, an object its answer
// names is a chip that shows the object, and a turn that changed the drawing can be undone in one
// press. A line over the message box says what the agent is doing and for how long, and the next
// message can be written while it works. Conversations are kept (threads.ts) and can be picked up again. The agents run through the Rodeo server
// only, on the models it picks: the user signs in, and where the server sells them by AI credit
// the panel shows the balance, what each message cost, and the top-ups when it runs low.
// The engine (agent.ts, the tools, the API's docs) loads with the first message.
// Each open drawing has a chat of its own, and the panel shows the one in front: an agent goes on
// working in its drawing when another tab comes to the front, so several work at once. Each
// drawing's tab shows what its agent is doing (at work, waiting for its tab, finished), and the
// panel's top line names the drawing its chat works in and the other agents at work.

import { h } from "../../app/dom.ts";
import { appContext, onDrawingClosed, redrawTabs, registerCloseGuard, registerTabMark, type DrawingRef, type TabMark } from "../../app/ext.ts";
import { downloadBlob } from "../../app/fileio.ts";
import { openContextMenu, type Row as MenuRow } from "../../app/menu.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { currentUser, onUser, refreshUser, serverConfig } from "../../platform/api.ts";
import type { ServerConfig } from "../../platform/protocol.ts";
import { inShell } from "../../platform/shell.ts";
import { appServer } from "../../platform/shellNet.ts";
import { formatCredit, openCreditDialog, pricing, sellsHere, topUpButtons } from "../account/credit.ts";
import { config, onConfig } from "../account/config.ts";
import { requireSignIn } from "../account/signin.ts";
import { plusOfferButton } from "../account/supporter.ts";
import { welcomeLine } from "../account/welcome.ts";
import type { AgentEvent, RunTarget } from "./agent.ts";
import { CACHE_MS, isDropped, picturesAfter, TOOL_PICTURES, trimPoint } from "./history.ts";
import { selectionKinds, selectionLabel, objectLabel } from "./context.ts";
import type { ChatMessage, ContentPart, Usage } from "./llm.ts";
import type { Picture } from "./look.ts";
import { agentMark } from "./mark.ts";
import { renderMarkdown } from "./markdown.ts";
import { clickedPlace, flashObjects, pointAtObjects, revealObjects, setPill, type Pill } from "./presence.ts";
import { agentSettings, shortModel } from "./settings.ts";
import { deleteThread, listThreads, loadThread, newThread, saveThread, titleFrom, type Thread } from "./threads.ts";
import type { OutFile, PickAnswer, PickRequest } from "./tools.ts";

const ICONS = {
  send: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3.5M3.5 8 8 3.5 12.5 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  stop: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.2" fill="currentColor"/></svg>',
  attach: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 5.5 6 10a1.4 1.4 0 0 0 2 2l4.6-4.6a2.8 2.8 0 0 0-4-4L4 8a4.2 4.2 0 0 0 6 6l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  chevron: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.8 6.3 5 8.4l4.2-4.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cross: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.8 3.8 8.2 8.2M8.2 3.8 3.8 8.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  file: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5h4l2.5 2.5v6.5H3z M7 1.5V4h2.5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>',
  /** an object of the drawing (a chip that shows it), a layer, and the selection */
  object: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.4 10.2 3.7v4.6L6 10.6 1.8 8.3V3.7zM1.8 3.7 6 6l4.2-2.3M6 6v4.6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>',
  layer: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.8 10.5 4 6 6.2 1.5 4zM1.5 6.3 6 8.5l4.5-2.2M1.5 8.4 6 10.6l4.5-2.2" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>',
  selection: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 3.5V2h1.5M5 2h2M8.5 2H10v1.5M10 5v2M10 8.5V10H8.5M7 10H5M3.5 10H2V8.5M2 7V5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>',
  copy: '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="4" y="4" width="6.2" height="6.2" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M8 2.4V2.2a.9.9 0 0 0-.9-.9H2.7a.9.9 0 0 0-.9.9v4.4a.9.9 0 0 0 .9.9H3" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>',
  undo: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.4 2.2 2 4.6 4.4 7M2.2 4.6h4.6a3 3 0 0 1 0 6H5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  redo: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.6 2.2 10 4.6 7.6 7M9.8 4.6H5.2a3 3 0 0 0 0 6H7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  taller: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M5.2 5 8 2.2 10.8 5M5.2 11 8 13.8 10.8 11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shorter: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8v4.4M8 9.8v4.4M5.2 3.8 8 6.6l2.8-2.8M5.2 12.2 8 9.4l2.8 2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2v3.2a2 2 0 0 0 2 2h5M7.4 5 9.6 7.2 7.4 9.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  /** marks on a drawing's tab: its agent at work, waiting for the tab, finished, stopped by an error */
  working: '<svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.6"/><path d="M7 2a5 5 0 0 1 5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  waiting: '<svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.6" fill="currentColor"/><path d="M5.6 4.8v4.4M8.4 4.8v4.4" style="stroke:var(--surface)" stroke-width="1.5" stroke-linecap="round"/></svg>',
  done: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.2l1.5 4.3 4.3 1.5-4.3 1.5L7 12.8 5.5 8.5 1.2 7l4.3-1.5z" fill="currentColor"/></svg>',
  failed: '<svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.6" fill="currentColor"/><path d="M7 4.2v3.4" style="stroke:var(--surface)" stroke-width="1.6" stroke-linecap="round"/><circle cx="7" cy="9.9" r=".95" style="fill:var(--surface)"/></svg>',
};

/** How a chat's last run ended, until the user has seen it, or what its run is doing now. */
export type ChatState = "idle" | "working" | "waiting" | "done" | "failed";

/** A drawing's conversation with its agent, as the panel shows it while that drawing is in front. */
interface Chat {
  readonly root: HTMLElement;
  /** the drawing it works in; null while none is open */
  drawing(): DrawingRef | null;
  state(): ChatState;
  /** the first call its run waits on, while the state is "waiting": what it will do, and the drawing that must be in front */
  waitingFor(): { label: string; drawing: DrawingRef } | null;
  /** what its agent is asking the user to point at in the drawing, while it waits for that; null when it asks nothing */
  asking(): string | null;
  /** what the pill over its drawing says now: what the agent is doing, what it asks for, or how its run just ended; null for nothing */
  pill(): Pill | null;
  /** what a call of its run waits to do once `d` is in front, or null when none does */
  waitsFor(d: DrawingRef): string | null;
  /** whether it has nothing in it yet */
  empty(): boolean;
  stop(): void;
  /** the conversation goes on in `d` (its drawing opened again in its place) */
  rebind(d: DrawingRef): void;
  /** its drawing is in front: how its last run ended has been seen */
  seen(): void;
  /** the server's terms or the user's credit changed */
  refresh(): void;
  /** draws the top line again: its drawing and the agents at work in others */
  where(): void;
  showThread(t: Thread): Promise<void>;
  /** sends `text` as the next message, or leaves it in the box while a run is going */
  ask(text: string): void;
  /** its root left the panel for good (its drawing closed) */
  dispose(): void;
}

/** The server's agents and the user's credit, shared by every drawing's chat. */
const shared: { loaded: boolean; hasServer: boolean; serverAi: ServerConfig["ai"]; balance: number | null } = { loaded: false, hasServer: false, serverAi: null, balance: null };

/** Each open drawing's chat, by drawing; the key null holds the one shown while none is open. */
const chats = new Map<DrawingRef | null, Chat>();
let host: HTMLElement | null = null;

const TALL_KEY = "openvwx.agents.tall";
/** the chat takes the whole height of its side of the window, the palettes it shares the side with put away while it does (agents.css) */
let tall = false;
try {
  tall = localStorage.getItem(TALL_KEY) === "1";
} catch {
  // storage blocked: it starts as a palette among the others
}
const tallWatchers = new Set<() => void>();

function setTall(on: boolean): void {
  tall = on;
  try {
    localStorage.setItem(TALL_KEY, on ? "1" : "0");
  } catch {
    // for this visit only
  }
  for (const fn of tallWatchers) fn();
}

/** What an empty chat offers to ask, by where the user is: with objects selected, in a drawing with something drawn, or on a blank one. */
const SUGGESTIONS = {
  selection: ["What is this?", "Make this 3D", "Show me this from every side"],
  drawing: ["What's in this drawing?", "Take me round the model", "Check the class names for typos and inconsistencies", "Export the sheet layers as a PDF"],
  blank: ["Build a small house", "Draw a 4 × 5 m room with a door and a window", "Write a plug-in that numbers the selected objects"],
} as const;

/** characters of a tool's input and result shown on its card */
const DETAIL_CHARS = 6000;
/** how the editor's state at the end of each message the user sent begins (prompt.ts stateNote) */
const NOW = "## Now\n";
/** how often streamed text is re-laid out */
const TEXT_MS = 60;
/** how long a word of streamed text takes to come in (agents.css ag-fresh) */
const FADE_MS = 360;
const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif)$/;
/** an object the Now note lists as selected: its id starts the line (context.ts objectLine) */
const NOW_OBJECT = /^- ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) /gim;

/** Opens the saved conversation `id` in the Agents panel, in the chat of the drawing in front; false when the panel isn't built or the conversation is gone. */
export async function openAgentsThread(id: string): Promise<boolean> {
  const t = (await listThreads()).find((x) => x.id === id);
  if (!t || !host) return false;
  appContext()?.palettes.show("agents");
  await frontChat().showThread(t);
  return true;
}

/** Shows the panel and hands `text` to the agent of the drawing in front (Search Everything's and the command line's Ask). */
export function askAgent(text: string): void {
  appContext()?.palettes.show("agents");
  frontChat().ask(text);
  showFront();
}

const stateWatchers = new Set<() => void>();

/** Calls `fn` whenever an agent starts, stops, waits or finishes in any drawing. */
export function onAgentsState(fn: () => void): void {
  stateWatchers.add(fn);
}

/** How the agents stand across every open drawing: at work, waiting, finished unseen, failed unseen, or idle. */
export function agentsState(): ChatState {
  const states = [...chats.values()].map((c) => c.state());
  for (const st of ["working", "waiting", "failed", "done"] as const) if (states.includes(st)) return st;
  return "idle";
}

/** The panel: the chat of the drawing in front, swapped for another drawing's as its tab comes to the front. */
export function agentsPanel(): HTMLElement {
  const panel = h("div", { cls: "pal-fill ag-host" });
  host = panel;
  const takeConfig = (cfg: ServerConfig | null): void => {
    shared.loaded = true;
    shared.hasServer = cfg !== null;
    shared.serverAi = cfg?.ai ?? null;
    for (const c of chats.values()) c.refresh();
  };
  void serverConfig().then(takeConfig);
  // the app has no config until someone signs in (platform/api.ts): it comes then
  if (appServer()) {
    onConfig(() => {
      if (config()) takeConfig(config());
    });
  }
  // signing in or out, and a top-up, change what the panel offers
  onUser((u) => {
    shared.balance = u?.aiCredit ?? null;
    for (const c of chats.values()) c.refresh();
  });
  store.on("session", showFront);
  onDrawingClosed(drawingClosed);
  registerTabMark(tabMark);
  registerCloseGuard((d) => (chats.get(d)?.state() === "working" || chats.get(d)?.state() === "waiting" ? "An agent is at work in this drawing: closing it stops the agent." : null));
  showFront();
  return panel;
}

/** The chat of the drawing in front, made when first asked for; one begun with no drawing open goes on in the first drawing opened. */
function frontChat(): Chat {
  const d = appContext()?.frontDrawing() ?? null;
  const chat = chats.get(d);
  if (chat) return chat;
  const loose = d ? chats.get(null) : undefined;
  if (d && loose) {
    loose.rebind(d);
    return loose;
  }
  const made = chatView(d);
  chats.set(d, made);
  return made;
}

/** Shows the chat of the drawing in front (on every change to the open drawing: cheap when it is shown already). */
function showFront(): void {
  if (!host) return;
  const chat = frontChat();
  if (host.firstChild !== chat.root) host.replaceChildren(chat.root);
  chat.seen();
  chat.where();
  refreshPill();
}

/** The pill over the drawing says what the agent of the drawing in front is doing, asking or has just done. */
function refreshPill(): void {
  const chat = chats.get(appContext()?.frontDrawing() ?? null);
  setPill(chat?.pill() ?? null, () => appContext()?.palettes.show("agents"));
}

/** A chat's drawing changed (opened in a tab of its own by its run, or again in its place): it is kept under the new one. */
function chatMoved(chat: Chat, d: DrawingRef): void {
  for (const [k, c] of chats) if (c === chat) chats.delete(k);
  const there = chats.get(d);
  // the empty chat made as the drawing came to the front gives way
  if (there && there !== chat) there.dispose();
  chats.set(d, chat);
  showFront();
  stateChanged();
}

/** A drawing's tab closed, or the drawing opened again in its place (`next`): its agent stops, and its chat goes or follows it. */
function drawingClosed(d: DrawingRef, next: DrawingRef | null): void {
  const chat = chats.get(d);
  if (!chat) return;
  chat.stop();
  chats.delete(d);
  if (next) chat.rebind(next);
  else chat.dispose();
  stateChanged();
}

/** What an agent does shows on its drawing's tab, and on the panel's top line. */
function stateChanged(): void {
  redrawTabs();
  for (const fn of stateWatchers) fn();
  const d = appContext()?.frontDrawing() ?? null;
  chats.get(d)?.where();
  refreshPill();
}

const MARK_TITLES: Record<Exclude<ChatState, "idle">, string> = {
  working: "An agent is at work in this drawing",
  waiting: "",
  done: "The agent has finished: its answer is in Agents",
  failed: "The agent stopped with an error: see Agents",
};

function tabMark(d: DrawingRef): TabMark | null {
  const chat = chats.get(d);
  const state = chat?.state() ?? "idle";
  if (chat && state !== "idle") {
    let title = MARK_TITLES[state];
    if (state === "waiting") {
      // its call may wait for another drawing: the tab says which
      const w = chat.waitingFor();
      const ask = chat.asking();
      title =
        ask !== null && !w
          ? `The agent is asking: ${ask}`
          : w && w.drawing !== d
            ? `Waiting for ${fileBase(w.drawing.name())} to be in front: ${w.label}`
            : `Waiting for this drawing to be in front: ${w?.label ?? ""}`;
    }
    return { html: ICONS[state], title, cls: `ag-tab ${state}` };
  }
  // a call in another chat waits for this drawing: its tab gets the mark, so the user knows which tab to bring to the front
  for (const c of chats.values()) {
    if (c === chat) continue;
    const label = c.waitsFor(d);
    const from = c.drawing();
    if (label === null || !from || from === d) continue;
    return { html: ICONS.waiting, title: `The agent in ${fileBase(from.name())} needs this drawing in front: ${label}`, cls: "ag-tab waiting" };
  }
  return null;
}

const fileBase = (name: string): string => name.replace(/\.[^.]+$/, "") || name;

/** A step of the agent's work as the chat lists it: a tool call, with what it showed and made. */
interface Row {
  readonly el: HTMLElement;
  readonly status: HTMLElement;
  readonly label: string;
  readonly progress: HTMLElement;
  /** where its pictures and the files it made go: beside the answer for the planner's own, on the row for a subagent's */
  readonly pics: HTMLElement;
  readonly files: HTMLElement;
  readonly detail: HTMLElement;
  readonly subs: HTMLElement;
  /** when it began, for the status line's clock */
  readonly started: number;
}

/** Text streaming in: its source so far, how much of it has shown, and the pieces still coming in. */
interface TextRun {
  readonly el: HTMLElement;
  src: string;
  timer: number;
  /** the characters drawn so far, and those that came in lately (from which character, and when) */
  shown: number;
  fresh: { readonly from: number; readonly at: number }[];
}

/** A reply to one message: the work on the way to it, folded into one line once the answer is in, and the answer. */
interface Turn {
  readonly el: HTMLElement;
  readonly head: HTMLButtonElement;
  readonly summary: HTMLElement;
  readonly work: HTMLElement;
  readonly list: HTMLElement;
  readonly asks: HTMLElement;
  readonly gallery: HTMLElement;
  readonly answer: HTMLElement;
  readonly outputs: HTMLElement;
  readonly foot: HTMLElement;
  /** tool calls so far, and whether it has thought */
  steps: number;
  thought: boolean;
  readonly started: number;
  /** the user opened or folded the work themself: it stays as they left it */
  pinned: boolean;
}

/** Where one model's output goes: a reply's list of work and its answer, or a subagent's log. */
interface Sink {
  /** the list its thinking, its tool calls and what it says on the way are added to */
  readonly list: HTMLElement;
  /** where the text it is writing shows until it turns out to be said on the way to a tool call (the planner's answer); the list itself for a subagent */
  readonly say: HTMLElement;
  readonly turn?: Turn;
  text: TextRun | null;
  /** a Thinking block: its label, the line it shows while closed, and when it began */
  reasoning: { el: HTMLElement; body: HTMLElement; label: HTMLElement; line: HTMLElement; src: string; started: number; timer: number } | null;
  waiting: HTMLElement | null;
  /** a tool call being written: its size so far and the line it is on */
  writing: { el: HTMLElement; label: HTMLElement; tail: HTMLElement; index: number; name: string; chars: number; lines: number; line: string } | null;
  /** the last thing listed before this step began: what comes after it is the step's own */
  from: ChildNode | null;
  /** puts the drawing's ids back where the model wrote its short handles for them (agent.ts turn) */
  long: (text: string) => string;
  /** a subagent's card, its status mark, and the line showing what it is doing */
  readonly card?: HTMLElement;
  readonly status?: HTMLElement;
  readonly now?: HTMLElement;
}

/** The error codes a reply can go on from (the network failed: asking again is the way on). */
const RESUMABLE_CODES = new Set(["unreachable", "broke_off", "gateway"]);
/** How often a run's conversation is saved while it goes on. */
const SAVE_EVERY = 1500;

/**
 * Where a drawing's conversation is remembered: under its cloud id (kept for every tab), else its
 * file name in this tab (kept across the tab's reload, and no further).
 */
function threadSlot(d: DrawingRef | null): { store: Storage; key: string } | null {
  if (!d) return null;
  try {
    const origin = d.source;
    if (origin?.id !== undefined) return { store: localStorage, key: `openvwx.agents.thread.src:${origin.kind}:${origin.id}` };
    return { store: sessionStorage, key: `openvwx.agents.thread.name:${d.name()}` };
  } catch {
    return null;
  }
}

/** A conversation that ends with an answer and no tool call had finished: there is nothing to go on with. */
function answeredAtEnd(t: Thread): boolean {
  const last = t.messages[t.messages.length - 1];
  return last?.role === "assistant" && !last.tool_calls?.length && typeof last.content === "string" && last.content.trim() !== "";
}

/** The last line of streamed thinking, for a closed Thinking block's summary. */
function lastLine(src: string): string {
  const lines = src.trimEnd().split("\n");
  return (lines[lines.length - 1] ?? "").replace(/\*\*/g, "").trim().replace(/\.$/, "").slice(-140);
}

/** A reply's first sentence as plain words, for the pill over the drawing; "" when it starts with nothing sayable. */
function headline(markdown: string): string {
  const line = markdown
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|\||```|>)/.test(l));
  if (!line) return "";
  const plain = line
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const end = plain.search(/[.!?:](\s|$)/);
  const first = (end > 0 ? plain.slice(0, end) : plain).trim();
  return first.length > 72 ? `${first.slice(0, 70).trimEnd()}…` : first;
}

const seconds = (ms: number): number => Math.max(0, Math.round(ms / 1000));

/** How long something took, as the chat says it: seconds up to a minute and a half, then minutes and seconds. */
function took(ms: number): string {
  const s = seconds(ms);
  return s < 90 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** A drawing's conversation with its agent: everything the panel shows while that drawing is in front. */
function chatView(start: DrawingRef | null): Chat {
  let thread: Thread = newThread();
  let running: AbortController | null = null;
  /** files attached in this conversation, by name, for import_file */
  const files = new Map<string, File>();
  let pending: File[] = [];
  /** the drawing its runs work in; made with the engine at the first message */
  let target: RunTarget | null = null;
  let bound: DrawingRef | null = start;
  /** calls waiting for the drawing to come to the front, by call id: what each will do */
  const waits = new Map<string, { label: string; drawing: DrawingRef }>();
  /** what the agent asks the user to point at, by call id: the request, how many objects answer it so far (null for a place), and its two ways out */
  const asks = new Map<string, { ask: string; count: () => number | null; done: () => void; skip: () => void }>();
  /** how the last run ended while its drawing was behind, until the drawing is in front */
  let unseen: "done" | "failed" | null = null;
  /** the next message, written while a run was going: it is sent when the run ends */
  let queued: string | null = null;
  /** what the run is doing now, for the line over the message box and the pill over the drawing; when that began */
  let doing = "";
  let doingOwn = false;
  let runStarted = 0;
  let clock = 0;
  /** how the run just ended, said over the drawing for a few seconds */
  let ended: { pill: Pill; until: number } | null = null;
  /** the user left their selection out of the next message (until they select something else) */
  let selectionOut = false;
  /** a chip in the chat is pointed at, and its object outlined in the drawing */
  let pointing = false;
  let self: Chat;
  /** the note under a conversation a run was cut off in, shown until the chat goes on or changes */
  let interrupt: HTMLElement | null = null;
  /** what the run has added to the conversation as its last step ended (saved on a timer while it goes on) */
  let stepAdded: ChatMessage[] = [];
  let saveTimer = 0;
  let lastSaved = 0;
  let saving: Promise<void> = Promise.resolve();

  // ---- chrome ----------------------------------------------------------------------

  const title = h("button", { cls: "ag-title", attrs: { type: "button", title: "Conversations" } }, h("span", { cls: "ag-title-text", text: thread.title, attrs: { translate: "no" } }), h("span", { cls: "ag-chev", html: ICONS.chevron }));
  const newBtn = iconButton(ICONS.plus, "New chat");
  const creditBtn = h("button", { cls: "ag-credit", attrs: { type: "button", title: "AI credit: top up and see what was used" }, hidden: true });
  const tallBtn = iconButton(ICONS.taller, "Full Height");
  tallBtn.classList.add("ag-tall-btn");
  const head = h("div", { cls: "ag-head" }, title, h("span", { cls: "ag-spacer" }), creditBtn, tallBtn, newBtn);
  // the drawing this chat works in, and the agents at work in other tabs: said only when there is more than one drawing
  const whereEl = h("div", { cls: "ag-where", hidden: true });

  // the conversation, in a scroller of its own so a change in its size (text streaming in, a
  // picture loading, the work folding away) can keep the newest of it in view
  const log = h("div", { cls: "ag-feed" });
  const scroller = h("div", { cls: "ag-log", attrs: { "aria-live": "polite" } }, log);
  const jumpBtn = h("button", { cls: "ag-jump", html: ICONS.chevron, attrs: { type: "button", title: "Jump to the latest", "aria-label": "Jump to the latest" }, hidden: true });
  const body = h("div", { cls: "ag-body" }, scroller, jumpBtn);

  // what the agent is doing now and for how long, with Stop: over the message box while a run is going
  const nowMark = agentMark(14, "work");
  const nowText = h("span", { cls: "ag-now-text" });
  const nowClock = h("span", { cls: "ag-now-clock" });
  const stopBtn = h("button", { cls: "ag-now-stop", html: ICONS.stop, attrs: { type: "button", title: "Stop", "aria-label": "Stop" } });
  const nowRow = h("div", { cls: "ag-now", hidden: true, attrs: { role: "status" } }, nowMark, nowText, nowClock, stopBtn);

  const chips = h("div", { cls: "ag-chips", hidden: true });
  const input = h("textarea", { cls: "ag-input", placeholder: "Ask the agent…", attrs: { rows: "1", "aria-label": "Message the agent" } });
  const picker = h("input", { attrs: { type: "file", multiple: "", hidden: "" } });
  const attachBtn = iconButton(ICONS.attach, "Attach pictures or files");
  const modelLabel = h("span", { cls: "ag-model", attrs: { translate: "no" } });
  const costLabel = h("span", { cls: "ag-cost" });
  const sendBtn = h("button", { cls: "ag-send", html: ICONS.send, attrs: { type: "button", title: "Send (Enter)", "aria-label": "Send" } });
  const composer = h("div", { cls: "ag-composer" }, chips, input, h("div", { cls: "ag-row" }, attachBtn, picker, modelLabel, h("span", { cls: "ag-spacer" }), costLabel, sendBtn));
  const root = h("div", { cls: "pal-fill ag" }, head, whereEl, body, nowRow, composer);

  // ---- the log ------------------------------------------------------------------------

  // The log keeps to its newest line while `stick` holds. Only the reader lets go of it, by
  // scrolling up (the wheel, a drag, a key); growth, pictures loading and blocks opening never do,
  // and scrolling back down to the end takes hold again.
  const nearBottom = (): boolean => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
  let stick = true;
  let lastTop = 0;
  const showJump = (): void => {
    jumpBtn.hidden = stick || nearBottom();
  };
  scroller.addEventListener("scroll", () => {
    const top = scroller.scrollTop;
    if (nearBottom()) stick = true;
    else if (top < lastTop - 1) stick = false;
    lastTop = top;
    showJump();
  });
  scroller.addEventListener("wheel", (e) => {
    if (e.deltaY < 0 && scroller.scrollHeight > scroller.clientHeight) stick = false;
  }, { passive: true });
  const follow = (): void => {
    if (stick) {
      scroller.scrollTop = scroller.scrollHeight;
      lastTop = scroller.scrollTop;
    }
    showJump();
  };
  const grown = new ResizeObserver(() => follow());
  grown.observe(log);
  // the box it scrolls in changes too: the message box grows a line, the line over it comes and goes
  grown.observe(scroller);
  jumpBtn.addEventListener("click", () => {
    stick = true;
    follow();
  });
  // a Thinking block opened shows its latest lines, as it would while streaming
  log.addEventListener(
    "toggle",
    (e) => {
      const el = e.target as HTMLElement;
      if (!el.classList?.contains("ag-reason") || !(el as HTMLDetailsElement).open) return;
      const body = el.querySelector<HTMLElement>(".ag-reason-body");
      if (body) drawReason(body);
      pinInner(body, true);
    },
    true,
  );

  /** What each Thinking block's body says, drawn when it is open (closed, only its latest line shows). */
  const reasons = new WeakMap<HTMLElement, string>();

  /** A Thinking block's body drawn as Markdown, if it has changed since it was last drawn. */
  function drawReason(body: HTMLElement): void {
    const src = reasons.get(body) ?? "";
    if (body.dataset.drawn === String(src.length)) return;
    body.dataset.drawn = String(src.length);
    body.replaceChildren(...Array.from(renderMarkdown(src).childNodes));
  }

  /** A box that scrolls on its own (a Thinking block) kept at its end while it grows, unless the reader scrolled it up. */
  function pinInner(box: HTMLElement | null, force = false): void {
    if (!box) return;
    if (force || box.dataset.pinned !== "0") box.scrollTop = box.scrollHeight;
  }

  /** What stands between the user and a first message, with what to do about it; null when nothing does. */
  function gate(): HTMLElement | null {
    if (!shared.loaded) return null;
    const box = (text: string, ...actions: HTMLElement[]): HTMLElement => h("div", { cls: "ag-setup" }, h("p", { text }), ...actions);
    if (!shared.serverAi) {
      // the app asks the server nothing until someone signs in, so it can't yet say what the agents are
      if (appServer() && !shared.hasServer) {
        return box("Sign in to use the agents.", button("Sign In…", "primary", () => void requireSignIn("Sign in to use the agents", "agents")));
      }
      if (inShell()) return box("They run on rodeo.build: open it in a browser to use them.");
      return box(shared.hasServer ? "The agents aren't set up on this server yet." : "This copy of Rodeo has no server for the agents.");
    }
    if (!currentUser()) {
      // what a new account gets, when the server gives any (welcome.ts); nothing is said when it gives none
      const welcome = welcomeLine(config());
      return box("Sign in to use the agents.", ...(welcome ? [h("p", { text: welcome })] : []), button("Sign In…", "primary", () => void requireSignIn("Sign in to use the agents", "agents")));
    }
    const t = shared.serverAi.credit;
    if (t && (shared.balance ?? 0) < t.hold) {
      // the phone and tablet app sells nothing and may not point at where credit is sold (credit.ts, sellsHere)
      if (!sellsHere()) return box((shared.balance ?? 0) > 0 ? `You have ${formatCredit(shared.balance ?? 0, t.currency)} of AI credit, and a message needs ${formatCredit(t.hold, t.currency)} to start.` : "You're out of AI credit.");
      const lead = (shared.balance ?? 0) > 0 ? `You have ${formatCredit(shared.balance ?? 0, t.currency)} of AI credit: add some to start.` : "Add AI credit to start.";
      // Rodeo Plus, where it gives credit, sits beside the top-up buttons
      const top = topUpButtons(t, (message) => toast(message));
      const plus = plusOfferButton();
      if (plus) top.append(plus);
      return box(`${lead} ${pricing(t)}`, top);
    }
    return null;
  }

  // ---- where the user is ------------------------------------------------------------

  /** The objects selected in this chat's drawing, as they stand. */
  const selected = (): string[] => (bound?.isOpen() ? [...bound.selection()] : []);

  /** Which of the empty chat's suggestions fit where the user is. */
  function suggestionSet(): keyof typeof SUGGESTIONS {
    if (!bound?.isOpen()) return "blank";
    if (bound.selection().size) return "selection";
    return bound.scene().anythingDrawn(bound.activeLayerId()) ? "drawing" : "blank";
  }

  let emptyKey = "";

  function showEmpty(): void {
    const setup = gate();
    const set = suggestionSet();
    emptyKey = `${set}:${setup?.textContent ?? ""}`;
    log.replaceChildren(
      h(
        "div",
        { cls: "ag-empty" },
        agentMark(28),
        h("div", { cls: "ag-empty-title", text: "Agents" }),
        setup,
        h(
          "div",
          { cls: "ag-suggest" },
          ...SUGGESTIONS[set].map((t) =>
            button(t, "ag-sugg", () => {
              input.value = t;
              autosize();
              input.focus();
            }),
          ),
        ),
      ),
    );
  }

  /** The empty chat drawn again when what it offers has changed (the selection, the server's terms): never while it is the same, so it doesn't flicker. */
  function refreshEmpty(): void {
    if (thread.messages.length || running) return;
    const key = `${suggestionSet()}:${gate()?.textContent ?? ""}`;
    if (key !== emptyKey || !log.querySelector(".ag-empty")) showEmpty();
  }

  /** A chip for objects `ids` of this chat's drawing: pointed at, they are outlined in the drawing; pressed, the view goes to them. */
  function objectsChip(ids: readonly string[], label: string, icon: string, tip: string): HTMLButtonElement {
    const b = h("button", { cls: "ag-obj", attrs: { type: "button", translate: "no", title: tip } }, h("span", { cls: "ag-obj-icon", html: icon }), h("span", { cls: "ag-obj-name", text: label }));
    const on = (): void => {
      if (!bound?.isOpen()) return;
      pointing = true;
      pointAtObjects(bound, ids);
    };
    const off = (): void => {
      pointing = false;
      pointAtObjects(null, []);
    };
    b.addEventListener("mouseenter", on);
    b.addEventListener("mouseleave", off);
    b.addEventListener("focus", on);
    b.addEventListener("blur", off);
    b.addEventListener("click", () => {
      if (bound?.isOpen()) void revealObjects(bound, ids);
    });
    return b;
  }

  /** What an answer shows where it names one of the drawing's ids: the object as a chip, a layer by its name, anything else as a short mark. */
  function refChip(id: string): Node | null {
    if (!bound?.isOpen()) return null;
    const doc = bound.session.doc;
    const label = objectLabel(doc, id);
    if (label !== null) return objectsChip([id], label, ICONS.object, "Show in the drawing");
    const layer = doc.layers().find((l) => l.id === id);
    if (layer) return h("span", { cls: "ag-obj still", attrs: { translate: "no" } }, h("span", { cls: "ag-obj-icon", html: ICONS.layer }), h("span", { cls: "ag-obj-name", text: layer.name }));
    // an object that has gone since (deleted, undone): no more than a mark where its id stood
    return h("span", { cls: "ag-obj gone", attrs: { translate: "no", title: "No longer in the drawing" } }, h("span", { cls: "ag-obj-icon", html: ICONS.object }));
  }

  const draw = (src: string): Node[] => Array.from(renderMarkdown(src, { ref: refChip }).childNodes);

  function userBubble(text: string, pics: readonly string[], names: readonly string[], selection: readonly string[]): void {
    log.querySelector(".ag-empty")?.remove();
    const el = h("div", { cls: "ag-user" });
    const live = bound?.isOpen() ? selection.filter((id) => bound!.session.doc.object(id) !== null) : [];
    if (live.length) el.append(h("div", { cls: "ag-user-ctx" }, objectsChip(live, selectionLabel(bound!.session.doc, live), ICONS.selection, selectionKinds(bound!.session.doc, live))));
    if (pics.length) el.append(h("div", { cls: "ag-user-pics" }, ...pics.map((url) => thumb(url, null, "Attached picture"))));
    if (names.length) el.append(h("div", { cls: "ag-user-files" }, ...names.map((n) => h("span", { cls: "ag-file", html: ICONS.file }, n))));
    if (text) el.append(h("div", { cls: "ag-user-text", text, attrs: { translate: "no" } }));
    log.append(el);
    stick = true;
    follow();
  }

  // ---- a reply ----------------------------------------------------------------------

  function newTurn(): Turn {
    const summary = h("span", { cls: "ag-work-label" });
    const headBtn = h("button", { cls: "ag-work-head", attrs: { type: "button", "aria-expanded": "true" }, hidden: true }, summary, h("span", { cls: "ag-chev", html: ICONS.chevron }));
    const list = h("div", { cls: "ag-work-list" });
    const work = h("div", { cls: "ag-work open" }, list);
    const asksEl = h("div", { cls: "ag-asks" });
    const gallery = h("div", { cls: "ag-pics" });
    const answer = h("div", { cls: "ag-answer" });
    const outputs = h("div", { cls: "ag-files" });
    const foot = h("div", { cls: "ag-foot" });
    const el = h("div", { cls: "ag-turn" }, headBtn, work, asksEl, gallery, answer, outputs, foot);
    const turn: Turn = { el, head: headBtn, summary, work, list, asks: asksEl, gallery, answer, outputs, foot, steps: 0, thought: false, started: Date.now(), pinned: false };
    headBtn.addEventListener("click", () => {
      turn.pinned = true;
      fold(turn, work.classList.contains("open"));
    });
    log.append(el);
    return turn;
  }

  /** Folds a reply's work into its one line, or opens it again. */
  function fold(turn: Turn, shut: boolean): void {
    turn.work.classList.toggle("open", !shut);
    turn.head.setAttribute("aria-expanded", String(!shut));
    turn.head.classList.toggle("shut", shut);
  }

  /** The line a reply's work folds into: how many steps it took (or that it thought), and for how long once it is done. */
  function summarise(turn: Turn, ms: number | null): void {
    const has = turn.steps > 0 || turn.thought;
    turn.head.hidden = !has;
    if (!has) return;
    const what = turn.steps === 0 ? "Thought" : turn.steps === 1 ? "1 step" : `${turn.steps} steps`;
    turn.summary.textContent = ms !== null && ms >= 1500 ? `${what} · ${took(ms)}` : what;
  }

  function newSink(list: HTMLElement, say: HTMLElement, extra?: { turn?: Turn; card?: HTMLElement; status?: HTMLElement; now?: HTMLElement }): Sink {
    return { list, say, text: null, reasoning: null, waiting: null, writing: null, from: null, long: (t) => t, ...extra };
  }

  function settle(s: Sink): void {
    s.waiting?.remove();
    s.waiting = null;
    s.writing?.el.remove();
    s.writing = null;
  }

  /**
   * Streamed text drawn as it stands. What came in since it was last drawn fades in, word by word
   * as it arrives; a handle the model is part way through writing waits for its last digit.
   */
  function drawText(s: Sink, last = false): void {
    const t = s.text;
    if (!t) return;
    window.clearTimeout(t.timer);
    t.timer = 0;
    if (pointing) {
      // the chip pointed at is drawn afresh: its outline goes with it
      pointing = false;
      pointAtObjects(null, []);
    }
    t.el.replaceChildren(...draw(s.long(last ? t.src : t.src.replace(/@\d*$/, ""))));
    fade(t);
    follow();
  }

  /** Wraps the text that came in within the last moments so that it fades in, each piece from where its fade had got to. */
  function fade(t: TextRun): void {
    const now = performance.now();
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(t.el, NodeFilter.SHOW_TEXT);
    let total = 0;
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      nodes.push(n);
      total += n.data.length;
    }
    if (total > t.shown) t.fresh.push({ from: t.shown, at: now });
    t.shown = total;
    t.fresh = t.fresh.filter((f) => now - f.at < FADE_MS && f.from < total);
    if (!t.fresh.length) return;
    let pos = 0;
    for (const whole of nodes) {
      const start = pos;
      pos += whole.data.length;
      const end = pos;
      if (end <= t.fresh[0].from) continue;
      let node = whole;
      let at = start;
      if (t.fresh[0].from > at) {
        node = node.splitText(t.fresh[0].from - at);
        at = t.fresh[0].from;
      }
      for (let i = 0; i < t.fresh.length && at < end; i++) {
        const until = Math.min(t.fresh[i + 1]?.from ?? Infinity, end);
        if (until <= at) continue;
        const piece = node;
        if (until < end) node = piece.splitText(until - at);
        const span = h("span", { cls: "ag-fresh" });
        span.style.animationDelay = `${Math.round(t.fresh[i].at - now)}ms`;
        piece.replaceWith(span);
        span.append(piece);
        at = until;
      }
    }
  }

  /** The text a step has written turns out to be said on the way to a tool call: it joins the list of work, quieter, and the answer's place is clear again. */
  function demote(s: Sink): void {
    const t = s.text;
    if (!t) return;
    drawText(s, true);
    s.text = null;
    if (s.say === s.list) return;
    t.el.classList.add("ag-said");
    s.list.append(t.el);
  }

  function addText(s: Sink, delta: string): void {
    settle(s);
    endReasoning(s);
    if (!s.text) {
      const el = h("div", { cls: "ag-md", attrs: { translate: "no" } });
      s.say.append(el);
      s.text = { el, src: "", timer: 0, shown: 0, fresh: [] };
      if (s.turn) setDoing("");
    }
    s.text.src += delta;
    if (s.now) s.now.textContent = s.text.src.replace(/\s+/g, " ").trim().slice(-90);
    if (!s.text.timer) s.text.timer = window.setTimeout(() => drawText(s), TEXT_MS);
  }

  function addReasoning(s: Sink, delta: string, live = true): void {
    // a model may send its thinking only once it is done: it began when the dots appeared
    const since = Number(s.waiting?.dataset.since) || Date.now();
    settle(s);
    if (!s.reasoning) {
      const body = h("div", { cls: "ag-reason-body", attrs: { translate: "no" } });
      body.addEventListener("scroll", () => (body.dataset.pinned = body.scrollHeight - body.scrollTop - body.clientHeight < 24 ? "1" : "0"));
      const label = h("span", { cls: "ag-reason-label", text: live ? "Thinking" : "Thought" });
      const line = h("span", { cls: "ag-reason-line", attrs: { translate: "no" } });
      const el = h("details", { cls: `ag-reason${live ? " live" : ""}` }, h("summary", {}, label, line), body);
      s.list.append(el);
      s.reasoning = { el, body, label, line, src: "", started: since, timer: 0 };
      if (s.turn) {
        s.turn.thought = true;
        summarise(s.turn, null);
        if (live) setDoing("Thinking");
      }
    }
    const r = s.reasoning;
    r.src += delta;
    reasons.set(r.body, r.src);
    // closed, it shows the line it is on; open, its text, a few times a second
    if (live) {
      const line = lastLine(r.src);
      r.line.textContent = line;
      // a line that has ended is a title of what it is working on: it stands for "Thinking" wherever the run is said
      if (delta.endsWith("\n") && line) {
        if (s.turn) setDoing(line, true);
        else if (s.now) s.now.textContent = line;
      }
    }
    if ((r.el as HTMLDetailsElement).open && !r.timer) {
      r.timer = window.setTimeout(() => {
        r.timer = 0;
        drawReason(r.body);
        pinInner(r.body);
        follow();
      }, TEXT_MS);
    }
  }

  /** The Thinking block done with: it says how long it took and stops showing a line. */
  function endReasoning(s: Sink): void {
    const r = s.reasoning;
    s.reasoning = null;
    if (!r) return;
    window.clearTimeout(r.timer);
    if ((r.el as HTMLDetailsElement).open) {
      drawReason(r.body);
      pinInner(r.body);
    }
    if (!r.el.classList.contains("live")) return;
    r.el.classList.remove("live");
    const secs = Math.round((Date.now() - r.started) / 1000);
    r.label.textContent = secs >= 2 ? `Thought for ${secs} s` : "Thought";
    r.line.textContent = "";
  }

  /**
   * A tool call as the model writes it: one line naming it, its size so far and the end of what it
   * has written, until its row takes the line's place. Arguments come as JSON pieces, so a
   * script's lines are its escaped newlines.
   */
  function addWriting(s: Sink, index: number, name: string, delta: string): void {
    let w = s.writing;
    if (!w || w.index !== index) {
      demote(s);
      endReasoning(s);
      settle(s);
      const label = h("span", { cls: "ag-writing-label" });
      const tail = h("code", { cls: "ag-writing-tail" });
      const el = h("div", { cls: "ag-writing" }, h("i"), label, tail);
      s.list.append(el);
      w = s.writing = { el, label, tail, index, name, chars: 0, lines: 1, line: "" };
      follow();
    }
    if (name) w.name = name;
    w.chars += delta.length;
    const parts = (w.line + delta).split("\\n");
    w.lines += parts.length - 1;
    w.line = parts[parts.length - 1].slice(-240);
    const size = w.lines > 1 ? `${w.lines} lines` : w.chars >= 1000 ? `${(w.chars / 1000).toFixed(1)} KB` : "";
    const text = `Writing ${w.name.replace(/_/g, " ")}${size ? ` · ${size}` : ""}`;
    w.label.textContent = text;
    w.tail.textContent = w.line.replace(/\\(["\\/])/g, "$1").replace(/\\t/g, "  ").trim().slice(-120);
    if (s.now) s.now.textContent = text;
    if (s.turn) setDoing(text);
  }

  /** A step's answer that broke off and is being asked for again: all it showed goes. */
  function restart(s: Sink): void {
    // the dots go too (they may stand in the planner's answer, not in the list): one row stands after
    settle(s);
    if (s.text) {
      window.clearTimeout(s.text.timer);
      s.text.el.remove();
    }
    if (s.reasoning) window.clearTimeout(s.reasoning.timer);
    s.text = s.reasoning = null;
    const from = s.from;
    // a mark no longer shown: nothing is taken away rather than too much
    if (from === null || from.parentNode === s.list) while (s.list.lastChild && s.list.lastChild !== from) s.list.lastChild.remove();
    waiting(s);
  }

  /** The model is being asked for its next step: three dots stand where its answer will come. */
  function waiting(s: Sink): void {
    demote(s);
    endReasoning(s);
    s.writing?.el.remove();
    s.writing = null;
    if (s.turn) setDoing("Thinking");
    if (s.waiting) return;
    s.waiting = h("div", { cls: "ag-waiting" }, h("i"), h("i"), h("i"));
    s.waiting.dataset.since = String(Date.now());
    // the planner's stand under everything it has shown so far; a subagent's at the end of its log
    (s.turn ? s.turn.answer : s.list).append(s.waiting);
    follow();
  }

  const rows = new Map<string, Row>();
  const subs = new Map<string, Sink>();

  function toolRow(s: Sink, id: string, label: string, args: Record<string, unknown>): Row {
    demote(s);
    endReasoning(s);
    settle(s);
    const status = h("span", { cls: "ag-status" });
    const detail = h("div", { cls: "ag-detail", hidden: true });
    const toggle = h("button", { cls: "ag-tool-head", attrs: { type: "button", "aria-expanded": "false" } }, status, h("span", { cls: "ag-tool-label", text: label }), h("span", { cls: "ag-chev", html: ICONS.chevron }));
    const el = h("div", { cls: "ag-tool", attrs: { "data-state": "running" } }, toggle);
    const progress = h("div", { cls: "ag-progress", hidden: true });
    const subsEl = h("div", { cls: "ag-subs" });
    // a subagent's pictures and files stay on its own row; the planner's go beside its answer, where they stay in sight
    const own = !s.turn;
    const pics = own ? h("div", { cls: "ag-pics" }) : s.turn!.gallery;
    const filesEl = own ? h("div", { cls: "ag-files" }) : s.turn!.outputs;
    el.append(progress);
    if (own) el.append(pics, filesEl);
    el.append(subsEl, detail);
    const input = Object.keys(args).length ? JSON.stringify(args, null, 1) : "";
    if (input) detail.append(h("div", { cls: "ag-detail-k", text: "Input" }), h("pre", { text: clip(input) }));
    toggle.addEventListener("click", () => {
      detail.hidden = !detail.hidden;
      toggle.setAttribute("aria-expanded", String(!detail.hidden));
      el.classList.toggle("open", !detail.hidden);
    });
    s.list.append(el);
    if (s.now) s.now.textContent = label;
    if (s.turn) {
      s.turn.steps++;
      summarise(s.turn, null);
      setDoing(label);
    }
    follow();
    const row: Row = { el, status, label, progress, pics, files: filesEl, detail, subs: subsEl, started: Date.now() };
    rows.set(id, row);
    return row;
  }

  function finishRow(row: Row, ok: boolean, text: string, images: readonly Picture[], out: readonly OutFile[]): void {
    row.el.setAttribute("data-state", ok ? "done" : "error");
    row.status.innerHTML = ok ? ICONS.check : ICONS.cross;
    row.progress.hidden = true;
    row.detail.append(h("div", { cls: "ag-detail-k", text: ok ? "Result" : "Error" }), h("pre", { text: clip(text) }));
    if (!ok) row.el.append(h("div", { cls: "ag-error-line", text: text.replace(/^Error:\s*/, "").slice(0, 220) }));
    for (const p of images) row.pics.append(thumb(p.url, p.full ?? null, p.caption));
    for (const f of out) row.files.append(fileChip(f));
    follow();
  }

  function subCard(parent: Row | undefined, sub: string, titleText: string, model: string): Sink {
    const status = h("span", { cls: "ag-status" });
    const now = h("span", { cls: "ag-sub-now", text: "Starting…" });
    const logEl = h("div", { cls: "ag-sub-log", hidden: true });
    const toggle = h(
      "button",
      { cls: "ag-sub-head", attrs: { type: "button", "aria-expanded": "false" } },
      status,
      h("span", { cls: "ag-sub-text" }, h("span", { cls: "ag-sub-title", text: titleText }), now),
      h("span", { cls: "ag-badge", text: shortModel(model), attrs: { translate: "no" } }),
      h("span", { cls: "ag-chev", html: ICONS.chevron }),
    );
    const el = h("div", { cls: "ag-sub", attrs: { "data-state": "running" } }, toggle, logEl);
    toggle.addEventListener("click", () => {
      logEl.hidden = !logEl.hidden;
      toggle.setAttribute("aria-expanded", String(!logEl.hidden));
      el.classList.toggle("open", !logEl.hidden);
    });
    (parent?.subs ?? log).append(el);
    const sink = newSink(logEl, logEl, { card: el, status, now });
    subs.set(sub, sink);
    follow();
    return sink;
  }

  // ---- asking the user to point ------------------------------------------------------

  /**
   * The agent asks the user to point at something in the drawing (the pick tool): the request shows
   * in the chat and over the drawing, with what is selected so far, and the run waits. Objects are
   * answered with Done (the selection as it stands then); a place by the click itself. Skip, or
   * stopping the run, lets it go.
   */
  function pick(id: string, req: PickRequest): Promise<PickAnswer> {
    return new Promise((resolve, reject) => {
      const signal = running?.signal;
      const app = appContext();
      const turn = currentTurn;
      if (!signal || !app || !turn) {
        reject(new Error("the chat can't ask just now"));
        return;
      }
      const d = req.drawing;
      const objects = req.kind === "objects";
      const count = (): number | null => (objects ? d.selection().size : null);
      const countEl = h("span", { cls: "ag-ask-count" });
      const doneBtn = button("Done", "accent", () => finish({ kind: "objects", ids: [...d.selection()] }));
      const skipBtn = button("Skip", "", () => finish({ kind: "skipped" }));
      doneBtn.hidden = !objects;
      const card = h(
        "div",
        { cls: "ag-ask" },
        agentMark(14, "ask"),
        h("div", { cls: "ag-ask-text" }, h("div", { cls: "ag-ask-what", text: req.ask, attrs: { translate: "no" } }), countEl),
        h("div", { cls: "ag-ask-buttons" }, doneBtn, skipBtn),
      );
      const update = (): void => {
        const n = count();
        countEl.textContent = n === null ? "Click a place in the drawing" : n === 0 ? "Select in the drawing" : `${n} selected`;
        doneBtn.disabled = n === 0;
        stateChanged();
      };
      const off = store.on("selection", update);
      const picking = new AbortController();
      const stopped = (): void => {
        end();
        reject(new DOMException("Stopped", "AbortError"));
      };
      function end(): void {
        off();
        picking.abort();
        signal!.removeEventListener("abort", stopped);
        asks.delete(id);
        card.remove();
        stateChanged();
      }
      function finish(answer: PickAnswer): void {
        end();
        resolve(answer);
      }
      asks.set(id, { ask: req.ask, count, done: () => finish({ kind: "objects", ids: [...d.selection()] }), skip: () => finish({ kind: "skipped" }) });
      signal.addEventListener("abort", stopped, { once: true });
      turn.asks.append(card);
      setDoing(req.ask);
      // the arrow selects; a place is taken from the next click, which no tool sees
      if (objects) app.setTool("select");
      else {
        clickedPlace(picking.signal).then(
          (place) => finish({ kind: "point", at: place.at, ...(place.z !== undefined ? { z: place.z } : {}) }),
          () => {},
        );
      }
      update();
      stick = true;
      follow();
    });
  }

  // ---- a run ------------------------------------------------------------------------

  let currentTurn: Turn | null = null;

  /**
   * What the run is doing now, for the line over the message box and the pill over the drawing ("" while it
   * writes its answer); `own` when the words are the model's, which aren't translated.
   */
  function setDoing(text: string, own = false): void {
    if (text === doing) return;
    doing = text;
    doingOwn = own;
    drawNow();
    if (bound?.isShown()) refreshPill();
  }

  /** The line over the message box: what the agent is doing, and for how long the run has gone on. */
  function drawNow(): void {
    nowRow.hidden = !running;
    if (!running) return;
    const ask = [...asks.values()][0];
    const wait = [...waits.values()][0];
    const text = ask ? ask.ask : wait ? `Waiting for ${fileBase(wait.drawing.name())}` : doing || "Writing";
    if (nowText.textContent !== text) {
      nowText.textContent = text;
      // what the agent asks is the model's own words; the rest are Rodeo's
      nowText.setAttribute("translate", ask || (!wait && doingOwn) ? "no" : "yes");
      nowText.classList.remove("swap");
      void nowText.offsetWidth;
      nowText.classList.add("swap");
    }
    nowMark.dataset.state = ask || wait ? "ask" : "work";
    nowClock.textContent = took(Date.now() - runStarted);
  }

  function setRunning(on: boolean): void {
    root.classList.toggle("running", on);
    window.clearInterval(clock);
    if (on) {
      runStarted = Date.now();
      clock = window.setInterval(drawNow, 1000);
    }
    drawNow();
    refreshComposer();
    stateChanged();
  }

  /** The message box's hint and its button: what to ask, what comes next while the agent works, or the queued message. */
  function refreshComposer(): void {
    input.placeholder = running ? "Working. What comes next?" : thread.messages.length ? "What next?" : "Ask the agent…";
    sendBtn.title = running ? "Send when the agent is done (Enter)" : "Send (Enter)";
  }

  /**
   * Enter and the send button: sends the message, or, while a run is going, keeps it to send when
   * the run ends (the agent goes on working; Stop is on the line over the box).
   */
  function submit(): void {
    const text = input.value.trim();
    if (!running) {
      void send();
      return;
    }
    if (!text) return;
    queued = queued ? `${queued}\n${text}` : text;
    input.value = "";
    autosize();
    renderChips();
  }

  async function send(): Promise<void> {
    if (running) return;
    const text = input.value.trim();
    const attached = pending;
    if (!text && !attached.length) return;
    const blocked = gate();
    if (blocked) {
      // the message stays in the box for when the way is clear
      if (thread.messages.length) log.append(blocked);
      else showEmpty();
      stick = true;
      follow();
      return;
    }
    const app = appContext();
    if (!app) return;
    // what was selected as the message was sent goes with it, unless the user left it out
    const selection = selectionOut ? null : selected();
    input.value = "";
    pending = [];
    selectionOut = false;
    renderChips();
    autosize();

    // pictures go to the model to see; other files wait for import_file
    const parts: ContentPart[] = [];
    const urls: string[] = [];
    const names: string[] = [];
    for (const f of attached) {
      files.set(f.name, f);
      if (IMAGE_TYPES.test(f.type)) {
        try {
          const { blobPicture } = await import("./look.ts");
          const pic = await blobPicture(f);
          parts.push({ type: "text", text: `Attached picture ${f.name}:` }, { type: "image_url", image_url: { url: pic.url } });
          urls.push(pic.url);
        } catch {
          names.push(f.name);
        }
      } else names.push(f.name);
    }
    const note = names.length ? `\n\n[Attached for import_file: ${names.map((n) => `${n} (${kb(files.get(n)!.size)})`).join(", ")}]` : "";
    const { stateNote } = await import("./prompt.ts");
    const content: ContentPart[] = [{ type: "text", text: (parts.length ? text || "(see the attached pictures)" : text) + note }, ...parts, { type: "text", text: stateNote(bound?.isOpen() ? bound : null, selection) }];
    thread.messages.push({ role: "user", content });
    if (thread.messages.length === 1) {
      thread.title = titleFrom(text || attached[0]?.name || "");
      refreshTitle();
    }
    if (bound) thread.drawing = bound.name();
    // saved as it goes: a reload or a lost connection keeps this turn, and the chat can carry on from it
    remember();
    thread.running = true;
    persist(thread);
    interrupt?.remove();
    interrupt = null;
    userBubble(text, urls, names, selection ?? []);
    await runTurn();
  }

  /** One run of the agent on the conversation: its reply is drawn as it goes, and the conversation is saved as it goes. */
  async function runTurn(): Promise<void> {
    if (running) return;
    const app = appContext();
    if (!app) return;
    const settings = agentSettings(shared.serverAi);
    // after a break all of it is read afresh: from here on its older part goes shortened
    if (Date.now() - thread.updated > CACHE_MS) thread.trimmed = trimPoint(thread.messages, thread.trimmed);
    const { RunTarget, runAgent } = await import("./agent.ts");
    target ??= new RunTarget(bound, app, movedTo);

    const turn = newTurn();
    currentTurn = turn;
    const main = newSink(turn.list, turn.answer, { turn });
    let cost = 0;
    let tokens = 0;
    const onEvent = (e: AgentEvent): void => {
      const s = e.sub ? subs.get(e.sub) : main;
      switch (e.kind) {
        case "turn":
          if (s) {
            s.long = e.long;
            waiting(s);
            s.from = s.waiting?.parentNode === s.list ? s.waiting.previousSibling : s.list.lastChild;
          }
          break;
        case "restart":
          if (s) restart(s);
          break;
        case "reconnecting":
          setDoing(e.on ? "Reconnecting…" : "Thinking");
          break;
        case "text":
          if (s) addText(s, e.delta);
          break;
        case "reasoning":
          if (s) addReasoning(s, e.delta);
          break;
        case "writing":
          if (s) addWriting(s, e.index, e.name, e.delta);
          break;
        case "tool":
          if (s) toolRow(s, e.id, e.label, e.args);
          break;
        case "progress": {
          const c = rows.get(e.id);
          if (c) {
            c.progress.hidden = false;
            c.progress.textContent = e.text;
          }
          break;
        }
        case "result": {
          const c = rows.get(e.id);
          if (c) finishRow(c, e.ok, e.text, e.images, e.files);
          // what it made or changed is outlined in the drawing for a moment
          if (e.ok && e.drawing && e.touched.length) flashObjects(e.drawing, e.touched);
          if (waits.delete(e.id)) stateChanged();
          break;
        }
        case "wait": {
          const c = rows.get(e.id);
          const label = c?.label ?? "its next step";
          if (c) {
            c.progress.hidden = false;
            c.progress.textContent = `Waiting for ${fileBase(e.drawing.name())} to be in front: ${e.why}`;
          }
          waits.set(e.id, { label, drawing: e.drawing });
          drawNow();
          stateChanged();
          // behind another tab: the user is told which tab to bring to the front to let it on
          if (bound && !e.drawing.isShown()) {
            if (e.drawing === bound) toast(`The agent in ${fileBase(bound.name())} needs its tab in front: ${label}.`, "info");
            else toast(`The agent in ${fileBase(bound.name())} needs ${fileBase(e.drawing.name())} in front: ${label}.`, "info");
          }
          break;
        }
        case "resume": {
          const c = rows.get(e.id);
          if (c) c.progress.hidden = true;
          waits.delete(e.id);
          drawNow();
          stateChanged();
          break;
        }
        case "sub_start":
          subCard(rows.get(e.parent), e.sub, e.title, e.model);
          break;
        case "sub_end": {
          const sink = subs.get(e.sub);
          if (!sink) break;
          if (sink.text) drawText(sink, true);
          endReasoning(sink);
          settle(sink);
          sink.card?.setAttribute("data-state", e.ok ? "done" : "error");
          if (sink.status) sink.status.innerHTML = e.ok ? ICONS.check : ICONS.cross;
          if (sink.now) sink.now.textContent = e.report.replace(/\s+/g, " ").trim().slice(0, 120) || "Done";
          break;
        }
        case "usage":
          cost += e.usage.charged ?? 0;
          tokens += usageTokens(e.usage);
          if (e.usage.balance !== null) {
            shared.balance = e.usage.balance;
            for (const c of chats.values()) c.refresh();
          }
          costLabel.textContent = costText(thread.cost + cost);
          break;
      }
    };

    // every edit of the run becomes one step of undo, which the reply offers to take back
    const worksIn = bound?.isOpen() ? bound : null;
    const depth = worksIn?.session.undoDepth ?? 0;
    running = new AbortController();
    ended = null;
    doing = "";
    setRunning(true);
    setDoing("Thinking");
    let failed = false;
    let stopped = false;
    /** the run ended on a lost connection: after a reload it still offers to go on */
    let cutOff = false;
    try {
      const end = await runAgent({
        app,
        target,
        settings,
        history: thread.messages,
        trimmed: thread.trimmed,
        attachments: files,
        signal: running.signal,
        onEvent,
        pick,
        onStep: (added) => {
          stepAdded = added;
          saveSoon();
        },
      });
      thread.messages.push(...end.added);
      const answer = main.text?.src ?? "";
      if (main.text) drawText(main, true);
      main.text = null;
      endReasoning(main);
      settle(main);
      for (const sink of subs.values()) {
        endReasoning(sink);
        settle(sink);
      }
      failed = end.error !== null;
      stopped = end.stopped;
      cutOff = !!end.errorCode && RESUMABLE_CODES.has(end.errorCode);
      if (end.error) turn.answer.append(errorNote(end.error, end.errorCode));
      // finished behind another tab: its tab says so until it is brought to the front
      if (!end.stopped && bound?.isOpen() && !bound.isShown()) {
        unseen = end.error ? "failed" : "done";
        toast(end.error ? `The agent in ${fileBase(bound.name())} stopped with an error.` : `The agent in ${fileBase(bound.name())} has finished.`, end.error ? "error" : "info");
      } else if (!end.stopped) {
        // in front: the pill over the drawing says in a line what it did
        ended = { pill: end.error ? { kind: "failed", text: "The agent stopped with an error" } : { kind: "done", text: headline(main.long(answer)) || "Done" }, until: Date.now() + 5000 };
      }
      // refused for want of credit: the balance shown is out of date
      if (end.errorCode === "credit") void refreshUser();
      else if (end.stopped) turn.answer.append(h("div", { cls: "ag-note", text: "Stopped." }));
      finishTurn(turn, Date.now() - turn.started, main.long(answer), { model: shortModel(settings.planner), tokens, cost });
    } catch (err) {
      failed = true;
      settle(main);
      turn.answer.append(errorNote(errorMessage(err), null));
      finishTurn(turn, Date.now() - turn.started, "", { model: shortModel(settings.planner), tokens, cost });
    } finally {
      // no run leaves its waiting dots behind, in the planner's answer or a subagent's log
      settle(main);
      for (const sink of subs.values()) settle(sink);
      // one undo takes the whole turn back, and the reply offers it
      if (worksIn?.isOpen()) {
        try {
          const s = worksIn.session;
          if (s.undoDepth - depth > 1) s.joinSince(depth);
          if (s.undoDepth > depth) turn.foot.prepend(undoChip(worksIn, s.undoDepth));
        } catch {
          // the steps stay as they are, each undone on its own
        }
      }
      running = null;
      currentTurn = null;
      waits.clear();
      asks.clear();
      setRunning(false);
      thread.cost += cost;
      thread.updated = Date.now();
      costLabel.textContent = costText(thread.cost);
      follow();
      thread.running = cutOff;
      saveDone();
      // the account's balance, for the account dialog and the next start
      if (cost) void refreshUser();
      // what was written meanwhile goes next; after a stop or an error it is the user's to send
      const next = queued;
      queued = null;
      renderChips();
      if (next !== null) {
        input.value = input.value.trim() ? `${next}\n${input.value}` : next;
        autosize();
        if (!failed && !stopped) void send();
      }
    }
  }

  /** A reply's work folds into its line, and its foot gets what can be done with it: copy the answer, and what it used. */
  function finishTurn(turn: Turn, ms: number | null, answer: string, used: { model: string; tokens: number; cost: number } | null): void {
    summarise(turn, ms);
    if (!turn.pinned) fold(turn, true);
    if (answer.trim()) {
      const copy = h("button", { cls: "ag-foot-btn", html: ICONS.copy, attrs: { type: "button", title: "Copy", "aria-label": "Copy" } });
      copy.addEventListener("click", () => {
        void navigator.clipboard?.writeText(answer).then(() => {
          copy.innerHTML = ICONS.check;
          window.setTimeout(() => (copy.innerHTML = ICONS.copy), 1200);
        });
      });
      turn.foot.append(copy);
    }
    if (used) {
      const spent = used.cost ? costText(used.cost) : "";
      const detail = [used.model, used.tokens ? `${Math.round(used.tokens / 100) / 10}k tokens` : ""].filter(Boolean).join(" · ");
      if (spent || detail) turn.foot.append(h("span", { cls: "ag-meta", text: spent, attrs: { title: detail, translate: "no" } }));
    }
  }

  /**
   * Takes back everything a reply changed in drawing `d`, which is one step of undo `depth` deep,
   * and puts it back again. It is there only while the drawing's undo stands where the reply left
   * it: once the user has edited or undone on their own, the step is no longer the reply's to take.
   */
  function undoChip(d: DrawingRef, depth: number): HTMLElement {
    const chip = h("button", { cls: "ag-foot-chip", attrs: { type: "button" } });
    let undone = false;
    const draw = (): void => {
      const s = d.isOpen() ? d.session : null;
      const mine = s !== null && (undone ? s.undoDepth === depth - 1 && s.canRedo() : s.undoDepth === depth && s.canUndo());
      chip.hidden = !mine;
      chip.replaceChildren(h("span", { cls: "ag-foot-icon", html: undone ? ICONS.redo : ICONS.undo }), undone ? "Redo" : "Undo");
    };
    chip.addEventListener("click", () => {
      if (!d.isOpen()) return;
      try {
        if (undone) d.session.redo();
        else d.session.undo();
        undone = !undone;
      } catch (err) {
        toast(errorMessage(err));
      }
      draw();
    });
    // any other change to the drawing moves its undo on, and the chip goes
    const off = d.session.onChange(() => {
      if (!chip.isConnected) off();
      else draw();
    });
    draw();
    return chip;
  }

  function errorNote(message: string, code: string | null): HTMLElement {
    const el = h("div", { cls: "ag-error" }, h("span", { text: message }));
    const t = shared.serverAi?.credit;
    if (code === "credit" && t) {
      const top = topUpButtons(t, (m) => toast(m));
      const plus = plusOfferButton();
      if (plus) top.append(plus);
      el.append(top);
    }
    else if (code === "unauthorized") el.append(button("Sign In…", "", () => void requireSignIn("Sign in to use the agents", "agents")));
    else if (code && RESUMABLE_CODES.has(code)) {
      el.append(button("Continue", "", () => {
        el.remove();
        void resume();
      }));
    }
    return el;
  }

  /** The chat moved to drawing `d` (its run's target did, or it was rebound): its conversation is remembered there. */
  function movedTo(d: DrawingRef): void {
    bound = d;
    chatMoved(self, d);
    void restoreLast();
  }

  /** Remembers the conversation this drawing's chat shows, so that a reload brings it back. */
  function remember(): void {
    const slot = threadSlot(bound);
    try {
      slot?.store.setItem(slot.key, thread.id);
    } catch {
      // storage blocked: the conversation is found again only until the page goes
    }
  }

  /** Saves a copy of the conversation after the saves before it, so an older one never lands last. */
  function persist(t: Thread): void {
    const copy: Thread = { ...t, messages: [...t.messages] };
    lastSaved = Date.now();
    saving = saving.then(() => saveThread(copy)).catch(() => undefined);
  }

  /** While a run goes on, its conversation is saved at most every SAVE_EVERY ms, with the steps it has taken so far. */
  function saveSoon(): void {
    if (saveTimer) return;
    saveTimer = window.setTimeout(() => {
      saveTimer = 0;
      persist({ ...thread, messages: [...thread.messages, ...stepAdded], updated: Date.now(), running: true });
    }, Math.max(0, lastSaved + SAVE_EVERY - Date.now()));
  }

  /** The run is over: its last save is the conversation as it ends (still marked running when a lost connection cut it off). */
  function saveDone(): void {
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = 0;
    stepAdded = [];
    persist({ ...thread });
  }

  /**
   * A chat made for its drawing, or moved to one: the conversation it showed last comes back when the
   * chat is empty and idle. A conversation the chat already holds goes on under the drawing it is in now.
   */
  async function restoreLast(): Promise<void> {
    if (thread.messages.length || running) {
      remember();
      return;
    }
    const slot = threadSlot(bound);
    let id: string | null = null;
    try {
      id = slot?.store.getItem(slot.key) ?? null;
    } catch {
      id = null;
    }
    if (!id) return;
    const t = await loadThread(id).catch(() => null);
    if (!t?.messages.length || running || thread.messages.length) return;
    await showThread(t);
  }

  /** Goes on with a conversation a run was cut off in (a reload, a lost connection): nothing new is sent. */
  async function resume(): Promise<void> {
    if (running || !thread.messages.length) return;
    interrupt?.remove();
    interrupt = null;
    thread.running = true;
    persist(thread);
    await runTurn();
  }

  /** The note under a conversation a run was cut off in: Continue goes on from where it stopped. */
  function interruptedNote(): HTMLElement {
    return h("div", { cls: "ag-note ag-interrupted" }, h("span", { text: "Interrupted" }), button("Continue", "", () => void resume()));
  }

  // ---- conversations ----------------------------------------------------------------

  function refreshTitle(): void {
    (title.firstChild as HTMLElement).textContent = thread.title;
  }

  async function showThread(t: Thread): Promise<void> {
    if (running) return;
    thread = t;
    interrupt = null;
    remember();
    files.clear();
    rows.clear();
    subs.clear();
    refreshTitle();
    refreshComposer();
    costLabel.textContent = costText(t.cost);
    if (!t.messages.length) {
      showEmpty();
      return;
    }
    log.replaceChildren();
    const { toolsFor } = await import("./tools.ts");
    const tools = new Map(toolsFor(true).map((x) => [x.spec.function.name, x]));
    let sink: Sink | null = null;
    let answer = "";
    const close = (): void => {
      if (sink?.turn) finishTurn(sink.turn, null, answer, null);
      answer = "";
    };
    const withPicture: string[] = [];
    for (const m of t.messages) {
      if (m.role === "user") {
        const parts = typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content;
        const first = parts[0];
        if (first?.type === "text" && first.text.startsWith(TOOL_PICTURES)) {
          // older ones are saved as a note in the picture's place: each still belongs to its call
          for (const p of parts) {
            if (p.type !== "image_url" && !isDropped(p)) continue;
            const id = withPicture.shift();
            if (p.type !== "image_url") continue;
            const c = id ? rows.get(id) : undefined;
            if (c) c.pics.append(thumb(p.image_url.url, null, ""));
          }
          continue;
        }
        close();
        const text = parts
          .filter((p) => p.type === "text" && !p.text.startsWith(NOW))
          .map((p) => (p as { text: string }).text)
          .join("\n").replace(/\n\n\[Attached for import_file:[^\]]*\]$/, "");
        const pics = parts.filter((p): p is Extract<ContentPart, { type: "image_url" }> => p.type === "image_url").map((p) => p.image_url.url);
        // the objects it was sent with, as its Now note lists them
        const now = parts.find((p) => p.type === "text" && p.text.startsWith(NOW));
        const selection = now?.type === "text" ? [...now.text.matchAll(NOW_OBJECT)].map((x) => x[1]) : [];
        userBubble(text.replace(/^Attached picture .*:$/gm, "").trim(), pics, [], selection);
        const turn = newTurn();
        sink = newSink(turn.list, turn.answer, { turn });
      } else if (m.role === "assistant" && sink) {
        for (const r of m.reasoning_details ?? []) if (r.text) addReasoning(sink, r.text, false);
        sink.reasoning = null;
        if (m.content) {
          addText(sink, m.content);
          drawText(sink, true);
          if (sink.text) sink.text.el.replaceChildren(...draw(m.content));
          // said on the way to its tool calls, or the answer
          if (m.tool_calls?.length) demote(sink);
          else answer = m.content;
          sink.text = null;
        }
        for (const c of m.tool_calls ?? []) {
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(c.function.arguments) as Record<string, unknown>;
          } catch {
            // shown without its input
          }
          const tool = tools.get(c.function.name);
          let label = c.function.name;
          try {
            label = tool ? tool.label(args) : label;
          } catch {
            // the bare name
          }
          toolRow(sink, c.id, label, args);
        }
      } else if (m.role === "tool") {
        const c = rows.get(m.tool_call_id);
        if (!c) continue;
        const ok = !/^(Error:|Stopped by the user)/.test(m.content);
        finishRow(c, ok, m.content, [], []);
        for (let n = picturesAfter(m.content); n > 0; n--) withPicture.push(m.tool_call_id);
      }
    }
    close();
    doing = "";
    // cut off mid-run (a reload, a closed tab, a lost connection) and not at its answer: it goes on from there
    if (t.running && !answeredAtEnd(t)) {
      interrupt = interruptedNote();
      log.append(interrupt);
    }
    stick = true;
    follow();
  }

  async function threadMenu(): Promise<void> {
    const all = (await listThreads()).filter((t) => t.messages.length);
    const rowsOf: MenuRow[] = [
      { label: "New chat", run: () => void showThread(newThread()) },
      ...(all.length ? (["-"] as MenuRow[]) : []),
      ...all.slice(0, 30).map((t): MenuRow => ({ label: t.drawing ? `${t.title} · ${fileBase(t.drawing)}` : t.title, checked: () => t.id === thread.id, run: () => void showThread(t) })),
    ];
    if (thread.messages.length) {
      rowsOf.push("-", {
        label: "Delete This Chat",
        run: () => {
          const gone = thread.id;
          void deleteThread(gone).then(() => showThread(newThread()));
        },
      });
    }
    const r = title.getBoundingClientRect();
    openContextMenu(rowsOf, r.left, r.bottom + 4, title);
  }

  // ---- models and credit ----------------------------------------------------------------

  function refreshModel(): void {
    const s = agentSettings(shared.serverAi);
    // the planner's name, short; both in full on its tooltip
    modelLabel.textContent = shortModel(s.planner).replace(/^claude-/, "");
    modelLabel.title = `${shortModel(s.planner)} + ${shortModel(s.worker)}`;
  }

  /** What was charged, in the credit's currency; nothing where the agents are free. */
  function costText(amount: number): string {
    const t = shared.serverAi?.credit;
    return amount && t ? formatCredit(amount, t.currency) : "";
  }

  function refreshCredit(): void {
    const t = shared.serverAi?.credit;
    creditBtn.hidden = !t || shared.balance === null;
    if (!t || shared.balance === null) return;
    creditBtn.textContent = formatCredit(shared.balance, t.currency);
    creditBtn.classList.toggle("low", shared.balance < t.hold);
  }

  // ---- composer -------------------------------------------------------------------------

  function autosize(): void {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }

  /** The chips over the message box: the selection the message will carry, the files attached, and the message waiting its turn. */
  function renderChips(): void {
    const out: HTMLElement[] = [];
    const sel = selectionOut ? [] : selected();
    if (sel.length && bound) {
      const doc = bound.session.doc;
      const chip = objectsChip(sel, selectionLabel(doc, sel), ICONS.selection, selectionKinds(doc, sel));
      chip.classList.add("ag-chip-sel");
      const x = h("button", { cls: "ag-chip-x", html: ICONS.cross, attrs: { type: "button", title: "Leave the selection out", "aria-label": "Leave the selection out" } });
      x.addEventListener("click", () => {
        selectionOut = true;
        renderChips();
      });
      out.push(h("span", { cls: "ag-chip sel" }, chip, x));
    }
    for (const [i, f] of pending.entries()) {
      const x = h("button", { cls: "ag-chip-x", html: ICONS.cross, attrs: { type: "button", title: "Remove", "aria-label": `Remove ${f.name}` } });
      x.addEventListener("click", () => {
        pending.splice(i, 1);
        renderChips();
      });
      out.push(h("span", { cls: "ag-chip" }, h("span", { cls: "ag-chip-icon", html: ICONS.file }), h("span", { cls: "ag-chip-name", text: f.name, attrs: { translate: "no" } }), x));
    }
    if (queued !== null) {
      const x = h("button", { cls: "ag-chip-x", html: ICONS.cross, attrs: { type: "button", title: "Remove", "aria-label": "Remove" } });
      x.addEventListener("click", () => {
        queued = null;
        renderChips();
      });
      out.push(h("span", { cls: "ag-chip next", attrs: { title: "Sent when the agent is done" } }, h("span", { cls: "ag-chip-icon", html: ICONS.next }), h("span", { cls: "ag-chip-name", text: queued.replace(/\s+/g, " "), attrs: { translate: "no" } }), x));
    }
    // drawn again only when what it shows has changed, so a chip being pointed at stays under the pointer
    const key = `${out.map((el) => el.textContent).join("|")}:${sel.length <= 40 ? sel.join(",") : `${sel.length},${sel[0]},${sel[sel.length - 1]}`}`;
    if (key === chips.dataset.key && out.length === chips.childElementCount) return;
    chips.dataset.key = key;
    chips.hidden = out.length === 0;
    chips.replaceChildren(...out);
  }

  function attach(list: Iterable<File>): void {
    for (const f of list) if (!pending.some((p) => p.name === f.name && p.size === f.size)) pending.push(f);
    renderChips();
  }

  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
    // the editor's shortcuts stay out of the chat
    e.stopPropagation();
  });
  input.addEventListener("paste", (e) => {
    const pics = [...(e.clipboardData?.files ?? [])];
    if (pics.length) {
      e.preventDefault();
      attach(pics);
    }
  });
  sendBtn.addEventListener("click", submit);
  stopBtn.addEventListener("click", () => running?.abort());
  attachBtn.addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => {
    attach(picker.files ?? []);
    picker.value = "";
  });
  // files dropped on the panel are attached here, not opened as the drawing (the window's drop handler)
  for (const type of ["dragenter", "dragover", "dragleave", "drop"] as const) {
    root.addEventListener(type, (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      root.classList.toggle("drop", type === "dragenter" || type === "dragover");
      if (type === "drop") attach(e.dataTransfer.files);
    });
  }
  title.addEventListener("click", () => void threadMenu());
  newBtn.addEventListener("click", () => void showThread(newThread()));
  const drawTall = (): void => {
    root.classList.toggle("tall", tall);
    tallBtn.innerHTML = tall ? ICONS.shorter : ICONS.taller;
    tallBtn.title = tall ? "Back Among the Palettes" : "Full Height";
    tallBtn.setAttribute("aria-label", tallBtn.title);
    tallBtn.setAttribute("aria-pressed", String(tall));
  };
  tallBtn.addEventListener("click", () => setTall(!tall));
  tallWatchers.add(drawTall);
  drawTall();
  creditBtn.addEventListener("click", openCreditDialog);
  // what is selected in the drawing shows in the message box as it changes; a new selection is the message's again
  const offSelection = store.on("selection", () => {
    if (!bound?.isShown()) return;
    selectionOut = false;
    renderChips();
    refreshEmpty();
  });
  // an object deleted or renamed changes what the chip says
  const offSession = store.on("session", () => {
    if (bound?.isShown()) renderChips();
  });

  // ---- where it works ---------------------------------------------------------------

  let whereKey = "";

  /** The top line: the drawing this chat works in, and the agents at work (or done) in the others, each a way to its tab. With one drawing open there is nothing to say. */
  function where(): void {
    const others = [...chats.values()].filter((c) => c !== self && c.drawing()?.isOpen() && c.state() !== "idle");
    const name = bound ? fileBase(bound.name()) : "";
    const open = appContext()?.drawings().length ?? 0;
    const key = JSON.stringify([name, open, others.map((c) => [c.drawing()!.name(), c.state()])]);
    if (key === whereKey) return;
    whereKey = key;
    whereEl.hidden = open < 2 && !others.length;
    const here = h(
      "span",
      { cls: "ag-where-here", attrs: { title: bound ? `This chat's agent works in ${bound.name()}` : "Open or start a drawing for the agent to work in" } },
      h("span", { cls: "ag-where-icon", html: ICONS.file }),
      h("span", { cls: "ag-where-name", text: name || "No drawing open", attrs: { translate: "no" } }),
    );
    const chipsEl = others.map((c) => {
      const d = c.drawing()!;
      const state = c.state() as Exclude<ChatState, "idle">;
      const b = h(
        "button",
        { cls: `ag-where-other ${state}`, attrs: { type: "button", title: `${tabMark(d)?.title ?? ""}. Bring ${d.name()} to the front.` } },
        h("span", { cls: "ag-where-mark", html: ICONS[state] }),
        h("span", { cls: "ag-where-name", text: fileBase(d.name()), attrs: { translate: "no" } }),
      );
      b.addEventListener("click", () => d.show());
      return b;
    });
    whereEl.replaceChildren(here, ...(chipsEl.length ? [h("span", { cls: "ag-where-also", text: "Also:" }), ...chipsEl] : []));
  }

  /** What the pill over the drawing says for this chat: what it asks, what it is doing, or how its run just ended. */
  function pill(): Pill | null {
    if (running) {
      const ask = [...asks.values()][0];
      if (ask) return { kind: "asking", text: ask.ask, count: ask.count(), done: ask.done, skip: ask.skip };
      return { kind: "working", text: doing || "Writing", own: doingOwn && !!doing, stop: () => running?.abort() };
    }
    if (ended && Date.now() < ended.until) return ended.pill;
    ended = null;
    return null;
  }

  refreshModel();
  refreshCredit();
  refreshComposer();
  showEmpty();
  renderChips();
  self = {
    root,
    drawing: () => bound,
    state: () => (running ? (waits.size || asks.size ? "waiting" : "working") : (unseen ?? "idle")),
    waitingFor: () => [...waits.values()][0] ?? null,
    waitsFor: (d) => [...waits.values()].find((w) => w.drawing === d)?.label ?? null,
    asking: () => [...asks.values()][0]?.ask ?? null,
    pill,
    empty: () => !thread.messages.length && !running,
    stop: () => running?.abort(),
    rebind: (d) => {
      // a run's target says when it moves; the chat follows it there
      if (target && target.current !== d) target.follow(d);
      else movedTo(d);
      renderChips();
      refreshEmpty();
    },
    seen: () => {
      renderChips();
      if (!unseen || !bound?.isShown()) return;
      unseen = null;
      stateChanged();
    },
    refresh: () => {
      refreshModel();
      refreshCredit();
      refreshEmpty();
    },
    where,
    showThread,
    ask: (text) => {
      input.value = text;
      autosize();
      if (running) input.focus();
      else void send();
    },
    dispose: () => {
      running?.abort();
      offSelection();
      offSession();
      tallWatchers.delete(drawTall);
      window.clearInterval(clock);
      root.remove();
    },
  };
  void restoreLast();
  return self;
}

// ---- small parts ---------------------------------------------------------------------

function iconButton(svg: string, label: string): HTMLButtonElement {
  return h("button", { cls: "ag-icon", html: svg, attrs: { type: "button", title: label, "aria-label": label } });
}

function button(text: string, cls: string, run: () => void): HTMLButtonElement {
  const b = h("button", { cls: `btn small ${cls}`.trim(), text, attrs: { type: "button" } });
  b.addEventListener("click", run);
  return b;
}

function thumb(url: string, full: Blob | null, caption: string): HTMLElement {
  const img = h("img", { attrs: { src: url, alt: caption || "Picture", loading: "lazy" } });
  const b = h("button", { cls: "ag-thumb", attrs: { type: "button", title: caption || "Open the picture" } }, img);
  b.addEventListener("click", () => lightbox(url, full, caption));
  return b;
}

function lightbox(url: string, full: Blob | null, caption: string): void {
  const shown = full ? URL.createObjectURL(full) : url;
  const close = (): void => {
    back.remove();
    document.removeEventListener("keydown", key, true);
    if (full) URL.revokeObjectURL(shown);
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };
  const save = button("Download", "", () => {
    if (full) downloadBlob("render.png", full);
    else if (inShell()) {
      // the desktop app saves through its own dialog, so the picture's bytes are read from its address first
      fetch(url)
        .then((r) => r.blob())
        .then((blob) => downloadBlob("picture.jpg", blob))
        .catch(() => toast("Rodeo couldn't save that picture."));
    } else {
      const a = h("a", { attrs: { href: url, download: "picture.jpg" }, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
    }
  });
  const back = h(
    "div",
    { cls: "ag-lightbox", attrs: { role: "dialog", "aria-label": caption || "Picture" } },
    h("img", { attrs: { src: shown, alt: caption } }),
    h("div", { cls: "ag-lightbox-bar" }, h("span", { cls: "ag-lightbox-cap", text: caption }), save, button("Close", "", close)),
  );
  back.addEventListener("click", (e) => {
    if (e.target === back) close();
  });
  document.addEventListener("keydown", key, true);
  document.body.append(back);
}

function fileChip(f: OutFile): HTMLElement {
  const b = h("button", { cls: "ag-file dl", html: ICONS.file, attrs: { type: "button", title: `Download ${f.name}` } }, `${f.name} · ${kb(f.blob.size)}`);
  b.addEventListener("click", () => downloadBlob(f.name, f.blob));
  return b;
}

function kb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function clip(s: string): string {
  return s.length > DETAIL_CHARS ? `${s.slice(0, DETAIL_CHARS)}…` : s;
}

function usageTokens(u: Usage): number {
  return u.promptTokens + u.completionTokens;
}



