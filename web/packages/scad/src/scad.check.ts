// The OpenSCAD reader: SketchCraft's tests with the volumes they expect (MIT, see ../NOTICES.md), and more.
// Run from web/: npx tsx packages/scad/src/scad.check.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { intersectMeshes, subtractMeshes, unionMeshes, useCsgWasm } from "@rodeo.build/vwx/csg";
import { parseScad, scad } from "./index.ts";
import type { ScadBooleans } from "./eval.ts";
import { parse } from "./parser.ts";
import { volume as meshVolume } from "./solid.ts";

await useCsgWasm(readFileSync(new URL("../../vwx/csg.wasm", import.meta.url)));
const booleans: ScadBooleans = {
  union: (m) => unionMeshes(m)?.triangles ?? null,
  subtract: (a, c) => subtractMeshes(a, c)?.triangles ?? null,
  intersect: (m) => intersectMeshes(m)?.triangles ?? null,
};
const run = (src: string) => parseScad(src, booleans);
const vol = (src: string): number => run(src).parts.reduce((n, p) => n + meshVolume(p.xyz), 0);
const near = (got: number, want: number, what: string, share = 0.02): void => assert.ok(Math.abs(got - want) <= Math.abs(want) * share + 1e-6, `${what}: ${got}, expected about ${want}`);
const is = (src: string, want: number, share = 0.02): void => near(vol(src), want, src, share);
const echo = (src: string): string[] => (run(src).warnings ?? []).map((w) => w.replace(/^ECHO: /, ""));
/** every side shared by two triangles that run along it opposite ways */
function closed(src: string): void {
  for (const p of run(src).parts) {
    const sides = new Map<string, number>();
    const at = (i: number): string => [0, 1, 2].map((k) => Math.round(p.xyz[i + k]! * 1e5)).join(",");
    for (let t = 0; t < p.xyz.length; t += 9) {
      for (let k = 0; k < 3; k++) {
        const [a, b] = [at(t + 3 * k), at(t + 3 * ((k + 1) % 3))];
        sides.set(`${a}>${b}`, (sides.get(`${a}>${b}`) ?? 0) + 1);
      }
    }
    for (const [key, n] of sides) assert.equal(sides.get(key.split(">").reverse().join(">")) ?? 0, n, `${src}: an open side`);
    assert.ok(p.xyz.length > 0 && meshVolume(p.xyz) > 0, `${src}: faces out`);
  }
}
const PI = Math.PI;

