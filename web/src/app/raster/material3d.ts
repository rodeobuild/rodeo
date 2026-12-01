// The 3D Material tools in the 3D view: while the tool is on, a click on a 3D object picks its
// texture (Eyedropper) or drops the loaded material on it (Drop). The part clicked is the face's own
// when the object holds that part's texture, else the whole object's (Overall), as attrmap3d picks
// it. The state and the steps are in materialLoad.ts. A click on nothing says so in a toast.

import { DRAWS_IN_3D } from "../draw3d.ts";
import { appContext, on3d } from "../ext.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import type { View3D, ViewDrawer } from "../view3d.ts";
import { dropOn, materialMode, partOfFace, pickFrom } from "./materialLoad.ts";

class Material3d {
  readonly drawer: ViewDrawer = {
    down: (e) => this.down(e),
    move: () => {},
    up: () => {},
    leave: () => {},
    paint: () => {},
  };
  /** whether this tool set the view's drawer and so must take it away */
  private mine = false;

  /** The tool is on in the 3D view with a drawing open. */
  active(): boolean {
    return store.tool === "matpick" && store.view3d && !!store.session;
  }

  /** Takes the 3D view's drawer while the tool is on; takes it away when it's not. */
  sync(): void {
    const v = appContext()?.view3d() ?? null;
    if (!v) return;
    if (this.active()) {
      v.setDrawer(this.drawer);
      this.mine = true;
      return;
    }
    // a drawing tool takes the view's drawer for itself (draw3d.ts sets it on the same events)
    if (this.mine && !DRAWS_IN_3D.has(store.tool)) v.setDrawer(null);
    this.mine = false;
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || !this.active()) return;
    const v: View3D | null = appContext()?.view3d() ?? null;
    const face = v?.faceAt(e) ?? null;
    if (!face || !face.objectId) {
      toast("Click a 3D object.", "info");
      return;
    }
    const part = partOfFace(face.objectId, face.normal);
    if (materialMode() === "pick") pickFrom(face.objectId, part);
    else dropOn(face.objectId, part);
  }
}

let installed = false;

/** Hooks the tool into the 3D view (once): the drawer is taken and given back as the tool turns on and off. */
export function installMaterial3d(): void {
  if (installed) return;
  installed = true;
  const c = new Material3d();
  const sync = (): void => c.sync();
  store.on(["tool", "session", "layer", "view3d"], () => {
    sync();
    queueMicrotask(sync);
  });
  on3d(() => sync());
  sync();
}
