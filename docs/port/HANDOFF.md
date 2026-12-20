# Taking a section of the Rust port

You are porting one section of Rodeo's TypeScript to Rust. Its page in [docs/port/](README.md) lists every item, its
status and what to port first (**Brief**). Port the open lines, tick them, and leave the page true.

The rule is **parity first**: port whole features, even where a piece comes out slower than the TypeScript. Never
revert or gate a port for being slower; write the slow spot under the page's **Weak points** and keep going. Optimising
comes after the section is ported whole. Don't stop after the first small item: work down the list while you have room.

## Where you work

- Your own git worktree on your own branch, made from the branch the lead names (or `main`). Work and commit only there.
  Never touch another worktree, never push or merge unless the lead says so.
- First commit: your branch on the page's `Claimed by:` line.
- Shell commands need Node 22: `export PATH=$HOME/.nvm/versions/node/v22.19.0/bin:$PATH` first.
- Check `df -h /` before a big build; stop and report under 20 GB free.

## Read first

- [web/packages/RUST.md](../../web/packages/RUST.md): the layout, the porting rules, the checks.
- [web/packages/README.md](../../web/packages/README.md): the package contract (a package imports nothing from the
  editor, the DOM or Node).
- `CLAUDE.md` at the repository root.
- A port already done in the same package, to copy its pattern: the TypeScript export calls `wasm.call(op, args)` and
  runs its `...Ts` body when it gets `NO_WASM`; a `*Wasm.check.ts` compares the two to the bit on made-up input and
  public samples; a check-only `*Main.ref.ts` keeps main's code frozen to compare against.

## Porting

- Move the pure work out of the editor file into a package (`web/packages/<name>/src`), keeping the TypeScript body as
  the `...Ts` fallback, and write the Rust in that package's crate. The editor file keeps session, DOM, words and UI,
  and calls the package. Words go across as codes the TypeScript turns back into the same text.
- Same values to the bit: the same order of operations, `js::` helpers from `rodeo_format::js` for Math functions, the
  same messages word for word.
- Typed arrays across the boundary, one call per gesture step, redraw or file where you can (batch forms for loops).
- Pick module and op numbers that are free: grep the crate's dispatcher in `rust/src/lib.rs` first. Write the numbers
  you took on the page line, so the next session sees them.
- Never edit a check just to make it pass, never loosen a tolerance. Never run `cargo test` or `cargo fmt`.

## Building and checking (from `web/`)

- After changing a crate: `npx tsx scripts/rust.ts build <package>`, and commit the `.wasm` and `rust/built.json` with
  the Rust. `npx tsx scripts/rust.ts check` names any other module that embeds it and needs a rebuild.
- Before each commit: `npx tsc --noEmit -p .`, `npx tsc --noEmit -p packages/tsconfig.json`,
  `npx tsx scripts/packages.ts check`, `npx tsx scripts/rust.ts check`, and the checks of what you changed.
- Run each check with a time limit: `perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx <file>`. A check
  stuck at full CPU with flat memory is an endless loop on a made-up input: bound the loop in both bodies the same way.
- Time each item, TypeScript against module, and put slower ones under **Weak points**.

## Ledgers and commits

- Update the section's page line by line as items land, then `node web/scripts/port-ledger.ts write`.
- A reader or writer change also updates its page in `docs/formats/` (`node web/scripts/format-ledger.ts write`).
- Commit each working item: what changed, check results (comparisons, differences).
- Before each commit, `git grep -iF -f <repo>/samples/private-strings.txt -- . ':!*.wasm'` must print nothing but the
  known hash match in `web/packages/psd/rust/built.json`. Never open, use or describe a private sample.

## Report

Branch and commits; the lines you moved; checks with comparison and difference counts; timings; what is left, and why.
