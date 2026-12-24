// What a light's Colour and patch fields mean, for Object Info: the gel's colour and name beside its code,
// and "Not patched" where a universe or an address is 0.

import { colorOf, gelOf, hexOf } from "@rodeo.build/stage/gels";
import type { FieldMeaning } from "./ext.ts";

/** The colour and name of a Colour field's gels ("L201", "L201+R119"); undefined for open white or a code the library hasn't. */
export function gelMeaning(value: string): FieldMeaning | undefined {
  const parts = value.split("+").map((p) => p.trim()).filter(Boolean);
  const names = parts.map((p) => (p.startsWith("#") ? p : gelOf(p)?.name)).filter((n) => n !== undefined);
  return parts.length && names.length === parts.length ? { colour: hexOf(colorOf(value)), name: names.join(" + ") } : undefined;
}

/** Universes and addresses count from 1: a 0, or nothing, is a light not patched yet. */
export function patchMeaning(value: unknown): FieldMeaning | undefined {
  return Number(value) === 0 ? { none: "Not patched" } : undefined;
}
