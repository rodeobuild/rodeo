// Checks for the input built-ins (initget, the get* prompts, entsel, the dialogs and the small helpers).
// Run from web/:  npx tsx src/features/cadplugins/lisp/builtins/input.check.ts
// Every answer is given by the scripted user (scriptedUi.ts); points are millimetres unless a kit is in feet and inches.

import type { Interp } from "../eval.ts";
import { done, kit, ok, same } from "../checkKit.ts";
import { sysvar } from "../host.ts";
import { formatReal, prin1 } from "../printer.ts";
import { type Scripted } from "../scriptedUi.ts";
import type { Val } from "../types.ts";

const P = (x: number, y: number, z = 0): [number, number, number] => [x, y, z];
const TAU = 2 * Math.PI;

/** Sets a system variable the way the program would (tables.ts defines LASTPOINT, ANGBASE and the rest). */
function setVar(it: Interp, name: string, v: Val): void {
  const entry = it.host.sysvars?.get(name);
  if (!entry?.set) throw new Error(`no settable system variable ${name}`);
  entry.set(it, v);
}

/** A fresh kit whose user answers `answers`, in order. */
function fresh(answers: readonly Scripted[] = [], units: "mm" | "ftin" = "mm") {
  return kit({ answers, units });
}

// ---------------------------------------------------------------- initget itself
{
  const k = fresh();
  same(await k.run('(initget 1 "Yes No")'), "nil", "initget returns nil");
  same(await k.run("(initget)"), "nil", "initget with nothing returns nil");
  same(await k.run('(initget 0 "Yes No")'), "nil", "initget with bits 0 and keywords returns nil");
}

