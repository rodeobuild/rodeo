# Rust port ledger

How much of Rodeo's TypeScript runs in Rust, section by section, and what is left. It is the work list for the port:
take a section, port its open lines, tick them, and the index below shows how far the whole port has come.

The aim is speed and memory on import, export, editing and the tools. The rule is **parity first**: port whole features
to Rust even where a piece comes out slower, write the slow spots down under the section's Weak points, and optimise
once a feature is ported whole. A piece is never reverted or held back for being slower.

How the code is laid out and the porting rules (same values to the bit, messages as codes, checks) are in
[web/packages/RUST.md](../../web/packages/RUST.md). The file formats' own ledger is [docs/formats/](../formats/README.md).

## Status marks

| Mark | Meaning |
|:-:|---|
| ✅ | **In Rust.** The item's pure work runs in a package's module, routed from the editor, with a `*Wasm.check.ts` comparing it to the TypeScript to the bit. What stays in the editor file is session, DOM or UI glue. |
| 🟡 | **Partly.** Some of the item's work runs in Rust and some is still TypeScript; the line names what is left. |
| 🟠 | **Rust not used.** A checked Rust copy exists, but the editor keeps the TypeScript (measured slower, or behind a size gate). |
| ⬜ | **Not started.** The work is still TypeScript. The line names the functions, how often they run and roughly how big they are. |
| ➖ | **Stays TypeScript.** Nothing worth porting: UI, DOM, canvas or THREE objects, words, a third-party engine, or a few sums. |

Each line reads:

```
- [ ] ⬜ **Wall crossings** — `web/src/app/tools/split.ts` — geom 26 (2603) — `web/packages/geom/src/toolHitsWasm.check.ts` — every pointer move; 40 lines
```

The parts after the name are the files, where it runs in Rust (package, module and ops, or —), its check (or —) and a
short note. Only ✅ lines are ticked (`[x]`), and a ✅ line names its check.

## Taking a section

1. Pick a section in the index with open lines and no one in **Claimed by**. Put your branch on its page's
   `Claimed by:` line and commit that first, so two sessions don't take the same section.
2. Give the session [HANDOFF.md](HANDOFF.md) and the section's page. The page's **Brief** says what to port first.
3. Port the open lines, best first. For each line you finish: change its mark, tick it, name its check and its module
   and ops. Each slow spot you measure goes under **Weak points** (what, TypeScript ms against module ms, why).
4. Run `node web/scripts/port-ledger.ts write`, which checks every page and rewrites the index, and commit the page with
   the code.
5. When the section has no open lines, set `Claimed by: —`.

**Unsurveyed** counts files under a section's paths that have real compute (many loops and maths) and that no line
names yet. Each needs a line, even a ➖ one, so the count of what is left is honest. List them with
`node web/scripts/port-ledger.ts unsurveyed <section>`.

This repository is public. Never name, quote or describe a private sample file, its layers, its text or its client;
call it "a private sample".

## Index

<!-- index:start -->
Written by `node web/scripts/port-ledger.ts write` from the pages; don't edit it by hand.

<<<<<<< HEAD
18 sections, 345 lines: 262 ✅, 0 🟡, 0 🟠, 0 ⬜, 83 ➖. **100% in Rust** (✅ of the lines that have work to port). **Unsurveyed**: 0 heavy files under a section with no line yet. **Weak points**: 132 (slower in Rust than the TypeScript, or not yet measured level; [OFFENDERS.md](OFFENDERS.md) ranks their causes).
=======
18 sections, 345 lines: 262 ✅, 0 🟡, 0 🟠, 0 ⬜, 83 ➖. **100% in Rust** (✅ of the lines that have work to port). **Unsurveyed**: 0 heavy files under a section with no line yet. **Weak points**: 126 (slower in Rust than the TypeScript, or not yet measured level; [OFFENDERS.md](OFFENDERS.md) ranks their causes).
>>>>>>> worktree-agent-a6e48d8b3b416c8bf

| Section | Lines | ✅ | 🟡 | 🟠 | ⬜ | ➖ | In Rust | Weak points | Unsurveyed | Claimed by |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| [Agents' drawing tools](agents.md) | 6 | 3 | 0 | 0 | 0 | 3 | 100% | 2 |  |  |
| [Building objects](building.md) | 23 | 20 | 0 | 0 | 0 | 3 | 100% | 7 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [CAD plug-ins (AutoLISP, SketchUp Ruby, Rhino Python)](cadplugins.md) | 11 | 9 | 0 | 0 | 0 | 2 | 100% | 5 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Editing commands and calculators](commands.md) | 49 | 40 | 0 | 0 | 0 | 9 | 100% | 20 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Dimensions and measuring](dims.md) | 7 | 5 | 0 | 0 | 0 | 2 | 100% | 2 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [File formats (readers and writers)](formats.md) | 13 | 12 | 0 | 0 | 0 | 1 | 100% | 13 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Imports, exports and conversion placement](import.md) | 17 | 9 | 0 | 0 | 0 | 8 | 100% | 6 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Timelapse, embeds, Photoshop, branches and plug-ins](media.md) | 12 | 9 | 0 | 0 | 0 | 3 | 100% | 4 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Python scripts](python.md) | 7 | 2 | 0 | 0 | 0 | 5 | 100% | 1 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Pixel editing (raster)](raster.md) | 13 | 12 | 0 | 0 | 0 | 1 | 100% | 8 |  | the raster lane (the integration session works web/src/app/raster and the raster package; ask before taking lines). Its lane has been idle since 2026-12-20 with two unpushed commits (raster/rust/src/colour.rs, mask.rs and select/ops.ts). The last five lines (Colour modes, Pixel selection tools, Scripted pixel steps, Retouch and heal, Perspective crop) are also taken by the filter team rasterG (2026-12-21, new files only: rust/src/mode.rs and the rest, modules 36 to 40) and by the port-ledger session 2026-12-21, while that lane was idle. |
| [Drawing, picking and the 3D view](redraw.md) | 15 | 11 | 0 | 0 | 0 | 4 | 100% | 9 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
<<<<<<< HEAD
| [Render, movies and pictures](render.md) | 14 | 11 | 0 | 0 | 0 | 3 | 100% | 5 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Site, terrain and site context](site.md) | 8 | 6 | 0 | 0 | 0 | 2 | 100% | 6 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Studies (sun, moon, tide, climate, ground)](studies.md) | 22 | 20 | 0 | 0 | 0 | 2 | 100% | 13 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
=======
| [Render, movies and pictures](render.md) | 14 | 11 | 0 | 0 | 0 | 3 | 100% | 6 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Site, terrain and site context](site.md) | 8 | 6 | 0 | 0 | 0 | 2 | 100% | 2 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Studies (sun, moon, tide, climate, ground)](studies.md) | 22 | 20 | 0 | 0 | 0 | 2 | 100% | 9 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
>>>>>>> worktree-agent-a6e48d8b3b416c8bf
| [Theatre and events](theatre.md) | 46 | 30 | 0 | 0 | 0 | 16 | 100% | 14 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [2D drawing tools](tools2d.md) | 53 | 47 | 0 | 0 | 0 | 6 | 100% | 12 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [3D modelling tools](tools3d.md) | 17 | 16 | 0 | 0 | 0 | 1 | 100% | 5 |  | — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass) |
| [Interface (stays TypeScript)](ui.md) | 12 | 0 | 0 | 0 | 0 | 12 | — |  |  |  |
<!-- index:end -->
