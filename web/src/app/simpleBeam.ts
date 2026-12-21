// AEC > Framing > Simple Beam Calculator…, as Vectorworks has it: one beam of uniform section under
// a single kind of load, its reactions, end moments, greatest shear and bending moment, bending
// stress and greatest deflection, worked out as the values are typed. Simple beams, beams fixed at
// both ends, beams fixed at one end and supported at the other, and cantilevers, each under a
// uniform load or concentrated loads (the classic beam diagrams). Reactions and end moments come
// from those diagrams' formulas; the deflected shape is the bending moment integrated twice along
// the beam, so its greatest deflection and where it lies hold for every case. The stress is the
// bending stress M/S; a shear stress needs the section's shape, which the calculator doesn't take.

import { BEAM_CASES as CASES, beamProblemCode, solveBeam, type BeamCase, type BeamInput, type End } from "@rodeo.build/geom/simpleBeam";
import { h } from "./dom.ts";
import { showDialog } from "./menubar.ts";
import { numberText } from "./engineeringProperties.ts";
import { store } from "./state.ts";
import "./calculators.css";

const LABELS: Record<string, string> = {
  "simple-uniform": "Simple: uniform load",
  "simple-center": "Simple: load at center",
  "simple-point": "Simple: load at any point",
  "simple-two": "Simple: two equal loads",
  "fixed-uniform": "Fixed both ends: uniform load",
  "fixed-center": "Fixed both ends: load at center",
  "fixed-point": "Fixed both ends: load at any point",
  "propped-uniform": "Propped cantilever: uniform load",
  "propped-center": "Propped cantilever: load at center",
  "cantilever-uniform": "Cantilever: uniform load",
  "cantilever-end": "Cantilever: load at free end",
  "cantilever-point": "Cantilever: load at any point",
};

/** The cases with their labels, in the order the dialog lists them. */
export const BEAM_CASES: readonly (BeamCase & { readonly label: string })[] = CASES.map((c) => ({ ...c, label: LABELS[c.key] }));

/** The words for each problem code of beamProblemCode (geom). */
const PROBLEMS = [
  "",
  "Beam Length: enter a length above nought.",
  "Distributed Load: enter a load above nought.",
  "Concentrated Load: enter a load above nought.",
  "Dist. from end of beam: the load must lie on the beam, between its ends.",
  "Dist. from end of beam must be at most half the beam's length.",
  "Enter the beam's modulus of elasticity, moment of inertia and section modulus.",
];

/** Why the values can't make this beam, or null. */
export function beamProblem(c: BeamCase, b: BeamInput): string | null {
  const code = beamProblemCode(c, b);
  return code ? PROBLEMS[code] : null;
}

// ---- the dialog -------------------------------------------------------------------------------

/** Each system's units for the fields and the answers, and what one of each is in SI. */
const SYSTEMS = {
  imperial: {
    length: ["ft", 0.3048],
    force: ["lb", 4.4482216152605],
    perLength: ["lb/ft", 4.4482216152605 / 0.3048],
    modulus: ["psi", 6894.757293168361],
    inertia: ["in⁴", 0.0254 ** 4],
    section: ["in³", 0.0254 ** 3],
    moment: ["lb·ft", 4.4482216152605 * 0.3048],
    stress: ["psi", 6894.757293168361],
    deflection: ["in", 0.0254],
  },
  metric: {
    length: ["m", 1],
    force: ["kN", 1e3],
    perLength: ["kN/m", 1e3],
    modulus: ["GPa", 1e9],
    inertia: ["cm⁴", 1e-8],
    section: ["cm³", 1e-6],
    moment: ["kN·m", 1e3],
    stress: ["MPa", 1e6],
    deflection: ["mm", 1e-3],
  },
} as const;

type System = keyof typeof SYSTEMS;

