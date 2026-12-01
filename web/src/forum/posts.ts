// What the buttons on a post and on a topic's tools do: like, quote, edit, delete, report, mark the
// answer, watch, pin and lock; and on a member's page, remove all of their posts (the team).

import { api } from "./api.ts";
import { addToReplyDraft, buildComposer } from "./composer.ts";
import { el, msg, navigateTo, openDialog, toast } from "./dom.ts";
import { REPORT_MAX } from "./rules.ts";
import { topicOnPage } from "./session.ts";
import type { Deleted, Liked, PostSource, Watching } from "./protocol.ts";

function idOf(post: HTMLElement): number {
  return Number(post.dataset.post);
}

/** The text the reader has selected inside this post's body, if any. */
function selectedIn(post: HTMLElement): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return "";
  const body = post.querySelector(".f-body");
  if (!body || !body.contains(sel.getRangeAt(0).commonAncestorContainer)) return "";
  return sel.toString().trim();
}

export function setWatch(button: HTMLElement, on: boolean): void {
  button.setAttribute("aria-pressed", String(on));
  button.textContent = on ? "Watching" : "Watch";
}

async function likePost(control: HTMLElement): Promise<void> {
  const post = control.closest<HTMLElement>(".f-post");
  if (!post) return;
  const liked = control.getAttribute("aria-pressed") === "true";
  control.toggleAttribute("disabled", true);
  try {
    const r = await api<Liked>(liked ? "DELETE" : "PUT", `/api/forum/posts/${idOf(post)}/like`);
    control.setAttribute("aria-pressed", String(r.liked));
    const count = control.querySelector(".f-count");
    if (count) count.textContent = r.likes > 0 ? String(r.likes) : "";
  } catch (e) {
    toast(msg(e), true);
  } finally {
    control.toggleAttribute("disabled", false);
  }
}

async function quotePost(control: HTMLElement): Promise<void> {
  const post = control.closest<HTMLElement>(".f-post");
  if (!post) return;
  try {
    let text = selectedIn(post);
    if (!text) text = (await api<PostSource>("GET", `/api/forum/posts/${idOf(post)}/source`)).body;
    if (!text.trim()) return;
    const quoted = `${text
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n")}\n\n`;

    const reply = document.querySelector<HTMLTextAreaElement>('[data-composer="reply"] .f-editor-text');
    if (reply) {
      reply.value = reply.value ? `${reply.value.replace(/\n*$/, "\n\n")}${quoted}` : quoted;
      reply.dispatchEvent(new Event("input", { bubbles: true }));
      reply.focus();
      reply.setSelectionRange(reply.value.length, reply.value.length);
      document.getElementById("reply")?.scrollIntoView({ block: "center" });
      return;
    }
    // the reply box is on the topic's last page: the quote waits in its draft, and the link goes there
    const topic = topicOnPage();
    const more = document.querySelector<HTMLAnchorElement>(".f-more a");
    if (topic !== null && more) {
      addToReplyDraft(topic, quoted);
      location.assign(more.href);
    }
  } catch (e) {
    toast(msg(e), true);
  }
}

async function editPost(control: HTMLElement): Promise<void> {
  const post = control.closest<HTMLElement>(".f-post");
  const body = post?.querySelector<HTMLElement>(".f-body");
  if (!post || !body || post.classList.contains("is-editing")) return;
  try {
    const src = await api<PostSource>("GET", `/api/forum/posts/${idOf(post)}/source`);
    if (post.classList.contains("is-editing")) return;
    const form: HTMLFormElement = buildComposer({
      kind: "edit",
      postId: idOf(post),
      body: src.body,
      withTitle: post.dataset.seq === "1",
      title: src.title,
      category: src.category,
      onCancel: () => {
        form.replaceWith(body);
        post.classList.remove("is-editing");
      },
    });
    body.replaceWith(form);
    post.classList.add("is-editing");
    form.querySelector<HTMLElement>(".f-editor-text")?.focus({ preventScroll: true });
    // a long post's Edit button is at its foot: the form is read from its top
    post.scrollIntoView({ block: "start" });
  } catch (e) {
    toast(msg(e), true);
  }
}

function deletePost(control: HTMLElement): void {
  const post = control.closest<HTMLElement>(".f-post");
  if (!post) return;
  const id = idOf(post);
  const cancel = el("button", { class: "btn quiet", type: "button" }, "Cancel");
  const confirm = el("button", { class: "btn danger", type: "button" }, "Delete");
  const dialog = openDialog({
    title: post.dataset.seq === "1" ? "Delete this topic?" : "Delete this post?",
    body: [],
    actions: [cancel, confirm],
    initialFocus: cancel,
  });
  cancel.addEventListener("click", () => dialog.close());
  confirm.addEventListener("click", () => {
    confirm.disabled = true;
    api<Deleted>("DELETE", `/api/forum/posts/${id}`).then(
      (done) => {
        dialog.close();
        navigateTo(done.path);
      },
      (e: unknown) => {
        dialog.close();
        toast(msg(e), true);
      },
    );
  });
}

