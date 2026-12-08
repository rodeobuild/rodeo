// A build-up: the layers a slab, roof or wall is made of, kept in one text setting so that it saves
// with the object and can be typed or pasted: "Finish | Oak | 20; Screed | Screed | 65". Each layer
// is a name, a material (materials.ts) and a thickness in mm; a wall's layers may go on with how far
// the layer's top stops below the wall's top and its bottom starts above the wall's bottom
// ("Brick | Brick Red | 102 | 0 | -150": 150 mm below the wall's foot). Pure.

export interface Layer {
  readonly name: string;
  readonly material: string;
  /** mm */
  readonly thickness: number;
  /** how far its top stops short of the object's top, mm (negative: it stands past it) */
  readonly topOffset: number;
  /** how far its bottom starts above the object's bottom, mm (negative: it runs below it) */
  readonly bottomOffset: number;
}

/** The layers a build-up's text names, in order; those without a thickness above 0 are left out. */
export function parseLayers(text: string): Layer[] {
  const out: Layer[] = [];
  for (const row of String(text).split(/[;\n]/)) {
    const cells = row.split("|").map((c) => c.trim());
    if (cells.length < 3) continue;
    const thickness = Number(cells[2]);
    if (!(thickness > 0)) continue;
    out.push({ name: cells[0] || cells[1], material: cells[1] || "Concrete", thickness, topOffset: Number(cells[3]) || 0, bottomOffset: Number(cells[4]) || 0 });
  }
  return out;
}

/** A build-up as its text. */
export function formatLayers(layers: readonly Layer[]): string {
  const n = (v: number): string => String(Math.round(v * 100) / 100);
  return layers.map((l) => [l.name, l.material, n(l.thickness), ...(l.topOffset || l.bottomOffset ? [n(l.topOffset), n(l.bottomOffset)] : [])].join(" | ")).join("; ");
}

/** The thickness of all the layers together, mm. */
export const layersThickness = (layers: readonly Layer[]): number => layers.reduce((sum, l) => sum + l.thickness, 0);

/** A ready-made build-up, for a kind's "build-up" popup. */
export interface BuildUp {
  readonly label: string;
  readonly layers: string;
}
