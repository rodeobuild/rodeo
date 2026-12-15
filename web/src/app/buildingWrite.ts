// A building model (packages/vwx/src/building.ts) written into a drawing, as one change: a story per storey,
// each with a design layer at its elevation, a class per category, a record format per property set,
// walls as Rodeo's walls with the openings of their doors and windows cut through them, floors as
// extrudes of their outlines (a storey's in a few changes), and every other element as a mesh (a
// group of meshes when it has several colours) in its exact colours, each element carrying its
// properties as records; a body that is only its element's box is drawn see-through. A door or
// window is drawn by its own body, standing in its wall's opening: Rodeo sets no door or window
// object in a wall it makes. No DOM here, so the checks and the import's worker (revitImport.ts)
// run it.

import { type Attributes, type EditSession, type FieldKind, MAX_FIELD_NAME, type MeshElement, type NewShape, type PlainWallSpec, type Pt, type RecordFieldSpec, type RecordValue } from "@rodeo.build/vwx";
import { drawOrderOf } from "@rodeo.build/vwx/drawOrder";
import { faceMaterial, type Body, type BuildingModel, type DrawnGradient, type Material, type Placement, type Property, type PropertySets, type Rgb, type Slab } from "@rodeo.build/vwx/building";
import { joinHoles } from "./joinHoles.ts";
import { addSpace } from "./space/make.ts";
import { F } from "@rodeo.build/vwx/space";

export interface BuildingWritten {
  /** the design layer of each storey */
  layers: string[];
  walls: number;
  slabs: number;
  openings: number;
  objects: number;
  /** symbols made of elements of one type, each placed for every one of them */
  symbols: number;
  /** 2D objects */
  drawing: number;
  /** rooms, each a Space object */
  rooms: number;
  /** what couldn't be made, by kind (plural), with how many */
  failed: Record<string, number>;
}

/**
 * A field's kind for a property's. Rodeo makes new number fields only as plain numbers or lengths,
 * so areas, volumes and angles are numbers, their unit in the field's name (see `fieldValue`).
 */
const FIELD_KIND: Readonly<Record<Property["kind"], FieldKind>> = {
  text: "text",
  integer: "integer",
  number: "number",
  boolean: "boolean",
  length: "dimension",
  area: "number",
  volume: "number",
  angle: "number",
};

