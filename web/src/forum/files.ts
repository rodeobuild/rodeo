// Files on the forum: sending one from the writing box (in parts, so a large one shows how far it has
// got and gets past what a proxy lets through in one request), and the team's page of the files
// members sent, with the ones meant for the team alone marked.

import { api } from "./api.ts";
import { el, msg, openDialog, toast } from "./dom.ts";
import { sizeLabel } from "./rules.ts";
import { isAdmin } from "./session.ts";
import { refreshTimes } from "./time.ts";
import type { Attached, ForumFile } from "./protocol.ts";

/** what goes up in one request */
const PART = 8 * 1024 * 1024;
/** times one part is tried before the upload gives up */
const TRIES = 3;

/**
 * Sends a file for a post. `toTeam`: only the Rodeo team (and the sender) can open it. `onProgress`
 * hears the fraction that has arrived. Answers the link to write into the post.
 */
export async function uploadFile(file: File, toTeam: boolean, onProgress: (fraction: number) => void): Promise<Attached> {
  const path = `/api/forum/files${toTeam ? "?private=1" : ""}`;
  const named = { "X-File-Name": encodeURIComponent(file.name) };
  if (file.size <= PART) {
    const made = await api<Attached>("POST", path, undefined, { bytes: file, contentType: "application/octet-stream" }, named);
    onProgress(1);
    return made;
  }
  const { id } = await api<{ id: string }>("POST", "/api/uploads", undefined, undefined, { "X-Upload-Size": String(file.size) });
  let sent = 0;
  let failures = 0;
  while (sent < file.size) {
    try {
      const part = file.slice(sent, Math.min(file.size, sent + PART));
      sent = (await api<{ size: number }>("PUT", `/api/uploads/${id}?offset=${sent}`, undefined, { bytes: part, contentType: "application/octet-stream" })).size;
      failures = 0;
    } catch (e) {
      failures += 1;
      if (failures >= TRIES) throw e;
      await new Promise((r) => window.setTimeout(r, 1500 * failures));
      // the part may have arrived although its answer did not: carry on from what the server holds
      sent = (await api<{ size: number }>("GET", `/api/uploads/${id}`)).size;
    }
    onProgress(sent / file.size);
  }
  return api<Attached>("POST", path, undefined, undefined, { ...named, "X-Upload-Id": id });
}

// ---- the team's page ----------------------------------------------------------------------------

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function emptyState(title: string): HTMLElement {
  return el("div", { class: "f-empty" }, el("p", { class: "f-empty-title" }, title));
}

function fileRow(f: ForumFile): HTMLElement {
  const row = el(
    "li",
    { class: "f-report f-file-row" },
    el(
      "p",
      { class: "f-file-head" },
      el("a", { class: "f-report-topic", href: f.url }, f.name),
      f.private && el("span", { class: "f-chip" }, "Rodeo only"),
      f.private && !f.opened && el("span", { class: "f-pill" }, "New"),
    ),
    el(
      "p",
      { class: "f-report-meta" },
      `${sizeLabel(f.size)} · `,
      f.senderId ? el("a", { href: `/forum/u/${encodeURIComponent(f.senderId)}` }, f.sender) : f.sender,
      " · ",
      el("time", { datetime: f.createdAt, "data-rel": true }, DATE.format(new Date(f.createdAt))),
      " · in ",
      el("a", { href: f.path }, f.topicTitle),
    ),
    el(
      "div",
      { class: "f-report-actions" },
      el("a", { class: "btn quiet", href: f.url }, "Download"),
      el("a", { class: "btn quiet", href: f.path }, "Open post"),
      el("button", { class: "btn quiet is-danger", type: "button", "data-action": "delete-file" }, "Delete"),
    ),
  );
  row.dataset.id = f.id;
  return row;
}

export async function loadFiles(root: HTMLElement): Promise<void> {
  if (!isAdmin()) {
    root.replaceChildren(emptyState("Team only"));
    return;
  }
  try {
    const { files } = await api<{ files: ForumFile[] }>("GET", "/api/forum/files");
    if (files.length === 0) {
      root.replaceChildren(emptyState("No files"));
      return;
    }
    root.replaceChildren(el("ol", { class: "f-report-list" }, ...files.map(fileRow)));
    refreshTimes(root);
  } catch (e) {
    toast(msg(e), true);
  }
}

/** The team deletes a file for good: its row goes, and its post shows it as removed. */
export function deleteFile(control: HTMLElement): void {
  const row = control.closest<HTMLElement>(".f-file-row");
  const root = document.querySelector<HTMLElement>("[data-files]");
  const id = row?.dataset.id;
  if (!row || !root || !id) return;
  const cancel = el("button", { class: "btn quiet", type: "button" }, "Cancel");
  const confirm = el("button", { class: "btn danger", type: "button" }, "Delete");
  const dialog = openDialog({ title: "Delete this file?", body: [], actions: [cancel, confirm], initialFocus: cancel });
  cancel.addEventListener("click", () => dialog.close());
  confirm.addEventListener("click", () => {
    confirm.disabled = true;
    api("DELETE", `/api/forum/files/${id}`).then(
      () => {
        dialog.close();
        row.remove();
        if (!root.querySelector(".f-file-row")) root.replaceChildren(emptyState("No files"));
      },
      (e: unknown) => {
        dialog.close();
        toast(msg(e), true);
      },
    );
  });
}
