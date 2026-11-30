// Checks for builtins/dcl.ts, in Node, with a fake view: it records what the model told it and fires
// the events a script gives it (typing, pressing buttons, Esc). Each check is a small AutoLISP program
// run through the interpreter, with what the program gave back or set read back.
// Run: cd web && npx tsx src/features/cadplugins/lisp/builtins/dcl.check.ts

import { kit, ok, same, done } from "../checkKit.ts";
import type { Kit } from "../checkKit.ts";
import { DialogModel, type DialogView, type TileChange, type TileState } from "../dcl/model.ts";

const DCL = String.raw`
main : dialog {
  label = "Test";
  : text { key = "msg"; label = "Hello"; }
  name : edit_box { key = "name"; label = "Name"; edit_width = 20; value = "start"; allow_accept = true; }
  agree : toggle { key = "agree"; label = "Agree"; value = "1"; }
  mode : radio_row {
    key = "mode";
    small : radio_button { key = "small"; label = "Small"; }
    big : radio_button { key = "big"; label = "Big"; value = "1"; }
  }
  kind : popup_list { key = "kind"; list = "alpha\nbeta\ngamma"; value = "1"; }
  pick : list_box { key = "pick"; list = "one\ntwo\nthree"; multiple_select = true; height = 4; }
  amount : slider { key = "amount"; min_value = 0; max_value = 10; value = "3"; }
  pic : image { key = "pic"; width = 20; height = 10; }
  ib : image_button { key = "ib"; width = 5; height = 2; }
  tp : text_part { key = "tp"; label = "part"; }
  box : boxed_column { key = "box"; label = "Box"; : button { key = "go"; label = "Go"; } }
  yes : button { key = "yesbtn"; label = "Yes"; is_default = true; }
  off : edit_box { key = "off"; is_enabled = false; }
  tiny : edit_box { key = "h"; heith = 3; width = 5; }
  errtile;
  ok_cancel;
}
second : dialog { label = "Second"; ok_only; }
enterdlg : dialog { ok_cancel; plain : edit_box { key = "plain"; } }
alltiles : dialog {
  ok_only; ok_cancel; ok_cancel_help; ok_cancel_help_errtile; ok_cancel_help_info;
  spacer_0; spacer_1; default_button; retirement_button; errtile;
}
`;

const FILES: Record<string, string> = {
  "test.dcl": DCL,
  "shared.dcl": `shared : row { : text { label = "shared"; } }`,
  "usesinc.dcl": `@include "shared.dcl"\nusesinc : dialog { shared; ok_only; }`,
  "bad.dcl": `broken : dialog {\n  : widget { }\n}`,
};

/** Records what the model tells it, and runs an optional script once the dialog opens. */
class FakeView implements DialogView {
  readonly opened: DialogModel[] = [];
  readonly closed: DialogModel[] = [];
  readonly updates: string[] = [];

  constructor(private readonly script: ((m: DialogModel) => Promise<void>) | undefined) {}

  open(m: DialogModel): void {
    this.opened.push(m);
    if (this.script !== undefined) {
      const script = this.script;
      void Promise.resolve().then(() => script(m));
    }
  }

  update(_m: DialogModel, tile: TileState, what: TileChange): void {
    this.updates.push(`${tile.key}:${what}`);
  }

  close(m: DialogModel): void {
    this.closed.push(m);
  }
}

type Script = (m: DialogModel, n: number) => Promise<void>;

/** A kit whose dialogs are shown by fake views; the nth dialog shown runs script(m, n). */
function setup(script?: Script, withView = true): { k: Kit; views: FakeView[] } {
  const k = kit({ files: FILES });
  const views: FakeView[] = [];
  if (withView) {
    Object.assign(k.ui, {
      dialogView: () => {
        const n = views.length;
        const v = new FakeView(script === undefined ? undefined : (m) => script(m, n));
        views.push(v);
        return v;
      },
    });
  }
  return { k, views };
}

const LOAD = `(setq id (load_dialog "test"))`;