// ---------------------------------------------------------------- getpoint
{
  const k = fresh([P(1, 2)]);
  same(await k.run("(getpoint)"), "(1.0 2.0 0.0)", "getpoint: a picked point, in drawing units (mm)");
  same(k.ui.asked[0]?.method, "point", "getpoint asks the user for a point");
}
{
  const k = fresh([""]);
  same(await k.run("(getpoint)"), "nil", "getpoint: Enter gives nil");
}
{
  const k = fresh([null]);
  same(await k.run("(getpoint)"), "ERROR: Function cancelled", "getpoint: Esc raises Function cancelled");
}
{
  const k = fresh(["10,20"]);
  same(await k.run("(getpoint)"), "(10.0 20.0 0.0)", "getpoint: typed absolute x,y");
}
{
  const k = fresh(["10,20,5"]);
  same(await k.run("(getpoint)"), "(10.0 20.0 5.0)", "getpoint: typed absolute x,y,z");
}
{
  const k = fresh(["@5,0"]);
  same(await k.run("(getpoint '(1 1) \"Pick:\")"), "(6.0 1.0 0.0)", "getpoint: @dx,dy from the base point");
  same(k.ui.asked[0]?.prompt, "Pick:", "getpoint passes its prompt to the user");
}
{
  const k = fresh([P(1, 2), "@1,0"]);
  setVar(k.it, "LASTPOINT", null);
  same(await k.run("(getpoint)"), "(1.0 2.0 0.0)", "getpoint: first point is picked");
  same(await k.run("(getpoint)"), "(2.0 2.0 0.0)", "getpoint: @dx,dy with no base point is from LASTPOINT");
}
{
  const k = fresh(["@10<0"]);
  same(await k.run("(getpoint '(5 5))"), "(15.0 5.0 0.0)", "getpoint: @distance<angle from the base point");
}
{
  const k = fresh(["10<0"]);
  same(await k.run("(getpoint)"), "(10.0 0.0 0.0)", "getpoint: absolute distance<angle from the origin");
}
{
  const k = fresh(["@10<45"]);
  same(await k.run("(getpoint)"), "(7.07107 7.07107 0.0)", "getpoint: @distance<45 degrees from the origin with no base");
}
{
  const k = fresh(["hello", P(3, 4)]);
  same(await k.run("(getpoint)"), "(3.0 4.0 0.0)", "getpoint: bad text is asked again, then the point is taken");
  same(k.ui.asked.length, 2, "getpoint: asked twice after one bad answer");
  same(k.printed(), "\nInvalid point.", "getpoint: AutoCAD's complaint is printed");
}
{
  const k = fresh(["", P(1, 2)]);
  await k.run("(initget 1)");
  same(await k.run("(getpoint)"), "(1.0 2.0 0.0)", "getpoint: bit 1 forbids Enter, so it asks again");
  same(k.printed(), "\nInvalid point.", "getpoint: bit 1 complaint printed");
  same(k.ui.asked.length, 2, "getpoint: Enter and then the point are two questions");
}
{
  const k = fresh(["10,20,30", "10,20"]);
  await k.run("(initget 64)");
  same(await k.run("(getpoint)"), "(10.0 20.0 0.0)", "getpoint: bit 64 refuses a typed Z value");
  same(k.printed(), "\nInvalid point.", "getpoint: bit 64 complaint printed");
}
{
  const k = fresh(["hello"]);
  await k.run("(initget 128)");
  same(await k.run("(getpoint)"), '"hello"', "getpoint: bit 128 returns typed text as a string");
}
{
  const k = fresh(["Exit"]);
  await k.run('(initget 0 "Undo Exit")');
  same(await k.run("(getpoint)"), '"Exit"', "getpoint: a keyword in full");
}
{
  const k = fresh(["u"]);
  await k.run('(initget 0 "Undo Exit")');
  same(await k.run("(getpoint)"), '"Undo"', "getpoint: a keyword by its capitals");
}
{
  const k = fresh(["x"]);
  await k.run('(initget 0 "eXit")');
  same(await k.run("(getpoint)"), '"eXit"', "getpoint: a mixed-case keyword is returned as written");
}
{
  const k = fresh(["sp"]);
  await k.run('(initget 0 "Stop,SP")');
  same(await k.run("(getpoint)"), '"Stop"', "getpoint: LONG,ABBR form matches the abbreviation and returns the long word");
}
{
  const k = fresh(["oui", "non"]);
  await k.run('(initget 0 "Oui Non _Yes No")');
  same(await k.run("(getpoint)"), '"Yes"', "getpoint: localised form returns the global word for the local one");
  await k.run('(initget 0 "Oui Non _Yes No")');
  same(await k.run("(getpoint)"), '"No"', "getpoint: localised form, second word");
}
{
  // initget applies to the next call only
  const k = fresh(["Yes", "Yes", P(1, 2)]);
  await k.run('(initget 0 "Yes")');
  same(await k.run("(getpoint)"), '"Yes"', "initget: the keyword works on its first call");
  same(await k.run("(getpoint)"), "(1.0 2.0 0.0)", "initget: cleared after one use, so the next Yes is not a keyword");
  same(k.printed(), "\nInvalid point.", "initget cleared: the word is refused");
}
{
  const k = fresh(["Oui", P(1, 1)]);
  await k.run("(initget 1 \"Oui\")");
  same(await k.run("(getpoint)"), '"Oui"', "initget bit 1 and a keyword: the keyword is still taken");
  same(k.ui.asked.length, 1, "keyword answered first time");
}
{
  const k = fresh([P(254, 0, 0)], "ftin");
  same(await k.run("(getpoint)"), "(10.0 0.0 0.0)", "getpoint in feet and inches: 254 mm is 10 units");
}
{
  const k = fresh([P(254, 0, 0), "@2,0"], "ftin");
  await k.run("(getpoint)");
  same(await k.run("(getpoint)"), "(12.0 0.0 0.0)", "getpoint in feet and inches: @2,0 is two units from the last point");
}

// ---------------------------------------------------------------- LASTPOINT
{
  const k = fresh([P(1, 2)]);
  setVar(k.it, "LASTPOINT", null);
  await k.run("(getpoint)");
  same(prin1(sysvar(k.it, "LASTPOINT")), "(1.0 2.0 0.0)", "getpoint sets LASTPOINT in drawing units");
}
{
  const k = fresh([P(1, 2), P(4, 6)]);
  setVar(k.it, "LASTPOINT", null);
  await k.run("(getdist)");
  same(prin1(sysvar(k.it, "LASTPOINT")), "(4.0 6.0 0.0)", "getdist with two points leaves LASTPOINT at the second point");
}

