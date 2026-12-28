// A written DXF put back in a map's coordinates. A drawing read from them stands at its own origin (toMap in
// @rodeo.build/vwx/meshFile), where 3D is exact; a DXF's numbers are as long as they need to be, so the file can say
// where it is on the map. Works on the text dxf's writer gives, TypeScript's or the module's: every point of the model
// moves, and what is relative (an ellipse's axis, a text's direction), on paper or inside a block stays.

/** The point codes of each entity the writer makes, besides 10 and 20 (their y is ten more). */
const POINTS: Readonly<Record<string, readonly number[]>> = { LINE: [11], TEXT: [11], ATTRIB: [11], SPLINE: [11], LIGHT: [11] };

/** A map's place added to a coordinate, in the writer's six decimals. */
function moved(text: string, by: number): string {
  if (by === 0) return text;
  const s = (Number(text) + by).toFixed(6).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}

/** Millimetres in the axes an INSERT with this extrusion counts in (AutoCAD's arbitrary axis rule), for a shift in x and y. */
function inPlane(n: readonly [number, number, number], dx: number, dy: number): [number, number, number] {
  const unit = (v: readonly [number, number, number]): [number, number, number] => {
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const [x, y, z] = unit(n);
  const ax = unit(Math.abs(x) < 1 / 64 && Math.abs(y) < 1 / 64 ? [z, 0, -x] : [-y, x, 0]);
  const ay = unit([y * ax[2] - z * ax[1], z * ax[0] - x * ax[2], x * ax[1] - y * ax[0]]);
  return [dx * ax[0] + dy * ax[1], dx * ay[0] + dy * ay[1], dx * x + dy * y];
}

/** The DXF text in `parts` with its model at `at` (metres east and north) from where it is written. */
export function dxfOnMap(parts: Iterable<string>, at: readonly [number, number]): string[] {
  const dx = at[0] * 1000;
  const dy = at[1] * 1000;
  const out: string[] = [];
  let section = "";
  /** the header variable the next points belong to */
  let variable = "";
  /** whether the polyline whose vertices follow is on paper */
  let paper = false;
  /** the entity being gathered: its codes and values, in turn */
  let held: string[] = [];

  const flush = (): void => {
    if (!held.length) return;
    const type = held[1]!;
    const value = (code: number): string | undefined => {
      for (let i = 2; i < held.length; i += 2) if (Number(held[i]) === code) return held[i + 1];
      return undefined;
    };
    if (type !== "VERTEX" && type !== "SEQEND") paper = value(67) === "1";
    if (type === "SECTION") section = value(2) ?? "";
    const heading = type === "POLYLINE" || (type === "VERTEX" && value(70) === "128");
    if (section === "ENTITIES" && !heading) {
      // a layout's first viewport (69) is the paper itself
      if (type === "VIEWPORT") value(69) !== "1" && shiftEntity([17], dx, dy, 0);
      else if (!paper) {
        const n = type === "INSERT" ? ([210, 220, 230].map((c) => Number(value(c) ?? (c === 230 ? 1 : 0))) as [number, number, number]) : null;
        const [x, y, z] = n && (n[0] || n[1] || n[2] < 0) ? inPlane(n, dx, dy) : [dx, dy, 0];
        shiftEntity([10, ...(POINTS[type] ?? [])], x, y, z, type === "HATCH");
      }
    }
    // a named view's target
    if (section === "TABLES" && type === "VIEW") shiftEntity([12], dx, dy, 0);
    out.push(`${held.join("\n")}\n`);
    held = [];
  };

  /** The points of these codes in the held entity moved; a hatch's first is its height, and its patterns' origins are 43 and 44. */
  const shiftEntity = (codes: readonly number[], x: number, y: number, z: number, hatch = false): void => {
    let first = hatch;
    for (let i = 2; i < held.length; i += 2) {
      const code = Number(held[i]);
      if (codes.includes(code)) {
        if (!first) held[i + 1] = moved(held[i + 1]!, x);
      } else if (codes.includes(code - 10)) {
        if (!first) held[i + 1] = moved(held[i + 1]!, y);
        first = false;
      } else if (z && codes.includes(code - 20)) held[i + 1] = moved(held[i + 1]!, z);
      else if (hatch && code === 43) held[i + 1] = moved(held[i + 1]!, x);
      else if (hatch && code === 44) held[i + 1] = moved(held[i + 1]!, y);
    }
  };

  let rest = "";
  let code: string | null = null;
  const line = (text: string): void => {
    if (code === null) {
      code = text;
      return;
    }
    const c = Number(code);
    if (c === 0) flush();
    else if (section === "HEADER") {
      if (c === 9) variable = text;
      else if (variable === "$EXTMIN" || variable === "$EXTMAX") text = c === 10 ? moved(text, dx) : c === 20 ? moved(text, dy) : text;
    }
    held.push(code, text);
    // the section's name comes after its 0, and the header's variables with it in one run
    if (c === 2 && held[1] === "SECTION" && held.length === 4) section = text;
    code = null;
  };
  for (const part of parts) {
    const lines = (rest + part).split("\n");
    rest = lines.pop()!;
    for (const l of lines) line(l.endsWith("\r") ? l.slice(0, -1) : l);
  }
  if (rest) line(rest);
  flush();
  return out;
}
