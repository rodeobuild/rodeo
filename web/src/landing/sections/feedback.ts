// The feedback section: a form that sends a request or a report (POST /api/feedback, as the
// editor's own Feedback window does), beside a drawing's revision list. The list's rows are things
// people asked for and what shipped for them, taken from the release notes that say they came from
// reports (web/src/features/news/releases.ts); its first row is the next revision, and it fills in
// with what the visitor is typing. A revision cloud is drawn round it, as a marked-up drawing has.

import { GITHUB } from "../links.ts";
import { h, reducedMotion, s } from "../lib.ts";
import { say } from "../i18n/say.ts";

type Kind = "idea" | "bug" | "other";

const KINDS: readonly { kind: Kind; label: string; ask: string }[] = [
  { kind: "idea", label: "An idea", ask: "What should Rodeo do that it doesn't?" },
  { kind: "bug", label: "Something broken", ask: "What went wrong, and what were you doing?" },
  { kind: "other", label: "Something else", ask: "What's on your mind?" },
];

/** What people asked for and what shipped, newest first: each from a release note that says it came from reports. */
const REVISIONS: readonly { rev: string; date: string; asked: string; shipped: string }[] = [
  { rev: "G", date: "29 Nov", asked: "AutoCAD solids that came in black", shipped: "Solids show their shape in 3D" },
  { rev: "F", date: "29 Nov", asked: "Only textures in a new drawing's Resources", shipped: "Every resource kind starts from scratch" },
  { rev: "E", date: "28 Nov", asked: "DWG blocks spilling past the sheet frame", shipped: "Clipped blocks come in clipped" },
  { rev: "D", date: "26 Nov", asked: "Edit Symbol showed nothing in 3D", shipped: "Edit Symbol works in the 3D view" },
  { rev: "C", date: "22 Nov", asked: "Viewports that couldn't be copied", shipped: "Viewports copy, paste and duplicate" },
];

const MAX = 4000;

/** A revision's mark: the triangle a drawing puts beside a change, with its letter. */
function mark(letter: string): SVGSVGElement {
  return s(
    "svg",
    { class: "fb-mark", viewBox: "0 0 28 26", "aria-hidden": "true" },
    s("path", { d: "M14 2.5 26 23.5H2Z" }),
    s("text", { x: 14, y: 20, "text-anchor": "middle", text: letter }),
  );
}

/** A revision cloud round a box: scallops all the way round, as a hand draws one. */
function cloud(w: number, hgt: number, r: number): string {
  const across = Math.max(2, Math.round(w / (r * 1.7)));
  const down = Math.max(1, Math.round(hgt / (r * 1.7)));
  const dx = w / across;
  const dy = hgt / down;
  let d = "M0 0";
  for (let i = 0; i < across; i++) d += `a${dx / 2} ${r} 0 0 1 ${dx} 0`;
  for (let i = 0; i < down; i++) d += `a${r} ${dy / 2} 0 0 1 0 ${dy}`;
  for (let i = 0; i < across; i++) d += `a${dx / 2} ${r} 0 0 1 ${-dx} 0`;
  for (let i = 0; i < down; i++) d += `a${r} ${dy / 2} 0 0 1 0 ${-dy}`;
  return `${d}Z`;
}

/** A few short facts about where the message was written, as the editor's reports carry. */
function context(): Record<string, string> {
  return {
    view: "landing page",
    language: navigator.language,
    screen: `${screen.width}×${screen.height}`,
    theme: document.documentElement.dataset.theme ?? "",
    platform: navigator.platform,
  };
}

