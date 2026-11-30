// Checks the tables family: symbol tables, snvalid, the named-object dictionary, vlax-ldata and the system
// variables. Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/tables.check.ts
// Values are written as the types show: "INT 1", "REAL 2.5", "STR WALL", "LIST [REAL 0 REAL 0]", "nil".

import { done, kit, ok, same } from "../checkKit.ts";
import { Cons, Ename, Sym, type Val } from "../types.ts";

function jsOf(v: Val): string {
  if (v === null) return "nil";
  if (typeof v === "bigint") return `INT ${v}`;
  if (typeof v === "number") return `REAL ${v}`;
  if (typeof v === "string") return `STR ${v}`;
  if (v instanceof Sym) return `SYM ${v.name}`;
  if (v instanceof Ename) return `ENAME ${v.id}`;
  if (v instanceof Cons) {
    const items: string[] = [];
    let cur: Val = v;
    while (cur instanceof Cons) {
      items.push(jsOf(cur.car));
      cur = cur.cdr;
    }
    return cur === null ? `LIST [${items.join(" ")}]` : `PAIR [${items.join(" ")} . ${jsOf(cur)}]`;
  }
  return "OTHER";
}

const k = kit();
const d = k.doc;
const k2 = kit({ units: "ftin" });

/** The value of a form, written as jsOf writes it; an error as "ERROR: message". */
async function get(code: string, host = k): Promise<string> {
  try {
    return jsOf(await host.it.evalText(code));
  } catch (e) {
    return `ERROR: ${(e as Error).message}`;
  }
}

/** The name (group 2) of an entry. */
function nameOfEntry(e: Val): string {
  let cur: Val = e;
  while (cur instanceof Cons) {
    const pair = cur.car;
    if (pair instanceof Cons && pair.car === 2n && typeof pair.cdr === "string") return pair.cdr;
    cur = cur.cdr;
  }
  return "?";
}

/** Walks a symbol table with tblnext from the rewind to the nil at the end: the entry names in order. */
async function walk(table: string): Promise<string[]> {
  const out: string[] = [];
  let e: Val = await k.it.evalText(`(tblnext "${table}" T)`);
  while (e !== null) {
    out.push(nameOfEntry(e));
    e = await k.it.evalText(`(tblnext "${table}")`);
  }
  return out;
}

// ---- layers ------------------------------------------------------------------------------------------
d.ensureLayer("WALL");
d.ensureLayer("DOOR");
d.ensureLayer("NOTE");
d.setLayer("WALL", { pen: "#ff0000" });
d.setLayer("DOOR", { pen: "#00ff00", visible: false });
d.setLayer("NOTE", { pen: "#0000ff" });

same(await get('(cdr (assoc 2 (tblsearch "LAYER" "WALL")))'), "STR WALL", "the layer WALL is found by name");
same(await get('(cdr (assoc 2 (tblsearch "LAYER" "wall")))'), "STR WALL", "a layer is found whatever its case");
same(await get('(cdr (assoc 70 (tblsearch "LAYER" "WALL")))'), "INT 0", "a shown layer has flags 0");
same(await get('(cdr (assoc 62 (tblsearch "LAYER" "WALL")))'), "INT 1", "a red layer is colour 1");
same(await get('(cdr (assoc 6 (tblsearch "LAYER" "WALL")))'), "STR Continuous", "a layer's line type is Continuous");
same(await get('(cdr (assoc 62 (tblsearch "LAYER" "NOTE")))'), "INT 5", "a blue layer is colour 5");
same(await get('(cdr (assoc 62 (tblsearch "LAYER" "DOOR")))'), "INT -3", "an off layer's colour is negative");
same(await get('(cdr (assoc 70 (tblsearch "LAYER" "DOOR")))'), "INT 1", "a hidden layer has flag 1");
same(await get('(tblsearch "LAYER" "NOSUCH")'), "nil", "a layer that is not there is nil");
same(await get('(cdr (assoc 0 (tblsearch "LAYER" "WALL")))'), "STR LAYER", "the entry's type is LAYER");
same(await get('(car (car (tblsearch "LAYER" "WALL")))'), "INT 0", "the entry's first pair is group 0");
same(await get('(cdr (assoc 62 (tblsearch "LAYER" "WALL")))'), "INT 1", "the colour is an INT");

