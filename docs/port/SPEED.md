# Speed runs

How long whole files take to open and save, run by run: the port's history in milliseconds and megabytes. A line in the
section pages says what one operation gained; this page says what a person converting a file feels.

`npx tsx scripts/flow-bench.ts` from `web/` runs it, `--log "what changed"` adds a run here, `--top 10` names the
functions the time goes to, and `--hash` writes the size and hash of every saved file (`TS=1` runs the TypeScript alone:
the files must come out the same, random ids apart). Each file opens and saves once in a fresh Node process, so start-up
and warm-up are in the numbers, as they are for someone converting one file. The samples are public ones, in
`~/Desktop/openvwx-scratch/version-samples` (or `SAMPLES=<folder>`). Runs on a busy machine are noisy: read a change of
under 20% as nothing.

`--wide` opens the biggest public sample of every extension, to find what is slow; `npx tsx scripts/edit-bench.ts` times
everyday edits and the heavier 3D commands on big drawings, with the reads the editor makes after each.
`npx tsx scripts/view-bench.ts` drives the editor itself in Chromium: open until drawn, hover, pan, zoom, selecting,
nudging and turning in 3D, in milliseconds of work a frame (`--top 10` profiles each).

Newest first.

<!-- runs -->

### 2026-12-22 18:23 UTC: vwx Snappy compares candidates in its table: 54 MB .vwx save 293 to 149 ms

18.5 s in all, highest peak 2,066 MB.

| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |
|---|---|---|--:|
| vwx plan, symbols | open 88 · vwx 156 · pdf 36 · dxf 50 · svg 12 | 62% / 32% / 5% / 0% | 646 |
| vwx 2018 plug-ins | open 125 · vwx 104 · pdf 22 · dxf 88 | 49% / 39% / 11% / 0% | 753 |
| vwx house, 3D | open 53 · vwx 61 · pdf 40 · dxf 51 · svg 45 · ifc 181 · glb 9 · skp 222 · obj 10 · fbx 11 · dae 11 | 34% / 55% / 12% / 0% | 523 |
| ifc4 house | open 1,028 · vwx 128 · pdf 197 · dxf 351 · glb 88 | 45% / 37% / 7% / 11% | 1,164 |
| ifc2x3 clinic | open 1,285 · vwx 72 · ifc 247 | 38% / 36% / 7% / 19% | 859 |
| dwg 2018 blocks | open 265 · vwx 16 · pdf 75 · dxf 91 | 32% / 57% / 11% / 0% | 523 |
| dxf 2018 blocks | open 319 · vwx 15 · dxf 110 | 38% / 53% / 9% / 0% | 481 |
| dgn v7 | open 241 · vwx 38 · pdf 110 | 9% / 79% / 12% / 0% | 478 |
| rhino wheel | open 1,033 · vwx 116 · glb 198 | 49% / 35% / 6% / 11% | 1,179 |
| rhino scene | open 653 · vwx 35 · 3dm 948 | 52% / 33% / 5% / 10% | 723 |
| sketchup theatre | open 369 · vwx 14 · skp 208 | 14% / 40% / 8% / 38% | 387 |
| revit house | open 960 · vwx 4 · pdf 26 | 75% / 16% / 4% / 5% | 717 |
| archicad 28 sample | open 265 · vwx 5 · pdf 35 | 28% / 66% / 5% / 1% | 346 |
| pdf pages | open 63 · vwx 1 | 47% / 46% / 7% / 0% | 241 |
| step part | open 1,970 · vwx 40 · step 279 | 80% / 7% / 1% / 12% | 923 |
| sweet home flat | open 2,066 · vwx 460 · glb 570 | 73% / 18% / 9% / 0% | 2,066 |
| gbxml office | open 275 · vwx 7 | 69% / 27% / 4% / 0% | 362 |
| ply scan | open 71 · vwx 14 · ply 12 | 46% / 49% / 5% / 0% | 282 |
| obj head | open 70 · vwx 8 · obj 41 · stl 4 · 3mf 38 | 36% / 60% / 4% / 0% | 270 |
| las survey | open 62 · vwx 13 · las 18 · ply 5 | 22% / 65% / 14% / 0% | 274 |
| e57 scan | open 174 · vwx 9 · las 19 | 74% / 22% / 5% / 0% | 363 |
| blender bike | open 263 · vwx 22 | 70% / 26% / 4% / 0% | 369 |
| max house | open 72 · vwx 13 · fbx 31 | 22% / 63% / 15% / 0% | 266 |
| usdz bike | open 460 · vwx 56 · usdz 212 | 73% / 21% / 6% / 0% | 628 |
| dwfx plans | open 148 · vwx 2 · pdf 22 | 49% / 36% / 15% / 0% | 425 |


