// Check-only: main's calculators.ts pure maths (belts, chains, triangles), frozen from web/src/app/calculators.ts at 8a81afc33.
// chainMinCenter (the sprocket tips) stays in the editor, so chainCenter here takes its value as `minC`. The check compares
// geom.wasm and calculatorMaths.ts with these. Never imported by the app.

interface ChainSize {
  readonly pitch: number;
}

/** An open belt's length round pulleys of pitch diameters d1 and d2 with their centres c apart. */
export function beltLength(d1: number, d2: number, c: number): number {
  return 2 * c + (Math.PI * (d1 + d2)) / 2 + (d1 - d2) ** 2 / (4 * c);
}

/** The center distance at which an open belt of `length` fits pulleys d1 and d2, or null when it is too short to go round them apart. */
export function beltCenter(d1: number, d2: number, length: number): number | null {
  const b = length - (Math.PI * (d1 + d2)) / 2;
  const disc = b * b - 2 * (d1 - d2) ** 2;
  if (!(b > 0) || disc < 0) return null;
  const c = (b + Math.sqrt(disc)) / 4;
  return c >= beltMinCenter(d1, d2) ? c : null;
}

/** The least center distance: the pitch circles touching. */
export function beltMinCenter(d1: number, d2: number): number {
  return (d1 + d2) / 2;
}

/** A roller chain's length in pitches round sprockets of n1 and n2 teeth with their centres c apart (c in mm). */
export function chainPitches(chain: ChainSize, n1: number, n2: number, c: number): number {
  const cp = c / chain.pitch;
  return 2 * cp + (n1 + n2) / 2 + (n2 - n1) ** 2 / (4 * Math.PI * Math.PI * cp);
}

/** The center distance (mm) at which a chain `pitches` long fits sprockets n1 and n2, or null when it is too short to go round them apart. */
export function chainCenter(chain: ChainSize, n1: number, n2: number, pitches: number, minC: number): number | null {
  const b = pitches - (n1 + n2) / 2;
  const disc = b * b - 8 * ((n2 - n1) / (2 * Math.PI)) ** 2;
  if (!(b > 0) || disc < 0) return null;
  const c = (chain.pitch / 4) * (b + Math.sqrt(disc));
  return c >= minC ? c : null;
}

export type TriangleCase = "sss" | "sas" | "asa" | "aas" | "ssa";

export const TRIANGLE_CASES: readonly { readonly key: TriangleCase; readonly label: string; readonly known: readonly ("a" | "b" | "c" | "A" | "B" | "C")[] }[] = [
  { key: "sss", label: "Three sides (a, b, c)", known: ["a", "b", "c"] },
  { key: "sas", label: "Two sides and the angle between (a, b, C)", known: ["a", "b", "C"] },
  { key: "asa", label: "Two angles and the side between (A, B, c)", known: ["A", "B", "c"] },
  { key: "aas", label: "Two angles and a side opposite (A, B, a)", known: ["A", "B", "a"] },
  { key: "ssa", label: "Two sides and an angle opposite (a, b, A)", known: ["a", "b", "A"] },
];

/** A solved triangle: sides (any one unit) and angles in degrees. */
export interface Triangle {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly A: number;
  readonly B: number;
  readonly C: number;
}

const RAD = Math.PI / 180;
const law = (x: number, y: number, angle: number): number => Math.sqrt(Math.max(0, x * x + y * y - 2 * x * y * Math.cos(angle * RAD)));
const angleOf = (opposite: number, x: number, y: number): number => Math.acos(Math.min(1, Math.max(-1, (x * x + y * y - opposite * opposite) / (2 * x * y)))) / RAD;

/** The triangles the known values make (two for an ambiguous two sides and an angle opposite), or why there is none. */
export function solveTriangle(kind: TriangleCase, v: Readonly<Record<string, number>>): Triangle[] | string {
  const known = TRIANGLE_CASES.find((t) => t.key === kind)!.known;
  for (const k of known) {
    if (!(v[k] > 0)) return `${k}: enter a value above nought.`;
    if (k === k.toUpperCase() && v[k] >= 180) return `${k}: an angle of a triangle is less than 180°.`;
  }
  const { a, b, c, A, B, C } = v;
  switch (kind) {
    case "sss":
      if (a >= b + c || b >= a + c || c >= a + b) return "Each side must be shorter than the other two together.";
      return [{ a, b, c, A: angleOf(a, b, c), B: angleOf(b, a, c), C: 180 - angleOf(a, b, c) - angleOf(b, a, c) }];
    case "sas": {
      const cc = law(a, b, C);
      const aa = angleOf(a, b, cc);
      return [{ a, b, c: cc, A: aa, B: 180 - C - aa, C }];
    }
    case "asa":
    case "aas": {
      const cc = 180 - A - B;
      if (!(cc > 0)) return "The two angles must come to less than 180°.";
      // the law of sines from the side given
      const k = kind === "asa" ? c / Math.sin(cc * RAD) : a / Math.sin(A * RAD);
      return [{ a: k * Math.sin(A * RAD), b: k * Math.sin(B * RAD), c: k * Math.sin(cc * RAD), A, B, C: cc }];
    }
    case "ssa": {
      const sinB = (b * Math.sin(A * RAD)) / a;
      if (sinB > 1 + 1e-12) return "Side a is too short. No triangle has these values.";
      const out: Triangle[] = [];
      const b1 = Math.asin(Math.min(1, sinB)) / RAD;
      for (const bb of b1 > 90 - 1e-9 ? [90] : [b1, 180 - b1]) {
        const cc = 180 - A - bb;
        if (cc > 1e-9) out.push({ a, b, c: (a * Math.sin(cc * RAD)) / Math.sin(A * RAD), A, B: bb, C: cc });
      }
      return out.length ? out : "The angle and side b leave no room for the third angle.";
    }
  }
}

/** A triangle's area, by Heron's formula. */
export function triangleArea(t: Triangle): number {
  const s = (t.a + t.b + t.c) / 2;
  return Math.sqrt(Math.max(0, s * (s - t.a) * (s - t.b) * (s - t.c)));
}