// ---- tblnext walking all layers ----------------------------------------------------------------------
const expected = d.layers().map((l) => l.name);
const walked = await walk("LAYER");
same(walked.length, expected.length, "tblnext walks every layer");
same(walked.join(","), expected.join(","), "in the drawing's order, once each");
same(walked.includes("WALL") && walked.includes("DOOR") && walked.includes("NOTE"), true, "all three made layers are walked");
same(await get('(progn (setq n 0) (setq e (tblnext "LAYER" T)) (while e (setq n (1+ n)) (setq e (tblnext "LAYER"))) n)'), `INT ${expected.length}`, "a loop of tblnext counts every layer, then stops at nil");
same(await get('(cdr (assoc 2 (tblnext "LAYER")))'), `STR ${expected[0]}`, "the call after that nil starts again from the first");
same(await get('(cdr (assoc 2 (tblnext "LAYER" T)))'), `STR ${expected[0]}`, "a rewind flag starts from the first");
same(await get('(progn (tblsearch "LAYER" "WALL" T) (cdr (assoc 2 (tblnext "LAYER"))))'), `STR ${expected[expected.indexOf("WALL") + 1]}`, "tblsearch with setnext makes the next call the one after");
same(await get('(tblsearch "LAYER")'), "ERROR: too few arguments", "tblsearch needs a name");
same(await get('(tblsearch "NOPE" "x")'), 'ERROR: tblsearch: unknown table "NOPE"', "an unknown table is refused");
same(await get('(tblnext "NOPE")'), 'ERROR: tblnext: unknown table "NOPE"', "tblnext refuses an unknown table too");

// ---- tblobjname -------------------------------------------------------------------------------------
same(await get('(tblobjname "LAYER" "WALL")'), "ENAME table:LAYER:WALL", "tblobjname gives an entity name for the entry");
same(await get('(tblobjname "LAYER" "NOSUCH")'), "nil", "tblobjname of a missing entry is nil");
same(await get('(tblobjname "BLOCK" "NOSUCH")'), "nil", "tblobjname of a missing block is nil");

// ---- blocks -----------------------------------------------------------------------------------------
const tmp = d.add({ kind: "circle", center: [0, 0, 0], radius: 1 }, { layer: "WALL" });
const chairSym = d.makeBlock([tmp], "CHAIR", [0, 0, 0]); // leaves an instance at the origin
same(await get('(cdr (assoc 2 (tblsearch "BLOCK" "CHAIR")))'), "STR CHAIR", "a block is found by name");
same(await get('(cdr (assoc 70 (tblsearch "BLOCK" "CHAIR")))'), "INT 0", "a block has flags 0");
same(await get('(cdr (assoc 10 (tblsearch "BLOCK" "CHAIR")))'), "LIST [REAL 0 REAL 0 REAL 0]", "a block's point is 0 0 0");
same(await get('(tblsearch "BLOCK" "NOSUCH")'), "nil", "a block that is not there is nil");
same(await get('(cdr (assoc 0 (tblsearch "BLOCK" "CHAIR")))'), "STR BLOCK", "the entry's type is BLOCK");
same((await walk("BLOCK")).join(","), "CHAIR", "tblnext walks the blocks");

