// Building objects: stairs, slabs, roofs, columns, ramps, railings and the rest of what a house is
// made of, each drawn in plan and in 3D from its settings and drawn again when one changes
// (engine.ts). The Building Shell tools place them (tool.ts), Object Info edits them (driver.ts),
// AEC › Building Objects… shows them all (gallery.ts), and a slab or roof can be made over the
// selected walls or closed shapes. The kinds register at start-up so that a drawing opened with
// building objects in it can edit them.

import { attempt, setSelection } from "../../app/commands.ts";
import { appContext, followEdits, onDocument, onReady, registerContextRows, registerMenu, registerShapeObject } from "../../app/ext.ts";
import type { Row } from "../../app/menu.ts";
import { whyIn } from "../../app/menuReasons.ts";
import { store, type ToolId } from "../../app/state.ts";
import { closedOutline } from "../../app/surfaces.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { wallPolys } from "@rodeo.build/building/wallPolys";
import type { Pt } from "@rodeo.build/vwx";
import { applyBuilding, layersField, buildingWindows, setToolValues, toolValues } from "./driver.ts";
import { buildingKind, buildingKinds, buildingOf, placeOnRing } from "./engine.ts";
import type { BuildingKind } from "./kind.ts";
import "./kinds/index.ts";
import "./wallTypesUi.ts";
import "./grips3d.ts";
import "./paint/index.ts";
import { BuildingTool, chooseBuilding, editSettings } from "./tool.ts";
import { keepCurvedDoors, watchCurvedDoors } from "./curvedDoors.ts";
import { baselineSideJoins, keepCurvedJoins, keepCurvedMitres, keepCurvedSides, keepSideJoins, setJoinViewScale } from "./curvedJoins.ts";

/** Vectorworks' wall object type */
const WALL = 68;

// A door or window in a curved wall is kept in step with it after each edit, in the same undo step (curvedDoors.ts)
onDocument((session) => {
  if (session) {
    watchCurvedDoors(session);
    baselineSideJoins(session);
  }
});
// the joins' reach is the Wall tool's 6 px at the zoom the 2D view shows (curvedJoins.ts joinReach)
onReady((ctx) => {
  const sync = () => setJoinViewScale(1 / ctx.view.scale);
  sync();
  store.on("view", sync);
});
followEdits((s) => {
  let notes: string[] = [];
  s.followOn(() => {
    notes = [...keepCurvedDoors(s), ...keepCurvedJoins(s), ...keepCurvedMitres(s), ...keepCurvedSides(s), ...keepSideJoins(s)];
  });
  for (const note of notes) toast(note);
});

/** The Building Shell tools that place a kind each; the rest go through the general tool ("building"). */
const TOOLS: readonly (readonly [ToolId, string])[] = [
  ["slab", "Rodeo Slab"],
  ["stair", "Rodeo Stair"],
  ["column", "Rodeo Column"],
  ["ramp", "Rodeo Ramp"],
  ["railing", "Rodeo Railing"],
  ["curvedwall", "Rodeo Curved Wall"],
  ["spiralstair", "Rodeo Spiral Stair"],
  ["roof", "Rodeo Roof"],
  ["curtainwall", "Rodeo Curtain Wall"],
  ["kitchen", "Rodeo Kitchen Units"],
  ["sanitary", "Rodeo Sanitary Fixture"],
  ["furniture", "Rodeo Furniture"],
  ["chimney", "Rodeo Chimney"],
  ["beam", "Rodeo Beam"],
];

onReady((ctx) => {
  ctx.controller.addTools((env) => [...TOOLS.filter(([, name]) => buildingKind(name)).map(([id, name]) => new BuildingTool(env, id, name)), new BuildingTool(env, "building", null)]);
});

const open = (): boolean => store.session !== null;

function report(err: unknown): void {
  toast(`Building Objects: ${errorMessage(err)}`);
}

/** Takes up the tool that places `kind`, on the 2D drawing. */
export function placeKind(kind: BuildingKind): void {
  const ctx = appContext();
  if (!ctx) return;
  const own = TOOLS.find(([, name]) => name === kind.name);
  if (!own) chooseBuilding(kind.name);
  ctx.show2d();
  // the general tool may be active already with another kind: picking it again shows the new one's modes and hint
  if (!own && ctx.controller.activeId === "building") ctx.setTool("select");
  ctx.setTool(own ? own[0] : "building");
}

function gallery(): void {
  import("./gallery.ts")
    .then(async (m) => {
      const kind = await m.pickBuilding();
      if (kind) placeKind(kind);
    })
    .catch(report);
}

