// The writing box: one form for a reply, a new topic, and an edit in place. It has a toolbar of
// markdown buttons, pictures (the button, a paste or a drop), a preview from the server, drafts kept
// for the tab's visit, and it sends the post to where the server says.

import { api } from "./api.ts";
import { el, icon, msg, navigateTo } from "./dom.ts";
import { isAdmin } from "./session.ts";
import { BODY_MAX, FORUM_CATEGORIES, IMAGE_MAX_BYTES, IMAGE_TYPES, TITLE_MAX, TITLE_MIN } from "./rules.ts";
import type { Created, Preview, Uploaded } from "./protocol.ts";

type ToolKind = "bold" | "italic" | "link" | "quote" | "code" | "list" | "image";

const TOOLS: readonly { kind: ToolKind; label: string; svg: string }[] = [
  { kind: "bold", label: "Bold", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><text x="8" y="12.2" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor">B</text></svg>` },
  { kind: "italic", label: "Italic", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><text x="8" y="12.2" text-anchor="middle" font-size="12.5" font-style="italic" fill="currentColor">I</text></svg>` },
  { kind: "link", label: "Link", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.8 9.2 9.2 6.8M7.2 4.6l1-1a2.6 2.6 0 0 1 3.7 3.7l-1 1M8.8 11.4l-1 1a2.6 2.6 0 0 1-3.7-3.7l1-1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>` },
  { kind: "quote", label: "Quote", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6.5 5h6.5M6.5 8h6.5M6.5 11h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>` },
  { kind: "code", label: "Code", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5.5 4.5-3 3.5 3 3.5M10.5 4.5l3 3.5-3 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` },
  { kind: "list", label: "List", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4.5h7.5M6 8h7.5M6 11.5h7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="3.2" cy="4.5" r="1" fill="currentColor"/><circle cx="3.2" cy="8" r="1" fill="currentColor"/><circle cx="3.2" cy="11.5" r="1" fill="currentColor"/></svg>` },
  { kind: "image", label: "Picture", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="6.5" r="1.2" fill="currentColor"/><path d="m3.5 11.5 3-3 2 2 1.5-1.5 2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>` },
];

/** The draft kept for the new-topic form (one at a time). */
export const NEW_DRAFT_KEY = "rodeo.forum.draft.new";

export function replyDraftKey(topicId: number): string {
  return `rodeo.forum.draft.reply.${topicId}`;
}

// ---- drafts: the unsent text, kept in the tab's session storage ----------------------------------

interface Draft {
  title?: string;
  category?: string;
  body?: string;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readDraft(key: string): Draft | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object") return null;
    const d = value as Record<string, unknown>;
    return { title: str(d.title), category: str(d.category), body: str(d.body) };
  } catch {
    return null;
  }
}

function writeDraft(key: string, draft: Draft): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // storage blocked: the text lasts only as long as the page
  }
}

function clearDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // nothing kept, nothing to clear
  }
}

/** Adds text to a topic's reply draft, after what is there (used when a quote is made on another page). */
export function addToReplyDraft(topicId: number, text: string): void {
  const key = replyDraftKey(topicId);
  const existing = readDraft(key)?.body ?? "";
  writeDraft(key, { body: `${existing ? existing.replace(/\n*$/, "\n\n") : ""}${text}` });
}

// ---- the text editing the toolbar does ----------------------------------------------------------

function wrapSelection(ta: HTMLTextAreaElement, before: string, after: string, placeholder: string): void {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const inner = ta.value.slice(start, end) || placeholder;
  ta.setRangeText(`${before}${inner}${after}`, start, end, "end");
  ta.setSelectionRange(start + before.length, start + before.length + inner.length);
}

function linkSelection(ta: HTMLTextAreaElement): void {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const label = ta.value.slice(start, end) || "link text";
  ta.setRangeText(`[${label}](https://)`, start, end, "end");
  // select the address, ready to be typed over
  const address = start + label.length + 3;
  ta.setSelectionRange(address, address + "https://".length);
}

function codeSelection(ta: HTMLTextAreaElement): void {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const picked = ta.value.slice(start, end);
  if (picked.includes("\n")) {
    ta.setRangeText("```\n" + picked + "\n```", start, end, "end");
    return;
  }
  wrapSelection(ta, "`", "`", "code");
}

/** Puts `prefix` at the start of each line the selection touches (blank lines are left alone). */
function prefixLines(ta: HTMLTextAreaElement, prefix: string): void {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const value = ta.value;
  const from = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
  const stop = value.indexOf("\n", end);
  const to = stop === -1 ? value.length : stop;
  const lines = value.slice(from, to);
  const block = lines.trim() === "" ? prefix : lines.split("\n").map((l) => (l.trim() ? prefix + l : l)).join("\n");
  ta.setRangeText(block, from, to, "end");
}

