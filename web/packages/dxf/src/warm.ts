// dxf.wasm's warm-up (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up drawing of one of
// each common entity, read by operation 7 as parseDxfWasm reads a file. Its answer is dropped; what matters is that the
// reader's usual code runs once, so a program that warms the module (the editor, while a picker is open) finds it
// compiled. Made up here, from no file.

/** Group codes and values, one pair a line, as a DXF file writes them. */
function dxf(pairs: readonly (readonly [number, string | number])[]): string {
  return pairs.map(([c, v]) => `${c}\n${v}`).join("\n") + "\n";
}

const p = (x: number, y: number): [number, number][] => [
  [10, x],
  [20, y],
  [30, 0],
];

/**
 * The made-up drawing: a header, LTYPE and STYLE tables beside the layer, a block with an attribute definition, and a line,
 * polyline (with its vertices), circle, arc, point, text, mtext, insert (with an attribute), hatch, ellipse, spline, solid,
 * face, shape, trace, 3D line, ray, xline and dimension. The kinds added after the first version (shape, trace, polyline
 * and its vertices, 3D line, ray, xline, dimension, attribute, LTYPE, STYLE) are the ones an old drawing's first read ran
 * uncompiled: on a warmed module AC1003's first wasm call took 0.66 to 0.76 ms before them and 0.27 to 0.36 with them (fresh
 * processes; the steady call is 0.16 to 0.2).
 *
 * 2026-12-17: widened to the paths the public samples use and the first version left uncompiled (the first call of
 * a warmed module lost to read.ts's by 0.05 to 0.7 ms on small files: MText codes, OCS entities, line types, XDATA, LWPOLYLINE
 * widths and bulges, 3D and mesh polylines, invisible 3DFACE edges, hatch edges of every kind, pattern hatches, underlays,
 * ACIS solids). Each addition is a path a file reads; the drawing stays a few KB.
 */
