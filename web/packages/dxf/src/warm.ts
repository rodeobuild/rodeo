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

/** The made-up drawing: a header, a layer, a block, and a line, polyline, circle, arc, point, text, mtext, insert, hatch, ellipse, spline, solid and face. */
export const WARM_DXF: string = dxf([
  [0, "SECTION"], [2, "HEADER"],
  [9, "$ACADVER"], [1, "AC1015"],
  [9, "$INSUNITS"], [70, 4],
  [9, "$EXTMIN"], ...p(0, 0),
  [9, "$EXTMAX"], ...p(100, 100),
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "TABLES"],
  [0, "TABLE"], [2, "LAYER"], [70, 1],
  [0, "LAYER"], [2, "Walls"], [70, 0], [62, 3], [6, "CONTINUOUS"],
  [0, "ENDTAB"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "BLOCKS"],
  [0, "BLOCK"], [8, "0"], [2, "Mark"], [70, 0], ...p(0, 0), [3, "Mark"],
  [0, "LINE"], [8, "0"], ...p(0, 0), [11, 5], [21, 5], [31, 0],
  [0, "CIRCLE"], [8, "0"], ...p(0, 0), [40, 2],
  [0, "ENDBLK"], [8, "0"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "ENTITIES"],
  [0, "LINE"], [8, "Walls"], ...p(0, 0), [11, 50], [21, 0], [31, 0],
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
  [0, "ENDSEC"],
  [0, "EOF"],
]);
