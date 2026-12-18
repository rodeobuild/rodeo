// A plain wall made of layers (FORMAT.md §7, "A plain wall"): what the Wall tool and a wall's style
// change take in place of a wall to copy, as a template id. The layers run across the wall from the
// left of the way it is drawn to the right, each a colour and a thickness; a layer's top may stop
// short of the wall's top and its bottom start above the wall's bottom (or past them, when negative).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface PlainWallLayer {
  /** #rrggbb: what its solid is shaded with; its band in plan is filled a paler tint of it */
  readonly color: string;
  /** mm */
  readonly thickness: number;
  /** how far its top stops below the wall's top, mm (negative: above it) */
  readonly topOffset?: number;
  /** how far its bottom starts above the wall's bottom, mm (negative: below it) */
  readonly bottomOffset?: number;
}

export const PLAIN_WALL = "plain-wall:";

/** The template id of a plain wall `height` high made of `layers`. */
export function plainWallTemplate(height: number, layers: readonly PlainWallLayer[]): string {
  const out = wasm.call(1386, [height, layers]);
  return out === NO_WASM ? plainWallTemplateTs(height, layers) : (out as string);
}

export function plainWallTemplateTs(height: number, layers: readonly PlainWallLayer[]): string {
  const thickness = layers.reduce((sum, l) => sum + l.thickness, 0);
  const packed = layers.map((l) => [l.color, l.thickness, l.topOffset ?? 0, l.bottomOffset ?? 0]);
  return `${PLAIN_WALL}${thickness}:${height}:${encodeURIComponent(JSON.stringify(packed))}`;
}

/** What a plain wall's template id asks for: its thickness, height and, when it names them, its layers. */
export function plainWallSize(id: string): { thickness: number; height: number; layers: PlainWallLayer[] | null } | null {
  if (!id.startsWith(PLAIN_WALL)) return null;
  const [t, h, ...rest] = id.slice(PLAIN_WALL.length).split(":");
  const height = Number(h);
  let thickness = Number(t);
  let layers: PlainWallLayer[] | null = null;
  if (rest.length) {
    try {
      const packed = JSON.parse(decodeURIComponent(rest.join(":"))) as unknown;
      if (Array.isArray(packed)) {
        const read = packed.flatMap((row): PlainWallLayer[] => {
          if (!Array.isArray(row)) return [];
          const [color, thick, top, bottom] = row as unknown[];
          if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color) || typeof thick !== "number" || !(thick > 0)) return [];
          return [{ color: color.toLowerCase(), thickness: thick, topOffset: Number(top) || 0, bottomOffset: Number(bottom) || 0 }];
        });
        if (read.length) {
          layers = read;
          thickness = read.reduce((sum, l) => sum + l.thickness, 0);
        }
      }
    } catch {
      // not layers: a plain wall of the size given
    }
  }
  return thickness > 0 && height > 0 ? { thickness, height, layers } : null;
}

/** A colour mixed `share` of the way to white, as #rrggbb: a layer's fill in plan. Runs in Rust (wall_layers.rs, op 1385) once the module is in use. */
export function paler(color: string, share = 0.55): string {
  const out = wasm.call(1385, [color, share]);
  return out === NO_WASM ? palerTs(color, share) : (out as string);
}

export function palerTs(color: string, share = 0.55): string {
  const v = parseInt(color.slice(1, 7), 16);
  const mix = (c: number): string => Math.round(c + (255 - c) * share).toString(16).padStart(2, "0");
  return `#${mix((v >> 16) & 255)}${mix((v >> 8) & 255)}${mix(v & 255)}`;
}
