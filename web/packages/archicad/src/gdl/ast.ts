// GDL, the scripting language of Archicad's library parts, as a flat list of instructions. The
// parser (parser.ts) compiles a script's text to a Program; the interpreter (interp.ts) runs it with
// a program counter, as BASIC runs: GOTO and GOSUB may jump to a label anywhere, NEXT may sit in a
// branch, and a subroutine may sit after END, so blocks are compiled to jumps rather than kept as a
// tree. Names of variables, commands and functions are upper-cased by the parser (GDL ignores case);
// string labels keep their case.

/** An expression. `pos` is the source line, for messages. */
export type Expr =
  | { readonly k: "num"; readonly v: number }
  | { readonly k: "str"; readonly v: string }
  /** a variable, an array element (a[i][j] or a[i, j]) or a dictionary member (d.key, d.list[2].x) */
  | { readonly k: "ref"; readonly ref: LValue }
  | { readonly k: "un"; readonly op: "-" | "+" | "NOT"; readonly e: Expr }
  | { readonly k: "bin"; readonly op: BinOp; readonly a: Expr; readonly b: Expr }
  /**
   * A function call, name(args): a built-in (SIN, STR, REQUEST, IND, SUBGROUP…). A bare word that
   * isn't a variable in an argument list (MATERIAL in IND(MATERIAL, "x"), SOLID in MODEL SOLID) is a
   * ref; the function or command that wants a keyword reads its name from the ref.
   */
  | { readonly k: "fn"; readonly name: string; readonly args: readonly Expr[] };

/** `^` and `**` are both "^"; `%` is "MOD"; `#` and `<>` are "<>"; `&` "AND", `|` "OR", `@` "EXOR". */
export type BinOp = "+" | "-" | "*" | "/" | "^" | "MOD" | "=" | "<>" | "<" | ">" | "<=" | ">=" | "AND" | "OR" | "EXOR";

/** A place a value can be stored: a variable then any chain of [indices] and .members. */
export interface LValue {
  readonly name: string;
  readonly path: readonly Access[];
}

/** a[i] or a[i][j] (one Access per bracket pair; a[i, j] is one Access with two indices), or .key */
export type Access = { readonly idx: readonly Expr[] } | { readonly key: string };

/** One instruction. `line` is the 1-based source line it came from. */
export type Ins = (
  | { readonly op: "assign"; readonly target: LValue; readonly value: Expr }
  | { readonly op: "jump"; readonly to: number }
  /** jumps to `to` when cond is false (0, or an empty string) */
  | { readonly op: "jumpIfNot"; readonly cond: Expr; readonly to: number }
  /** GOTO label / GOSUB label: the label is an expression (a number or a string), looked up when run */
  | { readonly op: "goto"; readonly label: Expr }
  | { readonly op: "gosub"; readonly label: Expr }
  | { readonly op: "return" }
  /**
   * FOR v = from TO to [STEP step]: sets v, and when the loop would not run at all, jumps to `exit`
   * (the instruction after its NEXT). The interpreter keeps the loop's limit and step from here.
   */
  | { readonly op: "for"; readonly v: LValue; readonly from: Expr; readonly to: Expr; readonly step: Expr | null; readonly exit: number }
  /** NEXT [v]: steps the loop begun at instruction `loop` and jumps to loop + 1 while it runs */
  | { readonly op: "next"; readonly loop: number }
  /** END [values] and EXIT [values]: stop the script; a macro's values are its returned parameters */
  | { readonly op: "end"; readonly values: readonly Expr[] }
  /**
   * Every other statement: a command and its arguments. `name` is upper-case with any version suffix
   * kept ("PRISM_", "CUTPLANE{2}", "POLY2_B{5}") and two-word commands joined by one space ("SET
   * MATERIAL", "DEFINE STYLE", "DEL TOP"). Arguments are the comma-separated expressions after it;
   * two expressions side by side with no comma (DEFINE STYLE name "Arial", 2…) are two arguments.
   */
  | { readonly op: "cmd"; readonly name: string; readonly args: readonly Expr[] }
  /**
   * CALL "macro" [,] PARAMETERS [ALL] [name = value, …] [RETURNED_PARAMETERS v1, v2…], or the old
   * form CALL "macro", x1, x2… (positional: the macro's own parameters in their order).
   */
  | {
      readonly op: "call";
      readonly macro: Expr;
      readonly all: boolean;
      readonly named: readonly { readonly name: string; readonly value: Expr }[];
      readonly positional: readonly Expr[];
      readonly returned: readonly LValue[];
    }
  /** PARAMETERS name = value, … : sets the part's parameters (and the variables of those names) */
  | { readonly op: "parameters"; readonly items: readonly { readonly name: string; readonly value: Expr }[] }
  /** DIM a[], b[3], c[2][4]: empty brackets make a dynamic array */
  | { readonly op: "dim"; readonly items: readonly { readonly name: string; readonly dims: readonly Expr[] }[] }
  /** DICT d, e */
  | { readonly op: "dict"; readonly names: readonly string[] }
) & { readonly line: number };

/** A compiled script. */
export interface Program {
  readonly ins: readonly Ins[];
  /** label → index of the instruction it marks: numeric labels by String(number) ("100"), string labels as written */
  readonly labels: ReadonlyMap<string, number>;
}

/** The text was not GDL the parser reads: the line and what was wrong. */
export class GdlSyntaxError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(`line ${line}: ${message}`);
  }
}