/** The beam drawn small: its supports and its load, the load at `share` of the length for one at any point. */
function preview(c: BeamCase, share: number): string {
  const [x0, x1, y] = [24, 216, 46];
  const at = (s: number): number => x0 + (x1 - x0) * s;
  const support = (x: number, end: End, left: boolean): string => {
    if (end === "free") return "";
    if (end === "fixed") {
      const o = left ? -1 : 1;
      const hatch = [0, 1, 2, 3, 4].map((i) => `M${x} ${y - 14 + i * 7}l${o * 6} 6`).join("");
      return `<path d="M${x} ${y - 16}v32${hatch}" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
    }
    const roller = !left ? `<circle cx="${x}" cy="${y + 13}" r="2.5" fill="none" stroke="currentColor"/>` : "";
    return `<path d="M${x} ${y + 1}l-6 10h12z" fill="none" stroke="currentColor" stroke-width="1.5"/>${roller}`;
  };
  const arrow = (x: number, top: number): string => `<path d="M${x} ${top}V${y - 3}M${x - 3} ${y - 8}l3 5 3-5" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
  let load = "";
  if (c.load === "uniform") load = `<path d="M${x0} 22H${x1}" stroke="currentColor" stroke-width="1.5"/>` + Array.from({ length: 9 }, (_, i) => arrow(at(i / 8), 22)).join("");
  else if (c.load === "center") load = arrow(at(0.5), 10);
  else if (c.load === "end") load = arrow(x1, 10);
  else if (c.load === "point") load = arrow(at(share), 10);
  else load = arrow(at(share), 10) + arrow(at(1 - share), 10);
  return (
    `<svg class="beam-preview" viewBox="0 0 240 72" aria-hidden="true">` +
    `<path d="M${x0} ${y}H${x1}" stroke="currentColor" stroke-width="3"/>` +
    support(x0, c.left, true) +
    support(x1, c.right, false) +
    `<g class="load">${load}</g></svg>`
  );
}

const last = { kind: BEAM_CASES[0].key, system: "" as System | "", values: {} as Record<string, string> };

/** AEC > Framing > Simple Beam Calculator…: a beam's reactions, moments, shear, stress and deflection under its load. */
export async function simpleBeamDialog(): Promise<void> {
  const units = store.session?.doc.info.units ?? "";
  const kind = h("select", { cls: "menu-dialog-input menu-dialog-select calc-wide", attrs: { "aria-label": "Configuration" } }, ...BEAM_CASES.map((c) => h("option", { value: c.key, text: c.label })));
  kind.value = last.kind;
  const system = h(
    "select",
    { cls: "menu-dialog-input menu-dialog-select", attrs: { "aria-label": "Input Units" } },
    h("option", { value: "imperial", text: "Imperial" }),
    h("option", { value: "metric", text: "Metric (SI)" }),
  );
  system.value = last.system || (/feet|inch|yard|mile/i.test(units) ? "imperial" : "metric");
  const picture = h("div");
  const fields = {
    L: ["Beam Length (L)", "length"],
    P: ["Concentrated Load (P)", "force"],
    a: ["Dist. from end of beam (a)", "length"],
    w: ["Distributed Load (w)", "perLength"],
    E: ["Modulus of Elasticity", "modulus"],
    I: ["Moment of Inertia", "inertia"],
    S: ["Section Modulus", "section"],
  } as const;
  type Key = keyof typeof fields;
  const rows = {} as Record<Key, { row: HTMLElement; input: HTMLInputElement; unit: HTMLElement }>;
  for (const [k, [label]] of Object.entries(fields) as [Key, (typeof fields)[Key]][]) {
    const input = h("input", { cls: "menu-dialog-input", value: last.values[k] ?? "", attrs: { type: "text", inputmode: "decimal", "aria-label": label } });
    const unit = h("span", { cls: "menu-dialog-unit" });
    rows[k] = { row: h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), input, unit), input, unit };
  }
  const holder = h("div", { cls: "props-holder" });
  const show = (lines: readonly (readonly [string, string])[] | string): void =>
    void holder.replaceChildren(
      typeof lines === "string" ? h("p", { cls: "muted", text: lines }) : h("dl", { cls: "props-list" }, ...lines.flatMap(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })])),
    );
  const solve = (): void => {
    const c = BEAM_CASES.find((x) => x.key === kind.value) ?? BEAM_CASES[0];
    const sys = SYSTEMS[system.value as System];
    rows.P.row.hidden = c.load === "uniform";
    rows.w.row.hidden = c.load !== "uniform";
    rows.a.row.hidden = c.load !== "point" && c.load !== "two";
    for (const [k, [, q]] of Object.entries(fields) as [Key, (typeof fields)[Key]][]) rows[k].unit.textContent = sys[q][0];
    const num = (k: Key): number => {
      const v = Number(rows[k].input.value.trim().replace(",", "."));
      return rows[k].input.value.trim() && Number.isFinite(v) ? v * sys[fields[k][1]][1] : NaN;
    };
    const b: BeamInput = { L: num("L"), P: num("P"), a: num("a"), w: num("w"), E: num("E"), I: num("I"), S: num("S") };
    picture.innerHTML = preview(c, b.a > 0 && b.L > b.a ? b.a / b.L : 0.3);
    const why = beamProblem(c, b);
    if (why) return show(why);
    const r = solveBeam(c, b);
    const v = (x: number, q: keyof typeof sys): string => `${numberText(x / sys[q][1])} ${sys[q][0]}`;
    show([
      ["Reaction at Left End (rL)", v(r.rL, "force")],
      ["Reaction at Right End (rR)", v(r.rR, "force")],
      ["Moment at Left End (mL)", v(r.mL, "moment")],
      ["Moment at Right End (mR)", v(r.mR, "moment")],
      ["Max. Shear (vMax)", v(r.vMax, "force")],
      ["Max. Bending Moment (mMax)", v(r.mMax, "moment")],
      ["Max. Bending Stress (mMax/S)", v(r.stress, "stress")],
      ["Max. Deflection", v(r.deflection, "deflection")],
      ["at x (from left end)", v(r.at, "length")],
    ]);
  };
  kind.addEventListener("input", solve);
  system.addEventListener("input", solve);
  for (const k of Object.keys(fields) as Key[]) rows[k].input.addEventListener("input", solve);
  solve();
  const field = (label: string, control: HTMLElement): HTMLElement => h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), control);
  await showDialog<true>({
    title: "Simple Beam Calculator",
    okLabel: "Close",
    cls: "props-dialog",
    body: [
      field("Configuration", kind),
      picture,
      field("Input Units", system),
      ...(Object.keys(fields) as Key[]).map((k) => rows[k].row),
      holder,
    ],
    check: () => ({ value: true }),
  });
  last.kind = kind.value;
  last.system = system.value as System;
  last.values = Object.fromEntries((Object.keys(fields) as Key[]).map((k) => [k, rows[k].input.value]));
}
