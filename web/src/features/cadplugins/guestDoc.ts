// The open drawing as a plug-in written for another CAD program reads and changes it: one plain,
// synchronous view that every guest language's host is written against (AutoLISP's entity lists,
// SketchUp's entities, and the rest), so each host maps its own program's model onto this one and
// none of them reads Rodeo's records itself. Lengths are millimetres, angles degrees counter-clockwise
// from +x, points x y z with z above the design layer. What the other programs call a layer (AutoCAD)
// or a tag (SketchUp) is a class here, as the DWG and SketchUp imports make them; a design layer is a
// "space". No DOM: it runs under Node for the hosts' checks (guestDoc.check.ts).

import { arcBounds, type Affine, type Attributes, type ByClassGroup, type EditSession, type NewShape, type ObjectInfo, type Pt, type VertexKind } from "../../core/index.ts";

export type V3 = readonly [number, number, number];

export type EntKind = "line" | "circle" | "arc" | "ellipse" | "polyline" | "text" | "point" | "insert" | "group" | "poly3d" | "point3d" | "solid" | "image" | "other";

/** One object of the drawing as a guest reads it. Only the fields of its kind are set. */
export interface Ent {
  readonly id: string;
  readonly kind: EntKind;
  /** Rodeo's own name for what it is ("rectangle", "wall", "plug-in-object"...) */
  readonly typeName: string;
  /** the design layer it is on */
  readonly space: string;
  /** the group, symbol or plug-in object it is in, null on the layer itself */
  readonly parent: string | null;
  /** its class's name */
  readonly layer: string;
  readonly name: string;
  /** pen and fill colours as "#rrggbb", null for none */
  readonly pen: string | null;
  readonly fill: string | null;
  /** whether the pen colour and the fill come from its class */
  readonly penByLayer: boolean;
  readonly fillByLayer: boolean;
  /** line weight, mm */
  readonly weight: number;
  /** Rodeo's line style: 2 solid, negative a dash style */
  readonly lineStyle: number;
  /** x0 y0 x1 y1 in plan, null when it has none */
  readonly bounds: readonly [number, number, number, number] | null;
  /** line */
  readonly a?: V3;
  readonly b?: V3;
  /** circle, arc, ellipse (radius is the x radius, radiusY the y one; start and sweep in degrees) */
  readonly center?: V3;
  readonly radius?: number;
  readonly radiusY?: number;
  readonly start?: number;
  readonly sweep?: number;
  /** polyline (curves already cut into points), poly3d */
  readonly points?: readonly V3[];
  readonly closed?: boolean;
  /** polyline: what Rodeo holds it as */
  readonly sub?: "rect" | "roundrect" | "polygon" | "polyline";
  /** text; insert and point use `at` too */
  readonly text?: string;
  readonly at?: V3;
  /** text: its size in the drawing, mm */
  readonly height?: number;
  /** text and insert: how far it is turned */
  readonly angle?: number;
  /** text: 1 left, 2 centre, 3 right; 1 top, 2 top baseline, 3 centre, 4 bottom baseline, 5 bottom */
  readonly hAlign?: number;
  readonly vAlign?: number;
  /** insert: its symbol definition's name */
  readonly block?: string;
}

/** What a guest adds. A shape with a height off the layer is made as its 3D kind. */
export type NewEnt =
  | { readonly kind: "line"; readonly a: V3; readonly b: V3 }
  | { readonly kind: "circle"; readonly center: V3; readonly radius: number }
  | { readonly kind: "arc"; readonly center: V3; readonly radius: number; readonly start: number; readonly sweep: number }
  | { readonly kind: "ellipse"; readonly center: V3; readonly radius: number; readonly radiusY: number; readonly rotation?: number; readonly start?: number; readonly sweep?: number }
  /** bulges: AutoCAD's, one per point for the edge to the next (0 straight; the tangent of a quarter of the arc's angle, positive counter-clockwise) */
  | { readonly kind: "polyline"; readonly points: readonly V3[]; readonly closed: boolean; readonly bulges?: readonly number[] }
  | { readonly kind: "text"; readonly at: V3; readonly text: string; readonly height: number; readonly angle?: number; readonly hAlign?: number; readonly vAlign?: number }
  | { readonly kind: "point"; readonly at: V3 }
  | { readonly kind: "insert"; readonly block: string; readonly at: V3; readonly angle?: number }
  /** a 3D polygon (a face when closed) or 3D line, whatever its heights */
  | { readonly kind: "poly3d"; readonly points: readonly V3[]; readonly closed: boolean }
  /** each face its corners, x y z after one another */
  | { readonly kind: "mesh"; readonly faces: readonly (readonly number[])[] };