export const WARM_DXF: string = dxf([
  [0, "SECTION"], [2, "HEADER"],
  [9, "$ACADVER"], [1, "AC1015"],
  [9, "$INSUNITS"], [70, 4],
  [9, "$EXTMIN"], ...p(0, 0),
  [9, "$EXTMAX"], ...p(100, 100),
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "TABLES"],
  [0, "TABLE"], [2, "LAYER"], [70, 1],
  [0, "LAYER"], [5, "10"], [2, "Walls"], [70, 0], [62, 3], [6, "CONTINUOUS"],
  [0, "ENDTAB"],
  [0, "TABLE"], [2, "LTYPE"], [70, 2],
  [0, "LTYPE"], [2, "CONTINUOUS"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0],
  [0, "LTYPE"], [2, "DASHED"], [70, 0], [3, "Dashed"], [72, 65], [73, 2], [40, 0.75], [49, 0.5], [49, -0.25],
  [0, "ENDTAB"],
  [0, "TABLE"], [2, "STYLE"], [70, 2],
  [0, "STYLE"], [2, "STANDARD"], [70, 0], [40, 0], [41, 1], [50, 0], [71, 0], [42, 0.2], [3, "txt"], [4, ""],
  [0, "STYLE"], [2, "ITALIC"], [70, 0], [40, 0], [41, 0.8], [50, 15], [71, 0], [42, 0.2], [3, "txt"], [4, ""],
  [0, "ENDTAB"],
  // a block record with its handle and name (a multileader's block is named from it)
  [0, "TABLE"], [2, "BLOCK_RECORD"], [70, 1],
  [0, "BLOCK_RECORD"], [5, "1F"], [2, "*Model_Space"], [0, "ENDTAB"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "BLOCKS"],
  [0, "BLOCK"], [8, "0"], [2, "Mark"], [70, 0], ...p(0, 0), [3, "Mark"],
  [0, "LINE"], [8, "0"], ...p(0, 0), [11, 5], [21, 5], [31, 0],
  [0, "CIRCLE"], [8, "0"], ...p(0, 0), [40, 2],
  [0, "ATTDEF"], [8, "0"], ...p(0, 0), [40, 1], [1, "Default"], [3, "Prompt"], [2, "TAG"], [70, 0],
  // a block's own entities in ByBlock colour and line type (an INSERT's colour and line type go to them), a text with a
  // width factor and an alignment point, and a lineweight
  [0, "LWPOLYLINE"], [8, "0"], [6, "ByBlock"], [62, 0], [370, 10], [90, 3], [70, 1], [10, 0], [20, 0], [42, 0.3], [10, 5], [20, 0], [10, 5], [20, 5],
  [0, "TEXT"], [8, "0"], ...p(0, 0), [40, 1.9], [1, "Block text"], [41, 1.9], [72, 4], [11, 20], [21, 0], [31, 0], [50, 90],
  [0, "ENDBLK"], [8, "0"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "ENTITIES"],
  [0, "LINE"], [8, "Walls"], ...p(0, 0), [11, 50], [21, 0], [31, 0],
  [0, "SHAPE"], [8, "0"], ...p(10, 10), [40, 1], [2, "SH1"],
  [0, "TRACE"], [8, "0"], ...p(0, 0), [11, 3], [21, 0], [31, 0], [12, 0], [22, 3], [32, 0], [13, 3], [23, 3], [33, 0],
  [0, "POLYLINE"], [8, "0"], [66, 1], ...p(0, 0), [70, 0],
  [0, "VERTEX"], [8, "0"], ...p(0, 0), [70, 32],
  [0, "VERTEX"], [8, "0"], ...p(5, 0), [70, 0],
  [0, "SEQEND"], [8, "0"],
  [0, "3DLINE"], [8, "0"], ...p(0, 0), [11, 1], [21, 1], [31, 1],
  [0, "RAY"], [8, "0"], ...p(0, 0), [11, 1], [21, 0], [31, 0],
  [0, "XLINE"], [8, "0"], ...p(0, 0), [11, 1], [21, 0], [31, 0],
  [0, "DIMENSION"], [8, "0"], [2, "*D1"], ...p(0, 0), [11, 5], [21, 5], [31, 0], [13, 0], [23, 0], [33, 0], [14, 5], [24, 5], [34, 0], [70, 0], [1, "5"], [3, "Standard"], [42, 0], [50, 0],
  [0, "INSERT"], [8, "0"], [2, "Mark"], ...p(40, 10), [66, 1],
  [0, "ATTRIB"], [8, "0"], ...p(40, 10), [40, 1], [1, "Tag1"], [2, "TAG"], [70, 0],
  [0, "SEQEND"], [8, "0"],
  [0, "LWPOLYLINE"], [8, "Walls"], [62, 1], [90, 4], [70, 1], [10, 0], [20, 0], [42, 0.5], [10, 40], [20, 0], [10, 40], [20, 30], [10, 0], [20, 30],
  [0, "CIRCLE"], [8, "Walls"], ...p(20, 20), [40, 5],
  [0, "ARC"], [8, "Walls"], ...p(20, 20), [40, 8], [50, 0], [51, 90],
  [0, "POINT"], [8, "0"], ...p(3, 4),
  [0, "TEXT"], [8, "0"], ...p(5, 5), [40, 2.5], [1, "Room 1"], [50, 0], [72, 1], [11, 5], [21, 5], [31, 0],
  [0, "MTEXT"], [8, "0"], ...p(5, 40), [40, 2], [41, 30], [71, 1], [1, "\\fArial|b1;Two\\Plines"],
  [0, "INSERT"], [8, "Walls"], [2, "Mark"], ...p(60, 10), [41, 2], [42, 2], [43, 1], [50, 30],
  [0, "HATCH"], [8, "Walls"], ...p(0, 0), [210, 0], [220, 0], [230, 1], [2, "SOLID"], [70, 1], [71, 0], [91, 1],
  [92, 2], [72, 0], [73, 1], [93, 3], [10, 0], [20, 0], [10, 10], [20, 0], [10, 10], [20, 10], [97, 0],
  [75, 0], [76, 1], [98, 0],
  [0, "ELLIPSE"], [8, "0"], ...p(70, 70), [11, 10], [21, 0], [31, 0], [40, 0.5], [41, 0], [42, 6.283185307179586],
  [0, "SPLINE"], [8, "0"], [70, 8], [71, 3], [72, 8], [73, 4], [74, 0],
  [40, 0], [40, 0], [40, 0], [40, 0], [40, 1], [40, 1], [40, 1], [40, 1],
  [10, 0], [20, 0], [30, 0], [10, 10], [20, 20], [30, 0], [10, 20], [20, 0], [30, 0], [10, 30], [20, 20], [30, 0],
  [0, "SOLID"], [8, "0"], ...p(80, 0), [11, 90], [21, 0], [31, 0], [12, 80], [22, 10], [32, 0], [13, 90], [23, 10], [33, 0],
  [0, "3DFACE"], [8, "0"], ...p(0, 80), [11, 10], [21, 80], [31, 5], [12, 10], [22, 90], [32, 5], [13, 0], [23, 90], [33, 0],
  // OCS: entities with an extrusion other than up (the reader's object-coordinate transform), and a line type
  [0, "LINE"], [8, "Walls"], [6, "DASHED"], ...p(0, 20), [11, 40], [21, 20], [31, 5], [210, 0], [220, 0], [230, -1],
  [0, "CIRCLE"], [8, "0"], ...p(30, 30), [40, 3], [210, 0], [220, 0], [230, -1],
  [0, "ARC"], [8, "0"], ...p(30, 30), [40, 4], [50, 10], [51, 200], [210, 0.6], [220, 0], [230, 0.8],
  [0, "POINT"], [8, "0"], [10, 1], [20, 1], [30, 2], [210, 0], [220, 0], [230, -1],
  // TEXT with control codes, a width factor, an oblique angle, a style and alignments
  [0, "TEXT"], [8, "0"], [10, 5], [20, 20], [30, 0], [40, 2.5], [1, "%%c25 %%d 45 %%p3 %%% %%u%%o %%130"], [50, 0], [41, 0.8], [51, 15], [7, "ITALIC"], [72, 4], [73, 2], [11, 5], [21, 20], [31, 0], [210, 0], [220, 0], [230, -1],
  // MTEXT with every formatting code the reader handles, a group 3 continuation, and a multibyte escape
  [0, "MTEXT"], [8, "Walls"], [10, 5], [20, 50], [30, 0], [40, 2], [41, 30], [71, 1], [11, 1], [21, 0], [31, 0],
  [3, "\\fArial|b0|i1;part \\H2.5;\\W0.8;one "],
  [1, "\\P\\H2.5x;big \\H1.2;\\W0.8;wide \\Q15;slant \\T1.2;\\A1;align \\C1;\\c255;colour \\L\\l\\O\\o\\K\\k \\S1^2;\\S1#2; \\U+00B0 \\M+10041 %%c%%d%%p%%%%u{\\fArial|b1;group} \\~ \\\\ \\{ \\} "],
  // LWPOLYLINE with start and end widths and a bulge per vertex, and a constant width
  [0, "LWPOLYLINE"], [8, "Walls"], [90, 3], [70, 0], [43, 0.2], [10, 0], [20, 0], [40, 0.1], [41, 0.3], [42, 0.5], [10, 10], [20, 0], [40, 0.3], [41, 0.3], [10, 10], [20, 10],
  // 3D polyline, polyface mesh, and a 2D polyline with a bulge and widths
  [0, "POLYLINE"], [8, "0"], [66, 1], [70, 8], ...p(0, 0),
  [0, "VERTEX"], [8, "0"], [10, 0], [20, 0], [30, 0], [70, 32],
  [0, "VERTEX"], [8, "0"], [10, 5], [20, 0], [30, 7], [70, 32],
  [0, "SEQEND"], [8, "0"],
  [0, "POLYLINE"], [8, "0"], [66, 1], [70, 64], [71, 4], [72, 1], ...p(0, 0),
  [0, "VERTEX"], [8, "0"], [10, 0], [20, 0], [30, 0], [70, 192],
  [0, "VERTEX"], [8, "0"], [10, 5], [20, 0], [30, 0], [70, 192],
  [0, "VERTEX"], [8, "0"], [10, 5], [20, 5], [30, 0], [70, 192],
  [0, "VERTEX"], [8, "0"], [10, 0], [20, 5], [30, 0], [70, 192],
  [0, "VERTEX"], [8, "0"], [70, 128], [71, 1], [72, 2], [73, 3], [74, 4],
  [0, "SEQEND"], [8, "0"],
  [0, "POLYLINE"], [8, "Walls"], [66, 1], [70, 0], [40, 0.2], [41, 0.2], ...p(0, 0),
  [0, "VERTEX"], [8, "0"], [10, 10], [20, 0], [30, 0], [42, 0.5], [40, 0.2], [41, 0.1], [70, 0],
  [0, "VERTEX"], [8, "0"], [10, 10], [20, 10], [30, 0], [70, 0],
  [0, "SEQEND"], [8, "0"],
  // a 3DFACE with invisible edges
  [0, "3DFACE"], [8, "0"], ...p(0, 0), [11, 5], [21, 0], [31, 0], [12, 5], [22, 5], [32, 0], [13, 0], [23, 5], [33, 0], [70, 3],
  // a line with XDATA
  [0, "LINE"], [8, "0"], ...p(1, 1), [11, 8], [21, 8], [31, 0], [1001, "RODEO"], [1000, "note"], [1002, "{"], [1040, 2.5], [1070, 7], [1002, "}"],
  // a lightweight polyline with an extrusion normal (its OCS transform) and a lineweight; a 3D polyline with a lineweight
  // a polyline with its lineweight by layer (370 -3) and a constant width of 0
  [0, "LWPOLYLINE"], [5, "4043"], [330, "EEEEE"], [100, "AcDbEntity"], [8, "0"], [6, "CONTINUOUS"], [62, 7], [370, -3], [100, "AcDbPolyline"], [90, 2], [70, 0], [43, 0], [10, 0], [20, 0], [10, 5], [20, 5],
  [0, "LWPOLYLINE"], [5, "406E"], [330, "EEEEE"], [100, "AcDbEntity"], [8, "0"], [6, "CONTINUOUS"], [62, 7], [370, -3], [100, "AcDbPolyline"], [90, 2], [70, 0], [43, 0], [10, 0], [20, 0], [10, 5], [20, 5],
  [0, "LWPOLYLINE"], [8, "Walls"], [370, 7], [90, 3], [70, 128], [38, 2], [10, 0], [20, 0], [10, 5], [20, 0], [10, 5], [20, 5], [210, 0.0245], [220, -0.0263], [230, 0.9994],
  [0, "POLYLINE"], [8, "Walls"], [370, 7], [66, 1], [70, 8], ...p(0, 0),
  [0, "VERTEX"], [8, "0"], [10, 0], [20, 0], [30, 0], [70, 32],
  [0, "VERTEX"], [8, "0"], [10, 5], [20, 5], [30, 2], [70, 32],
  [0, "SEQEND"], [8, "0"],
  // hatches: boundary edges of every kind (line, arc, ellipse, spline), a predefined pattern, and a solid
  [0, "HATCH"], [8, "Walls"], ...p(0, 0), [210, 0], [220, 0], [230, 1], [2, "ANSI31"], [70, 0], [71, 0], [91, 1],
  [92, 1], [93, 4],
  [72, 1], [10, 0], [20, 0], [11, 10], [21, 0],
  [72, 2], [10, 10], [20, 0], [40, 5], [50, 0], [51, 90], [73, 1],
  [72, 3], [10, 10], [20, 5], [11, 4], [21, 0], [40, 0.5], [50, 0], [51, 180], [73, 1],
  [72, 4], [94, 2], [73, 0], [74, 0], [95, 7], [96, 4],
  [40, 0], [40, 0], [40, 0], [40, 0.5], [40, 1], [40, 1], [40, 1],
  [10, 0], [20, 0], [10, 5], [20, 5], [10, 10], [20, 0], [10, 15], [20, -2],
  [75, 0], [76, 1], [52, 45], [77, 0], [78, 1], [53, 45], [43, 0], [44, 0], [45, 0], [46, 0.25], [79, 2], [49, 3], [49, -3],
  [98, 1], [10, 2], [20, 2],
  [0, "HATCH"], [8, "Walls"], ...p(0, 0), [210, 0], [220, 0], [230, 1], [2, "SOLID"], [70, 1], [71, 0], [91, 1],
  [92, 2], [72, 0], [73, 1], [93, 3], [10, 0], [20, 0], [10, 10], [20, 0], [10, 10], [20, 10], [97, 0],
  [75, 0], [76, 1], [98, 0],
  // a dimension of another kind (aligned, 2 points) with a text override
  [0, "DIMENSION"], [8, "0"], [2, "*D2"], ...p(0, 0), [11, 8], [21, 8], [31, 0], [13, 0], [23, 0], [33, 0], [14, 8], [24, 8], [34, 0], [70, 1], [1, "<>"], [3, "Standard"], [42, 0], [50, 0],
  // an underlay and an ACIS solid (the reader keeps the solid's SAT text)
  [0, "DWFUNDERLAY"], [8, "0"], ...p(0, 0), [40, 1], [41, 1], [42, 0.5], [43, 0.5], [50, 0], [280, 1], [281, 0], [282, 50], [1, "warm.dwf"],
  // an attribute definition in ENTITIES with its prompt and default: the answer's attribute object with those keys
  [0, "ATTDEF"], [8, "0"], ...p(0, 0), [40, 0.2], [1, "Default"], [3, "Prompt"], [2, "ATTR2"], [70, 0], [50, 60],
  [0, "3DSOLID"], [8, "0"], [1, "ACIS"], [3, "warm"], [70, 1], ...p(0, 0),
  [0, "ENDSEC"],
  // OBJECTS: the root dictionary's ACAD_GROUP, a group in it (its members by handle), read as the file's groups are
  [0, "SECTION"], [2, "OBJECTS"],
  [0, "DICTIONARY"], [5, "C"], [330, "0"], [100, "AcDbDictionary"], [3, "ACAD_GROUP"], [350, "D"],
  [0, "DICTIONARY"], [5, "D"], [330, "C"], [100, "AcDbDictionary"], [3, "Mark"], [350, "F"],
  [0, "GROUP"], [5, "F"], [330, "D"], [100, "AcDbGroup"], [300, "Mark"], [70, 0], [71, 1], [340, "1"],
  [0, "ENDSEC"],
  [0, "EOF"],
]);

