// List functions: car and cdr with their combinations, construction, searching and the vl- list helpers.

import { Cons, LispError, checkArgs, equalVals, fromArray, int, str, toArray, type Val } from "../types.ts";
import { prin1 } from "../printer.ts";
import type { Interp } from "../eval.ts";

/** Applies a car/cdr path such as "AD" (cadr) to a value; the rightmost letter is applied first. */
function walk(path: string, v: Val): Val {
  let cur = v;
  for (let i = path.length - 1; i >= 0; i--) {
    if (cur === null) continue;
    if (!(cur instanceof Cons)) throw new LispError(`bad argument type: listp: ${prin1(cur)}`);
    cur = path[i] === "A" ? cur.car : cur.cdr;
  }
  return cur;
}

/** Every combination of A and D from one to four letters: CAR, CDR, CADR, ... CADDDDR. */
function cxrNames(): string[] {
  const names: string[] = [];
  for (let n = 1; n <= 4; n++) {
    for (let m = 0; m < 1 << n; m++) {
      let path = "";
      for (let k = 0; k < n; k++) path += (m >> k) & 1 ? "D" : "A";
      names.push(path);
    }
  }
  return names;
}

export function install(it: Interp): void {
  for (const path of cxrNames()) {
    it.def(`C${path}R`, (a) => {
      checkArgs(a, 1);
      return walk(path, a[0]);
    });
  }

  it.def("CONS", (a) => {
    checkArgs(a, 2);
    return new Cons(a[0], a[1]);
  });

  it.def("LIST", (a) => fromArray(a));

  it.def("APPEND", (a) => {
    if (a.length === 0) return null;
    const out: Val[] = [];
    for (let i = 0; i < a.length - 1; i++) out.push(...toArray(a[i]));
    return fromArray(out, a[a.length - 1]);
  });

  it.def("REVERSE", (a) => {
    checkArgs(a, 1);
    return fromArray(toArray(a[0]).reverse());
  });

  it.def("LENGTH", (a) => {
    checkArgs(a, 1);
    return BigInt(toArray(a[0]).length);
  });

  it.def("NTH", (a) => {
    checkArgs(a, 2);
    const n = Number(int(a[0], "nth"));
    let cur: Val = a[1];
    for (let i = 0; i < n && cur instanceof Cons; i++) cur = cur.cdr;
    return cur instanceof Cons ? cur.car : null;
  });

  it.def("LAST", (a) => {
    checkArgs(a, 1);
    let cur: Val = a[0];
    if (cur === null) return null;
    if (!(cur instanceof Cons)) throw new LispError(`bad argument type: listp: ${prin1(cur)}`);
    while (cur.cdr instanceof Cons) cur = cur.cdr;
    return cur;
  });

  it.def("MEMBER", (a) => {
    checkArgs(a, 2);
    let cur: Val = a[1];
    while (cur instanceof Cons) {
      if (equalVals(a[0], cur.car)) return cur;
      cur = cur.cdr;
    }
    return null;
  });

  it.def("ASSOC", (a) => {
    checkArgs(a, 2);
    let cur: Val = a[1];
    while (cur instanceof Cons) {
      if (cur.car instanceof Cons && equalVals(a[0], cur.car.car)) return cur.car;
      cur = cur.cdr;
    }
    return null;
  });

  // Top level only: each element equal to old is replaced by new (sublists are not searched).
  it.def("SUBST", (a) => {
    checkArgs(a, 3);
    return fromArray(toArray(a[2]).map((x) => (equalVals(x, a[1]) ? a[0] : x)));
  });

  it.def("VL-LIST*", (a) => {
    checkArgs(a, 1, Infinity);
    if (a.length === 1) return a[0];
    return fromArray(a.slice(0, -1), a[a.length - 1]);
  });

  it.def("VL-LIST-LENGTH", (a) => {
    checkArgs(a, 1);
    let n = 0;
    let cur: Val = a[0];
    while (cur instanceof Cons) {
      n++;
      cur = cur.cdr;
    }
    return cur === null ? BigInt(n) : null;
  });

  it.def("VL-STRING->LIST", (a) => {
    checkArgs(a, 1);
    const s = str(a[0], "vl-string->list");
    const codes: Val[] = [];
    for (let i = 0; i < s.length; i++) codes.push(BigInt(s.charCodeAt(i)));
    return fromArray(codes);
  });

  it.def("VL-LIST->STRING", (a) => {
    checkArgs(a, 1);
    return toArray(a[0]).map((v) => String.fromCharCode(Number(int(v, "vl-list->string")))).join("");
  });

  it.def("ACAD_STRLSORT", (a) => {
    checkArgs(a, 1);
    const items = toArray(a[0]).map((v) => str(v, "acad_strlsort"));
    items.sort((x, y) => {
      const ux = x.toUpperCase();
      const uy = y.toUpperCase();
      return ux < uy ? -1 : ux > uy ? 1 : 0;
    });
    return fromArray(items);
  });
}
