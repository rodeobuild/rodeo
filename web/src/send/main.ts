// The send pages' script (send.html): on /send, the drop box, the reading of a dropped file, its send
// and the sender's list of sends; on a link page (/send/<token>), Download, Report and the password for
// Download. Member text is only ever put on the page as text. The pages themselves are written by the
// server (server/src/sendPages.ts); this adds what they do.

// the site's shared header: the theme switch and the phone menu
import "../site/site.ts";
import { api, SendError } from "./api.ts";
import { forget, keep, keptSends, keyOf } from "./keys.ts";
import { readFile, type Read } from "./read.ts";
import { sendable } from "./rules.ts";
import { finishSend, uploadBytes, type Sent } from "./upload.ts";

const page = document.querySelector<HTMLElement>("[data-page]")?.dataset.page ?? "";

/** A date as the pages write it: "3 Jan 2027". */
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dateOf = (iso: string): string => DATE.format(new Date(iso));

/** A byte count for a person: "12.4 MB". */
function sizeOf(n: number): string {
  if (n >= 1024 ** 3) return `${+(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${+(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${+(n / 1024).toFixed(1)} KB`;
  return `${n} bytes`;
}

/** An element the page makes: its class, its text, and its children. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const out = document.createElement(tag);
  if (cls) out.className = cls;
  if (text !== undefined) out.textContent = text;
  out.append(...children);
  return out;
}

function linkOf(token: string): string {
  return `${location.origin}/send/${token}`;
}

// ---- the drop page ------------------------------------------------------------------------------

/** Puts a message in the drop page's place, or clears it when `text` is empty. */
function showError(text: string): void {
  const now = document.querySelector<HTMLElement>("[data-now]");
  if (!now) return;
  now.hidden = false;
  now.replaceChildren(el("p", "s-error", text));
  now.setAttribute("role", "alert");
}

/** Empties the panel; the renderers below show it again (showError and each state set `hidden`). */
function clearNow(): void {
  const now = document.querySelector<HTMLElement>("[data-now]");
  if (!now) return;
  now.removeAttribute("role");
  now.replaceChildren();
}

/** The picture box: the file's picture, or its format's name when it has no picture. */
function pictureBox(picture: Blob | null, format: string | null): HTMLElement {
  if (picture) {
    const img = el("img", "s-poster");
    img.src = URL.createObjectURL(picture);
    img.alt = "";
    img.width = 480;
    img.height = 320;
    return el("div", "s-picture", undefined, img);
  }
  return el("div", "s-picture s-picture-none", format ?? "");
}

/** The state of one drop: reading, ready to send, sending, or done. */
function renderReading(file: File): void {
  clearNow();
  const now = document.querySelector<HTMLElement>("[data-now]");
  if (!now) return;
  now.hidden = false;
  now.append(el("p", "s-facts", `${file.name} · ${sizeOf(file.size)}`), el("p", "s-line", "Reading the file…"));
}

/** Ready: the picture, the name and size, the options a Rodeo Plus account has, and Send. */
function renderReady(file: File, read: Read, plus: boolean): void {
  clearNow();
  const now = document.querySelector<HTMLElement>("[data-now]");
  if (!now) return;
  const send = el("button", "btn primary", "Send");
  send.type = "button";
  const options: Node[] = [];
  let password: HTMLInputElement | null = null;
  let logo: HTMLInputElement | null = null;
  let brand: HTMLInputElement | null = null;
  if (plus) {
    password = el("input", "s-input");
    password.type = "password";
    password.autocomplete = "new-password";
    password.setAttribute("aria-label", "Password");
    password.placeholder = "Password";
    logo = el("input", "s-file");
    logo.type = "file";
    logo.accept = "image/png,image/jpeg,image/webp";
    logo.setAttribute("aria-label", "My logo on the page");
    brand = el("input", "s-input");
    brand.type = "text";
    brand.maxLength = 60;
    brand.setAttribute("aria-label", "Name on the page");
    brand.placeholder = "Name on the page";
    options.push(
      el("div", "s-options", undefined, el("label", "s-field", undefined, el("span", "s-field-label", "Password"), password), el("label", "s-field", undefined, el("span", "s-field-label", "My logo on the page"), logo), el("label", "s-field", undefined, el("span", "s-field-label", "Name on the page"), brand)),
    );
  }
  now.append(
    pictureBox(read.picture, read.format),
    el("p", "s-name", file.name),
    el("p", "s-facts", `${sizeOf(file.size)}${read.format ? ` · ${read.format}` : ""}`),
    ...options,
    el("div", "s-actions", undefined, send),
  );
  send.addEventListener("click", () => {
    send.disabled = true;
    void sendFile(file, read, {
      password: password?.value ?? "",
      brandName: brand?.value.trim() ?? "",
      logo: logo?.files?.[0] ?? null,
      onStart: () => renderSending(file, 0),
      onProgress: (f) => renderSending(file, f),
      onFail: (message) => {
        send.disabled = false;
        showError(message);
      },
    });
  });
}