/** Writes `model` into the drawing `s` is editing; `progress` hears each step. */
export function writeBuilding(s: EditSession, model: BuildingModel, progress?: (step: string) => void): BuildingWritten {
  const failed: Record<string, number> = {};
  const fail = (kind: string): void => {
    failed[kind] = (failed[kind] ?? 0) + 1;
  };
  return s.batch(() => {
    progress?.("Making the levels");
    const colorOf = exactColors(s, model);
    const scale = s.doc.layers().find((l) => l.kind === "design")?.scale ?? 100;
    const first = s.doc.layers().find((l) => l.kind === "design" && s.doc.objects(l.id).length === 0);
    const storeys = model.storeys.length ? model.storeys : [{ name: "Level 1", elevation: 0 }];
    const layers = storeys.map((st, i) => {
      const story = named(st.name, (n) => s.createStory(n, String(i + 1), st.elevation));
      const id = i === 0 && first ? first.id : named(`${st.name} Model`, (n) => s.createLayer(n, "design", scale));
      if (id === first?.id) named(`${st.name} Model`, (n) => s.renameLayer(id, n));
      s.setLayerStory(id, story);
      s.setLayerElevation(id, st.elevation);
      return id;
    });
    const elevation = (storey: number): number => storeys[storey]?.elevation ?? 0;
    const layerOf = (storey: number): string => layers[storey] ?? layers[0];

    const classes = model.categories.map((c) => {
      const index = named(c.name, (n) => s.createClass(n));
      if (c.color) {
        const k = colorOf(c.color);
        s.setClassAttributes(index, { fillPattern: 1, fillFore: k, fillBack: k });
      }
      if (c.hidden) s.setClassVisibility(index, "hidden");
      return index;
    });
    const classOf = (category: number): number | undefined => classes[category];

    // a texture for each material that shows a picture, made when something first shows it
    const textureIndexes = new Map<number, number | null>();
    const textureOf = (material: number | undefined): number | undefined => {
      const m = material === undefined ? undefined : model.materials[material];
      const image = m?.texture ? model.textures?.[m.texture.image] : undefined;
      if (!m?.texture || !image) return undefined;
      if (!textureIndexes.has(material!)) {
        try {
          textureIndexes.set(material!, named(m.name, (n) => s.addImageTexture(n, { ...image, size: m.texture!.width })));
        } catch {
          textureIndexes.set(material!, null);
          fail("textures");
        }
      }
      return textureIndexes.get(material!) ?? undefined;
    };
    // walls and floors that show a picture, by texture, each texture laid on them in one change
    const textured = new Map<number, string[]>();
    const showTexture = (id: string, material: number | undefined): void => {
      const t = textureOf(material);
      if (t !== undefined && id) (textured.get(t) ?? textured.set(t, []).get(t)!).push(id);
    };
    const layTextures = (): void => {
      for (const [texture, ids] of textured)
        try {
          s.setObjectsTexture(ids, OVERALL, { texture });
        } catch {
          fail("textures");
        }
      textured.clear();
    };

    // a record format per property set, its fields every property any element gives it
    const elements = [...model.walls, ...model.slabs, ...model.openings, ...model.objects, ...(model.rooms ?? [])];
    const { carry, attach } = propertyRecords(s, elements.map((e) => e.properties), model.units === "ftin");

    progress?.("Making the walls");
    // each wall's openings: a hole in its elevation, along its line from its start and up from its
    // foot, for each of its doors and windows and each its file cuts out of it
    const holes = new Map<number, Pt[][]>();
    model.walls.forEach((w, k) => w.cutOuts?.length && holes.set(k, [...w.cutOuts]));
    for (const o of model.openings) {
      const w = o.wall !== undefined ? model.walls[o.wall] : undefined;
      if (!w) continue;
      const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
      if (!(len > 0 && o.width > 0 && o.height > 0)) continue;
      const along = ((o.at.x - w.start.x) * (w.end.x - w.start.x) + (o.at.y - w.start.y) * (w.end.y - w.start.y)) / len;
      const [x0, x1, y0, y1] = [along - o.width / 2, along + o.width / 2, o.sill - w.bottom, o.sill - w.bottom + o.height];
      (holes.get(o.wall!) ?? holes.set(o.wall!, []).get(o.wall!)!).push([
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ]);
    }
    // a storey's walls in one change
    const wallsOn = new Map<number, number[]>();
    model.walls.forEach((w, k) => (wallsOn.get(w.storey) ?? wallsOn.set(w.storey, []).get(w.storey)!).push(k));
    let walls = 0;
    for (const [storey, list] of wallsOn) {
      const at = elevation(storey);
      const specs: PlainWallSpec[] = list.map((k) => {
        const w = model.walls[k];
        return { start: w.start, end: w.end, thickness: w.thickness, bottom: w.bottom - at, top: w.bottom - at + w.height, classIndex: classOf(w.category), openings: holes.get(k) };
      });
      const make = (some: PlainWallSpec[]): string[] => {
        try {
          return s.addPlainWalls(layerOf(storey), some);
        } catch {
          // one wall it can't make: the rest one at a time, so only that one is lost
          return some.map((spec) => {
            try {
              return s.addPlainWalls(layerOf(storey), [spec])[0];
            } catch {
              return "";
            }
          });
        }
      };
      const ids = make(specs);
      // a wall its openings leave nothing of (one that only holds a door or window its own size)
      // stands uncut, as it did before walls were cut, rather than be lost with its records
      const whole = ids.flatMap((id, j) => (!id && specs[j].openings?.length ? [j] : []));
      if (whole.length) make(whole.map((j) => ({ ...specs[j], openings: undefined }))).forEach((id, k) => (ids[whole[k]] = id));
      ids.forEach((id, j) => {
        if (!id) return fail("walls");
        carry(id, model.walls[list[j]].properties);
        showTexture(id, faceMaterial(model.walls[list[j]]));
        walls++;
      });
    }
    layTextures();

    progress?.("Making the floors");
    let slabs = 0;
    const oneFloor = (f: Slab): void => {
      try {
        const outline = s.addObject(layerOf(f.storey), { kind: "polygon", points: slabRing(f), closed: true }, classOf(f.category));
        const [id] = s.extrudeObjects([outline], f.thickness);
        s.moveObjects3D([id], 0, 0, f.bottom - elevation(f.storey));
        carry(id, f.properties);
        showTexture(id, faceMaterial(f));
        slabs++;
      } catch {
        fail("floors");
      }
    };
    // a storey's floors of one category in a few changes (a change rebuilds the drawing): their
    // outlines at once, an extrude per thickness, a move per foot. A group that doesn't come out one
    // for one is taken away again and made a floor at a time.
    const floorGroups = new Map<string, Slab[]>();
    for (const f of model.slabs) {
      const key = `${f.storey}/${f.category}`;
      (floorGroups.get(key) ?? floorGroups.set(key, []).get(key)!).push(f);
    }
    for (const group of floorGroups.values()) {
      const { storey, category } = group[0];
      const made: string[] = [];
      let outlines: string[] = [];
      try {
        outlines = s.addObjects(
          layerOf(storey),
          group.map((f) => ({ kind: "polygon", points: slabRing(f), closed: true })),
          classOf(category),
        );
        if (outlines.length !== group.length) throw new Error("not an outline per floor");
        const solids: string[] = [];
        const byThickness = new Map<number, number[]>();
        group.forEach((f, k) => (byThickness.get(f.thickness) ?? byThickness.set(f.thickness, []).get(f.thickness)!).push(k));
        for (const [thickness, ks] of byThickness) {
          // extrudeObjects keeps the order it is given and skips what it can't extrude
          const ids = s.extrudeObjects(
            ks.map((k) => outlines[k]),
            thickness,
          );
          made.push(...ids);
          if (ids.length !== ks.length) throw new Error("not an extrude per outline");
          ks.forEach((k, j) => (solids[k] = ids[j]));
        }
        const byFoot = new Map<number, string[]>();
        group.forEach((f, k) => {
          const dz = f.bottom - elevation(storey);
          (byFoot.get(dz) ?? byFoot.set(dz, []).get(dz)!).push(solids[k]);
        });
        for (const [dz, ids] of byFoot) if (dz) s.moveObjects3D(ids, 0, 0, dz);
        group.forEach((f, k) => {
          carry(solids[k], f.properties);
          showTexture(solids[k], faceMaterial(f));
        });
        slabs += group.length;
      } catch {
        // the extrudes first (an extruded outline went inside its extrude), then any outline left
        for (const id of [...made, ...outlines])
          try {
            s.deleteObjects([id]);
          } catch {
            // already gone with its extrude
          }
        group.forEach(oneFloor);
      }
    }

    layTextures();

    progress?.("Making the other elements");
    type Item = (BuildingModel["openings"][number] | BuildingModel["objects"][number]) & { opening: boolean };
    // an opening with no body (an empty one) is only its hole in the wall
    const items: Item[] = [...model.openings.filter((o) => o.bodies.some((b) => b.faces.length)).map((o) => ({ ...o, opening: true })), ...model.objects.map((o) => ({ ...o, opening: false }))];
    const partsOf = (bodies: readonly Body[]) => {
      // a body in a material with a picture shows it, laid on each face from the plane it faces most
      const textures = bodies.map((b) => (b.box ? undefined : textureOf(b.material)));
      return {
        parts: bodies.map((b) => b.faces),
        attrs: bodies.map((b) => (b.color ? { ...solid(colorOf(b.color), b.box), ...(b.opacity !== undefined && !b.box ? { fillOpacity: b.opacity } : {}) } : b.box ? { fillOpacity: SEE_THROUGH } : b.opacity !== undefined ? { fillOpacity: b.opacity } : undefined)),
        ...(textures.some((t) => t !== undefined) ? { textures, uvs: bodies.map((b, k) => (textures[k] === undefined ? undefined : b.faces.map((f) => boxUvs(f, model.materials[b.material!].texture!)))) } : {}),
      };
    };
    // elements of one type whose bodies are alike in their own frames: a symbol for two or more. A
    // reader doesn't always know how an instance is turned, that it is flipped, or quite where its
    // origin is, and cuts each one's faces into triangles its own way: so elements are compared by
    // their corners and areas, from the corner of their box, each also tried a quarter turn round,
    // square to its wall, and mirrored.
    const placed = new Map<Item, { symbol: number; frame: Frame }>();
    let symbols = 0;
    type Variant = { bodies: Body[]; shape: string; areas: number[]; corners: number[][]; members: { item: Item; frame: Frame }[] };
    const kinds = new Map<string, Variant[]>();
    for (const item of items) {
      if (!item.typeKey || !item.placement || !item.bodies.length || item.bodies.some((b) => b.box || !b.faces.length)) continue;
      const variants = kinds.get(item.typeKey) ?? kinds.set(item.typeKey, []).get(item.typeKey)!;
      const shape = shapeOf(item.bodies);
      const areas = item.bodies.map(areaOf);
      const own: Frame = { ...item.placement, mirror: false };
      const w = item.opening && "wall" in item && item.wall !== undefined ? model.walls[item.wall] : undefined;
      const square = w ? Math.atan2(w.end.y - w.start.y, w.end.x - w.start.x) : undefined;
      const like = variants.filter((v) => v.shape === shape && v.areas.every((x, k) => Math.abs(x - areas[k]) <= ALIKE * Math.sqrt(x) + 1));
      let found = false;
      // the element's own frame is the first one framesOf gives: its corners are worked out once
      let ownCorners: ReturnType<typeof cornersOf> | null = null;
      if (like.length)
        for (const turned of framesOf(own, square)) {
          const got = !turned.mirror && turned.turn === own.turn ? (ownCorners ??= cornersOf(item.bodies, own)) : cornersOf(item.bodies, turned);
          const { frame, corners } = got;
          const same = like.find((v) => alikeCorners(v.corners, corners));
          if (same) {
            same.members.push({ item, frame });
            found = true;
            break;
          }
        }
      if (!found) {
        const { frame, corners } = ownCorners ?? cornersOf(item.bodies, own);
        variants.push({ bodies: ownBodies(item.bodies, frame), shape, areas, corners, members: [{ item, frame }] });
      }
    }
    const repeated = [...kinds].flatMap(([key, variants]) => variants.filter((v) => v.members.length > 1).map((v) => ({ key, ...v })));
    if (repeated.length) {
      try {
        const indexes = s.addMeshSymbols(repeated.map((v) => ({ name: v.key, ...partsOf(v.bodies), classIndex: classOf(v.members[0].item.category) })));
        repeated.forEach((v, k) => v.members.forEach(({ item, frame }) => placed.set(item, { symbol: indexes[k], frame })));
        symbols = indexes.length;
      } catch {
        // each made as its own meshes instead
      }
    }
    // a storey's elements in one change (a change rebuilds the drawing, so a big model takes few)
    const byStorey = new Map<number, Item[]>();
    let openings = 0;
    let objects = 0;
    // an element drawn only by its edges: its 3D polygons, each element in one group
    const wire = new Set(items.filter((item) => !item.opening && !item.bodies.some((b) => b.faces.length) && "lines" in item && item.lines?.length));
    for (const item of wire) {
      const dz = elevation(item.storey);
      try {
        const lines = ("lines" in item && item.lines) || [];
        const made = s.addMeshModel(layerOf(item.storey), { symbols: [], top: { lines: lines.map((l) => ({ points: l.points.map((v, i) => (i % 3 === 2 ? v - dz : v)), closed: l.closed })) } }, classOf(item.category));
        carry(made.id, item.properties);
        objects++;
      } catch {
        fail("other elements");
      }
    }
    for (const item of items) if (!wire.has(item)) (byStorey.get(item.storey) ?? byStorey.set(item.storey, []).get(item.storey)!).push(item);
    for (const [storey, list] of byStorey) {
      const dz = elevation(storey);
      const elements = list.map((item): MeshElement => {
        const instance = placed.get(item);
        const classIndex = classOf(item.category);
        if (instance) {
          const { at, turn, mirror } = instance.frame;
          const [c, n, m] = [Math.cos(turn), Math.sin(turn), mirror ? -1 : 1];
          // its own x axis (backwards when it is mirrored), y and z, then where its origin lies
          return { symbol: instance.symbol, matrix: [m * c, m * n, 0, -n, c, 0, 0, 0, 1, at.x, at.y, at.z - dz], classIndex };
        }
        const bodies = item.bodies.filter((b) => b.faces.length);
        const { parts, ...rest } = partsOf(bodies);
        // a storey at zero leaves every height as it is (v - 0 is v to the bit), so its faces are used as they are, not copied
        return { parts: dz === 0 ? parts : parts.map((faces) => faces.map((f) => f.map((v, i) => (i % 3 === 2 ? v - dz : v)))), ...rest, classIndex };
      });
      let ids: string[];
      try {
        ids = s.addMeshElements(layerOf(storey), elements);
      } catch {
        ids = list.map(() => "");
      }
      ids.forEach((id, k) => {
        const item = list[k];
        if (!id) return fail(item.opening ? "doors or windows" : "other elements");
        carry(id, item.properties);
        if (item.opening) openings++;
        else objects++;
      });
    }

    progress?.("Drawing the plans");
    let drawing = 0;
    type Sheet = { storey: number; category: number; shapes: NewShape[]; attrs: (Partial<Attributes> | undefined)[] };
    const sheets = new Map<string, Sheet>();
    const gradients = new Map<string, number>();
    // a drafting item of an Archicad model has its drawing order (packages/vwx/src/drawOrder.ts): consecutive items of one
    // storey, category and level share a sheet (a run), so the model's stacking is kept; other items are sheeted by
    // storey and category as before, and a sheet of a run is made where the run starts
    let run: { storey: number; category: number; level: number; sheet: Sheet } | null = null;
    let runs = 0;
    for (const d of model.drawing) {
      if (d.gradient) {
        // a gradient fill: its own object, filled with the gradient and laid as its file lays it
        if (addGradientFilled(s, gradients, layerOf(d.storey), d.shape, classOf(d.category), d.attrs, d.gradient)) drawing++;
        else fail("2D objects");
        run = null;
        continue;
      }
      const order = drawOrderOf(d);
      let sheet: Sheet;
      if (order) {
        if (!run || run.storey !== d.storey || run.category !== d.category || run.level !== order[0]) {
          const made: Sheet = { storey: d.storey, category: d.category, shapes: [], attrs: [] };
          sheets.set(`run ${runs++}`, made);
          run = { storey: d.storey, category: d.category, level: order[0], sheet: made };
        }
        sheet = run.sheet;
      } else {
        run = null;
        const key = `${d.storey}/${d.category}`;
        sheet = sheets.get(key) ?? sheets.set(key, { storey: d.storey, category: d.category, shapes: [], attrs: [] }).get(key)!;
      }
      sheet.shapes.push(d.shape);
      sheet.attrs.push(d.attrs);
    }
    // every sheet in one change (a change rebuilds the drawing: Grow drew 337); should one fail, each on its own as before
    let together: string[][] | null = null;
    try {
      together = s.addObjectGroups([...sheets.values()].map(({ storey, category, shapes, attrs }) => ({ layerId: layerOf(storey), shapes, classIndex: classOf(category), attrs })));
    } catch {
      together = null;
    }
    if (together) for (const ids of together) drawing += ids.length;
    else for (const { storey, category, shapes, attrs } of sheets.values()) {
      try {
        drawing += s.addObjects(layerOf(storey), shapes, classOf(category), attrs).length;
      } catch {
        // one shape it can't make: the rest one at a time, so only that one is lost
        shapes.forEach((shape, k) => {
          try {
            s.addObject(layerOf(storey), shape, classOf(category), attrs[k]);
            drawing++;
          } catch {
            fail("2D objects");
          }
        });
      }
    }

    // a room is a Space object on its storey's layer, its outline its boundary; its volume is off, as a
    // room's would hide the model in 3D; its label is its name and number, with no fill
    progress?.("Making the rooms");
    let rooms = 0;
    for (const r of model.rooms ?? []) {
      try {
        const values: Record<string, RecordValue> = { [F.name]: r.name, [F.show3d]: false, [F.showLabel]: true, [F.autoBoundary]: false };
        // a room with no number is left unnumbered (the format's default is "1")
        values[F.number] = r.number;
        if (r.height > 0) values[F.height] = r.height;
        for (const [field, names] of ROOM_TEXTS) {
          const text = roomText(r.properties, names);
          if (text === undefined) continue;
          for (const f of field) values[f] = text;
        }
        const id = addSpace(s, { ring: r.outline, layerId: layerOf(r.storey), classIndex: classOf(r.category), values, attrs: { fillPattern: 0 } });
        carry(id, r.properties);
        rooms++;
      } catch {
        fail("rooms");
      }
    }

    progress?.("Attaching the parameters");
    attach();
    return { layers, walls, slabs, openings, objects, symbols, drawing, rooms, failed };
  });
}

