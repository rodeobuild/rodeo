// Photoshop's Notes panel (palette "psNotes"): the selected note's text in a box that fills the panel,
// and a footer with ◀ and ▶ (wrapping from the last note to the first), "n of m", and a trash button
// that deletes the shown note. With no notes the footer is greyed. Text is saved when the box loses
// focus or another note is picked (one undo step "Edit Note"), not on each key.

import { h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import { live, sensed } from "./shared.ts";
import { deleteNote, editNoteText, notesChanged, notesList, onNotes, selectedNote, selectNote, takePanelFocus } from "../../../app/raster/measure/noteData.ts";
import { indexOfNote, nextIndex, previousIndex } from "../../../app/raster/measure/noteMath.ts";
import "./notes.css";

/** Builds the panel and keeps it in step with the notes. */
function notesPanel(): HTMLElement {
  const text = h("textarea", { cls: "ps-notes-text", attrs: { "aria-label": "Note text", spellcheck: "true" } });
  const prev = h("button", { cls: "ps-notes-btn ps-notes-prev", text: "◀", attrs: { type: "button", title: "Previous Note", "aria-label": "Previous Note" } });
  const count = h("span", { cls: "ps-notes-count", text: "0 of 0" });
  const next = h("button", { cls: "ps-notes-btn ps-notes-next", text: "▶", attrs: { type: "button", title: "Next Note", "aria-label": "Next Note" } });
  const trash = h("button", {
    cls: "ps-notes-btn ps-notes-trash",
    html: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h6l.6-8.5"/></svg>',
    attrs: { type: "button", title: "Delete Note", "aria-label": "Delete Note" },
  });
  const foot = h("div", { cls: "ps-notes-foot" }, prev, count, next, trash);
  const root = h("div", { cls: "ps-notes" }, text, foot);

  /** The note whose text the box shows, or null. */
  let shown: string | null = null;

  /** Saves the box's text to the note it shows, when it changed. */
  const commit = (): void => {
    if (shown === null) return;
    const note = notesList().find((n) => n.id === shown);
    if (note && text.value !== note.text) editNoteText(shown, text.value);
  };

  const draw = (): void => {
    const list = notesList();
    const index = indexOfNote(list, selectedNote());
    const note = index >= 0 ? list[index] : null;
    if ((note?.id ?? null) !== shown) {
      shown = note?.id ?? null;
      text.value = note?.text ?? "";
    } else if (note && document.activeElement !== text && text.value !== note.text) {
      // an undo or a redo changed the text the box shows
      text.value = note.text;
    }
    text.disabled = !note;
    count.textContent = `${index + 1} of ${list.length}`;
    if (list.length === 0) count.textContent = "0 of 0";
    prev.disabled = list.length === 0;
    next.disabled = list.length === 0;
    trash.disabled = !note;
    root.classList.toggle("is-empty", list.length === 0);
    if (takePanelFocus() && note) requestAnimationFrame(() => text.focus());
  };

  text.addEventListener("blur", commit);
  prev.addEventListener("click", () => {
    commit();
    const list = notesList();
    const to = previousIndex(list.length, indexOfNote(list, selectedNote()));
    if (to >= 0) selectNote(list[to].id);
  });
  next.addEventListener("click", () => {
    commit();
    const list = notesList();
    const to = nextIndex(list.length, indexOfNote(list, selectedNote()));
    if (to >= 0) selectNote(list[to].id);
  });
  trash.addEventListener("click", () => {
    const id = shown;
    if (id !== null) deleteNote(id);
  });

  live(["session", "file", "selection", "layer"], draw);
  onNotes(draw);
  notesChanged();
  return root;
}

registerPalette({
  id: "psNotes",
  title: "Notes",
  side: "right",
  hidden: true,
  body: sensed(notesPanel()),
});
