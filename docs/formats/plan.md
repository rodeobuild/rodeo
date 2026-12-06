# Chief Architect (.plan)

Chief Architect's home building plan, from Chief Architect, Inc. A `.plan` is the building model (walls, floors, roofs, cabinets, fixtures, the library objects they use); `.layout` is the sheet set that prints it, and `.calibz` is named in the survey's brief but was not found in any source checked. The format is closed, and its container and version marker are not known: no open reader, spec or sample was found. The program documents only its DWG and DXF export. Rodeo has no reader; a `.plan` is refused by name. Home Designer, Chief's sister program, uses the same extension (per search snippets) and has no open reader either.

| | |
|---|---|
| Kind | program |
| Extensions | `.plan`, `.layout`, `.calibz` (the last not verified) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#chief-architect-plan) has the import/export tick for every version |
| Byte notes | none yet; no open spec or layout note exists |
| Rodeo code | none yet (refused by name, as for any unknown extension: `web/src/convert/read.ts` `refuse`) |
| Checks | none |
| References | Chief Architect Viewer reference manual (official; does not describe the file layout). Chief Architect KB-00013 (DWG and DXF export only). No open reader or spec found: `gh` search for "chief architect" and "calibz" returned only unrelated repos. |
| Test files | none yet. Chief Architect's own sample plans would be the test set, if the owner allows them to be public; none has been used here |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Chief Architect X-series (2010s to 2026, `.plan`) | Not known. No sample inspected and no open source names one | Not known | ⬜ nothing read |
| Chief Architect 9 and earlier (`.pl1`) | Extension `.pl1`, per third-party extension sites; not verified. Said not to open in a new version without conversion | Not known | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, and no open source says how any of these parts is laid out, so every line is ⬜.

### Container and header

Code: none yet.

- [ ] ⬜ **File container** — X-series — Rodeo: — — not known; not verified whether it is a compound file, a ZIP, or a custom binary
- [ ] ⬜ **File signature and version marker** — X-series — Rodeo: — — not known; the marker that would tell X-series releases apart is not documented
- [ ] ⬜ **Header block (program version, units, file name)** — X-series — Rodeo: — — not known
- [ ] ⬜ **Thumbnail or preview image** — X-series — Rodeo: — — not known whether the file holds one

### Building model

Code: none yet.

- [ ] ⬜ **Plan and levels (stories)** — X-series — Rodeo: — — each story and its height and elevation; not decoded
- [ ] ⬜ **Walls (with their cuts and openings)** — X-series — Rodeo: — — wall geometry, thickness and openings; not decoded
- [ ] ⬜ **Floors, ceilings and roofs** — X-series — Rodeo: — — slab and roof outlines and pitches; not decoded
- [ ] ⬜ **Doors and windows** — X-series — Rodeo: — — placed library objects with their parameters; not decoded
- [ ] ⬜ **Cabinets, fixtures and appliances** — X-series — Rodeo: — — library objects placed in the plan; not decoded
- [ ] ⬜ **Stairs, railings and elevators** — X-series — Rodeo: — — not decoded
- [ ] ⬜ **Materials and finishes** — X-series — Rodeo: — — material assignments per surface; not decoded
- [ ] ⬜ **Labels, dimensions and annotations** — X-series — Rodeo: — — text and dimension objects; not decoded
- [ ] ⬜ **Library object references** — X-series — Rodeo: — — the object library a plan uses; not decoded

### Layout (`.layout`)

Code: none yet.

- [ ] ⬜ **Sheet set and sheet size** — X-series — Rodeo: — — sheets, their size and order; `.layout` is a separate file; not decoded
- [ ] ⬜ **Viewports on sheets** — X-series — Rodeo: — — views of a plan placed on a sheet and their scale; not decoded
- [ ] ⬜ **Title blocks and sheet text** — X-series — Rodeo: — — not decoded

### Other extensions

Code: none yet.

- [ ] ⬜ **`.calibz`** — not verified — Rodeo: — — named in the survey's brief, but no file or source found; treat as unconfirmed
- [ ] ⬜ **Home Designer `.plan`** — Home Designer, same extension — Rodeo: — — per search snippets only; not verified, no open reader

## Open questions

- Nothing about the container, signature or version marker is known from an open source. The first step is to see one real file's first bytes, from a public sample Chief Architect publishes, if any exists.
- Whether the `.calibz` extension exists as a real file type was not verified; the survey found it only in the brief.
- Whether Home Designer and Chief Architect `.plan` files share a layout is unknown (search snippets only).
- The `.pl1` extension for Chief Architect 9 and earlier is reported by third-party sites only; whether those files are readable at all is not known.

## Next

1. Find one public Chief Architect sample plan (from the program's own sample set or its help pages) and record the container, the signature bytes and any version string at the start of the file; that is the only way to move any line off ⬜.
2. Use the DWG and DXF export from Chief Architect (KB-00013) as the reference output: export a sample plan to DXF and compare the walls and labels it writes with the file's own structure once that structure is known.
3. Confirm whether `.calibz` exists by checking the program's own file dialogs or help pages before any reader work.
4. Write the read-only container check once the signature is known: report the file's version marker and refuse it with the version in the message, as the other closed formats do.
5. Map the building model (levels, walls, openings) from the sample against the DXF export, to give the first 🟡 lines.