// ---- SketchCraft's tests ----
is("cube([2, 3, 4]);", 24);
is("cube(10, center = true);", 1000);
is("difference() { cube(10); translate([-1, 2, 2]) cube([12, 2, 2]); }", 960);
is("sphere(r = 5, $fn = 64);", (4 / 3) * PI * 125);
is("cylinder(h = 10, r = 3, $fn = 128);", PI * 90);
is("cylinder(h = 1, r = 2, $fn = 6);", 6 * Math.sqrt(3), 1e-6);
is("for (i = [0:4]) translate([0, 0, i]) cube(1);", 5);
is("linear_extrude(height = 4) square([2, 3]);", 24);
is("$fn = 128; module ring(r, t) difference() { circle(r); circle(r - t); } linear_extrude(2) ring(5, 1);", 18 * PI);
is("intersection() { cube(10); translate([5, 0, 0]) cube(10); }", 500);
is("rotate_extrude($fn = 128) square([3, 10]);", PI * 90);
is("rotate_extrude($fn = 128) translate([5, 0, 0]) square([2, 3]);", 72 * PI);
is("rotate_extrude(angle = 180, $fn = 128) square([3, 10]);", PI * 45);
is("hull() { cube(10); translate([20, 0, 0]) cube(10); }", 3000);
is("linear_extrude(5) hull() { square(2); translate([10, 0]) square(2); }", 120);
is("linear_extrude(3) projection() cube([2, 4, 6]);", 24);
is("linear_extrude(1) offset(r = 1, $fn = 128) square(10);", 140 + PI);
is("linear_extrude(1) offset(r = -2, $fn = 128) square(10);", 36);
is("minkowski() { cube(10); cube(4); }", 14 ** 3);
is("linear_extrude(1) minkowski() { square(10); circle(r = 2, $fn = 128); }", 180 + 4 * PI);
// SketchCraft traces glyphs; with no font here, text is left out and counted
assert.deepEqual(run('cube(1); linear_extrude(1) text("i", size = 10);').skipped, { text: 1 });
// SketchCraft refuses a hollow minkowski; here the first shape stays as it is, and it is counted
{
  const m = "minkowski() { difference() { cube(10); translate([5, 5, 5]) cube(10); } sphere(1); }";
  is(m, 875);
  assert.deepEqual(run(m).skipped, { "minkowski of a shape that isn't convex": 1 });
}
// SketchCraft has neither resize nor surface: resize is here, surface is left out and counted
is("resize([10, 0, 0]) cube(1);", 10);
is("resize([10, 0, 0], auto = true) cube(1);", 1000);
assert.deepEqual(run('surface(file = "map.dat");').skipped, { 'use of surface("map.dat")': 1 });
{
  const p = parse("difference() { cube([2, 3, 4], center = true); translate([0, 0, -1]) cylinder(h = 6, r = 1); }");
  assert.equal(p.length, 1);
  assert.ok(p[0]!.t === "call" && p[0]!.name === "difference" && p[0]!.children.length === 2);
  const q = parse(`
    width = 10;        // the box width
    function twice(x) = x * 2;
    module slab(t = 1) { cube([width, twice(width), t]); }
    for (i = [0 : 3]) translate([0, 0, i * 2]) slab(t = i + 1);
    if (width > 5) { sphere(r = 2); } else { sphere(r = 1); }
  `);
  assert.deepEqual(q.map((s) => s.t), ["assign", "function", "module", "for", "if"]);
  parse("x = [for (i = [0:2:10]) if (i % 4 == 0) i, each [1, 2, 3]];");
  parse("f = function(a, b) a < b ? a : b;");
  parse("v = [1, 2, 3]; y = v[0] + v.z * 2 ^ -3;");
  parse("p = let(a = 1, b = a + 1) [a, b];");
  parse("pts = [ for (a = [0:30:330]) [cos(a), sin(a)] ];");
}
// SketchCraft refuses include; here it is left out, counted, and the rest is read
assert.deepEqual(run("cube(1);\ninclude <thing.scad>").skipped, { "include of thing.scad": 1 });

// ---- closed solids ----
closed("difference() { cube(10, center = true); cylinder(h = 20, r = 3, center = true); }");
is("difference() { cube(10, center = true); cylinder(h = 20, r = 3, center = true, $fn = 100); }", 1000 - PI * 90);
closed("linear_extrude(height = 20, twist = 90, slices = 20) square(10, center = true);");
is("linear_extrude(height = 20, twist = 90, slices = 40) square(10, center = true);", 2000, 0.03);
closed("linear_extrude(10, twist = 120, scale = 0.5) difference() { circle(10); circle(6); }");
closed("linear_extrude(8, scale = 0) square(4, center = true);");
is("linear_extrude(9, scale = 0) square(4, center = true);", 48, 1e-6);
closed("hull() { sphere(3, $fn = 24); translate([10, 0, 0]) cube(2, center = true); translate([0, 8, 2]) cylinder(r = 1, h = 4); }");
closed("rotate_extrude(angle = 90, $fn = 40) translate([5, 0]) circle(2);");
is("rotate_extrude(angle = 90, $fn = 200) translate([5, 0]) square([2, 3]);", (72 * PI) / 4, 0.001);
closed("rotate_extrude(angle = -90) translate([5, 0]) square(2);");
closed("rotate_extrude() translate([-5, 0]) square(2);");
closed("sphere(4);");
closed("cylinder(5, 3, 0);");
closed("mirror([1, 0, 0]) translate([2, 0, 0]) cube(3);");
closed("union() { cube(10); translate([10, 0, 0]) cube(10); translate([5, 5, 5]) cube(10); }");
closed("difference() { cube([30, 20, 4]); for (x = [5:10:25], y = [5:10:15]) translate([x, y, -1]) cylinder(h = 6, r = 2); }");
is("difference() { cube([30, 20, 4]); for (x = [5:10:25], y = [5:10:15]) translate([x, y, -1]) cylinder(h = 6, r = 2, $fn = 100); }", 2400 - 6 * 16 * PI, 0.001);
closed("minkowski() { cube([10, 6, 2]); cylinder(r = 1, h = 1); }");
closed("minkowski() { cube(10); sphere(1, $fn = 16); }");
closed("polyhedron([[0,0,0],[10,0,0],[10,10,0],[0,10,0],[5,5,8]], [[0,1,2,3],[4,1,0],[4,2,1],[4,3,2],[4,0,3]]);");
is("polyhedron([[0,0,0],[10,0,0],[10,10,0],[0,10,0],[5,5,9]], [[0,1,2,3],[4,1,0],[4,2,1],[4,3,2],[4,0,3]]);", 300, 1e-9);

