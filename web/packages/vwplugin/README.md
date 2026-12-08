# @rodeo.build/vwplugin

Reads Vectorworks plug-in files: the menu commands (`.vsm`), tools (`.vst`) and objects (`.vso`) that Vectorworks' Plug-in Manager makes. It returns the plug-in's name and category, its kind, its script (Python or Vectorscript, with the encrypted case recognised), its parameters with their types, defaults and popup or radio choices, the display names, and the small icon. It writes no plug-in file, and it does not run the script.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { vwplugin } from "@rodeo.build/vwplugin";

if (vwplugin.detect(bytes)) {
  const plugin = vwplugin.read(bytes);
  console.log(plugin.kind, plugin.name, plugin.params.map((p) => p.name));
}
```

`import { vwpluginSpec } from "@rodeo.build/vwplugin/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` is true for a file that starts with `MCVS`; SDK plug-ins (`.vlb`) are compiled code, not this file, and are refused.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Plug-in file version 11 | `u16 11 at 0x86` | untested | — | the layout read at every version; no Vectorworks-written plug-in file is in the repository, so the offsets are unconfirmed |
| Plug-in file version 12 | `u16 12 at 0x86` | untested | — | read with the same layout as version 11; no sample named |
| Plug-in file version 13 | `u16 13 at 0x86` | untested | — | read with the same layout as version 11; no sample named |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/vwplugin.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/vwplugin.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/vwplugin](https://github.com/rodeobuild/rodeo/tree/main/web/packages/vwplugin).
