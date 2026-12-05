# Game engines, renderers and material formats

[← Format sources](README.md)

## Unreal Engine

_Epic Games · active_

**.uasset, .umap, .uexp, .ubulk, .uptnl** — package (assets, maps, bulk data; .uexp holds export data, .ubulk and .uptnl streamed mips or bulk payloads) · custom binary (package summary, name/import/export tables, tagged properties) · spec: closed (Epic publishes no spec; community reverse engineering only)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| UE4.0 to UE5.x package file versions | UE 4.0 (2014) to UE 5.7 | package magic and the file-version fields in the package summary (UE4 and UE5 version numbers; a legacy file version); unversioned packages carry zeroed version fields and need the engine release passed in | atenfyr/UAssetAPI, atenfyr/UAssetGUI, FabianFG/CUE4Parse, 4sval/FModel, jokelbaf/uasset-parser, jorgenpt/uasset-rs, tera8m4/rust-uasset, itsakeyfut/uasset-lens, ThreeNativeHQ/threenative-engine | UAssetAPI README ('~4.13 to 5.7'); CUE4Parse README (UE4 and UE5); jokelbaf/uasset-parser README (PackageFileVersion.from_release(4, 25) for zeroed version fields) |
| UE1 to UE4 packages (classic viewer) | UE1 to UE4 | same package family, older layout; not re-read here | gildor2/UEViewer | UE Viewer README ('all engine versions (from 1 to 4) are supported') |
| Mesh payload layouts (UE4.6 to UE5.x) | UE4.6 to UE5.x | three serialized source-model layouts: raw-mesh (FRawMesh, UE4.6 to 4.2x), mesh-description-ue4 (FMeshDescription, UE4.2x) and mesh-description (UE5.x, named element containers) | ThreeNativeHQ/threenative-engine | packages/raw-unreal README table in ThreeNativeHQ/threenative-engine |

**.pak** — archive of cooked packages (UE4-era container) · custom binary archive with footer and index (index may be encrypted or compressed) · spec: closed (community notes only)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Pak versions 1, 2, 3, 4 and 7 | UE4.x (older paks) to UE4/UE5-era paks | footer: u32 magic, u32 version, index offset, index size, 20-byte SHA-1 index hash; version 1 has no encryption, version 2 no encryption, versions 3, 4 and 7 add later fields | panzi/u4pak, trumank/repak, jashking/UnrealPakViewer | panzi/u4pak u4pak.py (version branches 1, 2, 3, 4, 7; footer unpack '<IIQQ20s'); trumank/repak repak/src/footer.rs (VersionMajor and Version::V8A/V8B tables, 'wide range of versions' in README) |

**.utoc, .ucas** — IoStore container (UE4.25+ and UE5 cooked content; table of contents and chunk data) · custom binary (TOC plus chunk blob) · spec: closed (community notes only)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IoStore container and TOC versions | UE4.25 onward | TOC version and container header version fields (retoc overrides them with PreInitial, Initial, LocalizedPackages, OptionalSegmentPackages, NoExportInfo, SoftPackageReferences, SoftPackageReferencesOffset) | trumank/retoc | trumank/retoc README (--override-container-header-version and --override-toc-version possible values) |

