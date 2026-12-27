// Checks what a script file (.scr) does line by line (script.ts): where a space or the end of a line is Enter, texts and names with
// spaces, empty lines, comments, AutoLISP over several lines, and the line an error names. Run from web/:
//   node_modules/.bin/tsx src/features/cadplugins/lisp/script.check.ts

import { done, kit, ok, same } from "./checkKit.ts";
import { runScriptText } from "./script.ts";
import { LispError } from "./types.ts";

/** What a script draws: "line", "circle", "text Hello", one after another. */
async function drawn(script: string): Promise<string> {
  const k = kit();
  await runScriptText(k.it, script, "check.scr");
  return k.doc
    .all()
    .map((e) => (e.kind === "text" ? `text ${e.text}` : e.kind))
    .join(", ");
}

same(await drawn("LINE\n0,0\n100,0\n\n"), "line", "one answer a line, an empty line ending the LINE");
same(await drawn("LINE 0,0 100,0 \n"), "line", "a space at the end of the line is an Enter, and the line's end one more");
same(await drawn("LINE 0,0 100,0 100,50\n\nCIRCLE 0,0 5\n"), "line, line, circle", "answers on one line, then another command");
same(await drawn("CIRCLE\n0,0\n5\n"), "circle", "a CIRCLE one answer a line: the line's end is not a second Enter");
same(await drawn("LINE 0,0 5,0\r\n\r\nLINE 0,5 5,5\r\n\r\n"), "line, line", "Windows line ends");
same(await drawn("TEXT 0,0 2.5 0 Hello World\nCIRCLE 0,0 5\n"), "text Hello World, circle", "a text keeps its spaces and ends with its line");
same(await drawn("CIRCLE 0,0 5\n\n10,0 5\n"), "circle, circle", "an empty line with no command running repeats the last one");
same(await drawn("; a comment\n  CIRCLE 0,0 5\n; LINE 0,0 1,1\n"), "circle", "comments are left out, and a line may be indented");
same(await drawn('-LAYER M "Plan notes" \n(command "CIRCLE" "0,0" (if (= (getvar "CLAYER") "Plan notes") 5 50))\n'), "circle", "a name with spaces in double quotes");
same(await drawn("(defun ring (r)\n  ; a comment (\n  (command \"CIRCLE\" \"0,0\" r)\n)\n(ring 5)\nCIRCLE 0,0 6\n"), "circle, circle", "AutoLISP over several lines");

const failed = async (script: string): Promise<LispError> => {
  try {
    await drawn(script);
  } catch (e) {
    if (e instanceof LispError) return e;
  }
  return new LispError("no error");
};
const unknown = await failed("CIRCLE 0,0 5\nCIRCEL 0,0 5\n");
ok(unknown.message.includes("CIRCEL") && unknown.line === 2, `an unknown command names its line (${unknown.message}, line ${unknown.line})`);
const inList = await failed("CIRCLE 0,0 5\n(progn\n  (nothing)\n)\n");
same(inList.line, 2, "an error in AutoLISP names the line it starts on");
same((await failed("CIRCLE 0,0 5\n(setq a 1\n")).message.startsWith("malformed list"), true, "a list the script never closes is an error");

done("lisp script");
