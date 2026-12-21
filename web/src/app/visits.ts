// Visits: the editor tells the server it is in use, so admins can see how many people use Rodeo,
// signed in or not (POST /api/visits; the admin page at /admin). It says so when it opens, each
// minute while it is in front, and when a drawing opens, with the drawing's kind ("vwx", "dwg",
// "blank" for a new one). With the first word go how the visit began (the editor, a share link,
// an invite, an embed, the installed app), the site that linked here, a campaign tag (?utm_source=
// or ?ref=) and the kind of device. The check after a file comes in has its answers counted too
// (countCheck), and so have the editor's prompts (countPrompt: shown, taken up, closed) and the
// sign-in dialog (countSignIn: opened and a way in chosen, with where in the editor that was), so
// the admin page can say what leads to accounts. A failed check also says why the file didn't open
// (failures.ts, countCheck's reason). Never the drawing or its name. Nothing is kept on the device
// and no cookie is set: the server tells visitors apart for one day only (server/src/visits.ts).
// Test browsers (navigator.webdriver) send nothing, unless localStorage "openvwx.visits" is "on".

import { serverConfig } from "../platform/api.ts";
import type { ConvertStep, FailReason, Prompt, PromptStep, SignInSource, VisitEntry } from "../platform/protocol.ts";
import type { EditSession } from "@rodeo.build/vwx";
import { onDocument } from "./ext.ts";
import { store } from "./state.ts";

const PING_MS = 60_000;

let lastSent = 0;

function testing(): boolean {
  if (!navigator.webdriver) return false;
  try {
    return localStorage.getItem("openvwx.visits") !== "on";
  } catch {
    return true;
  }
}

function entryOf(params: URLSearchParams): VisitEntry {
  if (params.has("embed")) return "embed";
  if (params.has("share")) return "share";
  if (params.has("invite")) return "invite";
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return standalone ? "app" : "editor";
}

function deviceOf(): "phone" | "tablet" | "desktop" {
  if (!matchMedia("(pointer: coarse)").matches) return "desktop";
  return Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet";
}

function referrerHost(): string | null {
  try {
    const host = document.referrer ? new URL(document.referrer).hostname : "";
    return host && host !== location.hostname ? host : null;
  } catch {
    return null;
  }
}

function send(event: "visit" | "ping" | "open" | "check" | "prompt" | "signin" | "convert", extra: Record<string, string | null> = {}): void {
  lastSent = Date.now();
  void serverConfig()
    .then((cfg) => {
      if (!cfg) return;
      return fetch("/api/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "openvwx" },
        body: JSON.stringify({ event, device: deviceOf(), ...extra }),
        credentials: "include",
        keepalive: true,
      });
    })
    .catch(() => {
      // a count missed: nothing to tell anyone
    });
}

/** "dwg", from a file's name; "blank" for a new drawing ("Untitled n") */
function formatOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return /^Untitled \d+(\.\w+)?$/.test(name) || dot <= 0 ? "blank" : name.slice(dot + 1).toLowerCase();
}

/**
 * Counts an answer to the check after a file comes in (features/feedback/check.ts): "asked" when
 * it shows, "failed" when it shows for a file that could not be read, then "ok", "report" or
 * "closed". With the file's kind, never its name. A "failed" also says why the file didn't open
 * (failures.ts), so the admin page can count the reasons.
 */
export function countCheck(answer: "asked" | "failed" | "ok" | "report" | "closed", fileName: string, reason?: FailReason): void {
  if (!testing()) send("check", { answer, format: formatOf(fileName), reason: answer === "failed" ? (reason ?? "other") : null });
}

/**
 * Counts a step of the converter page (rodeo.build/convert, convert/page/main.ts): a dropped file
 * read ("read") or not ("readfail"), one conversion done or failed ("done", "fail"), and the "open
 * in the editor" hand-off ("edit"). `from` and `to` are format codes ("dwg", "pdf"), never names.
 */
export function countConvert(step: ConvertStep, from: string, to: string | null = null): void {
  if (!testing()) send("convert", { step, from, to });
}

/**
 * Counts a step of one of the editor's prompts: the start screen's free-account block ("join") and
 * Work Like picker ("picker"), the save-to-cloud prompt ("keep"), the Work Like offer ("look"), and
 * the sponsor's places (the start screen's card "sponsor", or "slot" while it is open, the line
 * under the drawing "strip", and the guest bar's end "barsponsor", or "barslot" while it is open), and
 * the guest bar itself ("guestbar"). A prompt about a layout names it in `detail` ("revit"); nothing else goes.
 */
export function countPrompt(prompt: Prompt, step: PromptStep, detail = ""): void {
  if (!testing()) send("prompt", { prompt, step, detail });
}

/** Counts the sign-in dialog opening ("opened") and a way in being chosen ("started"), with where in the editor the sign-in began. */
export function countSignIn(step: "opened" | "started", from: SignInSource): void {
  if (!testing()) send("signin", { step, from });
}

if (!testing()) {
  const params = new URLSearchParams(location.search);
  send("visit", {
    entry: entryOf(params),
    referrer: referrerHost(),
    campaign: params.get("utm_source") ?? params.get("ref"),
  });

  // each minute while the editor is in front, and at once on coming back after longer
  setInterval(() => {
    if (document.visibilityState === "visible") send("ping");
  }, PING_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastSent >= PING_MS) send("ping");
  });

  // a drawing counts when it opens, not each time its tab comes to the front
  const seen = new WeakSet<EditSession>();
  onDocument((session) => {
    if (!session || seen.has(session)) return;
    seen.add(session);
    // a new drawing (File > New, or from a template) is "Untitled n" until it is saved
    send("open", { format: formatOf(store.fileName) });
  });
}
