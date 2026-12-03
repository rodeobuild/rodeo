// The writing box: one form for a reply, a new topic, and an edit in place. It has a toolbar of
// markdown buttons, pictures (the button, a paste or a drop), files (attached for everyone, or sent to
// the Rodeo team only), a preview from the server, drafts kept for the tab's visit, and it sends the
// post to where the server says.

import { api } from "./api.ts";
import { el, icon, msg, navigateTo } from "./dom.ts";
import { uploadFile } from "./files.ts";
import { isAdmin } from "./session.ts";
import { BODY_MAX, FILE_MAX_BYTES, FILE_REFUSED, fileExt, FORUM_CATEGORIES, IMAGE_MAX_BYTES, IMAGE_TYPES, sizeLabel, TITLE_MAX, TITLE_MIN } from "./rules.ts";
import type { Created, Preview, Uploaded } from "./protocol.ts";

type ToolKind = "bold" | "italic" | "link" | "quote" | "code" | "list" | "image" | "file";
/** the tools that write markdown around the selection */
type TextTool = Exclude<ToolKind, "image" | "file">;

const TOOLS: readonly { kind: ToolKind; label: string; svg: string }[] = [
  { kind: "bold", label: "Bold", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><text x="8" y="12.2" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor">B</text></svg>` },
  { kind: "italic", label: "Italic", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><text x="8" y="12.2" text-anchor="middle" font-size="12.5" font-style="italic" fill="currentColor">I</text></svg>` },
  { kind: "link", label: "Link", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.8 9.2 9.2 6.8M7.2 4.6l1-1a2.6 2.6 0 0 1 3.7 3.7l-1 1M8.8 11.4l-1 1a2.6 2.6 0 0 1-3.7-3.7l1-1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>` },
  { kind: "quote", label: "Quote", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.5v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6.5 5h6.5M6.5 8h6.5M6.5 11h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>` },
  { kind: "code", label: "Code", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5.5 4.5-3 3.5 3 3.5M10.5 4.5l3 3.5-3 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` },
  { kind: "list", label: "List", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4.5h7.5M6 8h7.5M6 11.5h7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="3.2" cy="4.5" r="1" fill="currentColor"/><circle cx="3.2" cy="8" r="1" fill="currentColor"/><circle cx="3.2" cy="11.5" r="1" fill="currentColor"/></svg>` },
  { kind: "image", label: "Picture", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="6.5" r="1.2" fill="currentColor"/><path d="m3.5 11.5 3-3 2 2 1.5-1.5 2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>` },
  { kind: "file", label: "File", svg: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 7.6 8.3 12.5a3.1 3.1 0 0 1-4.4-4.4l5.2-5.2a2.1 2.1 0 0 1 3 3L7 11a1.1 1.1 0 0 1-1.6-1.6l4.5-4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` },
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

function applyTool(ta: HTMLTextAreaElement, kind: TextTool): void {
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
  // a file goes to everyone or to the team alone: the File button asks which, and so does a dropped file
  const attachChoice = (to: "everyone" | "team", title: string, line: string): HTMLElement =>
    el("button", { type: "button", role: "menuitem", "data-attach": to }, el("span", { class: "f-attach-title" }, title), el("span", { class: "f-attach-line" }, line));
  const attachMenu = el(
    "div",
    { class: "f-attach-menu", role: "menu", hidden: true },
    attachChoice("everyone", "Attach a file", "Anyone can download it"),
    attachChoice("team", "Send to Rodeo only", "Only the Rodeo team can open it"),
  );
  let fileTool: HTMLElement | null = null;
  const toolbar = el(
    "div",
    { class: "f-editor-bar", role: "toolbar", "aria-label": "Formatting" },
    ...TOOLS.map((t) => {
      const button = el("button", { class: "f-tool", type: "button", "data-md": t.kind, "aria-label": t.label, title: t.label }, icon(t.svg));
      if (t.kind !== "file") return button;
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      fileTool = button;
      return el("span", { class: "f-attach" }, button, attachMenu);
    }),
    el("span", { class: "f-editor-gap" }),
    previewButton,
  );
  const uploading = el("div", { class: "f-uploads", hidden: true, "aria-live": "polite" });
  const editor = el("div", { class: "f-editor" }, toolbar, text, preview, uploading);
  const picker = el("input", { type: "file", accept: IMAGE_TYPES.join(","), hidden: true });
  const filePicker = el("input", { type: "file", multiple: true, hidden: true });
  const error = el("p", { class: "f-note f-composer-error", role: "alert", hidden: true });
  const submit = el("button", { class: "btn primary", type: "submit" }, o.kind === "reply" ? "Post reply" : o.kind === "topic" ? "Post topic" : "Save");
  const cancel = isEdit ? el("button", { class: "btn quiet", type: "button", "data-action": "cancel" }, "Cancel") : null;
  const actions = el("div", { class: "f-composer-actions" }, cancel, submit);
  const form = el("form", { class: "f-composer" }, titleInput, catGroup, editor, error, actions, picker, filePicker);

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

  /** Puts a picture or a file on a line of its own, so it is shown by itself and not inside a sentence. */
  const insertBlock = (markdown: string): void => {
    const before = text.value.slice(0, text.selectionStart);
    const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    insertText(`${lead}${markdown}\n`);
  };

  // the post waits for what is still on its way up
  let uploads = 0;
  let pictures = 0;
  let sending = false;
  const busy = (by: 1 | -1): void => {
    uploads += by;
    submit.disabled = sending || uploads > 0;
  };

  // pictures: the button, a paste or a drop all come here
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
    busy(1);
    pictures += 1;
    editor.classList.add("is-uploading");
    try {
      const { url } = await api<Uploaded>("POST", "/api/forum/images", undefined, { bytes: file, contentType: file.type });
      insertBlock(`![](${url})`);
    } catch (e) {
      showError(msg(e));
    } finally {
      busy(-1);
      pictures -= 1;
      if (pictures === 0) editor.classList.remove("is-uploading");
    }
  };

  // files: each shows its name and how far it has got while it goes up, then becomes a link in the post
  const attach = async (file: File, toTeam: boolean): Promise<void> => {
    hideError();
    if (FILE_REFUSED.includes(fileExt(file.name))) {
      showError("Programs and installers can't be attached");
      return;
    }
    if (file.size === 0) {
      showError(`${file.name} is empty`);
      return;
    }
    if (file.size > FILE_MAX_BYTES) {
      showError(`Files can be up to ${sizeLabel(FILE_MAX_BYTES)}`);
      return;
    }
    const done = el("span", { class: "f-upload-done" }, "0%");
    const bar = el("span", { class: "f-upload-bar" });
    const row = el("p", { class: "f-upload" }, el("span", { class: "f-upload-name" }, file.name), done, bar);
    uploading.append(row);
    uploading.hidden = false;
    busy(1);
    try {
      const made = await uploadFile(file, toTeam, (fraction) => {
        const percent = Math.round(fraction * 100);
        done.textContent = `${percent}%`;
        bar.style.setProperty("--done", `${percent}%`);
      });
      insertBlock(made.markdown);
    } catch (e) {
      showError(msg(e));
    } finally {
      row.remove();
      uploading.hidden = uploading.childElementCount === 0;
      busy(-1);
    }
  };

  /** dropped or pasted files waiting to be told who they are for */
  let waiting: File[] = [];
  const setAttachMenu = (open: boolean, files: File[] = []): void => {
    waiting = open ? files : [];
    attachMenu.hidden = !open;
    fileTool?.setAttribute("aria-expanded", String(open));
    if (open) attachMenu.querySelector<HTMLElement>("button")?.focus();
  };
  let pickedForTeam = false;
  attachMenu.addEventListener("click", (e) => {
    const choice = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-attach]") : null;
    if (!choice) return;
    const toTeam = choice.dataset.attach === "team";
    const files = waiting;
    setAttachMenu(false);
    if (files.length > 0) {
      for (const file of files) void attach(file, toTeam);
      return;
    }
    pickedForTeam = toTeam;
    filePicker.click();
  });
  attachMenu.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setAttachMenu(false);
      fileTool?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = Array.from(attachMenu.querySelectorAll<HTMLElement>("button"));
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  });
  // a click anywhere else puts the menu away (the form may have gone by then: an edit that was cancelled)
  document.addEventListener("mousedown", (e) => {
    if (attachMenu.hidden || !form.isConnected) return;
    if (e.target instanceof Node && (attachMenu.contains(e.target) || fileTool?.contains(e.target))) return;
    setAttachMenu(false);
  });
  filePicker.addEventListener("change", () => {
    const files = Array.from(filePicker.files ?? []);
    filePicker.value = "";
    for (const file of files) void attach(file, pickedForTeam);
  });

  /** Pictures go into the post as pictures; anything else is a file, and asks who it is for. */
  const takeFiles = (files: readonly File[]): void => {
    const others: File[] = [];
    for (const file of files) {
      if (IMAGE_TYPES.includes(file.type)) void upload(file);
      else others.push(file);
    }
    if (others.length > 0) setAttachMenu(true, others);
  };
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (file) void upload(file);
  });
  text.addEventListener("paste", (e) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData?.items ?? [])) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    takeFiles(files);
  });
  editor.addEventListener("dragover", (e) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) e.preventDefault();
  });
  editor.addEventListener("drop", (e) => {
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    takeFiles(files);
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
    if (tool.dataset.md === "file") {
      setAttachMenu(attachMenu.hidden === true);
      return;
    }
    text.focus();
    applyTool(text, tool.dataset.md as TextTool);
    grow();
    save();
  });

  const send = async (): Promise<void> => {
    if (uploads > 0) return;
    hideError();
    sending = true;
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
      sending = false;
      submit.disabled = uploads > 0;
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
