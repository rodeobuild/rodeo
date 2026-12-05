# Point clouds, GIS, civil, plant and energy

[← Format sources](README.md)

## E57 (open point-cloud standard)

_ASTM International (E2807) · active_

**.e57** — point cloud (scans, images, pose), XML section plus binary point data · custom binary (CRC-paged blocks) with an XML section · spec: published: https://www.astm.org/e2807-11r19e01.html (ASTM E2807, paid copy)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| E57 1.0 (ASTM E2807-11) | 2011-present (standard) | file header signature 'ASTM-E57' at offset 0, then major/minor version fields in the header | asmaloney/libE57Format, cry-inc/e57, OpenAEC-Foundation/open-bim-suite | libE57Format README (names ASTM E2807 standard, links the ASTM page); signature and version fields from the E57 standard, not re-read in a repo |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [asmaloney/libE57Format](https://github.com/asmaloney/libE57Format) | read+write | .e57 | E57 1.0 (ASTM E2807); library is at 3.x, README says version 2.0 started the library line | C++ | BSL-1.0 · port | 196 | 2026-11-26 | The reference C++ reader and writer for E57. Its CRC-paged container and XML section layout is the thing to check a Rodeo E57 reader against. Logic is the thing to learn from; copy only if the license allows (check the repo). Active, last push 2026-11-16. |
| [asmaloney/libE57Format-test-data](https://github.com/asmaloney/libE57Format-test-data) | test-files | .e57 | E57 1.0 sample files | none | CC0-1.0 · port | 1 | 2026-08-27 | CC0 E57 sample files to test an E57 reader against without downloading anything from a vendor. Sample files only; not checked file by file. |
| [cry-inc/e57](https://github.com/cry-inc/e57) | read+write | .e57 | E57 1.0 (as its README says: reading and writing E57) | Rust | MIT · port | 46 | 2026-12-04 | A pure Rust reader and writer with no C++ dependency, the same crate line (e57 0.11) that OpenAEC's open-bim-suite pins. Rodeo is TypeScript and WebAssembly, so a Rust crate could be compiled to WASM if the license fits. Active, last push 2026-12-04. The link to this repo is by the crate name e57 0.11 in open-bim-suite's Cargo.toml; the crate's source repo was confirmed by its README, not by the crates.io page. |
| [davidcaron/pye57](https://github.com/davidcaron/pye57) | read+write | .e57 | E57 1.0 via its bindings (not checked in source) | Python | MIT · port | 110 | 2026-11-21 | A Python-side reference for reading E57 structure in a scripting context; little use to a browser app beyond checking results. Active, last push 2026-10-14. |
| [ryanfb/e57tools](https://github.com/ryanfb/e57tools) | read+write | .e57 | E57 1.0 via libE57Format | C++ | MIT (from LICENSE) · port | 7 | 2021-07-28 | Command-line tools built on libE57Format, useful as a conversion check. Small project. |
| [sariug/E57Viewer](https://github.com/sariug/E57Viewer) | read | .e57 | not stated | not checked | none · facts only | 5 | 2021-03-20 | A small independent reader, a second opinion on how E57 structure is walked. Last push 2023-11-30; not maintained. |
| [DURAARK/E57Lib.NET](https://github.com/DURAARK/E57Lib.NET) | read+write | .e57 | E57 1.0 per repo description ('CITA E57Lib.NET / E57 reader/writer') | C# | none · facts only | 2 | 2016-01-29 | A .NET reader for comparison only. Last push 2021-03-06; probably stale. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .e57 | E57 1.0 via the e57 0.11 crate | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | The adapter is the example of how a Rodeo reader could call a Rust crate and copy its model into the app. Its reader is in a crate, not the app. Repo's license file is LGPL-3.0 (LICENSE text), GitHub API shows NOASSERTION. |
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read+write | .e57 | E57 read and write (versions not stated in the README) | Rust | Apache-2.0 · port | 0 | 2026-11-04 | A converter that handles E57 with the other point formats; useful to check output against. Apache-2.0 or MIT (LICENSE-APACHE and LICENSE-MIT files). |
| [PDAL/PDAL](https://github.com/PDAL/PDAL) | read | .e57 | E57 1.0 via its e57 plugin (plugins/e57 in the repo tree) | C++ | BSD (from LICENSE) · port | 1449 | 2026-12-05 | PDAL is a point-cloud pipeline library; its E57 plugin is another reader to compare against. Large project; the plugin is optional. |

**Gaps:** E57 extensions (e.g. image and pose extensions beyond the base 1.0 schema) are not separated in any repo found here; no repo tested against E57 files written by Faro, Leica or Trimble specifically.

<sub>Searched: gh search repos 'e57 reader', gh search repos 'libe57format', gh search repos 'pye57' (via search results), WebSearch for E57 readers</sub>

## LAS / LAZ / COPC (ASPRS, LASzip, Hobu)

_ASPRS (LAS), LASzip (LAZ), Hobu (COPC) · active_

**.las, .laz** — point cloud (lidar and scan points with attributes) · custom binary (header + VLRs + point records); LAZ is the LASzip-compressed variant · spec: published: ASPRS LAS specification (repo ASPRSorg/LAS holds the spec); LASzip is public

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LAS 1.0-1.4 | 2003-2011 (ASPRS spec versions) | bytes 0-3 are 'LASF'; version major at byte 24 and minor at byte 25 of the public header block | gadomski/las-rs, laspy/laspy, LAStools/LAStools, EPCCdev/EPCC, OpenAEC-Foundation/open-bim-suite | LAS spec repo ASPRSorg/LAS (existence checked; byte offsets from the ASPRS spec, not re-read in a repo); laspy README: 'matching specification 1.0-1.4'; EPCC README: 'Versions 1.0 to 1.4 are read; 1.2 or 1.4 is written' |
| LAZ (LASzip compressed LAS) | 2011-present | LAS header with a LASzip VLR (user id 'laszip encoded') | LASzip/LASzip, laz-rs/laz-rs, hobuinc/laz-perf, tmontaigu/laszip-python, EPCCdev/EPCC | repo descriptions (laz-rs: 'Rust implementation/translation of LAZ (Laszip) compression'); VLR user id from the LASzip docs, not re-read |

**.copc.laz** — point cloud, cloud-optimised octree of LAZ · LAZ with COPC VLRs · spec: published: https://copc.io (repo copcio/copcio.github.io, COPC 1.0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| COPC 1.0 | 2022-present (spec) | a COPC info VLR (user id 'copc') at the start of the VLRs; octree in its EVLRs | copcio/copcio.github.io, connormanning/copc.js, pka/copc-rs, RockRobotic/copc-lib, 360-geo/copc-converter, hobuinc/copc-validator, OpenAEC-Foundation/open-bim-suite | copcio spec README: 'This document defines Cloud Optimized Point Cloud (COPC) version 1.0'; open-bim-suite architecture doc: 'COPC ... the las crate's COPC reader' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [gadomski/las-rs](https://github.com/gadomski/las-rs) | read+write | .las .laz | LAS 1.0-1.4 (ASPRS) | Rust | MIT · port | 107 | 2026-11-23 | The Rust LAS reader that open-bim-suite pins; a model for a Rodeo LAS reader's header and point-format handling. MIT, last push 2026-11-23. |
| [laspy/laspy](https://github.com/laspy/laspy) | read+write | .las .laz | LAS 1.0-1.4 (README: 'matching specification 1.0-1.4') | Python | BSD (from LICENSE) · port | 511 | 2026-05-30 | Clean Python reference for point formats and header fields in LAS 1.0-1.4. 511 stars, last push 2026-11-28. |
| [LASzip/LASzip](https://github.com/LASzip/LASzip) | read+write | .laz | LASzip (LAZ) compression for LAS 1.0-1.4 | C++ | Apache-2.0 · port | 242 | 2026-10-26 | The reference LAZ compressor. A Rodeo LAZ reader has to match its arithmetic-coding layout. Active, last push 2026-11-28. |
| [laz-rs/laz-rs](https://github.com/laz-rs/laz-rs) | read+write | .laz | LAZ (LASzip) as the README describes; LAS 1.0-1.4 point formats | Rust | Apache-2.0 (from LICENSE) · port | 45 | 2026-11-08 | A Rust LAZ codec, the one the las crate uses for its laz feature; could be compiled to WASM. Last push 2026-11-08. |
| [hobuinc/laz-perf](https://github.com/hobuinc/laz-perf) | read+write | .laz | LAZ (LASzip) format | C++ and JavaScript | Apache-2.0 · port | 108 | 2026-12-01 | A JavaScript-capable LAZ decoder: the one most relevant to a browser build of Rodeo. Last push 2026-12-05. |
| [tmontaigu/laszip-python](https://github.com/tmontaigu/laszip-python) | read+write | .laz | LASzip | Python | MIT · port | 4 | 2025-12-31 | Python bindings only; a way to test LAZ output against the reference. Last push 2025-12-31. |
| [LAStools/LAStools](https://github.com/LAStools/LAStools) | read+write | .las .laz .pts .ptx | LAS 1.0-1.4 and LAZ; PTS and PTX converted to LAS by txt2las with input-type flags | C++ | custom · check | 1077 | 2026-11-23 | Tools for point-cloud conversions; txt2las shows how PTS and PTX are mapped to LAS fields. License is a custom one (GitHub API NOASSERTION); check LICENSE before reusing code. Last push 2026-11-23. |
| [ASPRSorg/LAS](https://github.com/ASPRSorg/LAS) | spec/notes | .las | LAS 1.0-1.4 spec text | none | none · facts only | 181 | 2026-05-21 | The primary source for every LAS header and point-record field. Last push 2026-05-21. |
| [copcio/copcio.github.io](https://github.com/copcio/copcio.github.io) | spec/notes | .copc.laz | COPC 1.0 | none | MIT · port | 145 | 2026-08-18 | The COPC spec itself; the octree and info VLR layout Rodeo would need to stream a LAZ file. Last push 2026-12-02. |
| [connormanning/copc.js](https://github.com/connormanning/copc.js) | read | .copc.laz | COPC 1.0 (range reads in the browser) | TypeScript | MIT · port | 65 | 2026-08-10 | The most relevant reader for Rodeo: TypeScript, MIT, reads COPC by HTTP range request, so a huge scan can open without loading all of it. Last push 2026-08-10. |
| [pka/copc-rs](https://github.com/pka/copc-rs) | read+write | .copc.laz | COPC 1.0 | Rust | Apache-2.0 · port | 26 | 2026-07-19 | A Rust COPC writer; a model for writing the info VLR and octree. Last push 2026-11-06. |
| [RockRobotic/copc-lib](https://github.com/RockRobotic/copc-lib) | read+write | .copc.laz | COPC 1.0 | C++ | BSD (from LICENSE) · port | 64 | 2026-11-09 | A C++ reader and writer, a second opinion on the octree layout. Last push 2026-11-06. |
| [360-geo/copc-converter](https://github.com/360-geo/copc-converter) | write | .las .laz .copc.laz | LAS/LAZ to COPC 1.0 | not checked | MIT · port | 33 | 2026-11-27 | A fast LAS-to-COPC writer; useful to make COPC test files. MIT, last push 2026-12-01. |
| [hobuinc/copc-validator](https://github.com/hobuinc/copc-validator) | read | .copc.laz | COPC 1.0 validation | TypeScript | MIT · port | 7 | 2026-06-01 | A TypeScript validator that can run in a browser: checks a COPC file against the spec. Last push 2026-08-27. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .las .laz .copc.laz .pts .ptx .pcd .xyz | LAS 1.0-1.4 and LAZ via the las crate, COPC via the crate's COPC reader; point counts limited by the app | Rust (WebGPU viewer) | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | Shows how a viewer chooses octree levels for a point limit on COPC and reads PTX in the app itself. PTX and PTS logic is the part to compare with a Rodeo reader. LGPL-3.0 per the LICENSE file; GitHub API shows NOASSERTION. |
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read+write | .las .laz .copc.laz | LAS 1.0-1.4 read; 1.2 or 1.4 written; LAZ and COPC read and written | Rust | Apache-2.0 · port | 0 | 2026-11-04 | A converter across LAS, LAZ and COPC; output to check against. Apache-2.0 or MIT. |

**Gaps:** No open LAS 1.4 extra-bytes or waveform-packet test files were found in these repos; no repo covers LAS 1.0 files written by old scanners specifically.

<sub>Searched: gh search repos 'copc', gh search repos 'laszip', gh search repos 'laz-perf', gh search repos 'las point cloud parser' (no results), gh api verification of LASzip, laz-rs, laz-perf, laspy, las-rs, copc.js, copc-rs, copc-lib, copc-converter, copc-validator, copcio spec</sub>

## Autodesk ReCap

_Autodesk · active_

**.rcs, .rcp** — .rcs = one indexed single-scan point cloud; .rcp = project file linking scans · custom binary (.rcs); .rcp is a project file (reported as a zip with XML inside by a forum user, unverified) · spec: closed (Autodesk Reality SDK, registered developers only); no published spec found

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ReCap RCS/RCP (current) | not stated | not established from public sources | hallko1234/rcs-export-plugin, EPCCdev/EPCC | EPCC README: 'RCS ... An indexed single-scan point cloud format' and 'One scan per file; project files that group several scans are not written'; hallko1234 README: reads RCS through Autodesk's AdskRcExport.dll |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [hallko1234/rcs-export-plugin](https://github.com/hallko1234/rcs-export-plugin) | read | .rcs | RCS as read by Autodesk's own DLL; no version table in the repo | C# (AutoCAD .NET plug-in) | MIT · port | 0 | 2026-02-18 | Facts only: confirms the RCS point data can be read without ReCap Pro through the shipped DLL. Nothing here is a format reader Rodeo can reuse. MIT, last push 2026-02-18. Wraps a closed vendor DLL; do not ship the DLL. |
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read+write | .rcs | RCS read and written by EPCC; its own fixed layout for written files; 'tested with one consuming application only' | Rust | Apache-2.0 · port | 0 | 2026-11-04 | The only open RCS reader and writer found; grid and cell facts (1 mm position grid) are the thing to check against Rodeo's own reader if one is written. Apache-2.0 or MIT. RCP project files are not read. |

Closed SDKs (context only, nothing to ship): [Autodesk Reality Solutions SDK (RCP/RCS)](https://help.autodesk.com/cloudhelp/ENU/Reality-Capture/files/Product_Overview/recap_sdk.html) (Reads spatial data, range images and metadata in RCP/RCS; a separate read-write DLL was free for registered ADN members (2017-era forum post)); [AdskRcExport.dll (ReCap point iterator)](https://github.com/hallko1234/rcs-export-plugin) (shipped with AutoCAD; the plugin calls it by P/Invoke, reads points without ReCap Pro).

**Gaps:** .rcp project layout and all RCS version markers are not public; no open reader handles .rcp.

<sub>Searched: gh search repos 'rcs point cloud' (hallko1234, EPCC), gh search repos 'rcs recap' (rate limit, no result), WebSearch 'Autodesk ReCap .rcs .rcp file format reader open source github'</sub>

## FARO SCENE

_FARO · active_

**.fls, .fws, .lsproj** — .fls = scan (points); .fws = workspace; .lsproj = SCENE project · closed binary · spec: closed (FARO LS SDK, Developer Manual on knowledge.faro.com)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| FARO FLS (scanner firmware generations) | not stated publicly | not established from public sources | — | FARO warned that a newer FocusS/FocusM revision brought a new raw format (per the Leica import note cited in search) |

No open-source projects found.

Closed SDKs (context only, nothing to ship): [FARO LS SDK](https://knowledge.faro.com/Software/FARO_SCENE/SCENE/Developer_Manual_for_the_FARO_LS_SDK) (reads FLS and FWS scan points; CloudCompare reports the bundled copy is old and deprecated); [FARO SCENE Standalone API](https://knowledge.faro.com/Software/FARO_SCENE/SCENE/FARO_SCENE_Standalone_API) (import and export of LSProj, FLS and CPE per FARO).

**Gaps:** No open reader or writer for .fls, .fws or .lsproj found; the newer raw scanner format is said to need the SDK, which the vendor no longer shares (per Leica's import note). Navisworks and CloudCompare read it through their own or old SDK copies.

<sub>Searched: WebSearch 'FARO .fls scan file format reader github', gh search repos 'faro fls scan' (rate limit, no result), gh search repos 'fls faro' (no result after reset)</sub>

## Leica Cyclone

_Leica Geosystems (Hexagon) · active_

**.lgs, .ptx, .pts, .ptg** — .lgs = Cyclone project/HDS container (REGISTER 360 PLUS publishes it); .ptx = text scan with transform; .pts = text points; .ptg = binary points · .ptx and .pts are text; .ptg is binary; .lgs is a single-file project container · spec: partial: Leica Cyclone docs list the formats (https://rcdocs.leica-geosystems.com/cyclone-register-360/latest/supported-file-formats); LGSX SDK is closed (https://rcsdk.leica-geosystems.com)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PTX / PTS text clouds | long-standing | PTX: first line point count and column count, then 4x4 transform matrices, then rows of points; PTS: first line point count | LAStools/LAStools, EPCCdev/EPCC, OpenAEC-Foundation/open-bim-suite, Zakir0vT/PTXSegmentator | LAStools mailing-list thread on PTX/PTS layout (linked from the search results); open-bim-suite README lists PTS and PTX; EPCC README lists PTS |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .ptx .pts | PTX and PTS as the README lists them; no version table | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | A PTX reader in the same kind of app Rodeo is; the adapter can be compared with Rodeo's own import path. LGPL-3.0 (LICENSE file). |
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read+write | .pts | PTS read and written (text) | Rust | Apache-2.0 · port | 0 | 2026-11-04 | Converter that writes PTS, useful to produce test PTS files. Apache-2.0 or MIT. |
| [Zakir0vT/PTXSegmentator](https://github.com/Zakir0vT/PTXSegmentator) | read+write | .ptx | PTX (large files split into pieces) | not checked | GPL-3.0 · port | 3 | 2019-10-08 | Shows how big PTX files are split: useful for a streaming PTX reader. GPL-3.0; last push 2019-10-08; old. |
| [LAStools/LAStools](https://github.com/LAStools/LAStools) | read | .pts .ptx | PTS and PTX as input to txt2las | C++ | custom · check | 1077 | 2026-11-23 | Conversion mapping into LAS fields. Custom license; check before reusing. |

Closed SDKs (context only, nothing to ship): [LGSX SDK](https://rcsdk.leica-geosystems.com/available-sdks/latest/lgsx-sdk) (Leica's SDK page for LGS/LGSX; no format detail in the snippet seen).

**Gaps:** No open reader for .lgs or .ptg; the PTX layout is described only in forum and mailing-list posts, not an official public spec. The LGSX SDK is closed.

<sub>Searched: WebSearch 'Leica Cyclone .lgs .ptx .pts .ptg format specification parser github', gh search repos 'ptx point cloud' (found PTXSegmentator), gh search repos 'leica ptx cyclone' (rate limit, no result)</sub>

## Trimble RealWorks / Trimble Access

_Trimble · active_

**.tzf, .rwcx, .rwp, .sdb** — .tzf = one scan; .rwcx = RealWorks cloud; .rwp = RealWorks project; SdeDatabase.sdb = Trimble Access scan database · TZF: structured scan with JPEG and zlib tiles; RWCX: point cloud; RWP: project file; SDB: database · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| TZF / RWCX / RWP / SDB as read by EPCC | not stated | not established from public sources | EPCCdev/EPCC | EPCC README 'About the Trimble formats (experimental, read only)'; says tiles compressed other than zlib or JPEG are refused |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read | .tzf .rwcx .rwp .sdb | TZF, RWCX, RWP and SDB read; experimental; tested on a small number of projects | Rust | Apache-2.0 · port | 0 | 2026-11-04 | The only open reader found for TZF and RWCX: a reference for how a Rodeo TZF reader would treat the JPEG and zlib tiles and the placed-station model of RWP. Read only; RealWorks' pieces-of-cloud duplicate rule is documented in the README. |

**Gaps:** No open writer; no open reader for files beyond TZF, RWCX and project files; SDB version markers unknown.

<sub>Searched: gh search repos 'trimble tzf' (rate limit, no result), gh search repos 'rwcx' (via EPCC README)</sub>

## Bentley Pointools

_Bentley Systems · unknown (Bentley product; not checked)_

**.pod** — point cloud database (POD) · closed binary · spec: closed

No open-source projects found.

**Gaps:** No open reader for .pod found; Pointools' SDK is not checked here.

<sub>Searched: gh search repos 'pod pointools' (no result), gh search repos 'pointools' (not run after rate limit)</sub>

## Matterport

_Matterport · active_

**.e57 export, mesh/point export** — 3D capture exports from the Matterport cloud (E57 and mesh exports per the product) · exports only; the capture itself is a cloud service · spec: closed

No open-source projects found.

**Gaps:** No open Matterport capture reader found; the only route found is E57 export, covered under the E57 entry.

<sub>Searched: gh search repos 'matterport e57' (no result)</sub>

## Potree

_Potree project (open source) · active_

**.potree folder (metadata.json, octree.bin, hierarchy.bin)** — point cloud octree folder for the Potree web viewer · folder of binary octree and JSON metadata · spec: partial: PotreeConverter README on version 2.0 layout

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Potree 2.0 format (PotreeConverter 2.0) | 2020-present | metadata.json with version field (not checked) | potree/PotreeConverter, potree/potree, EPCCdev/EPCC | PotreeConverter README: 'Version 2.0 is a complete rewrite'; 'Potree viewer is scheduled to make the major step to version 2.0'; the 2.0 converter output is said to be read by Potree 1.7 |
| Potree 1.7 format | 2016-2020 | not checked | potree/PotreeConverter | PotreeConverter README: 'a very different format than previous iterations' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [potree/PotreeConverter](https://github.com/potree/PotreeConverter) | write | .potree folder | Potree 2.0 (current), older 1.x converters referenced in the README | C++ | BSD-2-Clause · port | 824 | 2026-11-02 | The octree layout for a web point cloud viewer; the one Rodeo would compare to COPC for browser streaming. BSD-2-Clause (GitHub API). |
| [potree/potree](https://github.com/potree/potree) | read | .potree folder | Potree 2.x viewer format | JavaScript | BSD (from LICENSE) · port | 5695 | 2026-11-20 | A browser reader for the octree folder; compare its loader to copc.js. Last push 2026-11-20. |
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read+write | .potree folder | Potree output as a folder | Rust | Apache-2.0 · port | 0 | 2026-11-04 | Another writer to compare against. Apache-2.0 or MIT. |

**Gaps:** Potree 1.7 readers and the 1.x metadata version field were not checked in source.

<sub>Searched: gh search repos 'potree' (via PotreeConverter/potree verification), gh api verification of potree/PotreeConverter and potree/potree</sub>

## PCD (Point Cloud Library)

_Point Cloud Library (PCL) · active_

**.pcd** — point cloud (ASCII, binary, compressed binary) · text header then ASCII or binary data · spec: published: PCL docs (pcd format), repo PointCloudLibrary/pcl

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PCD 0.7 (PCL) | 2011-present | first line '# .PCD v0.7 - Point Cloud Data file format' (not re-read here) | PointCloudLibrary/pcl, EPCCdev/EPCC, OpenAEC-Foundation/open-bim-suite | PCL repo existence checked; header line from PCL's public PCD documentation; EPCC README lists PCD binary or text and compressed files read |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [PointCloudLibrary/pcl](https://github.com/PointCloudLibrary/pcl) | read+write | .pcd | PCD 0.7 header (ASCII, binary, binary_compressed) | C++ | BSD (from LICENSE) · port | 11244 | 2026-11-14 | The reference PCD reader and writer; the header fields and the compressed layout are the facts to learn from. Last push 2026-11-14. |
| [EPCCdev/EPCC](https://github.com/EPCCdev/EPCC) | read+write | .pcd | PCD binary, text, compressed read | Rust | Apache-2.0 · port | 0 | 2026-11-04 | Converter for PCD test files. Apache-2.0 or MIT. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .pcd | PCD as the README lists it | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | Another in-app PCD reader to compare. LGPL-3.0. |

**Gaps:** No version history for PCD beyond the 0.7 header; PCL's own docs are the only source.

<sub>Searched: gh search repos 'pcd' (via PCL verification), gh api verification of PointCloudLibrary/pcl</sub>

## 3D Tiles and I3S

_OGC / Cesium (3D Tiles); Esri and OGC (I3S) · active_

**.json (tileset.json), .b3dm, .i3dm, .pnts, .cmpt, .slpk** — streaming 3D tiles (meshes, instances, points); I3S scene layers (.slpk package) · tileset JSON plus binary tile files; .slpk is a zip package of I3S resources · spec: published: https://github.com/CesiumGS/3d-tiles (3D Tiles 1.0/1.1); https://github.com/Esri/i3s-spec (I3S)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| 3D Tiles 1.0 and 1.1 | not stated | tileset.json asset.version field ('1.0' or '1.1') | CesiumGS/3d-tiles, OpenAEC-Foundation/3d-tiles-dll, OpenAEC-Foundation/open-bim-suite | 3d-tiles-dll README: 'Rust reader for 3D Tiles 1.0 and 1.1 (b3dm, i3dm, pnts, cmpt, glTF tiles)'; asset.version from the 3D Tiles spec |
| I3S scene layer packages (.slpk) | 2017-present (spec) | I3S version field in the layer JSON (not checked) | Esri/i3s-spec, jasper-gis/i3s-slpk-inspector | Esri/i3s-spec repo exists; jasper-gis/i3s-slpk-inspector README (a Chinese-language SLPK quality checker, no version table seen) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [CesiumGS/3d-tiles](https://github.com/CesiumGS/3d-tiles) | spec/notes | .json (tileset.json) .b3dm .i3dm .pnts .cmpt | 3D Tiles 1.0 and 1.1 | none | none · facts only | 2657 | 2026-12-04 | The spec for tileset and tile formats Rodeo would read or write. Last push 2026-12-04. |
| [OpenAEC-Foundation/3d-tiles-dll](https://github.com/OpenAEC-Foundation/3d-tiles-dll) | read | .json (tileset.json) .b3dm .i3dm .pnts .cmpt .terrain | 3D Tiles 1.0 and 1.1; quantized-mesh terrain | Rust | LGPL-3.0 · port | 0 | 2026-11-18 | A pure Rust reader laid out as core/model/read crates; the open-bim-suite architecture doc names it as the model for moving formats out of the app. LGPL-3.0 (GitHub API). Pinned by git revision in open-bim-suite. |
| [Esri/i3s-spec](https://github.com/Esri/i3s-spec) | spec/notes | .slpk | I3S (Scene Layer) spec | none | CC-BY (from LICENSE) · facts; docs with credit | 341 | 2025-01-31 | The spec for SLPK contents; the only I3S reference found. Last push 2025-01-31. |
| [jasper-gis/i3s-slpk-inspector](https://github.com/jasper-gis/i3s-slpk-inspector) | read | .slpk | not stated | not checked | none · facts only | 0 | 2026-04-03 | A quality checker for SLPK packages: shows which files a valid package holds. Last push 2026-04-03; license none. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .json (tileset.json) .b3dm .i3dm .pnts .cmpt | 3D Tiles 1.0 and 1.1 through 3d-tiles-dll | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | Shows the adapter pattern and how it places glTF tiles. LGPL-3.0 (LICENSE file). |

**Gaps:** I3S beyond the spec and one SLPK checker: no open I3S reader found. No open reader found for 3D Tiles 1.1 implicit tiling beyond 3d-tiles-dll.

<sub>Searched: gh search repos 'i3s slpk' (one result), gh search repos '3d tiles reader' (rate limit, no result), gh api verification of CesiumGS/3d-tiles, Esri/i3s-spec, 3d-tiles-dll</sub>

## RealityCapture

_Capturing Reality (Epic Games) · active_

**.rcproj, .dat (per-model data), .rcalign, .rcm** — photogrammetry project: image paths, camera, mesh and point data · project file plus companion .dat files; .rcproj is text-like (not verified) · spec: closed

No open-source projects found.

**Gaps:** No open reader or writer for .rcproj or its .dat files. Epic's knowledge base notes image paths can be re-linked by editing the .rcproj file (vendor/community note, not a format spec).

<sub>Searched: WebSearch 'RealityCapture rcproj file format reverse engineering github', gh search repos 'rcproj realitycapture' (rate limit, no result)</sub>

## Agisoft Metashape

_Agisoft (Metashape, formerly PhotoScan) · active_

**.psx, .psz** — .psx = project XML; .psz = project archive · .psx is XML; .psz is a zip archive with doc.xml inside (PRONOM describes it as zip-based) · spec: partial: PRONOM entries fmt/1502 (.psz) and fmt/1503 (.psx); DANS page on the format

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Metashape / PhotoScan PSX projects | PhotoScan through Metashape (not separated by release here) | PSX XML header pointing to project.zip (PRONOM fmt/1503) | gitlab.com/dodgyville/pypsxlib | PRONOM fmt/1502 and fmt/1503 (WebSearch); pypsxlib GitLab project page (WebFetch): 'Unofficial python library for reading, writing and managing Agisoft Photoscan/Metashape PSX projects'; MIT; README on the page says PSX only, not PSZ |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [gitlab.com/dodgyville/pypsxlib](https://gitlab.com/dodgyville/pypsxlib) | read+write | .psx | Metashape/PhotoScan PSX projects (PSZ not stated) | Python |  |  |  | The only open PSX reader found; reading a PSX XML tree and its chunk zips is the fact to take from it. Off GitHub (GitLab). Off-GitHub URL recorded so covered_by matches. |

Closed SDKs (context only, nothing to ship): [Metashape Python API](https://www.agisoft.com/) (a documented scripting API for the app itself, not a file SDK).

**Gaps:** Only pypsxlib found; it is on GitLab, not GitHub, and covers PSX only. PSZ (zip with doc.xml) is described by PRONOM but no open reader was found. No GitHub repo found. Its GitLab URL is recorded in repos and covered_by.

<sub>Searched: WebSearch 'Agisoft Metashape psx psz file format parser github', gh search repos 'psx metashape' (no result), WebFetch https://gitlab.com/dodgyville/pypsxlib (page loads)</sub>

## Pix4D (Pix4Dmapper / Pix4Dcloud)

_Pix4D · active_

**.p4d** — Pix4D project (images, settings, outputs) · closed (not verified) · spec: closed

No open-source projects found.

**Gaps:** No open reader for .p4d found. dmckinno/pix4d_client is a client for the Pix4D Cloud API, not a project reader, so it is not listed as a format repo.

<sub>Searched: gh search repos 'pix4d' (no project-format repo found), gh search repos 'pix4d p4d' (rate limit, no result)</sub>

## Esri Shapefile

_Esri · active (old format, still common)_

**.shp, .shx, .dbf, .prj** — vector features (points, lines, polygons) with a dBASE attribute table · custom binary (.shp), dBASE (.dbf) · spec: published: Esri Shapefile Technical Description (1998)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ESRI Shapefile | 1998-present | file code 9994 big-endian at offset 0 in .shp | OSGeo/shapelib, georust/shapefile, OpenAEC-Foundation/open-bim-suite, OSGeo/gdal | Rodeo VERSIONS.md lists one version; shapefile crate description in open-bim-suite Cargo.toml: 'Shapefiles with their .dbf attributes' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [OSGeo/shapelib](https://github.com/OSGeo/shapelib) | read+write | .shp .shx .dbf | the one Esri shapefile format | C | GPL (version unstated) (from LICENSE) · check | 163 | 2026-11-13 | The C reference reader for .shp and .dbf; the file rules Rodeo's own reader needs (big-endian code, record layout) are here. Last push 2026-11-13; OSGeo. |
| [georust/shapefile](https://github.com/georust/shapefile) | read+write | .shp .dbf | one format | Rust | none · facts only | 8 | 2019-01-27 (archived) | A small Rust reader; reference only. Archived since 2019-01-27. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .shp .dbf | one format | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | Shows the code-page handling for .dbf via encoding_rs. LGPL-3.0. |
| [OSGeo/gdal](https://github.com/OSGeo/gdal) | read+write | .shp .dbf | one format | C++ | MIT (from LICENSE) · port | 6194 | 2026-12-05 | Reference for the many attribute and projection edge cases. MIT-style license per GDAL README. |

**Gaps:** None known for the base format; no open project covers the .shp.xml or other Esri sidecars beyond GDAL.

<sub>Searched: gh api verification of OSGeo/shapelib, georust/shapefile, open-bim-suite Cargo.toml grep</sub>

## Esri File Geodatabase (.gdb) and ArcGIS packages

_Esri · active_

**.gdb (folder)** — geodatabase of feature classes and tables · folder of .gdbtable and .gdbtablx files (SQLite-like container not used) · spec: closed; Esri publishes the File Geodatabase API SDK

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| File Geodatabase API 1.4 | ArcGIS 10.x onward (SDK label) | not checked | Esri/file-geodatabase-api, frett27/jfgdb, cartologic/fgdb2postgis, philiporlando/fgdb_to_gpkg, OSGeo/gdal | repo 'FileGeodatabaseAPI_1.4 (1.4.0.183)' in its description; jfgdb README embeds FileGeodatabaseAPI 1.4 |

**.lpk, .mpk, .aprx** — .lpk = layer package; .mpk = map package; .aprx = ArcGIS Pro project · .lpk/.mpk are zip packages; .aprx is a project package (not verified) · spec: closed

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Esri/file-geodatabase-api](https://github.com/Esri/file-geodatabase-api) | read+write | .gdb | FileGeodatabaseAPI 1.4 (1.4.0.183) | C++ (closed binaries) | Apache-2.0 · port | 182 | 2026-11-25 | Facts only: the API defines the feature class and field types. Its code is a closed SDK; do not copy binaries. Apache-2.0 repo; last push 2026-11-25. |
| [OSGeo/gdal](https://github.com/OSGeo/gdal) | read | .gdb | the OpenFileGDB driver reads .gdb without the Esri SDK | C++ | MIT (from LICENSE) · port | 6194 | 2026-12-05 | The open reader that needs no Esri SDK: the best place to learn the .gdbtable layout from. MIT-style per GDAL. |
| [cartologic/fgdb2postgis](https://github.com/cartologic/fgdb2postgis) | read | .gdb | Esri File Geodatabase (version not stated) | Python | MIT · port | 30 | 2025-03-17 | A converter that shows feature-class listing; reference only. MIT, last push 2025-03-17. |
| [frett27/jfgdb](https://github.com/frett27/jfgdb) | read+write | .gdb | FileGeodatabaseAPI 1.4 | Java | Apache-2.0 · port | 16 | 2022-06-06 | Wrapper only; not a format reader Rodeo can use. Apache-2.0; last push 2022-06-06. |
| [philiporlando/fgdb_to_gpkg](https://github.com/philiporlando/fgdb_to_gpkg) | read | .gdb | Esri File Geodatabase to GeoPackage | Python | GPL-3.0 · port | 6 | 2026-10-25 | Converts gdb to gpkg; useful as a conversion check. GPL-3.0; last push 2026-10-25. |
| [bgtdevhub/fgdb-mcp-server](https://github.com/bgtdevhub/fgdb-mcp-server) | read | .gdb | Esri databases (SDE and GDB) | not checked | MIT · port | 11 | 2026-04-09 | Not a format reader for Rodeo; listed for completeness. MIT, last push 2026-04-09. |

Closed SDKs (context only, nothing to ship): [Esri File Geodatabase API](https://github.com/Esri/file-geodatabase-api) (Apache-2.0 repo; the API binaries are under Esri's File Geodatabase licence, which jfgdb's README says must be agreed to).

**Gaps:** No open reader for .lpk, .mpk or .aprx. The .gdb layout per version is only known through GDAL's OpenFileGDB and the closed API.

<sub>Searched: gh search repos 'file geodatabase reader' (no result), gh search repos 'fgdb' (found fgdb2postgis, jfgdb, fgdb_to_gpkg, fgdb-mcp-server), gh search repos 'lpk arcgis' (no result), gh api verification of Esri/file-geodatabase-api, OSGeo/gdal openfilegdb path</sub>

## CityGML

_OGC · active_

**.gml, .xml** — 3D city model (GML application schema) · XML (GML) · spec: published: OGC CityGML standard (3.0 conceptual model cited by citygml4j README)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CityGML 1.0 | 2008 | namespace http://www.opengis.net/citygml/1.0 | citygml4j/citygml4j, 3dcitydb/importer-exporter | citygml4j README: 'CityGML 3.0, 2.0, and 1.0'; 3DCityDB README: 'Support for CityGML 2.0 and 1.0' |
| CityGML 2.0 | 2012 | namespace http://www.opengis.net/citygml/2.0 | citygml4j/citygml4j, 3dcitydb/importer-exporter, OpenAEC-Foundation/open-bim-suite | citygml4j and 3DCityDB READMEs; open-bim-suite README lists CityGML; crates/suite-domain/src/loaders/citygml.rs |
| CityGML 3.0 | 2021 | namespace http://www.opengis.net/citygml/3.0 | citygml4j/citygml4j | citygml4j README: 'the CityGML 3.0 Conceptual Model'; 3DCityDB README lists 2.0 and 1.0 only |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [citygml4j/citygml4j](https://github.com/citygml4j/citygml4j) | read+write | .gml .xml | CityGML 3.0, 2.0 and 1.0 | Java | Apache-2.0 · port | 140 | 2026-11-24 | The only open repo found that covers CityGML 3.0 in code; its model is the list of classes for each version. Apache-2.0; last push 2026-11-24. |
| [3dcitydb/importer-exporter](https://github.com/3dcitydb/importer-exporter) | read+write | .gml .xml | CityGML 2.0 and 1.0 (and CityJSON 1.0 per the README) | Java | Apache-2.0 · port | 141 | 2026-08-11 | How CityGML maps to a database; reference for the 2.0 geometry handling. Apache-2.0 from 3.3.0 (earlier releases LGPL-3.0); last push 2026-08-11. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .gml | CityGML 2.0 (version handling not checked in source) | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | An in-browser-capable CityGML reader in the same language stack as Rodeo; it could be a model for a Rodeo CityGML import. LGPL-3.0 (LICENSE file). |

**Gaps:** No open CityGML 1.0 writer; CityGML 3.0 readers beyond citygml4j not found; no open Rust or TypeScript CityGML 3.0 reader found.

<sub>Searched: gh api verification of citygml4j/citygml4j, 3dcitydb/importer-exporter, gh search repos 'citygml 3.0 reader' (no result), gh search repos 'cityjson python reader' (no result), tudelft3d/citygml-tools and ISO-TC211/citygml checked by API (not found)</sub>

## CityJSON

_CityJSON community (3D BAG / TU Delft origin) · active_

**.json, .city.json** — 3D city model as JSON (CityGML-compatible) · JSON · spec: published: CityJSON specs repo (CC0)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CityJSON 1.0 / 1.1 | 2019-2021 | top-level 'version' field | cityjson/cjio, cityjson/specs, 3dcitydb/importer-exporter | cjio README: 'v1.1 and v1.0 files can be upgraded automatically'; 3DCityDB README 'Support for CityJSON 1.0' |
| CityJSON 2.0 | 2023-present | 'version': '2.0' | cityjson/cjio, cityjson/specs, OpenAEC-Foundation/open-bim-suite | cjio README: 'Currently it supports CityJSON v2.0'; cityjson/specs repo holds schemas and specs folders |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cityjson/specs](https://github.com/cityjson/specs) | spec/notes | .json | CityJSON 1.0, 1.1, 2.0 spec and schemas | none | CC0-1.0 · port | 128 | 2026-05-12 | Schemas for validating CityJSON; the best source for the JSON structure. CC0-1.0; last push 2026-05-12. |
| [cityjson/cjio](https://github.com/cityjson/cjio) | read+write | .json | CityJSON 2.0 read, 1.0 and 1.1 upgraded | Python | MIT · port | 151 | 2025-05-09 | Reference for upgrading 1.x to 2.0. MIT; last push 2025-05-09. |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .json | CityJSON as the README lists it (version not stated) | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | A CityJSON reader in a Rust viewer, close to what Rodeo could copy the logic of. LGPL-3.0. |
| [tudelft3d/val3dity](https://github.com/tudelft3d/val3dity) | read | .json .gml | validation of 3D primitives (ISO 19107) in CityJSON and CityGML inputs | C++ | GPL-3.0 · port | 114 | 2026-11-21 | Geometry validation rules for solids; checks a model before export. GPL-3.0; last push 2026-11-21. Not a format reader. |
| [3dcitydb/importer-exporter](https://github.com/3dcitydb/importer-exporter) | read+write | .json | CityJSON 1.0 (per README) | Java | Apache-2.0 · port | 141 | 2026-08-11 | CityJSON 1.0 to database mapping; reference only. Apache-2.0 from 3.3.0. |

**Gaps:** No open CityJSON 1.0 writer; the 'Extensions' and 'Appearance' extensions in cityjson/specs were not checked against any reader.

<sub>Searched: gh api verification of cityjson/specs, cityjson/cjio, tudelft3d/val3dity, gh search repos 'cityjson python reader' (no result)</sub>

## KML / KMZ

_Google (KML), OGC (KML 2.2 standard) · active_

**.kml, .kmz** — geographic placemarks, paths and overlays (KMZ is zipped KML) · XML (KML); KMZ is a zip with doc.kml · spec: published: OGC KML 2.2 (libkml README: 'Reference implementation of OGC KML 2.2')

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| KML 2.2 | 2008-present | root <kml xmlns='http://www.opengis.net/kml/2.2'> | google/libkml, mathieu17g/FastKML.jl, OSGeo/gdal | libkml description (reference implementation of OGC KML 2.2); FastKML.jl README: 'KMZ (zipped KML) support via a ZipArchives weak-dependency extension' |
| KML 2.3 | 2015 (OGC standard) | namespace kml/2.3 (not checked) | — | not verified in any repo here |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [google/libkml](https://github.com/google/libkml) | read+write | .kml .kmz | KML 2.2 | C++ | BSD (from LICENSE) · port | 98 | 2016-10-25 (archived) | The reference KML and KMZ reader and writer; Rodeo's KML export already writes 2.2, so the reference is what to test against. Archived since 2016-10-25. |
| [mathieu17g/FastKML.jl](https://github.com/mathieu17g/FastKML.jl) | read+write | .kml .kmz | KML 2.2 (KMZ via ZipArchives) | Julia | MIT · port | 0 | 2026-11-10 | A second KML and KMZ reader to compare. MIT; last push 2026-11-10. |
| [kf4x/KML-KMZ-Parser](https://github.com/kf4x/KML-KMZ-Parser) | read | .kml .kmz | not stated | not checked | none · facts only | 3 | 2014-04-05 | Small JSON-output parser; reference only. No license; last push 2014-04-05; stale. |
| [OSGeo/gdal](https://github.com/OSGeo/gdal) | read+write | .kml .kmz | KML 2.2 via GDAL's KML and libkml drivers | C++ | MIT (from LICENSE) · port | 6194 | 2026-12-05 | Another reader and writer to test KML output against. MIT-style per GDAL. |

**Gaps:** No open KML 2.3 reader found; libkml is archived.

<sub>Searched: gh search repos 'kml kmz parser' (two results), gh api verification of google/libkml</sub>

## GeoPackage

_OGC · active_

**.gpkg** — SQLite container for vector and raster geospatial data · SQLite · spec: published: https://www.geopackage.org/spec/ (repo opengeospatial/geopackage tracks the latest)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GeoPackage 1.0 (OGC adopted) and later revisions | 2014-present | application_id 'GPKG' and user_version in the SQLite header (per the spec, not re-read) | opengeospatial/geopackage, OSGeo/gdal | repo README: 'the GitHub repository ... tracks the latest version of the standard as it evolves ... version 1.0 has been adopted' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [opengeospatial/geopackage](https://github.com/opengeospatial/geopackage) | spec/notes | .gpkg | GeoPackage 1.0 and later revisions as the spec evolves | none | custom · check | 287 | 2026-11-10 | The spec for the tables Rodeo would read; a SQLite reader in the browser (sql.js) could read a gpkg. NOASSERTION (OGC); last push 2026-11-10. |
| [OSGeo/gdal](https://github.com/OSGeo/gdal) | read+write | .gpkg | GeoPackage 1.x as GDAL supports it | C++ | MIT (from LICENSE) · port | 6194 | 2026-12-05 | The reference reader and writer for GPKG features. MIT-style. |

**Gaps:** No separate GeoPackage library for TypeScript found in this search; the spec and GDAL are the open routes.

<sub>Searched: gh api verification of opengeospatial/geopackage, gh search repos 'geopackage' (not run after rate limit)</sub>

## LandXML

_LandXML.org (LandXML 1.x and 2.0) · active_

**.xml (LandXML)** — civil design exchange: surfaces (TIN), alignments, profiles, parcels · XML · spec: published: LandXML schema at landxml.org (not re-read)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LandXML 1.0 | 2002 | root <LandXML version='1.0'> or no version attribute | OpenAEC-Foundation/open-bim-suite | Rodeo docs/VERSIONS.md lists LandXML 1.0 to 2.0 (4 versions) as not yet supported |
| LandXML 1.2 and 2.0 | 2008-present | root <LandXML version='1.2'> or '2.0' | mac999/landxml_parser, nathancrews/LandXML2glTF, lekks/tin2dem, iskandern/KoTIN, lutraconsulting/qgis-landxml-mesh-plugin, OpenAEC-Foundation/open-bim-suite | nathancrews/LandXML2glTF README: 'Converts LandXML files versions 1.x-2.0'; open-bim-suite README lists LandXML and its loader landxml.rs |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | read | .xml | LandXML 1.x and 2.0 as the README lists it; surfaces through the mesher | Rust | LGPL-3.0 (from LICENSE) · port | 31 | 2026-12-03 | Reads LandXML surfaces into meshes in a Rust viewer: the closest comparison for a Rodeo LandXML import. LGPL-3.0. |
| [nathancrews/LandXML2glTF](https://github.com/nathancrews/LandXML2glTF) | read | .xml | LandXML 1.x to 2.0 | not checked | Apache-2.0 (from LICENSE) · port | 5 | 2024-06-30 | Shows how surfaces and faces map into glTF. NOASSERTION license; last push 2024-06-30. |
| [mac999/landxml_parser](https://github.com/mac999/landxml_parser) | read | .xml | not stated | not checked | none · facts only | 11 | 2026-07-13 | A small parser for comparison. No license; last push 2026-07-13. |
| [lekks/tin2dem](https://github.com/lekks/tin2dem) | read | .xml | LandXML TIN surfaces | not checked | MIT · port | 18 | 2025-11-10 | TIN to DEM logic; surface reading. MIT; last push 2025-11-10. |
| [iskandern/KoTIN](https://github.com/iskandern/KoTIN) | read | .xml .dxf | LandXML (version not stated) | not checked | Apache-2.0 · port | 7 | 2026-10-26 | A viewer that reads LandXML surfaces; reference. Apache-2.0; last push 2026-10-26. |
| [lutraconsulting/qgis-landxml-mesh-plugin](https://github.com/lutraconsulting/qgis-landxml-mesh-plugin) | read+write | .xml | LandXML surfaces both ways | Python | GPL-2.0 · facts (port only if "or later") | 7 | 2023-12-07 | Surface export to LandXML in a GIS mesh form. GPL-2.0-only (cannot copy, facts only); last push 2023-12-07. |

**Gaps:** LandXML 1.0 and 1.1 readers beyond open-bim-suite not found; no writer apart from the QGIS plug-in and CivilCraft (not checked for LandXML output).

<sub>Searched: gh search repos 'landxml' (ten results, verified), gh api verification of LandXML repos</sub>

## 12d Solution

_12d Solutions · active_

**.12da** — 12d project (surfaces, alignments, design data) · closed (not verified) · spec: closed

No open-source projects found.

**Gaps:** No open reader found. 12d exports LandXML, but that route is covered under LandXML.

<sub>Searched: not searched directly after the GitHub rate limit; LandXML searches cover its export route</sub>

## Trimble Business Center

_Trimble · active_

**.tbc (project), .tbp (project package)** — survey and civil project (points, surfaces, alignments) · closed · spec: closed

No open-source projects found.

**Gaps:** No open reader for .tbc. Note: '.tbp' in open-bim-suite is Project packages (Trimble-like) in the app's own reader, not verified as TBC. The tbc tree at github.com/jeremytammik/tbc is a blog about Autodesk APIs, not a reader.

<sub>Searched: gh search repos 'trimble tbc' (not run after rate limit), WebSearch 'Trimble Business Center file format'</sub>

## Bentley OpenRoads / InRoads

_Bentley Systems · active_

**.alg, .dtm, .tin** — .alg = alignments; .dtm/.tin = terrain surfaces; OpenRoads project data in the .dgn or ProjectWise · closed (InRoads .dtm and .tin are binary) · spec: closed

No open-source projects found.

**Gaps:** No open reader for .alg, .dtm or .tin. Only LandXML export exists as the open route (covered under LandXML).

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## Autodesk InfraWorks

_Autodesk · active_

**.sqlite** — InfraWorks model (SQLite database of features and surfaces) · SQLite · spec: closed (schema not published)

No open-source projects found.

**Gaps:** No open reader for the InfraWorks .sqlite schema found. It is SQLite, so any SQLite reader opens the file; the schema is Autodesk's.

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## Carlson

_Carlson Software · active_

**.crd (survey), .dwg/.dxf exports** — survey and civil (raw survey data, surfaces) · closed (not verified) · spec: closed

No open-source projects found.

**Gaps:** No open reader for Carlson's native files found; its LandXML and DXF exports are covered elsewhere.

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## AVEVA PDMS / E3D / Review

_AVEVA (Schneider) · active (PDMS retired in favour of E3D; Review continues)_

**.rvm, .att, .rev** — .rvm = binary model geometry; .att = attributes; .rev = review model with markups · custom binary (RVM, ATT); REV is binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| RVM / ATT (PDMS export) | 2000s-present | RVM header record 'HEAD' and version string in the first record (per cdyk parser sources) | cdyk/rvmparser, Anehta/PPEngine, Formal-Systems-Laboratory/rvm-parser, vegarringdal/rvm_parser_glb | cdyk/rvmparser README: 'Reads AVEVA PDMS binary RVM and attribute files'; its src has ParserRVM.cpp and ParserAtt.cpp; PPEngine README lists REV, RVM and VUE |
| REV (Review model) | not stated | not checked | Anehta/PPEngine | PPEngine README 'Supported formats: REV · RVM · STEP · VUE' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [cdyk/rvmparser](https://github.com/cdyk/rvmparser) | read+export | .rvm .att | AVEVA PDMS binary RVM and ATT files as the README states; PDMS version range not stated | C++ | MIT · port | 144 | 2025-08-25 | The best open RVM and ATT reader: the primitive set and grouping rules are the facts to learn from, and it is MIT so the logic can be copied. MIT, last push 2025-08-25. Writes glTF and REV in the tree (ExportRev.cpp). |
| [Anehta/PPEngine](https://github.com/Anehta/PPEngine) | read | .rev .rvm .vue | REV, RVM and VUE as the README lists them | not checked (closed binaries) | none · facts only | 23 | 2026-05-13 | Facts only: confirms REV and VUE are read by a free viewer, and gives a second check on RVM layout. No source to copy. License field 'Free' with no OSS license; binaries on the Releases page; source not in this repo. Last push 2026-05-13. |
| [Formal-Systems-Laboratory/rvm-parser](https://github.com/Formal-Systems-Laboratory/rvm-parser) | spec/notes | .rvm | RVM and MOP specifications as formal grammars | K framework | none · facts only | 2 | 2016-05-12 | A formal grammar of the RVM layout, a second reading of the record structure. No license; last push 2016-05-12; old. |
| [vegarringdal/rvm_parser_glb](https://github.com/vegarringdal/rvm_parser_glb) | read | .rvm | RVM as the README states | not checked | none · facts only | 5 | 2025-11-14 | Merges RVM groups into one glTF; reference for grouping. No license; last push 2025-11-14. |

**Gaps:** No open reader or writer for .rev's full markup, nor .att version markers beyond cdyk's parser. Autodesk-style E3D formats (.pml, .pmlxml) are not in this group's list.

<sub>Searched: gh search repos 'rvm parser' (found PPEngine, rvm-parser, rvm_parser_glb), gh api verification of cdyk/rvmparser, WebSearch for PDMS RVM readers</sub>

## Intergraph / Hexagon SmartPlant Review

_Hexagon (Intergraph) · active (SmartPlant Review, Hexagon)_

**.vue, .dri** — .vue = Review view file (3D model view); .dri = SmartPlant Review drawing or model index · closed binary · spec: closed

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [Anehta/PPEngine](https://github.com/Anehta/PPEngine) | read | .vue | VUE as the README lists it; version not stated | not checked (closed binaries) | none · facts only | 23 | 2026-05-13 | Facts only that a free viewer opens VUE. No source. No OSS license. |

**Gaps:** No open reader for .dri and no open VUE format description found. Only PPEngine's claim that it opens VUE.

<sub>Searched: gh search repos 'smartplant vue' (no result), WebSearch for SmartPlant Review file formats (not run)</sub>

## Autodesk Plant 3D

_Autodesk · active_

**.dcf** — Plant 3D drawing data (project component file) · closed (not verified) · spec: closed

No open-source projects found.

**Gaps:** No open reader for .dcf found. Plant 3D exports to DWG and IFC (both covered elsewhere in Rodeo's table).

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## CADWorx

_Hexagon (CADWorx & Analysis) · active_

**.dwg (CADWorx drawings), .dcf (CADWorx project)** — piping design drawings and project data · DWG (AutoCAD-based) and closed project files · spec: closed (project files)

No open-source projects found.

**Gaps:** No open reader for CADWorx-specific project data found. Its drawings are DWG, which is covered by other groups.

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## Autodesk Fabrication (ESTmep, CADmep)

_Autodesk · active_

**.maj, .itm, .cxm** — .maj = project; .itm = item (fitting or part); .cxm = catalogue · closed binary · spec: closed

No open-source projects found.

**Gaps:** No open reader or writer for .maj, .itm or .cxm found; no ITM reader in the searches.

<sub>Searched: gh search repos 'fabrication itm' (no result)</sub>

## MagiCAD

_MagiCAD Group · active_

**.dwg/.rvt (hosted in Revit and AutoCAD)** — MEP (HVAC, electrical, plumbing) model data; native data is in the host app · host app files plus MagiCAD's own data tables · spec: closed

No open-source projects found.

**Gaps:** No open MagiCAD-specific reader found. Its model is held in Revit or AutoCAD files, covered by those apps' groups.

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## DDS-CAD

_DDS (Data Design System) · active_

**.dds** — DDS-CAD drawing and model · closed (not verified) · spec: closed

No open-source projects found.

**Gaps:** No open reader for DDS-CAD files found.

<sub>Searched: not searched directly after the GitHub rate limit</sub>

## gbXML

_GBXML.org (Green Building XML) · active_

**.gbxml, .xml** — building energy model exchange (geometry, zones, materials, schedules) · XML · spec: published: XSD schemas in GreenBuildingXML/gbXML_Schemas

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| gbXML 5.10, 5.11, 5.12 | not stated | root element <gbXML> with a xmlns attribute naming the schema version (per XSD file name) | GreenBuildingXML/gbXML_Schemas, gbxml/gbXMLReadWrite | schema file names in GreenBuildingXML_Ver5.10.xsd, 5.11, 5.12; gbXMLReadWrite README: 'XSD 5.11' |
| gbXML 6.00, 6.01 | not stated | same root with version 6.00/6.01 in the XSD name | GreenBuildingXML/gbXML_Schemas | schema files GreenBuildingXML_Ver6.00.xsd and 6.01.xsd in the repo |
| gbXML 7.02, 7.03, 7.04 | not stated | same root with version 7.x in the XSD name | GreenBuildingXML/gbXML_Schemas | schema files Ver7.02.xsd, 7.03.xsd, 7.04.xsd in the repo |
| gbXML 8.01 (current) | not stated | same root with version 8.01 in the XSD name | GreenBuildingXML/gbXML_Schemas | gbXML_Schemas README: 'The current version is 8.01'; file GreenBuildingXML_Ver8.01.xsd |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [GreenBuildingXML/gbXML_Schemas](https://github.com/GreenBuildingXML/gbXML_Schemas) | spec/notes | .gbxml .xml | 5.10, 5.11, 5.12, 6.00, 6.01, 7.02, 7.03, 7.04, 8.01 | none | none · facts only | 31 | 2026-06-23 | All nine schema versions; Rodeo's gbXML export (if it adds one) can validate against them. The version list is the fastest route to the version table. Last push 2026-06-23; license none. |
| [GreenBuildingXML/Sample_gbXML_Files](https://github.com/GreenBuildingXML/Sample_gbXML_Files) | test-files | .gbxml | a wide variety of vendor files (versions not listed) | none | none · facts only | 33 | 2020-06-20 | Real sample gbXML files from many vendors to test an import against. Last push 2020-06-20; no license file in the API result. |
| [gbxml/gbXMLReadWrite](https://github.com/gbxml/gbXMLReadWrite) | read+write | .gbxml | XSD 5.11 | C# | none · facts only | 7 | 2014-08-01 | A writer for gbXML 5.11; a model for element order. Last push 2021-10-09; no license in the API result. |
| [ladybug-tools/spider-gbxml-tools](https://github.com/ladybug-tools/spider-gbxml-tools) | read | .gbxml | not stated | Python | MIT · port | 19 | 2021-09-21 | Read and manage gbXML scripts under MIT. MIT; last push 2021-09-21. |
| [weilixu/gbEplus](https://github.com/weilixu/gbEplus) | read+write | .gbxml | gbXML to EnergyPlus; gbXML version not stated | not checked | none · facts only | 8 | 2017-07-28 | Maps gbXML zones and surfaces to IDF objects; a bridge between gbXML and EnergyPlus. No license; last push 2017-07-28. |
| [NatLabRockies/gbxml-to-openstudio](https://github.com/NatLabRockies/gbxml-to-openstudio) | read+write | .gbxml .osm | gbXML from Revit Systems Analysis (version not stated) | not checked | none · facts only | 15 | 2026-10-01 | A bridge from gbXML to OpenStudio's model; reference. Last push 2026-10-01; no license in the API result. |
| [ladybug-tools/spider](https://github.com/ladybug-tools/spider) | read | .gbxml | not stated | JavaScript | none · facts only | 51 | 2021-09-21 | A browser 3D viewer in Three.js; reads gbXML per its project; not checked in source. MIT? license not checked in this pass. |

**Gaps:** No open gbXML 5.10 or 6.x reader with a verified version table. The GreenBuildingXML schemas exist but no reader was checked against all nine.

<sub>Searched: gh search repos 'gbxml' (ten results), gh api verification of GreenBuildingXML repos and gbXMLReadWrite</sub>

## EnergyPlus (IDF and epJSON)

_US DOE / NREL (now NatLabRockies) · active_

**.idf, .epJSON** — building energy simulation input (IDF text, epJSON JSON) · text (IDF); JSON (epJSON) · spec: published: EnergyPlus I/O reference; epJSON schema in NatLabRockies/EnergyPlus

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IDF (EnergyPlus text input; version range not checked) | not stated | 'Version,X.Y;' object at the top of the IDF | NatLabRockies/EnergyPlus, santoshphilip/eppy, idfkit/idfkit, stevenkfirth/eprun | eppy and idfkit READMEs describe IDF; the 'Version' object is the EnergyPlus IDF convention (not checked in a repo file) |
| epJSON | 2019-present | JSON object with 'Version' key in the top level | NatLabRockies/EnergyPlus, idfkit/idfkit-js, pyenergyplus/eppy3000, SchildCode/EpXL, ORNL-BTRIC/epJSON-Editor | eppy3000 README: 'E+ Scripting Language using the epJSON file format'; idfkit README: 'IDF/epJSON toolkit' |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [NatLabRockies/EnergyPlus](https://github.com/NatLabRockies/EnergyPlus) | read+write | .idf .epJSON | IDF and epJSON as the simulation engine reads them; per the release line | C++ | BSD (from LICENSE) · port | 1639 | 2026-12-04 | The authoritative IDF and epJSON reader; its schema files define every object and field. Repo moved from NREL to NatLabRockies; NOASSERTION (BSD-style); last push 2026-12-04. |
| [idfkit/idfkit](https://github.com/idfkit/idfkit) | read+write | .idf .epJSON | IDF and epJSON per its README; EnergyPlus version range not checked | Python | MIT · port | 22 | 2026-12-02 | A fast IDF and epJSON parser under MIT; the best reference for writing a Rodeo export of the building energy model. MIT; last push 2026-12-02. |
| [idfkit/idfkit-js](https://github.com/idfkit/idfkit-js) | read+write | .idf .epJSON | IDF and epJSON for JavaScript and TypeScript | TypeScript | MIT · port | 5 | 2026-12-02 | The most useful one for Rodeo: TypeScript, MIT, same language stack. MIT; last push 2026-12-02. |
| [santoshphilip/eppy](https://github.com/santoshphilip/eppy) | read+write | .idf | IDF (EnergyPlus versions per its README) | Python | MIT · port | 202 | 2026-08-26 | A long-running IDF editor; reference for IDF object structure. MIT; last push 2026-08-26. |
| [pyenergyplus/eppy3000](https://github.com/pyenergyplus/eppy3000) | read+write | .epJSON | epJSON | Python | MPL-2.0 · port | 7 | 2024-06-05 | A scripting layer over epJSON; reference for field names. MPL-2.0; last push 2024-06-05. |
| [stevenkfirth/eprun](https://github.com/stevenkfirth/eprun) | read+write | .idf .epJSON | runs the engine on IDF and epJSON; version range not stated | Python | MIT · port | 6 | 2022-03-09 | Runs simulations; reference for driving the engine. MIT; last push 2022-03-09. |
| [SchildCode/EpXL](https://github.com/SchildCode/EpXL) | read+write | .idf .epJSON | IDF and epJSON through Excel | VBA | GPL-3.0 · port | 22 | 2023-12-13 | Reference only: a spreadsheet view of the objects. GPL-3.0; last push 2023-12-13. |
| [ORNL-BTRIC/epJSON-Editor](https://github.com/ORNL-BTRIC/epJSON-Editor) | read+write | .epJSON | epJSON | not checked | BSD (from LICENSE) · port | 5 | 2022-12-29 | An editor UI, reference only. NOASSERTION; last push 2022-12-29. |

**Gaps:** EnergyPlus IDF versions before 8.x are not separated by any repo here; no repo checked against each release's object list.

<sub>Searched: gh search repos 'epjson' (eight results), gh api verification of NatLabRockies/EnergyPlus, idfkit, eppy, eppy3000, eprun</sub>

## OpenStudio

_NatLabRockies (formerly NREL) · active_

**.osm, .osw** — .osm = OpenStudio model; .osw = workflow file · text (Ruby-readable OSM syntax, not JSON) · spec: published: OpenStudio SDK docs in NatLabRockies/OpenStudio

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| OpenStudio model (OSM) | 2010-present | first line 'OS:Version,X.Y.Z' (not checked) | NatLabRockies/OpenStudio, NatLabRockies/gbxml-to-openstudio | repo exists (API check); marker is the OpenStudio convention, not re-read |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [NatLabRockies/OpenStudio](https://github.com/NatLabRockies/OpenStudio) | read+write | .osm .osw | OSM as the SDK reads and writes it | C++ (with Ruby and Python bindings) | BSD (from LICENSE) · port | 667 | 2026-12-03 | The reference OSM reader and writer; reference for energy model object types. NOASSERTION (BSD-style); last push 2026-12-03. |
| [NatLabRockies/gbxml-to-openstudio](https://github.com/NatLabRockies/gbxml-to-openstudio) | read+write | .osm .gbxml | OSM from gbXML from Revit Systems Analysis | C++ | none · facts only | 15 | 2026-10-01 | The gbXML-to-OSM bridge; reference. Last push 2026-10-01. |

**Gaps:** No open OSM reader in TypeScript found; OSM is Ruby-syntax text and the reader is in OpenStudio's C++ SDK.

<sub>Searched: gh search repos 'openstudio osm parser' (no result), gh api verification of NatLabRockies/OpenStudio</sub>

## eQUEST

_DOE-2 / Building Design Consortium (eQUEST) · unknown (not checked)_

**.inp, .pd2, .bdl** — .inp = DOE-2 input; .pd2 = project data; .bdl = building description · text (DOE-2 input syntax); binary (.pd2) · spec: partial: DOE-2 input manual (not checked)

No open-source projects found.

**Gaps:** No open reader for eQUEST .pd2 or .inp found. The .inp is DOE-2 syntax; no open DOE-2 parser found in the searches.

<sub>Searched: gh search repos 'eQUEST inp parser' (no result), gh search repos 'pd2 equest' (no result)</sub>

## IES VE (Integrated Environmental Solutions Virtual Environment)

_Integrated Environmental Solutions · active_

**.ve** — IES VE project (model and simulation data) · closed · spec: closed

No open-source projects found.

**Gaps:** No open IES VE reader found. Its gbXML import is covered under gbXML.

<sub>Searched: not searched directly after the GitHub rate limit</sub>
