# @rodeo.build/grasshopper

Reads Grasshopper definitions, the visual programs of Rhino's Grasshopper plug-in, in both forms: the binary `.gh` and the XML `.ghx`. It returns the graph as it is stored: the components with their nicknames and positions, the wires between their ports, the values kept in the file (sliders, toggles, panels, lists, colours, persistent data), the groups, the script code of Python and C# or VB components, the clusters, and the libraries the definition needs. Nothing is evaluated: the file's components are not run.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { readGrasshopper } from "@rodeo.build/grasshopper";

const def = readGrasshopper(bytes, "tower.gh"); // a .gh or .ghx; throws a GhFormatError when it is damaged
for (const obj of def.objects) console.log(obj.kind, obj.nickName, obj.at);
```

`import { ghSpec } from "@rodeo.build/grasshopper/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` finds the `.ghx` XML by its root element; a `.gh` has no marker and is told by its extension.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Grasshopper 0.5 onward |  | untested | — | no version marker in either file; the definitions checked read, with the plugin_version item kept and not compared; no sample file from Grasshopper is in the repository |
| Explicit History .wrm (before 0.5) |  | — | — | the sequential binary form that came before 0.5; not read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/gh.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/gh.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/grasshopper](https://github.com/rodeobuild/rodeo/tree/main/web/packages/grasshopper).