/** Sending: the file's name and a bar that fills as the server takes the bytes. */
function renderSending(file: File, fraction: number): void {
  clearNow();
  const now = document.querySelector<HTMLElement>("[data-now]");
  if (!now) return;
  const bar = el("progress", "s-bar");
  bar.max = 1;
  bar.value = fraction;
  bar.setAttribute("aria-label", "Sending");
  now.hidden = false;
  now.append(el("p", "s-name", file.name), el("p", "s-facts", `${sizeOf(file.size)} · ${Math.round(fraction * 100)}%`), bar);
}

/** Done: the link with Copy, when the send is gone, and Delete. */
function renderDone(made: Sent, picture: Blob | null): void {
  clearNow();
  const now = document.querySelector<HTMLElement>("[data-now]");
  if (!now) return;
  const url = made.send.url || linkOf(made.send.token);
  const input = el("input", "s-input s-link-input");
  input.readOnly = true;
  input.value = url;
  input.setAttribute("aria-label", "Link");
  input.addEventListener("focus", () => input.select());
  const copy = el("button", "btn", "Copy");
  copy.type = "button";
  copy.addEventListener("click", () => {
    void navigator.clipboard?.writeText(url).then(
      () => {
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1500);
      },
      () => input.select(),
    );
  });
  const del = deleteButton(made.send.token, () => now.replaceChildren(el("p", "s-line", "Deleted.")));
  now.append(
    pictureBox(picture, null),
    el("p", "s-name", made.send.name),
    el("div", "s-link-row", undefined, input, copy),
    el("p", "s-facts", `Gone on ${dateOf(made.send.expiresAt)}`),
    el("div", "s-actions", undefined, del),
  );
  void loadSent();
}

/** A Delete that asks once more: the first press says "Sure?", the second deletes. */
function deleteButton(token: string, done: () => void): HTMLButtonElement {
  const button = el("button", "btn quiet", "Delete");
  button.type = "button";
  let armed = false;
  button.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      button.textContent = "Sure?";
      return;
    }
    button.disabled = true;
    const key = keyOf(token);
    void api<void>("DELETE", `/api/send/${token}`, undefined, key ? { "X-Send-Key": key } : {})
      .then(() => {
        forget(token);
        done();
        void loadSent();
      })
      .catch((err: unknown) => {
        button.disabled = false;
        armed = false;
        button.textContent = "Delete";
        showError(err instanceof Error ? err.message : "Could not delete it. Try again.");
      });
  });
  return button;
}

/** The send itself: pictures, the upload in parts, then the finish; resolves when the send is made. */
async function sendFile(
  file: File,
  read: Read,
  o: { password: string; brandName: string; logo: File | null; onStart: () => void; onProgress: (f: number) => void; onFail: (m: string) => void },
): Promise<void> {
  o.onStart();
  try {
    const poster = read.picture ? await uploadBytes(read.picture, "picture.png", "poster", () => undefined) : undefined;
    const logo = o.logo ? await uploadBytes(o.logo, o.logo.name, "logo", () => undefined) : undefined;
    const id = await uploadBytes(file, file.name, "file", (sent) => o.onProgress(file.size > 0 ? sent / file.size : 1));
    const made = await finishSend(id, {
      poster,
      logo,
      password: o.password || undefined,
      brandName: o.brandName || undefined,
    });
    keep({ token: made.send.token, key: made.manageKey, name: made.send.name, expiresAt: made.send.expiresAt });
    renderDone(made, read.picture);
  } catch (err) {
    o.onFail(err instanceof SendError || err instanceof Error ? err.message : "Could not send it. Try again.");
  }
}

/** A dropped (or picked) file: refused when its kind is not one Rodeo sends, read, then shown ready to send. */
async function take(file: File | undefined, plus: boolean): Promise<void> {
  if (!file) return;
  if (!sendable(file.name)) {
    clearNow();
    showError("Rodeo can't send this kind of file.");
    return;
  }
  renderReading(file);
  let read: Read;
  try {
    read = await readFile(file);
  } catch (err) {
    clearNow();
    showError(`Rodeo can't read this file. ${err instanceof Error ? err.message : ""}`.trim());
    return;
  }
  renderReady(file, read, plus);
}