/** Revit's room parameters that Vectorworks' Space parameters take as they are, and the Space fields each goes to. */
const ROOM_TEXTS: readonly [readonly string[], readonly string[]][] = [
  [[F.department], ["Department"]],
  [[F.occupancy], ["Occupancy"]],
  [[F.floorFinish], ["Floor Finish"]],
  [[F.baseFinish], ["Base Finish"]],
  [[F.northFinish, F.eastFinish, F.southFinish, F.westFinish], ["Wall Finish"]],
  [[F.ceilingFinish], ["Ceiling Finish"]],
];

/** The first non-empty text of a room's parameters under one of `names`, in any of its property sets. */
/**
 * A slab's outline as the one ring it is written as: its holes (a shaft, a stair opening) joined in by bridges walked
 * there and back (joinHoles, as Clip Surface makes a shape with holes), so the extrude it makes is open through each.
 */
function slabRing(f: Slab): Pt[] {
  const holes = (f.holes ?? []).filter((h) => h.length >= 3);
  if (!holes.length) return f.outline;
  // each hole runs the other way round from the outline, so the joined ring is simple and its fill leaves the holes open
  const turn = Math.sign(signedArea(f.outline));
  return joinHoles(
    f.outline,
    holes.map((h) => (Math.sign(signedArea(h)) === turn ? [...h].reverse() : h)),
  );
}