export interface EntLook {
  /** class name: made when the drawing hasn't it; the current one when left out */
  readonly layer?: string;
  /** design layer id: the active one when left out */
  readonly space?: string;
  /** "#rrggbb", null for none, "bylayer" for its class's; left out: what new objects are drawn with */
  readonly pen?: string | null;
  readonly fill?: string | null;
  /** line weight, mm */
  readonly weight?: number;
  readonly name?: string;
}

/** A class as a guest reads it. */
export interface GuestLayer {
  readonly name: string;
  readonly index: number;
  readonly visible: boolean;
  /** shown but not to be picked (Rodeo's grey) */
  readonly grayed: boolean;
  readonly pen: string | null;
  readonly fill: string | null;
  readonly weight: number;
  readonly lineStyle: number;
  readonly count: number;
}

export interface GuestSpace {
  readonly id: string;
  readonly name: string;
  readonly kind: "design" | "sheet";
  readonly scale: number;
  readonly visible: boolean;
  readonly elevation: number;
}

export interface GuestBlock {
  readonly name: string;
  readonly index: number;
  readonly bounds: readonly [number, number, number, number] | null;
}

/** The editor's side of the drawing, which the library doesn't hold: the page gives the real one, a check a stand-in. */
export interface AppSide {
  activeSpace(): string;
  activeClass(): number;
  setActiveClass(index: number): void;
  selection(): readonly string[];
  select(ids: readonly string[]): void;
  /** what new objects are drawn with (the Attributes palette's), or null for the drawing's own */
  drawAttrs(): Partial<Attributes> | null;
}

const MM_PER_MIL = 0.0254;
const EPS = 1e-9;
const SOLIDS: ReadonlySet<string> = new Set(["extrude", "multiple-extrude", "sweep", "mesh", "solid", "generic-solid", "wall", "slab"]);

const v3 = (p: Pt, z = 0): V3 => [p.x, p.y, z];
const flat = (p: V3): Pt => ({ x: p[0], y: p[1] });
const off = (z: number | undefined): boolean => Math.abs(z ?? 0) > EPS;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** A turn of `deg` about `c`, as transformObjects takes it. */
export function turnAbout(c: Pt, deg: number): Affine {
  const cos = Math.cos(rad(deg));
  const sin = Math.sin(rad(deg));
  return { a: cos, b: sin, c: -sin, d: cos, e: c.x - c.x * cos + c.y * sin, f: c.y - c.x * sin - c.y * cos };
}

/** A polyline's points and AutoCAD bulges as Rodeo's vertices: a bulged edge gets a point its arc passes through. */
export function bulgedVertices(points: readonly V3[], bulges: readonly number[], closed: boolean): { points: Pt[]; vertices: VertexKind[] } {
  const out: Pt[] = [];
  const kinds: VertexKind[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i] as V3;
    out.push(flat(p));
    kinds.push("corner");
    const b = bulges[i] ?? 0;
    if (Math.abs(b) < EPS || (!closed && i === n - 1)) continue;
    const q = points[(i + 1) % n] as V3;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const d = Math.hypot(dx, dy);
    if (d < EPS) continue;
    const sag = (b * d) / 2;
    out.push({ x: (p[0] + q[0]) / 2 + (sag * dy) / d, y: (p[1] + q[1]) / 2 - (sag * dx) / d });
    kinds.push("through");
  }
  return { points: out, vertices: kinds };
}

