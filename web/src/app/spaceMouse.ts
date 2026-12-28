// A 3D mouse (3Dconnexion's SpaceMouse and its like), read straight from the browser through WebHID: no
// driver and no SDK. The drawing moves as if it were held in the hand: pushed, lifted, pulled near and
// turned with the cap. In the 3D view that is a pan, a zoom and an orbit that keeps the model upright; on
// the plan a pan, and a zoom by lifting and pressing. Any of its buttons fits the view to the objects.
//
// Preferences › 3D connects one (the browser asks which); one connected before comes back by itself.

import { appContext } from "./ext.ts";
import { stopGlide } from "./glide.ts";
import { runMenuCommand } from "./menubar.ts";
import { prefs } from "./prefs.ts";
import { AT_REST, capAfter, moveOf, moving } from "./spaceMouseMove.ts";
import { store } from "./state.ts";

/** What Rodeo uses of WebHID (Chrome and Edge have it; TypeScript's own DOM types don't). */
interface HidDevice extends EventTarget {
  readonly opened: boolean;
  readonly productName: string;
  readonly vendorId: number;
  readonly collections: readonly { readonly usagePage?: number; readonly usage?: number }[];
  open(): Promise<void>;
}
interface Hid extends EventTarget {
  getDevices(): Promise<HidDevice[]>;
  requestDevice(options: { filters: { vendorId: number; usagePage: number; usage: number }[] }): Promise<HidDevice[]>;
}

/** 3Dconnexion's own number, and Logitech's, which made them before; the rest says a multi-axis controller. */
const VENDORS = [0x256f, 0x046d];
const USAGE = { usagePage: 1, usage: 8 };

const hid = (): Hid | null => (typeof navigator === "undefined" ? null : ((navigator as { hid?: Hid }).hid ?? null));

let cap = AT_REST;
let device: HidDevice | null = null;
let last: number | null = null;

/** Whether this browser can read a 3D mouse. */
export const canUse3dMouse = (): boolean => hid() !== null;

/** The connected 3D mouse's name, or null. */
export const mouse3dName = (): string | null => (device ? device.productName || "3D mouse" : null);

/** Has the browser ask for a 3D mouse, and uses the one picked. Resolves to its name; null when none was picked or another program holds it. */
export async function connect3dMouse(): Promise<string | null> {
  const picked = await hid()?.requestDevice({ filters: VENDORS.map((vendorId) => ({ vendorId, ...USAGE })) });
  for (const d of picked ?? []) if (await use(d)) break;
  return mouse3dName();
}

/** Uses a 3D mouse connected before, now or when it is plugged in. */
export function start3dMouse(): void {
  const h = hid();
  if (!h) return;
  const known = (d: HidDevice): boolean => VENDORS.includes(d.vendorId) && d.collections.some((c) => c.usagePage === USAGE.usagePage && c.usage === USAGE.usage);
  h.addEventListener("connect", (e) => {
    const d = (e as Event & { device: HidDevice }).device;
    if (!device && known(d)) void use(d);
  });
  h.addEventListener("disconnect", (e) => {
    if ((e as Event & { device: HidDevice }).device !== device) return;
    device = null;
    cap = AT_REST;
  });
  void h.getDevices().then(
    async (all) => {
      for (const d of all) if (!device && known(d) && (await use(d))) break;
    },
    () => {},
  );
}

async function use(d: HidDevice): Promise<boolean> {
  try {
    if (!d.opened) await d.open();
  } catch {
    // another program has it to itself
    return false;
  }
  if (device !== d) {
    device?.removeEventListener("inputreport", onReport);
    d.addEventListener("inputreport", onReport);
  }
  device = d;
  cap = AT_REST;
  return true;
}

function onReport(e: Event): void {
  const { reportId, data } = e as Event & { reportId: number; data: DataView };
  const before = cap;
  cap = capAfter(cap, reportId, data);
  // a window that isn't in front leaves the cap to the program that is
  if (!document.hasFocus()) return;
  if (cap.buttons & ~before.buttons && store.session) runMenuCommand("View › Fit to Objects");
  if (last === null && moving(cap)) {
    last = performance.now();
    requestAnimationFrame(step);
  }
}

/** One picture's worth of the move, and the next while the cap is held. */
function step(now: number): void {
  const seconds = Math.min(Math.max(now - (last ?? now), 0) / 1000, 0.1);
  const ctx = appContext();
  if (!ctx || !store.session || !moving(cap) || !document.hasFocus()) {
    last = null;
    return;
  }
  last = now;
  const view3d = store.view3d ? ctx.view3d() : null;
  const p = prefs();
  const move = moveOf(cap, seconds, { plan: !view3d, speed: p.mouse3dSpeed / 100, reversed: p.mouse3dReversed });
  if (move && view3d) {
    if (move.aboutX || move.aboutZ) view3d.rotateView(move.aboutX, 0, move.aboutZ);
    if (move.right || move.up) view3d.panBy(move.right, move.up);
    if (move.zoom !== 1) view3d.zoomBy(move.zoom);
  } else if (move) {
    stopGlide();
    const { view } = ctx;
    view.pan(move.right * view.height, -move.up * view.height);
    if (move.zoom !== 1) view.zoomAt(view.width / 2, view.height / 2, move.zoom);
    store.emit("view");
    ctx.requestDraw();
  }
  requestAnimationFrame(step);
}
