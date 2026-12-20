// Writes rust/src/schema_tables.bin: ifcText.ts's schemaTablesBlob of the web-ifc this package depends on, the tables
// ifc.wasm's IFC-JSON and IFC-XML converters (text.rs) read. Run from web/ after web-ifc changes (ifcWasm.check.ts fails
// until it is run), then rebuild the module (npx tsx scripts/rust.ts build ifc):
//   npx tsx packages/ifc/rust/schema_tables_gen.ts
import { writeFileSync } from "node:fs";
import { schemaTablesBlob } from "../src/ifcText.ts";

const out = new URL("./src/schema_tables.bin", import.meta.url);
const blob = schemaTablesBlob();
writeFileSync(out, blob);
console.log(`wrote ${out.pathname}: ${blob.length.toLocaleString("en")} bytes`);
