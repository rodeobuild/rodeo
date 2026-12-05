# Brief for format-source researchers

You are one of about twelve researchers. Each owns a group of 3D/CAD/BIM apps. Together we are logging
every open-source project that reads, writes, decompiles, documents or tests the file formats of those
apps, so Rodeo can learn from or reuse their logic.

## What Rodeo is (so you can judge usefulness)

Rodeo (this repo) is a browser CAD/BIM editor in TypeScript + WebAssembly, licensed AGPL-3.0. It already
reads many formats with its own code (see `docs/VERSIONS.md` for every format and version it covers today,
and `docs/guide/import-export.md` for how). Grep those two files for your formats before you start, so
`useful_for_rodeo` says what a repo adds over what Rodeo already does.

License rules for `useful_for_rodeo`:
- MIT / BSD / Apache / ISC / zlib / MPL / LGPL / GPL-3.0+ / AGPL-3.0: code can be ported or bundled.
- GPL-2.0-only: code can't be copied into Rodeo, but format facts can be learned from it.
- No license, or closed vendor SDKs: facts only, nothing copied, nothing shipped.

## What to find, per app

1. **Every file format the app saves or exports natively** (extensions, what each holds).
2. **The version history of each format**: which app releases changed the file format, and how a file
   says its version (magic bytes, header strings, version numbers). Apps have years of versions; this
   matters. Cite where you read it (a repo's source file, a spec, a vendor page).
3. **Open-source repos, as many real ones as exist, aim for 3+ per app**: readers, writers, converters,
   Blender/FreeCAD/three.js add-ons, reverse-engineering notes, Kaitai/ImHex/010 templates, metadata or
   thumbnail extractors, public sample-file collections, format specs. Include archived and old repos
   (their logic still helps). For each, find **which versions of the format it handles** (README,
   version tables or constants in source) and say where you read that.
4. **Closed vendor SDKs** (free or paid) that exist for the format, as context only.
5. **Gaps**: versions or formats no open project covers.

## How to search (use these, don't rely on memory)

- `gh search repos "<term>" --limit 30 --json fullName,description,stargazersCount,updatedAt` with
  terms like: the extension (`skp`, `"sldprt"`), `"<app> file format"`, `"<app> importer"`,
  `"<app> parser"`, `"<app> reader"`, `"<ext> to gltf"`, `"<app> reverse engineering"`.
- `gh search code "<magic string>"` finds parsers that check a format's header (e.g. a header string
  or version constant). Also `gh search code --repo OWNER/NAME "<term>"` to find version handling.
- Read a README: `gh api repos/OWNER/NAME/readme -H "Accept: application/vnd.github.raw"`.
  Read a file: `gh api repos/OWNER/NAME/contents/PATH -H "Accept: application/vnd.github.raw"`.
- WebSearch for projects off GitHub (GitLab, Codeberg, SourceForge, Blender extensions,
  FreeCAD add-ons, PyPI, npm, crates.io, NuGet) and for format history/specs.
  Registries: `curl -s "https://registry.npmjs.org/-/v1/search?text=<term>&size=20"`,
  `curl -s -A "format-research" "https://crates.io/api/v1/crates?q=<term>"`,
  `curl -s "https://azuresearch-usnc.nuget.org/query?q=<term>&take=20"`.
- **Every GitHub repo you list must be confirmed with `gh api repos/OWNER/NAME`** (it exists, the name
  is exact). Never list a repo from memory without that check. Off-GitHub projects: confirm the page
  loads.

## Rules

- Don't clone repos and don't download sample files or binaries; read through `gh api` and the web.
  Don't run code from other projects.
- Put nothing about this project or its owner in searches or requests; search terms are format/app names.
- Don't stop to ask whether to continue: finish every app in your group. If an app has nothing open,
  say so in `gaps` and list the search terms you tried in `searched`.
- Write your JSON file **with the Write tool** (not a shell heredoc), and rewrite it after each app so
  partial work survives. Check it parses:
  `python3 -c "import json,sys; json.load(open(sys.argv[1]))" <file>`
- If the disk is full (ENOSPC), stop and report; never delete files to make room.

## Output: `docs/format-sources/data/<your-group>.json`

```json
{
  "group": "<your-group>",
  "apps": [
    {
      "app": "SketchUp",
      "vendor": "Trimble",
      "status": "active | discontinued (year)",
      "formats": [
        {
          "ext": [".skp"],
          "what": "model",
          "container": "custom binary | OLE/CFB | zip | text | SQLite | ...",
          "spec": "closed | published: <url> | partial: <url>",
          "versions": [
            {
              "label": "SketchUp 2021+",
              "app_releases": "2021-2025",
              "marker": "how the file says its version, if known",
              "covered_by": ["owner/repo", "..."],
              "source": "where you read this"
            }
          ]
        }
      ],
      "closed_sdks": [
        { "name": "SketchUp C SDK", "url": "https://...", "notes": "free, Windows/macOS binaries only" }
      ],
      "repos": [
        {
          "url": "https://github.com/owner/repo",
          "formats": [".skp"],
          "role": "read | write | read+write | metadata/preview | spec/notes | test-files | add-on | wraps-closed-sdk",
          "versions": "which format versions it handles, as specific as you can",
          "evidence": "README line or source path that shows the versions",
          "language": "C++",
          "approach": "own parser | wraps <vendor SDK> | wraps <other lib>",
          "useful_for_rodeo": "one or two sentences: what logic or facts Rodeo could take",
          "notes": "anything else: abandoned, partial, fork of X"
        }
      ],
      "gaps": "versions/formats nothing open covers",
      "searched": ["terms you tried"]
    }
  ]
}
```

`covered_by` and `repos[].url` must agree: every repo named in `covered_by` is in `repos`.
Stars, license, last push and archived state are filled in later by script from the GitHub API;
you don't need to record them.

When done, reply with: apps covered, repos found per app, the three most useful finds for Rodeo,
and anything you couldn't verify.