### 2026-12-22 14:02 UTC: Rhino, EPS, EMF, STEP and SketchUp exports; Revit reads. The bench no longer counts Node's wait for background compiles (Rhino, STEP and IFC opens)

20.5 s in all, highest peak 2,137 MB.

| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |
|---|---|---|--:|
| vwx plan, symbols | open 95 · vwx 325 · pdf 40 · dxf 52 · svg 10 | 61% / 33% / 6% / 0% | 650 |
| vwx 2018 plug-ins | open 139 · vwx 111 · pdf 21 · dxf 89 | 48% / 40% / 12% / 0% | 757 |
| vwx house, 3D | open 58 · vwx 107 · pdf 42 · dxf 54 · svg 31 · ifc 186 · glb 7 · skp 240 · obj 11 · fbx 13 · dae 14 | 36% / 53% / 12% / 0% | 541 |
| ifc4 house | open 1,065 · vwx 136 · pdf 197 · dxf 372 · glb 123 | 46% / 37% / 7% / 9% | 1,173 |
| ifc2x3 clinic | open 1,550 · vwx 77 · ifc 267 | 34% / 30% / 7% / 29% | 848 |
| dwg 2018 blocks | open 289 · vwx 17 · pdf 81 · dxf 108 | 31% / 56% / 13% / 0% | 505 |
| dxf 2018 blocks | open 363 · vwx 18 · dxf 119 | 40% / 51% / 9% / 0% | 482 |
| dgn v7 | open 260 · vwx 43 · pdf 118 | 8% / 78% / 13% / 0% | 479 |
| rhino wheel | open 1,112 · vwx 131 · glb 220 | 47% / 34% / 7% / 11% | 1,190 |
| rhino scene | open 705 · vwx 39 · 3dm 1,030 | 51% / 33% / 5% / 11% | 734 |
| sketchup theatre | open 410 · vwx 15 · skp 258 | 11% / 38% / 14% / 38% | 435 |
| revit house | open 1,013 · vwx 5 · pdf 28 | 74% / 17% / 4% / 5% | 726 |
| archicad 28 sample | open 273 · vwx 5 · pdf 36 | 29% / 63% / 8% / 1% | 350 |
| pdf pages | open 68 · vwx 1 | 46% / 45% / 9% / 0% | 245 |
| step part | open 2,047 · vwx 44 · step 302 | 80% / 7% / 1% / 13% | 921 |
| sweet home flat | open 2,425 · vwx 570 · glb 616 | 72% / 18% / 10% / 0% | 2,137 |
| gbxml office | open 254 · vwx 7 | 70% / 27% / 3% / 0% | 363 |
| ply scan | open 75 · vwx 19 · ply 12 | 47% / 46% / 7% / 0% | 280 |
| obj head | open 66 · vwx 9 · obj 41 · stl 5 · 3mf 55 | 32% / 59% / 8% / 0% | 272 |
| las survey | open 59 · vwx 19 · las 19 · ply 5 | 20% / 68% / 12% / 0% | 280 |
| e57 scan | open 170 · vwx 15 · las 19 | 72% / 24% / 3% / 0% | 358 |
| blender bike | open 291 · vwx 24 | 70% / 25% / 4% / 0% | 412 |
| max house | open 71 · vwx 11 · fbx 31 | 25% / 67% / 8% / 0% | 268 |
| usdz bike | open 531 · vwx 56 · usdz 212 | 74% / 18% / 7% / 0% | 632 |
| dwfx plans | open 153 · vwx 3 · pdf 23 | 52% / 36% / 13% / 0% | 428 |


### 2026-12-22 03:47 UTC: big models walked a run at a time and kept after edits, Revit grids five times faster

23.9 s in all, highest peak 2,313 MB.

| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |
|---|---|---|--:|
| vwx plan, symbols | open 87 · vwx 296 · pdf 37 · dxf 51 · svg 8 | 63% / 31% / 6% / 0% | 668 |
| vwx 2018 plug-ins | open 130 · vwx 92 · pdf 26 · dxf 87 | 45% / 46% / 9% / 0% | 772 |
| vwx house, 3D | open 57 · vwx 95 · pdf 40 · dxf 51 · svg 28 · ifc 175 · glb 29 · skp 225 · obj 9 · fbx 11 · dae 17 | 34% / 54% / 12% / 0% | 558 |
| ifc4 house | open 1,068 · vwx 132 · pdf 197 · dxf 470 · glb 130 | 39% / 43% / 8% / 9% | 1,355 |
| ifc2x3 clinic | open 1,461 · vwx 77 · ifc 316 | 36% / 29% / 7% / 28% | 861 |
| dwg 2018 blocks | open 277 · vwx 17 · pdf 89 · dxf 97 | 33% / 57% / 10% / 0% | 515 |
| dxf 2018 blocks | open 357 · vwx 17 · dxf 103 | 42% / 50% / 8% / 0% | 473 |
| dgn v7 | open 275 · vwx 40 · pdf 110 | 8% / 74% / 18% / 0% | 480 |
| rhino wheel | open 1,782 · vwx 110 · glb 281 | 39% / 39% / 14% / 8% | 1,211 |
| rhino scene | open 685 · vwx 35 · 3dm 1,047 | 50% / 34% / 5% / 11% | 716 |
| sketchup theatre | open 374 · vwx 14 · skp 257 | 14% / 38% / 7% / 40% | 424 |
| revit house | open 981 · vwx 5 · pdf 27 | 73% / 18% / 3% / 6% | 716 |
| archicad 28 sample | open 264 · vwx 6 · pdf 34 | 29% / 66% / 4% / 1% | 345 |
| pdf pages | open 66 · vwx 1 | 52% / 43% / 5% / 0% | 240 |
| step part | open 2,034 · vwx 40 · step 361 | 78% / 9% / 1% / 12% | 1,125 |
| sweet home flat | open 4,425 · vwx 492 · glb 891 | 78% / 16% / 7% / 0% | 2,313 |
| gbxml office | open 249 · vwx 6 | 69% / 27% / 4% / 0% | 358 |
| ply scan | open 75 · vwx 17 · ply 11 | 47% / 49% / 4% / 0% | 278 |
| obj head | open 80 · vwx 10 · obj 56 · stl 3 · 3mf 50 | 42% / 51% / 7% / 0% | 268 |
| las survey | open 62 · vwx 18 · las 18 · ply 5 | 22% / 73% / 5% / 0% | 274 |
| e57 scan | open 165 · vwx 14 · las 18 | 75% / 22% / 3% / 0% | 361 |
| blender bike | open 276 · vwx 22 | 72% / 25% / 2% / 0% | 408 |
| max house | open 72 · vwx 11 · fbx 45 | 24% / 68% / 8% / 0% | 271 |
| usdz bike | open 1,204 · vwx 53 · usdz 231 | 88% / 9% / 3% / 0% | 877 |
| dwfx plans | open 149 · vwx 3 · pdf 22 | 51% / 38% / 11% / 0% | 423 |


### 2026-12-22 03:18 UTC: Rhino, DGN and DXF passes, a reader's memory given back before placing, the records' index a Map

25.6 s in all, highest peak 2,270 MB.

| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |
|---|---|---|--:|
| vwx plan, symbols | open 87 · vwx 312 · pdf 38 · dxf 50 · svg 9 | 64% / 32% / 4% / 0% | 645 |
| vwx 2018 plug-ins | open 138 · vwx 113 · pdf 28 · dxf 92 | 42% / 47% / 11% / 0% | 773 |
| vwx house, 3D | open 66 · vwx 100 · pdf 41 · dxf 53 · svg 30 · ifc 174 · glb 31 · skp 224 · obj 9 · fbx 11 · dae 10 | 31% / 54% / 15% / 0% | 553 |
| ifc4 house | open 1,075 · vwx 130 · pdf 196 · dxf 476 · glb 167 | 39% / 43% / 9% / 8% | 1,344 |
| ifc2x3 clinic | open 1,586 · vwx 83 · ifc 339 | 34% / 31% / 9% / 26% | 877 |
| dwg 2018 blocks | open 291 · vwx 21 · pdf 98 · dxf 171 | 31% / 58% / 11% / 0% | 519 |
| dxf 2018 blocks | open 428 · vwx 20 · dxf 110 | 34% / 52% / 15% / 0% | 474 |
| dgn v7 | open 304 · vwx 45 · pdf 114 | 7% / 73% / 19% / 0% | 479 |
| rhino wheel | open 1,933 · vwx 115 · glb 328 | 38% / 37% / 15% / 9% | 1,199 |
| rhino scene | open 710 · vwx 37 · 3dm 1,097 | 49% / 34% / 7% / 11% | 725 |
| sketchup theatre | open 368 · vwx 14 · skp 260 | 12% / 39% / 9% / 40% | 421 |
| revit house | open 999 · vwx 5 · pdf 27 | 72% / 19% / 4% / 5% | 731 |
| archicad 28 sample | open 262 · vwx 6 · pdf 34 | 30% / 66% / 4% / 1% | 348 |
| pdf pages | open 70 · vwx 1 | 51% / 43% / 5% / 0% | 241 |
| step part | open 2,048 · vwx 40 · step 365 | 79% / 9% / 1% / 12% | 1,123 |
| sweet home flat | open 4,426 · vwx 504 · glb 1,613 | 78% / 16% / 7% / 0% | 2,270 |
| gbxml office | open 328 · vwx 7 | 73% / 23% / 4% / 0% | 362 |
| ply scan | open 81 · vwx 19 · ply 12 | 49% / 46% / 5% / 0% | 283 |
| obj head | open 83 · vwx 10 · obj 47 · stl 4 · 3mf 58 | 41% / 50% / 9% / 0% | 269 |
| las survey | open 62 · vwx 18 · las 18 · ply 6 | 21% / 68% / 12% / 0% | 278 |
| e57 scan | open 168 · vwx 14 · las 18 | 73% / 23% / 4% / 0% | 358 |
| blender bike | open 284 · vwx 23 | 71% / 26% / 3% / 0% | 408 |
| max house | open 77 · vwx 11 · fbx 51 | 23% / 67% / 10% / 0% | 267 |
| usdz bike | open 1,235 · vwx 56 · usdz 240 | 87% / 9% / 4% / 0% | 870 |
| dwfx plans | open 162 · vwx 3 · pdf 21 | 48% / 35% / 17% / 0% | 422 |


### 2026-12-22 02:13 UTC: the converter, chat viewer, CLI and MCP start the Rust modules

28.1 s in all, highest peak 2,904 MB.

| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |
|---|---|---|--:|
| vwx plan, symbols | open 93 · vwx 299 · pdf 28 · dxf 57 · svg 10 | 65% / 32% / 3% / 0% | 667 |
| vwx 2018 plug-ins | open 148 · vwx 118 · pdf 27 · dxf 120 | 43% / 48% / 9% / 0% | 794 |
| vwx house, 3D | open 64 · vwx 99 · pdf 36 · dxf 81 · svg 20 · ifc 171 · glb 36 · skp 229 · obj 10 · fbx 10 · dae 12 | 32% / 56% / 12% / 0% | 535 |
| ifc4 house | open 1,260 · vwx 138 · pdf 192 · dxf 416 · glb 34 | 32% / 51% / 9% / 7% | 1,411 |
| ifc2x3 clinic | open 1,621 · vwx 80 · ifc 428 | 30% / 36% / 7% / 27% | 861 |
| dwg 2018 blocks | open 277 · vwx 18 · pdf 94 · dxf 196 | 32% / 58% / 10% / 0% | 513 |
| dxf 2018 blocks | open 520 · vwx 17 · dxf 203 | 1% / 80% / 19% / 0% | 550 |
| dgn v7 | open 299 · vwx 45 · pdf 100 | 1% / 84% / 14% / 0% | 450 |
| rhino wheel | open 2,427 · vwx 120 · glb 444 | 21% / 53% / 20% / 6% | 1,411 |
| rhino scene | open 842 · vwx 35 · 3dm 1,211 | 35% / 49% / 10% / 7% | 721 |
| sketchup theatre | open 400 · vwx 15 · skp 272 | 9% / 44% / 8% / 39% | 400 |
| revit house | open 1,014 · vwx 8 · pdf 25 | 67% / 24% / 3% / 5% | 741 |
| archicad 28 sample | open 276 · vwx 4 · pdf 34 | 27% / 68% / 4% / 1% | 340 |
| pdf pages | open 66 · vwx 1 | 49% / 46% / 6% / 0% | 237 |
| step part | open 2,109 · vwx 44 · step 371 | 77% / 11% / 2% / 10% | 933 |
| sweet home flat | open 5,398 · vwx 547 · glb 1,544 | 63% / 26% / 11% / 0% | 2,904 |
| gbxml office | open 265 · vwx 7 | 66% / 30% / 4% / 0% | 350 |
| ply scan | open 72 · vwx 17 · ply 19 | 50% / 46% / 3% / 0% | 269 |
| obj head | open 95 · vwx 9 · obj 51 · stl 5 · 3mf 53 | 32% / 64% / 4% / 0% | 265 |
| las survey | open 58 · vwx 18 · las 32 · ply 18 | 22% / 72% / 5% / 0% | 269 |
| e57 scan | open 167 · vwx 14 · las 29 | 74% / 21% / 5% / 0% | 350 |
| blender bike | open 317 · vwx 24 | 61% / 35% / 3% / 1% | 420 |
| max house | open 84 · vwx 14 · fbx 55 | 16% / 78% / 6% / 0% | 270 |
| usdz bike | open 1,340 · vwx 62 · usdz 291 | 81% / 14% / 5% / 0% | 1,131 |
| dwfx plans | open 154 · vwx 3 · pdf 22 | 51% / 34% / 15% / 0% | 413 |


