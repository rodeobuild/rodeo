// The maths of the Count Tool, with no DOM: count groups and their colours, the number a mark shows
// (its place among its own group's marks, so deleting one renumbers the rest) and the list edits.
// Checked by countMath.check.ts. The marks are drawing points with the group they belong to.

import type { Pt } from "../../../core/index.ts";

/** A count group: its name, its colour and whether its marks are shown. */
export interface CountGroup {
  readonly name: string;
  readonly color: string;
  readonly shown: boolean;
}

/** A count mark: where it is (drawing points) and which group it counts for (its index in the groups). */
export interface CountMark {
  readonly x: number;
  readonly y: number;
  readonly group: number;
}

/** The colours new count groups take, in turn: the first group's is the first colour. */
export const GROUP_COLORS: readonly string[] = ["#e53935", "#43a047", "#1e88e5", "#fb8c00", "#8e24aa", "#00acc1", "#fdd835", "#d81b60", "#6d4c41", "#546e7a"];

/** A new count group's colour: the next in turn after the groups already there. */
export function colorForGroup(index: number): string {
  return GROUP_COLORS[index % GROUP_COLORS.length];
}

/** A new count group's name: "Count Group" and its number, from 1. */
export function nameForGroup(index: number): string {
  return `Count Group ${index + 1}`;
}

/** The first count group, made the first time the tool meets a drawing with none. */
export function firstGroup(): CountGroup {
  return { name: nameForGroup(0), color: colorForGroup(0), shown: true };
}

/** The number a mark shows: its place among the marks of its own group, from 1, in the order they were made. */
export function numberOf(marks: readonly CountMark[], index: number): number {
  const group = marks[index].group;
  let n = 0;
  for (let i = 0; i <= index; i++) if (marks[i].group === group) n++;
  return n;
}

/** How many marks a group has. */
export function countOf(marks: readonly CountMark[], group: number): number {
  return marks.filter((m) => m.group === group).length;
}

/** The marks with `group`'s added at `at`, as a new list. */
export function addMark(marks: readonly CountMark[], group: number, at: Pt): CountMark[] {
  return [...marks, { x: at.x, y: at.y, group }];
}

/** The marks without the one at `index`, as a new list: the marks after it are renumbered by their places. */
export function removeMark(marks: readonly CountMark[], index: number): CountMark[] {
  return marks.filter((_, i) => i !== index);
}

/** The marks without those of `group`, as a new list (its Clear). */
export function clearGroup(marks: readonly CountMark[], group: number): CountMark[] {
  return marks.filter((m) => m.group !== group);
}

/** The marks with the one at `index` moved to `at`, as a new list. */
export function moveMark(marks: readonly CountMark[], index: number, at: Pt): CountMark[] {
  return marks.map((m, i) => (i === index ? { x: at.x, y: at.y, group: m.group } : m));
}
