// The Note Tool's notes, saved with the drawing: they live in a "Photoshop Notes" record on the canvas
// picture (the bottom picture of the active layer), one "Notes" field holding the list as JSON. Each
// change is one named undo step (New Note, Move Note, Delete Note, Edit Note, Clear All Notes). This
// file also keeps what the Note Tool and the Notes panel share: which note is selected, a note being
// dragged, the panel's focus request, and the Author and Color the tool gives new notes.

import type { BBox, EditSession, ObjectInfo, Pt, RecordFieldSpec } from "@rodeo.build/vwx";
import { currentUser } from "../../../platform/api.ts";
import { attempt } from "../../commands.ts";
import { appContext } from "../../ext.ts";
import { store } from "../../state.ts";
import { docCanvas, imageBox, layerImages } from "../pixels.ts";
import { DEFAULT_NOTE_COLOR, neighbourAfterDelete, parseNotes, serializeNotes, indexOfNote, type Note } from "@rodeo.build/raster/measure/noteMath";

/** The record format the notes are saved in, and its one field. */
export const NOTE_FORMAT = "Photoshop Notes";
const NOTE_FIELDS: readonly RecordFieldSpec[] = [{ name: "Notes", kind: "text", value: "[]" }];

/** The canvas picture and its grid: its box in the drawing and its size in pixels. */
export interface CanvasGrid {
  readonly obj: ObjectInfo;
  readonly box: BBox;
  readonly w: number;
  readonly h: number;
}

/** The size in pixels of each canvas picture, read once (docCanvas decodes the picture). */
let sized: { readonly id: string; readonly w: number; readonly h: number } | null = null;
let sizing: string | null = null;

/** The canvas picture: the bottom picture of the active layer, or null when there is none. */
export function canvasPicture(): ObjectInfo | null {
  return layerImages()[0] ?? null;
}

/**
 * The canvas picture with its size, or null while it is being read (a redraw follows once it is)
 * or when there is no picture.
 */
export function canvasGrid(): CanvasGrid | null {
  const obj = canvasPicture();
  if (!obj) return null;
  if (!sized || sized.id !== obj.id) {
    requestSize(obj.id);
    return null;
  }
  return { obj, box: imageBox(obj), w: sized.w, h: sized.h };
}

function requestSize(id: string): void {
  if (sizing === id) return;
  sizing = id;
  void docCanvas().then((c) => {
    sizing = null;
    if (c && canvasPicture()?.id === id) {
      sized = { id, w: c.width, h: c.height };
      redraw();
    }
  });
}

/** The notes on the canvas picture (none when it has no record). The same array while nothing changes. */
let lastRaw = "";
let lastNotes: Note[] = [];
export function notesList(): Note[] {
  const doc = store.session?.doc;
  const obj = canvasPicture();
  if (!doc || !obj) return [];
  const rec = doc.records(obj.id).find((r) => r.name === NOTE_FORMAT);
  const raw = rec?.fields.find((f) => f.name === "Notes")?.value;
  const text = typeof raw === "string" ? raw : "";
  if (text !== lastRaw) {
    lastRaw = text;
    lastNotes = parseNotes(text);
  }
  return lastNotes;
}

/** The notes on picture `id` as a session's document holds them now (inside an undo step). */
function notesIn(s: EditSession, id: string): Note[] {
  const rec = s.doc.records(id).find((r) => r.name === NOTE_FORMAT);
  return parseNotes(rec?.fields.find((f) => f.name === "Notes")?.value);
}

/** Sets picture `id`'s notes to `list`, attaching the record when it has none. Call inside one undo step. */
function writeNotes(s: EditSession, id: string, list: readonly Note[]): void {
  const fields = { Notes: serializeNotes(list) };
  // the format (made the first time), and the record, are one undo step, as the attempt names them
  s.batch(() => {
    const format = s.doc.recordFormats().find((f) => f.name === NOTE_FORMAT)?.format ?? s.createRecordFormat(NOTE_FORMAT, [...NOTE_FIELDS]);
    const has = s.doc.records(id).some((r) => r.name === NOTE_FORMAT);
    if (has) s.setRecordFields(format, [{ id, fields }]);
    else s.attachRecords([{ id, format, fields }]);
  });
}

// The selection, the drag and the panel's focus, shared by the tool and the panel.

let selected: string | null = null;
let drag: { readonly id: string; readonly x: number; readonly y: number } | null = null;
let focusWanted = false;
const listeners = new Set<() => void>();