// ---- the language ----
closed(`module tree(n, l) { cylinder(h = l, r1 = l / 12, r2 = l / 18);
  if (n > 0) for (a = [-30, 30]) translate([0, 0, l * 0.95]) rotate([a, a, 0]) tree(n - 1, l * 0.7); }
  tree(5, 20);`);
is("linear_extrude(1) polygon([for (i = [0:5]) 10 * [cos(i * 60), sin(i * 60)]]);", 150 * Math.sqrt(3), 1e-6);
is("cylinder(h = 1, r = 2, $fn = 4);", 8, 1e-9);
is("module c() cylinder(h = 1, r = 2); c($fn = 4);", 8, 1e-9);
// $ variables reach children() from where they are set
is("module m() { for (i = [0:1]) { $i = i; translate([5 * i, 0]) children(); } } m() cube($i + 1);", 9);
is("module m() { $fn = 4; children(); } m() cylinder(h = 1, r = 2);", 8, 1e-9);
is("module n() children($children - 1); n() { cube(1); cube(2); cube(3); }", 27);
is("module all() { difference() { children(0); children([1 : $children - 1]); } } all() { cube(10); cube(5); }", 875);
is("intersection_for (a = [0, 90]) rotate(a) translate([-5, -1, 0]) cube([10, 2, 1]);", 4);
is("module m(r) { r = r * 2; cube(r); } m(2);", 64);
is("x = 1; x = 3; cube(x);", 27);
is("cube([a, a, a]); a = 2;", 8);
is("*cube(100); %cube(100); #cube(1);", 1);
is("translate([50, 0]) !cube(2); cube(1);", 8);
is("if ($preview) cube(5); else cube(1);", 1);
assert.deepEqual(echo(`function sum(v, i = 0, t = 0) = i < len(v) ? sum(v, i + 1, t + v[i]) : t;
  echo(sum([for (i = [1:30000]) i]));`), ["4.50015e+8"]);