### 2026-12-22 00:30 UTC: before, the converter ran TypeScript nearly everywhere

31.9 s in all, highest peak 3,452 MB. (One flow of this run, a Cinema 4D file, has since been dropped.)

| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |
|---|---|---|--:|
| vwx plan, symbols | open 91 · vwx 594 · pdf 33 · dxf 92 · svg 12 | 0% / 98% / 2% / 0% | 556 |
| vwx 2018 plug-ins | open 183 · vwx 198 · pdf 99 · dxf 69 | 0% / 83% / 17% / 0% | 548 |
| vwx house, 3D | open 53 · vwx 186 · pdf 61 · dxf 108 · svg 23 · ifc 180 · glb 6 · skp 290 · obj 10 · fbx 11 · dae 14 | 0% / 95% / 5% / 0% | 477 |
| ifc4 house | open 1,222 · vwx 266 · pdf 432 · dxf 921 · glb 46 | 31% / 52% / 9% / 7% | 1,507 |
| ifc2x3 clinic | open 1,549 · vwx 145 · ifc 418 | 31% / 37% / 6% / 26% | 823 |
| dwg 2018 blocks | open 284 · vwx 27 · pdf 185 · dxf 91 | 28% / 63% / 9% / 0% | 463 |
| dxf 2018 blocks | open 503 · vwx 26 · dxf 151 | 0% / 83% / 17% / 0% | 580 |
| dgn v7 | open 272 · vwx 65 · pdf 227 | 0% / 91% / 9% / 0% | 427 |
| rhino wheel | open 2,397 · vwx 253 · glb 543 | 21% / 53% / 20% / 6% | 1,347 |
| rhino scene | open 827 · vwx 68 · 3dm 1,252 | 33% / 48% / 10% / 8% | 710 |
| sketchup theatre | open 420 · vwx 24 · skp 553 | 0% / 55% / 10% / 35% | 415 |
| revit house | open 1,032 · vwx 8 · pdf 37 | 67% / 25% / 4% / 4% | 717 |
| archicad 28 sample | open 278 · vwx 8 · pdf 69 | 22% / 72% / 5% / 1% | 326 |
| pdf pages | open 67 · vwx 1 | 32% / 63% / 5% / 0% | 230 |
| step part | open 2,244 · vwx 90 · step 439 | 66% / 22% / 2% / 11% | 914 |
| sweet home flat | open 5,424 · vwx 1,187 · glb 2,309 | 63% / 28% / 9% / 0% | 3,452 |
| gbxml office | open 265 · vwx 12 | 59% / 38% / 3% / 0% | 339 |
| ply scan | open 73 · vwx 32 · ply 19 | 33% / 64% / 3% / 0% | 254 |
| obj head | open 91 · vwx 16 · obj 78 · stl 4 · 3mf 55 | 21% / 75% / 4% / 0% | 244 |
| las survey | open 71 · vwx 35 · las 33 · ply 19 | 0% / 98% / 2% / 0% | 233 |
| e57 scan | open 164 · vwx 31 · las 30 | 62% / 36% / 2% / 0% | 325 |
| blender bike | open 323 · vwx 41 | 55% / 42% / 3% / 0% | 392 |
| max house | open 90 · vwx 18 · fbx 75 | 9% / 83% / 8% / 0% | 248 |
| usdz bike | open 1,322 · vwx 126 · usda failed | 80% / 17% / 4% / 0% | 1,022 |
| dwfx plans | open 153 · vwx 5 · pdf 29 | 42% / 45% / 13% / 0% | 389 |
