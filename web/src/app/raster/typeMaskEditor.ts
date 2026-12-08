// The text entry the Vertical Type and Type Mask tools share: a textarea over the canvas at the
// click point, set the way the text will lie. Horizontal text is a plain field; vertical text is
// `writing-mode: vertical-rl` with upright characters, so each line is a column that runs to the left
// of the one before. Escape and Cmd/Ctrl+Enter commit, and so does leaving the field (a click
// elsewhere); Enter starts a new line. The field lines up with the anchor as the alignment says.

import type { Pt } from "../../core/index.ts";
import { h } from "../dom.ts";
import type { View } from "../view.ts";
import { columnTop, lineLeft, lineStep, type HAlign, type VAlign } from "./typeMaskLayout.ts";

/** What the editor shows: the text, where it starts (drawing units), how it lies and how big it is. */
export interface EntryRequest {
  /** the anchor in drawing units: a horizontal line's baseline start, or a vertical column's top centre */
  readonly at: Pt;
  readonly vertical: boolean;
  readonly hAlign: HAlign;
  readonly vAlign: VAlign;
  /** the font's CSS string for a size in screen pixels */
  readonly font: (px: number) => string;
  /** the size of the characters, in drawing units (the em) */
  readonly sizeWorld: number;
  /** the text as it stands (for an edit) */
  readonly text: string;
  /** the colour the typed text shows in, or "transparent" when the canvas shows it instead */
  readonly color: string;
  /** Escape, Cmd/Ctrl+Enter, or leaving the field: the text as typed */
  readonly onCommit: (text: string) => void;
  /** after every change to the text (the mask tint redraws) */
  readonly onInput?: () => void;
  /** runs once the editor has closed, committed or not */
  readonly onClose?: () => void;
}

/** A small canvas for measuring a line's width in the font the field shows. */
const meter: CanvasRenderingContext2D | null = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");

function widthOf(line: string, font: string): number {
  if (!meter) return line.length * 10;
  meter.font = font;
  return meter.measureText(line).width;
}

export class TypeEntryEditor {
  private readonly el: HTMLTextAreaElement;
  private req: EntryRequest | null = null;

  constructor(
    host: HTMLElement,
    private readonly view: View,
  ) {
    this.el = h("textarea", { cls: "text-editor", attrs: { spellcheck: "false", "aria-label": "Type" } });
    this.el.hidden = true;
    host.append(this.el);
    this.el.addEventListener("keydown", (e) => this.onKey(e));
    this.el.addEventListener("input", () => this.changed());
    this.el.addEventListener("blur", () => this.close(true));
  }

  get isOpen(): boolean {
    return this.req !== null;
  }

  /** The text as typed now. */
  get value(): string {
    return this.el.value;
  }

  open(req: EntryRequest): void {
    this.close(true);
    this.req = req;
    this.el.value = req.text;
    this.el.hidden = false;
    const clear = req.color === "transparent";
    this.el.style.background = clear ? "transparent" : "rgba(255, 255, 255, 0.97)";
    this.el.style.border = clear ? "none" : "";
    this.el.style.boxShadow = clear ? "none" : "";
    // the letters are the canvas's, so the field draws no focus ring either
    this.el.style.outline = clear ? "none" : "";
    this.reposition();
    this.el.focus();
  }

  /** Commits the open editor (its text goes to its request, empty or not; the caller judges). */
  close(commit: boolean): void {
    const req = this.req;
    if (!req) return;
    const text = this.el.value;
    // clear state before hiding: hiding can fire blur synchronously
    this.req = null;
    this.el.hidden = true;
    if (commit) req.onCommit(text);
    req.onClose?.();
  }

  /** Puts the field on the anchor at the view's zoom and pan; call it when the view or the text changes. */
  reposition(): void {
    const req = this.req;
    if (!req) return;
    const fontPx = Math.max(1, req.sizeWorld * this.view.scale);
    const stepPx = lineStep(req.sizeWorld) * this.view.scale;
    const s = this.view.toScreen(req.at);
    const lines = this.el.value.split(/\r\n|\r|\n/);
    const el = this.el;
    el.style.font = req.font(fontPx);
    el.style.fontSize = `${fontPx}px`;
    el.style.lineHeight = `${stepPx}px`;
    el.style.color = req.color;
    el.style.caretColor = "#1d1d1f";
    el.style.padding = "0";
    el.style.margin = "0";
    el.style.whiteSpace = "pre";
    el.style.transform = "none";
    if (req.vertical) {
      // a column's centre sits on the anchor: the field's right edge is half a step right of it, and it
      // grows to the left as columns are added; the columns sit as the vertical alignment says
      const longest = lines.reduce((m, l) => Math.max(m, Array.from(l).length), 0);
      const top = columnTop(longest * stepPx, req.vAlign);
      el.style.writingMode = "vertical-rl";
      el.style.textOrientation = "upright";
      el.style.left = `${s.x + stepPx / 2}px`;
      el.style.top = `${s.y + top}px`;
      el.style.transform = "translateX(-100%)";
      el.style.width = `${Math.max(1, lines.length) * stepPx + 2}px`;
      el.style.height = `${Math.max(1, longest) * stepPx + stepPx}px`;
    } else {
      // the first baseline sits on the anchor, so the field's top is the ascent above it; the lines
      // sit left, centred or right of the anchor as the justification says
      const widest = lines.reduce((m, l) => Math.max(m, widthOf(l, req.font(fontPx))), 0);
      const ascent = 0.92 * fontPx + (stepPx - fontPx) / 2;
      el.style.writingMode = "horizontal-tb";
      el.style.textOrientation = "mixed";
      el.style.left = `${s.x + lineLeft(widest, req.hAlign)}px`;
      el.style.top = `${s.y - ascent}px`;
      el.style.width = `${Math.max(12, widest + fontPx)}px`;
      el.style.height = `${Math.max(1, lines.length) * stepPx + 2}px`;
    }
  }

  private changed(): void {
    this.reposition();
    this.req?.onInput?.();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
    }
  }
}