/**
 * The same made-up drawing's header as an R12 (AC1009) file: the version, a layer, and the entities R12 has (points,
 * lines with a height, circles, arcs, text, polylines, 3D faces, solids, traces, shapes, inserts with attributes and a
 * dimension) with no OBJECTS section. The reader's R12 paths (the old header variables, the code page it names) are
 * compiled by this drawing, as parseDxfWasm reads it. Made up here, from no file.
 */
export const WARM_DXF_R12: string = dxf([
  [0, "SECTION"], [2, "HEADER"],
  [9, "$ACADVER"], [1, "AC1009"],
  [9, "$DWGCODEPAGE"], [3, "ANSI_1252"],
  [9, "$INSUNITS"], [70, 1],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "TABLES"],
  [0, "TABLE"], [2, "LAYER"], [70, 1],
  [0, "LAYER"], [2, "0"], [70, 0], [62, 7], [6, "CONTINUOUS"],
  [0, "ENDTAB"],
  [0, "TABLE"], [2, "LTYPE"], [70, 1],
  [0, "LTYPE"], [2, "CONTINUOUS"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0],
  [0, "ENDTAB"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "ENTITIES"],
  [0, "POINT"], [8, "0"], [10, 1], [20, 2], [30, 3],
  [0, "LINE"], [8, "0"], [10, 0], [20, 0], [30, 0], [11, 10], [21, 10], [31, 0], [39, 2],
  [0, "CIRCLE"], [8, "0"], [10, 5], [20, 5], [30, 0], [40, 2],
  [0, "ARC"], [8, "0"], [10, 5], [20, 5], [30, 0], [40, 3], [50, 45], [51, 270],
  [0, "TEXT"], [8, "0"], [10, 1], [20, 1], [30, 0], [40, 2], [1, "R12 %%c25"], [50, 0],
  [0, "POLYLINE"], [8, "0"], [66, 1], [10, 0], [20, 0], [30, 0], [70, 1],
  [0, "VERTEX"], [8, "0"], [10, 0], [20, 0], [30, 0], [42, 0.5],
  [0, "VERTEX"], [8, "0"], [10, 4], [20, 0], [30, 0],
  [0, "SEQEND"], [8, "0"],
  [0, "3DFACE"], [8, "0"], [10, 0], [20, 0], [30, 0], [11, 4], [21, 0], [31, 0], [12, 4], [22, 4], [32, 0], [13, 0], [23, 4], [33, 0],
  [0, "SOLID"], [8, "0"], [10, 0], [20, 0], [11, 3], [21, 0], [12, 0], [22, 3], [13, 3], [23, 3],
  [0, "TRACE"], [8, "0"], [10, 0], [20, 6], [11, 3], [21, 6], [12, 0], [22, 9], [13, 3], [23, 9],
  [0, "INSERT"], [8, "0"], [2, "Mark"], [10, 20], [20, 20], [30, 0], [66, 1],
  [0, "ATTRIB"], [8, "0"], [10, 20], [20, 20], [30, 0], [40, 1], [1, "Tag1"], [2, "TAG"], [70, 0],
  [0, "SEQEND"], [8, "0"],
  [0, "DIMENSION"], [8, "0"], [2, "*D1"], [10, 0], [20, 0], [30, 0], [11, 5], [21, 5], [31, 0], [13, 0], [23, 0], [33, 0], [14, 5], [24, 5], [34, 0], [70, 0], [1, "5"], [3, "Standard"], [42, 0], [50, 0],
  [0, "ENDSEC"],
  [0, "EOF"],
]);

