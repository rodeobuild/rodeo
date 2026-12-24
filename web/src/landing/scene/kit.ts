// What the landing page's projects (house.ts, stage.ts, gears.ts) are made with, and what the
// player (index.ts) needs of each: boxes and other solids with their edges as lines, surfaces that
// go from paper to their own colours, and a plan as line segments in the order a hand would draw
// them. Lengths are the project's own units; x runs east, z runs south, y is up.

import { BoxGeometry, CanvasTexture, Color, DoubleSide, EdgesGeometry, FrontSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Vector3, type BufferGeometry } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { clamp, easeOut, lerp, ramp } from "../lib.ts";

export type Mode = "plan" | "model" | "render" | "site";

/** One way of showing a project: how far it is drawn, stood up, rendered and put on its site, and the camera for it. */
export interface View {
  readonly draw: number;
  readonly rise: number;
  readonly shade: number;
  readonly site: number;
  /** the camera: its turn about the project, its height angle, its distance, what it looks at, its lens */
  readonly az: number;
  readonly el: number;
  readonly dist: number;
  readonly ty: number;
  readonly fov: number;
}

/** Where the drawing has got to in this frame. */
export interface Moment {
  readonly draw: number;
  readonly rise: number;
  readonly shade: number;
  readonly site: number;
  /** 0 in the light theme, 1 in the dark one, between them as it changes */
  readonly night: number;
  readonly time: number;
  readonly dt: number;
  /** Reduce Motion: show the finished picture and move nothing */
  readonly still: boolean;
  /** a phone's window, where the drawing has only the room under the words */
  readonly small: boolean;
  /** the theme's line and paper colours */
  readonly ink: Color;
  readonly paper: Color;
}

/** One of the player's three lamps, as a project sets it. */
export interface Lamp {
  readonly at: readonly [number, number, number];
  readonly color: number;
  /** how bright by day and by night, once rendered */
  readonly day: number;
  readonly night: number;
}

/** One project the player can show. */
export interface Project {
  readonly group: Group;
  readonly views: Readonly<Record<"plan" | "model" | "render", View>> & { readonly site?: View };
  /** what the camera looks at on the ground: x, and z flat and stood up */
  readonly look: readonly [number, number, number];
  readonly plan: Plan;
  /** how much of the plan stays under the model as it stands up (1 all of it, 0 none) */
  readonly planUnder: number;
  readonly figures: readonly Mesh[];
  /** every line material, for the player to tell the window's size */
  readonly lines: readonly LineMaterial[];
  readonly lamps: readonly Lamp[];
  /** how strongly the room is reflected by day and by night, and how much of the sun is left */
  readonly room: readonly [number, number];
  readonly sun: readonly [number, number];
  /** how much further back the camera stands in a phone's window */
  readonly back: number;
  /** millimetres to one unit, for the pointer's readout */
  readonly mm: number;
  /** what the pointer catches: a corner or a centre */
  readonly snap: "Endpoint" | "Centre";
  frame(m: Moment): void;
}

/** What a surface looks like rendered. */
export interface Paint {
  readonly day: number;
  readonly night: number;
  /** light it gives off at night once rendered (lit windows, the pool) */
  readonly glow?: number;
  readonly rough: number;
  readonly metal?: number;
  readonly glass?: boolean;
  /** fades in on its own, so it is drawn as see-through */
  readonly fades?: boolean;
}

export interface Finish {
  readonly material: MeshStandardMaterial;
  readonly day: Color;
  readonly night: Color;
  readonly glow?: Color;
  readonly glass?: boolean;
  readonly metal: number;
  readonly rough: number;
}

/** One part of a project, which stands up from its base as the plan becomes a model. */
export interface Piece {
  readonly mesh: Mesh;
  /** when it starts to rise, 0 to 1 along the whole rise */
  readonly delay: number;
  /** it comes down from above instead of growing from the ground */
  readonly roof: boolean;
  readonly y: number;
}

/** [x1, z1, x2, z2, y0, y1]: a box by its footprint and its bottom and top */
export type Box = readonly [number, number, number, number, number, number];

/** Makes a project's solids from its palette, and paints them for each moment. */
export class Kit<K extends string> {
  readonly group: Group = new Group();
  readonly finishes: Finish[] = [];
  readonly pieces: Piece[] = [];
  readonly edgeLine: LineMaterial = new LineMaterial({ linewidth: 1.1, transparent: true });
  private readonly made = new Map<K, Finish>();
  private readonly palette: Readonly<Record<K, Paint>>;