export class GuestDoc {
  /** bumped with each change of the drawing, so what is read once isn't read again until then */
  private rev = 0;
  private readRev = -1;
  private byLayer = new Map<string, ObjectInfo[]>();
  private kids = new Map<string, ObjectInfo[]>();
  private readonly stop: () => void;

  constructor(
    readonly s: EditSession,
    readonly app: AppSide,
  ) {
    this.stop = s.onChange(() => {
      this.rev++;
    });
  }

  /** Stops following the drawing: call when the guest is done with it. */
  close(): void {
    this.stop();
  }

  // ---- reading -----------------------------------------------------------------------------------

  /** The drawing's units name and how many millimetres one is. */
  units(): { readonly name: string; readonly mm: number } {
    const name = this.s.doc.info.units;
    const key = name.toLowerCase();
    const mm = key.startsWith("feet") && key.includes("inch") ? 25.4 : key === "inches" ? 25.4 : key === "feet" ? 304.8 : key === "centimeters" || key === "cm" ? 10 : key === "meters" || key === "m" ? 1000 : 1;
    return { name, mm };
  }

  spaces(): GuestSpace[] {
    return this.s.doc.layers().map((l) => ({ id: l.id, name: l.name, kind: l.kind, scale: l.scale, visible: l.visibility !== "hidden", elevation: l.elevation ?? 0 }));
  }

  activeSpace(): string {
    return this.app.activeSpace();
  }

  layers(): GuestLayer[] {
    const doc = this.s.doc;
    return doc.classes().map((c) => ({
      name: c.name,
      index: c.index,
      visible: c.visibility !== "hidden",
      grayed: c.visibility === "grayed",
      pen: c.attrs && c.attrs.lineStyle !== 0 ? doc.color(c.attrs.penFore) : null,
      fill: c.attrs && c.attrs.fillPattern !== 0 ? doc.color(c.attrs.fillBack) : null,
      weight: (c.attrs?.lineWeight ?? 0) * MM_PER_MIL,
      lineStyle: c.attrs?.lineStyle ?? 2,
      count: c.objectCount,
    }));
  }

  layer(name: string): GuestLayer | null {
    const key = name.toLowerCase();
    return this.layers().find((l) => l.name.toLowerCase() === key) ?? null;
  }

  currentLayer(): string {
    const i = this.app.activeClass();
    return this.s.doc.classes().find((c) => c.index === i)?.name ?? "None";
  }

  blocks(): GuestBlock[] {
    return this.s.doc.symbolDefs().map((d) => ({ name: d.name, index: d.index, bounds: d.bbox ? [d.bbox.x0, d.bbox.y0, d.bbox.x1, d.bbox.y1] : null }));
  }

  private refresh(): void {
    if (this.readRev === this.rev) return;
    this.readRev = this.rev;
    this.byLayer.clear();
    this.kids.clear();
  }

  private objects(space: string): ObjectInfo[] {
    this.refresh();
    let list = this.byLayer.get(space);
    if (!list) {
      list = this.s.doc.objects(space);
      this.byLayer.set(space, list);
      for (const o of list) {
        if (!o.parentId) continue;
        const k = this.kids.get(o.parentId);
        if (k) k.push(o);
        else this.kids.set(o.parentId, [o]);
      }
    }
    return list;
  }

  /**
   * The objects on a design layer itself (not those inside groups), back to front; "*" for every
   * design layer's. `deep` gives those inside groups too (not inside symbols or plug-in objects),
   * each after the group it is in.
   */
  all(space: string = this.activeSpace(), deep = false): Ent[] {
    const spaces = space === "*" ? this.spaces().filter((x) => x.kind === "design").map((x) => x.id) : [space];
    const out: Ent[] = [];
    const walk = (o: ObjectInfo): void => {
      out.push(this.ent(o));
      if (deep && o.typeName === "group") for (const k of this.kids.get(o.id) ?? []) walk(k);
    };
    for (const id of spaces) for (const o of this.objects(id)) if (!o.parentId) walk(o);
    return out;
  }

