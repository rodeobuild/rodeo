// Building the page's parts: an element helper (text goes in as text, never as markup), the fixed icons,
// the small message that slides up from the bottom, the dialogs, and moving to another page.

export type Kid = Node | string | false | null | undefined;

/** An element with attributes (true means present with no value) and children. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    node.setAttribute(name, value === true ? "" : value);
  }
  for (const kid of kids) {
    if (kid === false || kid === null || kid === undefined) continue;
    node.append(typeof kid === "string" ? document.createTextNode(kid) : kid);
  }
  return node;
}

/** One of the page's own fixed icons (an SVG string written in this file, never from a member). */
export function icon(markup: string): Element {
  const holder = document.createElement("template");
  holder.innerHTML = markup;
  return holder.content.firstElementChild ?? document.createElement("span");
}

const CLOSE_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;

/** A message at the bottom of the page. One at a time; it goes away by itself. */
export function toast(message: string, isError = false): void {
  document.querySelectorAll(".f-toast").forEach((t) => t.remove());
  const t = el("div", { class: isError ? "f-toast is-error" : "f-toast", role: "status" }, message);
  document.body.append(t);
  window.setTimeout(() => t.remove(), isError ? 5000 : 2800);
}

/** The sentence to show for a failure of any kind. */
export function msg(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "Something went wrong. Try again.";
}

export interface DialogOptions {
  readonly title: string;
  readonly body: Node[];
  /** the buttons in the bottom row; none means no row */
  readonly actions?: Node[];
  /** what takes the focus on opening; by default the first field, else the first control */
  readonly initialFocus?: HTMLElement;
}

export interface Dialog {
  close(): void;
}

/**
 * Opens a dialog over the page. Escape, the x and a click on the backdrop close it; Tab stays inside
 * it; closing gives the focus back to whatever opened it.
 */
export function openDialog(opts: DialogOptions): Dialog {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const closeButton = el("button", { class: "f-dialog-close", type: "button", "aria-label": "Close" }, icon(CLOSE_ICON));
  const title = el("h2", { class: "f-dialog-title", id: "f-dialog-title" }, opts.title);
  const bodyEl = el("div", { class: "f-dialog-body" }, ...opts.body);
  const actions = opts.actions && opts.actions.length > 0 ? el("div", { class: "f-dialog-actions" }, ...opts.actions) : null;
  const dialog = el("div", { class: "f-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "f-dialog-title" }, closeButton, title, bodyEl, actions);
  const backdrop = el("div", { class: "f-backdrop" }, dialog);

  const focusables = (): HTMLElement[] =>
    Array.from(dialog.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])"));

  let open = true;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = focusables();
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const inside = dialog.contains(document.activeElement);
    if (e.shiftKey && (!inside || document.activeElement === first)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
      e.preventDefault();
      first.focus();
    }
  };
  const onFocusIn = (e: FocusEvent): void => {
    if (!dialog.contains(e.target as Node)) focusables()[0]?.focus();
  };

  function close(): void {
    if (!open) return;
    open = false;
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("focusin", onFocusIn);
    backdrop.remove();
    if (opener && opener.isConnected) opener.focus();
  }

  closeButton.addEventListener("click", close);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("focusin", onFocusIn);
  document.body.append(backdrop);

  const first = opts.initialFocus ?? bodyEl.querySelector<HTMLElement>("input, textarea, a, button") ?? focusables()[0];
  first?.focus();
  return { close };
}

/**
 * Goes to another address. The same page (only its hash differs, or the same address again) is
 * reloaded, so a new post or a change shows.
 */
export function navigateTo(path: string): void {
  const next = new URL(path, location.href);
  if (next.pathname === location.pathname && next.search === location.search) {
    history.replaceState(history.state, "", `${next.pathname}${next.search}${next.hash}`);
    location.reload();
    return;
  }
  location.assign(next.href);
}
