// Writes the lists of calls in docs/plugins/calls/: for each CAD program whose plug-ins Rodeo runs,
// every call the program's own reference has (docs/plugins/reference/*.json), marked when Rodeo's
// host defines it. The marks come from the hosts themselves: the AutoLISP interpreter is made and
// asked for its built-ins, Ruby is started with the SketchUp API and asked which methods exist, and
// the Rhino library's Python files are read for their functions. So the lists can't say more than
// the code does. Run from web/ after adding calls:
//   npx tsx scripts/plugin-ledger.ts            (all three)
//   npx tsx scripts/plugin-ledger.ts autolisp   (one: autolisp, sketchup or rhino)
// The first SketchUp run fetches the Ruby build (31 MB) into node_modules/.cache.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOCS = join(HERE, "../../docs/plugins");
const read = <T>(name: string): T => JSON.parse(readFileSync(join(DOCS, "reference", name), "utf8")) as T;

interface Group {
  readonly title: string;
  readonly names: readonly string[];
}

/** One page: a count line, then each group's names with a tick on those Rodeo has. */
function page(title: string, intro: string, groups: readonly Group[], has: (group: string, name: string) => boolean, extras: readonly string[]): { text: string; done: number; total: number } {
  let done = 0;
  let total = 0;
  const parts: string[] = [];
  const rows: string[] = [];
  for (const g of groups) {
    const got = g.names.filter((n) => has(g.title, n));
    done += got.length;
    total += g.names.length;
    rows.push(`| ${g.title} | ${g.names.length} | ${got.length} |`);
    parts.push(`### ${g.title} (${got.length} of ${g.names.length})`, "", g.names.map((n) => (has(g.title, n) ? `- [x] \`${n}\`` : `- [ ] \`${n}\``)).join("\n"), "");
  }
  const head = [`# ${title}`, "", intro, "", `Rodeo has **${done} of ${total}**. This page is written by \`web/scripts/plugin-ledger.ts\` from the code: don't edit it by hand.`, "", "| Family | Calls | In Rodeo |", "|---|---|---|", ...rows, `| **All** | **${total}** | **${done}** |`, ""];
  if (extras.length) parts.push("### Also in Rodeo, not in the reference list", "", extras.map((n) => `- \`${n}\``).join("\n"), "");
  return { text: [...head, ...parts].join("\n"), done, total };
}

const FAMILY_TITLE: Readonly<Record<string, string>> = {
  arithmetic_and_math: "Arithmetic and math",
  list_and_string: "Lists and strings",
  control_and_types: "Control and types",
  entity_and_tables: "Entities and tables",
  user_input: "Asking the user",
  command_and_ui: "Commands and the screen",
  files: "Files",
  dcl: "Dialogs (DCL)",
  system_and_var: "System and variables",
  layerstate: "Layer states",
  acet_undocumented_or_extension: "Express Tools (acet-)",
  other_extension_or_unclassified: "Other",
  unclassified: "Other",
  vl: "Visual LISP (vl-)",
  vlax: "ActiveX (vlax-)",
  vlr: "Reactors (vlr-)",
};

async function autolisp(): Promise<string> {
  const ref = read<{ source: string; families: Record<string, string[]> }>("autolisp.json");
  const { createLisp } = await import("../src/features/cadplugins/lisp/families.ts");
  const it = createLisp({});
  const have = new Set(it.builtinNames());
  // vla-… names are made from the object model as they are called, so they aren't counted name by name
  const merged = new Map<string, string[]>();
  for (const [key, names] of Object.entries(ref.families)) {
    const title = FAMILY_TITLE[key] ?? key;
    merged.set(title, [...(merged.get(title) ?? []), ...names]);
  }
  const groups = [...merged].map(([title, names]) => ({ title, names: [...new Set(names)].sort() }));
  const known = new Set(groups.flatMap((g) => g.names));
  const extras = [...have].filter((n) => !known.has(n) && !n.startsWith("vla-")).sort();
  const out = page("AutoLISP functions", `Every function in Autodesk's AutoLISP reference, by family. ${ref.source}`, groups, (_g, n) => have.has(n), extras);
  writeFileSync(join(DOCS, "calls/autolisp.md"), out.text);
  return `autolisp: ${out.done} of ${out.total} (+${extras.length} more)`;
}