// ---- styles, line types, dimension styles, appid, view, ucs, vport --------------------------------
same(await get('(cdr (assoc 2 (tblsearch "STYLE" "Standard")))'), "STR Standard", "the text style Standard is there");
same(await get('(cdr (assoc 3 (tblsearch "STYLE" "Standard")))'), "STR txt", "its font is txt");
same(await get('(cdr (assoc 42 (tblsearch "STYLE" "Standard")))'), "REAL 2.5", "its height is 2.5");
same(await get('(cdr (assoc 41 (tblsearch "STYLE" "Standard")))'), "REAL 1", "its width factor is 1");
same(await get('(cdr (assoc 71 (tblsearch "STYLE" "Standard")))'), "INT 0", "its generation flags are 0");
same(await get('(tblsearch "STYLE" "Arial")'), "nil", "a style that is not there is nil");
same((await walk("STYLE")).join(","), "Standard", "tblnext walks the one text style");
same(await get('(cdr (assoc 2 (tblsearch "LTYPE" "Continuous")))'), "STR Continuous", "Continuous is there");
same(await get('(cdr (assoc 2 (tblsearch "LTYPE" "ByLayer")))'), "STR ByLayer", "ByLayer is there");
same(await get('(cdr (assoc 2 (tblsearch "LTYPE" "ByBlock")))'), "STR ByBlock", "ByBlock is there");
same(await get('(tblsearch "LTYPE" "DASHED")'), "nil", "a line type that is not there is nil");
same((await walk("LTYPE")).join(","), "Continuous,ByLayer,ByBlock", "tblnext walks the three line types");
same(await get('(cdr (assoc 3 (tblsearch "LTYPE" "Continuous")))'), "STR Solid line", "Continuous's description");
same(await get('(cdr (assoc 2 (tblsearch "DIMSTYLE" "Standard")))'), "STR Standard", "the dimension style Standard is there");
same(await get('(tblsearch "DIMSTYLE" "Metric")'), "nil", "another dimension style is nil");
same((await walk("DIMSTYLE")).join(","), "Standard", "tblnext walks the one dimension style");
same(await get('(tblsearch "UCS" "World")'), "nil", "UCS is empty");
same(await get('(tblnext "UCS")'), "nil", "tblnext of UCS is nil");
same(await get('(tblnext "VIEW")'), "nil", "tblnext of VIEW is nil");
same(await get('(tblsearch "VIEW" "x")'), "nil", "VIEW is empty");
same(await get('(cdr (assoc 2 (tblsearch "VPORT" "*Active")))'), "STR *Active", "the active viewport is there");
same(await get('(cdr (assoc 10 (tblsearch "VPORT" "*Active")))'), "LIST [REAL 0 REAL 0]", "its lower left is 0 0");
same(await get('(cdr (assoc 11 (tblsearch "VPORT" "*Active")))'), "LIST [REAL 1 REAL 1]", "its upper right is 1 1");
same(await get('(cdr (assoc 40 (tblsearch "VPORT" "*Active")))'), "REAL 297", "its view height is the view size");
same(await get('(cdr (assoc 2 (tblsearch "APPID" "ACAD")))'), "STR ACAD", "APPID ACAD is there");
same(await get('(tblsearch "APPID" "XYZ")'), "nil", "another application id is nil");

// ---- snvalid ----------------------------------------------------------------------------------------
same(await get('(snvalid "PLAIN")'), "STR PLAIN", "a plain name is valid as it is");
same(await get('(snvalid "A<B")'), "STR A_B", "< is replaced by _");
same(await get('(snvalid "a/b:c")'), "STR a_b_c", "/ and : are replaced");
same(await get('(snvalid "")'), "nil", "an empty name is nil");

// ---- the named-object dictionary --------------------------------------------------------------------
same(await get("(namedobjdict)"), "ENAME dict:root", "namedobjdict is the root dictionary");
same(await get('(dictadd (namedobjdict) "APP" (quote ((1 . "x"))))'), "SYM T", "dictadd adds an entry and gives T");
same(await get('(dictadd (namedobjdict) "APP" (quote ((1 . "y"))))'), "nil", "dictadd of a key already there is nil");
same(await get('(cdr (assoc 1 (dictsearch (namedobjdict) "app")))'), "STR x", "dictsearch finds the entry whatever the case of its key");
same(await get('(cdr (assoc 0 (dictsearch (namedobjdict) "APP")))'), "STR XRECORD", "an entry with data is an XRECORD");
same(await get('(cdr (assoc -1 (dictsearch (namedobjdict) "APP")))'), "ENAME xrec:1", "its entity name is given");
same(await get('(dictsearch (namedobjdict) "NOSUCH")'), "nil", "a key that is not there is nil");
same(await get('(dictadd (namedobjdict) "OBJ" (tblobjname "LAYER" "WALL"))'), "SYM T", "dictadd takes an entity as a reference");
same(await get('(cdr (assoc 0 (dictsearch (namedobjdict) "OBJ")))'), "STR ENTITY", "a reference is an ENTITY");
same(await get('(dictadd (namedobjdict) "BAD" 5)'), "ERROR: bad argument type: consp: 5", "dictadd refuses a number");
same(await get('(dictrename (namedobjdict) "APP" "APP2")'), "SYM T", "dictrename renames an entry");
same(await get('(dictsearch (namedobjdict) "APP")'), "nil", "the old key is gone");
same(await get('(cdr (assoc 1 (dictsearch (namedobjdict) "APP2")))'), "STR x", "the new key has the data");
same(await get('(dictrename (namedobjdict) "NOSUCH" "Z")'), "nil", "renaming a key that is not there is nil");
same(await get('(dictremove (namedobjdict) "APP2")'), "SYM T", "dictremove removes an entry");
same(await get('(dictremove (namedobjdict) "APP2")'), "nil", "removing it again is nil");
same(await get('(progn (dictadd (namedobjdict) "K1" (quote ((1 . "a")))) (dictadd (namedobjdict) "K2" (quote ((1 . "b")))) (cdr (assoc 0 (dictnext (namedobjdict) T))))'), "STR ENTITY", "dictnext from the rewind gives the first entry added (OBJ)");
same(await get('(cdr (assoc 1 (dictnext (namedobjdict))))'), "STR a", "the next call gives K1");
same(await get('(cdr (assoc 1 (dictnext (namedobjdict))))'), "STR b", "and the next gives K2");
same(await get('(dictnext (namedobjdict))'), "nil", "after the last entry dictnext is nil");
same(await get('(dictsearch 5 "x")'), "ERROR: dictsearch: bad argument type: dictionary: 5", "a number is not a dictionary");

