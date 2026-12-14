// Made-up drawings for the checks, as AutoCAD 2000 DXF text for dwgFromDxf to write as DWG: exportDxf's text of a blank
// drawing with entities put in its model space (withEntities) and external references defined and inserted
// (withXrefBlocks: dwgFromDxf writes a BLOCK whose group 70 has bit 4 as an xref block record, its path from the BLOCK's
// group 1). No file of anyone's is needed.

/** The handles of a text from its $HANDSEED up, and the text with $HANDSEED moved past those taken. */
function handles(text: string): { next: () => string; done: (out: string) => string } {
  const seedKey = "$HANDSEED\n5\n";
  const seedAt = text.indexOf(seedKey) + seedKey.length;
  if (seedAt < seedKey.length) throw new Error("the text is not an AutoCAD 2000 DXF as exportDxf writes it");
  const seedEnd = text.indexOf("\n", seedAt);
  let next = parseInt(text.slice(seedAt, seedEnd), 16);
  return {
    next: () => (next++).toString(16).toUpperCase(),
    done: (out) => out.slice(0, seedAt) + next.toString(16).toUpperCase() + out.slice(seedEnd),
  };
}

/** `what` put just before the first `end` (a section's ENDSEC, a table's ENDTAB) after `after`. */
function putIn(text: string, after: string, end: string, what: readonly string[]): string {
  if (what.length === 0) return text;
  const at = text.indexOf(end, text.indexOf(after));
  return text.slice(0, at) + what.join("\n") + "\n" + text.slice(at);
}

/**
 * An AutoCAD 2000 DXF text as exportDxf writes it, with `n` more entities in model space on five layers named L0 to L4
 * (which the drawing's layer table does not list, as a DXF may): lines, polylines of 3 to 12 points, arcs, circles and
 * texts in turn, `seed` choosing their numbers.
 */
export function withEntities(text: string, n: number, seed = 1): string {
  const h = handles(text);
  let s = seed >>> 0 || 1;
  const r = (): number => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return Math.round((s / 4294967296) * 1e6) / 1000;
  };
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const head = ["5", h.next(), "330", "1", "100", "AcDbEntity", "8", `L${i % 5}`];
    switch (i % 5) {
      case 0:
        out.push(["0", "LINE", ...head, "100", "AcDbLine", "10", r(), "20", r(), "30", "0", "11", r(), "21", r(), "31", "0"].join("\n"));
        break;
      case 1: {
        const k = 3 + (i % 10);
        const pts: (string | number)[] = [];
        for (let j = 0; j < k; j++) pts.push("10", r(), "20", r());
        out.push(["0", "LWPOLYLINE", ...head, "100", "AcDbPolyline", "90", k, "70", i % 2, ...pts].join("\n"));
        break;
      }
      case 2:
        out.push(["0", "ARC", ...head, "100", "AcDbCircle", "10", r(), "20", r(), "30", "0", "40", 1 + r() / 100, "100", "AcDbArc", "50", r() % 360, "51", r() % 360].join("\n"));
        break;
      case 3:
        out.push(["0", "CIRCLE", ...head, "100", "AcDbCircle", "10", r(), "20", r(), "30", "0", "40", 1 + r() / 100].join("\n"));
        break;
      default:
        out.push(["0", "TEXT", ...head, "100", "AcDbText", "10", r(), "20", r(), "30", "0", "40", 2.5, "1", `T${i}`, "100", "AcDbText"].join("\n"));
    }
  }
  return h.done(putIn(text, "2\nENTITIES\n", "0\nENDSEC\n", out));
}

/**
 * An AutoCAD 2000 DXF text as exportDxf writes it, with an external reference to each of `names` (its path `<name>.dwg`)
 * inserted once into model space at the origin: a BLOCK_RECORD, a BLOCK of group 70 = 4 and its ENDBLK, and an INSERT.
 */
export function withXrefBlocks(text: string, names: readonly string[]): string {
  const h = handles(text);
  const tableKey = "TABLE\n2\nBLOCK_RECORD\n5\n";
  const tableAt = text.indexOf(tableKey);
  if (tableAt < 0) throw new Error("the text is not an AutoCAD 2000 DXF as exportDxf writes it");
  const table = text.slice(tableAt + tableKey.length, text.indexOf("\n", tableAt + tableKey.length));
  const records: string[] = [];
  const blocks: string[] = [];
  const inserts: string[] = [];
  for (const name of names) {
    const r = h.next();
    records.push(["0", "BLOCK_RECORD", "5", r, "330", table, "100", "AcDbSymbolTableRecord", "100", "AcDbBlockTableRecord", "2", name, "70", "0"].join("\n"));
    blocks.push(
      ["0", "BLOCK", "5", h.next(), "330", r, "100", "AcDbEntity", "8", "0", "100", "AcDbBlockBegin", "2", name, "70", "4", "10", "0", "20", "0", "30", "0", "3", name, "1", `${name}.dwg`]
        .concat(["0", "ENDBLK", "5", h.next(), "330", r, "100", "AcDbEntity", "8", "0", "100", "AcDbBlockEnd"])
        .join("\n"),
    );
    inserts.push(["0", "INSERT", "5", h.next(), "330", "1", "100", "AcDbEntity", "8", "0", "100", "AcDbBlockReference", "2", name, "10", "0", "20", "0", "30", "0"].join("\n"));
  }
  let out = putIn(text, "TABLE\n2\nBLOCK_RECORD\n", "0\nENDTAB\n", records);
  out = putIn(out, "2\nBLOCKS\n", "0\nENDSEC\n", blocks);
  out = putIn(out, "2\nENTITIES\n", "0\nENDSEC\n", inserts);
  return h.done(out);
}