/** The one selected object when it is a building object, or null. */
function selected(): { id: string; kind: BuildingKind } | null {
  const s = store.session;
  if (!s || store.selection.size !== 1) return null;
  const id = [...store.selection][0];
  const found = buildingOf(s, id);
  return found ? { id, kind: found.kind } : null;
}

// every setting of an object in one dialog (Object Info's button, a double-click, the right-click menu)
buildingWindows.settings = (id) => {
  const s = store.session;
  const found = s ? buildingOf(s, id) : null;
  if (!found) return;
  editSettings(found.kind, `${found.kind.label} Settings`, found.values)
    .then((v) => {
      if (v && store.session === s) applyBuilding(id, v);
    })
    .catch(report);
};

buildingWindows.layers = (id, field) => {
  const s = store.session;
  const found = s ? buildingOf(s, id) : null;
  if (!found) return;
  import("./layersDialog.ts")
    .then(async (m) => {
      const text = await m.editLayers(`${found.kind.label} Layers`, String(found.values[field] ?? ""), { offsets: found.kind.layerOffsets, sideways: found.kind.layerOffsets });
      if (text !== null && store.session === s) applyBuilding(id, { [field]: text });
    })
    .catch(report);
};

/** What the selection outlines: the outside of each run of selected walls, and each selected closed shape. */
function selectedRings(): { rings: Pt[][]; shapes: string[] } {
  const s = store.session;
  if (!s) return { rings: [], shapes: [] };
  const walls: string[] = [];
  const rings: Pt[][] = [];
  const shapes: string[] = [];
  for (const id of store.selection) {
    const o = s.doc.object(id);
    if (o?.type === WALL) walls.push(id);
    else if (o?.shape) {
      const ring = closedOutline(o.shape);
      if (ring && ring.length >= 3) {
        rings.push(ring);
        shapes.push(id);
      }
    }
  }
  if (walls.length) {
    try {
      rings.push(...wallPolys(s.wallFootprints(walls), false));
    } catch (err) {
      console.warn(err);
    }
  }
  return { rings: rings.filter((r) => r.length >= 3), shapes };
}

const hasOutline = (): boolean => selectedRings().rings.length > 0;

/** Makes a `kind` over each outline the selection gives (walls' outsides, closed shapes), as one undo step. */
function overSelection(kind: BuildingKind): void {
  const layerId = store.activeLayerId;
  const { rings, shapes } = selectedRings();
  if (!layerId || !rings.length) return;
  const made = attempt(`${kind.label} from Selection`, (s) =>
    s.batch(() => {
      const ids = rings.map((ring) => placeOnRing(s, layerId, kind, ring, toolValues(kind), store.activeClassIndex ?? undefined));
      // a shape drawn only to give the outline has done its work; walls stay
      if (shapes.length) s.deleteObjects(shapes);
      return ids;
    }),
  );
  if (made) setSelection(made.value);
}

function rows(): readonly Row[] {
  const kinds = buildingKinds();
  const outlined = kinds.filter((k) => k.pathField && k.closed !== false);
  return [
    { label: "Building Objects…", enabled: open, run: gallery },
    { label: "Place", enabled: open, items: kinds.map((k): Row => ({ label: k.label, enabled: open, run: () => placeKind(k) })) },
    ...outlined.map(
      (k): Row => ({
        label: `${k.label} from Selection`,
        enabled: () => open() && hasOutline(),
        why: whyIn("Select walls or a closed shape first"),
        run: () => overSelection(k),
      }),
    ),
    {
      label: "Object Settings…",
      enabled: () => selected() !== null,
      why: whyIn("Select a stair, slab, roof or other building object first"),
      run: () => {
        const sel = selected();
        if (sel) buildingWindows.settings(sel.id);
      },
    },
  ];
}

registerMenu("AEC", rows);

registerContextRows((under) => {
  const s = store.session;
  const found = s && under ? buildingOf(s, under) : null;
  if (!found || !under) return [];
  const out: Row[] = [{ label: `${found.kind.label} Settings…`, run: () => buildingWindows.settings(under) }];
  if (layersField(found.kind)) out.push({ label: "Edit Layers…", run: () => buildingWindows.layers(under, "Layers") });
  out.push({
    label: `Use for New ${found.kind.label}s`,
    run: () => {
      setToolValues(found.kind, found.values);
      toast(`New ${found.kind.label.toLowerCase()}s start with these settings.`, "info");
    },
  });
  return out;
});

// AEC > Create Objects from Shapes also makes the kinds drawn from an outline
for (const kind of buildingKinds()) {
  if (!kind.pathField || kind.closed === false) continue;
  registerShapeObject({
    label: `Rodeo ${kind.label}`,
    style: kind.blurb,
    make: (s, layerId, ring) => placeOnRing(s, layerId, kind, ring, toolValues(kind), store.activeClassIndex ?? undefined),
  });
}