// ---------------------------------------------------------------- getcorner
{
  const k = fresh([P(5, 6)]);
  same(await k.run("(getcorner '(1 1) \"Other corner:\")"), "(5.0 6.0 0.0)", "getcorner: a picked corner");
  same(k.ui.asked[0]?.prompt, "Other corner:", "getcorner passes its prompt");
}
{
  const k = fresh([""]);
  same(await k.run("(getcorner '(1 1))"), "nil", "getcorner: Enter gives nil");
}
{
  const k = fresh(["@3,3"]);
  same(await k.run("(getcorner '(1 1))"), "(4.0 4.0 0.0)", "getcorner: typed relative corner from the base");
}
{
  const k = fresh([null]);
  same(await k.run("(getcorner '(1 1))"), "ERROR: Function cancelled", "getcorner: Esc raises Function cancelled");
}

// ---------------------------------------------------------------- getdist
{
  const k = fresh([P(30, 40)]);
  same(await k.run("(getdist '(0 0) \"Length:\")"), "50.0", "getdist: one point from the base gives the distance");
}
{
  const k = fresh(["25"]);
  same(await k.run("(getdist '(0 0))"), "25.0", "getdist: a typed number is the distance");
}
{
  const k = fresh(["@3,4"]);
  same(await k.run("(getdist '(0 0))"), "5.0", "getdist: a typed relative point is measured from the base");
}
{
  const k = fresh([P(0, 0), P(3, 4)]);
  same(await k.run("(getdist)"), "5.0", "getdist: two points with no base");
  same(k.ui.asked[1]?.prompt, "\nSecond point: ", "getdist: second point is asked for");
}
{
  const k = fresh([""]);
  same(await k.run("(getdist '(0 0))"), "nil", "getdist: Enter gives nil");
}
{
  const k = fresh([null]);
  same(await k.run("(getdist '(0 0))"), "ERROR: Function cancelled", "getdist: Esc raises Function cancelled");
}
{
  const k = fresh([P(0, 0), P(2, 0)]);
  await k.run("(initget 2)");
  same(await k.run("(getdist '(0 0))"), "2.0", "getdist: bit 2 refuses a zero distance, then the next point is taken");
  same(k.printed(), "\nValue must be nonzero.", "getdist: bit 2 complaint printed");
}
{
  const k = fresh([P(0, 0), P(0, 0), P(0, 0), P(2, 0)]);
  await k.run("(initget 2)");
  same(await k.run("(getdist)"), "2.0", "getdist: bit 2 with two equal points asks both again");
  same(k.ui.asked.length, 4, "getdist: four questions for two attempts");
}
{
  const k = fresh(["-5", "5"]);
  await k.run("(initget 4)");
  same(await k.run("(getdist '(0 0))"), "5.0", "getdist: bit 4 refuses a negative typed number");
  same(k.printed(), "\nValue must be positive.", "getdist: bit 4 complaint printed");
}
{
  const k = fresh(["abc", "7"]);
  same(await k.run("(getdist '(0 0))"), "7.0", "getdist: bad text asks again");
  same(k.printed(), "\nInvalid point.", "getdist: bad text complaint printed");
}
{
  const k = fresh([P(254, 0)], "ftin");
  same(await k.run("(getdist '(0 0))"), "10.0", "getdist in feet and inches: 254 mm is 10 units");
}

