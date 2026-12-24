// File > Export > Export USD…, as Vectorworks' Export USD Options has it: the 3D model of the design
// layers the 3D view shows, organized by layer or by texture (combining each texture's objects into
// one mesh, if asked), with the objects' records as metadata or not, as a .usdz package or as text
// (.usda, or .usd holding text). Text with textures goes as a zip of a folder, the scene and its
// images, as Vectorworks writes a folder. The triangles are the 3D view's, so curved surfaces go as
// finely as it draws them (Geometric Detail has no counterpart), and IFC data isn't written. See
// @rodeo.build/usd (its write.ts).

import { usdScene, usdzPackage, type UsdOrganization } from "@rodeo.build/usd";
import { encodeParts } from "@rodeo.build/codecs";
import { withWasm } from "./formatWasm.ts";
import { zipFiles } from "@rodeo.build/codecs";
import { checkRow } from "./engineeringProperties.ts";
import { h } from "./dom.ts";
import { download } from "./fileio.ts";
import { withoutHidden } from "./hiddenObjects.ts";
import { showDialog } from "./menubar.ts";
import { unfold } from "./motion.ts";
import { ownLayout } from "./ownLayout.ts";
import { baseOf, type FileOut } from "./saveFormats.ts";
import { store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";

type Format = "usdz" | "usda" | "usd";

const FORMATS: readonly { readonly value: Format; readonly label: string }[] = [
  { value: "usdz", label: "USDZ package (.usdz)" },
  { value: "usda", label: "USD text (.usda)" },
  { value: "usd", label: "USD (.usd, as text)" },
];

/** what was chosen last, for next time */
let last: { format: Format; organization: UsdOrganization; combine: boolean; records: boolean } = { format: "usdz", organization: "layer", combine: false, records: false };

function select<T extends string>(label: string, options: readonly { readonly value: T; readonly label: string }[], value: T): HTMLSelectElement {
  const el = h("select", { cls: "menu-dialog-input menu-dialog-select wide", attrs: { "aria-label": label } }, ...options.map((o) => h("option", { value: o.value, text: o.label })));
  el.value = value;
  return el;
}

/**
 * File > Export USD…: asks how, then hands the model to `out` (a download unless given). `only` pins the
 * file format, for a save into a file whose name already says it (a .usdz). Resolves true once it is
 * written; false when cancelled, when there is nothing to write, or on failure.
 */
export async function exportUsdDialog(layers3d: ReadonlySet<string>, out: FileOut = download, only?: Format): Promise<boolean> {
  const session = store.session;
  if (!session) return false;
  const format = select("File Format", only ? FORMATS.filter((f) => f.value === only) : FORMATS, only ?? last.format);
  const organization = select<UsdOrganization>(
    "Scene Graph Organization",
    [
      { value: "layer", label: "By layer" },
      { value: "texture", label: "By texture" },
    ],
    last.organization,
  );
  const [combine, combineRow] = checkRow("Combine objects");
  combine.checked = last.combine;
  const [records, recordsRow] = checkRow("Include record data");
  records.checked = last.records;
  // Combine objects is for By texture only: Rodeo's own layout folds it away for By layer; a Work Like layout greys it
  if (ownLayout()) {
    combineRow.hidden = organization.value !== "texture";
    organization.addEventListener("change", () => unfold(combineRow, organization.value === "texture"));
  } else {
    const follow = (): void => {
      combine.disabled = organization.value !== "texture";
    };
    organization.addEventListener("change", follow);
    follow();
  }
  const field = (label: string, control: HTMLElement): HTMLElement => h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), control);
  const v = await showDialog<typeof last>({
    title: "Export USD",
    okLabel: "Export",
    body: [
      field("File Format", format),
      field("Scene Graph Organization", organization),
      combineRow,
      recordsRow,
      h("p", {
        cls: "muted",
        text: "Exports the design layers the 3D view shows, in metres, y up.",
      }),
    ],
    check: () => {
      const doc = store.session?.doc;
      if (!doc?.model3d().some((m) => layers3d.has(m.layerId) && m.triangles.length >= 9)) return { error: "No 3D objects on the visible design layers.", focus: format };
      return {
        value: { format: format.value as Format, organization: organization.value as UsdOrganization, combine: organization.value === "texture" && combine.checked, records: records.checked },
      };
    },
  });
  if (!v || store.session !== session) return false;
  last = only ? { ...v, format: last.format } : v;
  const name = baseOf(store.fileName) || "drawing";
  try {
    const doc = withoutHidden(session.doc);
    const meshes = doc.model3d().filter((m) => layers3d.has(m.layerId));
    await withWasm(import("@rodeo.build/usd"), "usd");
    const scene = usdScene(doc, meshes, { organization: v.organization, combine: v.combine, records: v.records, textures: true }, name);
    const text = encodeParts(scene.parts);
    if (v.format === "usdz") await out(`${name}.usdz`, new Blob([usdzPackage([[`${name}.usda`, text], ...scene.files]) as BlobPart], { type: "model/vnd.usdz+zip" }));
    else if (scene.files.length === 0) await out(`${name}.${v.format}`, new Blob([text as BlobPart], { type: "text/plain" }));
    // the scene and its images, in a folder, zipped to download as one file
    else await out(`${name}.zip`, new Blob([zipFiles([[`${name}/${name}.${v.format}`, text], ...scene.files.map(([p, d]) => [`${name}/${p}`, d] as const)]) as BlobPart], { type: "application/zip" }));
    if (scene.texturesLeftOut > 0) toast(`${scene.texturesLeftOut} ${scene.texturesLeftOut === 1 ? "texture's image isn't" : "textures' images aren't"} PNG or JPEG: ${scene.texturesLeftOut === 1 ? "its" : "their"} faces use their objects' colours.`, "info");
    return true;
  } catch (err) {
    toast(`USD export failed: ${errorMessage(err)}`);
    return false;
  }
}