  /** What a group, symbol instance or plug-in object holds. */
  children(id: string): Ent[] {
    const o = this.s.doc.object(id);
    if (!o) return [];
    this.objects(o.layerId);
    return (this.kids.get(id) ?? []).map((k) => this.ent(k));
  }

  get(id: string): Ent | null {
    const o = this.s.doc.object(id);
    return o ? this.ent(o) : null;
  }

  /** The faces an object shows in 3D as triangles, x y z for each corner in the model; none when it shows none. */
  triangles(id: string): Float64Array {
    try {
      return this.s.faceTriangles(id);
    } catch {
      return new Float64Array(0);
    }
  }

  selection(): string[] {
    return [...this.app.selection()];
  }

  private ent(o: ObjectInfo): Ent {
    const doc = this.s.doc;
    const a = o.attrs;
    const by = o.byClass ?? [];
    const g = o.shape;
    let box = g?.bbox ?? o.bounds ?? null;
    // an arc's box is its drawn sweep's, not its whole circle's
    if (g?.kind === "arc" && g.center) box = arcBounds(g) ?? box;
    // a symbol instance has no box of its own: its definition's, placed and turned
    if (!box && o.kind === "symbol" && o.insertion) {
      const def = doc.symbolDefs().find((d) => d.index === o.symbol)?.bbox;
      if (def) {
        const m = turnAbout({ x: 0, y: 0 }, o.turned ?? 0);
        const xs: number[] = [];
        const ys: number[] = [];
        for (const [x, y] of [[def.x0, def.y0], [def.x1, def.y0], [def.x1, def.y1], [def.x0, def.y1]] as const) {
          xs.push(o.insertion.x + m.a * x + m.c * y);
          ys.push(o.insertion.y + m.b * x + m.d * y);
        }
        box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      }
    }
    const base = {
      id: o.id,
      typeName: o.typeName,
      space: o.layerId,
      parent: o.parentId,
      layer: o.className,
      name: o.name ?? "",
      pen: a && a.lineStyle !== 0 ? doc.color(a.penFore) : null,
      fill: a && a.fillPattern !== 0 ? doc.color(a.fillBack) : null,
      penByLayer: by.includes("penColor"),
      fillByLayer: by.includes("fill"),
      weight: (a?.lineWeight ?? 0) * MM_PER_MIL,
      lineStyle: a?.lineStyle ?? 2,
      bounds: box ? ([box.x0, box.y0, box.x1, box.y1] as const) : null,
    };
    if (o.typeName === "3d-polygon") {
      const cp = this.s.curvePoints(o.id);
      const z0 = this.elevation(o.layerId);
      return { ...base, kind: "poly3d", points: (cp?.points ?? []).map((p) => [p[0] ?? 0, p[1] ?? 0, (p[2] ?? 0) - z0] as const), closed: cp?.closed ?? false };
    }
    if (o.typeName === "3d-locus") return { ...base, kind: "point3d", at: box ? [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, 0] : [0, 0, 0] };
    if (o.kind === "symbol") {
      const def = doc.symbolDefs().find((d) => d.index === o.symbol);
      return { ...base, kind: "insert", block: def?.name ?? "", at: o.insertion ? v3(o.insertion) : [0, 0, 0], angle: o.turned ?? 0 };
    }
    if (SOLIDS.has(o.typeName)) return { ...base, kind: "solid" };
    if (o.kind === "group") return { ...base, kind: "group" };
    if (!g) return { ...base, kind: "other" };
    switch (g.kind) {
      case "line":
        return { ...base, kind: "line", a: v3(g.points[0] as Pt), b: v3(g.points[1] as Pt) };
      case "arc": {
        const rx = g.rx ?? 0;
        const ry = g.ry ?? rx;
        const sweep = g.sweepAngle ?? 360;
        const round = Math.abs(rx - ry) < 1e-6 * Math.max(1, rx);
        const whole = Math.abs(Math.abs(sweep) - 360) < 1e-9;
        const c = v3(g.center ?? { x: 0, y: 0 });
        if (!round) return { ...base, kind: "ellipse", center: c, radius: rx, radiusY: ry, start: g.startAngle ?? 0, sweep };
        return whole ? { ...base, kind: "circle", center: c, radius: rx } : { ...base, kind: "arc", center: c, radius: rx, start: g.startAngle ?? 0, sweep };
      }
      case "rect":
      case "polygon":
      case "polyline": {
        const sub = g.roundRect ? "roundrect" : g.kind;
        return { ...base, kind: "polyline", sub, points: g.points.map((p) => v3(p)), closed: g.kind === "rect" ? true : g.closed };
      }
      case "text":
        return { ...base, kind: "text", text: g.text ?? "", at: v3(g.anchor ?? { x: 0, y: 0 }), height: g.textSize ?? 0, angle: g.textAngle ?? 0, hAlign: g.hAlign ?? 1, vAlign: g.vAlign ?? 1 };
      case "locus":
        return { ...base, kind: "point", at: v3(g.points[0] ?? { x: 0, y: 0 }) };
      case "image":
        return { ...base, kind: "image" };
      default:
        return { ...base, kind: "other" };
    }
  }