// ---------------------------------------------------------------- getangle and getorient
{
  const k = fresh([P(0, 0), P(1, 1)]);
  same(await k.run("(getangle)"), formatReal(Math.atan2(1, 1)), "getangle: two points equal atan2 (pi/4)");
}
{
  const k = fresh([P(0, 0), P(0, 1)]);
  same(await k.run("(getangle)"), formatReal(Math.atan2(1, 0)), "getangle: straight up is atan2 (pi/2)");
}
{
  const k = fresh([P(0, 0), P(1, 0)]);
  same(await k.run("(getangle)"), "0.0", "getangle: straight right is 0");
}
{
  const k = fresh([P(0, 0), P(-1, 0)]);
  same(await k.run("(getangle)"), formatReal(Math.PI), "getangle: straight left is pi");
}
{
  const k = fresh([P(0, 0), P(0, -1)]);
  same(await k.run("(getangle)"), formatReal((3 * Math.PI) / 2), "getangle: a downward direction is normalised to 3pi/2");
}
{
  const k = fresh([P(0, 1)]);
  same(await k.run("(getangle '(0 0 0))"), formatReal(Math.PI / 2), "getangle: one point from the base");
}
{
  const k = fresh(["90"]);
  same(await k.run("(getangle)"), formatReal(Math.PI / 2), "getangle: a typed angle in degrees is returned in radians");
}
{
  const k = fresh(["-45"]);
  same(await k.run("(getangle)"), formatReal(-Math.PI / 4), "getangle: a typed negative angle stays negative");
}
{
  const k = fresh([P(0, 0), P(1, 0)]);
  setVar(k.it, "ANGBASE", 1);
  same(await k.run("(getangle)"), formatReal(TAU - 1), "getangle: measured from ANGBASE (0 - 1 is 2pi - 1)");
}
{
  const k = fresh([P(0, 0), P(1, 0)]);
  setVar(k.it, "ANGBASE", 1);
  same(await k.run("(getorient)"), "0.0", "getorient: absolute, so ANGBASE does not change it");
}
{
  const k = fresh(["90"]);
  same(await k.run("(getorient)"), formatReal(Math.PI / 2), "getorient: a typed angle in degrees");
}
{
  const k = fresh([P(0, 0), P(0, 1)]);
  same(await k.run("(getorient)"), formatReal(Math.PI / 2), "getorient: two points equal atan2");
}
{
  const k = fresh([""]);
  same(await k.run("(getangle)"), "nil", "getangle: Enter gives nil");
}
{
  const k = fresh([null]);
  same(await k.run("(getorient)"), "ERROR: Function cancelled", "getorient: Esc raises Function cancelled");
}
{
  const k = fresh(["0", "30"]);
  await k.run("(initget 2)");
  same(await k.run("(getangle)"), formatReal(Math.PI / 6), "getangle: bit 2 refuses a typed zero angle");
  same(k.printed(), "\nValue must be nonzero.", "getangle: bit 2 complaint printed");
}

// ---------------------------------------------------------------- getint
{
  const k = fresh(["12"]);
  same(await k.run("(getint \"Count:\")"), "12", "getint: a typed integer");
  same(k.ui.asked[0]?.method, "text", "getint asks for text");
}
{
  const k = fresh(["-7"]);
  same(await k.run("(getint)"), "-7", "getint: a negative integer");
}
{
  const k = fresh([""]);
  same(await k.run("(getint)"), "nil", "getint: Enter gives nil");
}
{
  const k = fresh([null]);
  same(await k.run("(getint)"), "ERROR: Function cancelled", "getint: Esc raises Function cancelled");
}
{
  const k = fresh(["abc", "4"]);
  same(await k.run("(getint)"), "4", "getint: bad text, then a good integer");
  same(k.printed(), "\nRequires an integer value.", "getint: AutoCAD's complaint printed");
  same(k.ui.asked.length, 2, "getint: asked twice");
}
{
  const k = fresh(["3.5", "8"]);
  same(await k.run("(getint)"), "8", "getint: a real is not an integer");
}
{
  const k = fresh(["no"]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getint)"), '"No"', "getint: a keyword is returned as a string");
}
{
  const k = fresh(["n"]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getint)"), '"No"', "getint: a keyword by its capital");
}
{
  const k = fresh(["0", "5"]);
  await k.run("(initget 2)");
  same(await k.run("(getint)"), "5", "getint: bit 2 refuses zero");
  same(k.printed(), "\nValue must be nonzero.", "getint: bit 2 complaint");
}
{
  const k = fresh(["-1", "3"]);
  await k.run("(initget 4)");
  same(await k.run("(getint)"), "3", "getint: bit 4 refuses a negative");
  same(k.printed(), "\nValue must be positive.", "getint: bit 4 complaint");
}
{
  const k = fresh(["abc"]);
  await k.run("(initget 128)");
  same(await k.run("(getint)"), '"abc"', "getint: bit 128 returns the typed text");
}
{
  const k = fresh(["", "8"]);
  await k.run("(initget 1)");
  same(await k.run("(getint)"), "8", "getint: bit 1 forbids Enter");
  same(k.printed(), "\nRequires an integer value.", "getint: bit 1 complaint");
}
{
  const k = fresh(Array.from({ length: 20 }, () => "x"));
  same(await k.run("(getint)"), "ERROR: Function cancelled", "getint: after 20 bad answers the call is cancelled");
  same(k.printed().split("Requires an integer value.").length - 1, 20, "getint: 20 complaints printed before the cancel");
}
{
  const k = fresh(["12"]);
  same(await k.run("(getint)"), "12", "getint: first call");
  same(await k.run("(getint)"), "ERROR: Function cancelled", "getint: with no answers left the user is treated as Esc");
}

