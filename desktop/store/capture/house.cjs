// node house.cjs <device>  (iphone | ipadWide). Builds the house scene from a blank drawing through the
// editor's own functions (walls, doors, windows, building objects, spaces, dimensions, plants, agent parts),
// saves scene.vwx and the pictures for the device.
const fs = require("node:fs");
const path = require("node:path");
const { open, shot, appModule, OUT, WORK } = require("./lib.cjs");

const HERE = path.join(WORK, "house");
fs.mkdirSync(HERE, { recursive: true });
const device = process.argv[2] || "iphone";
const STAGE = process.env.STAGE || "all"; // "build" stops after building, "shots" only takes pictures of an existing build
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// ---- the scene, in the page: every call is one of the editor's own functions ----
async function buildHouse(U) {
  const ctx = (await import(U.ext)).appContext();
  const s = ctx.frontDrawing().session;
  const dw = await import(U.doorWindow);
  const ws = await import(U.wallSources);
  const sp = await import(U.spaces);
  const eng = await import(U.engine);
  const rp = await import(U.rodeoPlant);
  const pl = await import(U.place);
  const bd = await import(U.build);
  const dim = await import(U.dimension);
  const dimTool = await import(U.dimTool);
  const sm = await import(U.siteModel);
  const made = { walls: 0, openings: [], objects: [], spaces: 0, dims: 0, parts: 0, notes: [] };

  const ground0 = s.doc.layers()[0];
  const G = ground0.id;
  const scale = ground0.scale; // 100
  const cls = (name) => {
    const hit = s.doc.classes().find((c) => c.name === name);
    return hit ? hit.index : s.createClass(name);
  };
  const C = { wall: cls("Walls"), part: cls("Partitions"), slab: cls("Floors"), roof: cls("Roof"), furn: cls("Furniture"), dim: cls("Dimension") };

  const tplOf = (style, h) => {
    const t = ws.wallSources()[0].templates(h).find((x) => x.style === style);
    if (!t) throw new Error("no wall type " + style);
    return t.id;
  };
  const EXT = tplOf("Rendered Blockwork", 2800);
  const INT = tplOf("Stud Partition", 2800);

  // a run of walls, joined at its corners (as the Wall tool joins them)
  const run = (layerId, pts, closed, tpl, cIdx) => {
    const ids = [];
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const before = i > 0 ? ids[i - 1] : undefined;
      const after = closed && i === n - 1 ? ids[0] : undefined;
      ids.push(s.addWall(layerId, { x: a[0], y: a[1] }, { x: b[0], y: b[1] }, tpl, cIdx, { before, after }));
    }
    made.walls += ids.length;
    return ids;
  };

  const dist = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
  };
  // the wall (of ids) whose centre line passes nearest p
  const wallNear = (ids, p) => {
    let best = null, bd2 = Infinity;
    for (const id of ids) {
      const w = s.doc.wall(id);
      const d = dist(p, w.start, w.end);
      if (d < bd2) { bd2 = d; best = id; }
    }
    return best;
  };
  const door = (ids, p, values, name) => {
    const id = dw.placeInWall(s, "Door", wallNear(ids, p), p, { DoorWidth: 900, DoorHeight: 2100, ...values }, {});
    made.openings.push({ type: "door", name, id });
    return id;
  };
  const win = (ids, p, w, h, sill, values, name) => {
    const id = dw.placeInWall(s, "Window", wallNear(ids, p), p, { OverallWidth: w, OverallHeight: h, Elevation: sill, ElevationSetAt: "Sill of Window", Config: "Casement", ...values }, {});
    made.openings.push({ type: "window", name, id });
    return id;
  };
  const obj = (kind, layerId, at, angle, values) => {
    const k = eng.buildingKind(kind);
    if (!k) throw new Error("no kind " + kind);
    const id = k.pathField ? null : eng.placeBuilding(s, layerId, k, at, angle, values, undefined);
    made.objects.push(kind);
    return id;
  };
  const onRing = (layerId, kind, ring, values) => {
    const k = eng.buildingKind(kind);
    if (!k) throw new Error("no kind " + kind);
    const id = eng.placeOnRing(s, layerId, k, ring.map((p) => ({ x: p[0], y: p[1] })), values, undefined);
    made.objects.push(kind);
    return id;
  };

  // the upper storey
  s.renameLayer(G, "Ground Floor");
  const UP = s.createLayer("First Floor", "design", scale);
  s.setLayerElevation(UP, 3000);

  s.batch(() => {
    // ---- ground floor walls
    const outline = [[0, 0], [12000, 0], [12000, 4000], [7000, 4000], [7000, 8000], [0, 8000]];
    const gw = run(G, outline, true, EXT, C.wall);
    const gSouth = gw, gEast = gw, gNorthWing = gw, gTallEast = gw, gNorth = gw, gWest = gw; // each picks its nearest outer wall
    // partitions: hall | kitchen, living | dining (with a door between)
    const p1 = run(G, [[2600, 4000], [2600, 8000]], false, INT, C.part);
    const p2 = run(G, [[7000, 0], [7000, 4000]], false, INT, C.part);
    // ---- upper storey walls on the upper layer, standing at its floor level
    const uw = run(UP, [[0, 0], [7000, 0], [7000, 8000], [0, 8000]], true, EXT, C.wall);
    const u1 = run(UP, [[3500, 0], [3500, 8000]], false, INT, C.part);
    const u2 = run(UP, [[0, 4000], [3500, 4000]], false, INT, C.part);
    const u3 = run(UP, [[3500, 5500], [7000, 5500]], false, INT, C.part);
    const u4 = run(UP, [[5200, 5500], [5200, 8000]], false, INT, C.part);

    // ---- openings (ground floor)
    door(gNorth, { x: 1450, y: 8000 }, { DoorWidth: 1000, Config: "Swing Simple" }, "Front door");
    door(p1, { x: 2600, y: 5500 }, {}, "Hall to kitchen");
    door(p2, { x: 7000, y: 2000 }, {}, "Living to dining");
    door(gSouth, { x: 3000, y: 0 }, { DoorWidth: 3000, DoorHeight: 2400, Config: "Slider" }, "Garden slider");
    door(gTallEast, { x: 7000, y: 6000 }, { DoorWidth: 1800, DoorHeight: 2300, Config: "Slider" }, "Kitchen to deck");
    win(gSouth, { x: 9500, y: 0 }, 2800, 1700, 800, { Config: "Fixed Glass" }, "Dining window");
    win(gEast, { x: 12000, y: 2000 }, 1800, 2000, 500, { Config: "Sliding (H)" }, "Dining side window");
    win(gWest, { x: 0, y: 2000 }, 1200, 1500, 900, {}, "Living window");
    win(gWest, { x: 0, y: 6000 }, 900, 1200, 1000, {}, "Hall window");
    win(gNorth, { x: 4700, y: 8000 }, 1500, 1200, 1000, {}, "Kitchen window");
    win(gNorth, { x: 6000, y: 8000 }, 800, 1200, 1000, {}, "Kitchen window 2");
    win(gNorthWing, { x: 9500, y: 4000 }, 1200, 1200, 1000, {}, "Deck window");

    // ---- openings (upper storey)
    win(uw, { x: 1750, y: 0 }, 1200, 1400, 900, {}, "Bedroom 1 window");
    win(uw, { x: 0, y: 2000 }, 1200, 1400, 900, {}, "Bedroom 1 side window");
    win(uw, { x: 0, y: 6000 }, 1200, 1400, 900, {}, "Bedroom 2 side window");
    win(uw, { x: 4500, y: 8000 }, 1200, 1400, 900, {}, "Bedroom 2 window");
    win(uw, { x: 7000, y: 2000 }, 1400, 1600, 900, {}, "Master window");
    win(uw, { x: 7000, y: 6500 }, 600, 900, 1500, {}, "Bathroom window");
    door(u1, { x: 3500, y: 2000 }, {}, "Bedroom 1 door");
    door(u2, { x: 1500, y: 4000 }, {}, "Bedroom 2 door");
    door(u3, { x: 4500, y: 5500 }, {}, "Landing door");
    door(u4, { x: 5200, y: 6800 }, {}, "Bathroom door");
  });

  s.batch(() => {
    // ---- floors and roofs
    onRing(UP, "Rodeo Slab", [[0, 0], [7000, 0], [7000, 8000], [0, 8000]], { BuildUp: "Timber Upper Floor" });
    onRing(G, "Rodeo Slab", [[7000, 0], [12000, 0], [12000, 4000], [7000, 4000]], { BuildUp: "Flat Roof Deck", Top: 2800 });
    onRing(UP, "Rodeo Roof", [[0, 0], [7000, 0], [7000, 8000], [0, 8000]], { Form: "Gable", Pitch: 35, BearingHeight: 2800, Overhang: 450, Covering: "Slate" });
    // ---- stair, kitchen, bathroom, furniture
    obj("Rodeo Stair", G, { x: 750, y: 4250 }, 90, { Config: "Straight", Height: 3000, Width: 900, RiserMax: 190, Going: 230 });
    obj("Rodeo Kitchen Units", G, { x: 2900, y: 7800 }, 0, { Layout: "Base and Wall Units", Length: 3600, Sink: "Single Bowl", Hob: "4 Ring" });
    // furniture and fittings: the living room, dining, kitchen, bedrooms and bathroom
    const F = (type, layer, at, angle, extra = {}) => obj("Rodeo Furniture", layer, at, angle, { Type: type, ...extra });
    F("Sofa", G, { x: 1600, y: 1300 }, 90);
    F("Armchair", G, { x: 5200, y: 2800 }, 180);
    F("Dining Table and Chairs", G, { x: 9500, y: 900 }, 0);
    F("Double Bed", UP, { x: 1700, y: 2000 }, 90);
    F("Single Bed", UP, { x: 1700, y: 6000 }, 90);
    F("Double Bed", UP, { x: 5200, y: 2600 }, 90);
    obj("Rodeo Sanitary Fixture", UP, { x: 6000, y: 7300 }, 0, { Type: "Bath" });
    obj("Rodeo Sanitary Fixture", UP, { x: 5600, y: 6200 }, 0, { Type: "WC" });
    obj("Rodeo Sanitary Fixture", UP, { x: 6500, y: 6300 }, 0, { Type: "Vanity Unit" });
    // chimney through the pitched roof, a guard rail round the deck
    obj("Rodeo Chimney", UP, { x: 4600, y: 6900 }, 0, { Width: 900, Depth: 450, Height: 5800, Fireplace: false });
    onRing(G, "Rodeo Railing", [[7000, 8100], [12200, 8100], [12200, 4000]], { Style: "Steel Bars", Height: 1100, Closed: false });
    // the flat roof's parapet on the wing, and the deck over the notch
    made.notes.push("wing roof: flat deck at 2800; parapet not drawn");
  });

  // ---- the garden: lawn, patio, decking, path, steps, hedge, shrubs and trees (the agents' build parts, in their own classes)
  s.batch(() => {
    const elements = [
      { kind: "lawn", outline: [[-4000, -7000], [16000, -7000], [16000, 13000], [-4000, 13000]], color: "#8aa96a" },
      { kind: "patio", outline: [[0, -3000], [12000, -3000], [12000, -124], [0, -124]], top: 20, color: "#cfc7b6" },
      { kind: "decking", outline: [[7000, 4000], [12000, 4000], [12000, 8000], [7000, 8000]], top: 20, color: "#a57a4c" },
      { kind: "path", path: [[1450, 8600], [1450, 12000]], width: 1100, top: 15, color: "#cbc4b4" },
      { kind: "steps", at: [1450, 8600], angle: 270, width: 1000, count: 2, rise: 150, going: 300, base: -300, color: "#d6d0c2" },
      { kind: "hedge", path: [[-5000, -8000], [-5000, 14000]], height: 1500, width: 600, color: "#4f7a3c" },
      { kind: "shrub", at: [400, 8400], size: [1000, 800], color: "#5d8a45" },
      { kind: "shrub", at: [2700, 8300], size: 1200, color: "#5d8a45" },
      { kind: "shrub", at: [6300, 8400], size: [900, 700], color: "#5d8a45" },
      { kind: "shrub", at: [1000, -2600], size: 900, color: "#5d8a45" },
      { kind: "shrub", at: [11200, -2600], size: 1000, color: "#5d8a45" },
      { kind: "tree", at: [-2800, 2500], height: 7000, spread: 4500, type: "deciduous", name: "Tree A" },
      { kind: "tree", at: [-3600, -5200], height: 8000, spread: 5000, type: "deciduous", name: "Tree B" },
      { kind: "tree", at: [14200, 11000], height: 7000, spread: 3200, type: "conifer", name: "Tree C" },
      { kind: "tree", at: [-2800, 11200], height: 3800, spread: 3200, type: "fruit", name: "Tree D" },
    ];
    const built = bd.buildParts(elements);
    made.notes.push(...built.notes);
    const placed = pl.placeParts(s, G, built.parts, { x: 0, y: 0 });
    made.parts = placed.ids.length;
    // Rodeo's plant objects for the beds
    const canopy = sm.nearColour(s.doc)(rp.PLANT_CANOPY);
    rp.addRodeoPlant(s, G, { x: -1200, y: -1400 }, 1600, "circle", C.furn, { common: "Lavender", latin: "Lavandula", height: 900 }, canopy);
    rp.addRodeoPlant(s, G, { x: 12700, y: -1400 }, 1400, "scalloped", C.furn, { common: "Box", latin: "Buxus", height: 1000 }, canopy);
    rp.addRodeoPlant(s, G, { x: 9800, y: 8600 }, 1200, "scalloped", C.furn, { common: "Hosta", latin: "Hosta", height: 600 }, canopy);
    rp.addRodeoPlant(s, G, { x: 3300, y: 9000 }, 1500, "circle", C.furn, { common: "Ornamental grass", latin: "Miscanthus", height: 1100 }, canopy);
  });

  // ---- Space objects: each room, from its inner boundary
  s.batch(() => {
    const room = (layer, name, r) => ({ ring: r.map((p) => ({ x: p[0], y: p[1] })), layerId: layer, classIndex: C.furn, scale, name, auto: false, gross: null });
    const paths = [
      room(G, "Hall", [[124, 4124], [2476, 4124], [2476, 7876], [124, 7876]]),
      room(G, "Kitchen", [[2724, 4124], [6876, 4124], [6876, 7876], [2724, 7876]]),
      room(G, "Living", [[124, 124], [6876, 124], [6876, 3876], [124, 3876]]),
      room(G, "Dining", [[7124, 124], [11876, 124], [11876, 3876], [7124, 3876]]),
      room(UP, "Bedroom 1", [[124, 124], [3376, 124], [3376, 3876], [124, 3876]]),
      room(UP, "Bedroom 2", [[124, 4124], [3376, 4124], [3376, 7876], [124, 7876]]),
      room(UP, "Master Bedroom", [[3624, 124], [6876, 124], [6876, 5376], [3624, 5376]]),
      room(UP, "Landing", [[3624, 5624], [5076, 5624], [5076, 7876], [3624, 7876]]),
      room(UP, "Bathroom", [[5224, 5624], [6876, 5624], [6876, 7876], [5224, 7876]]),
    ];
    made.spaces = sp.addSpaces(s, paths).length;
  });

  // ---- dimensions on the ground floor: overall width and depth, and a chain along the south
  s.batch(() => {
    const H = { axis: "horizontal", u: { x: 1, y: 0 } };
    const V = { axis: "vertical", u: { x: 0, y: 1 } };
    const chain = (pts, frame, cursorOf) => {
      const drawings = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = { x: pts[i][0], y: pts[i][1] };
        const b = { x: pts[i + 1][0], y: pts[i + 1][1] };
        const layout = dim.frameLayout(a, b, cursorOf(a, b), frame, scale);
        if (layout) drawings.push(dim.linearDrawing(layout, dim.dimensionValue(layout.length, s.doc.info.units)));
      }
      return drawings;
    };
    const dims = [
      ...chain([[0, 0], [12000, 0]], H, () => ({ x: 6000, y: -4200 })),
      ...chain([[0, 0], [1500, 0], [4500, 0], [8100, 0], [10900, 0], [12000, 0]], H, () => ({ x: 6000, y: -2600 })),
      ...chain([[0, 0], [0, 8000]], V, () => ({ x: -2600, y: 4000 })),
      ...chain([[0, 0], [0, 4000], [0, 8000]], V, () => ({ x: -1200, y: 4000 })),
    ];
    dimTool.addDimensionDrawings(s, G, dims, C.dim, undefined);
    made.dims = dims.length;
  });
  return made;
}

