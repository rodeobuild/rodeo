// The account slot in the header: a Sign in button, or the member's picture with a menu. Also the
// menu's own actions: changing the name and signing out.

import { api } from "./api.ts";
import { el, msg, openDialog, toast } from "./dom.ts";
import { openSignIn } from "./signin.ts";
import { me } from "./session.ts";
import type { ForumState, ForumUser } from "./protocol.ts";

/** A hue from 0 to 359 that is always the same for one id, as the server colours a member's initial. */
export function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

function avatarNode(user: ForumUser): HTMLElement {
  if (user.avatarUrl && /^https:\/\//i.test(user.avatarUrl)) {
    return el("span", { class: "f-avatar" }, el("img", { src: user.avatarUrl, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }));
  }
  const initial = Array.from(user.name.trim())[0]?.toUpperCase() ?? "?";
  const span = el("span", { class: "f-avatar", "aria-hidden": "true" }, initial);
  span.setAttribute("style", `--h: ${hueOf(user.id)}`);
  return span;
}

export function renderAccount(state: ForumState): void {
  const slot = document.getElementById("account");
  if (!slot) return;
  slot.replaceChildren();
  const user = state.user;
  if (!user) {
    slot.append(el("button", { class: "btn quiet", type: "button", "data-action": "signin" }, "Sign in"));
    return;
  }

  const button = el("button", { class: "f-me", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": "Account" }, avatarNode(user));
  const items: HTMLElement[] = [
    el("a", { role: "menuitem", href: `/forum/u/${encodeURIComponent(user.id)}` }, "My posts"),
    el("button", { role: "menuitem", type: "button", "data-action": "rename" }, "Change name"),
  ];
  if (user.admin) {
    const reports: (string | HTMLElement)[] = ["Reports"];
    if (state.openReports > 0) reports.push(" ", el("span", { class: "f-pill" }, String(state.openReports)));
    items.push(el("a", { role: "menuitem", href: "/forum/reports" }, ...reports));
    const files: (string | HTMLElement)[] = ["Files"];
    if (state.newFiles > 0) files.push(" ", el("span", { class: "f-pill" }, String(state.newFiles)));
    items.push(el("a", { role: "menuitem", href: "/forum/files" }, ...files));
  }
  items.push(el("button", { role: "menuitem", type: "button", "data-action": "signout" }, "Sign out"));
  const menu = el("div", { class: "f-menu", role: "menu", hidden: true }, el("p", { class: "f-menu-name" }, user.name), ...items);
  slot.append(button, menu);
  wireMenu(button, menu, slot);
}

function wireMenu(button: HTMLElement, menu: HTMLElement, slot: HTMLElement): void {
  const itemsOf = (): HTMLElement[] => Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const setOpen = (open: boolean, focusFirst: boolean): void => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open && focusFirst) itemsOf()[0]?.focus();
  };
  button.addEventListener("click", () => setOpen(menu.hidden === true, true));
  button.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true, true);
    }
  });
  // an item was chosen: the menu closes and the focus goes back to the button (the dialog it opens returns there)
  menu.addEventListener("click", () => {
    setOpen(false, false);
    button.focus();
  });
  menu.addEventListener("keydown", (e) => {
    const items = itemsOf();
    const i = items.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        items[(i + 1) % items.length]?.focus();
        break;
      case "ArrowUp":
        e.preventDefault();
        items[(i - 1 + items.length) % items.length]?.focus();
        break;
      case "Home":
        e.preventDefault();
        items[0]?.focus();
        break;
      case "End":
        e.preventDefault();
        items[items.length - 1]?.focus();
        break;
      case "Escape":
        e.preventDefault();
        setOpen(false, false);
        button.focus();
        break;
      case "Tab":
        setOpen(false, false);
        break;
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) setOpen(false, false);
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && e.target instanceof Node && !slot.contains(e.target)) setOpen(false, false);
  });
}

export function openRename(): void {
  const user = me();
  if (!user) {
    openSignIn();
    return;
  }
  const input = el("input", { class: "f-input", maxlength: "80", "aria-label": "Name", autocomplete: "name" });
  input.value = user.name;
  const cancel = el("button", { class: "btn quiet", type: "button" }, "Cancel");
  const save = el("button", { class: "btn primary", type: "submit" }, "Save");
  const dialog = openDialog({ title: "Change name", body: [input], actions: [cancel, save] });
  cancel.addEventListener("click", () => dialog.close());
  const submit = (): void => {
    if (save.disabled) return;
    save.disabled = true;
    api("PATCH", "/api/me", { name: input.value.trim() }).then(
      () => location.reload(),
      (e: unknown) => {
        save.disabled = false;
        toast(msg(e), true);
      },
    );
  };
  save.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  });
}

export async function signOut(): Promise<void> {
  try {
    await api("POST", "/api/auth/logout");
    location.reload();
  } catch (e) {
    toast(msg(e), true);
  }
}
