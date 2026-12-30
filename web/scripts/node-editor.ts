// Lets a check load the editor's own modules under Node, where they expect Vite and a page: import this
// first, then the modules with `await import(…)`. There is no page behind it (anything asked of `document`
// or `window` answers with nothing), so it suits what edits a drawing, not what shows one.
import { register } from "node:module";

register("./node-editor-hooks.mjs", import.meta.url);

const nothing = (): object =>
  new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => "" : key === Symbol.iterator ? function* () {} : key === "length" ? 0 : key === "then" ? undefined : nothing()),
    set: () => true,
    apply: () => nothing(),
    construct: () => nothing(),
  });
for (const name of ["document", "window", "localStorage", "location", "matchMedia", "addEventListener", "HTMLElement", "MutationObserver", "ResizeObserver"]) {
  if (!(name in globalThis)) Object.defineProperty(globalThis, name, { value: nothing(), configurable: true, writable: true });
}