**.usmap** — mappings file (unofficial type schema used to read unversioned properties) · binary · spec: closed (community format)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| usmap mappings | UE4 and UE5 games (community tools) | not re-read here | atenfyr/UAssetAPI | UAssetAPI README ('reading capability for the unofficial .usmap format') |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [atenfyr/UAssetAPI](https://github.com/atenfyr/UAssetAPI) | read+write | .uasset .umap .uexp .usmap | UE ~4.13 to 5.7, cooked and uncooked; JSON round trip with binary equality checks | C# | MIT · port | 527 | 2026-11-10 | The most complete open read and write model of the package format and its property types; useful as a reference for tagged-property and export-table logic. C# so it cannot be bundled, but its structure and version branches can be learned from. MIT. Its README says it does not accept AI-generated code. A companion GUI is in atenfyr/UAssetGUI. |
| [atenfyr/UAssetGUI](https://github.com/atenfyr/UAssetGUI) | read+write | .uasset .umap | same as UAssetAPI (wraps it) | C# | MIT · port | 1119 | 2026-11-29 | Only a wrapper; useful as a test harness for checking how a package round-trips. MIT, active 2026-11. |
| [FabianFG/CUE4Parse](https://github.com/FabianFG/CUE4Parse) | read | .uasset .umap .uexp .ubulk .pak .utoc .ucas | UE4 and UE5 packages, pak and IoStore archives; game-specific versions set by an EGame enum | C# | Apache-2.0 · port | 712 | 2026-12-02 | The broadest open reader of UE4 and UE5 archives and packages, including IoStore and texture and mesh decoding. Its per-game version table is the best open map of which UE releases changed which file versions. Apache-2.0. Used by FModel. Pushed 2026-12-02. |
| [4sval/FModel](https://github.com/4sval/FModel) | read | .pak .utoc .ucas .uasset .umap | UE4 and UE5 (through CUE4Parse) | C# | GPL-3.0 · port | 3457 | 2026-12-05 | A working archive explorer and exporter for meshes, maps, textures and animations; its export paths show what a usable mesh and material import needs. GPL-3.0 application; copy nothing, learn from behaviour only. Pushed 2026-12-05. |
| [gildor2/UEViewer](https://github.com/gildor2/UEViewer) | read | .pak .uasset .umap .psk .pskx .ps | Unreal Engine 1 to 4 | C++ | MIT · port | 2983 | 2024-03-16 | Covers the old UE1 to UE3 packages nobody else reads, and exports meshes and textures; the older layouts are the gap in the newer tools. MIT, last pushed 2024-03-16, so no UE5 coverage. |
| [trumank/retoc](https://github.com/trumank/retoc) | read+write | .utoc .ucas .pak | IoStore container and TOC versions (selectable header and TOC overrides); converts Zen to Legacy assets | Rust | MIT · port | 272 | 2026-08-13 | The clearest open description of IoStore container versions and of how Zen and Legacy assets relate. MIT, Rust. Pushed 2026-08-13. |
| [trumank/repak](https://github.com/trumank/repak) | read+write | .pak | wide range of pak versions, with footer version_major enum | Rust | Apache-2.0 · port | 615 | 2026-02-20 | Clean Rust pak reader and writer with the version tables in the source; can rewrite an index in place. Apache-2.0. Pushed 2026-02-20. |
| [panzi/u4pak](https://github.com/panzi/u4pak) | read+write | .pak | pak versions 1, 2, 3, 4 and 7 | Python | none · facts only | 561 | 2022-10-30 | Short, readable pak parser; its version branches are the quickest way to see which pak versions differ. No licence detected by GitHub. Pushed 2022-10-30. Has a Rust rewrite at panzi/rust-u4pak (not listed here). |
| [jashking/UnrealPakViewer](https://github.com/jashking/UnrealPakViewer) | read | .pak .ucas .utoc | UE4 pak and ucas files (per its description) | C++ | MIT · port | 1466 | 2026-03-06 | GUI for listing pak contents; small, but shows a second independent reader. MIT, Chinese-language README. Pushed 2026-03-06. |
| [jokelbaf/uasset-parser](https://github.com/jokelbaf/uasset-parser) | read | .uasset .umap .uexp .ubulk .uptnl | UE4 and UE5 packages; from_release(4, 25) for zeroed version fields; IoStore not supported | Python | MIT · port | 3 | 2026-08-05 | Pure-Python package reader that handles the uexp and ubulk split and the unversioned-package case; a readable reference for the same parts UAssetAPI covers. MIT. Pushed 2026-08-05; small (3 stars). |
| [tera8m4/rust-uasset](https://github.com/tera8m4/rust-uasset) | read | .uasset .umap | UE4 and UE5 (not checked version by version) | Rust | MIT-0 · port | 5 | 2026-11-24 | Modest, but a compact Rust reader that prints the package in a readable form. MIT-0. Pushed 2026-11-24. |
| [jorgenpt/uasset-rs](https://github.com/jorgenpt/uasset-rs) | read | .uasset | UE asset files (version range not checked) | Rust | Apache-2.0 · port | 121 | 2025-06-25 | Small Rust reader; a possible cross-check for the header fields. Apache-2.0. Last pushed 2025-06-25. |
| [itsakeyfut/uasset-lens](https://github.com/itsakeyfut/uasset-lens) | read | .uasset .umap | UE5 assets (per description) | Rust | Apache-2.0 · port | 0 | 2026-08-18 (archived) | UE5 static analysis (lint, size budgets); the lint rules say what a clean UE5 package looks like. Apache-2.0. Archived 2026-08-18. |
| [ThreeNativeHQ/threenative-engine](https://github.com/ThreeNativeHQ/threenative-engine) | read | .uasset | UE4.6 to UE4.2x raw-mesh and mesh-description-ue4 layouts; UE5.x mesh-description | TypeScript | MIT · port | 30 | 2026-12-05 | Reads static-mesh geometry straight from .uasset into typed arrays, with every path self-validating. Directly relevant to pulling UE meshes into a browser editor. MIT. The repo is a game framework; the relevant part is packages/raw-unreal (@threenative/raw-unreal on npm, MIT, 0.1.35, published 2026-12-05). Meshes only, no materials. |
| [Geomappit/ModelConstructor](https://github.com/Geomappit/ModelConstructor) | read | .udatasmith .udsmesh | Datasmith files from BIM and Twin Sync exports (version not stated) | C++ | Apache-2.0 · port | 0 | 2026-12-05 | Shows the Unreal-side expectations for Datasmith from BIM tools (large meshes, instancing); useful for shaping a Datasmith export. Apache-2.0. Version 1.0.0. Pushed 2026-12-05. |
| [botero-dev/bl_datasmith](https://github.com/botero-dev/bl_datasmith) | read+write | .udatasmith .udsmesh | Datasmith as written by Blender add-on; Unreal plugin versions per release | Python | AGPL-3.0 (from LICENSE) · port | 517 | 2026-02-10 | The most direct open Datasmith writer and reader; shows the scene hierarchy, mesh and material records an exporter must produce for Twinmotion and Unreal users. Licence file present, SPDX not detected by GitHub. Pushed 2026-02-10. Imports into Blender too. |
| [Fraxul/UnityDatasmithImporter](https://github.com/Fraxul/UnityDatasmithImporter) | read | .udatasmith | Datasmith bundles (version not stated) | C# | none · facts only | 11 | 2020-12-06 | Only a reader for Datasmith bundles in Unity; useful as a second independent reader. No licence. Pushed 2020-12-06. |
| [vimaec/vim-datasmith](https://github.com/vimaec/vim-datasmith) | write | .udatasmith | Datasmith output from VIM (version not stated) | C++ | MIT · port | 5 | 2021-08-19 | Writer for BIM scene data into Datasmith; shows the element to actor mapping. MIT. Pushed 2021-08-19. |

Closed SDKs (context only, nothing to ship): [Unreal Engine source (Epic EULA)](https://github.com/EpicGames/UnrealEngine) (source is gated behind Epic's GitHub access request; engine binaries are closed; the .uasset format is not published as a spec).

**Gaps:** No open reader for UE5 IoStore assets beyond retoc, CUE4Parse and FModel; no open writer for .uasset Blueprint or material graphs at UE5.4+; nothing open documents .uexp/.ubulk sizing rules across UE4.20 to UE5.7 in one place. UE3 and older packages are read only by UEViewer.

<sub>Searched: UAssetAPI, CUE4Parse, FModel, UEViewer umodel, uasset, udatasmith, datasmith, datasmith unreal, unreal pak parser, unreal pak, unreal uasset, UE4 pak reader, unreal engine uasset parser python, UnrealPakViewer, retoc, npm uasset, crates uasset, web: Epic Datasmith exporter SDK github udatasmith format</sub>

## Unreal Datasmith

_Epic Games · active_

**.udatasmith, .udsmesh** — scene (.udatasmith: actor hierarchy, instances, materials references) and mesh payload (.udsmesh) · text (.udatasmith, XML-based per FME's description) and binary (.udsmesh) · spec: closed (Epic SDK in the Unreal Engine source, gated)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Datasmith as shipped with Unreal Engine | Unreal Engine 4.x and 5.x; Epic warns the format can change between engine versions | not read here (format header inside .udatasmith) | botero-dev/bl_datasmith, Geomappit/ModelConstructor, vimaec/vim-datasmith, Fraxul/UnityDatasmithImporter | web: FME UDATASMITH writer doc (scene hierarchy of Unreal actors, 32-bit coordinates); web: Epic Datasmith export SDK guidelines (format may change between engine versions) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [botero-dev/bl_datasmith](https://github.com/botero-dev/bl_datasmith) | read+write | .udatasmith .udsmesh | Datasmith written by the Blender add-on; matched to the Unreal plugin release | Python | AGPL-3.0 (from LICENSE) · port | 517 | 2026-02-10 | The most direct open Datasmith exporter; use it as the reference for a Datasmith export from Rodeo that Twinmotion or Unreal users can import. Licence file present, SPDX not detected. Pushed 2026-02-10. |
| [Geomappit/ModelConstructor](https://github.com/Geomappit/ModelConstructor) | read | .udatasmith .udsmesh | Datasmith from BIM and Twin Sync exports (not stated) | C++ | Apache-2.0 · port | 0 | 2026-12-05 | Shows what large Datasmith scenes (thousands of meshes) need on import, which matters for Rodeo's own export size. Apache-2.0. Pushed 2026-12-05. |
| [vimaec/vim-datasmith](https://github.com/vimaec/vim-datasmith) | write | .udatasmith | not stated | C++ | MIT · port | 5 | 2021-08-19 | A second example of writing the scene hierarchy from BIM elements. MIT. Pushed 2021-08-19. |
| [Fraxul/UnityDatasmithImporter](https://github.com/Fraxul/UnityDatasmithImporter) | read | .udatasmith | Datasmith bundles (not stated) | C# | none · facts only | 11 | 2020-12-06 | Independent reader for Datasmith bundles; a cross-check on the scene records. No licence. Pushed 2020-12-06. |

Closed SDKs (context only, nothing to ship): [Datasmith Export SDK](https://dev.epicgames.com/documentation/unreal-engine/datasmith-export-sdk-guidelines) (ships in the Unreal Engine source under Engine/Source/Programs/Enterprise/Datasmith; needs Epic's GitHub access request; the Windows exporter plugins also need the host app SDK (Trimble or Autodesk)); [Datasmith Revit, SketchUp and 3ds Max exporter plugins](https://dev.epicgames.com/documentation/en-us/unreal-engine/datasmith-supported-software-and-file-types) (exporter plugin source lives in the same gated engine repo; Epic lists the supported host apps).

**Gaps:** No open .udsmesh spec; the Datasmith SDK source is gated and its file-format version history is not published; no open reader checked for Datasmith materials beyond bl_datasmith.

<sub>Searched: udatasmith, datasmith, datasmith unreal, unreal datasmith importer, web: Epic Datasmith exporter SDK github udatasmith format, web: FME udatasmith writer</sub>

## Unity

_Unity Technologies · active_

**.unity, .prefab, .asset, .meta, .controller, .mat** — scene, prefab, asset and meta files (Unity YAML when text-serialized; binary SerializedFile when built) · text (Unity YAML) or binary SerializedFile · spec: closed (Unity documents the YAML form only in part)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SerializedFile versions 5 to 23 | Unity 3.x (old SerializedFile) to Unity 6.x | SerializedFile header: metadata size, file size, version (u32), data offset, endianness; the version field gates type-tree and object-id layouts | K0lb3/UnityPy, ata4/disunity, Unity-Technologies/UnityDataTools, AssetRipper/AssetRipper, Latias94/unity-asset, jtk18/unity-bundle-assets, fatal10110/unity-asset-reader | UnityPy UnityPy/files/SerializedFile.py (header.version branches at 5, 6, 13, 14, 16, 17, 21, 23); UnityDataTools v1.3.5 release (version 23 supported, Unity 6.6) via web search; disunity README (0.3 for Unity 3.x; 0.5 for Unity 2 to 5) |
| Unity 6.x serialized file format | Unity 6000.x | version 23 and later | Unity-Technologies/UnityDataTools | UnityDataTools release notes (secondhand, via web search): UnityFileSystem updated to 6000.5.0a8 build, supports format version 23, Unity 6.6 support added |

**.unity3d, .bundle, .assetbundle** — AssetBundle (container of serialized files and resources) · UnityFS archive (header, block table, compressed blocks) · spec: closed (community and Unity tool sources only)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| UnityFS archives | Unity 5.3 onward (UnityFS); older UnityRaw bundles in Unity 3 to 4 | not re-read here (UnityFS signature at the start of the file) | K0lb3/UnityPy, Perfare/AssetStudio, Latias94/unity-asset, fatal10110/unity-asset-reader, Unity-Technologies/UnityDataTools | UnityDataTools README (reads AssetBundles and Player content via UnityFileSystemApi); UnityPy README (asset extraction) |

**.unitypackage** — package of assets for import into the editor · gzip-compressed tar with per-asset folders (pathname, asset, asset.meta) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| unitypackage (tar.gz) | Unity 4 to 6 | not re-read here | — | not verified in this pass |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [K0lb3/UnityPy](https://github.com/K0lb3/UnityPy) | read+write | .unity .assets .unity3d .bundle | SerializedFile versions with branches at 5, 6, 13, 14, 16, 17, 21, 22 and 23; type trees and blob type trees | Python | MIT · port | 1563 | 2026-11-22 | The most complete open reader and editor for Unity serialized files and bundles, with object-type and mesh and texture decoding. Its version branches are the best open map of serialized-file changes. MIT. Pushed 2026-11-22. README asks for version pinning because breaking changes can happen between minor versions. |
| [Perfare/AssetStudio](https://github.com/Perfare/AssetStudio) | read+write | .unity3d .assets .bundle | Unity serialized files and bundles (versions per its own release notes) | C# | MIT · port | 15589 | 2022-12-08 (archived) | The reference implementation that UnityPy is based on; useful for mesh and texture export rules. MIT, archived (last pushed 2022-12-08). Historical reference. |
| [AssetRipper/AssetRipper](https://github.com/AssetRipper/AssetRipper) | read+write | .unity .prefab .asset .assets .unity3d .meta | Unity 3.5.0 up to 6000.4.x (quality varies by version) | C# | GPL-3.0 · port | 9086 | 2026-12-04 | Turns serialized binaries back into YAML scenes and prefabs; the converter logic is the best open map of how binary objects map to YAML. GPL-3.0; copy nothing, learn from behaviour only. Pushed 2026-12-04. |
| [Unity-Technologies/UnityDataTools](https://github.com/Unity-Technologies/UnityDataTools) | read | .unity3d .assets .bundle .unitypackage | serialized file format version 23 (v1.3.5); Unity 6.6 support; files without TypeTrees (v1.3.5) | C# | custom · check | 843 | 2026-11-26 | Official Unity tool; its per-release notes are the most reliable source for serialized-file version changes. Licence NOASSERTION (the repo has its own licence file). Pushed 2026-11-26. |
| [ata4/disunity](https://github.com/ata4/disunity) | read | .assets .unity3d .bundle | Unity 2 to 5 (0.5); Unity 3.x (0.3); Unity 4 and 5 (0.4, incomplete) | Java | Unlicense · port | 2698 | 2018-10-08 (archived) | Clean Java reader of the old serialized layout with a wiki on the format (Serialized file format wiki page). Unlicense. Archived; last pushed 2018-10-08. |
| [Latias94/unity-asset](https://github.com/Latias94/unity-asset) | read | .unity .asset .assets .unity3d .bundle | Unity YAML and binary SerializedFile (version range not checked) | Rust | MIT · port | 13 | 2026-08-19 | Rust library covering YAML and binary in one place; a second reader for cross-checking. MIT. Pushed 2026-08-19. README says it does not claim full Unity serialization coverage. |
| [jtk18/unity-bundle-assets](https://github.com/jtk18/unity-bundle-assets) | read | .unity3d .assets .bundle | serialized files and bundles (version range not stated) | Rust | MIT · port | 0 | 2026-09-29 | Small pure-Rust bundle reader for textures and sprites. MIT. Pushed 2026-09-29. |
| [fatal10110/unity-asset-reader](https://github.com/fatal10110/unity-asset-reader) | read | .unity3d .assets | AssetBundles and serialized files (version range not stated) | TypeScript | MIT (from LICENSE) · port | 6 | 2026-12-02 | A browser-first reader, the closest to Rodeo's TypeScript stack; relevant to reading bundles in the browser. Licence NOASSERTION, npm package unity-asset-reader 2.0.0 (MIT per npm). Pushed 2026-12-02. |

Closed SDKs (context only, nothing to ship): [UnityFileSystemApi (native library shipped with the Editor)](https://github.com/Unity-Technologies/UnityDataTools) (copied from the editor's Data/Tools folder; the library is closed, but UnityDataTools is its public driver and reference).

**Gaps:** No open reader or spec for .unitypackage version history; no open version table for serialized-file versions below 5 or for Unity 6 point releases beyond version 23 in one place; the TypeTree blob layout at version 23 is only in source code.

<sub>Searched: UnityPy, AssetStudio, AssetRipper, UnityDataTools, UnityFS, unity-asset, unity asset bundle parser, unitypy, npm unity-asset-reader, crates unity-asset, pypi UnityPy, web: UnityDataTool Unity-Technologies github serialized file version</sub>

## Godot Engine

_Godot Foundation (open source, MIT) · active_

**.tscn, .tres** — scene (.tscn) and resource (.tres) as text · text (INI-like sections with gd_scene and gd_resource headers) · spec: published: https://docs.godotengine.org/en/stable/ (text resource format, documented in the engine source)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Godot 4 text format (format=3 on the header, FORMAT_VERSION 4 in the engine source) | Godot 4.x | [gd_scene format=N uid=...] header; engine source writes format_version and reads compatible formats | godotengine/godot, Vortiago/textscene-inspector, MihaMarkic/godot-tscn-parser, stevearc/godot_parser, PrestonKnopp/tree-sitter-godot-resource | godotengine/godot scene/resources/resource_format_text.h (FORMAT_VERSION = 4, FORMAT_VERSION_COMPAT = 3); scene/resources/resource_format_text.cpp (writes format=, reads fmt and refuses newer formats) |
| Godot 3 text format (format=2) | Godot 3.x | [gd_scene load_steps=N format=2] header | stevearc/godot_parser, saperio/tscn2json, GDRETools/gdsdecomp | stevearc/godot_parser README example: GDSectionHeader('gd_scene', load_steps=2, format=2); GDRE tools README covers Godot 2.x to 4.x projects |

**.scn, .res** — scene (.scn) and resource (.res) in binary form · binary (Godot binary resource format) · spec: published: engine source (core/io/resource_format_binary.cpp); not fetched in this pass

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Godot binary resource format (4.x) | Godot 4.x (3.x binary files differ) | binary header magic (RSRC) and version fields; not re-read here | GDRETools/gdsdecomp | GDRE tools README (decompiling Godot 4.x, 3.x and 2.x projects) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [godotengine/godot](https://github.com/godotengine/godot) | read+write | .tscn .tres .scn .res | text format 4 writes, 3 compat; reads newer formats only as far as FORMAT_VERSION | C++ | MIT · port | 121539 | 2026-12-03 | The authority on the text and binary formats; the .tscn writer is the best model for any Godot import or export. Nothing should be copied into Rodeo because MIT allows it, but the engine code is large and the text format is what matters. MIT. Pushed 2026-12-03. |
| [GDRETools/gdsdecomp](https://github.com/GDRETools/gdsdecomp) | read | .pck .scn .res .tscn .tres .gdc | Godot 4.x, 3.x and 2.x projects; bytecode versions listed per engine version | C++ | MIT · port | 4555 | 2026-10-14 | The widest open coverage of old Godot formats, including the binary resource and bytecode versions; a reference for old-version handling. MIT. Pushed 2026-10-14. Builds inside a Godot source tree, so use it to read facts rather than to link. |
| [Vortiago/textscene-inspector](https://github.com/Vortiago/textscene-inspector) | read | .tscn .tres | Godot 4.6.3 node types (240 instantiable types parsed and linted) | TypeScript | MIT · port | 3 | 2026-12-05 | Browser-capable TypeScript parser and renderer for .tscn; a direct fit for Rodeo's TypeScript code base as a reference for parsing and drawing a Godot scene. MIT. Pushed 2026-12-05. |
| [stevearc/godot_parser](https://github.com/stevearc/godot_parser) | read+write | .tscn .tres | Godot 3 format=2 in its examples; Godot 4 text (not stated) | Python | MIT · port | 84 | 2026-11-02 | Clean Python reader and writer of the text format; the writer side shows the exact section layout. MIT. Pushed 2026-11-02. |
| [MihaMarkic/godot-tscn-parser](https://github.com/MihaMarkic/godot-tscn-parser) | read | .tscn | Godot text scene files (version not stated) | C# | MIT · port | 10 | 2025-12-28 | Second independent .tscn parser; cross-check only. MIT. Pushed 2025-12-28. |
| [saperio/tscn2json](https://github.com/saperio/tscn2json) | read | .tscn | Godot 3 scenes (inferred from 2020 date; not checked) | PEG.js | MIT · port | 15 | 2025-07-27 | A PEG grammar for the text scene format that could be checked against the engine's rules. MIT. Pushed 2025-07-27. |
| [PrestonKnopp/tree-sitter-godot-resource](https://github.com/PrestonKnopp/tree-sitter-godot-resource) | spec/notes | .tscn .tres .godot | Godot text resources (version not stated) | C | MIT · port | 21 | 2025-09-27 | A formal grammar for the text formats, useful as a parser test oracle. MIT. Pushed 2025-09-27. |

**Gaps:** Binary .scn and .res version history is not in one place outside the engine source; no open spec table for Godot 4.0 to 4.6 text-format changes beyond the FORMAT_VERSION constant.

<sub>Searched: godot tscn parser, godot tscn, godot scn binary, gdsdecomp, godot_parser, tscn2json, godotengine/godot, npm godot-tscn, web: Godot text resource format</sub>

## Twinmotion

_Epic Games · active_

**.tm** — project file (scene, camera, materials, imported Datasmith content) · custom binary (not documented) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Twinmotion project files | 2019 to 2026 (per public releases; not checked) | not known | Begalov/BlenderDirectLinkTwinmotion | no open reader found; the Blender add-on is a live link, not a file reader |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Begalov/BlenderDirectLinkTwinmotion](https://github.com/Begalov/BlenderDirectLinkTwinmotion) | add-on | .tm | not applicable (live link, no file read) | Python | none · facts only | 13 | 2020-06-08 | Shows how Blender pushes geometry and materials into Twinmotion without a file; a model for a live-link export if Rodeo ever targets Twinmotion. No licence. Pushed 2020-06-08. |

Closed SDKs (context only, nothing to ship): [Twinmotion Direct Link](https://www.twinmotion.com/) (live link into Twinmotion, not a file format; the Direct Link protocol is closed).

**Gaps:** No open reader or writer for the .tm project file. Twinmotion users import Datasmith (.udatasmith), which is the practical route (see Unreal Datasmith).

<sub>Searched: twinmotion, twinmotion file format, twinmotion tm reader, Blender Direct Link Twinmotion</sub>

## Lumion

_Act-3D B.V. · active_

**.ls10** — project file (Lumion 10 scene: geometry, surfaces, world transforms, lights) · tagged binary (4-byte tag, 32-bit little-endian length, payload), with control words and instance grammar inside · spec: partial: https://github.com/JamesAugustus/ctlux-ls10 (method notes, inferred from one file)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Lumion 10 project files (.ls10) | Lumion 10 | tag + length container; the grammar notes list the schemas supported | JamesAugustus/ctlux-ls10 | ctlux-ls10 README: 'These notes describe a grammar inferred from one .ls10 project file saved by Lumion 10' |
| Lumion .lsf files (Lumion 2023 and later) | Lumion 2023 onward | not covered | — | ctlux-ls10 README (Not covered: .lsf files, Lumion 2023 and later; the file structure introduced with Lumion 2025) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [JamesAugustus/ctlux-ls10](https://github.com/JamesAugustus/ctlux-ls10) | spec/notes | .ls10 | Lumion 10 .ls10 only | Python | Apache-2.0 (from LICENSE) · port | 1 | 2026-10-27 | Clear method notes for a tagged-binary scene with geometry, surfaces and light records, including what could and could not be read. Licence NOASSERTION, marked as independent of Act-3D. Pushed 2026-10-27, one star. |

**Gaps:** Lumion 2023 onward (.lsf) and the 2025 structure are not covered by any open project; cameras, animation, terrain and calibrated materials are not covered.

<sub>Searched: lumion ls file, lumion ls10, lumion lsf, ctlux-ls10</sub>

## Enscape

_Enscape GmbH (ownership not checked) · active (not checked)_

No open-source projects found.

**Gaps:** No open reader or spec for any Enscape project or asset file found. Extension and version history not verified.

<sub>Searched: enscape file format, enscape, enscape asset library format</sub>

## D5 Render

_D5 Render (not checked) · active (not checked)_

No open-source projects found.

**Gaps:** No open reader for any D5 Render project file found. Extension and version history not verified.

<sub>Searched: d5 render format, d5 render file</sub>

## V-Ray (Chaos)

_Chaos · active_

**.vrscene** — scene (ASCII V-Ray scene description; portable between hosts) · text (ASCII) · spec: closed (Chaos docs describe it; no spec found)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| V-Ray scene files (V-Ray 2.x and later; V-Ray 3.0+ incompatible with some readers) | V-Ray 2.x to 6.x | not re-read here (ASCII header and plugin blocks) | nilss0n/vrscene_parser, ChaosGroup/vraygolaem_max, AndrewHazelden/Vray-Scene-Syntax-Highlighter, Andrewson3D/blender-for-vray | web: Clara.io vrscene import note (V-Ray 2.x only; files made with V-Ray 3.0 or later often fail); web: a database marks the format obsolete while existing workflows still use it |

**.vrmesh** — mesh proxy (binary, loaded on demand at render time) · binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| .vrmesh proxy meshes | V-Ray 3.x onward (not checked) | not re-read here | — | web: ply2vrmesh converts .ply, .obj, .geo, .bgeo, .abc to .vrmesh (not open source as far as found) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [nilss0n/vrscene_parser](https://github.com/nilss0n/vrscene_parser) | read | .vrscene | not stated in README | C++ | MIT · port | 5 | 2019-01-02 | A single-header reader for the ASCII scene; the only open .vrscene parser found, so a candidate for a read-only import. MIT. Pushed 2019-01-02. Version coverage unverified. |
| [ChaosGroup/vraygolaem_max](https://github.com/ChaosGroup/vraygolaem_max) | read | .vrscene | V-Ray 3.30 (repo states it targets V-Ray 3.30) | C++ | MIT · port | 12 | 2024-06-17 | Official Chaos code for V-Ray 3.30 .vrscene files, a sample of how the host loads the scene; not a standalone parser. MIT. Pushed 2024-06-17. |
| [AndrewHazelden/Vray-Scene-Syntax-Highlighter](https://github.com/AndrewHazelden/Vray-Scene-Syntax-Highlighter) | spec/notes | .vrscene | not stated | not checked | none · facts only | 16 | 2020-01-15 | Syntax rules for the scene language; a lexer reference. No licence. Pushed 2020-01-15. |
| [Andrewson3D/blender-for-vray](https://github.com/Andrewson3D/blender-for-vray) | write | .vrscene | a 2015 Blender fork writing .vrscene (V-Ray 3 era) | not checked | GPL (version unstated) (from LICENSE) · check | 0 | 2015-06-02 | Shows one exporter's output layout; old and patch-only. NOASSERTION licence. Pushed 2015-06-02. |

Closed SDKs (context only, nothing to ship): [V-Ray SDK (Chaos)](https://www.chaos.com/) (closed; availability and licence not checked in this pass).

**Gaps:** No open reader for .vrmesh, .vrmat or .vrimg found; no open version table for .vrscene beyond the 2.x and 3.x notes; Chaos docs describe the format, but no spec was found.

<sub>Searched: vrscene, vrmesh, vrmesh reader, vrscene parser, vrscene vrmesh V-Ray file format parser open source github, V-Ray vrscene github</sub>

## Corona Renderer

_Chaos · active (not checked)_

No open-source projects found.

**Gaps:** .cxr (Corona scene) has no open reader or spec found in this pass; version history unknown.

<sub>Searched: corona renderer cxr, corona cxr</sub>

## Chaos Vantage

_Chaos · active (not checked)_

No open-source projects found.

**Gaps:** No project or scene format for Vantage found in open sources. Search results were installer and licence pages only, which are excluded.

<sub>Searched: chaos vantage, chaos vantage file format</sub>

## KeyShot

_Luxion · active_

**.bip, .ksp** — .bip is a KeyShot scene (project with models, materials, lights, studio); .ksp is a packaged project with its referenced assets · binary (not documented; .ksp is a package of the scene and its assets) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| KeyShot .bip scenes | KeyShot 6 onward (not checked) | not known | HackerHarry/biprip | biprip README: 'Extract KeyShot Scene files' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [HackerHarry/biprip](https://github.com/HackerHarry/biprip) | read | .bip | not stated | C | MIT · port | 5 | 2018-04-21 | Only open .bip extractor found; it recovers embedded scene files, so it is a starting point for the scene layout, not a spec. MIT. Pushed 2018-04-21, five stars. |

Closed SDKs (context only, nothing to ship): [KeyShot SDK](https://www.keyshot.com/) (closed; availability not checked in this pass).

**Gaps:** No open spec or version table for .bip or .ksp; the .ksp package layout is not covered by any project found.

<sub>Searched: keyshot bip, keyshot ksp, biprip, KeyShot .bip format, keyshot-mcp npm (not a format reader)</sub>

## Octane Render

_OTOY · active_

**.orbx** — ORBX container: scene packaged with models, textures and animation so links do not break · zip (per OTOY forum comment; secondhand, verify on a sample) · spec: closed (OTOY documentation describes the packager; no layout spec)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ORBX (Octane 1.5 onward; zip-packaged form) | Octane 1.5 (2014) onward | not re-read here | brendisurfs/OrbxBatchExport | web: OTOY docs (The ORBX File Format; The Packager and the ORBX File); OTOY forum note that the format is a zip (secondhand) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [brendisurfs/OrbxBatchExport](https://github.com/brendisurfs/OrbxBatchExport) | add-on | .orbx | not stated | Python | none · facts only | 4 | 2021-05-30 | Shows how Octane's Houdini side writes ORBX; no reader. No licence. Pushed 2021-05-30. |

Closed SDKs (context only, nothing to ship): [Octane ORBX packager (in Octane)](https://docs.otoy.com/StandaloneH_DEV/StandaloneDEV/TheORBXFileFormat.htm) (closed; OTOY's own docs describe what is inside; zip-packaged ORBX lacks some features (embedded MP4, encryption)).

**Gaps:** No open ORBX reader found on GitHub; the zip layout is unverified; the Octane scene (.ocs) format has no open reader found.

<sub>Searched: octane orbx, orbx, orbx parser, web: Octane ORBX file format zip contents reader github</sub>

## Redshift

_Maxon · active (not checked)_

**.rs** — Redshift proxy file (exported geometry and scene data loaded at render time) · binary (not documented) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Redshift proxy (.rs) | not checked | not known | — | web: RenderHub .rs guide (describes the proxy's role; no reader or layout) |

No open-source projects found.

**Gaps:** No open reader or spec for .rs found. The search returned Amazon Redshift database tools and an unrelated PostgreSQL proxy (takada-at/rsproxy), which are excluded.

<sub>Searched: redshift proxy, redshift proxy .rs file format reader open source, rsproxy, Redshift .rs format</sub>

## Arnold

_Autodesk · active (not checked)_

**.ass** — Arnold scene description (text; nodes, shaders, procedural and file references) · text (ASCII) · spec: closed (Arnold SDK docs describe the nodes; no full grammar found)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| .ass scene files | Arnold 5 to 8 (not checked) | not known in this pass | JasonNero/ass_bundle | ass_bundle README: 'Bundle AutoDesk Arnolds .ass files to be portable' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [JasonNero/ass_bundle](https://github.com/JasonNero/ass_bundle) | read | .ass | not stated | Python | MIT · port | 3 | 2022-12-07 | Shows how to find every file a .ass refers to (textures, geometry), which is the part a portable export needs. MIT. Pushed 2022-12-07. |

Closed SDKs (context only, nothing to ship): [Arnold SDK (Autodesk)](https://www.autodesk.com/) (closed; availability and licence not checked in this pass).

**Gaps:** No open full reader or grammar for .ass found; version coverage not verified.

<sub>Searched: arnold ass file, arnold ass parser, ass file format arnold</sub>

## NVIDIA Omniverse

_NVIDIA · active (not checked)_

**.usd, .usda, .usdc, .usdz** — Omniverse scenes are OpenUSD; note only (USD readers and writers are covered by another group) · OpenUSD (text or crate binary, zip for .usdz) · spec: published: OpenUSD (Pixar; see USD group)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| USD as used by Omniverse | not checked | see USD group | — | note only |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [Omniverse Kit SDK](https://developer.nvidia.com/omniverse) (closed binaries; not checked).

**Gaps:** Omniverse-specific extensions (.omni layers and Omniverse material bindings) not checked; use the USD group for the file layer.

<sub>Searched: omniverse, omniverse usd</sub>

## NVIDIA MDL

_NVIDIA · active_

**.mdl** — Material Definition Language module (material source; compiled by the MDL SDK) · text (MDL language source) · spec: published: NVIDIA MDL language reference in the NVIDIA/MDL-SDK repository documentation (not fetched)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MDL language versions | MDL 1.x onward (exact revision list not checked) | module version directive at the start of the .mdl source (not re-read here) | NVIDIA/MDL-SDK, rdeioris/shadewire, gonsolo/MdlPegParser | NVIDIA/MDL-SDK repository (SDK covers the language); rdeioris/shadewire description: 'NVIDIA MDL reader and writer ... MDL modules to the IR'; gonsolo/MdlPegParser description: 'PEG Parser ... for the Material Definition Language from NVIDIA' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [NVIDIA/MDL-SDK](https://github.com/NVIDIA/MDL-SDK) | read+write | .mdl | MDL language as the SDK implements it (revision not checked in this pass) | C++ | BSD-3-Clause · port | 540 | 2026-08-31 | Authoritative MDL compiler and language reference; BSD-3 makes its code usable, but it is large and built for GPU rendering, so use it for the language rules. BSD-3-Clause. Pushed 2026-08-31. |
| [rdeioris/shadewire](https://github.com/rdeioris/shadewire) | read+write | .mdl | MDL modules to the IR (revision not stated) | Rust | MIT · port | 0 | 2026-12-01 | Open MDL reader and writer that maps MDL to a graph IR; a pattern for mapping material graphs into Rodeo's material library. MIT. Pushed 2026-12-01. Early project (0 stars). |
| [gonsolo/MdlPegParser](https://github.com/gonsolo/MdlPegParser) | read | .mdl | not stated | Swift | none · facts only | 0 | 2025-03-12 | A grammar for the MDL language, useful as a parser cross-check. No licence. Pushed 2025-03-12. |

**Gaps:** No open MDL version history by revision found; compiled MDL archives (.mdr) and MDL 1.x vs later differences not verified.

<sub>Searched: mdl material definition language parser, nvidia mdl, mdl sdk, MdlPegParser, crates shadewire-mdl</sub>

## MaterialX

_Academy Software Foundation · active_

**.mtlx, .mtlx.zip** — material and look-development document (XML node graphs, shader and material nodes) · XML (zipped form for packages) · spec: published: https://github.com/AcademySoftwareFoundation/MaterialX (specification in the repository docs)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MaterialX 1.3x to 1.39 | MaterialX 1.38 and 1.39 are current; PyPI MaterialX 1.39.6 is the latest seen | version attribute on the materialx root element (not re-read here) | AcademySoftwareFoundation/MaterialX, bhouston/mtlx | PyPI MaterialX 1.39.6 metadata; MaterialX repository README; bhouston/mtlx README (mtlx-core 0.13.0, .mtlx and .mtlx.zip) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [AcademySoftwareFoundation/MaterialX](https://github.com/AcademySoftwareFoundation/MaterialX) | read+write | .mtlx | MaterialX 1.3x to 1.39 (as the library implements; revision list in the repo) | C++ | Apache-2.0 · port | 2319 | 2026-12-04 | The reference MaterialX library with its standard node library; the node definitions are the best open list of portable material nodes for Rodeo's material library. Apache-2.0. Pushed 2026-12-04. |
| [bhouston/mtlx](https://github.com/bhouston/mtlx) | read+write | .mtlx .mtlx.zip | mtlx-core 0.13.0 (per npm) | TypeScript | MIT · port | 9 | 2026-11-08 | A TypeScript MaterialX parser, validator and converter, which fits Rodeo's stack directly for reading .mtlx materials in the browser. MIT. Pushed 2026-11-08. Nine stars. Needle's MaterialX-for-three.js package (needle-tools/needle-engine-materialx) is PolyForm Noncommercial and is excluded. |

**Gaps:** No open reader for MaterialX 1.40+ (not checked); the .mtlx.zip packaging details are only in mtlx-core.

<sub>Searched: materialx, mtlx, MaterialX parser, npm materialx, npm mtlx-core, pypi MaterialX, crates materialx</sub>

## X-Rite AxF

_X-Rite (Pantone) · active (not checked)_

**.axf** — appearance (measured BRDF and texture data for material appearance; system-independent) · binary; described as HDF5-based by a Eurographics paper (secondhand) · spec: closed (X-Rite SDK; no public spec found)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AxF 1.x (versions not checked) | not checked | not known | — | web: X-Rite AxF pages; Eurographics paper on AxF (HDF5 data model, related to CxF) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [AxF SDK (X-Rite)](https://www.xrite.com/appearance-exchange-format-axf) (closed; availability and licence not checked in this pass).

**Gaps:** No open AxF reader found on GitHub or the web. The colour (Python) library's X-Rite reader handles X-Rite text spectral files, not AxF, so it is excluded.

<sub>Searched: axf reader hdf5, axf appearance, axf reader, web: X-Rite AxF file format reader open source github</sub>

## OpenPBR and Autodesk Standard Surface

_Academy Software Foundation (OpenPBR); Autodesk (Standard Surface) · active_

**** — shading models (not files); carried in MaterialX and glTF material data · specification and reference code · spec: published: https://github.com/AcademySoftwareFoundation/OpenPBR; https://github.com/Autodesk/standard-surface

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OpenPBR Surface (ASWF spec) | current spec (version not checked) | spec version in the repository | AcademySoftwareFoundation/OpenPBR, adobe/openpbr-bsdf | AcademySoftwareFoundation/OpenPBR repository description: 'Specification and reference implementation for the OpenPBR Surface shading model' |
| Autodesk Standard Surface (white paper) | not applicable | white paper version not checked | Autodesk/standard-surface | repo description: 'White paper describing the Autodesk Standard Surface shader' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [AcademySoftwareFoundation/OpenPBR](https://github.com/AcademySoftwareFoundation/OpenPBR) | spec/notes |  | current OpenPBR Surface spec (revision not checked) | CSS (spec site) | Apache-2.0 · port | 850 | 2026-11-16 | The open shading model that MaterialX and glTF now target; the parameter list is the one Rodeo's material library should map onto. Apache-2.0. Pushed 2026-11-16. |
| [adobe/openpbr-bsdf](https://github.com/adobe/openpbr-bsdf) | spec/notes |  | OpenPBR BSDF reference (revision not checked) | C | Apache-2.0 · port | 426 | 2026-08-24 | A small BSDF reference for checking Rodeo's path-tracer against OpenPBR. Apache-2.0. Pushed 2026-08-24. |
| [Autodesk/standard-surface](https://github.com/Autodesk/standard-surface) | spec/notes |  | Standard Surface white paper | CSS (document site) | Apache-2.0 · port | 349 | 2023-02-28 | The older shading model many archviz materials were authored against; useful for mapping legacy parameters. Apache-2.0. Pushed 2023-02-28. |

**Gaps:** No version history for OpenPBR revisions is checked here; Standard Surface versions not listed.

<sub>Searched: openpbr, autodesk standard surface, web: OpenPBR spec</sub>

## glTF material extensions

_Khronos Group · active_

**.gltf, .glb** — glTF 2.0 with material extensions (KHR_materials_*); extensions cover clearcoat, sheen, transmission, volume, IOR, specular and others · JSON or binary (GLB) · spec: published: https://github.com/KhronosGroup/glTF (extension specs in the repository)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| glTF 2.0 material extensions | 2017 onward (glTF 2.0); extensions added per release | extensionsUsed and extensions keys in the asset JSON | KhronosGroup/glTF | not re-read in this pass; the Khronos repository lists the extensions |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [KhronosGroup/glTF](https://github.com/KhronosGroup/glTF) | spec/notes | .gltf .glb | glTF 2.0 and its KHR_materials extensions (list not checked in this pass) | HTML (spec site) | CC-BY (from LICENSE) · facts; docs with credit | 7912 | 2026-12-04 | Rodeo already imports and exports glTF; the material extensions are the part of the import that carries materials into the Render Studio, so the list says which parameters are standard. Licence NOASSERTION (the repo carries its own licence files). Pushed 2026-12-04. |

**Gaps:** Per-extension version history and which extensions Rodeo's glTF importer reads were not checked in this pass.

<sub>Searched: gltf material extensions, KhronosGroup glTF, KHR_materials</sub>