function reportPost(control: HTMLElement): void {
  const post = control.closest<HTMLElement>(".f-post");
  if (!post) return;
  const id = idOf(post);
  const reason = el("textarea", { class: "f-input", rows: "3", maxlength: String(REPORT_MAX), "aria-label": "Reason" });
  const cancel = el("button", { class: "btn quiet", type: "button" }, "Cancel");
  const send = el("button", { class: "btn primary", type: "submit" }, "Send");
  send.disabled = true;
  const dialog = openDialog({ title: "Report", body: [reason], actions: [cancel, send] });
  cancel.addEventListener("click", () => dialog.close());
  reason.addEventListener("input", () => {
    send.disabled = reason.value.trim() === "";
  });
  const submit = (): void => {
    if (send.disabled) return;
    send.disabled = true;
    api("POST", `/api/forum/posts/${id}/report`, { reason: reason.value.trim() }).then(
      () => {
        dialog.close();
        toast("Reported");
      },
      (e: unknown) => {
        send.disabled = false;
        toast(msg(e), true);
      },
    );
  };
  send.addEventListener("click", submit);
  reason.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  });
}

async function solvePost(control: HTMLElement): Promise<void> {
  const post = control.closest<HTMLElement>(".f-post");
  const topic = topicOnPage();
  if (!post || topic === null) return;
  const isAnswer = control.getAttribute("aria-pressed") === "true";
  try {
    await api("PATCH", `/api/forum/topics/${topic}`, { solvedPostId: isAnswer ? null : idOf(post) });
    location.reload();
  } catch (e) {
    toast(msg(e), true);
  }
}

async function toggleWatch(control: HTMLElement): Promise<void> {
  const topic = topicOnPage();
  if (topic === null) return;
  const on = control.getAttribute("aria-pressed") === "true";
  try {
    const r = await api<Watching>(on ? "DELETE" : "PUT", `/api/forum/topics/${topic}/watch`);
    setWatch(control, r.watching);
    toast(r.watching ? "Watching" : "Stopped watching");
  } catch (e) {
    toast(msg(e), true);
  }
}

async function flagTopic(key: "pinned" | "locked"): Promise<void> {
  const page = document.querySelector<HTMLElement>(".f-page[data-topic]");
  const topic = topicOnPage();
  if (!page || topic === null) return;
  const now = page.dataset[key] === "1";
  try {
    await api("PATCH", `/api/forum/topics/${topic}`, { [key]: !now });
    location.reload();
  } catch (e) {
    toast(msg(e), true);
  }
}

/** The team's: removes every post of the member whose page this is. */
function purgeMember(): void {
  const userId = document.querySelector<HTMLElement>('.f-page[data-page="user"]')?.dataset.user;
  if (!userId) return;
  const cancel = el("button", { class: "btn quiet", type: "button" }, "Cancel");
  const confirm = el("button", { class: "btn danger", type: "button" }, "Remove");
  const dialog = openDialog({ title: "Remove all posts?", body: [], actions: [cancel, confirm], initialFocus: cancel });
  cancel.addEventListener("click", () => dialog.close());
  confirm.addEventListener("click", () => {
    confirm.disabled = true;
    api<{ topics: number; replies: number }>("DELETE", `/api/forum/members/${encodeURIComponent(userId)}/posts`).then(
      () => {
        dialog.close();
        toast("Removed");
        window.setTimeout(() => location.reload(), 600);
      },
      (e: unknown) => {
        dialog.close();
        toast(msg(e), true);
      },
    );
  });
}

/** Runs a post or topic button's action. Returns nothing: unknown actions are left alone. */
export function postAction(action: string, control: HTMLElement): void {
  switch (action) {
    case "like":
      void likePost(control);
      return;
    case "quote":
      void quotePost(control);
      return;
    case "edit":
      void editPost(control);
      return;
    case "delete":
      deletePost(control);
      return;
    case "report":
      reportPost(control);
      return;
    case "solve":
      void solvePost(control);
      return;
    case "watch":
      void toggleWatch(control);
      return;
    case "pin":
      void flagTopic("pinned");
      return;
    case "lock":
      void flagTopic("locked");
      return;
    case "purge":
      purgeMember();
      return;
    default:
      return;
  }
}