// ---- vlax-ldata -----------------------------------------------------------------------------------
same(await get('(vlax-ldata-put "k" 5)'), "INT 5", "vlax-ldata-put gives the value");
same(await get('(vlax-ldata-get "k")'), "INT 5", "vlax-ldata-get gives it back");
same(await get('(vlax-ldata-get "nope" "dflt")'), "STR dflt", "a missing key gives the default");
same(await get('(vlax-ldata-get "nope")'), "nil", "a missing key with no default is nil");
same(await get('(vlax-ldata-put "k" "text")'), "STR text", "a key can be set again with another type");
same(await get('(vlax-ldata-get "k")'), "STR text", "and it holds the new value");
same(await get('(vlax-ldata-delete "k")'), "SYM T", "vlax-ldata-delete removes a key");
same(await get('(vlax-ldata-delete "k")'), "nil", "deleting it again is nil");
same(await get('(progn (vlax-ldata-put "a" 1) (length (vlax-ldata-list)))'), "INT 1", "vlax-ldata-list lists the keys");

// ---- system variables: defaults and types -----------------------------------------------------------
const sv: [string, string][] = [
  ["CMDECHO", "INT 1"],
  ["OSMODE", "INT 4133"],
  ["BLIPMODE", "INT 1"],
  ["ORTHOMODE", "INT 0"],
  ["CMDACTIVE", "INT 0"],
  ["ERRNO", "INT 0"],
  ["DIMZIN", "INT 8"],
  ["DIMSCALE", "REAL 1"],
  ["CECOLOR", "STR BYLAYER"],
  ["TEXTSTYLE", "STR Standard"],
  ["PICKBOX", "INT 3"],
  ["LUPREC", "INT 4"],
  ["VIEWSIZE", "REAL 297"],
  ["APERTURE", "INT 10"],
  ["TEXTSIZE", "REAL 2.5"],
  ["LASTPOINT", "LIST [REAL 0 REAL 0 REAL 0]"],
  ["DWGNAME", "STR check.vwx"],
  ["ACADVER", "STR 24.3s (LMS Tech)"],
  ["DIMTXT", "REAL 2.5"],
  ["HIGHLIGHT", "INT 1"],
  ["ATTREQ", "INT 1"],
  ["TILEMODE", "INT 1"],
  ["FILLETRAD", "REAL 0"],
  ["CELTYPE", "STR ByLayer"],
  ["LUNITS", "INT 2"],
  ["DWGPREFIX", "STR /"],
  ["UCSFOLLOW", "INT 0"],
  ["CVPORT", "INT 2"],
  ["ANGBASE", "REAL 0"],
  ["AREA", "REAL 0"],
  ["DIMEXO", "REAL 0.625"],
  ["ATTDIA", "INT 0"],
  ["CTAB", "STR Model"],
  ["ANGDIR", "INT 0"],
  ["PLINEWID", "REAL 0"],
  ["DIMDEC", "INT 4"],
  ["DIMASZ", "REAL 2.5"],
  ["AUNITS", "INT 0"],
  ["AUPREC", "INT 0"],
  ["FILEDIA", "INT 1"],
  ["DIMGAP", "REAL 0.625"],
  ["SNAPANG", "REAL 0"],
  ["TEMPPREFIX", "STR /tmp/"],
  ["NOMUTT", "INT 0"],
  ["UNDOCTL", "INT 5"],
  ["LTSCALE", "REAL 1"],
  ["GRIDMODE", "INT 0"],
  ["USERR1", "REAL 0"],
  ["USERI1", "INT 0"],
  ["DIMTOH", "INT 0"],
  ["ELEVATION", "REAL 0"],
  ["PLATFORM", "STR Rodeo"],
  ["INSUNITS", "INT 4"],
  ["TRUSTEDPATHS", "STR "],
  ["LOGINNAME", "STR user"],
  ["LISPSYS", "INT 1"],
  ["EXPERT", "INT 0"],
  ["SECURELOAD", "INT 1"],
  ["DIMSTYLE", "STR Standard"],
  ["PRODUCT", "STR AutoCAD"],
  ["LOCALE", "STR ENU"],
  ["LIMMAX", "LIST [REAL 420 REAL 297]"],
  ["PICKSTYLE", "INT 1"],
  ["THICKNESS", "REAL 0"],
  ["PICKFIRST", "INT 1"],
  ["LASTANGLE", "REAL 0"],
  ["MTFLAGS", "INT 0"],
  ["MYDOCUMENTSPREFIX", "STR /"],
  ["PERIMETER", "REAL 0"],
  ["MIRRTEXT", "INT 1"],
  ["SNAPMODE", "INT 0"],
  ["COORDS", "INT 2"],
  ["DYNMODE", "INT 3"],
  ["CMDNAMES", "STR "],
  ["UCSXDIR", "LIST [REAL 1 REAL 0 REAL 0]"],
  ["MEASUREMENT", "INT 1"],
  ["DISTANCE", "REAL 0"],
  ["CHAMFERA", "REAL 0"],
  ["USERS1", "STR "],
  ["USERR5", "REAL 0"],
  ["SCREENSIZE", "LIST [REAL 1280 REAL 720]"],
];
let svOk = 0;
for (const [name, want] of sv) {
  const got = await get(`(getvar "${name}")`);
  same(got, want, `getvar "${name}"`);
  svOk++;
}
ok(svOk === sv.length, "every listed system variable was read");
same(await get('(getvar "CLAYER")'), `STR ${d.currentLayer()}`, "CLAYER is the current layer");
same((await get('(getvar "CDATE")')).startsWith(`REAL ${new Date().getFullYear()}`), true, "CDATE is a real from the clock, yyyymmdd.hhmmssmmm");
same((await get('(getvar "DATE")')).startsWith("REAL 24"), true, "DATE is a Julian day");
same(await get('(getvar "TDCREATE")') !== "nil", true, "TDCREATE is there");
same(await get('(getvar "NOSUCHVAR")'), "nil", "getvar of an undefined variable is nil");
same(await get("(getvar 5)"), "ERROR: bad argument type: stringp: 5", "getvar needs a name");