function applyTool(ta: HTMLTextAreaElement, kind: Exclude<ToolKind, "image">): void {
  switch (kind) {
    case "bold":
      wrapSelection(ta, "**", "**", "bold text");
      return;
    case "italic":
      wrapSelection(ta, "*", "*", "italic text");
      return;
    case "code":
      codeSelection(ta);
      return;
    case "link":
      linkSelection(ta);
      return;
    case "quote":
      prefixLines(ta, "> ");
      return;
    case "list":
      prefixLines(ta, "- ");
      return;
  }
}

// ---- the form -----------------------------------------------------------------------------------

export interface ComposerOptions {
  readonly kind: "reply" | "topic" | "edit";
  /** a reply: the topic answered */
  readonly topicId?: number;
  /** an edit: the post changed */
  readonly postId?: number;
  /** a new topic, or a topic's first post being edited: the title and category are written too */
  readonly withTitle?: boolean;
  readonly title?: string;
  readonly category?: string;
  readonly body?: string;
  /** an edit: what Cancel does */
  readonly onCancel?: () => void;
}

/** Puts a reply box into a `[data-composer="reply"]` host. */
export function mountReply(host: HTMLElement, topicId: number): void {
  host.replaceChildren(buildComposer({ kind: "reply", topicId }));
}

/** Puts a new-topic form into a `[data-composer="topic"]` host; the page's category is the one picked first. */
export function mountTopic(host: HTMLElement): void {
  host.replaceChildren(buildComposer({ kind: "topic", category: host.closest(".f-page")?.getAttribute("data-category") ?? undefined }));
}