/**
 * A made-up R2000 drawing with one application's XDATA on an APPID table record (a table record of the answer's tableRecords)
 * and a SHAPE, the only kind it skips (the answer's skipped counts, one key). Its answer's shapes are the ones a drawing
 * with a table record and a single skipped kind makes; the decoder compiles each such shape on its first object (see
 * format's factoryOf), so a file with them paid for it on its first call. Made up here, from no file.
 */
export const WARM_DXF_SMALL: string = dxf([
  [0, "SECTION"], [2, "HEADER"],
  [9, "$ACADVER"], [1, "AC1015"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "TABLES"],
  [0, "TABLE"], [2, "APPID"], [70, 1],
  [0, "APPID"], [2, "ACAD"], [70, 0], [1001, "ACAD"], [1000, "xdata"],
  [0, "ENDTAB"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "ENTITIES"],
  [0, "SHAPE"], [8, "0"], ...p(10, 10), [40, 1], [2, "SH1"],
  [0, "ENDSEC"],
  [0, "EOF"],
]);

/**
 * The same made-up drawing as AutoCAD Binary DXF bytes: the sentinel, then each group as an int16 code and a value of its
 * code's type (doubles, int16s, int32s, int64s, bytes, or a NUL-ended string). The reader's binary path (operation 150 on
 * bytes that start with the sentinel) is otherwise compiled on a binary file's first call: in Node, a 4.6 KB binary DXF's
 * first call was 0.86 ms against 0.41 once that path had run (scratchpad measurement, 2026-12-17). Made here from WARM_DXF.
 */
