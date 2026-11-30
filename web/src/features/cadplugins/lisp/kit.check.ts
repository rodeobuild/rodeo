// Checks the checks' own kit (checkKit.ts) and the scripted user. Run from web/:
//   npx tsx src/features/cadplugins/lisp/kit.check.ts

import { done, kit, ok, same } from "./checkKit.ts";
import { needDoc, sysvar, unit } from "./host.ts";

const k = kit({ answers: [[1, 2, 0], "Yes", "", null], files: { "data/Notes.TXT": "hello" } });
same(await k.run("(+ 1 2)"), "3", "the interpreter runs");
same(await k.run("(car nil"), "ERROR: malformed list on input", "an error is given as text");
await k.run('(princ "hi")');
same(k.printed(), "hi", "printing is collected");
same(k.printed(), "", "and cleared once read");
ok(needDoc(k.it) === k.doc && unit(k.it) === 1, "the drawing is the host's, in millimetres");
same(unit(kit({ units: "ftin" }).it), 25.4, "a feet-and-inches drawing counts in inches");
same(sysvar(k.it, "NOSUCHVAR", "x"), "x", "an undefined system variable gives the fallback");
same(JSON.stringify(await k.ui.point({ prompt: "pt" })), '{"kind":"value","value":[1,2,0]}', "a scripted point");
same(JSON.stringify(await k.ui.text({ prompt: "kw", keywords: ["Yes", "No"], spaces: false })), '{"kind":"keyword","word":"Yes"}', "a scripted keyword");
same((await k.ui.text({ prompt: "t", spaces: false })).kind, "enter", '"" is Enter');
same((await k.ui.point({ prompt: "p" })).kind, "cancel", "null is Esc");
same((await k.ui.point({ prompt: "p" })).kind, "cancel", "no answer left is Esc");
same(k.ui.asked.length, 5, "every question is written down");
same(k.it.host.files?.find("notes.txt"), "data/Notes.TXT", "a file is found by its bare name, whatever its case");
done("lisp kit");