  private elevation(space: string): number {
    return this.s.doc.layers().find((l) => l.id === space)?.elevation ?? 0;
  }

  // ---- changing ----------------------------------------------------------------------------------

  /** A class by name, made when the drawing hasn't it; its index. */
  ensureLayer(name: string): number {
    const found = this.layer(name);
    return found ? found.index : this.s.createClass(name);
  }

  setCurrentLayer(name: string): void {
    this.app.setActiveClass(this.ensureLayer(name));
  }

  /** Sets a class's pen colour ("#rrggbb"), line weight (mm) or whether it shows. */
  setLayer(name: string, change: { readonly pen?: string; readonly fill?: string | null; readonly weight?: number; readonly visible?: boolean; readonly rename?: string }): void {
    const index = this.ensureLayer(name);
    const attrs: Partial<Attributes> = {};
    if (change.pen !== undefined) {
      const [c] = this.s.addColors([change.pen]);
      attrs.penFore = c;
      attrs.lineStyle = 2;
    }
    if (change.fill !== undefined) {
      if (change.fill === null) attrs.fillPattern = 0;
      else {
        const [c] = this.s.addColors([change.fill]);
        attrs.fillPattern = 1;
        attrs.fillBack = c;
        attrs.fillFore = c;
      }
    }
    if (change.weight !== undefined) attrs.lineWeight = Math.round(change.weight / MM_PER_MIL);
    if (Object.keys(attrs).length) this.s.setClassAttributes(index, attrs);
    if (change.visible !== undefined) this.s.setClassVisibility(index, change.visible ? "visible" : "hidden");
    if (change.rename !== undefined) this.s.renameClass(index, change.rename);
  }

  private look(look: EntLook): { cls: number; attrs: Partial<Attributes> | undefined; by: ByClassGroup[] } {
    const cls = look.layer === undefined ? this.app.activeClass() : this.ensureLayer(look.layer);
    const attrs: Partial<Attributes> = { ...(this.app.drawAttrs() ?? {}) };
    const by: ByClassGroup[] = [];
    if (look.pen === "bylayer") by.push("penColor");
    else if (look.pen === null) attrs.lineStyle = 0;
    else if (look.pen !== undefined) {
      const [c] = this.s.addColors([look.pen]);
      attrs.penFore = c;
      if (!attrs.lineStyle) attrs.lineStyle = 2;
    }
    if (look.fill === "bylayer") by.push("fill");
    else if (look.fill === null) attrs.fillPattern = 0;
    else if (look.fill !== undefined) {
      const [c] = this.s.addColors([look.fill]);
      attrs.fillPattern = 1;
      attrs.fillBack = c;
      attrs.fillFore = c;
    }
    if (look.weight !== undefined) attrs.lineWeight = Math.round(look.weight / MM_PER_MIL);
    return { cls, attrs: Object.keys(attrs).length ? attrs : undefined, by };
  }

