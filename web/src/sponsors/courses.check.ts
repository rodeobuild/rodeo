// Checks how names are laid as bricks (courses.ts). Run: cd web && npx tsx src/sponsors/courses.check.ts

import assert from "node:assert/strict";
import { layCourses, type WallSize } from "./courses.ts";

const size: WallSize = { width: 1000, gap: 10, half: 50, blank: 150, least: 2 };
const room = size.width - size.half - size.gap;

/** What a course's bricks and blanks take up at their least widths, with the joints between them. */
function taken(widths: readonly number[], bricks: readonly number[], blanks: number): number {
  const parts = [...bricks.map((i) => widths[i]), ...Array<number>(blanks).fill(size.blank)];
  return parts.reduce((a, b) => a + b, 0) + Math.max(0, parts.length - 1) * size.gap;
}

// no names: blank courses, half bricks at alternate ends
const empty = layCourses([], size);
assert.equal(empty.length, 2);
assert.deepEqual(empty.map((c) => c.half), ["end", "start"]);
assert.ok(empty.every((c) => c.bricks.length === 0 && c.blanks === 5), "five blanks of 150 fill 940");

// one name: it comes first, blanks fill the rest of its course
const one = layCourses([120], size);
assert.deepEqual(one[0], { half: "end", bricks: [0], blanks: 5 });
assert.equal(one.length, 2);

// many names of many widths: each once, in order, every course within the wall and no gap left that a blank would fill
for (let n = 1; n <= 200; n += 7) {
  const widths = Array.from({ length: n }, (_, i) => 60 + ((i * 37) % 230));
  const courses = layCourses(widths, size);
  assert.deepEqual(courses.flatMap((c) => c.bricks), widths.map((_, i) => i), `${n} names, each once and in order`);
  courses.forEach((c, i) => {
    assert.ok(taken(widths, c.bricks, c.blanks) <= room, `${n} names: course ${i} fits`);
    assert.equal(c.half, i % 2 === 0 ? "end" : "start");
    assert.ok(c.bricks.length + c.blanks > 0, "no course is empty");
  });
  const last = courses.filter((c) => c.bricks.length > 0).at(-1);
  assert.ok(last && taken(widths, last.bricks, last.blanks + 1) > room, `${n} names: the last course is filled`);
}

// a name wider than the wall has a course to itself, and the next one starts a new course
const wide = layCourses([2000, 100], size);
assert.deepEqual(wide.map((c) => c.bricks), [[0], [1]]);

// a phone narrower than one blank still gets a brick in each course
const narrow = layCourses([], { ...size, width: 120, least: 3 });
assert.ok(narrow.length === 3 && narrow.every((c) => c.blanks === 1));

console.log("courses: ok");
