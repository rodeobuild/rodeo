# Contributing to Rodeo

Thanks for helping. Rodeo is a free CAD editor built in the open, and
contributions of any size are welcome: a bug report, a clearer paragraph in
the guide, a fix, a new import format. You don't need to ask before starting
on something small.

## The short version

1. **Pick something.** A bug you've hit, an issue labelled
   [good first issue](https://github.com/rodeobuild/rodeo/labels/good%20first%20issue)
   or [help wanted](https://github.com/rodeobuild/rodeo/labels/help%20wanted),
   or a feature still open in [PARITY.md](PARITY.md). For anything large,
   open an issue first so we can agree on the approach before you spend time
   on it.
2. **Fork and branch.** Fork the repository, make a branch, and run the
   editor locally ([Getting started](#getting-started) below).
3. **Make one change.** One fix or feature per pull request, small enough to
   read in one sitting.
4. **Check it.** `cd web && npm run build` passes, and so do the checks for
   the code you touched ([Checks](#checks)).
5. **Open a pull request.** Say what it changes and how you tested it. The
   template asks for both.

Be kind and assume good faith, in issues, reviews and pull requests alike.

## How pull requests are reviewed

Every pull request gets a review from Claude, an AI model, soon after it's
opened. It reads the whole change and looks for:

- bugs, and things that worked before and now don't
- changes the description doesn't mention
- a build that fails, or code with no check where one is needed
- drawings or text from drawings you don't own
  ([see below](#drawings-you-dont-own)), secrets, or tracking
- new dependencies without a reason, or with a licence the AGPL can't take
- copyleft code or dependencies in a format package that is MIT OR Apache-2.0
- code that doesn't read like the code around it

Fix what it finds and push again, or reply to the comment if you think it's
wrong. It can be. A maintainer then reads the pull request and merges it,
asks for changes, or closes it with a reason. The AI review never merges
anything on its own.

You're welcome to use AI tools to write your change. You're responsible for
it all the same: read it, run it, and be ready to explain any line of it.

## Good first contributions

- **Bug reports.** A file that opens wrong, a tool that misbehaves. Say what
  you did, what you expected and what happened instead.
- **The user guide.** Pages in [docs/guide/](docs/guide/README.md) that are
  unclear, missing a command, or out of date.
- **File versions.** [docs/VERSIONS.md](docs/VERSIONS.md) lists every version
  of every format (each Vectorworks year, each AutoCAD release, each IFC
  schema) and whether Rodeo imports and exports it. Pick an unticked row; the
  page says where test files are and how to check an export without owning
  the program.
- **Missing features.** [PARITY.md](PARITY.md) lists every Vectorworks
  feature and whether Rodeo has it yet.
- **Plug-ins from other programs.** Rodeo runs AutoCAD LISP programs,
  SketchUp extensions and Rhino scripts. [docs/plugins/](docs/plugins/README.md)
  lists every call those programs give a plug-in and whether Rodeo has it:
  pick an open row, add the call and a check, and tick it.
- **Format findings.** Something you've learned about the `.vwx` format goes
  in [FORMAT.md](FORMAT.md), with how sure you are.
- **Translations.** Better wording, the text a language doesn't cover yet,
  or a new language: see [Translating Rodeo](#translating-rodeo).

## Getting started

You need Node 22.18 or later. Python 3 is needed only for the Python tool in
`openvwx/`.

```bash
cd web
npm install
npm run dev        # the editor at http://localhost:5173
npm run build      # typecheck and bundle into web/dist
```

The editor runs without the server. To work on accounts, cloud drawings or
collaboration, run the server too (Vite proxies `/api` to it):

```bash
cd server
npm install
DATA_DIR=./data PUBLIC_URL=http://localhost:8080 npm start
```

Without `SMTP_URL`, sign-in links are printed to the server's log.
[docs/PLATFORM.md](docs/PLATFORM.md) lists every endpoint and variable.

## Checks

There is no single test runner. Checks sit next to the code they cover, and
each one says at its top how to run it.

- `cd web && npm run build` must pass: it typechecks the whole editor.
- Editor checks are `*.check.ts` files, run from `web/` with
  `npx tsx src/<path>.check.ts`. Some need a drawing: pass the path to a
  `.vwx` file, or put one at `samples/sample.vwx`.
- Format packages (`web/packages/`, see [its README](web/packages/README.md))
  have their checks in `src/`, run from `web/` with
  `npx tsx packages/<name>/src/<name>.check.ts`. `npx tsx scripts/packages.ts check`
  keeps the packages' rules (no editor, DOM or Node imports, the shared
  contract, the versions tables), `write` rewrites their README tables, and
  `try` installs them in an empty project and uses them there.
- Server tests are `server/scripts/*-test.ts`, run from `server/` with
  `node scripts/<name>-test.ts`. Each starts a real server on a loopback port
  with its own data folder.
- Python: `python3 -m unittest discover -s tests` from the repository root.
- Plug-in hosts: the AutoLISP checks are `web/src/features/cadplugins/lisp/**/*.check.ts`,
  the SketchUp (Ruby) ones `web/src/features/cadplugins/ruby/*.check.ts` (the first
  run fetches the Ruby build, 31 MB, into `node_modules/.cache`), and the Rhino
  ones `web/src/features/python/rhino/*.check.ts` (they need `python3`).

Run the checks for the code you change, and add one when you fix a bug or
learn something new about a format.

## Drawings you don't own

Real drawings hold other people's work: client names, addresses, phone
numbers. **Never commit a drawing, or any name, text or bytes taken from one,
unless you made it yourself and are happy for it to be public.** `samples/`
and `*.vwx` are git-ignored for this reason. When a fix needs a file to show
the problem, describe the bytes in the issue, or build a small file yourself
(File > New makes one) and attach that.

## Where things are written down

- Format findings go in [FORMAT.md](FORMAT.md), with how sure we are
  (confirmed, likely, guess) and what confirmed it.
- Feature progress against Vectorworks goes in [PARITY.md](PARITY.md).
- Which versions of a format are read and written goes in
  `web/src/convert/versions.ts`, or, for a format with its own package, in
  that package's `src/info.ts`; `npx tsx scripts/versions.ts write` (in
  `web/`) writes [docs/VERSIONS.md](docs/VERSIONS.md) from them.
- What other programs' plug-ins can use, and what Rodeo runs of it, goes in
  [docs/plugins/](docs/plugins/README.md): tick the row when a call lands,
  and run `npx tsx scripts/plugin-ledger.ts` from `web/` to refresh the lists
  of calls, which are written from the code.
- The [user guide](docs/guide/README.md) describes what the editor does, for
  people using it, one page per area. When behaviour changes, update the
  section for that command or tool, or add one where it belongs, following
  the page's format: a `###` per command, menu paths in bold as
  **File › Import › Import DXF…**, shortcuts as `<kbd>⇧⌘J</kbd>`, short
  paragraphs, and what it can't do yet under **Limits:**. Don't add user
  documentation to the README.
- A change people will notice also gets an entry in
  `web/src/features/news/releases.ts`, which feeds What's New.
- How the interface looks and behaves is in [docs/DESIGN.md](docs/DESIGN.md):
  the tokens (`web/src/tokens.css`) and the rules any change to Rodeo's own
  interface follows (colours from tokens, nothing under 11 px, visible
  focus, motion that stops under Reduce Motion). A Work Like layout copies
  another app on purpose and is outside those rules.

## Translating Rodeo

The source keeps its text in English, and `web/src/app/i18n.ts` translates the
page as it shows. Each language is one JSON file in `web/src/i18n/`, mapping
the English to the language:

```json
{
  "Open file…": "打开文件…",
  "{0} objects selected": "已选择 {0} 个对象",
  "Menu › Window": "窗口"
}
```

- `{0}`, `{1}`… stand for text filled in as Rodeo runs (a number, a name);
  keep each one, in whatever order reads well.
- A key like `Menu › Window` is for an English word with two meanings: the
  menu called Window, against the plain `"Window"` (the window tool).
- A key like `Bitmap › Levels` is the word inside the picture tools (their
  dialogs, palettes and options, marked `data-i18n-sense="Bitmap"`): Photoshop's
  Levels, against the plain `"Levels"` (a building's storeys). Add one only
  where the plain word is wrong there.
- Text starting with a number (`90° Clockwise`) isn't listed as missing: add it
  by hand.
- Text a person wrote (names, worksheet cells, chat) is never translated:
  mark its element `translate="no"` when you add one.

To see what a language is missing, from `web/`:

```sh
npx tsx scripts/i18n.ts missing zh-CN          # with where each text is
npx tsx scripts/i18n.ts missing zh-CN --json   # as JSON to fill in
npx tsx scripts/i18n.ts count zh-CN
```

In the dev server, `openvwxMissingText()` in the browser console lists the
text the page showed without a translation.

To add a language, add its file and a line to `KNOWN` in `i18n.ts` (the code,
its name in itself, and how it writes a label's colon), and its code to the
language check in the head of `index.html`, `gallery.html` and
`convert.html`. A language shows in the pickers once its file is there.

## Style

- Match the code around you: its naming, its comment density, its idioms.
  TypeScript is strict, and the editor's format code (`web/packages/vwx/src/`) runs
  under Node as well as in the browser, so keep the DOM out of it.
- New runtime dependencies need a reason, and a licence compatible with the
  AGPL (MIT, BSD, ISC, Apache-2.0, MPL-2.0 and the like). Ship any licence
  text the dependency asks for in `web/public/licences/`.
- A package in `web/packages` that is MIT OR Apache-2.0 stays usable by
  anyone: no code that follows GPL, LGPL or AGPL code, and no dependency on a
  package that is. Code that follows another project's code is credited, with
  that project's licence, in the package's `NOTICES.md`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org):
  `fix(dwg): arcs keep their radius`, `feat(rhino): …`, `perf(port): …`, with `!` and a
  `BREAKING CHANGE:` line for a breaking change. Releases take their version and notes
  from them (CLAUDE.md has the types and scopes).

## Licence

Rodeo is licensed under the [GNU Affero General Public License v3.0](LICENSE).
The file format packages in `web/packages` are licensed under MIT OR
Apache-2.0, except the few whose `package.json` names another licence. By
opening a pull request you agree that your contribution is licensed under the
terms of the code it changes: MIT OR Apache-2.0 in a package that is, the
package's own licence in the others, and the AGPL everywhere else.