  /** Adds one object; its id. Throws with a plain reason when the drawing can't hold it. */
  add(e: NewEnt, look: EntLook = {}): string {
    const s = this.s;
    const space = look.space ?? this.activeSpace();
    const { cls, attrs, by } = this.look(look);
    const flat2d = (shape: NewShape): string => s.addObject(space, shape, cls, attrs);
    const poly3 = (points: readonly V3[], closed: boolean): string => {
      const id = s.add3DPolygons(space, [{ points: points.flatMap((p) => [p[0], p[1], p[2]]), closed }], cls);
      if (attrs) s.setAttributes([id], attrs);
      return id;
    };
    let id: string;
    switch (e.kind) {
      case "line":
        id = off(e.a[2]) || off(e.b[2]) ? poly3([e.a, e.b], false) : flat2d({ kind: "line", a: flat(e.a), b: flat(e.b) });
        break;
      case "circle":
      case "arc":
      case "ellipse": {
        const start = e.kind === "circle" ? 0 : (e.start ?? 0);
        const sweep = e.kind === "circle" ? 360 : (e.sweep ?? 360);
        const ry = e.kind === "ellipse" ? e.radiusY : e.radius;
        const turn = e.kind === "ellipse" ? (e.rotation ?? 0) : 0;
        if (off(e.center[2])) {
          // off the layer's plane: its outline as a 3D polygon
          const steps = Math.max(8, Math.ceil(Math.abs(sweep) / 7.5));
          const pts: V3[] = [];
          const whole = Math.abs(sweep) >= 360 - 1e-9;
          for (let i = 0; i < (whole ? steps : steps + 1); i++) {
            const t = rad(start + (sweep * i) / steps);
            const x = e.radius * Math.cos(t);
            const y = ry * Math.sin(t);
            const ct = Math.cos(rad(turn));
            const st = Math.sin(rad(turn));
            pts.push([e.center[0] + x * ct - y * st, e.center[1] + x * st + y * ct, e.center[2]]);
          }
          id = poly3(pts, whole);
          break;
        }
        id = flat2d({ kind: "arc", center: flat(e.center), radius: e.radius, ...(e.kind === "ellipse" ? { radiusY: ry } : {}), startAngle: start, sweepAngle: sweep });
        if (Math.abs(turn) > EPS) s.transformObjects([id], turnAbout(flat(e.center), turn));
        break;
      }
      case "polyline": {
        if (e.points.length < 2) throw new Error("a polyline needs two points");
        if (e.points.some((p) => off(p[2]))) {
          id = poly3(e.points, e.closed);
          break;
        }
        const bulged = (e.bulges ?? []).some((b) => Math.abs(b) > EPS);
        if (bulged) {
          const v = bulgedVertices(e.points, e.bulges ?? [], e.closed);
          id = flat2d({ kind: "polyline", points: v.points, closed: e.closed, vertices: v.vertices });
        } else if (e.points.length === 2) id = flat2d({ kind: "line", a: flat(e.points[0] as V3), b: flat(e.points[1] as V3) });
        else id = flat2d({ kind: "polygon", points: e.points.map(flat), closed: e.closed });
        break;
      }
      case "poly3d":
        if (e.points.length < 2) throw new Error("a 3D polygon needs two points");
        id = poly3(e.points, e.closed);
        break;
      case "text":
        id = flat2d({ kind: "text", at: flat(e.at), text: e.text, height: e.height, hAlign: e.hAlign, vAlign: e.vAlign, angle: e.angle });
        break;
      case "point":
        if (off(e.at[2])) {
          const [made] = s.add3DLoci(space, [[e.at[0], e.at[1], e.at[2]]], cls, false);
          if (!made) throw new Error("the point wasn't made");
          id = made;
        } else id = flat2d({ kind: "locus", at: flat(e.at) });
        break;
      case "insert": {
        const key = e.block.toLowerCase();
        const def = s.doc.symbolDefs().find((d) => d.name.toLowerCase() === key);
        if (!def) throw new Error(`the drawing has no symbol named ${e.block}`);
        id = s.insertSymbol(space, def.index, flat(e.at), cls);
        if (Math.abs(e.angle ?? 0) > EPS) s.transformObjects([id], turnAbout(flat(e.at), e.angle ?? 0));
        break;
      }
      case "mesh": {
        const [made] = s.addMeshes(space, [e.faces], cls, attrs, [look.name]);
        if (!made) throw new Error("the faces made no mesh");
        id = made;
        break;
      }
    }
    if (by.length) s.setAttributesByClass([id], by, true);
    if (look.name && e.kind !== "mesh") this.nameObject(id, look.name);
    return id;
  }

