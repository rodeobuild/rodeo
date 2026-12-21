// Check-only: main's conductor sizing maths (MATERIALS, awgCmil, approxAwg, kAt, solveConductor), frozen from
// web/src/app/conductorSizing.ts at HEAD (before the move to geom). The check compares geom.wasm and conductorSizing.ts with
// these. Never imported by the app.

type ConductorCalc = "size" | "k" | "drop" | "phase" | "voltage" | "amps" | "length";

/** Resistivity at 75 °C (ohm-cmil/ft) and temperature coefficient (per °C, from 75 °C) of the two conductor materials. */
export const MATERIALS = {
  copper: { k75: 12.9, alpha: 0.00323 },
  aluminum: { k75: 21.2, alpha: 0.0033 },
} as const;

/** A wire of AWG gauge `n` (0 for 1/0, -1 for 2/0 and so on): its area in circular mils, by the AWG formula. */
export function awgCmil(n: number): number {
  return (5 * 92 ** ((36 - n) / 39)) ** 2;
}

/** The AWG gauge nearest a wire of `cmil` circular mils, as Vectorworks names it ("1/0" for 0 and so on). */
export function approxAwg(cmil: number): string {
  const n = Math.round(36 - 39 * Math.log(Math.sqrt(cmil) / 5) / Math.log(92));
  return n <= 0 ? `${1 - n}/0` : String(n);
}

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

/** The resistivity at `t` °C, from its value at 75 °C and the temperature coefficient. */
export function kAt(k75: number, alpha: number, t: number): number {
  return k75 * (1 + alpha * (t - 75));
}

/**
 * The value `calc` asks for, from the others in `v` (each of which it needs set and more than 0):
 * the voltage drop formula solved for it. Voltage needs the drop as a share of it (`pct`).
 */
export function solveConductor(calc: ConductorCalc, v: Partial<Conductor>, pct?: number): number | null {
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

