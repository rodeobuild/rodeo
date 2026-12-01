// 3D Material Eyedropper Tool and 3D Material Drop Tool (Photoshop's, keys I and G). Rodeo's
// drawings hold 3D objects with textures (their materials). The Eyedropper (pick mode) loads the
// texture of the object clicked, the whole object's (or, in the 3D view, the part clicked), and
// switches to Drop, as Photoshop does. Drop mode applies the loaded material to the object clicked
// (one undo step, "3D Material Drop"); its options bar also has a Material choice of the drawing's
// textures, so one can be loaded without picking. The loaded state and the drop are in
// materialLoad.ts; the clicks in the 3D view are in material3d.ts.

import { OVERALL, TEXTURE_BY_CLASS, TEXTURE_NONE, type ObjectInfo } from "../../core/index.ts";
import { pickObject } from "../hittest.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { BaseTool, type PointerInfo, type ToolEnv, type ToolModes, type ToolSetting, type ToolSettingValue } from "../tools.ts";
import { installMaterial3d } from "./material3d.ts";
import { dropOn, loadedMaterial, materialMode, pickFrom, setLoaded, setMaterialMode, textureName, type MaterialMode } from "./materialLoad.ts";

const MODE_LABELS: Record<MaterialMode, string> = { pick: "3D Material Eyedropper Tool", drop: "3D Material Drop Tool" };

/** Which Material choice is loaded: "" for nothing (the options bar's first row). */
const NOTHING = "";

export class MaterialTool extends BaseTool {
  readonly id = "matpick";
  readonly cursor = "crosshair";

  constructor(env: ToolEnv) {
    super(env);
    installMaterial3d();
  }

  modes(): ToolModes {
    const active = materialMode();
    return { label: "Tool", options: [{ id: "pick", label: MODE_LABELS.pick }, { id: "drop", label: MODE_LABELS.drop }], active };
  }

  setMode(id: string): void {
    if (id === "pick" || id === "drop") setMaterialMode(id);
  }

  hint(): string {
    if (materialMode() === "pick") return "Click an object to pick up its material · Then Drop puts it on another";
    const m = loadedMaterial();
    return m ? `Click an object to drop ${m.name} on it` : "Pick a material first: click an object in pick mode, or choose a Material";
  }

  toolOptions(): readonly ToolSetting[] {
    const sense = "Bitmap";
    const doc = store.session?.doc;
    const textures = (doc?.resources() ?? [])
      .filter((r) => r.kind === "texture")
      .map((r) => ({ id: String(r.index), label: r.name }));
    const m = loadedMaterial();
    const options = [
      { id: NOTHING, label: "Nothing loaded" },
      { id: String(TEXTURE_NONE), label: "None" },
      { id: String(TEXTURE_BY_CLASS), label: "By Class" },
      ...textures,
    ];
    const value = m ? String(m.texture) : NOTHING;
    // a loaded material that isn't in the drawing's list still shows, by its name
    if (m && !options.some((o) => o.id === value)) options.push({ id: value, label: m.name });
    return [{ kind: "choice", id: "material", label: "Material", value, options, sense }];
  }

  setToolOption(id: string, value: ToolSettingValue): void {
    if (id !== "material" || typeof value !== "string") return;
    if (value === NOTHING) {
      setLoaded(null);
      store.emit("modes");
      return;
    }
    const index = Number(value);
    if (!Number.isInteger(index)) return;
    setLoaded({ texture: index, name: textureName(index) });
    store.emit("modes");
  }

  down(p: PointerInfo): void {
    const { scene, view } = this.env;
    const active = store.activeLayerId;
    // only objects that take a texture (the unit a part belongs to, as the Select tool maps it): a picture under the 3D objects is passed through
    const takes = (o: ObjectInfo): boolean => {
      const unit = scene.unitOf(o, store.editGroupId);
      return unit !== null && store.session?.doc.objectTextures(unit) != null;
    };
    const hit = active ? pickObject(scene, view, p.screen, scene.pickableLayers(active), takes) : null;
    const id = hit ? scene.unitOf(hit, store.editGroupId) : null;
    if (!id) {
      toast("Click a 3D object.", "info");
      return;
    }
    if (materialMode() === "pick") pickFrom(id, OVERALL);
    else dropOn(id, OVERALL);
  }
}