  /**
   * Names an object. A drawing's names are one list (objects, classes, layers and resources share it),
   * and the programs plug-ins come from let a group and a layer have the same name, so a name that is
   * taken becomes "name 2", "name 3"… as the editor's own imports name things. The name it got.
   */
  nameObject(id: string, name: string): string {
    for (let n = 1; n <= 200; n++) {
      const tried = n === 1 ? name : `${name} ${n}`;
      try {
        this.s.setObjectName(id, tried);
        return tried;
      } catch (err) {
        if (!(err instanceof Error) || !/already used/i.test(err.message)) throw err;
      }
    }
    throw new Error(`"${name}" is already used in this document`);
  }

  erase(ids: readonly string[]): void {
    const live = ids.filter((id) => this.s.doc.object(id));
    if (live.length) this.s.deleteObjects(live);
  }

  move(ids: readonly string[], dx: number, dy: number, dz = 0): void {
    if (!ids.length) return;
    if (Math.abs(dz) > EPS) {
      if (!this.s.moveObjects3D([...ids], dx, dy, dz)) throw new Error("those objects can't be moved off their layer");
    } else this.s.moveObjects([...ids], dx, dy);
  }

  /** Turns, scales, mirrors or shears objects in plan. */
  transform(ids: readonly string[], m: Affine): void {
    if (ids.length) this.s.transformObjects([...ids], m);
  }

  /** Copies of the objects, moved by dx dy; their ids in the same order. */
  copy(ids: readonly string[], dx = 0, dy = 0): string[] {
    return ids.length ? this.s.duplicateObjects([...ids], dx, dy) : [];
  }

  /** Sets an object's class, colours, weight or name. */
  setLook(ids: readonly string[], look: EntLook): void {
    if (!ids.length) return;
    const s = this.s;
    const list = [...ids];
    if (look.layer !== undefined) s.setObjectClass(list, this.ensureLayer(look.layer));
    const attrs: Partial<Attributes> = {};
    for (const key of ["pen", "fill"] as const) {
      const v = look[key];
      if (v === undefined) continue;
      const group: ByClassGroup = key === "pen" ? "penColor" : "fill";
      s.setAttributesByClass(list, group, v === "bylayer");
      if (v === "bylayer") continue;
      if (v === null) {
        if (key === "pen") attrs.lineStyle = 0;
        else attrs.fillPattern = 0;
        continue;
      }
      const [c] = s.addColors([v]);
      if (key === "pen") {
        attrs.penFore = c;
        attrs.lineStyle = 2;
      } else {
        attrs.fillPattern = 1;
        attrs.fillBack = c;
        attrs.fillFore = c;
      }
    }
    if (look.weight !== undefined) attrs.lineWeight = Math.round(look.weight / MM_PER_MIL);
    if (Object.keys(attrs).length) s.setAttributes(list, attrs);
    if (look.name !== undefined) for (const id of list) this.nameObject(id, look.name);
  }