/** A value or a message the check can compare: a program's result as AutoLISP prints it. */
async function say(k: Kit, code: string): Promise<string> {
  return k.run(code);
}

// ---- loading and making dialogs ----
{
  const { k } = setup();
  same(await say(k, `(> (load_dialog "test") 0)`), "T", "load_dialog finds the file without its extension");
  same(await say(k, `(> (load_dialog "TEST.DCL") 0)`), "T", "load_dialog finds it in capitals with the extension");
  same(await say(k, `(load_dialog "nope")`), "-1", "load_dialog of a file that is not there is -1");
  ok(k.printed() === "", "nothing printed for a file that is not there");
  same(await say(k, `(load_dialog "bad")`), "-1", "a file that does not parse is -1");
  const parseError = k.printed();
  ok(parseError.includes("line 2:"), "parse error printed with its line");
  ok(parseError.includes("widget"), "parse error names the tile type");
  same(await say(k, `(setq u (load_dialog "usesinc"))`), "3", "ids count up over loads that work; the two that failed took none");
  same(await say(k, `(new_dialog "usesinc" u)`), "T", "a file with @include loads and makes its dialog");
  same(await say(k, `(new_dialog "shared" u)`), "nil", "a tile that is not a dialog is not made into one");
  same(await say(k, `(new_dialog "main" 99)`), "nil", "new_dialog with an unknown id is nil");
  same(await say(k, `(new_dialog "nosuch" u)`), "nil", "new_dialog of a name the file does not hold is nil");
  same(await say(k, `(new_dialog "name" u)`), "nil", "a named tile inside a dialog is not a dialog");
  same(await say(k, `(load_dialog "test")`), "4", "the next load gets the next id");
  same(await say(k, `(new_dialog "alltiles" 2)`), "T", "a dialog using each predefined tile makes");
  same(await say(k, `(new_dialog "second" 2 "" '(10 20))`), "T", "new_dialog with an action and a point");
  same(await say(k, `(unload_dialog 2)`), "nil", "unload_dialog gives nil");
  same(await say(k, `(new_dialog "second" 2)`), "nil", "a dialog cannot be made from an unloaded id");
  same(await say(k, `(term_dialog)`), "nil", "term_dialog gives nil");
}