export function buildComposer(o: ComposerOptions): HTMLFormElement {
  const isEdit = o.kind === "edit";
  const withTitle = o.kind === "topic" || o.withTitle === true;
  const draftKey = o.kind === "reply" && o.topicId !== undefined ? replyDraftKey(o.topicId) : o.kind === "topic" ? NEW_DRAFT_KEY : null;
  const draft = draftKey !== null ? readDraft(draftKey) : null;

  // the team's categories only for the team; an edit keeps the topic's own category
  const choices = FORUM_CATEGORIES.filter((c) => isAdmin() || !c.staffOnly || (isEdit && c.id === o.category));
  const wanted = isEdit ? o.category : (draft?.category ?? o.category);
  const chosen = choices.find((c) => c.id === wanted)?.id ?? "help";

  const titleInput = withTitle
    ? el("input", { class: "f-input f-composer-title", name: "title", placeholder: "Title", maxlength: String(TITLE_MAX), minlength: String(TITLE_MIN), required: true, "aria-label": "Title" })
    : null;
  if (titleInput) titleInput.value = draft?.title ?? o.title ?? "";

  const catInputs: HTMLInputElement[] = [];
  const catGroup = withTitle
    ? el(
        "div",
        { class: "f-composer-cats", role: "radiogroup", "aria-label": "Category" },
        ...choices.map((c) => {
          const input = el("input", { type: "radio", name: "category", value: c.id });
          input.checked = c.id === chosen;
          catInputs.push(input);
          return el("label", { class: "f-cat" }, input, el("span", {}, c.name));
        }),
      )
    : null;

  const text = el("textarea", {
    class: "f-editor-text",
    name: "body",
    rows: "6",
    placeholder: o.kind === "reply" ? "Write a reply" : o.kind === "topic" ? "Write the first post" : "Write here",
    maxlength: String(BODY_MAX),
  });
  text.value = draft?.body ?? o.body ?? "";

  const preview = el("div", { class: "f-editor-preview f-body", hidden: true });
  const previewButton = el("button", { class: "f-tool f-preview-toggle", type: "button", "aria-pressed": "false" }, "Preview");
  const toolbar = el(
    "div",
    { class: "f-editor-bar", role: "toolbar", "aria-label": "Formatting" },
    ...TOOLS.map((t) => el("button", { class: "f-tool", type: "button", "data-md": t.kind, "aria-label": t.label, title: t.label }, icon(t.svg))),
    el("span", { class: "f-editor-gap" }),
    previewButton,
  );
  const editor = el("div", { class: "f-editor" }, toolbar, text, preview);
  const picker = el("input", { type: "file", accept: IMAGE_TYPES.join(","), hidden: true });
  const error = el("p", { class: "f-note f-composer-error", role: "alert", hidden: true });
  const submit = el("button", { class: "btn primary", type: "submit" }, o.kind === "reply" ? "Post reply" : o.kind === "topic" ? "Post topic" : "Save");
  const cancel = isEdit ? el("button", { class: "btn quiet", type: "button", "data-action": "cancel" }, "Cancel") : null;
  const actions = el("div", { class: "f-composer-actions" }, cancel, submit);
  const form = el("form", { class: "f-composer" }, titleInput, catGroup, editor, error, actions, picker);

  const showError = (message: string): void => {
    error.textContent = message;
    error.hidden = false;
  };
  const hideError = (): void => {
    error.hidden = true;
    error.textContent = "";
  };
  const grow = (): void => {
    text.style.height = "auto";
    text.style.height = `${text.scrollHeight}px`;
  };
  const chosenCategory = (): string => catInputs.find((i) => i.checked)?.value ?? o.category ?? chosen;
  const save = (): void => {
    if (draftKey === null) return;
    if (o.kind === "topic") writeDraft(draftKey, { title: titleInput?.value ?? "", category: chosenCategory(), body: text.value });
    else writeDraft(draftKey, { body: text.value });
  };
  const insertText = (s: string): void => {
    text.setRangeText(s, text.selectionStart, text.selectionEnd, "end");
    grow();
    save();
  };

  // pictures: the button, a paste or a drop all come here
  let uploads = 0;
  const upload = async (file: File): Promise<void> => {
    hideError();
    if (!IMAGE_TYPES.includes(file.type)) {
      showError("Pictures can be PNG, JPEG, WebP or GIF");
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      showError(`Pictures can be up to ${Math.round(IMAGE_MAX_BYTES / (1024 * 1024))} MB`);
      return;
    }
    uploads += 1;
    editor.classList.add("is-uploading");
    try {
      const { url } = await api<Uploaded>("POST", "/api/forum/images", undefined, { bytes: file, contentType: file.type });
      // a picture stands on a line of its own, so it is shown as a figure and not inside a sentence
      const before = text.value.slice(0, text.selectionStart);
      const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      insertText(`${lead}![](${url})\n`);
    } catch (e) {
      showError(msg(e));
    } finally {
      uploads -= 1;
      if (uploads === 0) editor.classList.remove("is-uploading");
    }
  };
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (file) void upload(file);
  });
  text.addEventListener("paste", (e) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData?.items ?? [])) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    for (const file of files) void upload(file);
  });
  editor.addEventListener("dragover", (e) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) e.preventDefault();
  });
  editor.addEventListener("drop", (e) => {
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    for (const file of files) void upload(file);
  });

  // the preview: the server renders it, so it is safe to show as it comes
  let previewing = false;
  const setPreview = async (on: boolean): Promise<void> => {
    hideError();
    if (on) {
      try {
        const { html } = await api<Preview>("POST", "/api/forum/preview", { body: text.value });
        preview.innerHTML = html;
      } catch (e) {
        showError(msg(e));
        return;
      }
    }
    previewing = on;
    text.hidden = on;
    preview.hidden = !on;
    previewButton.setAttribute("aria-pressed", String(on));
    if (!on) {
      text.focus();
      grow();
    }
  };
  previewButton.addEventListener("click", () => {
    void setPreview(!previewing);
  });

  toolbar.addEventListener("click", (e) => {
    if (!(e.target instanceof Element)) return;
    const tool = e.target.closest<HTMLElement>("[data-md]");
    if (!tool) return;
    if (tool.dataset.md === "image") {
      picker.click();
      return;
    }
    text.focus();
    applyTool(text, tool.dataset.md as Exclude<ToolKind, "image">);
    grow();
    save();
  });

  const send = async (): Promise<void> => {
    hideError();
    submit.disabled = true;
    const body = text.value;
    const title = (titleInput?.value ?? "").trim();
    try {
      let made: Created;
      if (o.kind === "reply") made = await api<Created>("POST", `/api/forum/topics/${o.topicId ?? 0}/posts`, { body });
      else if (o.kind === "topic") made = await api<Created>("POST", "/api/forum/topics", { category: chosenCategory(), title, body });
      else made = await api<Created>("PATCH", `/api/forum/posts/${o.postId ?? 0}`, withTitle ? { body, title, category: chosenCategory() } : { body });
      if (draftKey !== null) clearDraft(draftKey);
      navigateTo(made.path);
    } catch (e) {
      showError(msg(e));
      submit.disabled = false;
    }
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void send();
  });

  text.addEventListener("input", () => {
    grow();
    save();
  });
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  titleInput?.addEventListener("input", save);
  for (const input of catInputs) input.addEventListener("change", save);
  cancel?.addEventListener("click", () => o.onCancel?.());
  requestAnimationFrame(grow);
  return form;
}
