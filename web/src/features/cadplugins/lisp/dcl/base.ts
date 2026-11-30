// The predefined tiles every dialog may use (the names AutoCAD's base file gives them), written here as
// DCL text and read by the same parser as a program's own file. Written for Rodeo from the public DCL
// description of what each one holds; this is not a copy of the file AutoCAD ships. Where the public
// description did not say (the exact size of spacer_1, the look of retirement_button), the choice is
// noted beside it.

import { parseDcl, type DclFile } from "./parser.ts";

export const BASE_DCL = `
// A spacer with no size.
spacer_0 : spacer { width = 0; height = 0; }
// A spacer one character wide and one line tall (assumed: the public text gives no size).
spacer_1 : spacer { width = 1; height = 1; }

// Buttons. OK is the default (Enter presses it); Cancel is the cancel button (Esc presses it).
ok_button : button { key = "accept"; label = "OK"; is_default = true; fixed_width = true; width = 10; alignment = centered; }
cancel_button : button { key = "cancel"; label = "Cancel"; is_cancel = true; fixed_width = true; width = 10; alignment = centered; }
help_button : button { key = "help"; label = "Help"; fixed_width = true; width = 10; alignment = centered; }
info_button : button { key = "info"; label = "Info"; fixed_width = true; width = 10; alignment = centered; }
// A default button with no key of its own: the program gives it one (assumed).
default_button : button { is_default = true; fixed_width = true; width = 10; alignment = centered; }
// A button of standard width with no key or label (assumed).
retirement_button : button { fixed_width = true; width = 10; alignment = centered; }

// The line where a program puts its error message. set_tile "error" sets its text.
errtile : text { key = "error"; label = ""; is_bold = true; color = 1; fixed_width = true; width = 60; alignment = left; }

// Button rows, right-aligned.
ok_only : row { children_alignment = right; ok_button; }
ok_cancel : row { children_alignment = right; ok_button; cancel_button; }
ok_cancel_help : row { children_alignment = right; ok_button; cancel_button; help_button; }
ok_cancel_help_info : row { children_alignment = right; ok_button; cancel_button; help_button; info_button; }
ok_cancel_help_errtile : column { errtile; ok_cancel_help; }
`;

let cached: DclFile | undefined;

/** The predefined tiles as a parsed file (read once). */
export function baseFile(): DclFile {
  cached ??= parseDcl(BASE_DCL);
  return cached;
}