// ---- values: every tile kind, before the dialog is shown ----
{
  const { k } = setup();
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(
    await say(k, `(list (get_tile "msg") (get_tile "name") (get_tile "agree") (get_tile "small") (get_tile "big") (get_tile "mode") (get_tile "kind") (get_tile "pick") (get_tile "amount") (get_tile "pic") (get_tile "go") (get_tile "off") (get_tile "tp") (get_tile "error") (get_tile "nosuch"))`),
    `("Hello" "start" "1" "0" "1" "big" "1" "" "3" "" "" "" "part" "" nil)`,
    "initial values of text, edit, toggle, radio, popup, list, slider, image, button, text_part, errtile",
  );
  same(await say(k, `(set_tile "msg" "Bye")`), `"Bye"`, "set_tile gives the value back");
  same(await say(k, `(get_tile "msg")`), `"Bye"`, "text tile shows what set_tile gave");
  same(await say(k, `(set_tile "name" "Ann")`), `"Ann"`, "set_tile on an edit box");
  same(await say(k, `(get_tile "name")`), `"Ann"`, "edit box value read back");
  same(await say(k, `(set_tile "agree" "0")`), `"0"`, "toggle off");
  same(await say(k, `(get_tile "agree")`), `"0"`, "toggle value read back");
  same(await say(k, `(set_tile "small" "1")`), `"1"`, "radio button on");
  same(await say(k, `(list (get_tile "mode") (get_tile "small") (get_tile "big"))`), `("small" "1" "0")`, "a radio button turns the others off and the cluster names the key");
  same(await say(k, `(set_tile "big" "1")`), `"1"`, "another radio button on");
  same(await say(k, `(list (get_tile "mode") (get_tile "small"))`), `("big" "0")`, "the cluster follows the new choice");
  same(await say(k, `(set_tile "big" "0")`), `"0"`, "radio button off");
  same(await say(k, `(get_tile "mode")`), `""`, "cluster is empty when nothing is chosen");
  same(await say(k, `(set_tile "small" "1")`), `"1"`, "radio back on");
  same(await say(k, `(set_tile "kind" "2")`), `"2"`, "popup_list index set");
  same(await say(k, `(get_tile "kind")`), `"2"`, "popup_list index read back");
  same(await say(k, `(set_tile "pick" "0 2")`), `"0 2"`, "list_box several indexes");
  same(await say(k, `(get_tile "pick")`), `"0 2"`, "list_box selection read back");
  same(await say(k, `(set_tile "amount" "7")`), `"7"`, "slider number");
  same(await say(k, `(set_tile "tp" "new part")`), `"new part"`, "text_part changed");
  same(await say(k, `(set_tile "error" "Bad input")`), `"Bad input"`, "errtile set by key error");
  same(await say(k, `(get_tile "error")`), `"Bad input"`, "errtile read back");
  same(await say(k, `(set_tile "nosuch" "x")`), "nil", "set_tile on a missing key is nil");
  same((await say(k, `(set_tile "name" 5)`)).startsWith("ERROR:"), true, "set_tile wants a string");
  same(await say(k, `(get_attr "name" "edit_width")`), `"20"`, "get_attr gives the number as written");
  same(await say(k, `(get_attr "name" "label")`), `"Name"`, "get_attr gives a string attribute");
  same(await say(k, `(get_attr "name" "nosuch")`), "nil", "get_attr of an attribute not written is nil");
  same(await say(k, `(get_attr "off" "is_enabled")`), `"false"`, "get_attr gives a word as written");
  same(await say(k, `(get_attr "h" "heith")`), `"3"`, "a misspelt attribute is kept and readable");
  same(await say(k, `(get_attr "pick" "multiple_select")`), `"true"`, "get_attr for a flag");
  same(await say(k, `(dimx_tile "ib")`), "40", "dimx_tile is width times the cell width");
  same(await say(k, `(dimy_tile "ib")`), "32", "dimy_tile is height times the cell height");
  same(await say(k, `(dimx_tile "nosuch")`), "nil", "dimx_tile of a missing key is nil");
  same(await say(k, `(client_data_tile "pic" "tag")`), `"tag"`, "client_data_tile gives the data back");
  same(await say(k, `(set_tile "off" "x")`), `"x"`, "a disabled tile still takes a value");
  same((await say(k, `(mode_tile "name" 9)`)).startsWith("ERROR: mode_tile: bad mode 9"), true, "mode_tile with an unknown mode is an error");
  same(await say(k, `(mode_tile "nosuch" 0)`), "nil", "mode_tile on a missing key is nil");
  same(await say(k, `(action_tile "nosuch" "(+ 1 1)")`), "nil", "action_tile on a missing key is nil");
  same(await say(k, `(action_tile "go" "(+ 1 1)")`), `"(+ 1 1)"`, "action_tile gives the action back");
  same((await say(k, `(start_list "pick" 7)`)).startsWith("ERROR: start_list: bad operation 7"), true, "start_list with a bad operation is an error");
}