  /**
   * Gives an object new geometry, keeping its id where Rodeo can reshape it in place (the 2D kinds);
   * otherwise it is drawn again with the same look. The id it has afterwards.
   */
  reshape(id: string, e: NewEnt): string {
    const now = this.get(id);
    if (!now) throw new Error("that object is gone");
    const s = this.s;
    const twoD = (p: V3): boolean => !off(p[2]);
    if (now.kind === "line" && e.kind === "line" && twoD(e.a) && twoD(e.b)) {
      s.setGeometry(id, { kind: "line", a: flat(e.a), b: flat(e.b) });
      return id;
    }
    if ((now.kind === "circle" || now.kind === "arc") && (e.kind === "circle" || e.kind === "arc") && twoD(e.center)) {
      s.setGeometry(id, { kind: "arc", center: flat(e.center), radius: e.radius, startAngle: e.kind === "arc" ? e.start : 0, sweepAngle: e.kind === "arc" ? e.sweep : 360 });
      return id;
    }
    if (now.kind === "text" && e.kind === "text") {
      if (e.text !== now.text) s.setText(id, e.text);
      const at = now.at ?? [0, 0, 0];
      if (Math.abs(e.at[0] - at[0]) > EPS || Math.abs(e.at[1] - at[1]) > EPS) s.moveObjects([id], e.at[0] - at[0], e.at[1] - at[1]);
      if (Math.abs((e.angle ?? 0) - (now.angle ?? 0)) > EPS) s.transformObjects([id], turnAbout(flat(e.at), (e.angle ?? 0) - (now.angle ?? 0)));
      return id;
    }
    if (now.kind === "polyline" && now.sub === "polygon" && e.kind === "polyline" && e.points.every(twoD) && !(e.bulges ?? []).some((b) => Math.abs(b) > EPS) && e.points.length > 2) {
      s.setGeometry(id, { kind: "polygon", points: e.points.map(flat), closed: e.closed });
      return id;
    }
    if (now.kind === "point" && e.kind === "point" && twoD(e.at)) {
      s.setGeometry(id, { kind: "locus", at: flat(e.at) });
      return id;
    }
    if (now.kind === "insert" && e.kind === "insert" && e.block.toLowerCase() === (now.block ?? "").toLowerCase()) {
      const at = now.at ?? [0, 0, 0];
      s.moveObjects([id], e.at[0] - at[0], e.at[1] - at[1]);
      const turn = (e.angle ?? 0) - (now.angle ?? 0);
      if (Math.abs(turn) > EPS) s.transformObjects([id], turnAbout(flat(e.at), turn));
      return id;
    }
    const made = this.add(e, { layer: now.layer, space: now.space, pen: now.penByLayer ? "bylayer" : now.pen, fill: now.fillByLayer ? "bylayer" : now.fill, weight: now.weight, name: now.name || undefined });
    s.deleteObjects([id]);
    return made;
  }

  group(ids: readonly string[]): string {
    return this.s.groupObjects([...ids]);
  }

  ungroup(ids: readonly string[]): string[] {
    return this.s.ungroupObjects([...ids]);
  }

  /** Makes a symbol definition of the objects (an instance takes their place); the instance's id. */
  makeBlock(ids: readonly string[], name: string, base?: V3): string {
    return this.s.createSymbol([...ids], name, base ? flat(base) : undefined);
  }

  /** Extrudes closed 2D shapes by `height` mm; the extrudes' ids. */
  extrude(ids: readonly string[], height: number): string[] {
    return this.s.extrudeObjects([...ids], height);
  }

  select(ids: readonly string[]): void {
    this.app.select(ids.filter((id) => this.s.doc.object(id)));
  }

  // ---- undo ----------------------------------------------------------------------------------------

  /** A mark for endUndo: everything changed between the two is one undo step. */
  beginUndo(): number {
    return this.s.undoDepth;
  }

  endUndo(mark: number): void {
    this.s.joinSince(mark);
  }

  /** Runs `fn` as one undo step; when it throws, the drawing is as it was. */
  batch<T>(fn: () => T): T {
    return this.s.batch(fn);
  }
}