export function mount(el: HTMLElement): void {
  let kind: Kind = "idea";
  let sent = false;

  // ---- the form ----
  const chips = h("div", { class: "fb-kinds", role: "group", "aria-label": say("What it is") });
  const message = h("textarea", { class: "fb-message", id: "fb-message", name: "message", rows: 6, maxlength: MAX, required: true, placeholder: say(KINDS[0]?.ask ?? "") });
  const email = h("input", { class: "fb-email", id: "fb-email", name: "email", type: "email", autocomplete: "email", placeholder: say("Email, if you'd like a reply") });
  // a field people never see and form-filling bots do: the server drops what comes with it filled in
  const trap = h("input", { class: "fb-trap", name: "website", type: "text", tabindex: -1, autocomplete: "off", "aria-hidden": "true" });
  const send = h("button", { class: "btn primary big", type: "submit" }, h("span", { text: say("Send it") }));
  const status = h("p", { class: "fb-status", role: "status", "aria-live": "polite" });
  for (const k of KINDS) {
    const chip = h("button", { type: "button", class: "chip", "aria-pressed": String(k.kind === kind), text: say(k.label) });
    chip.addEventListener("click", () => {
      kind = k.kind;
      message.placeholder = say(k.ask);
      for (const c of chips.children) c.setAttribute("aria-pressed", String(c === chip));
      message.focus();
    });
    chips.append(chip);
  }
  const form = h(
    "form",
    { class: "fb-form", novalidate: true },
    chips,
    h("label", { class: "fb-label", for: "fb-message", text: say("Your message") }),
    message,
    h("label", { class: "fb-label", for: "fb-email", text: say("Your email (optional)") }),
    email,
    trap,
    h("div", { class: "fb-go" }, send, h("p", { class: "fb-fine", text: say("It comes straight to me. No account needed.") })),
    status,
  );
  const thanks = h(
    "div",
    { class: "fb-thanks", hidden: true },
    h("h3", { text: say("Got it. Thank you.") }),
    h("p", { text: say("It's on the list. If you left an email, I'll write back.") }),
  );
  const again = h("button", { type: "button", class: "btn quiet", text: say("Send another") });
  thanks.append(again);
  const side = h("div", { class: "fb-side" }, form, thanks);

  // ---- the revision list ----
  const nextAsked = h("span", { class: "fb-asked fb-yours", text: say("Yours?") });
  const nextShipped = h("span", { class: "fb-shipped", text: say("The next one") });
  const nextDate = h("span", { class: "fb-date", text: say("next") });
  // the letter after the newest revision's
  const nextRev = String.fromCharCode(REVISIONS[0].rev.charCodeAt(0) + 1);
  const next = h("li", { class: "fb-row fb-next" }, mark(nextRev), nextDate, h("div", { class: "fb-words" }, nextAsked, nextShipped));
  const outline = s("svg", { class: "fb-cloud", "aria-hidden": "true", preserveAspectRatio: "none" }, s("path", { pathLength: 1 }));
  next.append(outline);
  const list = h("ol", { class: "fb-list", reversed: true, "aria-label": say("Lately: what people asked for, and what shipped") }, next);
  for (const r of REVISIONS) {
    list.append(
      h(
        "li",
        { class: "fb-row" },
        mark(r.rev),
        h("span", { class: "fb-date", text: say(r.date) }),
        h("div", { class: "fb-words" }, h("span", { class: "fb-asked", text: say(r.asked) }), h("span", { class: "fb-shipped", text: say(r.shipped) })),
      ),
    );
  }
  const sheet = h(
    "div",
    { class: "fb-sheet" },
    h("div", { class: "fb-head", "aria-hidden": "true" }, h("span", { text: say("Rev") }), h("span", { text: say("Shipped") }), h("span", { text: say("Asked for, and what was drawn") })),
    list,
    h("a", { class: "fb-all", href: `${GITHUB}/commits/main`, text: say("Every change, in the open on GitHub") }),
  );

  el.append(h("div", { class: "card fb-card" }, side, sheet));

  // the cloud takes the next row's size, whatever the text in it
  const fit = (): void => {
    const w = next.clientWidth + 20;
    const hgt = next.clientHeight + 14;
    outline.setAttribute("viewBox", `-12 -12 ${w + 24} ${hgt + 24}`);
    outline.style.width = `${w + 24}px`;
    outline.style.height = `${hgt + 24}px`;
    outline.firstElementChild?.setAttribute("d", cloud(w, hgt, 9));
  };
  fit();
  new ResizeObserver(fit).observe(next);

  // what is being typed is the next revision
  const mirror = (): void => {
    const text = message.value.trim().split("\n")[0] ?? "";
    nextAsked.textContent = text ? (text.length > 64 ? `${text.slice(0, 62)}…` : text) : say("Yours?");
    nextAsked.classList.toggle("fb-yours", !text);
    nextShipped.textContent = text ? say("Not sent yet") : say("The next one");
  };
  message.addEventListener("input", mirror);

  // the list arrives a row at a time, the first time it is seen
  if (!reducedMotion) {
    [...list.children].forEach((row, i) => (row as HTMLElement).style.setProperty("--i", String(i)));
    sheet.classList.add("fb-in");
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (sent) return;
    const text = message.value.trim();
    if (text.length < 3) {
      status.textContent = say("Write a few words about it first.");
      message.focus();
      return;
    }
    if (email.value.trim() && !email.checkValidity()) {
      status.textContent = say("That email doesn't look right. Fix it, or leave it empty.");
      email.focus();
      return;
    }
    sent = true;
    send.setAttribute("disabled", "");
    status.textContent = say("Sending…");
    fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "openvwx" },
      body: JSON.stringify({ kind, message: text, email: email.value.trim() || null, website: trap.value, context: context() }),
    })
      .then(async (r) => {
        if (r.ok) return;
        // the server's own words are English; the German page shows them as far as the words file has them
        const said = ((await r.json().catch(() => null)) as { error?: string } | null)?.error;
        throw new Error(said ? say(said) : say("That didn't send."));
      })
      .then(() => {
        status.textContent = "";
        form.hidden = true;
        thanks.hidden = false;
        next.classList.add("received");
        nextDate.textContent = say("now");
        nextShipped.textContent = say("Received");
        thanks.querySelector("h3")?.setAttribute("tabindex", "-1");
        thanks.querySelector<HTMLElement>("h3")?.focus();
      })
      .catch((err: unknown) => {
        sent = false;
        send.removeAttribute("disabled");
        // the server's own words when it gave any (too short, too many in an hour); a plain line when the request never arrived
        status.textContent = err instanceof TypeError ? say("That didn't send. Check your connection and try again.") : err instanceof Error ? err.message : say("That didn't send.");
      });
  });

  again.addEventListener("click", () => {
    sent = false;
    send.removeAttribute("disabled");
    message.value = "";
    mirror();
    next.classList.remove("received");
    nextDate.textContent = say("next");
    thanks.hidden = true;
    form.hidden = false;
    message.focus();
  });
}