const mm = await get('(getvar "MILLISECS")');
same(mm.startsWith("INT ") && Number(mm.slice(4)) >= 0 && Number(mm.slice(4)) <= 999, true, "MILLISECS is an INT from 0 to 999");

// ---- live variables and setvar ----------------------------------------------------------------------
same(await get('(setvar "CLAYER" "NOTE")'), "STR NOTE", "setvar gives back the value");
same(d.currentLayer(), "NOTE", "CLAYER set changes the drawing's current layer");
same(await get('(getvar "CLAYER")'), "STR NOTE", "and getvar reads it back");
same(await get('(setvar "CLAYER" "NOPE")'), 'ERROR: AutoCAD variable setting rejected: "CLAYER" "NOPE" is not a layer in this drawing', "CLAYER must name a layer");
same(d.currentLayer(), "NOTE", "a refused CLAYER changes nothing");
same(await get('(setvar "CECOLOR" "1")'), "STR 1", "CECOLOR keeps text");
same(await get('(setvar "CMDECHO" 0)'), "INT 0", "an INT sets an INT variable");
same(await get('(getvar "CMDECHO")'), "INT 0", "and it reads back");
same(await get('(setvar "DIMSCALE" 2)'), "REAL 2", "an INT is taken by a REAL variable, which keeps it as a REAL");
same(await get('(getvar "DIMSCALE")'), "REAL 2", "and it is kept as a REAL");
same(await get('(setvar "CMDECHO" 1.5)'), 'ERROR: AutoCAD variable setting rejected: "CMDECHO" takes INT values', "a REAL is refused for an INT variable");
same(await get('(setvar "CECOLOR" 1)'), 'ERROR: AutoCAD variable setting rejected: "CECOLOR" takes STR values', "a number is refused for a text variable");
same(await get('(setvar "LASTPOINT" (list 1.0 2.0 0.0))'), "LIST [REAL 1 REAL 2 REAL 0]", "a point sets a point variable");
same(await get('(setvar "LASTPOINT" 5)'), 'ERROR: AutoCAD variable setting rejected: "LASTPOINT" takes point values', "a number is refused for a point variable");
same(await get('(setvar "ACADVER" "x")'), 'ERROR: AutoCAD variable setting rejected: "ACADVER" is read-only', "a read-only variable is refused");
same(await get('(setvar "NOSUCHVAR" 1)'), 'ERROR: AutoCAD variable setting rejected: "NOSUCHVAR" is not a system variable', "an undefined variable is refused");
same(await get('(setvar "CMDECHO")'), "ERROR: too few arguments", "setvar needs a value");
same(await get('(setvar "MODEMACRO" "Hello there")'), 'STR Hello there', "MODEMACRO sets the text");
same(k.ui.statuses.at(-1), "Hello there", "and shows it in the status line");
same(await get('(getvar "MODEMACRO")'), "STR Hello there", "MODEMACRO reads back");
same(await get('(setvar "TEXTSIZE" 4.0)'), "REAL 4", "a set variable keeps its new value");
same(await get('(getvar "TEXTSIZE")'), "REAL 4", "and getvar sees it");

