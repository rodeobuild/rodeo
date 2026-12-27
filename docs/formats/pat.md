# AutoCAD patterns (.pat, .lin)

AutoCAD's hatch pattern files (.pat) and line type files (.lin), which Revit, BricsCAD and most other CAD programs read too. Both are plain text: a `*NAME, description` line, then the pattern's numbers. The format is described in AutoCAD's help; there is no specification.

| | |
|---|---|
| Kind | library |
| Extensions | `.pat`, `.lin` |
| Versions | none: the files carry no version |
| Byte notes | below |
| Rodeo code | read `web/src/app/patternFile.ts`, listed in Import Resources by `web/src/app/resourceImport.ts`; not written |
| Checks | `web/src/app/patternFile.check.ts` |
| References | AutoCAD help, "About Hatch Pattern Definitions" and "About Custom Linetypes"; [HakanSeven12/OpenCADStudio](https://github.com/HakanSeven12/OpenCADStudio) `assets/patterns`, `assets/linetypes` (GPL-3.0, read only) |
| Test files | none committed; read against OpenCADStudio's 107 hatches and 58 line types |
| Last swept | 2026-12-27 against `c6de81683` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| all | none | — | 🟡 plain patterns read; line types with text or shapes along them aren't |

## Ledger

### Both files

Code: `web/src/app/patternFile.ts`

- [x] ✅ **Name line** — all — Rodeo: reads — `*NAME, description`; the description isn't kept, as a Rodeo hatch has none
- [x] ✅ **Comments** — all — Rodeo: reads — from `;` to the line's end
- [x] ✅ **Text encoding** — all — Rodeo: reads — UTF-8, UTF-16 with its mark, else windows-1252
- [ ] 🟡 **Unit** — all — Rodeo: reads — only Revit's `;%UNITS=MM` or `INCH` says it; otherwise guessed from the sizes (the inch files' are 25.4 times smaller), and the user can change it. `ACAD_ISO…` patterns are in millimetres in the inch files too

### Hatches (.pat)

- [x] ✅ **Line families** — all — Rodeo: reads — `angle, x, y, along, across, dash…`: the step to the next line is along and across the line's own direction, not in x and y
- [x] ✅ **Dashes** — all — Rodeo: reads — positive a dash, negative a gap, 0 a dot (drawn as 1/50 of the repeat, as in a DXF hatch); each dash becomes a hatch line of its own
- [x] ✅ **Revit's pattern type** — Revit — Rodeo: reads — `;%TYPE=MODEL` is sized in the world, `DRAFTING` on the page; AutoCAD's `AR-…` are taken as world sized
- [ ] ⬜ **`SOLID`** — all — Rodeo: — — left out: it is a plain fill, though its line says otherwise

### Line types (.lin)

- [x] ✅ **Dashes** — all — Rodeo: reads — `A,` then the lengths, as above; at most 5 dashes in a repeat, which is what a Vectorworks line type holds
- [ ] ⬜ **Text and shapes** — all — Rodeo: — — `["GAS",STANDARD,S=.1,R=0.0,X=-0.1,Y=-.05]` and `[ZIG,ltypeshp.shx,S=.2]`: listed as "Can't import"

## Open questions

- Whether any program writes an alignment letter other than `A` in a .lin.

## Next

1. Line types with text or shapes along them, once Rodeo can make one.
2. Writing a drawing's hatches and simple line types to .pat and .lin.
