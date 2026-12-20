// The class graphics of a sheet viewport: the dialog Object Info's Viewport section opens for a class it
// lists. Each setting (fill colour, pen colour, line weight, opacity) is switched on or off, and only the
// ones on apply in this viewport. The change is one undo step.
import { attempt } from "./commands.ts";
import { h } from "./dom.ts";
import { showDialog } from "./menubar.ts";
import { colorSwatch } from "./panels/colorPicker.ts";
import { mils, thicknessList } from "./optionLists.ts";
import { store } from "./state.ts";
import { graphicsOf, setGraphics, withClass, type ClassGraphic } from "./viewportOverrides.ts";

/** Palette index of black: where a colour switched on starts. */
const BLACK = 257;
/** Where a line weight switched on starts, mm. */
const START_WEIGHT_MM = 0.25;

/** Opens the dialog for class `classIndex` of sheet viewport `viewport`, and stores what it is checked with. */
export async function classGraphicsDialog(viewport: string, classIndex: number, className: string): Promise<void> {
  const doc = store.session?.doc;
  if (!doc) return;
  const start = graphicsOf(doc, viewport).get(classIndex) ?? {};

  // a row: a check box that switches the setting on, and the setting's control
  const switchRow = (label: string, on: boolean, ...control: Node[]): { box: HTMLInputElement; row: HTMLElement } => {
    const box = h("input", { attrs: { type: "checkbox", "aria-label": label } });
    box.checked = on;
    return { box, row: h("div", { cls: "menu-dialog-field" }, h("label", { cls: "menu-dialog-label menu-dialog-check" }, box, label), ...control) };
  };

  // a colour: the palette's colour picker; picking one switches the row on
  const colours = (label: string, start0: number | undefined): { box: HTMLInputElement; row: HTMLElement; value: () => number } => {
    let colour = start0 ?? BLACK;
    const slot = h("span", { cls: "vg-colour" });
    const draw = (): void => {
      slot.replaceChildren(
        colorSwatch({
          doc,
          value: colour,
          label,
          onPick: (index) => {
            colour = index;
            box.checked = true;
            draw();
          },
        }),
      );
    };
    const { box, row } = switchRow(label, start0 !== undefined, slot);
    draw();
    return { box, row, value: () => colour };
  };

  const fill = colours("Fill colour", start.fill);
  const pen = colours("Pen colour", start.pen);

  // the line weights the Line Thickness list offers (the current one kept in it)
  const weightSel = h("select", { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": "Line weight" } });
  const weights = thicknessList().map((mm) => ({ mils: mils(mm), label: `${mm.toFixed(2)} mm` }));
  if (start.weight !== undefined && !weights.some((w) => w.mils === start.weight)) {
    weights.push({ mils: start.weight, label: `${(start.weight * 0.0254).toFixed(2)} mm` });
    weights.sort((a, b) => a.mils - b.mils);
  }
  for (const w of weights) weightSel.append(h("option", { text: w.label, attrs: { value: String(w.mils) } }));
  weightSel.value = String(start.weight ?? mils(START_WEIGHT_MM));
  const weight = switchRow("Line weight", start.weight !== undefined, weightSel);

  // the opacity of the fill and the pen, percent
  const opacityInput = h("input", { cls: "menu-dialog-input", attrs: { type: "number", min: "0", max: "100", step: "1", "aria-label": "Opacity" } });
  opacityInput.value = String(start.opacity ?? 100);
  const opacityRow = switchRow("Opacity", start.opacity !== undefined, opacityInput, h("span", { cls: "menu-dialog-unit", text: "%" }));

  const out = await showDialog<ClassGraphic>({
    title: className,
    body: [fill.row, pen.row, weight.row, opacityRow.row],
    okLabel: "OK",
    check: () => {
      const g: ClassGraphic = {};
      if (fill.box.checked) g.fill = fill.value();
      if (pen.box.checked) g.pen = pen.value();
      if (weight.box.checked) g.weight = Number(weightSel.value);
      if (opacityRow.box.checked) {
        const v = Number(opacityInput.value);
        if (opacityInput.value.trim() === "" || !Number.isFinite(v) || v < 0 || v > 100) return { error: "Opacity is 0 to 100.", focus: opacityInput };
        g.opacity = Math.round(v);
      }
      return { value: g };
    },
  });
  if (!out) return;
  attempt("Class Override", (s) => s.batch(() => setGraphics(s, viewport, withClass(graphicsOf(s.doc, viewport), classIndex, out))));
}