assert.deepEqual(echo(`function f(n) = n == 0 ? 0 : 1 + f(n - 1); echo(f(200));`), ["200"]);
assert.deepEqual(echo(`echo(str("a", 1/3, [1, "b", true], undef), x = 2 ^ 10, sin(180), cos(90), tan(45));`), ['"a0.333333[1, "b", true]undef", x = 1024, 0, 0, 1']);
assert.deepEqual(echo(`m = [[1, 2], [3, 4]]; echo(m * [1, 1], [1, 1] * m, m * m, [1, 2] * [3, 4], -m, m / 2, 2 * m);`), ["[3, 7], [4, 6], [[7, 10], [15, 22]], 11, [[-1, -2], [-3, -4]], [[0.5, 1], [1.5, 2]], [[2, 4], [6, 8]]"]);
assert.deepEqual(echo(`echo([for (i = 0, j = 10; i < 3; i = i + 1, j = j + 1) j], [each [0:2], if (false) 1 else 2], [for (i = [0:1]) for (j = [0:1]) if (i != j) let(k = 10 * i + j) k]);`), ["[10, 11, 12], [0, 1, 2, 2], [1, 10]"]);
assert.deepEqual(echo(`f = function(a, b = 2) a * b; g = function(h) h(4); echo(f(3), g(f), (function(x) x + 1)(1), is_function(f));`), ["6, 8, 2, true"]);
assert.deepEqual(echo(`echo(concat([1], [2, 3], 4), len("abc"), chr(65, 66), ord("A"), norm([3, 4]), cross([1,0,0], [0,1,0]), max([1, 5, 2]), min(3, 2), round(-2.5), floor(-1.5), sign(-3), atan2(1, 1));`), ['[1, 2, 3, 4], 3, "AB", 65, 5, [0, 0, 1], 5, 2, -3, -2, -1, 45']);
assert.deepEqual(echo(`echo(search("a", "banana"), search(3, [1, 3, 3]), search("ab", "abab", 0), lookup(2.5, [[0, 0], [5, 10]]), len(rands(0, 1, 3, 1)));`), ["[1], [1], [[0, 2], [1, 3]], 5, 3"]);
assert.deepEqual(echo(`r = [0:2:6]; echo(r, r[1], [for (i = r) i], [for (i = [5:1]) i], [1,2,3].y, "abc"[1], x);`), ['[0 : 2 : 6], 2, [0, 2, 4, 6], [], 2, "b", undef']);
assert.deepEqual(echo(`function f(x) = assert(x > 0, "no") echo("f", x) x; y = f(1); echo(y);`), ['"f", 1', "1"]);
assert.deepEqual(echo(`x = let(a = 1) assert(a) echo(a) a + 1; echo(x, str(1000000), str(0.00001), str(-0.5));`), ["1", '2, "1e+6", "0.00001", "-0.5"']);

// ---- colours and parts ----
{
  const m = run('module lid() cube(1); color("red") cube(1); translate([3, 0]) color([0, 1, 0, 0.5]) lid(); color("#00f") color("red") cube(1); lid();');
  assert.deepEqual(m.parts.map((p) => p.name), ["cube", "lid", "cube 2", "lid 2"]);
  assert.deepEqual(m.parts.map((p) => p.color), [{ r: 1, g: 0, b: 0 }, { r: 0, g: 1, b: 0 }, { r: 0, g: 0, b: 1 }, undefined]);
  assert.equal(m.parts[1]!.opacity, 0.5);
  assert.deepEqual(m.frame, { mm: 1, yUp: false });
}

// ---- 2D ----
is("linear_extrude(1) offset(delta = 1) square(10);", 144, 1e-9);
is("linear_extrude(1) offset(delta = 1, chamfer = true) square(10);", 142, 1e-9);
is("linear_extrude(1) offset(delta = -2) square(10);", 36, 1e-9);
is("linear_extrude(1) offset(delta = 1) difference() { square(10); translate([3, 3]) square(4); }", 144 - 4, 1e-9);
is("linear_extrude(1) offset(delta = -1) difference() { square(10); translate([3, 3]) square(4); }", 64 - 36, 1e-9);
is("linear_extrude(1) offset(delta = 1) polygon([[0,0],[10,0],[10,4],[4,4],[4,10],[0,10]]);", 12 * 6 + 6 * 6, 1e-9);
is("linear_extrude(1) polygon([[0,0],[10,0],[10,10],[0,10],[3,3],[7,3],[7,7],[3,7]], [[0,1,2,3],[4,5,6,7]]);", 84, 1e-9);
is("linear_extrude(1) projection(cut = true) translate([0, 0, -2]) difference() { cube([10, 10, 4]); translate([2, 2, -1]) cube([6, 6, 6]); }", 64, 1e-9);
is("linear_extrude(1) projection(cut = true) cube(10);", 100, 1e-9);
is("linear_extrude(1) rotate(45) mirror([1, 0]) square(10);", 100, 1e-6);
is("linear_extrude(1) projection() difference() { sphere(5, $fn = 40); cylinder(h = 20, r = 2, center = true, $fn = 40); }", PI * 21, 0.02);
is("square([3, 4]); linear_extrude(1) square(1);", 1);
is("rotate_extrude($fn = 200) translate([-1, 0]) square([3, 1]);", 4 * PI, 0.001);

