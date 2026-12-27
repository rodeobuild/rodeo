// An AutoCAD script (.scr): each line is what would be typed at AutoCAD's command line. A space there is Enter, as the end of
// the line is, but in a text, which only the end of its line finishes. So an empty line, two spaces in a row or a space at the end
// of a line are each an Enter with nothing typed: it answers the question a command is asking with nothing, and with no command
// running it repeats the last one. A name with spaces goes in double quotes. A line that starts with ";" is a comment, and
// one that starts with "(" is AutoLISP, up to the line that closes it. No DOM: script.check.ts runs it as it is.

import { enterLine, feedCommandArg, stateOf } from "./builtins/commands/engine.ts";
import type { Interp } from "./eval.ts";
import { read } from "./reader.ts";
import { LispError } from "./types.ts";

/** Runs a script's text. An error carries the line of the script it came from. */
export async function runScriptText(it: Interp, text: string, name: string): Promise<void> {
  const lines = text.split(/\r?\n/);
  // the last line's own end is not one more line
  if (lines[lines.length - 1] === "") lines.pop();
  for (let i = 0; i < lines.length; i++) {
    const first = i;
    const line = (lines[i] ?? "").trimStart();
    if (line.startsWith(";")) continue;
    try {
      if (line.startsWith("(")) {
        let code = line;
        while (isOpen(code) && i + 1 < lines.length) code += `\n${lines[++i]}`;
        await it.evalText(code, name);
      } else await typeLine(it, line);
    } catch (e) {
      if (e instanceof LispError) {
        e.line = first + (e.line ?? 1);
        e.file ??= name;
      }
      throw e;
    }
  }
}

/** Whether AutoLISP code ends inside a list or a string, so that it goes on in the next line. */
function isOpen(code: string): boolean {
  try {
    read(code);
    return false;
  } catch (e) {
    return e instanceof LispError && e.message.startsWith("malformed list");
  }
}

/** Types one line: each word answers one question. */
async function typeLine(it: Interp, line: string): Promise<void> {
  let rest: string | null = line;
  while (rest !== null) {
    let word: string = rest;
    let after: string | null = null;
    if (!stateOf(it).active?.waiting?.spaces) {
      const quoted: RegExpExecArray | null = /^"([^"]*)"(?: |$)/.exec(rest);
      const end: number = quoted ? quoted[0].trimEnd().length : rest.indexOf(" ");
      if (end >= 0 && end < rest.length) after = rest.slice(end + 1);
      word = quoted ? (quoted[1] ?? "") : end < 0 ? rest : rest.slice(0, end);
    }
    rest = after;
    await (word === "" ? enterLine(it) : feedCommandArg(it, word));
  }
}
