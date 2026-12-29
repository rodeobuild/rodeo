// A report's file on its way to the Rodeo team, after its form or card has gone: a card in the
// message stack at the foot of the window (app/toast.ts's #toasts) with the file's name, how far it
// has got and a bar, so the sender sees it go and keeps Rodeo open until it is in. Leaving while one
// is on its way asks first (beforeunload in a browser, the window's close in the desktop app). A file
// that stops part way can be sent again from where it got to; once in, the card thanks and goes.
//
// Files used to go with their form still open, the progress on its Send button: closing the form or
// the tab stopped them, and most large files arrived half sent.

import { h } from "../../app/dom.ts";
import { holdLeave } from "../../app/shellWindow.ts";
import { reportFailure } from "../../app/reports.ts";
import { errorMessage } from "../../app/toast.ts";
import { ApiError, feedback } from "../../platform/api.ts";
import type { FeedbackSent } from "../../platform/protocol.ts";
import { FILE_CHANGED, isFileGone } from "./readable.ts";

/** how long the thanks stays once a file is in */
const THANKS_MS = 5000;

export interface SendFile {
  /** the report's answer: its id and the token its file goes with */
  readonly sent: FeedbackSent;
  readonly name: string;
  readonly bytes: Blob | Uint8Array;
  /** what the card says once the file is in; "Thanks. It's with us." by default */
  readonly thanks?: string;
}

interface Running {
  readonly job: SendFile;
  readonly el: HTMLElement;
  state: "sending" | "stopped" | "sent";
  done: number;
  total: number;
}

const running = new Set<Running>();

/** "44%": never 100 until the server has it all */
function percent(r: Running): string {
  const p = r.total > 0 ? Math.floor((r.done / r.total) * 100) : 0;
  return `${r.state === "sent" ? 100 : Math.min(p, 99)}%`;
}

function sending(): Running[] {
  return [...running].filter((r) => r.state === "sending");
}

/** What leaving would stop, in a sentence; null when nothing is on its way. */
function leaving(): string | null {
  const now = sending();
  if (now.length === 0) return null;
  return now.length === 1 ? `${now[0]!.job.name} is still sending (${percent(now[0]!)}).` : `${now.length} files are still sending.`;
}

let guarded = false;

/** Asks before the page or the app goes while a file is on its way (set up with the first file). */
function guardLeaving(): void {
  if (guarded) return;
  guarded = true;
  window.addEventListener("beforeunload", (e) => {
    if (leaving() === null) return;
    e.preventDefault();
    e.returnValue = "";
  });
  holdLeave(leaving);
}

function draw(r: Running, error: string | null = null, again = false): void {
  const name = h("span", { cls: "fb-sending-name", text: r.job.name, title: r.job.name });
  if (r.state === "sent") {
    r.el.replaceChildren(h("span", { cls: "fb-sending-text" }, r.job.thanks ?? "Thanks. It's with us."));
    r.el.classList.add("sent");
    return;
  }
  const bar = h("span", { cls: "fb-sending-bar" }, h("span", { cls: "fb-sending-fill" }));
  (bar.firstElementChild as HTMLElement).style.width = percent(r);
  if (r.state === "sending") {
    r.el.replaceChildren(
      h("span", { cls: "fb-sending-head" }, h("span", { cls: "fb-sending-text" }, "Sending ", name), h("span", { cls: "fb-sending-pct", text: percent(r) })),
      bar,
      h("span", { cls: "fb-sending-note", text: "Keep Rodeo open until it's sent." }),
    );
    return;
  }
  const buttons: HTMLElement[] = [];
  if (again) {
    const retry = h("button", { cls: "btn small primary", text: "Try again", attrs: { type: "button" } });
    retry.addEventListener("click", () => start(r, true));
    buttons.push(retry);
  }
  const close = h("button", { cls: "btn small", text: "Close", attrs: { type: "button" } });
  close.addEventListener("click", () => finish(r));
  buttons.push(close);
  r.el.replaceChildren(
    h("span", { cls: "fb-sending-head" }, h("span", { cls: "fb-sending-text" }, name, ` stopped at ${percent(r)}`)),
    bar,
    ...(error ? [h("span", { cls: "fb-sending-note", text: error })] : []),
    h("span", { cls: "fb-sending-actions" }, ...buttons),
  );
}

function finish(r: Running): void {
  running.delete(r);
  r.el.remove();
}

function start(r: Running, resume: boolean): void {
  r.state = "sending";
  r.el.classList.remove("stopped");
  draw(r);
  let shown = -1;
  feedback
    .file(
      r.job.sent,
      r.job.bytes,
      (done, total) => {
        r.done = done;
        r.total = total;
        // the whole card again only when the number changes
        const p = Math.floor((done / Math.max(total, 1)) * 100);
        if (p !== shown) {
          shown = p;
          draw(r);
        }
      },
      undefined,
      resume,
    )
    .then(() => {
      r.state = "sent";
      draw(r);
      window.setTimeout(() => finish(r), THANKS_MS);
    })
    .catch((err: unknown) => {
      r.state = "stopped";
      r.el.classList.add("stopped");
      // the server no longer takes it (an hour went by): sending again can't help. A 404 that was a proxy's
      // page is not that: the server's own answer is JSON
      const gone = err instanceof ApiError && err.status === 404 && !err.proxied;
      // written over while it was going: what is left of it can't be read, now or later
      const changed = isFileGone(err);
      draw(r, gone ? "It can't be sent now." : changed ? FILE_CHANGED : errorMessage(err), !gone && !changed);
      // the team only sees a report whose file never came: this says why
      reportFailure("report-file", err, { mb: Math.round((r.total / 1048576) * 10) / 10, percent: percent(r), resumed: resume });
    });
}

/** Sends a report's file, showing it go until it is in; the form or card that sent the report can close. */
export function sendFile(job: SendFile): void {
  guardLeaving();
  const host = document.getElementById("toasts") ?? document.body;
  const size = job.bytes instanceof Blob ? job.bytes.size : job.bytes.length;
  const el = h("div", { cls: "toast info notice fb-sending", attrs: { role: "status", "aria-live": "polite" } });
  const r: Running = { job, el, state: "sending", done: 0, total: size };
  running.add(r);
  host.append(el);
  start(r, false);
}

/** How many reports' files are on their way now. */
export function filesSending(): number {
  return sending().length;
}