// ---- the dialog is shown: events, actions and the values the action sees ----
{
  const { k, views } = setup(async (m) => {
    await m.event({ key: "name", value: "Bob", reason: 2 });
    await m.event({ key: "pic", value: "", reason: 4, x: 5, y: 7 });
    await m.event({ key: "ib", value: "", reason: 4, x: 3, y: 4 });
    await m.event({ key: "nosuch", value: "x", reason: 1 });
    await m.cancel();
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "name" "(setq seen (list $value $key $reason))")`);
  await say(k, `(action_tile "pic" "(setq seenpic (list $data $x $y))")`);
  await say(k, `(action_tile "ib" "(setq seenib (list $x $y $reason))")`);
  await say(k, `(client_data_tile "pic" "tag")`);
  same(await say(k, `(start_dialog)`), "0", "a cancel from Esc ends the dialog with 0");
  same(await say(k, `seen`), `("Bob" "name" 2)`, "action sees $value, $key and $reason");
  same(await say(k, `seenpic`), `("tag" 5 7)`, "action sees $data and the picked $x and $y");
  same(await say(k, `seenib`), "(3 4 4)", "image button's action sees $x, $y and reason");
  same(await say(k, `$value`), "nil", "$value is put back to nil after the action");
  same(await say(k, `$x`), "nil", "$x is put back to nil after the action");
  same(views.length, 1, "one dialog was shown");
  same(views[0].closed.length, 1, "the view was closed once");
  ok(views[0].updates.length === 0, "nothing changed from LISP while the dialog was open");
}

// ---- accept and cancel with no action ----
{
  const { k } = setup(async (m) => m.event({ key: "accept", value: "1", reason: 1 }));
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(await say(k, `(start_dialog)`), "1", "the OK button with no action ends the dialog with 1");
}
{
  const { k } = setup(async (m) => m.cancel());
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(await say(k, `(start_dialog)`), "0", "Esc or closing the window ends the dialog with 0");
}
{
  const { k } = setup(async (m) => m.event({ key: "cancel", value: "1", reason: 1 }));
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(await say(k, `(start_dialog)`), "0", "the Cancel button with no action ends the dialog with 0");
}
{
  const { k } = setup(async (m) => m.event({ key: "yesbtn", value: "1", reason: 1 }));
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(await say(k, `(start_dialog)`), "1", "a button with is_default and no action ends the dialog with 1");
}
{
  const { k } = setup(async (m) => m.enter());
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "enterdlg" 1)`);
  same(await say(k, `(start_dialog)`), "1", "Enter presses the default button");
}
{
  let midway: boolean | undefined;
  const { k } = setup(async (m) => {
    await m.event({ key: "plain", value: "q", reason: 1 });
    midway = m.finished;
    await m.event({ key: "accept", value: "1", reason: 1 });
  });
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "enterdlg" 1)`);
  same(await say(k, `(start_dialog)`), "1", "Enter in an edit box without allow_accept does not end the dialog");
  same(midway, false, "the dialog was still open after Enter in a plain edit box");
}
{
  let ranAt = -1n;
  const { k } = setup(async (m) => {
    await m.event({ key: "accept", value: "1", reason: 1 });
    ranAt = (await say(k, `ran`)) === "1" ? 1n : 0n;
    await m.cancel();
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "accept" "(setq ran 1)")`);
  same(await say(k, `(start_dialog)`), "0", "an accept button with an action does not end the dialog by itself");
  same(ranAt, 1n, "the action of the accept button ran");
}
{
  const { k } = setup(async (m) => {
    await m.cancel();
    await m.event({ key: "accept", value: "1", reason: 1 });
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "cancel" "(setq esc 1)")`);
  same(await say(k, `(start_dialog)`), "1", "Esc with a cancel action runs the action and does not end the dialog");
  same(await say(k, `esc`), "1", "the cancel button's action ran on Esc");
}
{
  const { k } = setup(async (m) => {
    await m.event({ key: "ib", value: "", reason: 4, x: 1, y: 2 });
    await m.event({ key: "accept", value: "1", reason: 1 });
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id "(setq dflt $key)")`);
  same(await say(k, `(start_dialog)`), "1", "the default action runs for a tile with no action, then OK ends");
  same(await say(k, `dflt`), `"ib"`, "the default action saw the tile's key");
}
{
  const { k } = setup(async (m) => {
    await m.event({ key: "accept", value: "1", reason: 1 });
    await m.cancel();
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "accept" "(/ 1 0)")`);
  // The action fails: the error is printed and the dialog stays open until Esc.
  same(await say(k, `(start_dialog)`), "0", "a failing action leaves the dialog open");
  ok(k.printed().length > 0, "the error of a failing action is printed");
}

// ---- the full typical program ----
const TYPICAL = String.raw`
(setq id (load_dialog "test"))
(new_dialog "main" id)
(set_tile "name" "Ann")
(action_tile "accept" "(setq result (list (get_tile \"name\") (get_tile \"agree\") (get_tile \"mode\") (get_tile \"kind\"))) (done_dialog 1)")
(setq st (start_dialog))
(unload_dialog id)
(list st result)
`;
{
  const { k, views } = setup(async (m) => {
    await m.event({ key: "name", value: "Bob", reason: 2 });
    await m.event({ key: "agree", value: "0", reason: 0 });
    await m.event({ key: "small", value: "1", reason: 1 });
    await m.event({ key: "kind", value: "2", reason: 0 });
    await m.event({ key: "accept", value: "1", reason: 1 });
  });
  same(await say(k, TYPICAL), `(1 ("Bob" "0" "small" "2"))`, "typical program: typed values come back through get_tile");
  same(views[0].closed.length, 1, "typical program closes the dialog");
}
{
  const { k } = setup(async (m) => {
    await m.event({ key: "name", value: "Bob", reason: 2 });
    await m.cancel();
  });
  same(await say(k, TYPICAL), "(0 nil)", "typical program with Cancel: status 0 and the action never ran");
}

// ---- done_dialog and its position ----
{
  const { k } = setup(async (m) => m.event({ key: "accept", value: "1", reason: 1 }));
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "second" 1 "" '(10 20))`);
  await say(k, `(action_tile "accept" "(setq pos (done_dialog 1))")`);
  same(await say(k, `(start_dialog)`), "1", "done_dialog 1 from an action ends with 1");
  same(await say(k, `pos`), "(10 20)", "done_dialog gives the dialog's position");
}
{
  const { k } = setup(async (m) => m.event({ key: "accept", value: "1", reason: 1 }));
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "second" 1)`);
  await say(k, `(action_tile "accept" "(done_dialog)")`);
  same(await say(k, `(start_dialog)`), "0", "done_dialog with no status ends with 0");
}
{
  const { k } = setup(async (m) => m.event({ key: "accept", value: "1", reason: 1 }));
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "second" 1)`);
  await say(k, `(action_tile "accept" "(done_dialog 5)")`);
  same(await say(k, `(start_dialog)`), "5", "a custom status comes back from start_dialog");
}
{
  const { k } = setup(undefined);
  same(await say(k, `(done_dialog 1)`), "nil", "done_dialog with no dialog shown is nil");
}

