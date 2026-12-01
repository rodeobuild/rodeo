// Checks the files half of the MCP server (headless.ts) through the real converter in a temporary
// folder: the tool list, the old names still answering, making, reading, editing and modelling
// drawings in .vwx and DXF, saving edits as IFC and Rhino, and the converter's refusals. Nothing under
// samples/ is read: the DXF is written here, and a .vwx is made by the tools.
//
// Run: cd web && npx tsx src/features/mcp/headless.check.ts

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../../convert/node.ts";
import * as converter from "../../convert/index.ts";
import { headlessServer } from "./headless.ts";
import type { McpCallResult } from "./wire.ts";

let failures = 0;

function expect(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

function textOf(r: McpCallResult): string {
  return r.content.map((p) => (p.type === "text" ? p.text : "")).join("");
}

/** A DXF with one line from (0,0) to (1000,0) and no header: the smallest file the DXF reader takes. */
const LINE_DXF = ["0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "1000", "21", "0", "0", "ENDSEC", "0", "EOF", ""].join("\n");

const dir = mkdtempSync(join(tmpdir(), "rodeo-headless-"));

async function main(): Promise<void> {
  try {
    const server = headlessServer(converter, { cwd: dir, version: "0.0.0-check" });
    const call = (name: string, args: Record<string, unknown>): Promise<McpCallResult> =>
      server.callTool(name, args, { signal: new AbortController().signal, progress() {}, client: null });
    const file = (name: string): string => join(dir, name);
    writeFileSync(file("plan.dxf"), LINE_DXF);

    const names = (await server.listTools()).map((t) => t.name).join(",");
    expect(
      "the drawing tools are listed under their new names, the old ones are not",
      names === "formats,inspect,convert,drawing_new,drawing_read,drawing_edit,drawing_build",
      names,
    );

    const made = await call("drawing_new", { path: "a.vwx" });
    expect("drawing_new makes a .vwx drawing", !made.isError && existsSync(file("a.vwx")), textOf(made));

    const again = await call("drawing_new", { path: "a.vwx" });
    expect("drawing_new refuses to replace a file without overwrite", again.isError && textOf(again).includes("overwrite: true"));

    const unwritten = await call("drawing_new", { path: "a.xyz" });
    expect("drawing_new names the formats Rodeo writes for an extension it doesn't", unwritten.isError && textOf(unwritten).includes("writes "), textOf(unwritten));

    const newDxf = await call("drawing_new", { path: "blank.dxf" });
    expect("drawing_new makes a DXF too", !newDxf.isError && existsSync(file("blank.dxf")) && statSync(file("blank.dxf")).size > 0, textOf(newDxf));

    const layers = await call("drawing_read", { path: "a.vwx", method: "layers" });
    expect("drawing_read pages a list: a new drawing has one layer", !layers.isError && JSON.parse(textOf(layers)).total === 1, textOf(layers).slice(0, 80));

    const dxfLayers = await call("drawing_read", { path: "plan.dxf", method: "layers" });
    expect("drawing_read reads a DXF it didn't make in Rodeo", !dxfLayers.isError && JSON.parse(textOf(dxfLayers)).total >= 1, textOf(dxfLayers).slice(0, 120));

    const oldRead = await call("vwx_read", { path: "plan.dxf", method: "layers" });
    expect("the old name vwx_read still answers, for a DXF too", !oldRead.isError && textOf(oldRead) === textOf(dxfLayers), textOf(oldRead).slice(0, 80));

    const edited = await call("drawing_edit", { path: "plan.dxf", steps: [["createLayer", "Check", "design", 50]] });
    expect("drawing_edit of a DXF saves plan-edited.dxf beside it by default", !edited.isError && existsSync(file("plan-edited.dxf")), textOf(edited).slice(0, 160));
    const back = await call("drawing_read", { path: "plan-edited.dxf", method: "layers" });
    expect("the DXF it wrote reads back as a drawing", !back.isError && JSON.parse(textOf(back)).total >= 1, textOf(back).slice(0, 160));

    const notes = JSON.parse(textOf(edited)) as { notes?: unknown };
    expect("drawing_edit returns the format's notes", Array.isArray(notes.notes));

    const refused = await call("drawing_edit", { path: "plan.dxf", steps: [["createLayer", "Check", "design", 50]], output: "plan.dwg" });
    expect("drawing_edit refuses an output Rodeo doesn't write, naming the ones it does", refused.isError && textOf(refused).includes("writes ") && textOf(refused).includes("dxf"), textOf(refused));

    const bogus = await call("drawing_edit", { path: "plan.dxf", steps: [["notAMethod"]] });
    expect("an unknown edit is refused and named", bogus.isError && textOf(bogus).includes("notAMethod"));

    const vwxEdit = await call("vwx_edit", { path: "a.vwx", steps: [["createLayer", "Check", "design", 50]], output: "c.vwx" });
    expect("the old name vwx_edit still saves a .vwx", !vwxEdit.isError && existsSync(file("c.vwx")), textOf(vwxEdit).slice(0, 120));
    const cLayers = await call("drawing_read", { path: "c.vwx", method: "layers" });
    expect("the .vwx it saved holds the new layer", !cLayers.isError && textOf(cLayers).includes("Check"));

    const built = await call("drawing_build", {
      path: "a.vwx",
      layer: "Model",
      elements: [{ kind: "box", at: { x: 0, y: 0 }, size: [1000, 1000, 1000] }],
      output: "b.vwx",
    });
    const buildResult = built.isError ? { objects: 0, closed: "" } : (JSON.parse(textOf(built)) as { objects: number; closed: string });
    expect("drawing_build models a box in a new design layer", !built.isError && buildResult.objects >= 1, textOf(built).slice(0, 120));
    expect("drawing_build says whether the solids are closed", buildResult.closed.includes("closed"), buildResult.closed);
    expect("drawing_build wrote b.vwx", existsSync(file("b.vwx")));

    const builtDxf = await call("drawing_build", {
      path: "plan.dxf",
      layer: "Model",
      elements: [{ kind: "box", at: { x: 0, y: 0 }, size: [1000, 1000, 1000] }],
      output: "built.ifc",
    });
    expect("drawing_build works on a DXF and saves to .ifc", !builtDxf.isError && existsSync(file("built.ifc")), textOf(builtDxf).slice(0, 160));
    const builtBack = await call("drawing_read", { path: "built.ifc", method: "layers" });
    expect("the IFC it wrote reads back in Rodeo's reader", !builtBack.isError && JSON.parse(textOf(builtBack)).total >= 1, textOf(builtBack).slice(0, 120));

    // the 3D writers need solids: b.vwx has a box built on it above
    const ifc = await call("drawing_edit", { path: "b.vwx", steps: [["createLayer", "Check", "design", 50]], output: "b.ifc" });
    const ifcText = existsSync(file("b.ifc")) ? readFileSync(file("b.ifc"), "utf8") : "";
    expect("drawing_edit saves to .ifc when the output name says so", !ifc.isError && ifcText.startsWith("ISO-10303-21"), textOf(ifc).slice(0, 120));

    const rhino = await call("drawing_edit", { path: "b.vwx", steps: [["createLayer", "Check", "design", 50]], output: "b.3dm" });
    expect("drawing_edit saves to .3dm when the output name says so", !rhino.isError && existsSync(file("b.3dm")) && statSync(file("b.3dm")).size > 0, textOf(rhino).slice(0, 120));

    const inspected = await call("inspect", { path: "plan.dxf" });
    expect("inspect summarises a DXF", !inspected.isError && textOf(inspected).includes("layers"), textOf(inspected).slice(0, 120));

    const pdf = await call("convert", { path: "plan.dxf", to: "pdf" });
    expect("convert writes beside the input under the name the converter gives", !pdf.isError && existsSync(file("plan.pdf")), textOf(pdf).slice(0, 120));

    const dwg = await call("convert", { path: "plan.dxf", to: "dwg" });
    expect("convert to a format Rodeo doesn't write lists the ones it does", dwg.isError && textOf(dwg).includes("dxf, pdf"), textOf(dwg));

    const text = server.instructions();
    expect("the instructions name the drawing tools, the edits and the formats saved", text.includes("drawing_edit") && text.includes("addObjects") && text.includes("ifc"), text.slice(0, 80));
    expect("the instructions say the tools work in every format, not .vwx only", !text.includes(".vwx natively") && text.includes("every format"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(failures ? `${failures} check${failures === 1 ? "" : "s"} failed` : "all headless checks passed");
  process.exitCode = failures ? 1 : 0;
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
