/// <reference types="vite/client" />
// The Start tab's page: in the drawing's place while no drawing is in front, with the editor's bars
// and panels round it as they are round a drawing. It shows before a drawing is open, and over open
// ones from the Start tab of the strip (docTabs.ts) or Window > Home Screen; a drawing's tab, Esc or
// its Back button (where no strip shows the drawings) goes back. Its head says what Rodeo is and
// holds the ways to start (open a file, or drop one anywhere, fileio.ts; a new drawing; a template)
// beside the art, a short loop of a plan becoming a model and a render (startArt.ts). Under it, the
// drawings opened lately, and the blocks features register there (the free account for someone not
// signed in, the latest news, the sponsor); then what Rodeo can be: the Work Like picker
// (looks/picker.ts), whose choice rearranges the editor round the page; then the footer's links. It
// steps aside while a file loads, so the loading card shows. The markup is in index.html. "Try
// sample" exists only in the dev server, where Vite serves ../samples/sample.vwx at /__sample.vwx.

import { byId, h } from "./dom.ts";
import { registerWelcome, type RecentFile, type ShowRecent } from "./ext.ts";
import { language, languagePicker } from "./i18n.ts";
import { isLoading, onLoading } from "./loading.ts";
import { lookPicker } from "./looks/picker.ts";
import { type RecentEntry, onRecentChange, recentList } from "./recent.ts";
import { startArt } from "./startArt.ts";
import { store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";
import "./welcome.css";

export interface WelcomeActions {
  openPicker(): void;
  newDrawing(): void;
  newFromTemplate(): void;
  openBytes(bytes: Uint8Array, name: string): void;
  /** reopens a drawing from the recent list, read through its handle */
  openRecent(entry: RecentEntry): void;
  /** brings the page to the front, over the drawings open (they stay open in their tabs) */
  show(): void;
  /** back to the drawing the page was opened over; nothing to do with none open */
  back(): void;
  /** whether drawings are open behind the page */
  behind(): boolean;
}

registerWelcome(languagePicker, "foot");

/** How many recent drawings the hub lists. */
const RECENT_SHOWN = 5;

const ICON_FILE = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.8h5.2L12.5 5v9.2H4z"/><path d="M9 1.8V5h3.5"/></svg>`;

/** the page, and what brings it to the front and leaves it (app.ts) */
let page: HTMLElement | null = null;
let acts: WelcomeActions | null = null;

/** Mounts the page; returns the call that looks again at whether drawings are open behind it. */
export function mountWelcome(root: HTMLElement, actions: WelcomeActions): () => void {
  page = root;
  acts = actions;
  // back to the drawing: shown only where no strip of tabs shows the drawings open (welcome.css)
  const back = h("button", { cls: "btn hub-back", text: "Back to drawing", hidden: true, attrs: { type: "button" } });
  back.addEventListener("click", () => actions.back());
  byId("welcome-head-slot").prepend(back);
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !actions.behind()) return;
    e.stopPropagation();
    actions.back();
  });
  byId("welcome-art").append(startArt());
  // under the columns, the Work Like picker: a look picked there rearranges the editor round the page
  byId("welcome-looks-slot").append(lookPicker());
  byId("welcome-open").addEventListener("click", () => actions.openPicker());
  byId("welcome-new").addEventListener("click", () => actions.newDrawing());
  byId("welcome-template").addEventListener("click", () => actions.newFromTemplate());

  const sample = byId<HTMLButtonElement>("welcome-sample");
  if (import.meta.env.DEV) {
    sample.hidden = false;
    sample.addEventListener("click", () => {
      void loadSample(actions);
    });
  }

  mountRecent(actions);

  // in front while no drawing is (none open, or the Start tab picked over them), and never while a
  // file loads; each showing starts at its top. Back shows with drawings open behind the page and
  // no strip of tabs to pick them from (a look without one, or Window > Show Document Tabs off)
  const strip = (): boolean => (document.querySelector(".doc-tabs")?.getClientRects().length ?? 0) > 0;
  const sync = (): void => {
    const shown = store.session === null && !isLoading();
    if (shown && root.hidden) root.scrollTop = 0;
    root.hidden = !shown;
    back.hidden = !shown || !actions.behind() || strip();
  };
  store.on("session", sync);
  onLoading(sync);
  // a look picked on the page may bring a strip, or take it away
  new MutationObserver(() => requestAnimationFrame(sync)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-look", "data-lk-doc-tabs"] });
  sync();
  return sync;
}

/** Window > Home Screen: the page in front of the drawings open, ready for the keyboard. */
export function showHome(): void {
  if (!page || !acts) return;
  acts.show();
  page.querySelector<HTMLButtonElement>("#welcome-open")?.focus();
}

/**
 * The Recent list: the drawings opened from this computer and those features list (the cloud's),
 * newest first. Shown while there are any, and redrawn whenever one of them changes.
 */
let paintRecent: () => void = () => {};
const featureFiles: (readonly RecentFile[])[] = [];

/** A place on the Recent list for a feature's drawings (ext.ts registerRecentFiles). */
export function recentSource(): ShowRecent {
  const at = featureFiles.push([]) - 1;
  return (files) => {
    featureFiles[at] = files;
    paintRecent();
  };
}

function mountRecent(actions: WelcomeActions): void {
  const section = byId("welcome-recent");
  const list = byId("welcome-recent-list");
  paintRecent = (): void => {
    const here: RecentFile[] = recentList().map((entry) => ({
      name: entry.name,
      folder: entry.folder,
      at: entry.openedAt,
      icon: ICON_FILE,
      open: () => actions.openRecent(entry),
    }));
    const files = [...here, ...featureFiles.flat()].sort((a, b) => b.at - a.at).slice(0, RECENT_SHOWN);
    section.hidden = files.length === 0;
    list.replaceChildren(...files.map(recentRow));
  };
  onRecentChange(paintRecent);
  paintRecent();
}

function recentRow(file: RecentFile): HTMLElement {
  const button = h(
    "button",
    { cls: "hub-file", attrs: { type: "button", title: file.folder ? `${file.name} · ${file.folder}` : file.name } },
    h("span", { cls: "hub-file-icon", html: file.icon }),
    h("span", { cls: "hub-file-name", text: file.name, attrs: { translate: "no" } }),
    h("span", { cls: "hub-file-time", text: timeAgo(file.at) }),
  );
  button.addEventListener("click", () => file.open());
  return h("li", {}, button);
}

/** How long ago a time was, as the list reads it: "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
function timeAgo(ms: number, now = Date.now()): string {
  const secs = (now - ms) / 1000;
  if (secs < 60) return "just now";
  if (secs < 3600) return `${Math.floor(secs / 60)} min ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)} h ago`;
  if (secs < 7 * 86400) {
    const days = Math.floor(secs / 86400);
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }
  const then = new Date(ms);
  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return then.toLocaleDateString(language().code === "en" ? "en-GB" : language().code, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

async function loadSample(actions: WelcomeActions): Promise<void> {
  try {
    const res = await fetch("/__sample.vwx");
    if (!res.ok) throw new Error(`sample not available (HTTP ${res.status})`);
    actions.openBytes(new Uint8Array(await res.arrayBuffer()), "sample.vwx");
  } catch (err) {
    toast(`Could not load the sample: ${errorMessage(err)}`);
  }
}