// ---- Node side -----------------------------------------------------------------------------
// the cameras (world mm, z up): the eye and what it looks at
const VIEWS = {
  hero: { eye: [41600, -24400, 17400], target: [4200, 2600, 1800], render: "realistic" },
  above: { eye: [33300, -26900, 44400], target: [6000, 3000, 1000], render: "realistic" },
};

// the page side: frame the 3D view, or fall back to its plain mode
async function frame3d({ ext, cam }) {
  const ctx = (await import(ext)).appContext();
  ctx.setRenderMode(cam.render);
  const v3 = await ctx.show3dAlone();
  if (!v3) return "no 3d";
  v3.lookFrom({ x: cam.eye[0], y: cam.eye[1], z: cam.eye[2] }, { x: cam.target[0], y: cam.target[1], z: cam.target[2] });
  return "ok";
}

(async () => {
  const { browser, page, errors } = await open(device);
  await page.waitForSelector("#welcome-new", { timeout: 60000 });
  await page.click("#welcome-new");
  await page.waitForTimeout(2500);
  const mods = {
    ext: "/src/app/ext.ts",
    doorWindow: "/src/app/doorWindow.ts",
    wallSources: "/src/app/wallSources.ts",
    spaces: "/src/app/spaces.ts",
    engine: "/src/features/building/engine.ts",
    rodeoPlant: "/src/features/landmark/rodeoPlant.ts",
    place: "/packages/agent/src/place.ts",
    build: "/packages/agent/src/build.ts",
    dimension: "/src/app/dimension.ts",
    dimTool: "/src/app/tools/dimension.ts",
    siteModel: "/src/app/siteModel.ts",
  };
  const U = {};
  for (const [k, suffix] of Object.entries(mods)) {
    // the agent package is not loaded until the agents run: import it by its path (pure code, no app state)
    U[k] = suffix.startsWith("/packages/") ? suffix : await appModule(page, suffix);
    if (!U[k]) throw new Error(`module not loaded: ${suffix}`);
  }
  log("modules found");
  const made = await page.evaluate(buildHouse, U);
  if (made.error) throw new Error(made.error);
  log("built: walls", made.walls, "openings", made.openings.length, "objects", made.objects.length, "parts", made.parts, "spaces", made.spaces, "dims", made.dims, made.notes.join(" | ").slice(0, 300));
  fs.writeFileSync(path.join(HERE, "made.json"), JSON.stringify(made, null, 1));
  if (errors.length) log("page errors", errors.slice(0, 4).map((e) => e.slice(0, 200)));
  if (STAGE === "build") { await browser.close(); return; }

  // save the drawing as built, before any view changes it
  const bytes = await page.evaluate(async (ext) => {
    const ctx = (await import(ext)).appContext();
    const b = await ctx.documentBytes();
    let bin = "";
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(bin);
  }, U.ext);
  fs.writeFileSync(path.join(HERE, "scene.vwx"), Buffer.from(bytes, "base64"));
  const counts = await page.evaluate(async (ext) => {
    const ctx = (await import(ext)).appContext();
    const s = ctx.frontDrawing().session;
    const byType = {};
    for (const l of s.doc.layers()) for (const o of s.doc.objects(l.id)) byType[o.type] = (byType[o.type] || 0) + 1;
    return { layers: s.doc.layers().map((l) => l.name), byType, total: Object.values(byType).reduce((a, b) => a + b, 0) };
  }, U.ext);
  fs.writeFileSync(path.join(HERE, "counts-built.json"), JSON.stringify(counts, null, 1));
  log("object counts", JSON.stringify(counts));
  log("saved scene.vwx", Buffer.from(bytes, "base64").length, "bytes");

  const pic = async (name, wait = 3500) => {
    await page.waitForTimeout(wait);
    const file = path.join(HERE, `house-${device}-${name}.png`);
    await page.screenshot({ path: file });
    log("picture", path.basename(file));
  };
  const wantAll = device === "ipadWide";

  // 3D hero and the higher view
  await page.evaluate(frame3d, { ext: U.ext, cam: VIEWS.hero });
  await pic("3d-hero", 5000);
  await page.evaluate(frame3d, { ext: U.ext, cam: VIEWS.above });
  await pic("3d-above", 5000);

  // the plan of the ground floor: upper storey hidden, fitted to the house
  await page.evaluate(async (ext) => {
    const ctx = (await import(ext)).appContext();
    const d = ctx.frontDrawing();
    const up = d.session.doc.layers().find((l) => l.name === "First Floor");
    if (up) d.session.setLayerVisibility(up.id, "hidden");
    ctx.show2d();
    d.zoomTo({ x0: -3000, y0: -5000, x1: 13300, y1: 9000 });
  }, U.ext);
  await pic("plan", 2500);

  if (wantAll) {
    // a window selected, so Object Info shows its parameters (the upper layer comes back first)
    await page.evaluate(async ({ ext, id }) => {
      const ctx = (await import(ext)).appContext();
      const d = ctx.frontDrawing();
      const up = d.session.doc.layers().find((l) => l.name === "First Floor");
      if (up) d.session.setLayerVisibility(up.id, "visible");
      d.setSelection([id]);
      ctx.palettes.show("objectInfo");
    }, { ext: U.ext, id: made.openings.find((o) => o.name === "Garden slider").id });
    await page.evaluate(frame3d, { ext: U.ext, cam: VIEWS.hero });
    await pic("3d-selected", 5000);

    // the split view: plan and 3D side by side
    await page.evaluate(async (ext) => {
      const ctx = (await import(ext)).appContext();
      ctx.frontDrawing().setSelection([]);
      const pal = ctx.palettes;
      pal.hide?.("objectInfo");
    }, U.ext).catch(() => {});
    await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Split" && x.offsetParent);
      if (b) b.click();
    });
    await page.waitForTimeout(1500);
    await page.evaluate(async (ext) => {
      const ctx = (await import(ext)).appContext();
      ctx.frontDrawing().zoomTo({ x0: -3000, y0: -5000, x1: 13300, y1: 9000 });
    }, U.ext);
    await pic("split", 5000);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