// ---- extents follow the drawing -----------------------------------------------------------------------
same(await get('(getvar "EXTMIN")'), "LIST [REAL -1 REAL -1 REAL 0]", "the block instance at the origin counts in EXTMIN (its definition's box)");
same(await get('(getvar "EXTMAX")'), "LIST [REAL 1 REAL 1 REAL 0]", "and in EXTMAX");
d.erase([chairSym]);
same(await get('(car (getvar "EXTMIN"))'), "REAL 100000000000000000000", "with nothing drawn the extents are AutoCAD's default 1e20");
d.add({ kind: "line", a: [0, 0, 0], b: [10, 20, 0] }, { layer: "WALL" });
same(await get('(getvar "EXTMIN")'), "LIST [REAL 0 REAL 0 REAL 0]", "EXTMIN is the lower corner of the drawing");
same(await get('(getvar "EXTMAX")'), "LIST [REAL 10 REAL 20 REAL 0]", "EXTMAX is the upper corner of the drawing");
same(await get('(setvar "EXTMIN" 1)'), 'ERROR: AutoCAD variable setting rejected: "EXTMIN" is read-only', "EXTMIN is read-only");

// ---- feet and inches drawing -------------------------------------------------------------------------
same(await get('(getvar "TEXTSIZE")', k2), "REAL 0.2", "in a feet and inches drawing text is 0.2");
same(await get('(getvar "DIMTXT")', k2), "REAL 0.18", "DIMTXT is 0.18");
same(await get('(getvar "DIMZIN")', k2), "INT 0", "DIMZIN is 0");
same(await get('(getvar "INSUNITS")', k2), "INT 1", "INSUNITS is 1 for inches");
same(await get('(getvar "MEASUREMENT")', k2), "INT 0", "MEASUREMENT is 0 (imperial)");
same(await get('(getvar "LIMMAX")', k2), "LIST [REAL 12 REAL 9]", "the imperial limit is 12 by 9");
same(await get('(getvar "VIEWSIZE")', k2), "REAL 11.692913385826772", "the view size is 297 mm in inches");

// ---- the walk of the tables after changes -----------------------------------------------------------
same((await walk("LAYER")).length, d.layers().length, "tblnext walks the layers as they are now");

// getvar and setvar take the name as a string or as a symbol; the variables a corpus program reads exist with AutoCAD's type
same(await get("(getvar 'UNDOCTL)"), "INT 5", "getvar takes a symbol: UNDOCTL is 5");
same(await get('(getvar "undoctl")'), "INT 5", "getvar takes a string in any case");
same(await get("(progn (setvar 'CMDECHO 0) (getvar 'cmdecho))"), "INT 0", "setvar takes a symbol and getvar reads it back");
same((await get("(getvar 'ROAMABLEROOTPREFIX)")).startsWith("STR "), true, "ROAMABLEROOTPREFIX is a string");
same(await get("(getvar 'PLINETYPE)"), "INT 2", "PLINETYPE is 2 (AutoCAD's default)");
same(await get("(progn (setvar 'PICKADD 0) (getvar 'PICKADD))"), "INT 0", "PICKADD is settable");

done("tables");