// ---------------------------------------------------------------- getreal
{
  const k = fresh(["2.5"]);
  same(await k.run("(getreal)"), "2.5", "getreal: a typed real");
  same(k.ui.asked[0]?.method, "text", "getreal asks for text");
}
{
  const k = fresh(["7"]);
  same(await k.run("(getreal)"), "7.0", "getreal: a whole number comes back as a real");
}
{
  const k = fresh(["-1e3"]);
  same(await k.run("(getreal)"), "-1000.0", "getreal: exponent form");
}
{
  const k = fresh(["abc", ".5"]);
  same(await k.run("(getreal)"), "0.5", "getreal: bad text, then .5");
  same(k.printed(), "\nRequires numeric value.", "getreal: AutoCAD's complaint printed");
}
{
  const k = fresh([""]);
  same(await k.run("(getreal)"), "nil", "getreal: Enter gives nil");
}
{
  const k = fresh([null]);
  same(await k.run("(getreal)"), "ERROR: Function cancelled", "getreal: Esc raises Function cancelled");
}
{
  const k = fresh(["0", "1.5"]);
  await k.run("(initget 2)");
  same(await k.run("(getreal)"), "1.5", "getreal: bit 2 refuses zero");
  same(k.printed(), "\nValue must be nonzero.", "getreal: bit 2 complaint");
}
{
  const k = fresh(["x"]);
  await k.run("(initget 128)");
  same(await k.run("(getreal)"), '"x"', "getreal: bit 128 returns the typed text");
}

// ---------------------------------------------------------------- getstring
{
  const k = fresh(["hello"]);
  same(await k.run('(getstring "Name:")'), '"hello"', "getstring: typed text");
  same(k.ui.asked[0]?.prompt, "Name:", "getstring passes its prompt");
}
{
  const k = fresh([""]);
  same(await k.run("(getstring)"), '""', "getstring: Enter gives an empty string, not nil");
}
{
  const k = fresh(["hello world"]);
  same(await k.run("(getstring T)"), '"hello world"', "getstring: flag T allows spaces");
}
{
  const k = fresh(["hello world"]);
  same(await k.run('(getstring "x")'), '"hello"', "getstring: without the flag a space ends the text");
}
{
  const k = fresh([null]);
  same(await k.run("(getstring)"), "ERROR: Function cancelled", "getstring: Esc raises Function cancelled");
}

// ---------------------------------------------------------------- getkword
{
  const k = fresh(["Yes"]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getkword)"), '"Yes"', "getkword: a keyword in full");
}
{
  const k = fresh(["n"]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getkword)"), '"No"', "getkword: a keyword by its capital");
}
{
  const k = fresh([""]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getkword)"), "nil", "getkword: Enter gives nil");
}
{
  const k = fresh([null]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getkword)"), "ERROR: Function cancelled", "getkword: Esc raises Function cancelled");
}
{
  const k = fresh(["maybe", "No"]);
  await k.run('(initget 0 "Yes No")');
  same(await k.run("(getkword)"), '"No"', "getkword: a word that is not offered is asked again");
  same(k.printed(), "\nInvalid option keyword.", "getkword: AutoCAD's complaint printed");
}
{
  const k = fresh(["", "Yes"]);
  await k.run('(initget 1 "Yes No")');
  same(await k.run("(getkword)"), '"Yes"', "getkword: bit 1 forbids Enter");
  same(k.printed(), "\nInvalid option keyword.", "getkword: bit 1 complaint");
}
{
  const k = fresh(["non"]);
  await k.run('(initget 0 "Oui Non _Yes No")');
  same(await k.run("(getkword)"), '"No"', "getkword: localised keyword gives the global word");
}
{
  const k = fresh(["sp"]);
  await k.run('(initget 0 "Stop,SP No")');
  same(await k.run("(getkword)"), '"Stop"', "getkword: LONG,ABBR abbreviation");
}
{
  const k = fresh(["maybe"]);
  await k.run("(initget 128 \"Yes No\")");
  same(await k.run("(getkword)"), '"maybe"', "getkword: bit 128 returns other typed text");
}

