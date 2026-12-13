// The chat viewer's page, an MCP App shown inside a chat: a box to drop a CAD or 3D file on, the file
// as a picture to turn (3D) or pan (plan), Save as in the formats the converter writes, and a note
// to the model about what the file holds (ui/update-model-context). A link the chat passes in
// (show_viewer's link) is loaded from this server. The file is read in this page; nothing is uploaded.

import "../tokens.css";
import "./viewer.css";
import { formats, summaryLine, summaryText, type DrawingSummary } from "../convert/index.ts";
import { showPreview3d } from "../convert/page/preview3d.ts";
import { Host, PROTOCOL_VERSION, type HostContext } from "./host.ts";
import { linkTarget, REFUSED_LINK, type LinkTarget } from "./links.ts";
import { labelOf, readFile, release, saveAs, type Reading } from "./read.ts";

/** A file bigger than this is not read here: the chat's frame has less memory than the editor. */
const MAX_BYTES = 100 * 1024 * 1024;
/** The text the model is given about the file: the host takes under 2,000 characters. */
const MODEL_TEXT_MAX = 1900;
/** The formats offered first, when the converter writes them: the usual ones for a drawing. */
const PREFERRED = ["pdf", "svg", "dxf", "ifc", "obj", "glb"];

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const drop = $("drop");
const view = $("view");
const nameEl = $("name");
const kindEl = $("kind");
const picture3d = $("picture3d");
const plan = $("plan");
const tab3d = $<HTMLButtonElement>("tab-3d");
const tabPlan = $<HTMLButtonElement>("tab-plan");
const formatSel = $<HTMLSelectElement>("format");
const saveBtn = $<HTMLButtonElement>("save");
const download = $<HTMLAnchorElement>("download");
const note = $("note");
const openBtn = $<HTMLButtonElement>("open");
const fullBtn = $<HTMLButtonElement>("full");

const host = new Host();
/** The file on screen, and what the 3D picture was made with (kept to dispose on the next file). */
let reading: Reading | null = null;
let preview: { dispose(): void } | null = null;
/** The Rodeo address Open in Rodeo goes to: only a linked file has one. */
let openUrl: string | null = null;
/** The read in progress: a newer one makes an older one's answer stale. */
let readNo = 0;

/** Shows a line for the person, or hides the line for null. */
function say(text: string | null): void {
  note.textContent = text ?? "";
  note.hidden = text === null;
}

/** Shows or hides Open in Rodeo, which is offered only for a linked file. */
function offerOpen(show: boolean): void {
  openBtn.hidden = !show || openUrl === null;
}

/** Opens the file's Rodeo page: the link's own address, in the host's window. */
function openInRodeo(): void {
  if (openUrl !== null) void host.request("ui/open-link", { url: openUrl }).catch(() => say("The chat didn't open the link."));
}