/** Twice the signed area of a ring: positive anticlockwise (y up). */
function signedArea(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a;
}

function roomText(sets: PropertySets, names: readonly string[]): string | undefined {
  for (const props of Object.values(sets))
    for (const p of props) if (names.includes(p.name) && p.kind === "text" && typeof p.value === "string" && p.value.trim()) return p.value.trim();
  return undefined;
}

/** Where an element's own frame lies: its origin and turn, and whether its own x runs backwards (a flipped door). */
type Frame = Placement & { mirror: boolean };

/** The frames an element might stand in: its own first, then a quarter turn round from it and square to its wall, each also mirrored. */
function* framesOf(own: Frame, square: number | undefined): Generator<Frame> {
  const turns = [own.turn];
  for (const from of square === undefined ? [own.turn] : [own.turn, square])
    for (let k = 0; k < 4; k++) {
      const t = from + (k * Math.PI) / 2;
      if (!turns.some((u) => Math.abs(Math.atan2(Math.sin(t - u), Math.cos(t - u))) < 1e-6)) turns.push(t);
    }
  for (const mirror of [false, true]) for (const turn of turns) yield { at: own.at, turn, mirror };
}

/** Bodies in an element's own frame: placed at its origin, turned back by its turn, and mirrored back when it is. */
function ownBodies(bodies: readonly Body[], { at, turn, mirror }: Frame): Body[] {
  const [c, n, m] = [Math.cos(turn), Math.sin(turn), mirror ? -1 : 1];
  return bodies.map((b) => ({
    ...b,
    faces: b.faces.map((f) => {
      const out = new Array<number>(f.length);
      for (let k = 0; k + 2 < f.length; k += 3) {
        const [dx, dy] = [f[k] - at.x, f[k + 1] - at.y];
        out[k] = m * (dx * c + dy * n);
        out[k + 1] = dy * c - dx * n;
        out[k + 2] = f[k + 2] - at.z;
      }
      return out;
    }),
  }));
}

