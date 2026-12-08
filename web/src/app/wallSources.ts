// Walls a feature makes from its own description rather than by copying a wall of the drawing's
// (features/building's wall types: named build-ups of layers). The Wall tool and Object Info's Wall
// section offer a source's templates beside the drawing's own and hand its walls back to it when
// their style or height changes, so that it can keep what it knows of them.

import type { EditSession, WallTemplate } from "@rodeo.build/vwx";

export interface WallSource {
  /** The walls it offers, each `height` high (its own usual height when left out). */
  templates(height?: number): readonly WallTemplate[];
  /** The height its new walls take, for the Wall tool's preferences. */
  height(): number;
  setHeight(mm: number): void;
  /** Whether `template` is one of its own. */
  owns(template: string): boolean;
  /** The template wall `id` was made from, at the height it has now; null when it isn't one of its walls. */
  templateOf(s: EditSession, id: string): string | null;
  /** A wall was made with `template` (one of its own): within the caller's batch. */
  added(s: EditSession, id: string, template: string): void;
  /** Gives wall `id` its `template` in the wall's place, the doors and windows in it kept: the new wall's id. Within the caller's batch. */
  restyle(s: EditSession, id: string, template: string): string;
  /** Wall `id` took a style that isn't its own: it forgets the wall. Within the caller's batch. */
  cleared(s: EditSession, id: string): void;
  /** The Wall tool closed a run of walls `ids` (in the order drawn) on its start: within the caller's batch. */
  closed?(s: EditSession, ids: readonly string[]): void;
  /** Wall `id`'s height changed: one of its walls is made again at that height, its id then (the same id for a wall that isn't its own). Within the caller's batch. */
  reheighted(s: EditSession, id: string): string;
}

const sources: WallSource[] = [];

export function registerWallSource(source: WallSource): void {
  sources.push(source);
}

export function wallSources(): readonly WallSource[] {
  return sources;
}

/** The source `template` belongs to, if any. */
export function wallSourceOf(template: string): WallSource | undefined {
  return sources.find((s) => s.owns(template));
}
