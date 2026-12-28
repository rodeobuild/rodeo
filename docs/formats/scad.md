# OpenSCAD (.scad)

The script language of OpenSCAD, the programmers' solid modeller: a plain UTF-8 text of assignments, modules and functions that build solids by combining primitives. Published (the user manual); it has no version marker, header or saved geometry, so reading a file means running it.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.scad` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#openscad-scad) has the import/export tick |
| Byte notes | none: text |
| Rodeo code | the package `@rodeo.build/scad` ([web/packages/scad](../../web/packages/scad)): `lexer.ts`, `parser.ts`, `eval.ts`, `solid.ts`, `flat.ts`; the booleans are handed in (`web/src/app/scadBooleans.ts`) |
| Checks | `web/packages/scad/src/scad.check.ts` |
| References | the OpenSCAD user manual; SketchCraft's `core/src/scad` (MIT), which the package follows. OpenSCAD's own source is GPL and was not read |
| Test files | SketchCraft's test scripts (in the check) |
| Last swept | 2026-12-28 against `3233ddbb4` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 2021.01 language | none | function literals, `each`, C-style `for` in comprehensions, `is_function` | 🟡 see below |

## Ledger

### Syntax

Code: `web/packages/scad/src/parser.ts`

- [x] ✅ **Statements** — all — Rodeo: reads — assignments, modules, functions, `if`/`else`, `for`, `intersection_for`, `let`, blocks, the `* ! # %` modifiers
- [x] ✅ **Expressions** — all — Rodeo: reads — numbers, strings with escapes, vectors, ranges, comprehensions, function literals, `let`/`echo`/`assert` in expressions, `^`, `.x .y .z`
- [ ] 🟡 **include and use** — all — Rodeo: — — left out and named: one file is read

### Language

Code: `web/packages/scad/src/eval.ts`, `values.ts`

- [x] ✅ **Variables and $ variables** — all — Rodeo: reads — last assignment wins; `$` variables pass down the calls; `$preview` is false
- [ ] 🟡 **Modules and functions** — all — Rodeo: reads — `children()`, `$children`, recursion (limited in depth and steps); `parent_module` and `$parent_modules` not there
- [ ] 🟡 **Built-in functions** — all — Rodeo: reads — maths, strings, vectors and matrices, `search`, `lookup`, `is_*`, `version`; `rands` gives its own numbers, not OpenSCAD's; `textmetrics` and `fontmetrics` not there

### Geometry

Code: `web/packages/scad/src/solid.ts`, `flat.ts`

- [ ] 🟡 **3D primitives** — all — Rodeo: reads — `cube`, `sphere`, `cylinder`, `polyhedron`; a sphere has a pole at each end, which may differ facet for facet from OpenSCAD's
- [ ] 🟡 **2D primitives** — all — Rodeo: reads — `square`, `circle`, `polygon` with `paths`; `text` left out
- [x] ✅ **Transforms** — all — Rodeo: reads — `translate`, `rotate`, `scale`, `mirror`, `multmatrix`, `resize`, `color` (names, `#hex`, vectors)
- [ ] 🟡 **Booleans and hull** — all — Rodeo: reads — `union`, `difference`, `intersection`, `hull`; `minkowski` of convex shapes only (a hollow one is left as it is and counted)
- [ ] 🟡 **Extrusions** — all — Rodeo: reads — `linear_extrude` (`twist`, `scale`, `slices`, `center`), `rotate_extrude` (`angle`); `v` and `start` not read; a twisted wall's subdivision is Rodeo's own
- [x] ✅ **offset and projection** — all — Rodeo: reads — `r`, `delta`, `chamfer`; `cut` true and false
- [ ] ⬜ **import and surface** — all — Rodeo: — — need another file; left out and named
- [ ] ⬜ **roof** — development builds — Rodeo: — — counted as an unknown module

## Open questions

- Not compared against OpenSCAD's own output: facet layouts (sphere, twisted extrusions), `chamfer`'s cut line and `str()` of very large numbers may differ.
- A union of hundreds of overlapping curved solids is slow (200 spheres of `$fn = 24` in a row: about 10 s), from the boolean's BSP trees.

## Next

1. `text()`, from a bundled font (2D primitives).
2. `include`, `use` and `import` from files picked or dropped with the script.
3. `minkowski` of hollow shapes (split into convex pieces).