  constructor(palette: Readonly<Record<K, Paint>>) {
    this.palette = palette;
  }

  finish(kind: K): Finish {
    const had = this.made.get(kind);
    if (had) return had;
    const p = this.palette[kind];
    const glass = p.glass === true;
    const material = new MeshStandardMaterial({
      roughness: p.rough,
      metalness: 0,
      transparent: glass || p.fades === true,
      side: glass ? DoubleSide : FrontSide,
      depthWrite: !glass,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const made: Finish = { material, day: new Color(p.day), night: new Color(p.night), glow: p.glow === undefined ? undefined : new Color(p.glow), glass, metal: p.metal ?? 0, rough: p.rough };
    this.made.set(kind, made);
    this.finishes.push(made);
    return made;
  }

  /** A solid whose geometry stands on y = 0, put at a place, with its edges as lines that rise with it. */
  solid(kind: K, geometry: BufferGeometry, at: readonly [number, number, number], line: LineMaterial = this.edgeLine, parent: Group = this.group, edgeAngle = 1): Mesh {
    const finish = this.finish(kind);
    const mesh = new Mesh(geometry, finish.material);
    mesh.position.set(...at);
    mesh.castShadow = mesh.receiveShadow = !finish.glass;
    mesh.add(lineOf(new EdgesGeometry(geometry, edgeAngle).attributes.position?.array as Float32Array, line));
    parent.add(mesh);
    return mesh;
  }

  box(kind: K, b: Box, line: LineMaterial = this.edgeLine, parent: Group = this.group): Mesh {
    const [x1, z1, x2, z2, y0, y1] = b;
    const geometry = new BoxGeometry(Math.abs(x2 - x1), y1 - y0, Math.abs(z2 - z1));
    geometry.translate(0, (y1 - y0) / 2, 0);
    return this.solid(kind, geometry, [(x1 + x2) / 2, y0, (z1 + z2) / 2], line, parent);
  }

  /** Counts a solid among the parts that stand up (or come down, for a roof). */
  piece(mesh: Mesh, delay: number, roof = false): Mesh {
    this.pieces.push({ mesh, delay, roof, y: mesh.position.y });
    return mesh;
  }

  /** Stands the parts up to where the moment has them. */
  raise(rise: number): void {
    for (const piece of this.pieces) {
      if (piece.roof) {
        const k = easeOut(ramp(rise, piece.delay, Math.min(1, piece.delay + 0.16)));
        piece.mesh.visible = k > 0.002;
        piece.mesh.position.y = piece.y + (1 - k) * 5;
      } else {
        grow(piece.mesh, easeOut(clamp((rise * 1.55 - piece.delay) / 0.45)));
      }
    }
  }

  /** The surfaces: paper while it is a line drawing, their own colours once rendered. */
  paint(m: Moment): void {
    for (const f of this.finishes) {
      f.material.color.copy(f.day).lerp(f.night, m.night).multiplyScalar(m.shade);
      f.material.emissive.copy(m.paper).multiplyScalar(1 - m.shade);
      if (f.glow) f.material.emissive.add(tmp.copy(f.glow).multiplyScalar(m.night * m.shade * (f.glass ? 0.5 : 0.4)));
      if (f.glass) f.material.opacity = lerp(0.04, lerp(0.42, 0.5, m.night), m.shade);
      f.material.metalness = f.metal * m.shade;
      // paper has no shine
      f.material.roughness = lerp(1, f.rough, m.shade);
    }
    this.edgeLine.color.copy(m.ink);
    this.edgeLine.opacity = edgeOpacity(m);
  }
}

const tmp = new Color();

/** How strong the model's edges are: full in the line drawing, faint once rendered. */
export const edgeOpacity = (m: Moment): number => lerp(0.95, lerp(0.24, 0.14, m.night), m.shade);

/** Shows a part grown to a share of its height. */
export function grow(part: Mesh | Group, k: number): void {
  part.visible = k > 0.002;
  part.scale.y = Math.max(k, 0.002);
}

/** Line segments from pairs of points. */
export function lineOf(positions: Float32Array | readonly number[], line: LineMaterial): LineSegments2 {
  const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(positions instanceof Float32Array ? positions : new Float32Array(positions)), line);
  lines.renderOrder = 2;
  return lines;
}

/** A plan: its lines gathered in drawing order, then drawn by showing the first so many of them. */
export class Plan {
  readonly line: LineMaterial = new LineMaterial({ linewidth: 1.5, transparent: true, depthTest: false });
  /** the points the pointer catches */
  readonly corners: Vector3[] = [];
  private readonly segments: number[] = [];
  private drawing: LineSegments2 | null = null;
  private readonly from = new Vector3();
  private readonly to = new Vector3();

