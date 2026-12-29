// The check after a file comes in: while Rodeo is new, a card over the drawing asks whether the
// file the user just opened or imported looks right, with one click to report it (the form opens
// with a screenshot and the file ticked, report.ts) and one to say it does. Each file (by name and
// size) is asked about once on this device; the card goes when answered or closed, and when
// another drawing comes to the front. The answers are counted (app/visits.ts), so the admin page
// shows how files went for the people who brought them in, and how many left without answering.
// A file that looks right is asked for too, once, in the same card: a copy lets the team check that
// every part of that kind of file comes in, which is how the readers get better while Rodeo is new.
//
// A file that could not be read gets a card of its own straight away: why, in a line, and Send
// file, with an email to be told when it opens. The file and the failure go as a report (the
// failure filed with others like it, server/src/feedback.ts; the card goes and the file shows itself
// go at the foot of the window until it is in, sending.ts), and once it is fixed an admin tells
// everyone who waits on it from the admin page's Feedback tab. A file too large to send still
// lets its sender wait, as long as they give an email.

import { h } from "../../app/dom.ts";
import { onDocument } from "../../app/ext.ts";
import { store } from "../../app/state.ts";
import { isOpenedEmpty } from "../../app/readerFailure.ts";
import { errorMessage } from "../../app/toast.ts";
import { countCheck } from "../../app/visits.ts";
import { currentUser, feedback } from "../../platform/api.ts";
import { failureReason, withoutName } from "../../platform/failures.ts";
import { config } from "../account/config.ts";
import { kindOf, onBrought, type Brought } from "./brought.ts";
import { feedbackContext, feedbackDiagnostics, openFeedback, reportsOpen } from "./report.ts";
import { FILE_CHANGED, readableNow, sizeOf } from "./readable.ts";
import { sendFile } from "./sending.ts";

/** time to look at the drawing before being asked */
const ASK_AFTER_MS = 2500;
const ASKED_KEY = "openvwx.fileChecks";
/** files remembered as asked about; the oldest are forgotten */
const ASKED_KEPT = 200;
/** how long the thanks stays once a failed file is sent */
const THANKS_MS = 5000;

let card: HTMLElement | null = null;
let showing: Brought | null = null;
let timer = 0;

onBrought((b) => {
  if (!reportsOpen() || asked(b)) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => show(b), b.error ? 400 : ASK_AFTER_MS);
});

// the card is about the drawing it came into: another one brought to the front takes it away
onDocument((session) => {
  if (showing?.session && session !== showing.session) hide();
});

function keyOf(b: Brought): string {
  return `${b.name}|${b.size}`;
}

