// File › Export › Export Photoshop (PSD)…: the active design layer saved as a PSD file (or a PSB
// with the large-document box ticked), with its objects as layers, groups and hidden layers. The
// export code loads when the row is chosen. Built by the PSD writer team.

import { withWasm } from "../../app/formatWasm.ts";
import { registerMenu } from "../../app/ext.ts";
import { downloadBlob } from "../../app/fileio.ts";
import { h } from "../../app/dom.ts";
import { showDialog } from "../../app/menubar.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";

/** The drawing's name without its extension, for the file. */
function baseName(name: string): string {
  return name.replace(/\.[^./\\]+$/, "") || "Drawing";
}

/** Asks for the options, then writes the active layer as a PSD (or PSB) file. */
async function exportPsd(): Promise<void> {
  const big = h("input", { attrs: { type: "checkbox", "aria-label": "Large Document Format (PSB)" } });
  const choice = await showDialog<{ big: boolean }>({
    title: "Export Photoshop (PSD)",
    okLabel: "Export",
    body: [h("label", { cls: "menu-dialog-check" }, big, "Large Document Format (PSB)")],
    check: () => ({ value: { big: big.checked } }),
  });
  if (choice === null) return;
  try {
    const { gatherPsd } = await import("./gather.ts");
    const { writePsd } = await import("@rodeo.build/psd/write");
    // the module writes the file (psd.wasm); until it is started, or where it hands a document over, the TypeScript does
    await withWasm(import("@rodeo.build/psd/wasm"), "psd").catch(() => undefined);
    const doc = await gatherPsd();
    if (!doc) {
      toast("There is nothing on the layer to export.", "info");
      return;
    }
    const bytes = writePsd(doc, { big: choice.big });
    const ext = doc.big || choice.big || doc.width > 30000 || doc.height > 30000 ? "psb" : "psd";
    const base = baseName(store.fileName);
    downloadBlob(`${base}.${ext}`, new Blob([new Uint8Array(bytes)], { type: "image/vnd.adobe.photoshop" }));
  } catch (err) {
    toast(`The export failed: ${errorMessage(err)}`);
  }
}

registerMenu("File › Export", () => [
  { label: "Export Photoshop (PSD)…", enabled: () => store.session !== null, run: () => void exportPsd() },
]);