/** Bodies' faces counted, and their colours and materials: those alike share it. */
function shapeOf(bodies: readonly Body[]): string {
  return bodies.map((b) => `${b.faces.length}${b.color ? `#${b.color.r},${b.color.g},${b.color.b}` : ""}${b.opacity !== undefined ? `@${b.opacity}` : ""}${b.material !== undefined ? `~${b.material}` : ""}`).join("|");
}

/** whole-object texture part (setObjectTexture) */
const OVERALL = 3;

/**
 * A face's place on its material's picture, (u, v) at each corner as fractions of one copy of it:
 * the face's corners on the plane it faces most (plan for a level face, else the upright plane
 * across x or y), turned by the texture's rotation and divided by its size.
 */
export function boxUvs(face: readonly number[], texture: NonNullable<Material["texture"]>): number[] {
  let [nx, ny, nz] = [0, 0, 0];
  for (let k = 0; k + 2 < face.length; k += 3) {
    const j = (k + 3) % face.length;
    nx += (face[k + 1] - face[j + 1]) * (face[k + 2] + face[j + 2]);
    ny += (face[k + 2] - face[j + 2]) * (face[k] + face[j]);
    nz += (face[k] - face[j]) * (face[k + 1] + face[j + 1]);
  }
  const [ax, ay, az] = [Math.abs(nx), Math.abs(ny), Math.abs(nz)];
  const turn = (texture.rotation * Math.PI) / 180;
  const [c, n] = [Math.cos(turn), Math.sin(turn)];
  const out: number[] = [];
  for (let k = 0; k + 2 < face.length; k += 3) {
    const [x, y, z] = [face[k], face[k + 1], face[k + 2]];
    // along and up the plane, read the right way round from the side the face looks out of
    const [a, b] = az >= ax && az >= ay ? [x, y] : ax >= ay ? [nx >= 0 ? y : -y, z] : [ny >= 0 ? -x : x, z];
    out.push((a * c + b * n) / texture.width, (b * c - a * n) / texture.height);
  }
  return out;
}

/** A body's area (mm²): its faces' summed, each by its corners (Newell's). */
function areaOf(body: Body): number {
  let sum = 0;
  for (const f of body.faces) {
    let [x, y, z] = [0, 0, 0];
    for (let k = 0; k + 2 < f.length; k += 3) {
      const j = (k + 3) % f.length;
      x += (f[k + 1] - f[j + 1]) * (f[k + 2] + f[j + 2]);
      y += (f[k + 2] - f[j + 2]) * (f[k] + f[j]);
      z += (f[k] - f[j]) * (f[k + 1] + f[j + 1]);
    }
    sum += Math.hypot(x, y, z) / 2;
  }
  return sum;
}

/** How far apart two elements' corners may lie and the elements still be one symbol (mm): readers' geometry is often single precision. */
const ALIKE = 1;

/**
 * Each body's corners in `frame`, unrepeated and in order, from the corner of the element's box,
 * and the frame moved there: what elements alike share however their faces are cut.
 */
function cornersOf(bodies: readonly Body[], frame: Frame): { frame: Frame; corners: number[][] } {
  const { at, turn, mirror } = frame;
  const [c, n, m] = [Math.cos(turn), Math.sin(turn), mirror ? -1 : 1];
  // the box's least corner, each axis by Math.min over every point (as it was, a number per axis)
  let [lo0, lo1, lo2] = [Infinity, Infinity, Infinity];
  const own: number[][] = [];
  for (const b of bodies) {
    const out: number[] = [];
    for (const f of b.faces)
      for (let k = 0; k + 2 < f.length; k += 3) {
        const dx = f[k] - at.x;
        const dy = f[k + 1] - at.y;
        const x = m * (dx * c + dy * n);
        const y = dy * c - dx * n;
        const z = f[k + 2] - at.z;
        lo0 = Math.min(lo0, x);
        lo1 = Math.min(lo1, y);
        lo2 = Math.min(lo2, z);
        out.push(x, y, z);
      }
    own.push(out);
  }
  const corners: number[][] = [];
  for (const pts of own) {
    // unique by the rounded corner (a later point with the same rounding replaces the value, the first keeps its place)
    const slot = new Map<number | string, number>();
    const vals: number[] = [];
    for (let k = 0; k < pts.length; k += 3) {
      const x = pts[k] - lo0;
      const y = pts[k + 1] - lo1;
      const z = pts[k + 2] - lo2;
      const key = roundedKey(Math.round(x), Math.round(y), Math.round(z));
      const i = slot.get(key);
      if (i === undefined) {
        slot.set(key, vals.length);
        vals.push(x, y, z);
      } else {
        vals[i] = x;
        vals[i + 1] = y;
        vals[i + 2] = z;
      }
    }
    // the sort's keys, each rounded once (the comparisons are the ones Math.round gave on every call)
    const rounded = new Float64Array(vals.length);
    for (let i = 0; i < vals.length; i++) rounded[i] = Math.round(vals[i]);
    const order: number[] = [];
    for (let i = 0; i < vals.length; i += 3) order.push(i);
    order.sort((p, q) => rounded[p] - rounded[q] || rounded[p + 1] - rounded[q + 1] || rounded[p + 2] - rounded[q + 2]);
    const flat: number[] = [];
    for (const i of order) flat.push(vals[i], vals[i + 1], vals[i + 2]);
    corners.push(flat);
  }
  // the box's corner, back in the world: the element's own x (backwards when mirrored) and y turned
  const origin = { x: at.x + m * lo0 * c - lo1 * n, y: at.y + m * lo0 * n + lo1 * c, z: at.z + lo2 };
  return { frame: { at: origin, turn, mirror }, corners };
}

/**
 * A corner's rounded position as a Map key. Whole numbers in [-RANGE, RANGE) on each axis become one number (distinct triples
 * give distinct numbers, and the number is exact below 2^53); anything else keeps the text key it always had. The two never
 * collide, and a triple always takes the same form, so the Map groups corners exactly as the text keys did.
 */
const KEY_RANGE = 65536;
function roundedKey(x: number, y: number, z: number): number | string {
  if (x >= -KEY_RANGE && x < KEY_RANGE && y >= -KEY_RANGE && y < KEY_RANGE && z >= -KEY_RANGE && z < KEY_RANGE) return ((x + KEY_RANGE) * 131072 + (y + KEY_RANGE)) * 131072 + (z + KEY_RANGE);
  return `${x},${y},${z}`;
}

/** True when two elements' corners, body by body, lie within ALIKE of each other. */
function alikeCorners(a: readonly number[][], b: readonly number[][]): boolean {
  return a.length === b.length && a.every((x, i) => x.length === b[i].length && x.every((v, k) => Math.abs(v - b[i][k]) <= ALIKE));
}

/** A property's value as its field holds it: areas in m² or square feet, volumes in m³ or cubic feet. */
/**
 * Record formats for property sets (a Revit element's parameters, an IFC element's property sets): a
 * format per set, named for it, its fields every property any of `all` gives it, each named for its
 * property (with its unit when the number doesn't say), short enough and unlike the others whatever
 * their case. `carry` queues an object's values, `attach` attaches every queued record in one change.
 */
export function propertyRecords(s: EditSession, all: Iterable<PropertySets>, ftin: boolean): { carry(id: string, properties: PropertySets): void; attach(): void } {
  const formats = new Map<string, { index: number; kinds: Map<string, Property["kind"]>; names: Map<string, string> }>();
  const fieldsOf = new Map<string, Map<string, Property["kind"]>>();
  for (const sets of all)
    for (const [set, props] of Object.entries(sets)) {
      const kinds = fieldsOf.get(set) ?? fieldsOf.set(set, new Map()).get(set)!;
      for (const p of props) if (!kinds.has(p.name)) kinds.set(p.name, p.kind);
    }
  for (const [set, kinds] of fieldsOf) {
    const names = new Map<string, string>();
    const taken = new Set<string>();
    const fields: RecordFieldSpec[] = [];
    for (const [name, kind] of kinds) {
      const unit = kind === "area" ? (ftin ? " (sq ft)" : " (m²)") : kind === "volume" ? (ftin ? " (cu ft)" : " (m³)") : "";
      const base = (name.trim() || "Value").slice(0, MAX_FIELD_NAME - unit.length - 4) + unit;
      let field = base;
      for (let n = 2; taken.has(field.toLowerCase()); n++) field = `${base} ${n}`;
      taken.add(field.toLowerCase());
      names.set(name, field);
      fields.push({ name: field, kind: FIELD_KIND[kind], value: blank(kind) });
    }
    formats.set(set, { index: named(set.slice(0, MAX_FIELD_NAME - 4), (n) => s.createRecordFormat(n, fields)), kinds, names });
  }
  /** the records the objects made wait for, attached at the end in one change */
  const records: { id: string; format: number; fields: Record<string, RecordValue> }[] = [];
  return {
    carry(id, properties) {
      for (const [set, props] of Object.entries(properties)) {
        const f = formats.get(set);
        if (!f) continue;
        const fields: Record<string, RecordValue> = {};
        for (const p of props) if (f.kinds.get(p.name) === p.kind) fields[f.names.get(p.name)!] = fieldValue(p, ftin);
        records.push({ id, format: f.index, fields });
      }
    },
    attach() {
      if (records.length) s.attachRecords(records);
      records.length = 0;
    },
  };
}

function fieldValue(p: Property, ftin: boolean): RecordValue {
  if (typeof p.value !== "number") return p.value;
  if (p.kind === "area") return p.value / (ftin ? 304.8 ** 2 : 1e6);
  if (p.kind === "volume") return p.value / (ftin ? 304.8 ** 3 : 1e9);
  return p.value;
}

/** A field's empty value. */
function blank(kind: Property["kind"]): RecordValue {
  return kind === "text" ? "" : kind === "boolean" ? false : 0;
}

/** How opaque a body is that is only its element's box, %. */
const SEE_THROUGH = 35;

function solid(c: number, box = false): Partial<Attributes> {
  return { fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: box ? SEE_THROUGH : 100 };
}

/**
 * A shape filled with a gradient: the gradient made once for each set of stops (`made` keeps them by
 * their stops), the shape filled with it and laid by the gradient's mapping (the built-in one when the
 * drawing has none to copy). When the mapping can't be set, the gradient lies across the shape left to
 * right, as Rodeo lays one by default, its stops turned round when the file runs it right to left. The
 * shape's id, or null when it couldn't be made.
 */
export function addGradientFilled(s: EditSession, made: Map<string, number>, layer: string, shape: NewShape, cls: number | undefined, attrs: Partial<Attributes> | undefined, g: DrawnGradient): string | null {
  const gradient = (stops: DrawnGradient["stops"]): number | undefined => {
    const key = JSON.stringify(stops);
    let index = made.get(key);
    if (index !== undefined) return index;
    try {
      let name = g.name;
      for (let n = 2; s.doc.resources().some((r) => r.name === name); n++) name = `${g.name} ${n}`;
      index = s.createGradient(name, stops, new Map());
    } catch {
      return undefined;
    }
    made.set(key, index);
    return index;
  };
  const index = gradient(g.stops);
  let id: string;
  try {
    id = s.addObject(layer, shape, cls, index === undefined ? attrs : { ...attrs, fillPattern: -index });
  } catch {
    return null;
  }
  if (index === undefined) return id;
  try {
    s.setFillMapping(id, g.map);
  } catch {
    if (g.map.shape === 1 && g.map.u.x < g.map.origin.x) {
      const turned = gradient([...g.stops].reverse().map((st) => ({ ...st, at: 1 - st.at })));
      if (turned !== undefined) s.setAttributes([id], { fillPattern: -turned });
    }
  }
  return id;
}

/** What `make` makes named `name`, or "name 2" and on when the drawing has the name already (layers, classes, stories and formats share names). */
function named<T>(name: string, make: (name: string) => T): T {
  const base = name.trim() || "Unnamed";
  for (let n = 1; ; n++) {
    try {
      return make(n === 1 ? base : `${base} ${n}`);
    } catch (err) {
      if (!/already/.test(String(err)) || n > 999) throw err;
    }
  }
}

/** The drawing's colour index for each colour the model uses: its own where it has it exactly, else one added to its colours (one change for them all). */
function exactColors(s: EditSession, model: BuildingModel): (c: Rgb) => number {
  const hex = (c: Rgb): string => `#${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
  const used = new Set<string>();
  for (const c of model.categories) if (c.color) used.add(hex(c.color));
  for (const o of [...model.openings, ...model.objects]) for (const b of o.bodies) if (b.color) used.add(hex(b.color));
  const css = [...used];
  const indices = css.length ? s.addColors(css) : [];
  const index = new Map(css.map((c, k) => [c, indices[k]]));
  return (c) => index.get(hex(c)) ?? s.addColors([hex(c)])[0];
}