function askedList(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(ASKED_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function asked(b: Brought): boolean {
  return askedList().includes(keyOf(b));
}

function remember(b: Brought): void {
  try {
    const list = askedList().filter((k) => k !== keyOf(b));
    list.push(keyOf(b));
    localStorage.setItem(ASKED_KEY, JSON.stringify(list.slice(-ASKED_KEPT)));
  } catch {
    // storage off: the file may be asked about again
  }
}

function hide(): void {
  card?.remove();
  card = null;
  showing = null;
}

function show(b: Brought): void {
  // moved on to another drawing while waiting
  if (b.session && store.session !== b.session) return;
  const stage = document.getElementById("stage");
  if (!stage) return;
  hide();
  remember(b);
  countCheck(b.error ? "failed" : "asked", b.name, b.error ? failureReason(b.error) : undefined);
  if (b.error) {
    showFailed(stage, b, b.error);
    return;
  }

  const answer = (how: "ok" | "report" | "closed"): void => {
    countCheck(how, b.name);
    if (how === "ok" && sendable(b)) {
      askForCopy(b);
      return;
    }
    hide();
    if (how === "report") openFeedback("bug", { about: b });
  };
  const button = (label: string, primary: boolean, run: () => void): HTMLButtonElement => {
    const btn = h("button", { cls: primary ? "btn small primary" : "btn small", text: label, attrs: { type: "button" } });
    btn.addEventListener("click", run);
    return btn;
  };
  const close = h("button", { cls: "icon-btn fb-check-close", text: "×", title: "Close", attrs: { type: "button", "aria-label": "Close" } });
  close.addEventListener("click", () => answer("closed"));

  const title = `Does ${b.name} look right?`;
  const text = "If anything looks off, one click opens a report with a screenshot and the file.";
  card = h(
    "section",
    { cls: "fb-check", attrs: { role: "status", "aria-label": title } },
    h("div", { cls: "fb-check-head" }, h("h2", { cls: "fb-check-title", text: title, title: b.name }), close),
    h("p", { cls: "fb-check-text", text }),
    h("div", { cls: "fb-check-actions" }, button("Report a problem", true, () => answer("report")), button("Looks right", false, () => answer("ok"))),
  );
  showing = b;
  stage.append(card);
}

/** Whether `b`'s bytes can go with a report: in hand, and no larger than the server takes. */
function sendable(b: Brought): boolean {
  return b.size > 0 && b.size <= (config()?.maxUploadBytes ?? Infinity);
}

/**
 * The card again, once a file is said to look right: may the team have a copy? One click sends it
 * (as a report of its own, with the details a bug report has), and it shows itself go (sending.ts).
 */
function askForCopy(b: Brought): void {
  if (!card) return;
  const send = h("button", { cls: "btn small primary", text: "Send file", attrs: { type: "button" } });
  const no = h("button", { cls: "btn small", text: "No thanks", attrs: { type: "button" } });
  const close = h("button", { cls: "icon-btn fb-check-close", text: "×", title: "Close", attrs: { type: "button", "aria-label": "Close" } });
  const note = h("p", { cls: "fb-check-error", hidden: true, attrs: { role: "alert" } });
  no.addEventListener("click", hide);
  close.addEventListener("click", hide);
  send.addEventListener("click", () => {
    send.disabled = true;
    no.disabled = true;
    send.textContent = "Sending…";
    note.hidden = true;
    const copy = async (): Promise<void> => {
      const bytes = await readableNow(b);
      if (!bytes) throw new Error(FILE_CHANGED);
      const sent = await feedback.send({
        kind: "other",
        message: `Looks right: ${b.name}\n\nSent so the team can check every part of it comes in.`,
        email: null,
        context: feedbackContext(b),
        diagnostics: feedbackDiagnostics(),
        attach: { screenshot: false, file: { name: b.name, size: sizeOf(bytes) } },
        failure: null,
        website: "",
      });
      if (sent.token && !sent.fileRefused) {
        sendFile({ sent, name: b.name, bytes, thanks: "Thanks, it's with us." });
        if (showing === b) hide();
        return;
      }
      // the server took the words but not the file (larger than it takes): say so, then go
      card?.replaceChildren(h("p", { cls: "fb-check-text", text: `Thanks. ${sent.fileRefused ?? "The file couldn't be sent"}.` }));
      window.setTimeout(() => {
        if (showing === b) hide();
      }, THANKS_MS);
    };
    copy().catch((err: unknown) => {
      note.textContent = errorMessage(err);
      note.hidden = false;
      send.disabled = false;
      no.disabled = false;
      send.textContent = "Send file";
    });
  });
  const title = "Thanks! Can we have a copy?";
  card.setAttribute("aria-label", title);
  card.replaceChildren(
    h("div", { cls: "fb-check-head" }, h("h2", { cls: "fb-check-title", text: title }), close),
    h("p", { cls: "fb-check-text", text: `It helps us check every part of ${kindOf(b.name) === "file" ? "it" : `${kindOf(b.name)} files`} comes in.` }),
    note,
    h("div", { cls: "fb-check-actions" }, send, no),
    h("p", { cls: "fb-check-fine", text: "Only the Rodeo team sees the file. It's deleted after 90 days." }),
  );
}

/** Why a file didn't open, in a line, from what the reader said; the toast has the whole of it. `sent`: whether the file can go with the report. */
export function shortReason(error: string, sent = true): string {
  // a project can hold only levels, and only its owner knows which this is
  if (isOpenedEmpty(error)) return "If there should be more, send it and we'll find out why.";
  const year = /saved by Vectorworks (\d{4}), which Rodeo can't read yet/.exec(error)?.[1];
  if (year) return `Rodeo can't read Vectorworks ${year} files yet.`;
  const reader = /Rodeo's (.+?) reader stopped on this file/.exec(error)?.[1];
  if (reader) return `Rodeo's ${reader} reader stopped on it.`;
  if (/trial copy of Archicad/i.test(error)) return "A trial copy of Archicad saved it, and only that copy can open it.";
  if (/isn't an Archicad 17 or later file|saved by Archicad \d/i.test(error)) return "Rodeo can't read files from before Archicad 17 yet.";
  if (/^Rodeo can't open /.test(error)) return "Rodeo can't open this kind of file yet.";
  if (/ (is|looks) cut short: /.test(error)) return "It's cut short. Copy or download it again.";
  if (/ is longer than it should be: /.test(error)) return "It's longer than it should be. Copy or download it again.";
  if (/^this browser hasn't the memory for /.test(error)) return "This browser hasn't the memory for it.";
  return sent ? "Send it and we'll find out why." : "We'll find out why.";
}

/** True while the start page is in front: a file that fails there leaves it up. */
function startScreenUp(): boolean {
  const welcome = document.getElementById("welcome");
  return welcome !== null && !welcome.hidden && welcome.getClientRects().length > 0;
}

/**
 * The card for a file that could not be read: why, and Send file with an email to hear when it
 * opens. Most files that fail are dropped on the start page, which stays up, so there the card
 * sits in the page's lower corner, clear of what starts work at its top.
 */
function showFailed(stage: HTMLElement, b: Brought, error: string): void {
  const maxBytes = config()?.maxUploadBytes ?? Infinity;
  const withFile = b.size > 0 && b.size <= maxBytes;
  const empty = isOpenedEmpty(error);
  const title = empty ? `Is ${b.name} missing its model?` : `${b.name} didn't open`;
  const close = h("button", { cls: "icon-btn fb-check-close", text: "×", title: "Close", attrs: { type: "button", "aria-label": "Close" } });
  const email = h("input", {
    cls: "acct-input fb-check-email",
    attrs: { type: "email", inputmode: "email", autocomplete: "email", maxlength: "254", placeholder: "you@example.com", "aria-label": empty ? "Email me when it's fixed" : "Email me when it opens" },
  });
  email.value = currentUser()?.email ?? "";
  const send = h("button", { cls: "btn small primary", text: withFile ? "Send file" : "Tell me", attrs: { type: "button" } });
  const later = h("button", { cls: "btn small", text: "Not now", attrs: { type: "button" } });
  const note = h("p", { cls: "fb-check-error", hidden: true, attrs: { role: "alert" } });
  const body = h(
    "div",
    { cls: "fb-check-body" },
    h("p", { cls: "fb-check-text", text: shortReason(error, withFile) }),
    h("label", { cls: "fb-check-label" }, h("span", { text: empty ? "Email me when it's fixed" : "Email me when it opens" }), email),
    note,
    h("div", { cls: "fb-check-actions" }, send, later),
    h("p", { cls: "fb-check-fine", text: withFile ? "Only the Rodeo team sees the file. It's deleted after 90 days." : "The file is too large to send, but we'll still tell you." }),
  );
  const say = (text: string | null): void => {
    note.textContent = text ?? "";
    note.hidden = text === null;
  };
  const sync = (): void => {
    // with no file to send, the email is the point
    send.disabled = !withFile && email.value.trim() === "";
  };
  email.addEventListener("input", () => {
    say(null);
    sync();
  });
  sync();

  const toldThanks = empty ? "Thanks. We'll email you when it's fixed." : "Thanks. We'll email you when it opens.";
  const thanks = (told: boolean, refused: string | null = null): void => {
    const done = h("p", { cls: "fb-check-text", text: told ? toldThanks : "Thanks, it's with us." });
    // the report is kept but not the file: larger than the server takes (the app signed out can't know how large that is)
    body.replaceChildren(done, ...(refused ? [h("p", { cls: "fb-check-fine", text: `${refused}.` })] : []));
    window.setTimeout(() => {
      if (showing === b) hide();
    }, THANKS_MS);
  };

  const go = async (): Promise<void> => {
    const address = email.value.trim();
    if (address && !email.checkValidity()) {
      say("Enter a valid email, or leave it empty.");
      email.focus();
      return;
    }
    say(null);
    countCheck("report", b.name);
    send.disabled = true;
    email.disabled = true;
    send.textContent = "Sending…";
    let saved = false;
    try {
      // a file that can't be read any more doesn't stop the report: the failure and the email still go
      const bytes = withFile ? await readableNow(b) : null;
      const sent = await feedback.send({
        kind: "bug",
        message: `${empty ? "Came in empty" : "Didn't open"}: ${b.name}\n\n${error}`,
        email: address || null,
        context: feedbackContext(b),
        diagnostics: feedbackDiagnostics(),
        attach: { screenshot: false, file: bytes ? { name: b.name, size: sizeOf(bytes) } : null },
        failure: { file: b.name, error: withoutName(error, b.name) },
        website: "",
      });
      saved = true;
      if (bytes && sent.token && !sent.fileRefused) {
        // the card goes; the file shows itself go at the foot of the window until it is in, and thanks then
        sendFile({ sent, name: b.name, bytes, thanks: address ? toldThanks : "Thanks, it's with us." });
        if (showing === b) hide();
        return;
      }
      thanks(address !== "", withFile ? sent.fileRefused : null);
    } catch (err) {
      if (saved) {
        // the report and the email arrived; only the file didn't
        thanks(address !== "");
        return;
      }
      say(errorMessage(err));
      send.textContent = withFile ? "Send file" : "Tell me";
      email.disabled = false;
      sync();
    }
  };
  send.addEventListener("click", () => void go());
  email.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !send.disabled) void go();
  });
  const dismiss = (): void => {
    countCheck("closed", b.name);
    hide();
  };
  later.addEventListener("click", dismiss);
  close.addEventListener("click", dismiss);

  const overStart = startScreenUp();
  card = h(
    "section",
    { cls: overStart ? "fb-check failed over-start" : "fb-check failed", attrs: { role: "status", "aria-label": title } },
    h("div", { cls: "fb-check-head" }, h("h2", { cls: "fb-check-title", text: title, title: b.name }), close),
    body,
  );
  showing = b;
  stage.append(card);
}