// ---- what stops a script, and what doesn't ----
assert.throws(() => run("cube(1);\n\ncube(2)\ny = 1;"), /^ScadError: line 3: expected ';'/);
assert.throws(() => run("a = 1;\nb = [1, 2;"), /line 2: expected '\]'/);
assert.throws(() => run("module m() {\n cube(1);\n"), /line \d: a '\{' is never closed/);
assert.throws(() => run("/* oh\n"), /line 1: a \/\* comment is never closed/);
assert.throws(() => run("x = [for (i = 0; true; i = i + 1) i];"), /20 million steps/);
assert.throws(() => run("function f(x) = f(x + 1); echo(f(0));"), /20 million steps/);
assert.throws(() => run("function f(x) = 1 + f(x + 1); echo(f(0));"), /too deep/);
assert.throws(() => run("module m() m(); m();"), /too deep/);
assert.throws(() => run("for (i = [0:1e9]) x = i;"), /20 million steps/);
assert.throws(() => run('s = "x"; function f(s) = f(str(s, s)); echo(f(s));'), /20 million steps/);
assert.throws(() => run("sphere(10, $fn = 100000);"), /20 million steps|too many/);
assert.throws(() => run('cube(1);\nassert(false, "too small");'), /line 2: an assert failed: too small/);
{
  const m = run("use <missing.scad>\ncube(1);\nmissing_thing(3) cube(5);\ndifference() { import /* a file */ (\"base.stl\"); cube(1); }\nassert(missing_size > 0);\ny = missing_fn(2);");
  assert.equal(m.parts.length, 1);
  assert.deepEqual(m.skipped, {
    "use of missing.scad": 1,
    "use of unknown function missing_fn()": 1,
    "use of unknown module missing_thing()": 1,
    [`use of ${"import"}("base.stl")`]: 1,
    "failed assert": 1,
  });
}
assert.equal(run("// nothing\n").parts.length, 0);
assert.ok(scad.read!(new TextEncoder().encode("﻿cube(1);"), { booleans } as never).parts.length === 1);
assert.throws(() => scad.read!(new TextEncoder().encode("cube(1);")), /booleans/);

// ---- 200 booleans ----
{
  const t = performance.now();
  is("difference() { cube([200, 100, 5]); for (x = [0:19], y = [0:9]) translate([5 + 10 * x, 5 + 10 * y, -1]) cylinder(h = 7, r = 3, $fn = 32); }", 100000 - 200 * 5 * 16 * 9 * Math.sin(PI / 16), 1e-6);
  const holes = performance.now() - t;
  const u = performance.now();
  run("union() { for (i = [0:199]) translate([i * 3, 0, 0]) sphere(2, $fn = 24); }");
  const chain = performance.now() - u;
  const v = performance.now();
  run("difference() { cube([200, 10, 10]); " + Array.from({ length: 200 }, (_, i) => `translate([${i}, 2, 2]) cube([0.5, 6, 9]);`).join(" ") + " }");
  console.log(`200 holes ${holes.toFixed(0)} ms, 200 spheres united ${chain.toFixed(0)} ms, 200 cuts ${(performance.now() - v).toFixed(0)} ms`);
  assert.ok(holes < 5000);
}
console.log("scad: all checks passed");