export function binaryDxf(text: string): Uint8Array {
  const sentinel = "AutoCAD Binary DXF\r\n\x1a\x00";
  const lines = text.split("\n");
  const out: number[] = [];
  for (let i = 0; i < sentinel.length; i++) out.push(sentinel.charCodeAt(i));
  const scratch = new DataView(new ArrayBuffer(8));
  const put = (n: number): void => {
    for (let i = 0; i < n; i++) out.push(scratch.getUint8(i));
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i]!, 10);
    const value = lines[i + 1]!;
    scratch.setInt16(0, code, true);
    put(2);
    // the same type table as the reader's (rust/src/read.rs: is_double_code and the rest), so the file is typed as it reads
    if ((code >= 10 && code < 60) || (code >= 110 && code < 150) || (code >= 210 && code < 240) || (code >= 460 && code < 470) || (code >= 1010 && code < 1060)) {
      scratch.setFloat64(0, parseFloat(value), true);
      put(8);
    } else if ((code >= 60 && code < 80) || (code >= 170 && code < 180) || (code >= 270 && code < 290) || (code >= 370 && code < 390) || (code >= 400 && code < 410) || (code >= 1060 && code < 1071)) {
      scratch.setInt16(0, parseInt(value, 10), true);
      put(2);
    } else if ((code >= 90 && code < 100) || (code >= 420 && code < 430) || (code >= 440 && code < 460) || code === 1071) {
      scratch.setInt32(0, parseInt(value, 10), true);
      put(4);
    } else if (code >= 160 && code < 170) {
      scratch.setBigInt64(0, BigInt(value), true);
      put(8);
    } else if (code >= 290 && code < 300) {
      out.push(value.trim() === "0" ? 0 : 1);
    } else {
      for (let k = 0; k < value.length; k++) out.push(value.charCodeAt(k) & 0xff);
      out.push(0);
    }
  }
  return Uint8Array.from(out);
}
