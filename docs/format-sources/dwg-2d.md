# AutoCAD DWG/DXF/DWF and 2D drafting apps

[← Format sources](README.md)

## AutoCAD

_Autodesk · active_

**.dwg** — drawing (2D and 3D, objects, layouts, blocks, xrefs) · custom binary (R13 and later: section-based; R2004+ page-based with CRC and compression; R2007+ and later encrypted/encoded header pages) · spec: partial: https://github.com/LibreDWG/libredwg/blob/master/doc/ODA-5.4.2-libredwg-diff.pdf (LibreDWG's diff against the ODA-5.4.2 DWG spec; the ODA spec itself was not fetched)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| MicroCAD R1 (MC0.0) | 1982 | ASCII 'MC0.0' at bytes 0-5 | LibreDWG/libredwg | LibreDWG include/dwg.h enum R_MC0_0 comment 'MC0.0/1 MicroCAD Release 1' |
| AutoCAD R1.2 / R1.40 / R1.50 / 2.10 / 2.5 / 2.6 / R9 / R10 | 1983-1988 | AC1.2, AC1.40, AC1.50, AC2.10, AC1002, AC1003, AC1004, AC1006 (6-char ASCII at bytes 0-5) | LibreDWG/libredwg, LibreCAD/libdxfrw | LibreDWG include/dwg.h enum comments; libdxfrw src/drw_base.h DRW::Version list and its version-string map ('AC1.2', 'AC1.4', 'AC1.40', 'AC1.50') |
| AutoCAD R11 / R12 | 1990-1992 | AC1009 | LibreDWG/libredwg, LibreCAD/libdxfrw | LibreDWG dwg.h R_11 = R_12 'AC1009/0x10'; libdxfrw drw_base.h AC1009 |
| AutoCAD R13 (and LT95) | 1994-1996 | AC1012 | LibreDWG/libredwg, DomCR/ACadSharp, mozman/ezdxf, LibreCAD/libdxfrw | LibreDWG dwg.h R_13 'AC1012/0x13'; ezdxf addons/dwg/const.py ACAD_13; ACadSharp README table (DWG read/write not supported for AC1012 there, DXF yes) |
| AutoCAD R14 (and LT97/LT98) | 1997-1998 | AC1014 | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, LibreCAD/libdxfrw | LibreDWG dwg.h R_14 'AC1014/0x15'; ACadSharp README table (DWG read+write); libdxfrw AC1014 comment 'Release 14/14.01 (LT97/LT98)' |
| AutoCAD 2000 (2000i, 2002) | 1999-2002 | AC1015 (AC1500 was a beta code) | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, ebandal/jDwgParser, mozman/ezdxf, nextgis-borsch/lib_opencad, OSGeo/gdal, LibreCAD/libdxfrw | LibreDWG dwg.h R_2000 'AC1015/0x17'; LibreDWG dwg.h R_2000i 'AC1800a' (2000i) as its own enum entry; lib_opencad README 'Now supported only the DWG R2000 format' |
| AutoCAD 2004 to 2006 | 2003-2005 | AC1018 | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, ebandal/jDwgParser, LibreCAD/libdxfrw | LibreDWG dwg.h R_2004 'AC1018/0x19'; libdxfrw AC1018 '2004/2005/2006' |
| AutoCAD 2005 (AC1019 code, unused) | 2004-2005 | AC1019 | LibreDWG/libredwg | LibreDWG dwg.h R_2005 'AC1019/0x19 AutoCAD 2005, Release 19' |
| AutoCAD 2007 to 2009 | 2006-2008 | AC1021 | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, ebandal/jDwgParser, mozman/ezdxf, LibreCAD/libdxfrw | LibreDWG dwg.h R_2007 'AC1021/0x1b'; LibreDWG src/decode_r2007.c; libdxfrw AC1021 '2007/2008/2009' |
| AutoCAD 2010 to 2012 | 2009-2011 | AC1024 | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, ebandal/jDwgParser, LibreCAD/libdxfrw | LibreDWG dwg.h R_2010 'AC1024/0x1c'; libdxfrw AC1024 '2010/2011/2012' |
| AutoCAD 2013 to 2017 | 2012-2016 | AC1027 | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, ebandal/jDwgParser, LibreCAD/libdxfrw | LibreDWG dwg.h R_2013 'AC1027/0x1f'; libdxfrw AC1027 '2013/2014/2015/2016/2017' |
| AutoCAD 2018 and later (2018 to 2026 share the code) | 2017-2026 (Autodesk says AC1032 runs through 2026; ODA's table lists 2018-2025) | AC1032 (byte 0x21 in the header version byte) | LibreDWG/libredwg, DomCR/ACadSharp, yun-petrel/DwgParser, ebandal/jDwgParser, LibreCAD/libdxfrw | LibreDWG dwg.h R_2018 'AC1032/0x21 AutoCAD Release 2018 - 2021' and commented 2019/2020/2021 as AC1032 too; libdxfrw AC1032 '2018/2019/2020'; Autodesk support article 'Drawing format version codes for AutoCAD' (web search, reading via Autodesk table); Civil 3D 2026 doc says AC1032 continues into 2026 (web search) |
| AutoCAD 2027 or later (any new DWG code) | 2027+ | unknown; no open project has a sample of a new code | — | none verified; treat as a gap |

**.dxf** — drawing interchange (ASCII group-code, or binary 'AutoCAD Binary DXF') · text (group code / value pairs) or binary variant · spec: published: https://help.autodesk.com/cloudhelp/2018/ENU/AutoCAD-DXF/files/GUID-235B22E0-A567-4CF6-92D3-38A2306D73F3.htm (R2018 DXF reference, linked from IxMilia/dxf-rs README); older Autodesk DXF refs for R12, R13, R14, 2000, 2004, 2010, 2013 linked from the same README

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF R12 (AC1009) | 1992 | $ACADVER AC1009 in HEADER | mozman/ezdxf, IxMilia/dxf-rs, LibreCAD/libdxfrw, LibreCAD/LibreCAD | ezdxf README 'read/write support for DXF versions R12, R2000...'; LibreCAD README -V r12 output option |
| DXF R13, R14 | 1994-1997 | $ACADVER AC1012 / AC1014 | mozman/ezdxf, DomCR/ACadSharp, IxMilia/dxf-rs | ezdxf README (R13/R14 read-only, upgraded to R2000); ACadSharp README table DxfReader/DxfWriter; dxf-rs README spec links |
| DXF 2000 to 2018 | 1999-2017 | $ACADVER AC1015, AC1018, AC1021, AC1024, AC1027, AC1032 | mozman/ezdxf, DomCR/ACadSharp, IxMilia/dxf-rs, haplokuon/netDxf, LibreCAD/LibreCAD, LibreCAD/libdxfrw | netDxf README (AutoCad2000 through AutoCad2018); ezdxf README; LibreCAD README -V list r2000 to r2018 |
| DXF Binary (R10 on) | 1988 on | sentinel 'AutoCAD Binary DXF' at file start | mozman/ezdxf, LibreDWG/libredwg | ezdxf README 'read/write support for ASCII DXF and Binary DXF'; LibreDWG src/out_dxfb.c |

**.dwt** — drawing template (same DWG content, used as a starting drawing) · custom binary (DWG) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DWT (DWG-based template) | all AutoCAD releases | same six-byte DWG version code as .dwg | LibreDWG/libredwg | treated as DWG; not verified separately |

**.dws** — CAD standards file (layer, linetype, text style and dimension style definitions, checked by the Standards tool) · DWG (same container; read with the drawing's own reader) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DWS (DWG-based standards) | AutoCAD 2000 and later (Standards tool) | same DWG version code | LibreDWG/libredwg | not verified in a repo; format details unverified |

**.dwf, .dwfx, .w2d** — publish format for 2D/3D design data (sheets and models; W2D is a design-data payload type inside DWF, not its own container) · DWF 6: ZIP with DWF sections (W2D, ZGL, JPG, PNG, XML...); DWFx: Open Packaging Conventions (ZIP, ISO/IEC 29500-2), XPS-based pages · spec: closed (Autodesk published the DWF Toolkit with C++ source in the 2000s; not on GitHub and not verified online for this run)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DWF 6 | not verified | ZIP with manifest; PRONOM record fmt/977 lists DWF 6 as ZIP-backed | flyfish-dev/dwf-viewer | flyfish-dev/dwf-viewer README (parses DWF/DWFx locally); National Archives PRONOM fmt/977 (web search) |
| DWFx | 2007 on (per Autodesk help, web search) | OPC package (ZIP) with XPS page parts; Autodesk help says DWFx is XPS-based | flyfish-dev/dwf-viewer | flyfish-dev/dwf-viewer README 'DWF/DWFx'; Autodesk help 'About DWF and DWFx Files' (web search) |

**.shx** — compiled shape/text font (also used for shape files .shp in the same family) · custom binary (font header, then compiled shape bytecode) · spec: partial: Autodesk ObjectARX 2023 docs link (cited by mlightcad/shx-parser README): https://help.autodesk.com/view/OARX/2023/ENU/?guid=GUID-06832147-16BE-4A66-A6D0-3ADF98DC8228

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| SHX font (AutoCAD text and big-font) | AutoCAD R10 on | font header text 'AutoCAD-86 shapes' or 'AutoCAD-86 unifont' in the first bytes (verify on a sample) | mlightcad/shx-parser, cadsmith/shxio, yzylovepmn/YFonts.SHX, Kharabadze/SHX_font_converter | shx-parser README (ported from YFonts.SHX, cites the Autodesk doc); shxio README (reads shapes and fonts, compiles SHP sources); Kharabadze README (SHX to LFF for LibreCAD) |

**.ctb, .stb** — plot style table: CTB = colour-dependent styles, STB = named styles · plain-text header then zlib-compressed content · spec: closed (Autodesk does not publish a binary spec; ezdxf docs and source are the de facto reference)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CTB/STB 2.0 (PIAFILEVERSION_2.0) | AutoCAD 2000 on (Autodesk says unchanged since introduction) | header 'PIAFILEVERSION_2.0,CTBVER1' (CTB) or '...,STBVER1' (STB), then zlib data (PRONOM) | mozman/ezdxf | ezdxf addons/acadctb.py (read and write); ezdxf docs acadctb.rst; PRONOM fmt entries (web search) |

**.lin** — linetype definitions (text: dash patterns with descriptions) · text · spec: closed (text format documented in AutoCAD help; not fetched here)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| LIN text | all | '*NAME,description' header lines | mozman/ezdxf | ezdxf README-level support for linetypes in DXF and standards tools (not verified line by line) |

**.pat** — hatch pattern definitions (text: angle, origin, dash pattern per line family) · text · spec: closed (text format in AutoCAD help; not fetched)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PAT text | all | '*NAME,description' header lines; ISO and imperial variants | mozman/ezdxf | ezdxf src/ezdxf/tools/pattern.py (predefined ISO and imperial patterns, measurement parameter for scale); _iso_pattern.py |

**.pc3** — plotter configuration · text (XML-like / key-value) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| PC3 | AutoCAD 2000 on | unverified | — | Autodesk customization help says PC3 has not changed format since AutoCAD 2000 (web search) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg .dxf .dxfb .json | DWG R1.2 (AC1.2) through AC1032. Reader decodes all versions; README says some advanced R2010+ objects with missing plugins are skipped. Writer writes all versions (dwgwrite, dwgrewrite -v options). Enum covers MC0.0, AC1.2 to AC1032 incl. AC1800a (2000i), AC1019 (2005). | C | GPL-3.0 · port | 1702 | 2026-12-05 | The only open project that writes DWG for every version, and the widest reader. Its enum and per-version branches (R13 to R2018, pre-R13 codepages, R2007 page layout) are the best free reference for Rodeo's DWG reader and a possible DWG writer. GPL-3.0 so code can be ported into AGPL-3.0 Rodeo. GNU project, GPL-3.0, last synced to GitHub 2026-12-05. Rodeo's own reader covers R13 to 2018; LibreDWG adds pre-R13 reading and DWG writing. R2010+ object coverage is the known gap. |
| [mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web) | read | .dwg .dxf | Whatever the bundled LibreDWG decodes (R13 to AC1032 in practice); README does not list a table | C (compiled to WebAssembly), TypeScript API | GPL-3.0 · port | 90 | 2026-12-05 | A ready-made browser WASM build of LibreDWG, with a thumbnail extractor and DWG-to-JSON viewer. Rodeo could use it as a fallback for DWG versions its own reader misses, or copy its JS glue and thumbnail code. GPL-3.0 (inherits LibreDWG). Active (pushed 2026-12-05). Not verified: which LibreDWG commit it pins. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg .dxf | DWG read and write AC1014, AC1015, AC1018, AC1021, AC1024, AC1027, AC1032. DWG not supported for AC1009 and AC1012 (table marks them X). DXF read for AC1009 to AC1032, write for AC1012 to AC1032. | C# | MIT · port | 951 | 2026-12-03 | A second independent DWG R14 to 2018 reader and writer in MIT code. Its class-by-class object model and the write path are useful to check Rodeo's reader against, and as a reference for DWG writing (Rodeo has none). MIT, active (pushed 2026-12-03). Has 951 stars. Companion ACadSharp.Formats repo (not checked) covers SVG, PDF and images. |
| [yun-petrel/DwgParser](https://github.com/yun-petrel/DwgParser) | read+write | .dwg | AC1015 to AC1032 read, cross-version conversion (--convert AC1024) and renderer; README says lowest supported version is AC1015 | C# | Apache-2.0 · port | 1 | 2026-11-12 | A DWG reader that converts between versions and renders to SVG/PNG, with byte-level round-trip tests. Its round-trip and tolerance-gate test approach is worth copying for Rodeo's DWG tests. Apache-2.0. Recent (2026-11-12). Only 1 star; Chinese-language docs. Versions below AC1015 not covered. |
| [ebandal/jDwgParser](https://github.com/ebandal/jDwgParser) | read+write | .dwg | R13 (AC1012) to R2018 (AC1032) read, PNG/SVG/PDF out, same-or-other version DWG write (README: 'R13 to R2018') | Java | PolyForm-Noncommercial (from LICENSE) · facts only | 12 | 2026-12-05 | Another independent R13 to 2018 reader and writer to cross-check Rodeo's decoder on the same files. Not open source in the usual sense: free for non-commercial use, paid commercial licence (repo says 'Free for noncommercial use; commercial use needs a license'). Facts only; do not copy code. Active (2026-12-05). |
| [mozman/ezdxf](https://github.com/mozman/ezdxf) | read+write | .dxf .dwg .ctb .stb .pat .dxfb .plt .hpgl | DXF read/write R12, R2000, R2004, R2007, R2010, R2013, R2018; read-only R13/R14 (upgraded to R2000); pre-R12 read (upgraded). DWG: header and classes reader for AC1012, AC1014, AC1015 only (addons/dwg/const.py SUPPORTED_VERSIONS); DWG read/write via the ODA File Converter wrapper (addons/odafc.py). | Python (optional C extensions) | MIT · port | 1563 | 2026-12-05 | The most complete open DXF library. Its DXF writer is the clearest reference for Rodeo's DXF export per version (what each $ACADVER allows), and its addons give Rodeo three reference points: CTB reader and writer (acadctb.py), PAT pattern loader with ISO and imperial sets (tools/pattern.py), and HPGL/2 to DXF/SVG/PDF (addons/hpgl2). The hpgl2 add-on is the only open HPGL/2 reader found. MIT, active (pushed 2026-12-05). Python, so logic is portable, not code. Its ODA wrapper is a fallback, not a reader. |
| [LibreCAD/libdxfrw](https://github.com/LibreCAD/libdxfrw) | read+write | .dxf .dwg | DXF ASCII and binary read/write. DWG reader and writer with DRW::Version AC12, AC14, AC150, AC1002 to AC1009, AC1012, AC1014, AC1015, AC1018, AC1021, AC1024, AC1027, AC1032 (per src/drw_base.h). Ships dwg2dxf and dxfrw tools. | C++17 | GPL-2.0 · facts (port only if "or later") | 298 | 2026-12-02 | A small C++ reader and writer that covers pre-R13 DWG versions as enum entries and has a DWG writer. Its per-version class table in libdwgr.cpp is a fast way to see which DWG object appeared in which release. GPL-2.0-or-later, so facts only for Rodeo. 2.0.0 is an ABI break. Used by LibreCAD. Also the converter behind FreeCAD's LibreDWG-compatible mode per its README. |
| [LibreCAD/LibreCAD](https://github.com/LibreCAD/LibreCAD) | read+write | .dxf .dwg .lff .cxf .shx | DXF output r12, r14, r2000, r2004, r2007 (default), r2010, r2013, r2018. DWG output r2000, r2004, r2007, r2010, r2013, r2018. Input via libdxfrw (DWG read as in libdxfrw). | C++ (Qt) | GPL-2.0 (from LICENSE) · facts (port only if "or later") | 6665 | 2026-12-04 | A working open DXF and DWG converter with a version selector for every write version, plus text-font handling (LFF and CXF fonts). Its version matrix is a good check against Rodeo's DXF export versions (Rodeo offers r12, 2000, 2004, 2007, 2010, 2013, 2018). GPL-2.0 (README). 6665 stars, active (pushed 2026-12-04). LibreCAD cannot be copied; its behaviour can be checked. |
| [qcad/qcad](https://github.com/qcad/qcad) | read+write | .dxf .dwg | Not verified in this run: QCAD 3 source is GPLv3 (README); DWG support is in plugins, see notes | C++ (Qt) | GPL-3.0 (from LICENSE) · port | 1948 | 2026-12-05 | Reference for how a commercial-friendly 2D app layers DWG import/export through plugins; its DXF reader and object model are worth comparing with Rodeo's DXF import. Repo API licence shows NOASSERTION (dual licence). 1948 stars, active (2026-12-05). The DWG plugin code path was not read here; check before relying on it. |
| [OSGeo/gdal](https://github.com/OSGeo/gdal) | read | .dwg .dxf | DWG read only, through libopencad (per GDAL's cad.rst docs). Its DWG driver is read-only; the Teigha/ODA path (ogrteigha.cpp) is optional. | C++ | MIT (from LICENSE) · port | 6194 | 2026-12-05 | Shows how a GIS toolkit maps DWG layers, blocks, dimensions and hatches to features (ogrdwg_blockmap.cpp, ogrdwg_dimension.cpp, ogrdwg_hatch.cpp). Useful as a model for Rodeo's DWG-to-layers import. MIT-style GDAL licence. 6194 stars, active (2026-12-05). Repo licence field NOASSERTION in API; check COPYING before copying. |
| [nextgis-borsch/lib_opencad](https://github.com/nextgis-borsch/lib_opencad) | read | .dwg | DWG R2000 (AC1015) only, per README | C++ | MIT · port | 55 | 2023-03-29 | A small MIT-licensed R2000 reader, useful only as a cross-check for AC1015 object records. Under development; last push 2023-03-29; 55 stars. |
| [ixmilia/dxf-rs](https://github.com/IxMilia/dxf-rs) | read+write | .dxf | DXF R12 through R2018; README links the Autodesk DXF reference for each version (R12, R13, R14, 2000, 2004, 2007, 2010, 2013, 2018) | Rust | MIT · port | 144 | 2026-11-26 | Clean MIT Rust reader and writer. Its README is the best list of the official DXF spec URLs per version. Active (2026-11-26); 144 stars. Available on crates.io as 'dxf'. |
| [haplokuon/netDxf](https://github.com/haplokuon/netDxf) | read+write | .dxf | AutoCAD 2000, 2004, 2007, 2010, 2013, 2018 DXF; README says netDxf is only compatible with 2000 and newer | C# | MIT · port | 1148 | 2023-10-11 (archived) | MIT .NET DXF reader and writer with per-version checks (CheckDxfFileVersion). Archived 2023-10-11; 1148 stars. Still useful as reference code. |
| [gdsestimating/dxf-parser](https://github.com/gdsestimating/dxf-parser) | read | .dxf | Not checked against the README in this run (reads DXF text into an object) | TypeScript | MIT · port | 564 | 2024-06-20 | A browser-side DXF parser to compare with Rodeo's DXF read path (entity coverage and bulge handling). MIT, last push 2024-06-20 in this check; 564 stars. |
| [dxfjs/parser](https://github.com/dxfjs/parser) | read | .dxf | Not checked in this run | TypeScript | MIT · port | 16 | 2023-09-29 | Second browser DXF parser, MIT, for entity coverage comparisons. Last push 2023-09-29; 16 stars. |
| [vagran/dxf-viewer](https://github.com/vagran/dxf-viewer) | read | .dxf | DXF only; README notes DWG is not read and DWG code pages come from $DWGCODEPAGE | JavaScript | MPL-2.0 · port | 595 | 2026-11-11 | A WebGL DXF viewer with codepage handling for old DXF files, and a pointer to libredwg for DWG. MPL-2.0; 595 stars; active (2026-11-11). |
| [kedazo/go-dxf-to-pdf](https://github.com/kedazo/go-dxf-to-pdf) | read | .dxf .dwg | DWG via libredwg dwg2dxf (versions as LibreDWG) | Go | MIT · port | 3 | 2026-10-28 | A scaled DXF/DWG-to-PDF pipeline, showing the shell-out pattern to dwg2dxf. MIT; 3 stars; pushed 2026-10-28. |
| [orca-zhang/cad2x-converter](https://github.com/orca-zhang/cad2x-converter) | read | .dxf .dwg | README: writes DXF v2007; DWG input version range not stated in README | C++ | LGPL-2.1 · port | 229 | 2026-05-11 | A single-file CLI with a lazy TrueType and LFF/CXF font loader for DXF text rendering. LGPL-2.1; 229 stars; active (2026-05-11). Inherits LibreCAD's DWG reading. |
| [wanttobeno/dwg2dxf](https://github.com/wanttobeno/dwg2dxf) | read+write | .dwg .dxf | README (Chinese): DWG R12 to v2010 converted to DXF (ASCII and binary) | C++ | none · facts only | 60 | 2018-03-03 | A small DWG to DXF converter for R12 to 2010; check its DWG library before relying on it. No licence in repo metadata (treat as all rights reserved). Last push 2018-03-03; 60 stars. |
| [fuzziness/kabeja](https://github.com/fuzziness/kabeja) | read+write | .dxf | DXF only; version range not checked | Java | none · facts only | 128 | 2021-09-10 | A Java DXF parser and converter (DXF to SVG/other) under Apache-2.0; older reference for DXF entity handling. Unmaintained; 128 stars; last push 2021-09-10. Forks antea/kabeja (archived) and others exist. |
| [FreeCAD/FreeCAD](https://github.com/FreeCAD/FreeCAD) | read+write | .dwg .dxf | DWG import and export through an external converter: ODA File Converter (TeighaFileConverter) or LibreDWG dwg2dxf/dxf2dwg; the versions are whatever those tools support | C++ and Python | LGPL-2.1 · port | 36123 | 2026-12-05 | Shows a working DWG import/export pipeline that uses LibreDWG as an external converter and falls back to ODA, with the converter path set by the user. LGPL-2.1. 36122 stars, active (2026-12-05). |
| [flyfish-dev/dwf-viewer](https://github.com/flyfish-dev/dwf-viewer) | read | .dwf .dwfx | DWF and DWFx packages (2D and 3D sheet/model data); version tags not verified in this run | TypeScript (WebGL/WASM) | AGPL-3.0 · port | 17 | 2026-11-26 | The only open DWF/DWFx reader found. Browser-side, which fits Rodeo's WASM architecture: useful for W2D and DWFx sheet geometry if Rodeo ever imports DWF. AGPL-3.0; active (2026-11-26); 17 stars; single maintainer. |
| [mlightcad/shx-parser](https://github.com/mlightcad/shx-parser) | read | .shx | SHX font files (text and shape fonts); version notes not checked in README | TypeScript | MIT · port | 19 | 2026-11-29 | Browser SHX parser under MIT to draw AutoCAD text fonts without shipping Autodesk files; check its glyph decoding against shxio. MIT; 19 stars; pushed 2026-11-29. |
| [cadsmith/shxio](https://github.com/cadsmith/shxio) | read | .shx .shp | SHX fonts and shape files; compiles SHP sources (README) | C++23 | MIT · port | 0 | 2026-11-04 | Most complete open SHX reader in the list (it also compiles SHP), useful for big-font and text layout checks. MIT; 0 stars; pushed 2026-11-04. |
| [yzylovepmn/YFonts.SHX](https://github.com/yzylovepmn/YFonts.SHX) | read | .shx | SHX fonts (no version table checked) | C# | none · facts only | 27 | 2021-01-26 | Original C# SHX parser that shx-parser ports; cross-check glyph bytes. No licence in repo metadata (treat as all rights reserved); 27 stars; pushed 2021-01-26. |
| [Kharabadze/SHX_font_converter](https://github.com/Kharabadze/SHX_font_converter) | read | .shx | SHX fonts to LFF for LibreCAD | C++ | Unlicense · port | 9 | 2023-01-15 | Shows the SHX-to-stroke-font mapping LibreCAD needs. Unlicense; 9 stars; pushed 2023-01-15. |

Closed SDKs (context only, nothing to ship): [RealDWG (Autodesk)](https://www.autodesk.com/developer-network/platform-technologies/realdwg) (closed, licensed read/write library for DWG, selective licensing; context only); [ODA Drawings SDK (Open Design Alliance, formerly Teigha / OpenDWG)](https://www.opendesign.com/products/drawings.md) (closed commercial SDK; reads R9 to 2018 and writes R12 to 2018 per ODA brochure (web search); its version table https://opendesign.com/node/3463 lists DWG versions); [ODA File Converter](https://www.opendesign.com/guestfiles/oda_file_converter) (free binary, closed; converts DWG and DXF between versions; used by ezdxf odafc, FreeCAD importDWG and libdxfrw FreeCAD notes); [Autodesk DWF Toolkit](https://learn.microsoft.com/en-us/archive/blogs/adrianford/autodesk-dwf-toolkit) (Autodesk freely distributed DWF toolkit with C++ source, historically; not on GitHub; context only (web search)).

**Gaps:** DWG versions after AC1032 (any 2027 code): no sample or code seen. DWG writing for R2004 to R2018 outside LibreDWG and ACadSharp is closed (ODA). DWG proxy objects and fonts are not covered by any open reader beyond LibreDWG's partial R2010+ objects. SHX text-font shaping (big-font, .shp) is covered by three small parsers, none tested against real AutoCAD output here. CTB/STB and PC3 have only ezdxf (CTB) and no open PC3 parser. LIN and PAT parsers exist only inside ezdxf.

<sub>Searched: libredwg, dwg parser, dwg reader, dwg wasm, dwg writer, dwg2dxf, dwg specification (no results), dxf parser, dxf writer, ezdxf, libdxfrw, acadsharp, netdxf, dxf rust, libopencad, dxf-parser, shx font, ctb stb plot style, dwt template autocad, pat hatch pattern autocad, lin linetype autocad (rate limited), pc3 plotter config (rate limited), dwf viewer, dwf dwfx parser (rate limited), w2d drawing (rate limited), kabeja, intellicad, cgm metafile, hpgl plot, hp2xx hpgl, hpgl2 parser, web search: AutoCAD DWG version codes, Autodesk DWF Toolkit, CTB/STB spec, Autodesk AC1032 2018-2026</sub>

## AutoCAD LT

_Autodesk · active_

**.dwg, .dxf** — same drawing and interchange formats as AutoCAD (LT shares the DWG code list, with its own release names) · custom binary DWG; text DXF · spec: closed (DWG); see AutoCAD entry for DXF references

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoCAD LT 95 (R13 code) | 1995 | AC1012 | LibreCAD/libdxfrw | libdxfrw drw_base.h comment 'DWG Release 13 (LT95)' |
| AutoCAD LT 97 and 98 (R14 code) | 1997-1998 | AC1014 | LibreCAD/libdxfrw | libdxfrw drw_base.h comment 'DWG Release 14/14.01 (LT97/LT98)' |
| LT R1 and R2 (R11/12 code) | 1990s | AC1009 | LibreCAD/libdxfrw | libdxfrw drw_base.h comment 'DWG Release 11/12 (LT R1/R2)'; LibreDWG dwg.h R_11 comment '(LT R1/R2)' |
| LT 2000 to 2018 and later | 1999-2026 | AC1015 to AC1032 (same as AutoCAD) | DomCR/ACadSharp, LibreDWG/libredwg | Autodesk: all AutoCAD products except Mechanical share one DWG format (web search, Autodesk drawing-format article) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | R1.2 to AC1032 as in the AutoCAD entry | C | GPL-3.0 · port | 1702 | 2026-12-05 | Reads LT-written DWG files; LT uses the same format codes as AutoCAD. See AutoCAD entry. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 read and write | C# | MIT · port | 951 | 2026-12-03 | Same as AutoCAD entry. MIT. |
| [LibreCAD/libdxfrw](https://github.com/LibreCAD/libdxfrw) | read | .dwg | AC1009, AC1012, AC1014 and later, per src/drw_base.h | C++ | GPL-2.0 · facts (port only if "or later") | 298 | 2026-12-02 | Only open source that names the LT releases next to the DWG codes. GPL-2.0-or-later. |

Closed SDKs (context only, nothing to ship): [RealDWG (Autodesk)](https://www.autodesk.com/developer-network/platform-technologies/realdwg) (as in AutoCAD entry).

**Gaps:** LT-specific limits (no 3D, reduced features) are not file-format matters, so nothing open is needed for them. No LT-only DWG variant was found.

<sub>Searched: autocad lt dwg version, libdxfrw drw_base.h version comments</sub>

## BricsCAD

_Bricsys · active_

**.dwg, .dxf** — native drawing (DWG opened and saved directly, per Bricsys) and DXF · DWG (custom binary); DXF text · spec: closed (DWG); DXF references as AutoCAD entry

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DWG 2018 (AC1032) and earlier codes | BricsCAD V15 onward (from web search, unverified per release) | AC1032 etc. | LibreDWG/libredwg, DomCR/ACadSharp | Bricsys help 'Drawing file format compatibility in BricsCAD' (web search; page not fetched) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader for BricsCAD DWG output; same codes as AutoCAD. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for BricsCAD DWG files. MIT. |

Closed SDKs (context only, nothing to ship): [Unknown engine: Bricsys does not name its DWG library in the pages seen](https://www.bricsys.com/cad-software/dwg-compatible) (not verified whether BricsCAD uses ODA or its own code).

**Gaps:** BricsCAD-only changes to the DWG format (if any) are not documented in any open repo. Its engine licence was not confirmed.

<sub>Searched: BricsCAD DWG read write engine, Drawing file format compatibility in BricsCAD (web search)</sub>

## ZWCAD

_ZWSOFT · active_

**.dwg, .dxf** — native drawing (DWG), DXF exchange · DWG custom binary; DXF text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| ZWCAD DWG (AutoCAD-compatible codes) | ZWCAD 2010 onward (not verified per release) | AC10xx codes | LibreDWG/libredwg, DomCR/ACadSharp | Open Design Alliance and Wikipedia DWG page list ZWCAD as a DWG-native app (web search) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader for ZWCAD's DWG files. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for ZWCAD DWG files. MIT. |

**Gaps:** ZWCAD-specific DWG extensions were not found in any open repo. Not checked against its own file writer.

<sub>Searched: ZWCAD DWG format, ZWCAD DWG open source reader (web search)</sub>

## DraftSight

_Dassault Systemes (SOLIDWORKS) · active_

**.dwg, .dxf** — native drawing (DWG is its primary format per DraftSight help), DXF exchange · DWG custom binary; DXF text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DraftSight DWG 2018 (AC1032) | DraftSight 2018 SP0 (Oct 2017) and later | AC1032 | LibreDWG/libredwg, DomCR/ACadSharp | web search: CorelCAD and DraftSight 2018 DWG notes (softpedia changelog, Digital Engineering 24/7); DraftSight SP3 DWG fix noted; default save version not confirmed |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader and writer for DraftSight DWG files. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for DraftSight DWG files. MIT. |

**Gaps:** DraftSight's default save version for 2018 was not confirmed. Its engine (web search suggested it shares CorelCAD's) is unverified.

<sub>Searched: DraftSight DWG 2018 format, CorelCAD DWG engine (web search)</sub>

## progeCAD

_not verified in this run · active_

**.dwg, .dxf** — native drawing (DWG) and DXF · DWG custom binary; DXF text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| progeCAD DWG (AutoCAD-compatible codes) | not verified per release | AC10xx | LibreDWG/libredwg, DomCR/ACadSharp | listed among DWG-native apps by web search (Wikipedia DWG page); not fetched |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader and writer for progeCAD DWG output. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for progeCAD DWG files. MIT. |

**Gaps:** progeCAD-specific DWG behaviour not documented in any open repo. Not checked in this run.

<sub>Searched: DWG-native apps list (web search)</sub>

## IntelliCAD

_not verified in this run · active_

**.dwg, .dxf** — native drawing (DWG) and DXF · DWG custom binary; DXF text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| IntelliCAD DWG (ODA-based) | 2010s onward (not verified per release) | AC10xx | LibreDWG/libredwg, DomCR/ACadSharp | docs.intellicad.org ODA licence pages (web search) show IntelliCAD bundles ODA libraries; ODA page lists IntelliCAD as DWG-native |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader and writer for IntelliCAD DWG. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for IntelliCAD DWG files. MIT. |

Closed SDKs (context only, nothing to ship): [ODA Drawings SDK (bundled in IntelliCAD)](https://docs.intellicad.org/files/oda/2023_10/oda_prc_docs/prc_license_copyright.html) (closed commercial SDK, licence pages show ODA modules).

**Gaps:** The IntelliCAD open-source line is not verified; only ODA-bundled licence pages were seen.

<sub>Searched: IntelliCAD DWG ODA, IntelliCAD GitHub (repos found were unrelated)</sub>

## GstarCAD

_Gstarsoft · active_

**.dwg, .dxf** — native drawing (DWG) and DXF · DWG custom binary; DXF text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| GstarCAD DWG (AutoCAD-compatible codes) | not verified per release | AC10xx | LibreDWG/libredwg, DomCR/ACadSharp | not verified in a page; listed as a DWG-compatible clone in general web results |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader and writer for GstarCAD DWG output. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for GstarCAD DWG files. MIT. |

**Gaps:** GstarCAD's DWG engine and any own changes were not verified.

<sub>Searched: GstarCAD DWG format, GstarCAD DWG engine (web search gave no result)</sub>

## CorelCAD

_Corel · active_

**.dwg, .dxf** — native drawing (DWG) and DXF · DWG custom binary; DXF text · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CorelCAD 2018 (DWG 2013 save, 2018 open) | CorelCAD 2018 | AC1027 save, AC1032 open | LibreDWG/libredwg, DomCR/ACadSharp | web search: CorelCAD 2018 opened AutoCAD 2018 DWG but saved 2013 format |
| CorelCAD 2019 DWG 2018 (AC1032) | CorelCAD 2019 | AC1032 | LibreDWG/libredwg, DomCR/ACadSharp | web search: CorelCAD 2019 opens and saves AutoCAD 2018 DWG; ODA product listing shows AC1032 (web search) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreDWG/libredwg](https://github.com/LibreDWG/libredwg) | read+write | .dwg | AC1.2 to AC1032 | C | GPL-3.0 · port | 1702 | 2026-12-05 | Open reader and writer for CorelCAD DWG files. GPL-3.0. |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | read+write | .dwg | AC1014 to AC1032 | C# | MIT · port | 951 | 2026-12-03 | MIT reader for CorelCAD DWG files. MIT. |

Closed SDKs (context only, nothing to ship): [Graebert ARES kernel (per web search; not confirmed as the DWG library)](https://www.opendesign.com/products/drawings.md) (web sources disagree whether CorelCAD uses ODA or Graebert ARES).

**Gaps:** Corel's DWG engine is not confirmed. 2018 and 2019 version behaviour is from press coverage, not a spec.

<sub>Searched: CorelCAD DWG import export engine ODA, CorelCAD 2019 DWG 2018 (web search)</sub>

## TurboCAD

_IMSI/Design · active_

**.tcw** — native 2D/3D drawing and scene (2D layout, single 3D model, or full 3D scene) · custom binary (proprietary) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| TurboCAD for Windows (TCW) | TurboCAD Windows versions (not verified per release) | not verified | — | IMSI TurboCAD Formats help page and FileInfo (web search); IMSI says TCW is supported in the Windows product only, not OS X |

**.tct** — drawing template (TurboCAD Drawing Template), can be compressed · custom binary (compressed option) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| TurboCAD template (TCT) | TurboCAD Windows versions | not verified | — | FileInfo and IMSI help (web search) |

No open-source projects found.

**Gaps:** No open reader or writer for TCW or TCT was found. GitHub search for turbocad found only installers, user guides and a CTM importer (hartmutdavid/TurboCAD_CtmLoader, which reads CTM mesh files, not TCW).

<sub>Searched: turbocad, turbocad tcw tct format (web search), TurboCAD CTM loader, TurboCAD Formats IMSI help (web search)</sub>

## DesignCAD

_IMSI/Design · active_

**.dw2, .dcw** — drawing (DesignCAD 2D; DW2 is listed by PRONOM as a text-encoded format) · text or custom (PRONOM lists dw2 under text encoding) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DesignCAD DW2 | DesignCAD versions (not verified per release) | not verified | — | PRONOM fmt/312 (web search); LibreCAD forum thread on importing DW2 (web search) |

**.dc** — ambiguous: DesignCAD design file per some sites; DeltaCAD 2D drawing per others · unknown · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DC (ambiguous) | unknown | not verified | — | fileinfo.com and file-extension.org disagree (web search); check a sample's header before use |

No open-source projects found.

**Gaps:** No open reader for DW2 or DC was found. A LibreCAD forum thread on DW2 imports exists, but no parser was seen. 'DesignCAD' GitHub repos found were unrelated projects.

<sub>Searched: designcad, DesignCAD dc dw2 format (web search), LibreCAD DW2 import (web search)</sub>

## Generic CADD

_Generic Software (General CADD Pro is the successor per web search) · discontinued (replaced by General CADD Pro; year not verified)_

**.gcd** — drawing (Generic CADD) · custom binary (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Generic CADD GCD | Generic CADD versions (not verified) | not verified | — | fileinfo.com, solvusoft (web search): GCD opened by Generic CADD and General CADD Pro; GCP saves .GXD |

**.gxd** — drawing saved by General CADD Pro · custom binary (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| General CADD Pro GXD | GCP versions (not verified) | not verified | — | web search (solvusoft, fileinfo.com) |

No open-source projects found.

**Gaps:** No open reader or writer for GCD or GXD was found. Searched GitHub by name with no results (search budget was exhausted; one WebSearch only).

<sub>Searched: generic cadd gcd (github search rate-limited; not completed), GCD file format open source reader (web search)</sub>

## AutoSketch

_Autodesk · discontinued (year not verified)_

**.cad, .skd, .skf** — 2D drawing database (.CAD in v1, .SKD in v2 and later, .SKF in the latest versions) · custom binary (not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| AutoSketch 1 (.CAD) | early versions (not verified) | not verified | — | Autodesk forum and Wikipedia (web search) |
| AutoSketch 2 to 2.1 (.SKD) | not verified | not verified | — | Autodesk forum (web search): old AutoSketch 2/2.1 .SKD files open in AutoSketch 8 to 10 and save as DWG |
| AutoSketch 8 to 10 (.SKF) | not verified | not verified | — | web search |

No open-source projects found.

**Gaps:** No public spec or open parser for .skd or .skf was found. The .skd extension is shared with unrelated formats (SkyChart, VEX), so check the header first.

<sub>Searched: autosketch skd, AutoSketch .skd file format parser (web search)</sub>

## Ashlar-Vellum / Graphite

_Ashlar Inc. · active (Vellum), Graphite is the 2D product name_

**.vc6** — Vellum drawing or part file · custom binary (identification bytes 00 AB CD per one site; not verified) · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vellum VC6 | not verified | 00 AB CD (fileinfo-style site, not verified) | — | filext.com and file.org (web search); PRONOM fmt/313 (web search) |

**.c6** — Vellum modelling data (related) · custom binary · spec: closed

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| Vellum C6 | not verified | not verified | — | web search |

No open-source projects found.

**Gaps:** No open reader for VC6 or C6 found. Graphite's file formats were not searched beyond the extension names.

<sub>Searched: vellum vc6 (github search rate-limited), ashlar vellum vc6 file format (web search)</sub>

## PowerCADD

_not verified · discontinued or unclear (not verified)_

No open-source projects found.

**Gaps:** Nothing searched successfully for PowerCADD: the GitHub search budget was exhausted before its query, and no WebSearch was run for it. Formats unknown.

<sub>Searched: powercadd (github search rate-limited; no web search run)</sub>

## QCAD

_RibbonSoft · active_

**.dxf, .dwg** — QCAD's drawings are DXF and DWG; no separate native format was seen in the README · text (DXF) and custom binary (DWG) · spec: partial: DXF references as AutoCAD entry

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| QCAD 3 native DXF/DWG | QCAD 3 (since July 2012) | not verified | qcad/qcad | qcad/qcad README: QCAD 3 source GPLv3; plugin licence is separate |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [qcad/qcad](https://github.com/qcad/qcad) | read+write | .dxf .dwg | not verified in this run | C++ | GPL-3.0 (from LICENSE) · port | 1948 | 2026-12-05 | Reference for a GPL 2D CAD's DXF/DWG plugin structure. See app-level notes. |

Closed SDKs (context only, nothing to ship): [ODA-based DWG import (QCAD Professional, per common description; not verified here)](https://www.opendesign.com/products/drawings.md) (check QCAD's own site before relying on this).

**Gaps:** QCAD's DWG plugin code and version list were not read.

<sub>Searched: qcad, qcad/qcad README</sub>

## LibreCAD

_LibreCAD project · active_

**.dxf, .dwg, .lff, .cxf** — 2D drawings; LFF and CXF are LibreCAD font formats · text (DXF, LFF, CXF); custom binary (DWG) · spec: published: DXF references (AutoCAD entry)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| DXF out: r12 to 2018 | LibreCAD 2.x | $ACADVER | LibreCAD/LibreCAD, LibreCAD/libdxfrw | LibreCAD README -V list (dxf r12, r14, r2000, r2004, r2007 default, r2010, r2013, r2018) |
| DWG out: r2000 to r2018 | LibreCAD 2.x | AC1015 to AC1032 | LibreCAD/LibreCAD, LibreCAD/libdxfrw | LibreCAD README (DWG output -V r2000 default, r2004, r2007, r2010, r2013, r2018) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [LibreCAD/LibreCAD](https://github.com/LibreCAD/LibreCAD) | read+write | .dxf .dwg .lff .cxf | DXF r12 to r2018 write; DWG r2000 to r2018 write; read via libdxfrw | C++ (Qt) | GPL-2.0 (from LICENSE) · facts (port only if "or later") | 6665 | 2026-12-04 | A working open converter with a DWG writer and version menu, to check Rodeo's DXF export against. GPL-2.0. |
| [LibreCAD/libdxfrw](https://github.com/LibreCAD/libdxfrw) | read+write | .dxf .dwg | AC1009 to AC1032 DWG enum; DXF ASCII and binary | C++ | GPL-2.0 · facts (port only if "or later") | 298 | 2026-12-02 | The DWG reader and writer LibreCAD uses. GPL-2.0-or-later per README. |

**Gaps:** DWG output writes the whole drawing from libdxfrw; proxy objects and SHX fonts are not covered (not verified).

<sub>Searched: LibreCAD, LibreCAD dxf dwg versions README</sub>

## HPGL / HPGL-2 plot language

_Hewlett-Packard (plotter language, not an app) · legacy plot language, still used by plotters and some CAD plot drivers_

**.plt, .hpgl, .hp2** — plotter command stream (vector pen commands); HP-GL/2 adds PCL-mode raster and extra commands · text (ASCII commands) or binary variant · spec: partial: https://developers.hp.com/system/files/attachments/PCL%20Implementors%20Guide-17-vector%20graphics.pdf (HP-GL/2 mode in PCL, vector graphics section)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| HP-GL (1977 plotter language) | HP-9872 plotter, 1977 on | no header; starts with setup commands like IN; (initialise) | mozman/ezdxf | web search (Wikipedia HPGL, HP support page): HP-GL introduced with HP-9872 in 1977; ezdxf hpgl2 add-on docs |
| HP-GL/2 | HP-GL/2 and HP RTL (1980s to today) | PCL escape sequence switches to HP-GL/2 mode | mozman/ezdxf | ezdxf docs addons/hpgl2 ('converting HPGL/2 plot files to DXF, SVG and PDF'); HP PCL Implementors Guide (web search) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [mozman/ezdxf](https://github.com/mozman/ezdxf) | read | .plt .hpgl | HP-GL/2 plot files read and converted to DXF, SVG and PDF (the add-on's stated scope) | Python | MIT · port | 1563 | 2026-12-05 | The only open HPGL/2 reader found. Use it to check the command set and the pen and line-type handling against Rodeo's plot-out behaviour. MIT. Plot-driver repos found (VK2BEA, makerslocal, bitblit) are plotter drivers, not readers. |

Closed SDKs (context only, nothing to ship): [HP-GL/2 and HP RTL Reference Guide (HP, book)](https://informit.com/store/hp-gl-2-and-hp-rtl-reference-guide-a-handbook-for-program-9780201310146) (reference book; editions 1993 and 1997 seen on a mirror (web search, not verified)).

**Gaps:** No open HP-GL-only parser with a version table. Rodeo has no HPGL import or export (not in docs/VERSIONS.md). HP-GL/2 raster (PCL-mode images) probably not covered; not verified.

<sub>Searched: hpgl plot, hp2xx hpgl, hpgl2 parser, HP-GL/2 specification versions (web search)</sub>

## CGM (Computer Graphics Metafile)

_ISO/IEC standard 8632 (not an app) · standard; 1999 edition current (reviewed 2021 per ISO)_

**.cgm** — vector and raster metafile (ISO graphics interchange) · binary (Part 3) or clear text (Part 4) · spec: closed (ISO/IEC 8632 Parts 1 to 4; ISO catalogue entries 32380 to 32381)

| Version | Releases | In the file | Open projects that handle it | Source |
|---|---|---|---|---|
| CGM ISO 8632:1987 | 1987 edition (Parts 1 to 4 plus Part 2 character encoding) | binary: begin metafile element; clear text: BEGIN METAFILE | BhaaLseN/CgmInfo, LibreOffice/core | ISO catalogue and iteh.ai (web search); NIST IR notes (web search) |
| CGM ISO 8632:1992 revision | 1992 | as 1987 | BhaaLseN/CgmInfo | Wikipedia CGM summary (web search); NIST IR 5191 (web search) |
| CGM ISO/IEC 8632:1999 (second edition, Parts 3 and 4) | 1999 on | binary and clear text encodings per Parts 3 and 4 | BhaaLseN/CgmInfo, LibreOffice/core | BhaaLseN/CgmInfo README: 'based on the ISO/IEC 8632:1999 standard... binary or text (Part 3 and 4)'; ISO Part 4 1999-12 (web search) |

| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |
|---|---|---|---|---|---|--:|---|---|
| [BhaaLseN/CgmInfo](https://github.com/BhaaLseN/CgmInfo) | read | .cgm | ISO/IEC 8632:1999 binary and clear text (README); reads the file as either | C# | GPL-3.0 · port | 13 | 2026-11-29 | A complete managed CGM structure reader (metafile info, element list) that Rodeo could use to check a CGM importer. GPL-3.0; 13 stars; pushed 2026-11-29. |
| [LibreOffice/core](https://github.com/LibreOffice/core) | read | .cgm | CGM import filter, class 0 to 5, 7 and X element classes; ISO edition not stated | C++ | GPL-3.0 · port | 4739 | 2026-12-05 | Open CGM import with per-class decoders to copy the element layout from. Repo GPL-3.0; these files are MPL-2.0. |

**Gaps:** No open CGM writer found. Rodeo has no CGM import or export. The 1987 edition's clear text and character encoding parts are only scanned copies on the web.

<sub>Searched: cgm metafile, cgm reader (rate-limited), CGM ISO 8632 versions (web search), LibreOffice icgm</sub>