/** Reads bytes and shows them. A newer read replaces this one; a read that fails goes back to the box. */
async function show(bytes: Uint8Array, name: string): Promise<void> {
  const no = ++readNo;
  drop.hidden = true;
  view.hidden = true;
  offerOpen(false);
  say(`Reading ${name}…`);
  try {
    const next = await readFile(bytes, name, (step) => {
      if (no === readNo) say(`${step}…`);
    });
    if (no !== readNo) {
      release(next);
      return;
    }
    if (reading) release(reading);
    reading = next;
    say(null);
    // after the clear: showReading may say what it can't show (no 3D here)
    showReading(name, next);
    void tellModel(name, next.summary);
  } catch (err) {
    if (no !== readNo) return;
    drop.hidden = false;
    say(`Could not read ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Puts a read file on the page: its name and facts, its picture, and the formats to save it in. */
function showReading(name: string, r: Reading): void {
  nameEl.textContent = name;
  kindEl.textContent = summaryLine(r.summary);
  view.hidden = false;
  preview?.dispose();
  preview = null;
  picture3d.replaceChildren();
  plan.replaceChildren();

  let has3d = false;
  if (r.mesh) {
    try {
      preview = showPreview3d(picture3d, r.mesh);
      has3d = true;
    } catch {
      say("This chat can't show 3D here.");
      offerOpen(true);
    }
  }
  const svg = r.plan === null ? null : plainSvg(r.plan);
  if (svg) plan.append(svg);

  tab3d.hidden = !has3d;
  tabPlan.hidden = svg === null;
  setMode(has3d ? "3d" : "plan");
  if (!has3d && svg === null) say("No picture for this file.");
  fillFormats();
  download.hidden = true;
}

/** Shows the 3D picture or the plan. */
function setMode(mode: "3d" | "plan"): void {
  picture3d.hidden = mode !== "3d";
  plan.hidden = mode !== "plan";
  tab3d.setAttribute("aria-selected", String(mode === "3d"));
  tabPlan.setAttribute("aria-selected", String(mode === "plan"));
}

/** The formats the converter writes, the usual ones first. */
function fillFormats(): void {
  const ids = formats().write;
  const ordered = [...PREFERRED.filter((id) => ids.includes(id)), ...ids.filter((id) => !PREFERRED.includes(id))];
  formatSel.replaceChildren(...ordered.map((id) => new Option(labelOf(id), id)));
}

/**
 * The plan as a picture the page can show: the SVG parsed (not put in as text), with its scripts, its
 * foreign content, its pictures and every link out taken away. The chat's frame has no place for them.
 */
function plainSvg(text: string): SVGElement | null {
  const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = parsed.documentElement;
  if (svg.nodeName.toLowerCase() !== "svg" || parsed.querySelector("parsererror")) return null;
  for (const el of Array.from(svg.querySelectorAll("script, foreignObject, iframe, object, embed, image"))) el.remove();
  for (const el of Array.from(svg.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      else if ((attr.name === "href" || attr.name === "xlink:href") && !attr.value.startsWith("#")) el.removeAttribute(attr.name);
    }
  }
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  return document.importNode(svg, true) as unknown as SVGElement;
}

/** Saves the file in the format chosen, and offers the download. A blocked download shows no error here: the chat may stop it. */
async function save(): Promise<void> {
  if (reading === null) return;
  const format = formatSel.value;
  saveBtn.disabled = true;
  say(`Converting to ${labelOf(format)}…`);
  try {
    const made = await saveAs(reading, format);
    const url = URL.createObjectURL(new Blob([made.bytes as BlobPart], { type: made.mime }));
    download.href = url;
    download.download = made.name;
    download.textContent = `Download ${made.name} (${Math.max(1, Math.round(made.bytes.byteLength / 1024))} KB)`;
    download.hidden = false;
    download.click();
    say("If nothing saved, this chat may block downloads. Use Download.");
  } catch (err) {
    say(`Could not convert to ${labelOf(format)}: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    saveBtn.disabled = false;
  }
}

/** Gives the model what the file holds, so it can answer questions about it. The host keeps the latest only. */
async function tellModel(name: string, s: DrawingSummary): Promise<void> {
  const text = [`The person dropped ${name} into the Rodeo viewer.`, ...summaryText(s)].join("\n").slice(0, MODEL_TEXT_MAX);
  try {
    await host.request("ui/update-model-context", { content: [{ type: "text", text }] });
  } catch (err) {
    // the viewer still works without it: the model just doesn't get the facts
    console.warn("the host didn't take the file's facts", err);
  }
}

/** Loads a Rodeo link: this server's own send, share or gallery link. Anything else is refused. */
async function loadLink(link: string): Promise<void> {
  const origin = document.querySelector<HTMLMetaElement>('meta[name="rodeo-origin"]')?.content ?? "";
  const target = origin === "" ? null : linkTarget(link, [origin]);
  if (target === null) {
    say(REFUSED_LINK);
    return;
  }
  openUrl = target.openUrl;
  const no = ++readNo;
  drop.hidden = true;
  view.hidden = true;
  say("Loading the drawing…");
  let res: Response;
  try {
    res = await fetch(target.contentUrl);
  } catch {
    // a chat's frame may not be allowed to read the link's bytes: the link still opens in Rodeo
    if (no === readNo) fail("This chat can't load the link here.");
    return;
  }
  if (no !== readNo) return;
  if (res.status === 401 || res.status === 403) return fail("This link needs its password. Open it in Rodeo.");
  if (!res.ok) return fail("This link has gone.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (no !== readNo) return;
  await show(bytes, await nameOf(target));
}

/** Shows a failed link: the line, the box, and Open in Rodeo. */
function fail(message: string): void {
  drop.hidden = false;
  say(message);
  offerOpen(true);
}

/** The file's name, from the link's facts (a gallery drawing has none, so its bytes are told by their content). */
async function nameOf(target: LinkTarget): Promise<string> {
  if (target.kind === "gallery") return "drawing";
  try {
    const facts = (await (await fetch(target.contentUrl.replace(/\/content$/, ""))).json()) as { name?: unknown; fileName?: unknown };
    const name = typeof facts.name === "string" ? facts.name : typeof facts.fileName === "string" ? facts.fileName : "";
    return name !== "" ? name : "drawing";
  } catch {
    return "drawing";
  }
}

/** Applies the host's theme and size settings to the page. */
function applyContext(ctx: HostContext | undefined): void {
  if (!ctx) return;
  if ((ctx.theme === "light" || ctx.theme === "dark") && document.documentElement.dataset.theme !== ctx.theme) {
    document.documentElement.dataset.theme = ctx.theme;
    redrawPicture();
  }
  if (ctx.displayMode === "fullscreen") fullBtn.hidden = true;
}

/**
 * Draws the 3D picture again: its background is the page's colour as it was when the picture was made,
 * so a change of theme needs a new picture.
 */
function redrawPicture(): void {
  if (reading === null || reading.mesh === null || tab3d.hidden) return;
  preview?.dispose();
  preview = null;
  picture3d.replaceChildren();
  try {
    preview = showPreview3d(picture3d, reading.mesh);
  } catch {
    say("This chat can't show 3D here.");
  }
}

// ---- wiring ----------------------------------------------------------------------------

$("pick").addEventListener("click", () => $<HTMLInputElement>("file").click());
$<HTMLInputElement>("file").addEventListener("change", (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) void pick(file);
});
tab3d.addEventListener("click", () => setMode("3d"));
tabPlan.addEventListener("click", () => setMode("plan"));
saveBtn.addEventListener("click", () => void save());
openBtn.addEventListener("click", () => openInRodeo());
fullBtn.addEventListener("click", () => {
  host.request("ui/request-display-mode", { mode: "fullscreen" }).then(
    (res) => {
      if ((res as { mode?: string }).mode !== "fullscreen") say("The chat keeps the viewer at its size.");
    },
    () => say("The chat didn't make room for a larger view."),
  );
});

// a drop anywhere on the page reads the file, and a drop that misses the page never navigates away
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("is-over");
});
window.addEventListener("dragleave", (e) => {
  if (e.relatedTarget === null) drop.classList.remove("is-over");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("is-over");
  const file = e.dataTransfer?.files[0];
  if (file) void pick(file);
});