/** Who is signed in, asked once (null: nobody). */
let meOnce: Promise<{ id: string; plan: string } | null> | null = null;
function me(): Promise<{ id: string; plan: string } | null> {
  meOnce ??= api<{ user: { id: string; plan: string } | null }>("GET", "/api/me")
    .then((r) => r.user)
    .catch(() => null);
  return meOnce;
}

/** The sends this browser made (kept in its storage) and, for a signed-in sender, the account's own; each one still gone live. */
async function loadSent(): Promise<void> {
  const section = document.querySelector<HTMLElement>("[data-sent]");
  const list = document.querySelector<HTMLElement>("[data-sent-list]");
  if (!section || !list) return;
  type Item = { token: string; name: string; expiresAt: string };
  const items = new Map<string, Item>();
  for (const k of keptSends()) items.set(k.token, { token: k.token, name: k.name, expiresAt: k.expiresAt });
  // a signed-in sender's own sends too (a guest is not asked: the server would answer 401)
  if (await me()) {
    try {
      const mine = await api<{ sends: Item[] }>("GET", "/api/send/mine");
      for (const s of mine.sends) items.set(s.token, { token: s.token, name: s.name, expiresAt: s.expiresAt });
    } catch {
      // the server is out just now: this browser's own sends still show
    }
  }
  const live: Item[] = [];
  for (const item of items.values()) {
    try {
      await api("GET", `/api/send/${item.token}`);
      live.push(item);
    } catch {
      // gone: taken out of this browser's list
      forget(item.token);
    }
  }
  list.replaceChildren(
    ...live
      .sort((a, b) => (a.expiresAt < b.expiresAt ? 1 : -1))
      .map((item) => {
        const link = el("a", "s-sent-link", linkOf(item.token));
        link.href = `/send/${item.token}`;
        return el(
          "li",
          "s-sent-item",
          undefined,
          el("span", "s-sent-name", item.name),
          el("span", "s-facts", `Gone on ${dateOf(item.expiresAt)}`),
          link,
          deleteButton(item.token, () => void loadSent()),
        );
      }),
  );
  section.hidden = live.length === 0;
}

function startDropPage(): void {
  const drop = document.querySelector<HTMLElement>("[data-drop]");
  const pick = document.querySelector<HTMLInputElement>("[data-pick]");
  if (!drop || !pick) return;
  let plus = false;
  void me().then((user) => (plus = user?.plan === "supporter"));
  const takeOne = (files: FileList | null | undefined): void => {
    void take(files?.[0], plus);
  };
  pick.addEventListener("change", () => takeOne(pick.files));
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("is-over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("is-over");
    takeOne(e.dataTransfer?.files);
  });
  // a file dropped anywhere but the box is refused by the browser's own drop; the box is the target
  void loadSent();
}

// ---- a link page --------------------------------------------------------------------------------

function startLinkPage(root: HTMLElement): void {
  const token = root.dataset.token ?? "";
  const name = root.querySelector<HTMLElement>(".s-name")?.textContent ?? "file";
  const password = root.querySelector<HTMLInputElement>("#s-pw");
  const note = root.querySelector<HTMLElement>("[data-note]");
  const download = root.querySelector<HTMLButtonElement>("[data-download]");
  const report = root.querySelector<HTMLButtonElement>("[data-report]");
  const say = (text: string): void => {
    if (note) note.textContent = text;
  };

  download?.addEventListener("click", () => {
    say("");
    download.disabled = true;
    const headers: Record<string, string> = { "X-Requested-With": "openvwx" };
    if (password && password.value) headers["X-Send-Password"] = password.value;
    void fetch(`/api/send/${token}/content?kind=download`, { credentials: "same-origin", headers })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: unknown };
          say(typeof body.error === "string" ? body.error : "The file did not download. Try again.");
          return;
        }
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      })
      .catch(() => say("The Rodeo server could not be reached."))
      .finally(() => (download.disabled = false));
  });

  report?.addEventListener("click", () => {
    report.disabled = true;
    void api("POST", `/api/send/${token}/report`)
      .then(() => say("Reported. Thank you."))
      .catch((err: unknown) => {
        report.disabled = false;
        say(err instanceof Error ? err.message : "Could not report it. Try again.");
      });
  });
}

if (page === "drop") startDropPage();
if (page === "link") {
  const root = document.querySelector<HTMLElement>('[data-page="link"]');
  if (root) startLinkPage(root);
}
