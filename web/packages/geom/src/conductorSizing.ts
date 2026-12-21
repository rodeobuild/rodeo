// The editor's conductor sizing calculator's maths (src/app/conductorSizing.ts): the voltage drop formula VD = PF × K × I × L / CM
// solved for one of its values, the resistivity at a temperature, the AWG gauge of a wire's area. Pure: no DOM, no words.
// kAt, solveConductor and approxAwg run in geom.wasm (module 29, ops 2901 to 2903, rust/src/conductor.rs) once the module is
// handed over, and in TypeScript (...Ts) until then; both give the same values to the bit. The labels and the dialog stay in
// the editor.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** What the calculator works out (the editor words each). */
export type ConductorCalc = "size" | "k" | "drop" | "phase" | "voltage" | "amps" | "length";

/** Resistivity at 75 °C (ohm-cmil/ft) and temperature coefficient (per °C, from 75 °C) of the two conductor materials. */
export const MATERIALS = {
  copper: { k75: 12.9, alpha: 0.00323 },
  aluminum: { k75: 21.2, alpha: 0.0033 },
} as const;

/** A conductor's values: K the resistivity at the temperature (ohm-cmil/ft), cm its area (cmil), drop the voltage drop (V). */
export interface Conductor {
  phase: number;
  k: number;
  cm: number;
  amps: number;
  length: number;
  drop: number;
  voltage: number;
}

/** A wire of AWG gauge `n` (0 for 1/0, -1 for 2/0 and so on): its area in circular mils, by the AWG formula. */
export function awgCmil(n: number): number {
  return (5 * 92 ** ((36 - n) / 39)) ** 2;
}

/** The AWG gauge number nearest a wire of `cmil` circular mils (0 and below are 1/0, 2/0 and so on). */
// The fast lane's inputs and answers (2026-12-21), kept from call to call: no array is made per call.
const AWG_IN = new Float64Array(1);
const KAT_IN = new Float64Array(3);
const SOLVE_IN = new Float64Array(8);
const ONE_OUT = new Float64Array(1);
/** solveConductor's calc names by code, in the order the fast lane reads them. */
const CALC_CODE: Record<ConductorCalc, number> = { size: 0, k: 1, drop: 2, phase: 3, voltage: 4, amps: 5, length: 6 };
export function approxAwgNumber(cmil: number): number {
  AWG_IN[0] = cmil;
  const out = wasm.fastNumber(2903, AWG_IN);
  return out !== NO_WASM ? out : approxAwgNumberTs(cmil);
}
export function approxAwgNumberTs(cmil: number): number {
  return Math.round(36 - (39 * Math.log(Math.sqrt(cmil) / 5)) / Math.log(92));
}

/** The AWG gauge nearest a wire of `cmil` circular mils, as Vectorworks names it ("1/0" for 0 and so on). */
export function approxAwg(cmil: number): string {
  const n = approxAwgNumber(cmil);
  return n <= 0 ? `${1 - n}/0` : String(n);
}

/** The resistivity at `t` °C, from its value at 75 °C and the temperature coefficient. */
export function kAt(k75: number, alpha: number, t: number): number {
  KAT_IN[0] = k75;
  KAT_IN[1] = alpha;
  KAT_IN[2] = t;
  const out = wasm.fastNumber(2901, KAT_IN);
  return out !== NO_WASM ? out : kAtTs(k75, alpha, t);
}
export function kAtTs(k75: number, alpha: number, t: number): number {
  return k75 * (1 + alpha * (t - 75));
}

/**
 * The value `calc` asks for, from the others in `v` (each of which it needs set and more than 0):
 * the voltage drop formula solved for it. Voltage needs the drop as a share of it (`pct`).
 */
export function solveConductor(calc: ConductorCalc, v: Partial<Conductor>, pct?: number): number | null {
  SOLVE_IN[0] = CALC_CODE[calc];
  SOLVE_IN[1] = v.phase ?? NaN;
  SOLVE_IN[2] = v.k ?? NaN;
  SOLVE_IN[3] = v.cm ?? NaN;
  SOLVE_IN[4] = v.amps ?? NaN;
  SOLVE_IN[5] = v.length ?? NaN;
  SOLVE_IN[6] = v.drop ?? NaN;
  SOLVE_IN[7] = pct ?? NaN;
  const k = wasm.fastInto(2902, SOLVE_IN, ONE_OUT);
  if (k < 0) return solveConductorTs(calc, v, pct);
  return k === 0 ? null : ONE_OUT[0]!;
}

/** solveConductor's TypeScript body (the one that runs without geom.wasm). */
export function solveConductorTs(calc: ConductorCalc, v: Partial<Conductor>, pct?: number): number | null {
  const { phase = NaN, k = NaN, cm = NaN, amps = NaN, length = NaN, drop = NaN } = v;
  const r =
    calc === "size"
      ? (phase * k * amps * length) / drop
      : calc === "k"
        ? (drop * cm) / (phase * amps * length)
        : calc === "drop"
          ? (phase * k * amps * length) / cm
          : calc === "phase"
            ? (drop * cm) / (k * amps * length)
            : calc === "voltage"
              ? (((phase * k * amps * length) / cm) * 100) / (pct ?? NaN)
              : calc === "amps"
                ? (drop * cm) / (phase * k * length)
                : (drop * cm) / (phase * k * amps);
  return Number.isFinite(r) && r > 0 ? r : null;
}
