// The Rhino Python library (lib/: rhinoscriptsyntax, Rhino, System, scriptcontext...) as the editor
// ships it: each .py file's text, by its path under lib/ ("rhinoscriptsyntax/curve.py"). Vite reads
// the files at build time (the literal import.meta.glob below; its type is in
// ../../cadplugins/glob.d.ts), all into this module's chunk, which is fetched the first time a Rhino
// script runs (runner.ts imports this file then), and a run hands them to the worker, which writes
// them once.

const files = import.meta.glob<string>("./lib/**/*.py", { query: "?raw", import: "default", eager: true });

/** Every .py file of the Rhino library, by path under lib/. */
export function rhinoLibrary(): Promise<Record<string, string>> {
  return Promise.resolve(Object.fromEntries(Object.entries(files).map(([path, text]) => [path.replace(/^\.\/lib\//, ""), String(text)])));
}