async function sketchup(): Promise<string> {
  const ref = read<{ source: string; classes: Record<string, { i: string[]; c: string[] }> }>("sketchup.json");
  const { rubyKit } = await import("../src/features/cadplugins/ruby/rubyCheck.ts");
  const kit = await rubyKit();
  // each class's own methods and those it takes from its ancestors within the API (not Object's)
  const probe = `
    require "json"
    base = Object.instance_methods + Module.instance_methods
    out = {}
    JSON.parse(${JSON.stringify(JSON.stringify(Object.keys(ref.classes)))}).each do |name|
      next if name.start_with?("(")
      mod = name.split("::").inject(Object) { |m, part| m && m.const_defined?(part, false) ? m.const_get(part, false) : nil } rescue nil
      next unless mod.is_a?(Module)
      inst = (mod.instance_methods(true) + mod.private_instance_methods(false)).map(&:to_s)
      inst -= Object.instance_methods.map(&:to_s) unless mod == Object
      inst += mod.instance_methods(false).map(&:to_s)
      cls = mod.singleton_methods(true).map(&:to_s)
      cls << "new" if mod.is_a?(Class) && (mod.instance_method(:initialize).owner != BasicObject rescue false)
      out[name] = { "i" => inst.uniq, "c" => cls.uniq }
    end
    top = (Object.private_instance_methods(false) + Kernel.private_instance_methods(false)).map(&:to_s)
    out["(top level)"] = { "i" => top, "c" => top }
    JSON.generate(out)
  `;
  const found = JSON.parse(await kit.run(probe)) as Record<string, { i: string[]; c: string[] }>;
  const groups: Group[] = [];
  for (const [name, c] of Object.entries(ref.classes)) {
    const sep = name.startsWith("(") ? "" : "#";
    groups.push({ title: name, names: [...c.c.map((m) => `.${m}`), ...c.i.map((m) => `${sep}${m}`)] });
  }
  const has = (group: string, n: string): boolean => {
    const f = found[group];
    if (!f) return false;
    return n.startsWith(".") ? f.c.includes(n.slice(1)) : f.i.includes(n.replace(/^#/, ""));
  };
  const out = page("SketchUp Ruby API", `Every class and method of SketchUp's Ruby API: \`.name\` is called on the class or module, \`#name\` on an object. ${ref.source}`, groups, has, []);
  writeFileSync(join(DOCS, "calls/sketchup.md"), out.text);
  return `sketchup: ${out.done} of ${out.total}`;
}

function rhino(): string {
  const ref = read<{ source: string; modules: Record<string, string[]> }>("rhinoscriptsyntax.json");
  const lib = join(HERE, "../src/features/python/rhino/lib/rhinoscriptsyntax");
  const have = new Set<string>();
  if (existsSync(lib)) {
    for (const file of readdirSync(lib)) {
      if (!file.endsWith(".py") || file.startsWith("_")) continue;
      for (const m of readFileSync(join(lib, file), "utf8").matchAll(/^def ([A-Za-z][A-Za-z0-9_]*)\(/gm)) have.add(m[1] as string);
    }
  }
  const groups = Object.entries(ref.modules).map(([title, names]) => ({ title, names }));
  const known = new Set(groups.flatMap((g) => g.names));
  const out = page("rhinoscriptsyntax functions", `Every function of Rhino's \`rhinoscriptsyntax\` module, by its module file. ${ref.source}`, groups, (_g, n) => have.has(n), [...have].filter((n) => !known.has(n)).sort());
  writeFileSync(join(DOCS, "calls/rhino.md"), out.text);
  return `rhino: ${out.done} of ${out.total}`;
}

const only = process.argv[2];
const lines: string[] = [];
if (!only || only === "autolisp") lines.push(await autolisp());
if (!only || only === "rhino") lines.push(rhino());
if (!only || only === "sketchup") lines.push(await sketchup());
console.log(lines.join("\n"));
process.exit(0);
