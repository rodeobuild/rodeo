# @rodeo.build/plan

Tells Chief Architect `.plan` files (home design plans) by their first bytes, and says which version of the program saved one: the save version and the program it is known by (X7, X14, X17). Rodeo does not read the model, so the package reads and writes nothing; `chiefPlanRefusal` gives the refusal Rodeo shows, which says to export DWG or DXF from Chief Architect instead.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { chiefPlanRefusal, plan } from "@rodeo.build/plan";

const why = chiefPlanRefusal("Chic Cottage.plan", bytes); // "a Chief Architect X7 plan: Rodeo can't read its model yet; ..."
const isPlan = plan.detect(bytes);
```

`import { planSpec } from "@rodeo.build/plan/info"` gives what the format is (its extension, versions and `detect`) without loading the sniff.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Chief Architect X7 | `save 2347 at bytes 2 and 3 (0x092B), PNG preview at byte 10` | — | — | refused by name with its version (chiefPlanRefusal); the model is not read; header read from the Chic Cottage sample |
| Chief Architect X14 | `save 3418 at bytes 2 and 3 (0x0D5A), PNG preview at byte 10` | — | — | refused by name with its version; the model is not read; header read from the Gardener House sample |
| Chief Architect X17 | `save 3967 at bytes 2 and 3 (0x0F7F), PNG preview at byte 40` | — | — | refused by name with its version; the model is not read; header read from the Backcountry sample, and from the Austin and Tucson samples |
<!-- versions:end -->

This package reads and writes nothing: the model of a plan is not read.

What is known of the format part by part, and what is still unknown: [docs/formats/plan.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/plan.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/plan](https://github.com/rodeobuild/rodeo/tree/main/web/packages/plan).