  get count(): number {
    return this.segments.length / 6;
  }

  seg(x1: number, z1: number, x2: number, z2: number): void {
    this.segments.push(x1, 0.012, z1, x2, 0.012, z2);
  }

  rect(x1: number, z1: number, x2: number, z2: number, snap = false): void {
    this.seg(x1, z1, x2, z1);
    this.seg(x2, z1, x2, z2);
    this.seg(x2, z2, x1, z2);
    this.seg(x1, z2, x1, z1);
    if (snap) for (const [x, z] of [[x1, z1], [x2, z1], [x2, z2], [x1, z2]] as const) this.catch(x, z);
  }

  arc(cx: number, cz: number, r: number, a0 = 0, a1: number = Math.PI * 2, steps = 14): void {
    for (let i = 0; i < steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      const b = a0 + ((a1 - a0) * (i + 1)) / steps;
      this.seg(cx + Math.cos(a) * r, cz + Math.sin(a) * r, cx + Math.cos(b) * r, cz + Math.sin(b) * r);
    }
  }

  /** A closed outline through its points. */
  outline(points: readonly (readonly [number, number])[]): void {
    points.forEach(([x, z], i) => {
      const [nx, nz] = points[(i + 1) % points.length] ?? [x, z];
      this.seg(x, z, nx, nz);
    });
  }

  /** A dimension: a line, its ticks and the lines out to what it measures. */
  dim(x1: number, z1: number, x2: number, z2: number, out: number): void {
    this.seg(x1, z1, x2, z2);
    for (const [x, z] of [[x1, z1], [x2, z2]] as const) {
      this.seg(x - 0.22, z + 0.22, x + 0.22, z - 0.22);
      if (z1 === z2) this.seg(x, z - Math.sign(out) * 0.3, x, z + out);
      else this.seg(x - Math.sign(out) * 0.3, z, x + out, z);
    }
  }

  catch(x: number, z: number): void {
    this.corners.push(new Vector3(x, 0, z));
  }

  /** Puts the gathered lines in the project. */
  build(parent: Group): void {
    this.drawing = lineOf(this.segments, this.line);
    this.drawing.renderOrder = 1;
    this.drawing.frustumCulled = false;
    parent.add(this.drawing);
  }

  /** Draws the first share of the plan (0 to 1). */
  show(share: number): void {
    if (!this.drawing) return;
    const shown = share * this.count;
    this.drawing.geometry.instanceCount = Math.ceil(shown);
    this.drawing.visible = shown > 0.01;
  }

  /** Where the pen is after drawing a share of the plan. */
  penAt(share: number, out: Vector3): Vector3 {
    const at = Math.min(this.count - 1e-4, Math.max(0, share * this.count));
    const i = Math.floor(at) * 6;
    const s = this.segments;
    this.from.set(s[i] ?? 0, 0, s[i + 2] ?? 0);
    this.to.set(s[i + 3] ?? 0, 0, s[i + 5] ?? 0);
    return out.copy(this.from).lerp(this.to, at % 1);
  }
}

/** A dimension's figure, written on a small plate that lies on the ground beside its line. */
export function figure(text: string, x: number, z: number, turned = false): Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 80;
  const texture = new CanvasTexture(canvas);
  const write = (): void => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '600 46px "JetBrains Mono Variable", ui-monospace, Menlo, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
    texture.needsUpdate = true;
  };
  write();
  // again once the monospace has arrived
  void document.fonts?.load('600 46px "JetBrains Mono Variable"').then(write, () => undefined);
  const plate = new Mesh(new PlaneGeometry(2.6, 0.65), new MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, toneMapped: false, fog: false }));
  plate.rotation.set(-Math.PI / 2, 0, turned ? Math.PI / 2 : 0);
  plate.position.set(x, 0.02, z);
  plate.renderOrder = 3;
  return plate;
}
