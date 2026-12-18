// The Vertical Type Tool (Photoshop's, key T). A click starts vertical type there: the characters run
// down, each upright, and Enter starts a new column to the left. The field is `writing-mode: vertical-rl`
// in the chosen font and size, so it shows as it will be. On commit each column becomes a Rodeo text
// object (one character a line, centred, a line step apart) and the columns are grouped; the typed
// text, the place and the settings are kept on the group in a "Photoshop Vertical Type" record, so a
// click on it with the tool opens it for editing again. Escape, Cmd/Ctrl+Enter and a click elsewhere
// commit; an empty commit makes nothing. The maths is in verticalTypeMath.ts, the layout in
// raster/typeMaskLayout.ts.

import type { EditSession, NewShape, ObjectInfo } from "@rodeo.build/vwx";
import { attempt, setSelection } from "../commands.ts";
import { pickObject } from "../hittest.ts";
import { foreground } from "../raster/colors.ts";
import { hexOf } from "@rodeo.build/raster/types";
import { TypeEntryEditor } from "../raster/typeMaskEditor.ts";
import { fontCss, TYPE_FAMILIES, type VAlign } from "../raster/typeMaskLayout.ts";
import { store } from "../state.ts";
import { BaseTool, type Painter, type PointerInfo, type ToolEnv, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { columnsOf, columnX, fieldsOf, nameOf, RECORD_FIELDS, RECORD_FORMAT, specOf, textOfColumn, vAlignCode, worldOfPoints, type VerticalTypeSpec } from "./verticalTypeMath.ts";

/**
 * `base`, or the first of "base 2", "base 3"… that nothing in the drawing is called. Names are one
 * namespace in a drawing: objects, layers, classes, resources (textures, hatches, symbols) and record
 * formats. `own` is the name the group being replaced has, which is free to take again.
 */
function freeName(s: EditSession, base: string, own: string | undefined): string {
  const doc = s.doc;
  const taken = new Set<string>();
  for (const l of doc.layers()) {
    taken.add(l.name);
    for (const o of doc.objects(l.id)) if (o.name) taken.add(o.name);
  }
  for (const c of doc.classes()) taken.add(c.name);
  for (const r of doc.resources()) taken.add(r.name);
  for (const f of doc.recordFormats()) taken.add(f.name);
  if (own !== undefined) taken.delete(own);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}

/** The settings new vertical type is set with, kept while the page is open. */
const settings: { family: string; pt: number; align: VAlign; colour: string | null } = { family: "Arial", pt: 12, align: "top", colour: null };

/** The colour new type takes: the chosen one, else the foreground colour. */
function colourOf(): string {
  return settings.colour ?? hexOf(foreground());
}

/** The vertical type a click on the drawing opens for editing: its group and what it says. */
interface Editing {
  readonly group: string;
  readonly spec: VerticalTypeSpec;
}

export class VerticalTypeTool extends BaseTool {
  readonly id = "vtype";
  readonly cursor = "crosshair";

  private readonly entry: TypeEntryEditor;

  constructor(env: ToolEnv) {
    super(env);
    this.entry = new TypeEntryEditor(document.getElementById("text-host") ?? document.body, env.view);
  }

  toolOptions(): readonly ToolSetting[] {
    return [
      { kind: "choice", id: "font", label: "Font", value: settings.family, options: TYPE_FAMILIES.map((f) => ({ id: f, label: f })) },
      { kind: "number", id: "size", label: "Size (pt)", value: settings.pt, min: 1, max: 1296, decimals: 1 },
      {
        kind: "choice",
        id: "align",
        label: "Alignment",
        value: settings.align,
        options: [
          { id: "top", label: "Top Align Text" },
          { id: "centre", label: "Center Text" },
          { id: "bottom", label: "Bottom Align Text" },
        ],
      },
      { kind: "color", id: "colour", label: "Color", value: colourOf() },
    ];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id === "font" && typeof value === "string" && TYPE_FAMILIES.includes(value)) settings.family = value;
    else if (id === "size" && typeof value === "number" && value >= 1 && value <= 1296) settings.pt = value;
    else if (id === "align" && (value === "top" || value === "centre" || value === "bottom")) settings.align = value;
    else if (id === "colour" && typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) settings.colour = value;
  }

  hint(): string {
    return "Click to type down the page · Enter starts a column to the left · Esc or Cmd/Ctrl+Enter commits";
  }

  down(p: PointerInfo): void {
    // a click elsewhere commits what is typed (the field has lost focus already)
    this.commitOpen();
    const edit = this.typeAt(p);
    if (edit) {
      this.open(edit.spec, edit);
      return;
    }
    this.open({ text: "", x: p.pos.x, y: p.pos.y, size: settings.pt, font: settings.family, align: settings.align, colour: colourOf() }, null);
  }

  cancel(): void {
    this.commitOpen();
    this.env.requestDraw();
  }

  overlay(_p: Painter): void {
    if (this.entry.isOpen) this.entry.reposition();
  }

  /** Closes the open field, which commits its text. */
  private commitOpen(): void {
    if (this.entry.isOpen) this.entry.close(true);
  }

  /** The vertical type under a click, from its group's record, or null. */
  private typeAt(p: PointerInfo): Editing | null {
    const layerId = store.activeLayerId;
    const doc = store.session?.doc;
    if (!layerId || !doc) return null;
    const hit: ObjectInfo | null = pickObject(this.env.scene, this.env.view, p.screen, [layerId]);
    // a column is a text object in the group; its record is on the group
    for (let o: ObjectInfo | null | undefined = hit; o; o = o.parentId ? doc.object(o.parentId) : null) {
      const rec = doc.records(o.id).find((r) => r.name === RECORD_FORMAT);
      const spec = rec ? specOf(rec.fields) : null;
      if (spec) return { group: o.id, spec };
    }
    return null;
  }

  /** Opens the field at the spec's place, showing its text (empty for new type). */
  private open(spec: VerticalTypeSpec & { readonly text: string }, editing: Editing | null): void {
    const world = worldOfPoints(spec.size, this.env.scene.layer(store.activeLayerId ?? "")?.scale ?? 1);
    this.entry.open({
      at: { x: spec.x, y: spec.y },
      vertical: true,
      hAlign: "centre",
      vAlign: spec.align,
      font: (px) => fontCss(spec.font, "regular", px),
      sizeWorld: world,
      text: spec.text,
      color: spec.colour,
      onCommit: (text) => this.commitColumns(text, { ...spec, text }, editing),
      onClose: () => this.env.requestDraw(),
    });
    this.env.requestDraw();
  }

  /** Makes the columns (or, for an edit, replaces the group) as one undo step; an empty text makes nothing. */
  private commitColumns(text: string, spec: VerticalTypeSpec, editing: Editing | null): void {
    const layerId = store.activeLayerId;
    if (!layerId || text.trim() === "") return;
    const cols = columnsOf(text);
    const world = worldOfPoints(spec.size, this.env.scene.layer(layerId)?.scale ?? 1);
    const vAlign = vAlignCode(spec.align);
    const shapes: NewShape[] = [];
    cols.forEach((chars, k) => {
      if (chars.length === 0) return;
      shapes.push({ kind: "text", at: { x: columnX(spec, k, world), y: spec.y }, text: textOfColumn(chars), height: world, hAlign: 2, vAlign });
    });
    if (shapes.length === 0) return;
    const r = attempt(editing ? "Edit Type" : "Vertical Type", (s) =>
      s.batch(() => {
        // the group being replaced gives its name up, so an edit that keeps the text keeps the name
        const own = editing ? s.doc.object(editing.group)?.name : undefined;
        if (editing) s.deleteObjects([editing.group]);
        const colour = s.addColors([spec.colour])[0];
        const ids = s.addObjects(layerId, shapes, store.activeClassIndex, { ...store.drawAttrs, penFore: colour });
        // setTextStyle moves each text's origin for its justification, so each goes back on its place after
        s.setTextStyle(ids, { hAlign: 2, vAlign, font: spec.font });
        ids.forEach((id, i) => s.setGeometry(id, shapes[i]));
        const group = s.groupObjects(ids);
        // Photoshop names a type layer by its text
        s.setObjectName(group, freeName(s, nameOf(text), own));
        const format = s.doc.recordFormats().find((f) => f.name === RECORD_FORMAT)?.format ?? s.createRecordFormat(RECORD_FORMAT, RECORD_FIELDS);
        s.attachRecords([{ id: group, format, fields: fieldsOf({ ...spec, text }) }]);
        return group;
      }),
    );
    if (r) setSelection([r.value]);
  }
}
