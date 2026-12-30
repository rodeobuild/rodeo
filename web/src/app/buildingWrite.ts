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
import { encodePng } from "@rodeo.build/codecs";
import { faceCount } from "@rodeo.build/format";
import { faceMaterial, type Body, type BodyLine, type BuildingModel, type DrawnGradient, type Placement, type Property, type PropertySets, type Rgb, type Slab, type Wall } from "@rodeo.build/vwx/building";
import { cornersInBatches, cornersOfBatch, type CornerOut } from "@rodeo.build/vwx/buildingCorners";
import { areasOf, boxUvsOf, firstAlike, framesOf, openingHoles, ownBodies, slabRing, ALIKE } from "@rodeo.build/building/writeShapes";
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
  /** lights, each a light object (a lamp) */
  lights: number;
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
    // a wall or floor in a material with no picture shows its plain colour as a texture of that colour, so that its 2D plan
    // keeps its class's fill; one whose category has a colour keeps that
    const colourTextures = new Map<number, number | null>();
    const colourTextureOf = (material: number | undefined): number | undefined => {
      const m = material === undefined ? undefined : model.materials[material];
      if (!m?.color) return undefined;
      if (!colourTextures.has(material!)) {
        const rgb = hexOf(m.color);
        try {
          colourTextures.set(material!, named(m.name, (n) => s.createColorTexture(n, rgb, COLOUR_TEXTURE_MM, { large: plainPng(256, rgb), small: plainPng(64, rgb) })));
        } catch {
          colourTextures.set(material!, null);
          fail("textures");
        }
      }
      return colourTextures.get(material!) ?? undefined;
    };
    const lookOf = (material: number | undefined, category: number): number | undefined => textureOf(material) ?? (model.categories[category]?.color ? undefined : colourTextureOf(material));
    // walls and floors by what they show: each texture laid on them in one change, the whole objects first, then a floor's
    // edges and underside where they show another
    const textured = new Map<number, Map<number, string[]>>([OVERALL, UNDERSIDE, SIDES].map((part) => [part, new Map()]));
    const showOn = (part: number, id: string, texture: number): void => {
      const on = textured.get(part)!;
      (on.get(texture) ?? on.set(texture, []).get(texture)!).push(id);
    };
    const showTexture = (id: string, e: Wall | Slab): void => {
      const whole = lookOf(faceMaterial(e), e.category);
      if (whole === undefined || !id) return;
      showOn(OVERALL, id, whole);
      if (!("outline" in e)) return;
      for (const [part, material] of [[UNDERSIDE, e.underside], [SIDES, e.sides]] as const) {
        const own = lookOf(material, e.category);
        if (own !== undefined && own !== whole) showOn(part, id, own);
      }
    };
    const layTextures = (): void => {
      for (const [part, on] of textured) {
        for (const [texture, ids] of on)
          try {
            s.setObjectsTexture(ids, part, { texture });
          } catch {
            fail("textures");
          }
        on.clear();
      }
    };

    // a record format per property set, its fields every property any element gives it
    const elements = [...model.walls, ...model.slabs, ...model.openings, ...model.objects, ...(model.rooms ?? [])];
    const { carry, attach } = propertyRecords(s, elements.map((e) => e.properties), model.units === "ftin");

    progress?.("Making the walls");
    // each wall's openings: a hole in its elevation, along its line from its start and up from its
    // foot, for each of its doors and windows and each its file cuts out of it
    const holes = new Map<number, Pt[][]>();
    model.walls.forEach((w, k) => w.cutOuts?.length && holes.set(k, [...w.cutOuts]));
    const cut = model.openings.filter((o) => o.wall !== undefined && model.walls[o.wall]);
    const cutHoles = openingHoles(
      cut.map((o) => {
        const w = model.walls[o.wall!];
        return { wallStart: w.start, wallEnd: w.end, wallBottom: w.bottom, at: o.at, width: o.width, height: o.height, sill: o.sill };
      }),
    );
    cut.forEach((o, i) => {
      const hole = cutHoles[i];
      if (hole) (holes.get(o.wall!) ?? holes.set(o.wall!, []).get(o.wall!)!).push(hole);
    });
    // a storey's walls in one change
    const wallsOn = new Map<number, number[]>();
    model.walls.forEach((w, k) => (wallsOn.get(w.storey) ?? wallsOn.set(w.storey, []).get(w.storey)!).push(k));
    let walls = 0;
    for (const [storey, list] of wallsOn) {
      const at = elevation(storey);
      const specs: PlainWallSpec[] = list.map((k) => {
        const w = model.walls[k];
        return { start: w.start, end: w.end, thickness: w.thickness, bottom: w.bottom - at, top: w.bottom - at + w.height, classIndex: classOf(w.category), openings: holes.get(k), ends: w.ends };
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
        showTexture(id, model.walls[list[j]]);
        walls++;
      });
    }
    layTextures();

    progress?.("Making the floors");
    let slabs = 0;
    const oneFloor = (f: Slab): void => {
      try {
        const outline = s.addObject(layerOf(f.storey), { kind: "polygon", points: slabRing(f.outline, f.holes), closed: true }, classOf(f.category));
        const [id] = s.extrudeObjects([outline], f.thickness);
        s.moveObjects3D([id], 0, 0, f.bottom - elevation(f.storey));
        carry(id, f.properties);
        showTexture(id, f);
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
          group.map((f) => ({ kind: "polygon", points: slabRing(f.outline, f.holes), closed: true })),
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
          showTexture(solids[k], f);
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
    // an opening with no body or line (an empty one) is only its hole in the wall
    const items: Item[] = [...model.openings.filter((o) => o.bodies.some((b) => faceCount(b) > 0) || o.lines?.length).map((o) => ({ ...o, opening: true })), ...model.objects.map((o) => ({ ...o, opening: false }))];
    const partsOf = (bodies: readonly Body[]) => {
      // a body in a material with a picture shows it, laid on each face from the plane it faces most
      const textures = bodies.map((b) => (b.box ? undefined : textureOf(b.material)));
      return {
        parts: bodies.map((b) => ({ xyz: b.xyz, starts: b.starts })),
        attrs: bodies.map((b) => (b.color ? { ...solid(colorOf(b.color), b.box), ...(b.opacity !== undefined && !b.box ? { fillOpacity: b.opacity } : {}) } : b.box ? { fillOpacity: SEE_THROUGH } : b.opacity !== undefined ? { fillOpacity: b.opacity } : undefined)),
        ...(textures.some((t) => t !== undefined) ? { textures, uvs: bodies.map((b, k) => (textures[k] === undefined ? undefined : (b.uvs ?? boxUvsOf(b, model.materials[b.material!].texture!)))) } : {}),
      };
    };
    // elements of one type whose bodies are alike in their own frames: a symbol for two or more. A
    // reader doesn't always know how an instance is turned, that it is flipped, or quite where its
    // origin is, and cuts each one's faces into triangles its own way: so elements are compared by
    // their corners and areas, from the corner of their box, each also tried a quarter turn round,
    // square to its wall, and mirrored.
    const placed = new Map<Item, { symbol: number; frame: Frame }>();
    let symbols = 0;
    type Variant = { bodies: Body[]; lines: BodyLine[]; shape: string; areas: number[]; corners: ArrayLike<number>[]; members: { item: Item; frame: Frame }[] };
    const kinds = new Map<string, Variant[]>();
    // the elements that are compared: each one's own frame's corners are worked out for them in runs (the module's
    // batch, buildingCorners.ts), in this order, one answer taken per element
    type Ready = Item & { typeKey: string; placement: Placement };
    const ready = items.filter((item): item is Ready => Boolean(item.typeKey && item.placement && item.bodies.length && !item.bodies.some((b) => b.box || !faceCount(b))));
    const ownCorners = cornersInBatches(ready.map((item) => ({ bodies: item.bodies, frame: { ...item.placement, mirror: false } })));
    // every ready element's bodies' areas in one call, each element taking its own share
    const allAreas = areasOf(ready.flatMap((item) => item.bodies));
    let areaAt = 0;
    for (const item of ready) {
      const variants = kinds.get(item.typeKey) ?? kinds.set(item.typeKey, []).get(item.typeKey)!;
      const lines = item.lines ?? [];
      const shape = `${shapeOf(item.bodies)}/${lines.length}`;
      const areas = allAreas.slice(areaAt, areaAt + item.bodies.length);
      areaAt += item.bodies.length;
      const own: Frame = { ...item.placement, mirror: false };
      const ownOut = ownCorners.next().value as CornerOut;
      const w = item.opening && "wall" in item && item.wall !== undefined ? model.walls[item.wall] : undefined;
      const square = w ? Math.atan2(w.end.y - w.start.y, w.end.x - w.start.x) : undefined;
      const like = variants.filter((v) => v.shape === shape && v.areas.every((x, k) => Math.abs(x - areas[k]) <= ALIKE * Math.sqrt(x) + 1));
      let found = false;
      // the element's own frame is the first one framesOf gives: its corners are the ones worked out above
      if (like.length)
        for (const t of framesOf(own.turn, square)) {
          const turned: Frame = { at: own.at, turn: t.turn, mirror: t.mirror };
          const got = !turned.mirror && turned.turn === own.turn ? ownOut : cornersOfBatch([{ bodies: item.bodies, frame: turned }])[0];
          const { frame, corners } = got;
          // alike in its lines too: a door's leaf looks the same mirrored, the lines saying which way it opens don't
          const drawn = lines.length ? ownLines(lines, frame) : [];
          const same = lines.length ? like.filter((v) => linesAlike(v.lines, drawn)) : like;
          const index = same.length ? firstAlike(corners, same.map((v) => v.corners)) : -1;
          if (index >= 0) {
            same[index].members.push({ item, frame });
            found = true;
            break;
          }
        }
      if (!found) {
        const { frame, corners } = ownOut;
        variants.push({ bodies: ownBodies(item.bodies, frame), lines: ownLines(lines, frame), shape, areas, corners, members: [{ item, frame }] });
      }
    }
    const repeated = [...kinds].flatMap(([key, variants]) => variants.filter((v) => v.members.length > 1).map((v) => ({ key, ...v })));
    if (repeated.length) {
      try {
        const indexes = s.addMeshSymbols(repeated.map((v) => ({ name: v.key, ...partsOf(v.bodies), ...(v.lines.length ? { lines: v.lines } : {}), classIndex: classOf(v.members[0].item.category) })));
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
    for (const item of items) (byStorey.get(item.storey) ?? byStorey.set(item.storey, []).get(item.storey)!).push(item);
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
        const bodies = item.bodies.filter((b) => faceCount(b) > 0);
        const { parts, ...rest } = partsOf(bodies);
        // a storey at zero leaves every height as it is (v - 0 is v to the bit), so its faces are used as they are, not copied
        // (each face's corners are whole triples, so a number's place in its triple is its index mod 3 in the part's xyz too)
        return { parts: dz === 0 ? parts : parts.map((p) => ({ xyz: p.xyz.map((v, i) => (i % 3 === 2 ? v - dz : v)), starts: p.starts })), ...rest, ...(item.lines?.length ? { lines: item.lines.map((l) => ({ ...l, points: l.points.map((v, i) => (i % 3 === 2 ? v - dz : v)) })) } : {}), classIndex };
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

    // a light is a light object on its storey's layer, at its height above the layer (as meshLights.ts places one), its
    // switch, colour and brightness set after it is made; named after its element
    progress?.("Making the lights");
    let lights = 0;
    for (const l of model.lights ?? []) {
      try {
        const id = s.addObject(layerOf(l.storey), { kind: "light", at: { x: l.at.x, y: l.at.y }, z: l.at.z - elevation(l.storey), light: l.kind }, classOf(l.category));
        const hex = `#${[l.color.r, l.color.g, l.color.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
        s.setLight(id, { on: l.on, brightness: l.brightness, color: hex });
        // Archicad's element IDs repeat ("LI - 001" on several lamps), so a name taken gets a number, as the drawing's other names do
        try {
          named(l.name, (n) => s.setObjectName(id, n));
        } catch {
          // a name that can't be given (an empty one) leaves the light unnamed
        }
        lights++;
      } catch {
        fail("lights");
      }
    }

    progress?.("Attaching the parameters");
    attach();
    return { layers, walls, slabs, openings, objects, symbols, drawing, rooms, lights, failed };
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

function roomText(sets: PropertySets, names: readonly string[]): string | undefined {
  for (const props of Object.values(sets))
    for (const p of props) if (names.includes(p.name) && p.kind === "text" && typeof p.value === "string" && p.value.trim()) return p.value.trim();
  return undefined;
}

/** Where an element's own frame lies: its origin and turn, and whether its own x runs backwards (a flipped door). */
type Frame = Placement & { mirror: boolean };


/** Bodies' faces counted, and their colours and materials: those alike share it. */
function shapeOf(bodies: readonly Body[]): string {
  return bodies.map((b) => `${faceCount(b)}${b.color ? `#${b.color.r},${b.color.g},${b.color.b}` : ""}${b.opacity !== undefined ? `@${b.opacity}` : ""}${b.material !== undefined ? `~${b.material}` : ""}`).join("|");
}

/** An element's lines in a frame of its own, as ownBodies gives its bodies. */
function ownLines(lines: readonly BodyLine[], frame: Frame): BodyLine[] {
  return ownBodies(lines.map((l) => ({ xyz: Float64Array.from(l.points), starts: Uint32Array.of(0, l.points.length) })), frame).map((b, k) => ({ ...lines[k], points: Array.from(b.xyz) }));
}

/** Whether two elements of one type draw the same lines in their frames: line by line in the order their part draws them, each point within ALIKE. */
function linesAlike(a: readonly BodyLine[], b: readonly BodyLine[]): boolean {
  return a.length === b.length && a.every((l, k) => l.points.length === b[k].points.length && l.points.every((v, i) => Math.abs(v - b[k].points[i]) <= ALIKE));
}

/** whole-object texture part (setObjectTexture) */
const OVERALL = 3;
/** an extrude's own texture parts for its bottom and its sides */
const UNDERSIDE = 5;
const SIDES = 6;
/** how big one copy of a plain colour's texture is, mm: any size looks the same */
const COLOUR_TEXTURE_MM = 1000;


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
  const specs: { set: string; name: string; fields: RecordFieldSpec[]; kinds: Map<string, Property["kind"]>; names: Map<string, string> }[] = [];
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
    specs.push({ set, name: set.slice(0, MAX_FIELD_NAME - 4), fields, kinds, names });
  }
  s.createRecordFormats(specs).forEach((index, i) => formats.set(specs[i]!.set, { index, kinds: specs[i]!.kinds, names: specs[i]!.names }));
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

/** A colour as #rrggbb. */
const hexOf = (c: Rgb): string => `#${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;

/** A plain colour's square picture, `side` pixels, for its texture's previews. */
function plainPng(side: number, rgb: string): Uint8Array {
  const pixel = [1, 3, 5].map((at) => parseInt(rgb.slice(at, at + 2), 16));
  return encodePng(side, side, 3, new Uint8Array(3 * side * side).map((_, i) => pixel[i % 3]));
}

/** The drawing's colour index for each colour the model uses: its own where it has it exactly, else one added to its colours (one change for them all). */
function exactColors(s: EditSession, model: BuildingModel): (c: Rgb) => number {
  const used = new Set<string>();
  for (const c of model.categories) if (c.color) used.add(hexOf(c.color));
  for (const o of [...model.openings, ...model.objects]) for (const b of o.bodies) if (b.color) used.add(hexOf(b.color));
  const css = [...used];
  const indices = css.length ? s.addColors(css) : [];
  const index = new Map(css.map((c, k) => [c, indices[k]]));
  return (c) => index.get(hexOf(c)) ?? s.addColors([hexOf(c)])[0];
}