/** A file the person picked or dropped. */
async function pick(file: File): Promise<void> {
  if (file.size > MAX_BYTES) {
    say(`${file.name} is too big for the chat viewer (over 100 MB).`);
    return;
  }
  openUrl = null;
  offerOpen(false);
  await show(new Uint8Array(await file.arrayBuffer()), file.name);
}

// the page's size goes to the host, so the chat can fit the frame to it
new ResizeObserver(() => {
  host.notify("ui/notifications/size-changed", { width: Math.ceil(document.body.scrollWidth), height: Math.ceil(document.body.scrollHeight) });
}).observe(document.body);

host.on("ui/notifications/tool-input", (params) => {
  const link = (params.arguments as { link?: unknown } | undefined)?.link;
  if (typeof link === "string" && link !== "") void loadLink(link);
});
host.on("ui/notifications/host-context-changed", (params) => applyContext(params as HostContext));
host.on("ui/resource-teardown", () => {
  if (reading) release(reading);
  reading = null;
  preview?.dispose();
  preview = null;
  return {};
});

// the handshake: a page opened on its own (not framed) has no host to answer
if (window.parent !== window) {
  host
    .request<{ hostContext?: HostContext }>("ui/initialize", {
      protocolVersion: PROTOCOL_VERSION,
      appInfo: { name: "Rodeo viewer", version: "1" },
      appCapabilities: {},
    })
    .then((init) => {
      applyContext(init.hostContext);
      host.notify("ui/notifications/initialized");
    })
    .catch(() => say("The chat didn't start the viewer."));
}
