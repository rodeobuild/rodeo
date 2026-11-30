// Node check of the names the Rhino library exposes: every module file under lib/rhinoscriptsyntax imports,
// no public name is defined in two module files, no private helper (a name with a leading underscore) is in
// the package's __all__ or in dir(rhinoscriptsyntax), and every function in __all__ is callable.
// Run from web/: npx tsx src/features/python/rhino/names.check.ts

import assert from "node:assert/strict";
import { ranRhino } from "./rhinoCheck.ts";

const r = ranRhino(`import os, importlib
import rhinoscriptsyntax as rs
base = os.path.dirname(rs.__file__)
modules = sorted(f[:-3] for f in os.listdir(base) if f.endswith(".py") and not f.startswith("__"))
owner = {}
dupes = []
bad_import = []
private_all = []
not_callable = []
for name in modules:
    try:
        m = importlib.import_module("rhinoscriptsyntax." + name)
    except Exception as e:
        bad_import.append(name + ": " + type(e).__name__ + ": " + str(e))
        continue
    for n in getattr(m, "__all__", []):
        if n.startswith("_"):
            private_all.append(name + "." + n)
        if callable(getattr(m, n, None)) is False:
            not_callable.append(name + "." + n)
        if n in owner and owner[n] != name:
            dupes.append(n + " in " + owner[n] + " and " + name)
        owner[n] = name
allnames = list(getattr(rs, "__all__", []))
for n in allnames:
    if n.startswith("_"):
        private_all.append("rhinoscriptsyntax." + n)
public_dir = [n for n in dir(rs) if not n.startswith("_") and callable(getattr(rs, n, None))]
print("modules", len(modules))
print("functions", len(owner))
print("public_dir", len(public_dir))
print("bad_import", bad_import)
print("dupes", dupes)
print("private_all", private_all)
print("not_callable", not_callable)
`);

assert.equal(r.error, null, `the module scan runs: ${r.error?.name}: ${r.error?.message}`);
const got = Object.fromEntries(
  r.printed.trim().split("\n").map((line) => {
    const i = line.indexOf(" ");
    return [line.slice(0, i), line.slice(i + 1)];
  }),
);
let count = 0;
const eq = (label: string, a: unknown, b: unknown) => { count++; assert.deepEqual(a, b, label); };
eq("every module file imports", got.bad_import, "[]");
eq("no public name is defined in two module files", got.dupes, "[]");
eq("no private helper is in a module's __all__ or the package's", got.private_all, "[]");
eq("every name in __all__ is callable", got.not_callable, "[]");
const modules = Number(got.modules);
const functions = Number(got.functions);
count++;
assert.ok(modules >= 25, `only ${modules} module files found`);
count++;
assert.ok(functions >= 150, `only ${functions} functions listed in __all__`);
count++;
assert.ok(Number(got.public_dir) >= functions, "dir(rhinoscriptsyntax) lists every function");
console.log(`Rhino names: ok (${count} assertions; ${modules} module files, ${functions} functions)`);
