# Notes for agents working on Rodeo

## Commit messages: Conventional Commits

Every commit message starts `type(scope): summary` ([Conventional Commits](https://www.conventionalcommits.org)), so
versions follow from the history by semantic versioning. The nightly desktop release
(`.github/workflows/desktop-nightly.yml`, `desktop/scripts/release-version.mjs`) reads them: a `feat` bumps the minor
version, a breaking change the major (the minor while the version is 0.x), anything else the patch, and the `feat` and
`fix` summaries become the release notes as they are.

- Types: `feat` (something a user can now do or see), `fix` (a bug a user could hit, fixed), `perf`, `refactor`,
  `docs`, `test`, `build`, `ci`, `chore`, `style`, `revert`.
- Scope: the area or format, lowercase: `rhino`, `dwg`, `vwx`, `desktop`, `agents`, `render`, `ui`, `server`, `port`, …
- Summary: under about 72 characters, lowercase start, no full stop, written for the people who use Rodeo (it goes
  into the release notes). Detail goes in the body, after a blank line.
- A breaking change (a file older versions can't open, a removed setting or command, a changed package API): `!` after
  the type or scope, and a `BREAKING CHANGE: …` line in the body.
- The Rust port's work is `perf(port)` or `refactor(port)`, not `feat`: it changes no behaviour.
- `chore(release): desktop <version> [skip ci]` commits are the nightly workflow's. Don't bump the desktop version by
  hand; to release now, run Desktop nightly from the Actions tab.
- As before, a commit message never names or quotes a private sample.

Example: `fix(rhino): textures sit where Rhino puts them` with a body that says why.

## File formats: keep the format ledger up to date

[docs/formats/](docs/formats/README.md) is the ledger of how much of every CAD, BIM and 3D file format Rodeo understands, part by part (header, sections, records, entities, objects, fields) and version by version. The goal is every byte of every format, in every version, decoded and understood, and the ledger is how sessions hand that work on.

Whenever you work on a file format (a reader or writer, a new format or version, decoding records or fields, reverse-engineering bytes, an import or export fix), update that format's page in `docs/formats/` in the same commit:

- Change the status of every part you moved (✅ 🟡 🟠 ⬜, meanings in [docs/formats/README.md](docs/formats/README.md)), with the fields still unknown.
- **Log what you discover even when you don't work on it**: a record type you saw and skipped, a field that differs between versions, an unexplained flag, a version marker. Add it as a ⬜ or 🟠 line, or under Open questions, with what you saw and where, so a later session can pick it up.
- Keep the page's Versions table and Next list current.
- A format with no page gets one from [docs/formats/_template.md](docs/formats/_template.md) and leaves [docs/formats/backlog.md](docs/formats/backlog.md).
- Then run `node web/scripts/format-ledger.ts write` (it checks every page and rewrites the index).

Keep the other ledgers in step as before: `web/src/convert/versions.ts` → docs/VERSIONS.md (which versions open and save), `FORMAT.md` (Vectorworks byte notes), `docs/RODEO-FORMAT.md`.

A Stop hook (`.claude/hooks/format-ledger-reminder.mjs`) reminds you once when a branch changes format code but no ledger page.

## Work Like layouts: keep the Work Like ledger up to date

[docs/worklike/](docs/worklike/README.md) lists every default key and habit of each Work Like layout's application, from its
maker's own published list, and what the layout does with each. Whenever you change a layout's keys, menus, typed commands
or habits (`web/src/app/looks/`), update its page in the same commit and run `node web/scripts/worklike-ledger.ts write`.
`node web/scripts/worklike-check/keys.cjs <look>` (from `web/`, against a dev editor) presses a layout's keys and checks
them. A difference from the application in a layout's controls is a bug in the layout; something the application can do
that Rodeo can't do at all is a feature, built once for every layout.

## Format packages

Formats are moving one by one into packages others can use, in `web/packages/<name>` (`@rodeo.build/<name>`); [web/packages/README.md](web/packages/README.md) has the contract and the recipe for moving one. A package's code imports nothing from the editor, the DOM or Node; its versions live in its `src/info.ts` (not versions.ts). After changing one, run `npx tsx scripts/packages.ts check` from `web/` (and `write` when its versions changed).

The packages are being ported to Rust one at a time, each keeping its TypeScript: [web/packages/RUST.md](web/packages/RUST.md) has the layout, the porting rules (same values to the bit) and the checks. After changing a package's Rust, rebuild its `.wasm` (`npx tsx scripts/rust.ts build <name>`) in the same commit.

The port's work list is the port ledger, [docs/port/](docs/port/README.md): one page per section, a line per piece of
work, ticked when it runs in Rust with a check. A session porting anything takes a section there (its `Claimed by:` line),
follows [docs/port/HANDOFF.md](docs/port/HANDOFF.md), ticks the lines it finishes and runs
`node web/scripts/port-ledger.ts write` before committing.

This repository is public: never name, quote or describe a private sample file, its layers, text or client in the ledger or anywhere else; call it "a private sample".
