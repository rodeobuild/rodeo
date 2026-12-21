// A print check's findings in the 3D view: the faces that hang out tinted, a dot at each thin wall
// and each place two parts overlap. Each lies with its object's design layer, so hiding the layer
// hides it. The dots show through the model; the realistic modes draw the model alone.

import * as THREE from "three";
import type { PrintCheck } from "@rodeo.build/agent/print3d";
import type { View3D } from "../../app/view3d.ts";

/** what each kind of finding is drawn in, here and in the palette (printcheck.css): colours that are data */
export const COLOURS = { thin: 0xe5484d, overhang: 0xf59e0b, clash: 0x8e4ec6 } as const;

/** a dot's size on screen, px */
const DOT = 14;

let dot: THREE.Texture | null = null;

/** A round dot with a pale rim, white where the material's colour goes. */
function dotTexture(): THREE.Texture {
  if (dot) return dot;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(32, 32, 30, 0, Math.PI * 2);
  g.fill();
  dot = new THREE.CanvasTexture(c);
  return dot;
}

let shown: { view: View3D; groups: THREE.Group[] } | null = null;

/** Takes the marks out of the 3D view. */
export function clearMarks(): void {
  if (!shown) return;
  for (const g of shown.groups) {
    shown.view.removeContent(g);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
  shown.view.redraw();
  shown = null;
}

/** Shows what `check` found in `view`, in place of what was shown. */
export function showMarks(view: View3D, check: PrintCheck, layerOf: (id: string) => string | undefined): void {
  clearMarks();
  const layers = new Map<string, { faces: Float32Array[]; thin: number[]; clash: number[] }>();
  const on = (id: string): { faces: Float32Array[]; thin: number[]; clash: number[] } | null => {
    const layer = layerOf(id);
    if (layer === undefined) return null;
    let at = layers.get(layer);
    if (!at) layers.set(layer, (at = { faces: [], thin: [], clash: [] }));
    return at;
  };
  for (const o of check.overhangs) on(o.id)?.faces.push(o.triangles);
  for (const t of check.thin) on(t.id)?.thin.push(...t.at.map((v, k) => (v + t.to[k]) / 2));
  for (const c of check.clashes) on(c.a)?.clash.push(...c.at);
  const groups: THREE.Group[] = [];
  for (const [layer, found] of layers) {
    const group = new THREE.Group();
    if (found.faces.length) {
      const all = new Float32Array(found.faces.reduce((n, t) => n + t.length, 0));
      let at = 0;
      for (const t of found.faces) {
        all.set(t, at);
        at += t.length;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(all, 3));
      // drawn a little in front, over the face it lies on
      group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: COLOURS.overhang, side: THREE.DoubleSide, transparent: true, opacity: 0.75, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
    }
    for (const kind of ["thin", "clash"] as const) {
      if (!found[kind].length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(found[kind], 3));
      const points = new THREE.Points(g, new THREE.PointsMaterial({ color: COLOURS[kind], map: dotTexture(), alphaTest: 0.5, size: DOT * Math.min(2, window.devicePixelRatio || 1), sizeAttenuation: false, depthTest: false, transparent: true }));
      points.renderOrder = 10;
      group.add(points);
    }
    groups.push(group);
    view.addContent(group, layer);
  }
  shown = { view, groups };
  view.redraw();
}
