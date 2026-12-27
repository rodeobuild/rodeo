// How names are laid as bricks: courses (rows) as wide as the wall, every other one starting with a
// half brick so the joints don't line up, as in a real wall. Each name's brick is as wide as its name
// needs; what is left over in a course is shared out by the page (flex-grow). A last course that
// comes up short is filled with blank bricks, and blank courses make up the least number of courses.
// No DOM here: the page measures the names (wall.ts) and draws what this returns.

export interface Course {
  /** where the half brick is: at the start of every other course, at the end of the others */
  readonly half: "start" | "end";
  /** indexes into the widths given, in order */
  readonly bricks: readonly number[];
  /** blank bricks after them */
  readonly blanks: number;
}

export interface WallSize {
  /** the wall's width */
  readonly width: number;
  /** the joint between bricks */
  readonly gap: number;
  /** a half brick's width */
  readonly half: number;
  /** the least width of a blank brick */
  readonly blank: number;
  /** courses laid at least, with blank bricks where there are no names */
  readonly least: number;
}

/** Lays bricks of `widths` in courses. A brick wider than a course has one to itself (the page cuts its text short). */
export function layCourses(widths: readonly number[], size: WallSize): Course[] {
  const room = Math.max(0, size.width - size.half - size.gap);
  const courses: Course[] = [];
  let bricks: number[] = [];
  let used = 0;
  const lay = (last: boolean): void => {
    const left = room - used - (bricks.length > 0 ? size.gap : 0);
    // a full course takes no blanks: its names share out what is left
    const blanks = last ? Math.max(bricks.length > 0 ? 0 : 1, Math.floor((left + size.gap) / (size.blank + size.gap))) : 0;
    courses.push({ half: courses.length % 2 === 0 ? "end" : "start", bricks, blanks });
    bricks = [];
    used = 0;
  };
  widths.forEach((w, i) => {
    const needs = (bricks.length > 0 ? size.gap : 0) + w;
    if (bricks.length > 0 && used + needs > room) {
      lay(false);
      used = w;
    } else used += needs;
    bricks.push(i);
  });
  if (bricks.length > 0) lay(true);
  while (courses.length < size.least) lay(true);
  return courses;
}