// ---- a dialog that shows another ----
{
  let back: string | undefined;
  const { k, views } = setup(async (m, n) => {
    if (n === 0) {
      await m.event({ key: "go", value: "", reason: 1 });
      back = await say(k, `msgnow`);
      await m.event({ key: "accept", value: "1", reason: 1 });
    } else {
      await m.event({ key: "accept", value: "1", reason: 1 });
    }
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "go" "(new_dialog \\"second\\" id) (setq inner (start_dialog)) (set_tile \\"msg\\" \\"back\\") (setq msgnow (get_tile \\"msg\\"))")`);
  same(await say(k, `(start_dialog)`), "1", "outer dialog ends with its own status");
  same(views.length, 2, "a button's action showed a second dialog");
  same(await say(k, `inner`), "1", "the second dialog's status went back to the action");
  same(views[1].closed.length, 1, "the second dialog was closed");
  same(back, `"back"`, "after the second dialog, tile functions work on the first again");
}

// ---- lists ----
{
  const { k, views } = setup(async (m) => {
    await m.event({ key: "go", value: "", reason: 1 });
    await m.cancel();
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "go" "(setq lst (list (start_list \\"pick\\") (add_list \\"red\\") (add_list \\"green\\") (end_list) (start_list \\"pick\\" 2) (add_list \\"blue\\") (end_list) (start_list \\"pick\\" 1 1) (add_list \\"GREEN\\") (end_list) (add_list \\"late\\") (end_list) (start_list \\"nosuch\\"))) ")`);
  same(await say(k, `(start_dialog)`), "0", "list dialog closed by Esc");
  same(await say(k, `lst`), `(T "red" "green" T T "blue" T T "GREEN" T nil nil nil)`, "list calls: start_list T, add_list gives its string, end_list T, nil when no list is open or the key is missing");
  const pick = views[0].opened[0].tile("pick");
  same(pick?.list?.join("|"), "red|GREEN|blue", "start_list new, append, and change at an index all end with the list");
  ok(views[0].updates.filter((u) => u === "pick:list").length === 3, "each end_list told the view");
}
{
  const { k } = setup(async (m) => m.cancel());
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "main" 1)`);
  same(await say(k, `(add_list "x")`), "nil", "add_list with no list started is nil");
  same(await say(k, `(end_list)`), "nil", "end_list with no list started is nil");
  same(await say(k, `(start_list "nosuch")`), "nil", "start_list of a missing key is nil");
}

// ---- images ----
{
  let imageOps = -1;
  const { k, views } = setup(async (m) => {
    await m.event({ key: "go", value: "", reason: 1 });
    await m.cancel();
  });
  await say(k, `(load_dialog "test")`);
  await say(k, `(new_dialog "main" 1)`);
  same(await say(k, `(vector_image 0 0 1 1 2)`), "nil", "vector_image with no image started is nil");
  same(await say(k, `(start_image "nosuch")`), "nil", "start_image of a missing key is nil");
  await say(k, `(action_tile "go" "(setq img (list (start_image \\"pic\\") (fill_image 0 0 20 10 7) (vector_image 0 0 19 9 1) (slide_image 0 0 5 5 \\"x\\") (end_image) (slide_image 0 0 5 5 \\"x\\") (vector_image 0 0 1 1 2) (end_image)))")`);
  same(await say(k, `(start_dialog)`), "0", "image dialog closed by Esc");
  same(await say(k, `img`), "(T T T T T nil nil nil)", "image calls: T while open, nil after end_image");
  const pic = views[0].opened[0].tile("pic");
  imageOps = pic?.image?.length ?? -1;
  same(imageOps, 2, "fill and vector recorded; slide draws nothing");
  same(pic?.image?.[0]?.kind, "fill", "first recorded drawing is the fill");
  same(JSON.stringify(pic?.image?.[1]), JSON.stringify({ kind: "line", x1: 0, y1: 0, x2: 19, y2: 9, color: 1 }), "vector recorded with its points and colour");
  ok(views[0].updates.includes("pic:image"), "end_image told the view");
}

// ---- mode_tile and the view's changes ----
{
  const { k, views } = setup(async (m) => {
    await m.event({ key: "go", value: "", reason: 1 });
    await m.cancel();
  });
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  await say(k, `(action_tile "go" "(setq mt (list (mode_tile \\"off\\" 0) (mode_tile \\"name\\" 1) (mode_tile \\"name\\" 2) (mode_tile \\"name\\" 3) (mode_tile \\"pic\\" 4) (mode_tile \\"nosuch\\" 0)))")`);
  await say(k, `(start_dialog)`);
  same(await say(k, `mt`), "(T T T T T nil)", "mode_tile gives T for each mode and nil for a missing key");
  const m = views[0].opened[0];
  same(m.tile("off")?.enabled, true, "mode 0 enables a disabled tile");
  same(m.tile("name")?.enabled, false, "mode 1 disables a tile");
  same(m.tile("pic")?.highlight, true, "mode 4 flips the image highlight");
  ok(views[0].updates.includes("name:enabled") && views[0].updates.includes("name:focus") && views[0].updates.includes("name:select"), "enable, focus and select told the view");
  ok(views[0].updates.includes("pic:highlight"), "highlight told the view");
}

// ---- nothing to show the dialog to ----
{
  const { k } = setup(undefined, false);
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(await say(k, `(start_dialog)`), "ERROR: start_dialog: there is nobody to show the dialog to", "start_dialog with no view says so");
}

// ---- term_dialog ----
{
  const { k } = setup(async (m) => m.cancel());
  await say(k, LOAD);
  await say(k, `(new_dialog "main" id)`);
  same(await say(k, `(start_dialog)`), "0", "Esc ends the dialog");
  same(await say(k, `(term_dialog)`), "nil", "term_dialog gives nil");
  same(await say(k, `(get_tile "msg")`), "nil", "after term_dialog no dialog is open");
}

done("dcl builtins");