// ---------------------------------------------------------------- entsel, nentsel, nentselp
{
  const k = fresh([{ id: "e1", at: P(10, 20) }, { id: "e2", at: P(1, 1) }]);
  same(await k.run("(cadr (entsel))"), "(10.0 20.0 0.0)", "entsel: the point where the object was picked");
  same(await k.run("(type (car (entsel)))"), "ENAME", "entsel: the first item is an entity name");
}
{
  const k = fresh([""]);
  same(await k.run("(entsel)"), "nil", "entsel: Enter gives nil");
}
{
  const k = fresh([null]);
  same(await k.run('(entsel "Pick:")'), "ERROR: Function cancelled", "entsel: Esc raises Function cancelled");
  same(k.ui.asked[0]?.prompt, "Pick:", "entsel passes its prompt");
}
{
  const k = fresh(["undo"]);
  await k.run('(initget 0 "Undo")');
  same(await k.run("(entsel)"), '"Undo"', "entsel: a keyword");
}
{
  const k = fresh(["", { id: "e3", at: P(0, 0) }]);
  await k.run("(initget 1)");
  same(await k.run("(cadr (entsel))"), "(0.0 0.0 0.0)", "entsel: bit 1 forbids Enter so it asks again");
  same(k.printed(), "\nInvalid selection.", "entsel: bit 1 complaint");
}
{
  const k = fresh([{ id: "e4", at: P(5, 6) }, { id: "e4", at: P(5, 6) }]);
  same(await k.run("(cadr (nentsel))"), "(5.0 6.0 0.0)", "nentsel: picked object and point");
  same(await k.run("(type (car (nentsel)))"), "ENAME", "nentsel: entity name type");
}
{
  const k = fresh([{ id: "e5", at: P(7, 8) }]);
  same(await k.run("(cadr (nentselp))"), "(7.0 8.0 0.0)", "nentselp: picked object and point");
}
{
  const k = fresh([null]);
  same(await k.run("(nentselp)"), "ERROR: Function cancelled", "nentselp: Esc raises Function cancelled");
}
{
  const k = fresh([""]);
  same(await k.run("(nentsel)"), "nil", "nentsel: Enter gives nil");
}

// ---------------------------------------------------------------- alert, getfiled, colours, help, menucmd
{
  const k = fresh();
  same(await k.run('(alert "Hi there")'), "nil", "alert returns nil");
  same(k.ui.alerts[0], "Hi there", "alert shows its text to the user");
}
{
  const k = fresh(["plan.dxf"]);
  same(await k.run('(getfiled "Open" "" "dxf" 0)'), '"plan.dxf"', "getfiled: the chosen name");
  same(k.ui.asked[0]?.method, "file", "getfiled asks for a file");
  same(k.ui.asked[0]?.prompt, "Open", "getfiled passes its title");
}
{
  const k = fresh(["out.dxf"]);
  same(await k.run('(getfiled "Save" "a" "dxf" 1)'), '"out.dxf"', "getfiled with flag 1 is a save");
}
{
  const k = fresh([""]);
  same(await k.run('(getfiled "Open" "" "dxf" 0)'), "nil", "getfiled: cancelled gives nil");
}
{
  const k = fresh(["3"]);
  same(await k.run("(acad_colordlg 7)"), "3", "acad_colordlg: the colour index picked");
  same(k.ui.asked[0]?.method, "color", "acad_colordlg asks the colour dialog");
}
{
  const k = fresh([null]);
  same(await k.run("(acad_colordlg 7)"), "nil", "acad_colordlg: cancelled gives nil");
}
{
  const k = fresh(["16711680"]);
  same(await k.run("(acad_truecolordlg 255)"), "16711680", "acad_truecolordlg: the true colour picked");
}
{
  const k = fresh();
  same(await k.run('(acad_helpdlg "x.hlp" 1)'), "nil", "acad_helpdlg is a no-op");
  same(await k.run('(help "x")'), "nil", "help is a no-op");
}
{
  const k = fresh();
  same(await k.run('(menucmd "ZOOM")'), "nil", "menucmd: a command gives nil");
  setVar(k.it, "ANGBASE", 0.5);
  same(await k.run('(menucmd "M=$(getvar,ANGBASE)")'), '"0.5"', "menucmd: $(getvar,NAME) in a DIESEL string");
  same(await k.run('(menucmd "M=$(edtime,0,yyyy)")'), '""', "menucmd: DIESEL codes not worked out give an empty string");
}