/** Calls `fn` whenever the notes, the selection or a drag changes. */
export function onNotes(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of [...listeners]) fn();
  redraw();
}

function redraw(): void {
  appContext()?.requestDraw();
}

/** The selected note's id, or null. */
export function selectedNote(): string | null {
  return selected;
}

/** Selects a note (or none), and tells the panel. */
export function selectNote(id: string | null): void {
  if (selected === id) return;
  selected = id;
  emit();
}

/** The note being dragged, at its drag position, or null: drawn there until the drag ends. */
export function dragPosition(id: string): Pt | null {
  return drag && drag.id === id ? { x: drag.x, y: drag.y } : null;
}

/** Shows a note at a drag position while it is dragged. */
export function setDrag(id: string, x: number, y: number): void {
  drag = { id, x, y };
  redraw();
}

/** Ends a drag without saving it (the tool saves the move itself). */
export function clearDrag(): void {
  if (!drag) return;
  drag = null;
  redraw();
}

/** True once after requestPanelFocus: the panel focuses its box now. */
export function takePanelFocus(): boolean {
  const wanted = focusWanted;
  focusWanted = false;
  return wanted;
}

/** Tells the palettes and the canvas that the notes changed on their own (an undo or a redo). */
export function notesChanged(): void {
  emit();
}

// The options the Note Tool's options bar sets.

/** The Author a new note is given (null: the signed-in name, or none) and the colour of new notes. */
export const noteOptions: { author: string | null; color: string } = { author: null, color: DEFAULT_NOTE_COLOR };

/** The author a new note is given: the Author option, else the signed-in name, else nothing. */
export function authorName(): string {
  return noteOptions.author ?? (currentUser()?.name ?? "");
}

// The changes. Each is one named undo step; each returns null when there is no picture to put it on.

/** Makes a note at canvas pixel `at`, selects it and returns its id; null when there is no picture. */
export function placeNote(at: Pt): string | null {
  const g = canvasGrid();
  if (!g) return null;
  const r = attempt("New Note", (s) => {
    const note: Note = {
      id: newId(),
      x: at.x,
      y: at.y,
      author: authorName(),
      color: noteOptions.color,
      text: "",
      time: Date.now(),
    };
    writeNotes(s, g.obj.id, [...notesIn(s, g.obj.id), note]);
    return note.id;
  });
  if (!r) return null;
  selected = r.value;
  // the panel puts the new note's text box in focus
  focusWanted = true;
  emit();
  return r.value;
}

/** Moves a note to canvas pixel `at` as one undo step "Move Note". */
export function moveNote(id: string, at: Pt): void {
  const g = canvasGrid();
  if (!g) return;
  attempt("Move Note", (s) => {
    const list = notesIn(s, g.obj.id);
    if (indexOfNote(list, id) < 0) return;
    writeNotes(s, g.obj.id, list.map((n) => (n.id === id ? { ...n, x: at.x, y: at.y } : n)));
  });
  drag = null;
  emit();
}

/** Deletes a note as one undo step "Delete Note"; the note before it is then selected. */
export function deleteNote(id: string): void {
  const g = canvasGrid();
  if (!g) return;
  const before = indexOfNote(notesList(), id);
  if (before < 0) return;
  attempt("Delete Note", (s) => {
    writeNotes(s, g.obj.id, notesIn(s, g.obj.id).filter((n) => n.id !== id));
  });
  const after = notesList();
  const next = neighbourAfterDelete(before, after.length);
  selected = next >= 0 ? after[next].id : null;
  emit();
}

/** Sets a note's text as one undo step "Edit Note". */
export function editNoteText(id: string, text: string): void {
  const g = canvasGrid();
  if (!g) return;
  attempt("Edit Note", (s) => {
    const list = notesIn(s, g.obj.id);
    if (indexOfNote(list, id) < 0) return;
    writeNotes(s, g.obj.id, list.map((n) => (n.id === id ? { ...n, text } : n)));
  });
  emit();
}

/** Deletes every note on the canvas picture as one undo step "Clear All Notes". */
export function clearAllNotes(): void {
  const g = canvasGrid();
  if (!g) return;
  attempt("Clear All Notes", (s) => {
    writeNotes(s, g.obj.id, []);
  });
  selected = null;
  emit();
}

let counter = 0;
function newId(): string {
  counter++;
  return `note-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