// ---------------------------------------------------------------- osnap, trans, textbox
{
  const k = fresh();
  same(await k.run("(osnap '(1 2 0) \"endp\")"), "(1.0 2.0 0.0)", "osnap returns the point unchanged");
  same(await k.run("(osnap '(1 2) \"end\")"), "(1.0 2.0 0.0)", "osnap: a 2D point comes back as 3D");
  same(await k.run('(osnap nil "endp")'), "nil", "osnap: nil point gives nil");
}
{
  const k = fresh();
  same(await k.run("(trans '(1 2 3) 0 1)"), "(1.0 2.0 3.0)", "trans: WCS to UCS is the same point");
  same(await k.run("(trans '(1 2) 1 0)"), "(1.0 2.0 0.0)", "trans: a 2D point comes back as 3D");
  same(await k.run("(trans '(1 2 3) 2 3)"), "(1.0 2.0 3.0)", "trans: display and paper codes are the same point");
  ok((await k.run("(trans '(1 2 3) 9 0)")).startsWith("ERROR: bad coordinate system"), "trans: an unknown code is an error");
  // an object coordinate system given by its extrusion vector: (0 0 -1) flips the x axis of the point
  same(await k.run("(trans '(1 0 0) 0 '(0 0 1))"), "(1.0 0.0 0.0)", "trans: the normal (0 0 1) is the world");
  same(await k.run("(trans '(1 0 0) 0 '(0 0 -1))"), "(-1.0 0.0 0.0)", "trans: the normal (0 0 -1) mirrors the x axis");
  same(await k.run("(trans '(1 0 0) '(0 0 -1) 0)"), "(-1.0 0.0 0.0)", "trans: from an extrusion vector to the world");
}
{
  const k = fresh();
  same(await k.run('(textbox \'((1 . "hello") (40 . 2.0)))'), "((0.0 0.0 0.0) (6.0 2.0 0.0))", "textbox: width is 0.6 x height x characters");
  same(await k.run('(textbox \'((1 . "ab") (40 . 1.0)))'), "((0.0 0.0 0.0) (1.2 1.0 0.0))", "textbox: a short text");
  same(await k.run('(textbox \'((1 . "")))'), "((0.0 0.0 0.0) (0.0 2.5 0.0))", "textbox: no height uses 2.5");
}

// ---------------------------------------------------------------- getcfg, setcfg
{
  const k = fresh();
  same(await k.run('(setcfg "APP/a" "b")'), '"b"', "setcfg returns the value");
  same(await k.run('(getcfg "APP/a")'), '"b"', "getcfg gives back what setcfg stored");
  same(await k.run('(getcfg "APP/none")'), "nil", "getcfg: an unset key gives nil");
  same(await k.run('(setcfg "APP/a" nil)'), "nil", "setcfg with nil removes the key");
  same(await k.run('(getcfg "APP/a")'), "nil", "getcfg: a removed key gives nil");
}

// ---------------------------------------------------------------- the complaints are the only extra output
{
  const k = fresh([P(1, 2)]);
  await k.run("(getpoint)");
  same(k.printed(), "", "a clean pick prints nothing");
}

// (initget "words") with no bits, as most programs write it
{
  const k = kit({ answers: ["y"] });
  same(await k.run('(initget "Yes No") (getkword "Add text? [Yes/No]: ")'), '"Yes"', "initget takes a keyword string alone");
}
done("lisp input");
