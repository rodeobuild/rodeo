// 3D view: the design layers' objects as a WebGL scene (three.js), z up, in world
// millimetres. Objects are merged into one geometry per colour, opacity and texture,
// and into one edge set per colour, so a model of millions of triangles is a few draw
// calls. Each merged array keeps the runs of triangles (or segments) that belong to
// each object: a click maps the hit triangle back to its object, and layer visibility
// rewrites the index buffers. The scene is drawn on demand (camera moves, resizes,
// edits), never in a loop. The Visualization palette's settings (heliodon.ts) choose a
// perspective or orthogonal camera, where the sun stands and whether it casts shadows,
// and the clip cube that cuts the model open; View > Rendering's options how Shaded draws
// (textures, colours, edges, shadows on the ground only, their quality) and the dashes of
// Dashed Hidden Line. The selected objects are drawn over the model in the selection's colour
// (setSelected).

import "./view3d.css";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { lookBackground, lookMouse, lookOwnsKey, onLookView } from "./looks/viewLook.ts";
import { pickNear } from "./pickNear.ts";
import { objectsInBox, type ObjectOnScreen, type ScreenBox } from "./view3dBox.ts";
import { lookCanvas, onLookCanvas, type LookCanvas } from "./looks/canvasLook.ts";
import type { Light3D, Mesh3D, PlacedCloud, ResourceInfo, Vec3 } from "@rodeo.build/vwx";
import { CloudLayer } from "./view3dClouds.ts";
import { CornerShade, FRONT_LAYER, SHADED_LAYER, UNLINED_LAYER, type CutOut } from "./cornerShade.ts";
import { SIDE_LIGHT, viewLight } from "./viewLight.ts";
import { beamGroup, boxReach, disposeBeams, surfaceReaches } from "./beams.ts";
import {
  cornersMatchKeyed,
  dropHeldSet,
  gatherSelectionKeyed,
  newHeldSetKey,
  objectCornersKeyed,
  watchHeldSet,
  type KeyedRunSet,
  type KeyedWorldSet,
  type PickState,
} from "@rodeo.build/geom/meshPick";
import { boxUvsInto, flatNormals, lineDistancesOf, pickChunks } from "@rodeo.build/geom/modelBuild";
import { fillIndex as fillIndexRuns, lightTriangles as lightTriangleRuns, ownUvs as ownUvsInto } from "@rodeo.build/geom/viewIndex";
import { cameraNear, clipPlanes, sceneRadius } from "./view3dFit.ts";
import { PhotoBackdrop, type MatchedPhoto } from "./view3dPhoto.ts";
import { h } from "./dom.ts";
import { GroundGrid, type GroundColours } from "./groundGrid.ts";
import { DEFAULT_VIZ, MAX_LAMPS, sunPlace, type ShadowQuality, type Viz3D } from "./heliodon.ts";
import { ACCENT } from "./renderer.ts";
import { dropMeshEdgesRoom, meshEdges, type MeshEdges } from "./meshEdges.ts";
import { capturePointer } from "./pointerCapture.ts";
import { behindGroups } from "./sameSpot.ts";
import { colourFromPreview, textureBitmap, tintOf } from "./textureTint.ts";

/**
 * Hidden Line: white faces hide the edges behind them; Dashed Hidden Line also dashes those edges.
 * Realistic, Path Traced and AI are drawn by the render feature (setRenderHook); Shaded without one.
 */
export type RenderMode = "shaded" | "textured" | "wireframe" | "hidden" | "dashed" | "sketch" | RealisticMode;
/** AI: the Realistic picture painted by the server's image model once the view rests (features/render/aiLive.ts) */
export type RealisticMode = "realistic" | "pathtraced" | "ai";
/** the modes whose picture is the model's lines */
const isLineMode = (mode: RenderMode): boolean => mode === "wireframe" || mode === "hidden" || mode === "dashed" || mode === "sketch";
/** the standard views; "iso" is Right Isometric */
export type ViewPreset =
  | "top"
  | "bottom"
  | "front"
  | "back"
  | "left"
  | "right"
  | "iso"
  | "leftIso"
  | "rightRearIso"
  | "leftRearIso"
  | "lowerRightIso"
  | "lowerLeftIso"
  | "lowerRightRearIso"
  | "lowerLeftRearIso";

export function isRealistic(mode: RenderMode): mode is RealisticMode {
  return mode === "realistic" || mode === "pathtraced" || mode === "ai";
}

/** What draws the Realistic and Path Traced modes (features/render), with the view's renderer and camera. */
export interface RenderHook {
  /** Draws a frame of `mode` onto the view's canvas; true asks for another frame (a picture still refining). */
  draw(mode: RealisticMode, renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): boolean;
  /**
   * Draws a still Realistic picture through `camera` for a view pane, leaving the live view's render
   * as it is; false while it can't yet (loading, the scene being prepared).
   */
  picture?(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): boolean;
  /**
   * Draws a view pane's Path Traced picture through `camera` straight onto `canvas`, `width` × `height`
   * px, with a renderer of its own (the live view's renderer and camera aren't touched): a sample
   * more each call, the panes refined one at a time. "refining" while it is still refining or
   * waiting its turn (call again), "done" once it has its samples, "unable" when it can't trace
   * (the pane then gets a still Realistic picture).
   */
  tracePane?(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, width: number, height: number): "refining" | "done" | "unable";
  /** No view pane shows Path Traced: what tracePane holds can go. */
  releasePanes?(): void;
}

/** A plane in the model (the working plane): a point on it and its x and y axes, unit and square; x × y is up from it. */
export interface PlaneFrame {
  readonly origin: Vec3;
  readonly x: Vec3;
  readonly y: Vec3;
}

/** A point on a face of the model and the face's normal there, turned toward the viewer, with the object it belongs to. */
export interface FaceHit {
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly objectId: string | null;
}

/** The textured face under the pointer: where it is hit, and the triangle hit with its texture coordinates. */
export interface TextureHit {
  readonly objectId: string | null;
  readonly point: Vec3;
  /** the face's normal, toward the viewer */
  readonly normal: Vec3;
  /** the triangle's three corners, model mm (9 numbers) */
  readonly corners: readonly number[];
  /** (u, v) at each corner in fractions of the image, v up (6 numbers) */
  readonly uvs: readonly number[];
  /** the texture's resource index */
  readonly texture: number;
}

/**
 * A 2D tool drawing in the 3D view, on the active layer's plane (draw3d.ts): it takes the left button's
 * presses, moves and releases, and every move of the pointer over the view, in place of orbiting and
 * picking, and paints its preview over the view.
 */
export interface ViewDrawer {
  down(e: PointerEvent): void;
  move(e: PointerEvent): void;
  up(e: PointerEvent): void;
  /** the pointer left the view, or its press was cancelled */
  leave(): void;
  /** paints over the view on `ctx`, in CSS px of a canvas `width` × `height`: after each frame, and when asked (repaintDrawer) */
  paint(ctx: CanvasRenderingContext2D, width: number, height: number): void;
  /**
   * For a drawer that only has handles to drag (a selected object's grips): whether a press at `e` is
   * on one. It then takes those presses alone, and every other press turns the view and picks as with
   * no drawer; the cursor stays the arrow.
   */
  hit?(e: PointerEvent): boolean;
}

/** Where a model point shows on the canvas (CSS px from its top-left), and how far in front of the camera's near plane it is (≤ 0: behind it, not drawn). */
export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

/** What a tool does with a click on the model in place of picking (View3D.onFacePick). */
export type FacePick = (hit: FaceHit | null, shift: boolean, e: MouseEvent) => void;

/** One merged face group of the model, as a renderer of its own takes it (modelFaces). */
export interface ModelFace {
  /**
   * positions (3 floats a corner, world mm, z up) and uvs when textured, indexed: the first
   * drawRange.count indices are the triangles of the objects on visible layers
   */
  readonly geometry: THREE.BufferGeometry;
  /** CSS hex colour */
  readonly color: string;
  /** 0..1 */
  readonly opacity: number;
  /** ResourceInfo.index of its texture, or -1 */
  readonly texture: number;
  readonly resource: ResourceInfo | null;
  /** its texture's image (sRGB) and transparency mask, once decoded (ensureTextures) */
  readonly map: THREE.Texture | null;
  readonly alphaMap: THREE.Texture | null;
  /** a wall's faces, drawn behind faces lying exactly on them */
  readonly recessed: boolean;
  /**
   * the runs of the triangles of `geometry` (a triangle belongs to the run holding its first corner's vertex over three):
   * each run's first and one-past-last triangle, and the object a run belongs to (inside a top-level group, the object in it; or null)
   */
  readonly runs?: {
    readonly starts: Float64Array;
    readonly ends: Float64Array;
    readonly objectOfRun: (run: number) => string | null;
  };
}

/** Where the camera stands, as a view pane keeps it to come back to: its eye, the point it orbits, its lens and ortho size. */
export interface CameraState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly zoom: number;
  readonly half: number;
  readonly fov: number;
}

/** How a move of the camera goes (View3D.glide). */
export interface GlideOptions {
  /** how long it takes, seconds, given outright or worked out from where it starts and ends; none lands at once */
  readonly seconds: number | ((from: CameraState, to: CameraState) => number);
  /** how it gathers and loses speed, 0 to 1 (smooth when left out) */
  readonly ease?: (t: number) => number;
  /**
   * how far the eye turns about the vertical, radians counter-clockwise seen from above, when that
   * isn't the short way round to where it ends: a turntable's half turn, or a whole one
   */
  readonly turn?: number;
}

/** What a plan shows, for the 3D view to start from or end on (View3D.rise, View3D.settle): the world point in the middle of the view, how much of the model its height covers, and how far the plan is turned (radians counter-clockwise). */
export interface PlanPose {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly rotation: number;
}

/** The lens a perspective view looks at the plan through, degrees: so long that walls stand all but straight up, as a plan draws them. */
const PLAN_LENS = 7;
/** a rise or a settle whose frames take longer than this is cut short: the model is too heavy to move smoothly */
const HEAVY_FRAME_MS = 140;

/** A camera's place as an orbit of its target: which way the eye lies from it in plan, how high it is tilted, and how far off. */
function orbitOf(s: CameraState): { bearing: number; tilt: number; distance: number; upright: boolean } {
  const x = s.position[0] - s.target[0];
  const y = s.position[1] - s.target[1];
  const z = s.position[2] - s.target[2];
  const distance = Math.max(Math.hypot(x, y, z), 1e-9);
  const flat = Math.hypot(x, y);
  // exactly up or down has no bearing of its own (Top and Bottom lean a hair toward the front, and so have one)
  return { bearing: Math.atan2(y, x), tilt: Math.atan2(z, flat), distance, upright: flat < distance * 1e-6 };
}

/**
 * What a drag with the left button does to the view, as the 3D viewing tools set it: orbit about the
 * centre (Flyover), orbit with a click setting the centre (its Interactive Origin), slide across the
 * screen or along the sightline (Translate View), or walk, look around or ride up and down
 * (Walkthrough).
 */
export type Navigation = "orbit" | "origin" | "pan" | "move" | "walk" | "look" | "elevator";

/** How a view pane draws the model: its render mode and projection. */
export interface PaneLook {
  readonly mode: RenderMode;
  readonly projection: Viz3D["projection"];
}

/** A view as a design layer saves it (LayerView): along `toward` (to the viewer), from or at `at`. */
export interface SavedView {
  toward: Vec3;
  at: Vec3;
  perspective: boolean;
}

/** light grey in both themes; the lights and the edge colour are tuned for it */
const BACKGROUND = 0xe6e7ea;
/** behind the model with the sun off: a stage at night */
const NIGHT_BACKGROUND = 0x0b0d12;
const EDGE_COLOR = 0x2a2e36;
/** how much of that colour a grayed layer's lines keep over the background */
const GRAYED_LINES = 0.2;
/** Sketch: a pencil grey on paper, each edge drawn twice, each stroke's ends moved up to this many CSS px */
const PAPER = 0xfbfaf6;
const PENCIL = 0x34373d;
const SKETCH_WOBBLE = [2.2, 1.6];
const CLIP_COLOR = 0x2f6fdb;
/** a sun of one's own shining straight at a face, in three.js's units (a light object's 100 %); the view's own light is in viewLight.ts */
const SUN_INTENSITY = 2.6;
/** the sky's tints, bright side and dark, and the side light's: a little cool in the shade, a little warm in the light */
const SKY_TINT = 0xfbfcff;
const GROUND_TINT = 0xf1f3fa;
const SIDE_TINT = 0xfffdf8;
/** how long the view rests before the light objects nearest it are chosen again */
const LAMP_SETTLE_MS = 250;
/** what a light object at 100 % gives at 1 m, as candela (distances are mm): the sun's light, a quarter of it at 2 m */
const LAMP_CANDELA = SUN_INTENSITY * 1000 ** 2;
/**
 * With the sun off, light objects are drawn this much brighter (5 stops), as a camera opens up at night:
 * a fixture 6 m away, about 3 % of the sun, then lights what it hits about as the sun would.
 */
const NIGHT_LAMP_GAIN = 32;
/** the beams in haze against what their lamps light: the view draws without a tone curve, so less than a render's */
const VIEW_BEAMS = 0.35;
/**
 * while the sun casts shadows, so do this many light objects of each kind: a directional one and the
 * spots and point light nearest where the view looks (a shadow map each, a point light's six)
 */
const SHADOW_LAMPS: Readonly<Record<Light3D["kind"], number>> = { directional: 1, spot: 2, point: 1 };
const SUN_SHADOW_MAP = 4096;
const LAMP_SHADOW_MAP = 2048;
const POINT_SHADOW_MAP = 1024;
/** the shadow maps at each Shaded Options shadow quality, as a share of the sizes above */
const SHADOW_SCALE: Readonly<Record<ShadowQuality, number>> = { low: 0.25, medium: 0.5, high: 1, veryHigh: 2 };
/** On ground only: the ground's shadows, over the background */
const GROUND_SHADOW = 0.3;
/** the most dashes and gaps of a dash style Dashed Hidden Line takes */
const MAX_DASHES = 8;
/** a wider spot's shadow takes in the middle of its cone, this many radians from its axis */
const SPOT_SHADOW_HALF_ANGLE = (75 * Math.PI) / 180;
/** image size assumed for a texture that does not give one (mm) */
const DEFAULT_IMAGE_MM = 1000;
/** a face group's transform when it is not moved: the world corners are then read as they are */
const IDENTITY_MATRIX = new THREE.Matrix4();
/** where a texture's mask is grey enough to cut the face away (0 black, 1 white) */
const CUTOUT_ALPHA = 0.5;
/** pointer travel (CSS px) that still counts as a click rather than a drag: a mouse's, and a finger's, which wobbles more */
const CLICK_SLOP = 4;
/** the navigations whose left drag the view steers itself */
const STEERED: ReadonlySet<Navigation> = new Set(["move", "walk", "look", "elevator"]);
/** a steered drag goes the model's radius in this many CSS px */
const STEER_PX = 300;
/** and turns this many radians a px */
const TURN_PER_PX = 0.005;
/** looking round tilts no nearer straight up or down than this, radians */
const MAX_PITCH = THREE.MathUtils.degToRad(85);
const TAP_SLOP = 10;
/** two taps this close in time (ms) and space (CSS px) are a double tap, which orbits about the point as a double-click does */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 24;
const EMPTY = new Float32Array(0);

/** camera direction from the model centre for each preset (z up). Top is a hair off vertical so the look-at stays defined; screen up is then +y. */
/** the ground grid's lines on the view's own background, and on the night's */
const GROUND_BY_DAY: GroundColours = { line: [0.2, 0.23, 0.3], minor: 0.1, major: 0.22 };
const GROUND_AT_NIGHT: GroundColours = { line: [0.7, 0.76, 0.9], minor: 0.07, major: 0.16 };
/** the working plane's grid, x axis and y axis */
const PLANE_GRID_COLOR = 0x7f8a99;
/** the edges and faces a tool has chosen */
const HIGHLIGHT_LINE_COLOR = 0xff6a00;
/** how strongly the selection's colour tints its faces, and shows its edges where faces hide them */
const SELECTION_TINT = 0.18;
const SELECTION_THROUGH = 0.35;
/** past this many triangles (or edge segments) the selection's faces go untinted (its edges unmarked), so selecting all of a huge model stays quick */
const SELECTION_CAP = 4_000_000;
const PLANE_X_COLOR = 0xe5484d;
const PLANE_Y_COLOR = 0x30a46c;

const VIEW_DIRS: Record<ViewPreset, [number, number, number]> = {
  top: [0, -0.001, 1],
  // from below, x to the right and the front at the top
  bottom: [0, -0.001, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  // the isometrics: from above (or below) a corner, seeing the sides named
  iso: [1, -1, 1],
  leftIso: [-1, -1, 1],
  rightRearIso: [1, 1, 1],
  leftRearIso: [-1, 1, 1],
  lowerRightIso: [1, -1, -1],
  lowerLeftIso: [-1, -1, -1],
  lowerRightRearIso: [1, 1, -1],
  lowerLeftRearIso: [-1, 1, -1],
};

/** A run of consecutive triangles (or edge segments) of one object inside a merged array. */
interface Run {
  readonly start: number;
  readonly end: number;
  readonly obj: number;
  /** the object inside a top-level group they belong to (Mesh3D.partId), as an index into partIds; -1 for none */
  readonly part: number;
}

/** A run list as the pure picking loops take it (meshPick.ts): 4 numbers a run (object, part, start, end). */
function flatRuns(runs: readonly Run[]): Int32Array {
  // kept per run list (a group's runs are built once and read after; a list that grew is flattened again, and the runs
  // themselves are read-only), so each visibility change and light step doesn't flatten them again
  const kept = flatRunsOf.get(runs);
  if (kept && kept.length === runs.length * 4) return kept;
  const out = new Int32Array(runs.length * 4);
  runs.forEach((r, i) => {
    out[4 * i] = r.obj;
    out[4 * i + 1] = r.part;
    out[4 * i + 2] = r.start;
    out[4 * i + 3] = r.end;
  });
  flatRunsOf.set(runs, out);
  return out;
}
const flatRunsOf = new WeakMap<readonly Run[], Int32Array>();

/** A mesh's or lines' merged positions (its position attribute). */
function positionsOf(geometry: THREE.BufferGeometry): Float32Array {
  return geometry.getAttribute("position").array as Float32Array;
}

// ---- drawing lighter while the view moves ------------------------------------------------
// A model too heavy for the graphics card turns in jerks: each frame of a drag takes a good part
// of a second. So each frame is timed on the GPU (paceProbe), and while the view moves and frames
// are slow it is drawn lighter, step by step (MOVING): at fewer pixels, then with a share of each
// object's triangles. The moment the view rests it is drawn in full again. A card that keeps up
// never leaves the first step, so nothing changes there.

/** the GPU taking longer than this over a frame is slow (ms): two such frames running while the view moves, and it is drawn a step lighter */
const SLOW_FRAME_MS = 45;
/** quicker than this is fast: after RECOVER_FRAMES of them running the view is drawn a step less light again */
const FAST_FRAME_MS = 12;
const RECOVER_FRAMES = 40;
/** the most frames to wait before trying a step less light, after tries that went slow again */
const RECOVER_FRAMES_MOST = 1280;
/** a step back that is slow again within this long (ms) was a wrong try: the next waits twice the frames */
const RECOVER_TRIED_MS = 5000;
/** the view is at rest once it hasn't moved for this long (ms) */
const REST_MS = 200;
/** how often a frame's fence is looked at (ms), and when it is given up on */
const PROBE_MS = 4;
const PROBE_GIVE_UP_MS = 3000;
/**
 * how the view is drawn while it moves, lighter step by step: first without the shade where faces
 * meet (`corners`), then `ratio` of the screen's pixels a point, then `detail` share of each object's triangles
 */
const MOVING: readonly { readonly corners: boolean; readonly ratio: number; readonly detail: number }[] = [
  { corners: true, ratio: 1, detail: 1 },
  { corners: false, ratio: 1, detail: 1 },
  { corners: false, ratio: 0.5, detail: 1 },
  { corners: false, ratio: 0.5, detail: 0.5 },
  { corners: false, ratio: 0.5, detail: 0.25 },
  { corners: false, ratio: 0.5, detail: 0.125 },
];
/** the most detail a lighter step draws, which sizes each group's lighter index */
const LIGHT_DETAIL_MOST = 0.5;
/** the fewest pixels a point while the view moves, whatever the screen's */
const MOVING_RATIO_LEAST = 0.75;

/** how many triangles of one run share a box when a ray is cast (PickBoxes) */
const PICK_CHUNK = 64;

/**
 * Boxes over a face group's triangles, each run's in chunks of PICK_CHUNK. A ray under the pointer
 * is tested against the boxes first and only against the triangles of the boxes it passes through,
 * so a click on a model of a million triangles tests a few hundred of them.
 */
interface PickBoxes {
  /** each chunk's first triangle, and the one past its last */
  readonly start: Uint32Array;
  readonly end: Uint32Array;
  /** the object each chunk's run belongs to (Run.obj) */
  readonly obj: Uint32Array;
  /** each chunk's box: its least x, y, z, then its greatest */
  readonly box: Float32Array;
  /** each run's box, laid out the same */
  readonly whole: ArrayLike<number>;
}

/** What a merged geometry was made of and what was worked out from it: carried over to the next model when its meshes are the very same ones (build). */
interface Merged {
  readonly key: string;
  readonly meshes: readonly Mesh3D[];
  /** the image size its texture coordinates were made with, null when it has none */
  readonly imageSize: number | null;
  /** what it adds to each layer's box: least x, y, z, then greatest */
  readonly boxes: ReadonlyMap<string, number[]>;
  /** its index holds every run, as when all its objects are visible */
  whole: boolean;
}

/** One merged shaded mesh: every triangle of one colour, opacity and texture. */
interface FaceGroup {
  readonly merged: Merged;
  readonly mesh: THREE.Mesh;
  readonly index: THREE.BufferAttribute;
  readonly runs: Run[];
  readonly pick: PickBoxes;
  /** the group's runs and positions as the module keeps them under its key (meshPick.ts's keyed calls); dropped with the group */
  readonly held: KeyedRunSet;
  readonly texture: number;
  /** drawn a little further back: a wall's faces, and a solid that a later one takes the place of (sameSpot.ts) */
  recessed: boolean;
  /** the directions the texture does not repeat in ("u", "v", "uv"), or "" when it repeats both ways: see faceKey */
  readonly clamp: string;
  /** its texture is cut out by a mask (plants, image props): drawn textured in Shaded too, as a card it would be wrong */
  readonly cutout: boolean;
  readonly shaded: THREE.MeshLambertMaterial;
  /** only when the texture has an image; its map is set once the image decodes */
  readonly textured: THREE.MeshLambertMaterial | null;
  /** white, for Shaded without colours; made when first needed */
  plain: THREE.MeshLambertMaterial | null;
  /**
   * the same faces with a share of each object's triangles, drawn while the view moves and frames
   * are slow (MOVING): a geometry of the same attributes with an index of its own, made when first
   * needed. `detail` and `serial` say what the index holds: the share, and the objects shown then
   * (modelSerial). "none" when every object in the group is too small to draw less of.
   */
  light: { readonly geometry: THREE.BufferGeometry; readonly index: THREE.BufferAttribute; count: number; detail: number; serial: number } | "none" | null;
  /** the lines of its meshes that hold no edges (meshEdges.ts), found the first time a line mode is on; freed with the group */
  meshLines: readonly MeshLines[] | null;
}

/** Lines found for the meshes of a face group. */
type MeshLines = Pick<EdgeGroup, "merged" | "index" | "runs" | "held"> & { readonly geometry: THREE.BufferGeometry; readonly kind: keyof MeshEdges };

/** One merged edge set: every edge segment of one colour. */
interface EdgeGroup {
  readonly merged: Merged;
  readonly lines: THREE.LineSegments;
  readonly index: THREE.BufferAttribute;
  readonly runs: Run[];
  /** the segments' runs and positions as the module keeps them under its key; dropped with the group */
  readonly held: KeyedRunSet;
  /** which of a mesh's own lines these are, found from its faces (meshEdges.ts): shown in the line modes alone, the facets in Wireframe alone; null for edges the objects hold */
  readonly found: keyof MeshEdges | null;
  /** the same segments drawn dashed where faces hide them (Dashed Hidden Line), made when first needed */
  dashed: THREE.LineSegments | null;
  /** the same segments as Sketch's pencil strokes, one per pass, made when first needed */
  sketch: THREE.LineSegments[] | null;
}

interface FaceBuild {
  readonly meshes: Mesh3D[];
  /** the last model's group of the same meshes, whose geometry is used again */
  kept: FaceGroup | null;
  readonly color: string;
  readonly opacity: number;
  readonly recessed: boolean;
  readonly texture: number;
  readonly clamp: string;
  readonly imageSize: number;
  /** each mesh's place among the model's */
  readonly order: number[];
  /** any of its objects has edges of its own */
  edged: boolean;
  tris: number;
  fill: number;
  positions: Float32Array;
  uvs: Float32Array | null;
  readonly runs: Run[];
}

interface EdgeBuild {
  readonly meshes: Mesh3D[];
  kept: EdgeGroup | null;
  segs: number;
  fill: number;
  positions: Float32Array;
  readonly runs: Run[];
  /** the box of its lines on each layer: least x, y, z, then greatest */
  readonly boxes: Map<string, number[]>;
}

/** Whether two pictures are the same bytes in the same place: a resource read again gives new views of the record's own bytes, which never change. */
function sameBytes(a: Uint8Array | null | undefined, b: Uint8Array | null | undefined): boolean {
  return a === b || (!!a && !!b && a.buffer === b.buffer && a.byteOffset === b.byteOffset && a.byteLength === b.byteLength);
}

/** Whether two resource lists hold the same textures, in all the lists say of each. */
function sameTextures(a: readonly ResourceInfo[], b: readonly ResourceInfo[]): boolean {
  const texturesOf = (list: readonly ResourceInfo[]): ResourceInfo[] => list.filter((r) => r.kind === "texture").sort((x, y) => x.index - y.index);
  const [was, now] = [texturesOf(a), texturesOf(b)];
  const rest = ({ image: _i, mask: _m, preview: _p, ...facts }: ResourceInfo): string => JSON.stringify(facts);
  return was.length === now.length && was.every((r, i) => {
    const n = now[i]!;
    return r === n || (sameBytes(r.image, n.image) && sameBytes(r.mask, n.mask) && sameBytes(r.preview, n.preview) && rest(r) === rest(n));
  });
}

const BUTTON = { orbit: THREE.MOUSE.ROTATE, pan: THREE.MOUSE.PAN, zoom: THREE.MOUSE.DOLLY } as const;

export class View3D {
  /** Called on a click: the object under the pointer (null for empty space) and whether Shift was held. */
  onPick: ((objectId: string | null, additive: boolean) => void) | null = null;
  /**
   * Called when a box drawn over the view is let go: the box in CSS pixels of the canvas, whether it was drawn
   * leftwards (a crossing, as in 2D) and whether it adds to the selection (Shift was held).
   */
  onBox: ((box: ScreenBox, crossing: boolean, additive: boolean) => void) | null = null;
  /** Called for a right-click that did not drag the view: at the pointer, in client pixels. */
  onMenu: ((clientX: number, clientY: number) => void) | null = null;
  /** the box being drawn: its pointer, where it began and where it is, and whether Shift held it to add */
  private box: { readonly id: number; readonly x0: number; readonly y0: number; x1: number; y1: number; moved: boolean; readonly additive: boolean } | null = null;
  private boxEl: HTMLElement | null = null;
  /** a right press under way: where it began, whether it has dragged, and the point a contextmenu event gave (macOS sends it on the press) */
  private rightPress: { x: number; y: number; moved: boolean; menuAt: { x: number; y: number } | null } | null = null;
  /** a right button let go: whether it dragged, for a contextmenu event that comes after the release (Windows) */
  private rightEnd: { moved: boolean } | null = null;
  /** a middle press with Ctrl or Cmd held orbits, as Vectorworks does (applyButtons) */
  private middleOrbit = false;
  /** the navigation's viewing flag (setNavigation): a viewing tool's drag is the tool's, so it orbits */
  private viewingNav = false;
  /** the view's hint for a drag, as the look has the buttons (also its tooltip) */
  private hint = "";
  /** the door or window whose opening a point of `owner`'s face is in, or null (openingIn3d.ts); set by the app */
  openingOf: ((owner: string, point: { readonly x: number; readonly y: number; readonly z: number }) => string | null) | null = null;
  /** While set, a click on the model calls this with the face under it (null over empty space) instead of picking; the cursor is a crosshair. */
  get onFacePick(): FacePick | null {
    return this.facePick;
  }
  set onFacePick(pick: FacePick | null) {
    this.facePick = pick;
    this.canvas.classList.toggle("picking", pick !== null);
  }
  private facePick: FacePick | null = null;
  /** the 2D tool drawing in the view, and the pointer of its press under way */
  private drawer: ViewDrawer | null = null;
  private drawPress: number | null = null;
  /** the canvas the drawer paints on, over the view, made the first time one is set */
  private drawLayer: HTMLCanvasElement | null = null;
  private drawFrame = 0;
  /** the 2D objects lying on their layers' planes, and those selected (setFlatLines) */
  private flatLines: THREE.LineSegments[] = [];
  /** faces, edges and content shown by the last visibility pass, for the "No 3D objects" message */
  private modelItems = 0;
  /** the ground under the model, in the editor's own layout */
  private readonly groundGrid = new GroundGrid();
  /** the working plane's grid and axes, when one is shown */
  private planeGrid: THREE.Group | null = null;
  /** the look's construction-plane grid (Rhino's viewports), built for the plane and size the view needs */
  private lookGrid: { readonly plane: LookGridPlane; readonly level: number; readonly lines: THREE.LineSegments } | null = null;
  private readonly offLookCanvas: () => void;
  /** the look's axes through the origin (SketchUp's: a solid positive half, a dotted negative one), built when the look shows them */
  private lookAxes: THREE.LineSegments[] | null = null;
  /** the look's sky above the horizon, a screen-filling quad whose colour follows the camera's view */
  private lookSky: THREE.Mesh | null = null;

  private readonly host: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly empty: HTMLElement;
  private readonly scene = new THREE.Scene();
  private readonly persp = new THREE.PerspectiveCamera(DEFAULT_VIZ.lens, 1, 1, 1000);
  private readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1000);
  /** the camera in use, as the projection chooses */
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = this.persp;
  /** half the orthogonal camera's height at zoom 1, world mm */
  private orthoHalf = 1000;
  private aspect = 1;
  private readonly sun = new THREE.DirectionalLight(0xffffff, SUN_INTENSITY);
  /** the view's own light besides its sun (viewLight.ts): from above, and from the side */
  private readonly sky = new THREE.HemisphereLight(SKY_TINT, GROUND_TINT);
  private readonly side = new THREE.HemisphereLight(SIDE_TINT, 0x000000);
  /** the drawing's light objects, as the Visualization palette lets them light the model */
  private readonly lamps = new THREE.Group();
  /** the spots' beams in haze (Viz3D.haze) */
  private readonly beams = new THREE.Group();
  private beamKey = "";
  private beamLights: readonly Light3D[] = [];
  private lights: readonly Light3D[] = [];
  /** the light objects lighting the model now, by id, so moving the view rebuilds them only when that changes */
  private lampIds = "";
  private lampTimer = 0;
  /** white faces for the hidden-line modes, a recessed face's set further back */
  private readonly hiddenFaces = [hiddenMaterial(false), hiddenMaterial(true)];
  /** the same in the paper's colour, for Sketch */
  private readonly paperFaces = [hiddenMaterial(false, PAPER), hiddenMaterial(true, PAPER)];
  /** Sketch's strokes: the edges with their ends wobbled, differently in each pass */
  private readonly sketchMaterials = SKETCH_WOBBLE.map((px, pass) => sketchMaterial(px, pass));
  private readonly dashedMaterial = new THREE.LineDashedMaterial({
    color: EDGE_COLOR,
    dashSize: 50,
    gapSize: 40,
    // only where something nearer hides the edge
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
    transparent: true,
  });
  /** the dashes and gaps the dashed edges' shader steps through (mm, alternating), and how many */
  private readonly dashUniforms = { dashes: { value: new Array<number>(MAX_DASHES).fill(0) }, dashCount: { value: 0 } };
  /** On ground only: a plane under the visible model that shows only the shadows falling on it */
  /** Dashed Hidden Line's dash style's dashes and gaps (mm), or null for dashes a share of the model's size */
  private dashes: readonly number[] | null = null;
  private readonly ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: GROUND_SHADOW }));
  private readonly clipPlanes = Array.from({ length: 6 }, () => new THREE.Plane());
  private readonly clipBox = new THREE.Box3();
  private readonly clipHelper = new THREE.Box3Helper(this.clipBox, CLIP_COLOR);
  /** The perspective camera's near plane for the model's size alone (clipPlanes); syncNear moves it out when the camera is far off. */
  private clipNear = 0;
  private viz: Viz3D = DEFAULT_VIZ;
  private readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  /** the pale lines of grayed layers; made before the others', as three draws a frame's opaque materials in the order they were made, so in Wireframe the others go over them */
  private readonly grayedMaterial = new THREE.LineBasicMaterial({ color: EDGE_COLOR });
  private readonly edgeMaterial = new THREE.LineBasicMaterial({ color: EDGE_COLOR });
  private readonly resizeObserver: ResizeObserver;
  private readonly layerBoxes = new Map<string, THREE.Box3>();
  private readonly modelBox = new THREE.Box3();
  /** features' geometry shown with the model (Site Context), each with its design layer and box */
  private readonly content = new Map<THREE.Object3D, { layer: string; box: THREE.Box3 }>();
  private readonly textures = new Map<number, THREE.Texture>();
  /** the textures' transparency masks, by the same index */
  private readonly masks = new Map<number, THREE.Texture>();
  /** copies of the textures and masks whose faces do not repeat, by index, direction and kind (see textureFor) */
  private readonly clamped = new Map<string, THREE.Texture>();
  /** the image and mask bytes each texture was decoded from, by index: it is kept through a new model whose resource still has them */
  private readonly textureBytes = new Map<number, { readonly image: Uint8Array; readonly mask: Uint8Array | undefined; readonly tint: string | null }>();
  /**
   * the materials of the model before, freed once the new model has drawn: freed first, the shader
   * programs they share with the new model's would go with them and be compiled again
   */
  private retired: THREE.Material[] = [];
  private readonly loading = new Set<number>();
  private readonly faceByMesh = new Map<THREE.Object3D, FaceGroup>();
  /** darkens where faces meet, once the model is drawn; made when first needed */
  private corners: CornerShade | null = null;
  /** the point-cloud objects, as GL points */
  private readonly clouds = new CloudLayer();
  private resourceByIndex = new Map<number, ResourceInfo>();
  private faces: FaceGroup[] = [];
  private edges: EdgeGroup[] = [];
  private objectIds: string[] = [];
  /** the numbers of the ids in objectIds and partIds: they stay the same from one model to the next, so a group carried over needs no new ones */
  private readonly objectNumbers = new Map<string, number>();
  private readonly partNumbers = new Map<string, number>();
  /** the last model's groups while the next is built (setModel), by merge key */
  private readonly lastFaces = new Map<string, FaceGroup>();
  private readonly lastEdges = new Map<string, EdgeGroup>();
  /** the objects inside top-level groups the model draws (Mesh3D.partId), numbered as Run.part numbers them */
  private partIds: string[] = [];
  private highlightLines: THREE.LineSegments[] = [];
  private objectLayer: (string | undefined)[] = [];
  private objectVisible = new Uint8Array(0);
  /** the selection's faces are left untinted (showSelectedPlain) */
  private selectedPlain = false;
  /** the objects selected, with the objects inside them (setSelected) */
  private selected: ReadonlySet<string> = new Set();
  /** the highlight is to be gathered again before it is drawn: the selection, the model or the layers shown have changed */
  private selectionStale = false;
  /** whether the highlight has faces to tint, and edges to draw */
  private selectionHasFaces = false;
  private selectionHasEdges = false;
  /** the selection's highlight, drawn after the model in every mode: its faces tinted, its edges faint where faces hide them, its edges */
  private readonly selectionScene = new THREE.Scene();
  private readonly selectionFaces = new THREE.MeshBasicMaterial({ transparent: true, opacity: SELECTION_TINT, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  private readonly selectionThrough = new THREE.LineBasicMaterial({ transparent: true, opacity: SELECTION_THROUGH, depthTest: false, depthWrite: false, toneMapped: false });
  private readonly selectionLines = new THREE.LineBasicMaterial({ transparent: true, toneMapped: false });
  private readonly selectionTint = new THREE.Mesh(new THREE.BufferGeometry(), this.selectionFaces);
  private readonly selectionEdges = new THREE.LineSegments(new THREE.BufferGeometry(), this.selectionLines);
  /** the same segments as selectionEdges, drawn through the faces */
  private readonly selectionHidden = new THREE.LineSegments(this.selectionEdges.geometry, this.selectionThrough);
  /** the visible layers; null until setVisibleLayers is called, meaning all of them */
  private visibleLayers: ReadonlySet<string> | null = null;
  /** those of them whose lines are pale in the line modes, as the plan ghosts them */
  private grayedLayers: ReadonlySet<string> = new Set();
  /** which objects are on one (applyVisibility), null when no visible object is */
  private objectGrayed: Uint8Array | null = null;
  /** the edge groups hold the grayed layers' lines apart (showLines) */
  private linesGrayed = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private mode: RenderMode = "shaded";
  private shown = false;
  private disposed = false;
  private framed = false;
  /** the matched photo behind the model, and the camera it shows with (matchPhoto) */
  private backdrop: { readonly picture: PhotoBackdrop; readonly eye: THREE.Vector3; readonly target: THREE.Vector3; readonly still: () => boolean } | null = null;
  /** Escape takes the matched photo away, outside a box or a field */
  private readonly photoKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || document.querySelector(".menu-dialog-backdrop") || (e.target instanceof Element && e.target.closest("input, select, textarea, .menu-panel"))) return;
    this.dropPhoto();
    this.requestRender();
  };
  /** what the model on the GPU was made of (setModel); null when there is none */
  private modelOf: { readonly meshes: readonly Mesh3D[]; readonly resources: readonly ResourceInfo[]; readonly clouds: number } | null = null;
  /** the next model set is framed, as the first is (frameNextModel) */
  private frameNext = false;
  /** bumped on every rebuild and on dispose, so late texture decodes are dropped */
  private serial = 0;
  private frameId = 0;
  /** the move under way (glide): its number, bumped to stop it, its frame, and who to tell how it ended */
  private glideId = 0;
  private glideFrame = 0;
  private glideDone: ((landed: boolean) => void) | null = null;
  /** where a rise from the plan ends: a hand that takes the view part-way takes it from there, not through the plan's long lens */
  private riseTo: CameraState | null = null;
  /** set while the view sinks back into the plan (settle): the plan has the page already, and this is the camera the view keeps */
  private settling: { readonly keep: CameraState } | null = null;
  /** the press under way: where its first pointer went down, and whether another came down since (then it is no click) */
  private press: { id: number; x: number; y: number; touch: boolean; more: boolean } | null = null;
  /** the pointers down now */
  private readonly down = new Set<number>();
  /** what a left drag does (setNavigation) */
  private nav: Navigation = "orbit";
  /** stops following View › Work Like's mouse and background (looks/viewLook.ts) */
  private readonly offLook: () => void;
  /** a left drag the view steers itself (walk, look, ride, move along the sightline): its pointer and where it was last */
  private steer: { id: number; x: number; y: number } | null = null;
  /** the last tap of a finger, for a double tap */
  private lastTap: { x: number; y: number; at: number } | null = null;
  /** the pointer that came down last is a finger (a double click from one is a double tap, counted here) */
  private fingerDown = false;
  /** what the docked palettes cover of the canvas's sides, in CSS px; the view centres in the rest */
  private insets = { left: 0, right: 0 };
  private hook: RenderHook | null = null;
  private modelSerial = 0;
  private textureSerial = 0;
  /** bumped by render mode, light and Visualization changes (lookVersion) */
  private lookSerial = 0;
  /** a pane's realistic picture drew as Shaded while its renderer got ready: the next frame asks for it again */
  private pictureWaits = false;
  /** the texture decodes under way, by index */
  private readonly decoding = new Map<number, Promise<void>>();
  /** the pixels a point the view is drawn at when at rest */
  private baseRatio = 1;
  /** when the camera last moved, and whether a press that has moved it is still down */
  private movedAt = -Infinity;
  private dragging = false;
  private restTimer = 0;
  /**
   * Drawing lighter while the view moves (MOVING): the step in use; the slow and fast frames
   * running; the fast frames a step back waits for, and when one was last tried; frames to pass
   * over after a change of step (its first sends new buffers); and what the last two frames at rest took.
   */
  private readonly pace = { step: 0, slow: 0, fast: 0, recover: RECOVER_FRAMES, easedAt: -Infinity, skip: 0, full: [0, 0] };
  /** the frame being timed on the GPU: its fence, when it was drawn, and how */
  private probe: { readonly sync: WebGLSync; readonly at: number; readonly moving: boolean; readonly step: number } | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    this.offLook = onLookView(() => {
      this.applyButtons();
      this.requestRender();
    });
    // a look's grid colours or its grid switch changed: the grid is built again when next drawn
    this.offLookCanvas = onLookCanvas(() => {
      this.dropLookGrid();
      this.dropLookAxes();
      this.applyVisibility();
      this.requestRender();
    });
    this.persp.up.set(0, 0, 1);
    this.ortho.up.set(0, 0, 1);
    this.sun.shadow.mapSize.set(SUN_SHADOW_MAP, SUN_SHADOW_MAP);
    this.sun.shadow.bias = -0.0003;
    this.clipHelper.visible = false;
    this.ground.receiveShadow = true;
    this.ground.visible = false;
    // the model's up is z
    this.sky.position.set(0, 0, 1);
    this.side.position.set(...SIDE_LIGHT);
    this.lightSky();
    this.scene.add(this.sky, this.side, this.sun, this.sun.target, this.lamps, this.beams, this.clipHelper, this.ground);
    // the selection's highlight: tint, then the faint edges, then the edges; never culled, as its geometry is swapped
    this.selectionTint.renderOrder = 0;
    this.selectionHidden.renderOrder = 1;
    this.selectionEdges.renderOrder = 2;
    for (const o of [this.selectionTint, this.selectionHidden, this.selectionEdges]) o.frustumCulled = false;
    this.selectionScene.add(this.selectionTint, this.selectionHidden, this.selectionEdges);
    this.scene.add(this.clouds.group);
    this.dashedMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.dashes = this.dashUniforms.dashes;
      shader.uniforms.dashCount = this.dashUniforms.dashCount;
      shader.fragmentShader = dashedShader(shader.fragmentShader);
    };
    this.applyDashes();
    this.applyLineRender();

    this.canvas = h("canvas", {
      cls: "view3d-canvas",
      // focusable, so the walk keys reach it
      attrs: { tabindex: "0" },
    });
    this.controls = new OrbitControls(this.camera, this.canvas);
    // the wheel zooms towards the point under the cursor, as in the plan
    this.controls.zoomToCursor = true;
    // one finger orbits; two pinch to zoom and drag to pan (the defaults, written out so the touch layout is plain)
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    // the mouse buttons as Rodeo, or the look View › Work Like has chosen, has them
    this.applyButtons();
    this.controls.addEventListener("change", () => {
      this.movedAt = performance.now();
      if (this.down.size > 0) this.dragging = true;
      this.requestRender();
      this.queueLamps();
      // a drag that moves the view closes the hand; a click that picks leaves the arrow
      if (this.down.size > 0) this.canvas.classList.add("moving");
    });
    // a press or the wheel takes the view from a move under way (glide), which stops where it is
    this.canvas.addEventListener("pointerdown", () => this.stopGlide(), true);
    // before the view's own press handling (OrbitControls' listener is on the canvas too, and a box press must not turn the view)
    this.canvas.addEventListener(
      "pointerdown",
      (e) => {
        this.rightEnd = null;
        if (e.button === 2) this.rightPress = { x: e.clientX, y: e.clientY, moved: false, menuAt: null };
        // Ctrl or Cmd with the middle button orbits in the look that has it (Vectorworks); the press sets the button for its own drag
        if (e.button === 1 && (e.ctrlKey || e.metaKey) && lookMouse()?.left === "select") {
          this.middleOrbit = true;
          this.applyButtons();
        }
        if (!this.boxPress(e)) return;
        e.stopImmediatePropagation();
        this.box = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, moved: false, additive: lookMouse() === null || e.shiftKey };
        capturePointer(this.canvas, e.pointerId);
        this.canvas.focus({ preventScroll: true });
      },
      true,
    );
    this.canvas.addEventListener("wheel", () => this.stopGlide(), { capture: true, passive: true });
    this.canvas.addEventListener("pointerdown", (e) => {
      // a 2D tool draws with the left button (a mouse's or a pen's); fingers still orbit
      if (this.drawer && e.button === 0 && e.pointerType !== "touch" && this.down.size === 0 && (!this.drawer.hit || this.drawer.hit(e))) {
        // a handle's drag is not the view's: the view holds still until it ends
        if (this.drawer.hit) this.controls.enabled = false;
        this.drawPress = e.pointerId;
        capturePointer(this.canvas, e.pointerId);
        this.canvas.focus({ preventScroll: true });
        this.drawer.down(e);
        return;
      }
      if (this.down.size === 0) {
        this.press = e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch", more: false } : null;
      } else if (this.press) {
        // a second finger (or pointer) makes the press a gesture, not a click
        this.press.more = true;
      }
      this.down.add(e.pointerId);
      this.steer = e.button === 0 && this.down.size === 1 && STEERED.has(this.nav) ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
      this.fingerDown = e.pointerType === "touch";
      // every finger reports its lift here, even one that slides off the canvas before it lifts
      capturePointer(this.canvas, e.pointerId);
      this.canvas.focus({ preventScroll: true });
    });
    // Flyover: a double-click makes the point under it the centre the view orbits about (a finger's double tap does too, see release)
    this.canvas.addEventListener("dblclick", (e) => {
      // a drawing tool's double-click is its own (it ends a polyline)
      if (!this.fingerDown && (!this.drawer || this.drawer.hit)) this.orbitAbout(e);
    });
    this.canvas.addEventListener("keydown", (e) => {
      if (this.walk(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    this.canvas.addEventListener("pointermove", (e) => {
      const box = this.box;
      if (box && e.pointerId === box.id) {
        box.x1 = e.clientX;
        box.y1 = e.clientY;
        if (Math.hypot(e.clientX - box.x0, e.clientY - box.y0) > CLICK_SLOP) box.moved = true;
        this.paintBox();
        return;
      }
      if (this.rightPress && Math.hypot(e.clientX - this.rightPress.x, e.clientY - this.rightPress.y) > CLICK_SLOP) this.rightPress.moved = true;
      // the drawing tool follows the pointer, but not while another button turns or slides the view
      if (this.drawer && e.pointerType !== "touch" && (this.drawPress === e.pointerId || this.down.size === 0)) this.drawer.move(e);
      const steer = this.steer;
      if (!steer || steer.id !== e.pointerId) return;
      this.steerBy(e.clientX - steer.x, e.clientY - steer.y);
      steer.x = e.clientX;
      steer.y = e.clientY;
      this.canvas.classList.add("moving");
    });
    this.canvas.addEventListener("pointerup", (e) => {
      if (this.box && e.pointerId === this.box.id) {
        this.finishBox(e);
        return;
      }
      if (e.button === 2 && this.rightPress) this.endRight();
      if (this.drawPress === e.pointerId) {
        this.drawPress = null;
        this.drawer?.up(e);
        this.controls.enabled = true;
        return;
      }
      this.release(e, false);
    });
    this.canvas.addEventListener("pointercancel", (e) => {
      if (this.box && e.pointerId === this.box.id) {
        this.box = null;
        this.hideBox();
        return;
      }
      if (e.button === 2) this.rightPress = null;
      if (this.drawPress === e.pointerId) {
        this.drawPress = null;
        this.drawer?.leave();
        this.controls.enabled = true;
        return;
      }
      this.release(e, true);
    });
    // the object menu opens for a right-click that did not drag the view. macOS sends this event on the press and Windows on
    // the release, so the menu waits for the release when the button is still down (endRight)
    this.canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (this.rightPress) {
        this.rightPress.menuAt = { x: e.clientX, y: e.clientY };
        return;
      }
      const end = this.rightEnd;
      this.rightEnd = null;
      // a drag that turned or panned the view leaves no menu; a Ctrl-click on a Mac, or the keyboard's menu key, has no press to wait for
      if (end?.moved) return;
      this.onMenu?.(e.clientX, e.clientY);
    });
    this.canvas.addEventListener("pointerleave", () => {
      if (this.drawPress === null) this.drawer?.leave();
    });

    this.empty = h("div", {
      cls: "view3d-empty",
      text: "No 3D objects on visible layers",
      attrs: { role: "status" },
    });
    this.stage = h("div", { cls: "view3d-stage" }, this.canvas, this.empty);
    host.append(this.stage);
    // hidden until show(), so the 2D canvas under the host stays in view
    host.hidden = true;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.updateClipping();
  }

  get visible(): boolean {
    return this.shown && !this.settling;
  }

  /** Shows the view, creating the WebGL context on first use. Throws when WebGL is unavailable. */
  show(): void {
    if (this.disposed) return;
    if (this.settling) this.hide();
    this.ensureRenderer();
    this.shown = true;
    this.host.hidden = false;
    this.resize();
    this.requestRender();
  }

  /** Creates the WebGL context without showing the view, so pictures can be drawn (a floating view pane). Throws when WebGL is unavailable. */
  prepare(): void {
    if (!this.disposed) this.ensureRenderer();
  }

  hide(): void {
    this.stopGlide();
    if (this.settling) {
      this.placeCamera(this.settling.keep);
      this.controls.update();
      this.settling = null;
    }
    this.host.style.opacity = "";
    this.host.inert = false;
    this.shown = false;
    this.host.hidden = true;
    if (this.frameId !== 0) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
  }

  /**
   * Replaces the whole model and frees the GPU memory of the old one; a point cloud drawn before whose points are
   * the same stays on the GPU. The camera keeps its place after the first model.
   */
  setModel(meshes: Mesh3D[], resources: ResourceInfo[], clouds: readonly PlacedCloud[] = []): void {
    if (this.disposed) return;
    // an edit that changed nothing seen in 3D (a line drawn in plan, a new layer) leaves what is on the GPU, and a picture being traced goes on
    if (this.framed && !this.frameNext && this.isShown(meshes, resources, clouds)) return;
    this.clearModel(true);
    try {
      // the light objects' shadows are fitted to the model: they come again with its lights
      this.lampIds = "";
      this.resourceByIndex = new Map(resources.map((r): [number, ResourceInfo] => [r.index, r]));
      // a texture whose image the new model's resources still hold is kept: after an edit its picture is not decoded and sent to the GPU again
      this.dropTextures((idx, from) => {
        const res = this.resourceByIndex.get(idx);
        return !res || !from || !sameBytes(res.image, from.image) || !sameBytes(res.mask, from.mask) || tintOf(res) !== from.tint;
      });
      this.build(meshes);
      this.clouds.set(clouds);
      this.applyDashes();
      this.applyClip();
      this.updateClipping();
      const any = meshes.length + clouds.length > 0;
      if (!this.framed && any) this.setView("iso");
      else if (this.frameNext && any) this.fit();
      if (any) this.frameNext = false;
      this.applyVisibility();
      for (const idx of this.textures.keys()) this.showTexture(idx);
      this.loadTextures();
      this.applyMode();
      this.selectionStale = true;
      this.modelOf = { meshes, resources, clouds: clouds.length };
    } catch (err) {
      // a model that failed part way is not kept: its geometry is freed and the view stays empty
      this.clearModel();
      throw err;
    }
  }

  /** Whether this is the model shown: the very same meshes, their textures as they were, and no point clouds (each edit reads those anew). */
  private isShown(meshes: readonly Mesh3D[], resources: readonly ResourceInfo[], clouds: readonly PlacedCloud[]): boolean {
    const was = this.modelOf;
    if (!was || was.clouds > 0 || clouds.length > 0 || was.meshes.length !== meshes.length || meshes.length === 0) return false;
    for (let i = 0; i < meshes.length; i++) if (was.meshes[i] !== meshes[i]) return false;
    if (was.resources === resources) return true;
    // the list comes anew with any resource (a worksheet, a hatch): the 3D draws with the textures in it
    if (!sameTextures(was.resources, resources)) return false;
    this.resourceByIndex = new Map(resources.map((r): [number, ResourceInfo] => [r.index, r]));
    this.modelOf = { ...was, resources };
    return true;
  }

  /** Lets go of the model shown, its pictures and its highlight: its drawing is closed, or another is in front and shown in 2D. */
  letGo(): void {
    if (this.disposed || (this.faces.length === 0 && this.edges.length === 0 && this.resourceByIndex.size === 0)) return;
    this.setModel([], []);
    this.dropTextures(() => true);
    this.freeRetired();
    this.selected = new Set();
    this.buildSelection();
    // three keeps the last geometry it drew (its numbers too) until it draws another
    this.renderer?.resetState();
  }

  /** Hides the objects on layers that are not in `ids`; in the line modes those on `grayed` layers are drawn pale. */
  setVisibleLayers(ids: ReadonlySet<string>, grayed: ReadonlySet<string> = new Set()): void {
    const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((id) => b.has(id));
    if (this.visibleLayers && same(this.visibleLayers, ids) && same(this.grayedLayers, grayed)) return;
    this.visibleLayers = new Set(ids);
    this.grayedLayers = new Set(grayed);
    // what is visible is what the light objects' shadows are fitted to
    this.lampIds = "";
    this.applyVisibility();
    this.applyLights();
  }

  /** The drawing's light objects (Light3D), which light the model while the Visualization palette says so. */
  setLights(lights: readonly Light3D[]): void {
    // an edited drawing's lights come anew, changed or moved: light the model with them again
    if (lights !== this.lights) this.lampIds = "";
    this.lights = lights;
    this.lookSerial++;
    this.applyLights();
  }

  /** How the model is drawn (View > Rendering, the View bar's Render pop-up). */
  get renderMode(): RenderMode {
    return this.mode;
  }

  setMode(mode: RenderMode): void {
    // a mesh's own lines are marked when it is selected in the line modes alone (buildSelection)
    if (isLineMode(mode) !== isLineMode(this.mode)) this.selectionStale = true;
    this.mode = mode;
    this.lookSerial++;
    this.loadTextures(isRealistic(mode));
    this.applyMode();
    this.requestRender();
  }

  /** Gives the Realistic and Path Traced modes their renderer (null: they draw as Shaded). */
  setRenderHook(hook: RenderHook | null): void {
    this.hook = hook;
    this.requestRender();
  }

  /** Bumped when the model's geometry or what of it is visible changes. */
  get modelVersion(): number {
    return this.modelSerial;
  }

  /** Bumped when a texture's image decodes. */
  get textureVersion(): number {
    return this.textureSerial;
  }

  /** Bumped when anything a picture of the model shows changes: the model, what is visible, textures, render mode, lights, the Visualization settings. */
  get lookVersion(): number {
    return this.modelSerial + this.textureSerial + this.lookSerial;
  }

  /** The model's face groups, with what each draws of the visible objects. */
  modelFaces(): ModelFace[] {
    return this.faces.map((g) => ({
      geometry: g.mesh.geometry,
      // a texture without an image (a procedural shader) shows its preview's average colour
      color: `#${(g.textured?.userData.ready && !this.textures.has(g.texture) ? g.textured.color : g.shaded.color).getHexString()}`,
      opacity: g.shaded.opacity,
      texture: g.texture,
      resource: this.resourceByIndex.get(g.texture) ?? null,
      map: this.textureFor(this.textures, g.texture, g.clamp, "map"),
      alphaMap: this.textureFor(this.masks, g.texture, g.clamp, "mask"),
      recessed: g.recessed,
      runs: this.ownerRuns(g.runs),
    }));
  }

  /**
   * A face group's runs as the owner lookup takes them: each run's first and one-past-last triangle, and the
   * object a run belongs to. Inside a top-level group that is the object in it (its part), so each piece of a
   * grouped building counts as its own.
   */
  private ownerRuns(runs: readonly Run[]): NonNullable<ModelFace["runs"]> {
    const ids = this.objectIds;
    const parts = this.partIds;
    const starts = new Float64Array(runs.length);
    const ends = new Float64Array(runs.length);
    runs.forEach((run, i) => {
      starts[i] = run.start;
      ends[i] = run.end;
    });
    return {
      starts,
      ends,
      objectOfRun: (r) => {
        const run = runs[r];
        return (run.part >= 0 ? parts[run.part] : undefined) ?? ids[run.obj] ?? null;
      },
    };
  }

  /** The features' geometry shown with the model (Site Context) on visible layers. */
  visibleContent(): THREE.Object3D[] {
    return [...this.content].filter(([, c]) => this.isLayerVisible(c.layer)).map(([obj]) => obj);
  }

  /** The drawing's light objects that are on, on visible layers, whatever the Visualization palette says. */
  visibleLights(): Light3D[] {
    return this.lights.filter((l) => l.on && l.brightness > 0 && this.isLayerVisible(l.layerId));
  }

  /** Decodes every texture's image and mask, whatever the mode; resolves once they are done (or failed). */
  async ensureTextures(): Promise<void> {
    this.loadTextures(true);
    await Promise.all(this.decoding.values());
  }

  setView(preset: ViewPreset): void {
    this.frameView(new THREE.Vector3(...VIEW_DIRS[preset]));
  }

  /** Frames the visible model looking along `toward` (from the model to the viewer), as a standard view does. */
  frameFrom(toward: Vec3): void {
    this.frameView(new THREE.Vector3(...toward));
  }

  /**
   * Looks as a saved view does, along `toward` (from the view to the viewer): a perspective from its
   * eye `at`, an orthogonal view centred on `at` when that lies near the model (else fitted). The
   * projection is set apart (setViz).
   */
  lookAs(view: SavedView): void {
    const toward = new THREE.Vector3(...view.toward);
    if (!(toward.lengthSq() > 0)) return;
    toward.normalize();
    const at = new THREE.Vector3(...view.at);
    this.frameView(toward.clone());
    const box = this.visibleBox();
    if (view.perspective) {
      // look ahead as far as the model's centre lies, so orbiting turns about it
      const ahead = Math.max(box.getCenter(new THREE.Vector3()).sub(at).dot(toward) * -1, 1000);
      this.camera.position.copy(at);
      this.controls.target.copy(at).addScaledVector(toward, -ahead);
    } else if (box.clone().expandByScalar(box.getSize(new THREE.Vector3()).length() / 2).containsPoint(at)) {
      const shift = at.clone().sub(this.controls.target);
      this.camera.position.add(shift);
      this.controls.target.add(shift);
    }
    this.controls.update();
    this.requestRender();
  }

  /**
   * Looks through a camera (the Visualization palette's Cameras): in perspective from `eye` toward
   * `target`, seeing `angle`° across a picture `aspect` times as wide as it is high. Orbiting then
   * turns about the target; a standard view or fit goes back to the usual lens.
   */
  lookThrough(eye: Vec3, target: Vec3, angle: number, aspect: number): void {
    if (this.camera !== this.persp) return;
    this.stopGlide();
    this.framed = true;
    this.updateClipping();
    const half = THREE.MathUtils.degToRad(Math.min(Math.max(angle, 1), 170) / 2);
    this.persp.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / Math.max(aspect, 0.1)));
    this.persp.updateProjectionMatrix();
    this.persp.position.set(...eye);
    this.controls.target.set(...target);
    this.controls.update();
    this.requestRender();
  }

  /**
   * View › Match Photo…: the perspective camera at `eye` looking at `target`, with `photo` behind the
   * model for as long as the view keeps that camera (and `still` holds).
   */
  matchPhoto(eye: Vec3, target: Vec3, photo: MatchedPhoto, still: () => boolean): void {
    if (this.camera !== this.persp) return;
    this.stopGlide();
    this.dropPhoto();
    this.framed = true;
    const backdrop = { picture: new PhotoBackdrop(photo), eye: new THREE.Vector3(...eye), target: new THREE.Vector3(...target), still };
    this.backdrop = backdrop;
    this.updateClipping();
    this.persp.position.copy(backdrop.eye);
    this.controls.target.copy(backdrop.target);
    this.controls.update();
    this.fitCameras(this.host.clientWidth, this.host.clientHeight);
    // as the controls left them
    backdrop.eye.copy(this.persp.position);
    backdrop.target.copy(this.controls.target);
    window.addEventListener("keydown", this.photoKey, true);
    this.requestRender();
  }

  private dropPhoto(): void {
    if (!this.backdrop) return;
    window.removeEventListener("keydown", this.photoKey, true);
    this.backdrop.picture.dispose();
    this.backdrop = null;
  }

  /** Takes the matched photo away once the camera is no longer the one it was matched with: orbit, pan, zoom, any other view. */
  private checkPhoto(): void {
    const b = this.backdrop;
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!b || w === 0 || h === 0) return;
    const near = 1e-6 * b.eye.distanceTo(b.target);
    const { left, right } = this.clearSides;
    if (
      this.camera !== this.persp ||
      !b.still() ||
      this.persp.position.distanceTo(b.eye) > near ||
      this.controls.target.distanceTo(b.target) > near ||
      Math.abs(this.persp.fov - b.picture.lens(w - left - right, h)) > 1e-6
    )
      this.dropPhoto();
  }

  /** Draws the model with the matched photo behind it. */
  private overPhoto(render: () => void): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!this.backdrop || w === 0 || h === 0) {
      render();
      return;
    }
    const { left, right } = this.clearSides;
    this.scene.background = this.backdrop.picture.picture(w, h, w / 2 + (left - right) / 2, w - left - right, this.baseRatio, this.background());
    try {
      render();
    } finally {
      this.scene.background = null;
    }
  }

  /** The view as a layer saves it: the screen's axes in the model, and the eye (perspective) or the centre (orthogonal). */
  currentView(): SavedView & { right: Vec3; up: Vec3 } {
    this.camera.updateMatrixWorld();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const toward = new THREE.Vector3();
    this.camera.matrixWorld.extractBasis(right, up, toward);
    // exactly at right angles, whatever the float error
    toward.normalize();
    right.addScaledVector(toward, -right.dot(toward)).normalize();
    up.crossVectors(toward, right);
    const at = this.camera === this.persp ? this.camera.position : this.controls.target;
    const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
    return { right: v3(right), up: v3(up), toward: v3(toward), at: v3(at), perspective: this.camera === this.persp };
  }

  /** The camera as it stands now (a view pane keeps it while another pane has the view). */
  cameraState(): CameraState {
    if (this.settling) return this.settling.keep;
    const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
    return { position: v3(this.camera.position), target: v3(this.controls.target), zoom: this.ortho.zoom, half: this.orthoHalf, fov: this.persp.fov };
  }

  /** Puts the camera where `state` says, in the projection the view has now. */
  setCameraState(state: CameraState): void {
    this.stopGlide();
    this.placeCamera(state);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Moves the camera to where `change` puts it (a standard view, a fit, an eye and target) over
   * `seconds` rather than at once, as a hand on the mouse would take it there: the eye turns about
   * the vertical and tilts while the point it orbits slides across, the distance changing evenly
   * in steps of scale, so a swing round the model never cuts through it or tips over its top.
   * Resolves true once it has landed exactly where `change` put it, false when something took the
   * view first (a press, the wheel, another change of view), which leaves it where it had got to.
   * A view that isn't shown, a move too small to see, and Reduce Motion land at once.
   */
  glide(change: () => void, opts: GlideOptions): Promise<boolean> {
    this.stopGlide();
    const from = this.cameraState();
    change();
    // `change` may have begun a move of its own
    this.stopGlide();
    const to = this.cameraState();
    const a = orbitOf(from);
    const b = orbitOf(to);
    // the short way round, unless told how far to turn; from or to straight up or down, the other end's bearing
    let turn = opts.turn ?? Math.atan2(Math.sin(b.bearing - a.bearing), Math.cos(b.bearing - a.bearing));
    if (opts.turn === undefined && (a.upright || b.upright)) turn = 0;
    const startBearing = opts.turn === undefined && a.upright ? b.bearing : a.bearing;
    const slide = Math.hypot(to.target[0] - from.target[0], to.target[1] - from.target[1], to.target[2] - from.target[2]);
    const still =
      Math.abs(turn) < 1e-4 &&
      Math.abs(b.tilt - a.tilt) < 1e-4 &&
      slide < 1e-6 * Math.max(a.distance, b.distance, 1) &&
      Math.abs(Math.log(b.distance / a.distance)) < 1e-4 &&
      Math.abs(to.fov - from.fov) < 1e-3 &&
      Math.abs(Math.log((to.half * from.zoom) / (from.half * to.zoom))) < 1e-4;
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const seconds = typeof opts.seconds === "function" ? opts.seconds(from, to) : opts.seconds;
    if (!this.shown || still || reduced || !(seconds > 0) || typeof requestAnimationFrame !== "function") {
      this.requestRender();
      return Promise.resolve(true);
    }
    const id = ++this.glideId;
    const ease = opts.ease ?? ((t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2));
    const mix = (x: number, y: number, e: number): number => x + (y - x) * e;
    /** what an orthogonal view shows, top to bottom: it changes in steps of scale, as the distance does */
    const span = (s: CameraState): number => s.half / s.zoom;
    const start = performance.now();
    this.placeCamera(from);
    this.controls.update();
    return new Promise<boolean>((resolve) => {
      this.glideDone = resolve;
      const step = (now: number): void => {
        if (id !== this.glideId) return;
        const t = Math.min(1, (now - start) / (seconds * 1000));
        if (t >= 1) {
          this.placeCamera(to);
          this.controls.update();
          this.requestRender();
          this.glideDone = null;
          resolve(true);
          return;
        }
        const e = ease(t);
        const target: Vec3 = [mix(from.target[0], to.target[0], e), mix(from.target[1], to.target[1], e), mix(from.target[2], to.target[2], e)];
        const distance = a.distance * (b.distance / a.distance) ** e;
        const bearing = startBearing + turn * e;
        const tilt = mix(a.tilt, b.tilt, e);
        const flat = Math.cos(tilt) * distance;
        const half = span(from) * (span(to) / span(from)) ** e;
        this.placeCamera({
          position: [target[0] + Math.cos(bearing) * flat, target[1] + Math.sin(bearing) * flat, target[2] + Math.sin(tilt) * distance],
          target,
          zoom: 1,
          half,
          fov: mix(from.fov, to.fov, e),
        });
        this.controls.update();
        this.requestRender();
        this.glideFrame = requestAnimationFrame(step);
      };
      this.glideFrame = requestAnimationFrame(step);
    });
  }

  /** Stops a move under way (glide) where it is: the view was taken by a hand or by another change. A rise from the plan ends where it was going. */
  stopGlide(): void {
    const done = this.glideDone;
    if (!done) return;
    this.glideId++;
    this.glideDone = null;
    cancelAnimationFrame(this.glideFrame);
    const to = this.riseTo;
    if (to) {
      this.riseTo = null;
      this.host.style.opacity = "";
      this.placeCamera(to);
      this.controls.update();
      this.requestRender();
    }
    done(false);
  }

  /** The camera over a plan, seeing what it shows: straight down through a long lens, the orbit point as high as `level`. */
  private overPlan(plan: PlanPose, level: number): CameraState {
    const half = Math.max(plan.height, 1e-6) / 2;
    // as far back as the lens needs, within how far the camera may stand off this model
    const lens = Math.max(PLAN_LENS, 2 * THREE.MathUtils.radToDeg(Math.atan(half / (0.9 * this.controls.maxDistance))));
    const distance = half / Math.tan(THREE.MathUtils.degToRad(lens / 2));
    // a hair toward the foot of the plan, which keeps its top at the top of the view
    const lean = distance * 1e-4;
    return {
      position: [plan.x - Math.sin(plan.rotation) * lean, plan.y - Math.cos(plan.rotation) * lean, level + distance],
      target: [plan.x, plan.y, level],
      zoom: 1,
      half,
      fov: lens,
    };
  }

  /**
   * The plan stands up into the model: the view, just shown, starts straight over what the plan
   * shows and swings to where it looks now over `seconds`, fading in over the plan as it leaves.
   */
  rise(plan: PlanPose, seconds: number): Promise<boolean> {
    this.stopGlide();
    const to = this.cameraState();
    const from = this.overPlan(plan, to.target[2]);
    this.riseTo = to;
    // slow away from the plan, so the two stay in register while one fades into the other
    const ease = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    return this.swing(from, to, seconds, ease, (t) => {
      this.host.style.opacity = t >= 0.4 ? "" : String(t / 0.4);
    }).then((landed) => {
      if (landed) this.riseTo = null;
      return landed;
    });
  }

  /**
   * The model lies down into the plan, which has the page already: the view swings over what the plan
   * shows and fades into it, then hides, its camera as it was. Hidden at once for all but the eye.
   */
  settle(plan: PlanPose, seconds: number): void {
    this.stopGlide();
    if (!this.shown || this.settling) return;
    const from = this.cameraState();
    this.settling = { keep: from };
    this.host.inert = true;
    // off at once and slow at the end, for the same reason
    const ease = (t: number): number => 1 - (1 - t) ** 3;
    void this.swing(from, this.overPlan(plan, from.target[2]), seconds, ease, (t) => {
      this.host.style.opacity = t <= 0.55 ? "" : String(1 - (t - 0.55) / 0.45);
    }).then((landed) => {
      if (landed) this.hide();
    });
  }

  /**
   * Swings the camera from one place to another whose lenses may differ: what the view covers at the
   * orbit point changes evenly in steps of scale, the eye standing as far off as its lens needs. The
   * clock starts once the first frame is drawn, and a model too heavy to move smoothly lands early.
   */
  private swing(from: CameraState, to: CameraState, seconds: number, ease: (t: number) => number, each: (t: number) => void): Promise<boolean> {
    const id = ++this.glideId;
    const a = orbitOf(from);
    const b = orbitOf(to);
    const turn = Math.atan2(Math.sin(b.bearing - a.bearing), Math.cos(b.bearing - a.bearing));
    const flat = this.camera === this.ortho;
    const tan = (fov: number): number => Math.tan(THREE.MathUtils.degToRad(fov / 2));
    /** half of what the view covers at the orbit point, top to bottom */
    const cover = (s: CameraState, distance: number): number => (flat ? s.half / s.zoom : distance * tan(s.fov));
    const small = cover(from, a.distance);
    const large = cover(to, b.distance);
    const mix = (x: number, y: number, e: number): number => x + (y - x) * e;
    const place = (e: number): void => {
      const half = small * (large / small) ** e;
      // the orbit point slides in step with the change of scale, so the two ends stay put
      const k = Math.abs(large / small - 1) < 1e-6 ? e : (half - small) / (large - small);
      const target: Vec3 = [mix(from.target[0], to.target[0], k), mix(from.target[1], to.target[1], k), mix(from.target[2], to.target[2], k)];
      const fov = mix(from.fov, to.fov, e);
      const distance = flat ? mix(a.distance, b.distance, e) : half / tan(fov);
      const bearing = a.bearing + turn * e;
      const tilt = mix(a.tilt, b.tilt, e);
      const out = Math.cos(tilt) * distance;
      this.placeCamera({ position: [target[0] + Math.cos(bearing) * out, target[1] + Math.sin(bearing) * out, target[2] + Math.sin(tilt) * distance], target, zoom: 1, half, fov });
      this.controls.update();
      this.requestRender();
    };
    place(0);
    each(0);
    return new Promise<boolean>((resolve) => {
      this.glideDone = resolve;
      let start = 0;
      let last = 0;
      let heavy = 0;
      const step = (now: number): void => {
        if (id !== this.glideId) return;
        // the first frame drawn may have compiled shaders and sent the model to the GPU: the clock starts after it
        if (last !== 0 && start === 0) start = now;
        else if (start !== 0 && now - last > HEAVY_FRAME_MS) heavy++;
        last = now;
        const t = start === 0 ? 0 : heavy >= 2 ? 1 : Math.min(1, (now - start) / (seconds * 1000));
        const e = ease(t);
        each(t);
        if (t < 1) {
          place(e);
          this.glideFrame = requestAnimationFrame(step);
          return;
        }
        this.placeCamera(to);
        this.controls.update();
        this.requestRender();
        this.glideDone = null;
        resolve(true);
      };
      this.glideFrame = requestAnimationFrame(step);
    });
  }

  /** Whether a move (glide) is under way. */
  get gliding(): boolean {
    return this.glideDone !== null;
  }

  /**
   * Turns the eye about the vertical through the point it orbits, `degrees` counter-clockwise seen
   * from above, keeping its height and distance (a turntable's turn).
   */
  turnAbout(degrees: number): void {
    this.stopGlide();
    const target = this.controls.target;
    const offset = this.camera.position.clone().sub(target);
    offset.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(degrees));
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(target);
    this.controls.update();
    this.updateClipping();
    this.requestRender();
  }

  /** Where the camera would stand for a standard view framing the visible model in a picture `width` × `height`; the view stays as it is. */
  presetState(preset: ViewPreset, width: number, height: number): CameraState {
    return this.framedState(VIEW_DIRS[preset], width, height);
  }

  /** The standard view `state` looks from: its eye in that view's direction from the point it orbits, within a hair; null when it is in none. */
  standardViewOf(state: CameraState): ViewPreset | null {
    const toward = new THREE.Vector3(...state.position).sub(new THREE.Vector3(...state.target));
    if (!(toward.lengthSq() > 0)) return null;
    toward.normalize();
    for (const [preset, dir] of Object.entries(VIEW_DIRS) as [ViewPreset, [number, number, number]][]) {
      // within about 0.8°
      if (toward.dot(new THREE.Vector3(...dir).normalize()) > 0.9999) return preset;
    }
    return null;
  }

  /** Where the camera would stand looking along `toward` (from the model to the eye), framing the visible model in a picture `width` × `height`; the view stays as it is. */
  framedState(toward: Vec3, width: number, height: number): CameraState {
    const was = this.cameraState();
    const wasFramed = this.framed;
    const aspect = this.aspect;
    this.aspect = width > 0 && height > 0 ? width / height : aspect;
    this.frameView(new THREE.Vector3(...toward));
    // the view itself is left as it was, framed or not
    this.framed = wasFramed;
    const framed = this.cameraState();
    // the ortho size that frames it too, as frameView gives it, whichever projection the view has
    const distance = Math.hypot(...framed.position.map((v, i) => v - framed.target[i]));
    const state = { ...framed, half: distance * Math.tan(THREE.MathUtils.degToRad(this.viz.lens / 2)), zoom: 1 };
    this.aspect = aspect;
    this.placeCamera(was);
    this.controls.update();
    return state;
  }

  /**
   * Draws the model as seen from `state` onto `canvas` (a 2D canvas, at its own size, or `size` px
   * exactly when given: a movie's frame), in `look`'s render mode and projection (Realistic as Shaded
   * while the render feature gets ready); the view itself is drawn again as it was. Path Traced
   * refines a sample a call with the render feature's own renderer, the view left alone: true while
   * it wants calling again. `clear` draws it on that colour in place of the view's own background
   * (Render Bitmap's alpha, from a picture on black and one on white).
   */
  picture(
    state: CameraState,
    canvas: HTMLCanvasElement,
    look: PaneLook = { mode: this.mode, projection: this.viz.projection },
    size?: { readonly width: number; readonly height: number },
    clear?: number,
  ): boolean {
    const renderer = this.renderer;
    const w = size?.width ?? canvas.clientWidth;
    const h = size?.height ?? canvas.clientHeight;
    // drawn while the view is hidden too, for a floating view pane
    if (!renderer || w === 0 || h === 0) return false;
    if (look.mode === "pathtraced" && this.hook?.tracePane) {
      const traced = this.tracePane(state, canvas, look, w, h);
      if (traced !== "unable") return traced === "refining";
    }
    const was = this.cameraState();
    const live = this.camera;
    const mode = this.mode;
    // the picture's own projection and render mode, for this picture only
    this.camera = look.projection === "orthogonal" ? this.ortho : this.persp;
    if (look.mode !== mode) {
      this.mode = look.mode;
      // its textures load once, a picture drawn again as each arrives
      if (look.mode === "textured" || look.mode === "shaded") this.loadTextures();
      this.applyMode();
    }
    const ratio = renderer.getPixelRatio();
    // a picture of a given size is drawn at that size, not the screen's pixel ratio times it
    const scale = size ? 1 : ratio;
    if (size) renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    this.setAspect(w / h);
    this.placeCamera(state);
    this.camera.updateMatrixWorld();
    renderer.setClearColor(clear ?? this.background());
    this.placeSun();
    this.syncLookGrid();
    this.syncLookAxes();
    this.syncNear();
    // Realistic and Path Traced from the render feature, the view's own Shaded picture until it is ready
    const realistic = isRealistic(this.mode) && this.hook !== null;
    if (!(realistic && this.hook?.picture?.(renderer, this.camera))) {
      if (realistic) this.pictureWaits = true;
      // a pane's picture has the ground as the view does; a picture made for a file has the model alone
      this.withGround(() => renderer.render(this.scene, this.camera), size === undefined && clear === undefined);
      this.shadeCorners(renderer);
    }
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d")?.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
    if (clear !== undefined) renderer.setClearColor(this.background());
    if (this.mode !== mode) {
      this.mode = mode;
      this.applyMode();
    }
    if (size) renderer.setPixelRatio(ratio);
    this.camera = live;
    this.placeCamera(was);
    this.resize();
    this.draw();
    return false;
  }

  /**
   * Square pictures `size` px a side, 90° across, from `eye` along each of `faces` (its direction and
   * the picture's up, world z up), in Shaded as the Shaded Options have it: a cube of them round the
   * eye for Export Panorama. Lit as the view is lit now; the view is drawn again as it was.
   */
  cubePictures(eye: Vec3, faces: readonly { readonly dir: Vec3; readonly up: Vec3 }[], size: number): HTMLCanvasElement[] {
    const renderer = this.renderer;
    if (!renderer) return [];
    const mode = this.mode;
    if (mode !== "shaded") {
      this.mode = "shaded";
      this.applyMode();
    }
    const cam = new THREE.PerspectiveCamera(90, 1, this.clipNear, this.persp.far);
    cam.position.set(...eye);
    const ratio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.setClearColor(BACKGROUND);
    this.placeSun();
    const out = faces.map((f) => {
      cam.up.set(...f.up);
      cam.lookAt(eye[0] + f.dir[0], eye[1] + f.dir[1], eye[2] + f.dir[2]);
      cam.updateMatrixWorld();
      renderer.render(this.scene, cam);
      const canvas = h("canvas", { attrs: { width: String(size), height: String(size) } });
      canvas.getContext("2d")?.drawImage(renderer.domElement, 0, 0, size, size);
      return canvas;
    });
    if (this.mode !== mode) {
      this.mode = mode;
      this.applyMode();
    }
    renderer.setPixelRatio(ratio);
    this.resize();
    this.draw();
    return out;
  }

  /** A Path Traced pane's picture through `state`'s camera, by the render feature; the view's canvas, camera and mode stay as they are. */
  private tracePane(state: CameraState, canvas: HTMLCanvasElement, look: PaneLook, w: number, h: number): "refining" | "done" | "unable" {
    const hook = this.hook;
    if (!hook?.tracePane) return "unable";
    const was = this.cameraState();
    const live = this.camera;
    this.camera = look.projection === "orthogonal" ? this.ortho : this.persp;
    this.setAspect(w / h);
    this.placeCamera(state);
    this.camera.updateMatrixWorld();
    try {
      return hook.tracePane(canvas, this.camera, Math.round(w * (this.renderer?.getPixelRatio() ?? 1)), Math.round(h * (this.renderer?.getPixelRatio() ?? 1)));
    } finally {
      this.camera = live;
      this.placeCamera(was);
      this.fitCameras(this.host.clientWidth, this.host.clientHeight);
    }
  }

  /** No pane shows Path Traced now: the render feature lets go of what it traced them with. */
  releasePanes(): void {
    this.hook?.releasePanes?.();
  }

  /** Sets the eye, looking at the orbit point, the lens and ortho size (not the controls, nor a frame). */
  private placeCamera(state: CameraState): void {
    this.camera.position.set(...state.position);
    this.controls.target.set(...state.target);
    this.camera.lookAt(this.controls.target);
    this.ortho.zoom = state.zoom;
    this.orthoHalf = state.half;
    this.persp.fov = state.fov;
    this.setOrthoFrustum();
    this.ortho.updateProjectionMatrix();
    this.persp.updateProjectionMatrix();
    this.updateClipping();
  }

  /** Gives both cameras the picture's shape. */
  private setAspect(aspect: number): void {
    this.aspect = aspect;
    this.persp.aspect = aspect;
    this.setOrthoFrustum();
    for (const cam of [this.persp, this.ortho]) {
      cam.clearViewOffset();
      cam.updateProjectionMatrix();
    }
  }

  /** Takes the Visualization palette's settings: projection, sun, shadows, ambient light and clip cube. */
  setViz(v: Viz3D): void {
    const projection = v.projection !== this.viz.projection;
    const lens = v.lens !== this.viz.lens;
    const level = v.twoPoint !== this.viz.twoPoint;
    const oblique = v.oblique !== this.viz.oblique;
    const quality = v.shaded.shadowQuality !== this.viz.shaded.shadowQuality;
    const lamps = v.lights !== this.viz.lights || v.shadows !== this.viz.shadows || quality || (v.sun === "off") !== (this.viz.sun === "off") || v.haze !== this.viz.haze;
    const look = v.shaded !== this.viz.shaded || v.shadows !== this.viz.shadows;
    const lineRender = v.lineRender !== this.viz.lineRender;
    this.viz = v;
    if (quality) {
      const size = this.shadowMap(SUN_SHADOW_MAP);
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      // the light objects' shadows are made again at their new size
      this.lampIds = "";
    }
    this.lookSerial++;
    if (lens) this.setLens(v.lens);
    if (projection) this.setProjection(v.projection);
    if (projection || level) this.keepLevel();
    if (oblique) {
      // the plain orthogonal frustum again, sheared afresh as it is drawn
      this.ortho.updateProjectionMatrix();
      this.requestRender();
    }
    if (lamps) this.applyLights();
    this.lightSky();
    this.sun.castShadow = v.shadows;
    if (v.shadows) for (const f of this.faces) this.giveNormals(f.mesh.geometry);
    if (look) {
      this.loadTextures();
      this.applyMode();
    }
    if (lineRender) this.applyLineRender();
    this.applyClip();
    this.requestRender();
  }

  /**
   * Dashed Hidden Line's dashes and gaps in mm, alternating (a dash style's, at the scale it is drawn
   * at), or null for the view's own. The first MAX_DASHES are used; an odd number runs twice.
   */
  setDashes(dashes: readonly number[] | null): void {
    this.dashes = dashes;
    this.applyDashes();
    this.lookSerial++;
    this.requestRender();
  }

  /** Gives the dashed edges' shader the dash style's dashes, or dashes a fixed share of the model's size. */
  private applyDashes(): void {
    const radius = this.modelRadius();
    const own = [radius / 120, radius / 200];
    let d = this.dashes && this.dashes.length > 0 && this.dashes.every((v) => v >= 0) ? [...this.dashes] : own;
    if (d.length % 2 === 1) d = [...d, ...d];
    d = d.slice(0, MAX_DASHES);
    if (!(d.reduce((a, b) => a + b, 0) > 0)) d = own;
    // a dot (a dash of no length) still shows, as a short dash
    const dot = Math.max(...d) * 0.05;
    d = d.map((v, i) => (i % 2 === 0 ? Math.max(v, dot) : v));
    const u = this.dashUniforms;
    d.forEach((v, i) => (u.dashes.value[i] = v));
    u.dashCount.value = d.length;
    // the shader's period is dashSize + gapSize
    this.dashedMaterial.dashSize = d[0];
    this.dashedMaterial.gapSize = d.reduce((a, b) => a + b, 0) - d[0];
  }

  /** Dashed Hidden Line's hidden edges in Line Render Options' shade: from the edges' own grey towards white. */
  private applyLineRender(): void {
    const shade = Math.max(0, Math.min(1, this.viz.lineRender.dashShade));
    // mixed as the screen mixes them, in sRGB
    const e = new THREE.Color(EDGE_COLOR).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const mix = (c: number) => c + (1 - c) * shade;
    this.dashedMaterial.color.setRGB(mix(e.r), mix(e.g), mix(e.b), THREE.SRGBColorSpace);
    this.lookSerial++;
  }

  /** A shadow map's size at Shaded Options' shadow quality, `base` px at High, as far as the graphics card allows. */
  private shadowMap(base: number): number {
    return Math.min(base * SHADOW_SCALE[this.viz.shaded.shadowQuality], this.renderer?.capabilities.maxTextureSize ?? base * 2);
  }

  /** A face group's white material, for Shaded without colours, cut by the clip cube as the others are. */
  private plainOf(g: FaceGroup): THREE.MeshLambertMaterial {
    if (!g.plain) {
      g.plain = faceMaterial("#ffffff", g.shaded.opacity, g.recessed);
      g.plain.clippingPlanes = g.shaded.clippingPlanes;
    }
    return g.plain;
  }

  /** Keeps the view's centre, and fitting, in the part of the canvas the docked palettes leave clear. */
  setInsets(insets: { left: number; right: number }): void {
    this.insets = { left: insets.left, right: insets.right };
    this.resize();
  }

  /**
   * The next model set with something in it is framed from the way the view looks: a file opened into
   * a drawing of its own, which the 3D views (the panes' Perspective) showed empty while it came in.
   */
  frameNextModel(): void {
    this.frameNext = true;
  }

  /** Frames the visible geometry from the current direction. */
  fit(): void {
    const dir = this.camera.position.clone().sub(this.controls.target);
    this.frameView(dir.lengthSq() > 0 ? dir : new THREE.Vector3(...VIEW_DIRS.iso));
  }

  dispose(): void {
    if (this.disposed) return;
    this.hide();
    this.dropPhoto();
    this.disposed = true;
    this.offLook();
    this.offLookCanvas();
    this.dropLookGrid();
    this.dropLookAxes();
    this.groundGrid.dispose();
    this.setFlatLines(null);
    cancelAnimationFrame(this.drawFrame);
    clearTimeout(this.lampTimer);
    clearTimeout(this.restTimer);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.clearModel();
    this.edgeMaterial.dispose();
    this.grayedMaterial.dispose();
    this.dashedMaterial.dispose();
    for (const m of [...this.hiddenFaces, ...this.paperFaces, ...this.sketchMaterials]) m.dispose();
    this.selectionTint.geometry.dispose();
    this.selectionEdges.geometry.dispose();
    for (const m of [this.selectionFaces, this.selectionThrough, this.selectionLines]) m.dispose();
    this.clouds.dispose();
    this.corners?.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer = null;
    }
    this.stage.remove();
  }

  private ensureRenderer(): void {
    if (this.renderer) return;
    // Safari can say the WebGL context is back while it still isn't usable, and three then crashes reading the GL version.
    // A capturing listener on the stage (an ancestor of the canvas) runs before three's own listener on the canvas: when
    // the context still isn't usable it stops the event, and the browser sends the event again when it can be used.
    this.stage.addEventListener(
      "webglcontextrestored",
      (event) => {
        const gl = this.canvas.getContext("webgl2");
        if (gl && (gl.isContextLost() || gl.getParameter(gl.VERSION) == null)) event.stopImmediatePropagation();
      },
      true,
    );
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    // after three's own listener has set it up again: the canvas comes back empty, and nothing else asks for a picture
    this.canvas.addEventListener("webglcontextrestored", () => this.requestRender());
    this.baseRatio = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(this.baseRatio);
    renderer.setClearColor(BACKGROUND);
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;
    this.renderer = renderer;
  }

  private resize(): void {
    const w = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (!this.renderer || w === 0 || height === 0) return;
    this.renderer.setSize(w, height, false);
    this.fitCameras(w, height);
    this.requestRender();
  }

  /** Gives both cameras the view's shape, `w` × `height` px (the drawing buffer is left as it is). */
  private fitCameras(w: number, height: number): void {
    if (w === 0 || height === 0) return;
    this.aspect = w / height;
    // a CSS pixel in clip space, for Sketch's wobble
    for (const m of this.sketchMaterials) (m.userData.px as THREE.Vector2).set(2 / w, 2 / height);
    this.persp.aspect = this.aspect;
    this.setOrthoFrustum();
    // shift the picture so the camera's axis meets the middle of the clear part of the canvas
    const shift = this.clearInsets(w);
    for (const cam of [this.persp, this.ortho]) {
      if (shift.left !== shift.right) cam.setViewOffset(w, height, (shift.right - shift.left) / 2, 0, w, height);
      else cam.clearViewOffset();
      cam.updateProjectionMatrix();
    }
    if (this.backdrop) {
      // the angle that keeps the matched photo under the model in a view of this shape
      this.persp.fov = this.backdrop.picture.lens(w - shift.left - shift.right, height);
      this.persp.updateProjectionMatrix();
    }
  }

  private setOrthoFrustum(): void {
    this.ortho.left = -this.orthoHalf * this.aspect;
    this.ortho.right = this.orthoHalf * this.aspect;
    this.ortho.top = this.orthoHalf;
    this.ortho.bottom = -this.orthoHalf;
  }

  /**
   * Gives the perspective camera a view angle of `deg`, standing it nearer or further back so the
   * model at the orbit point keeps its size: a narrower lens flattens the view, a wider one deepens it.
   */
  private setLens(deg: number): void {
    const was = this.persp.fov;
    this.persp.fov = deg;
    this.persp.updateProjectionMatrix();
    if (this.camera !== this.persp) return;
    const target = this.controls.target;
    const dir = this.persp.position.clone().sub(target);
    const ratio = Math.tan(THREE.MathUtils.degToRad(was / 2)) / Math.tan(THREE.MathUtils.degToRad(deg / 2));
    this.persp.position.copy(target).addScaledVector(dir, ratio);
    this.updateClipping();
    this.controls.update();
    this.requestRender();
  }

  /**
   * Two-Point Perspective: orbiting turns the view about the upright only, the camera level with the
   * orbit point, so upright lines stay upright; otherwise it tilts freely.
   */
  private keepLevel(): void {
    const level = this.viz.twoPoint && this.camera === this.persp;
    this.controls.minPolarAngle = level ? Math.PI / 2 : 0;
    this.controls.maxPolarAngle = level ? Math.PI / 2 : Math.PI;
    this.controls.update();
    this.updateClipping();
    this.requestRender();
  }

  /** The orthogonal camera's frustum with the oblique projection's shear, about the orbit point's depth; off, as it is. */
  private shearOblique(): void {
    const o = this.viz.oblique;
    if (!o || this.camera !== this.ortho) return;
    this.ortho.updateProjectionMatrix();
    const d = this.ortho.position.distanceTo(this.controls.target);
    const a = THREE.MathUtils.degToRad(o.angle);
    const kx = o.depth * Math.cos(a);
    const ky = o.depth * Math.sin(a);
    // in the camera's frame (z toward the viewer), what lies beyond the orbit point slides up and right
    const shear = new THREE.Matrix4().set(1, 0, -kx, -kx * d, 0, 1, -ky, -ky * d, 0, 0, 1, 0, 0, 0, 0, 1);
    this.ortho.projectionMatrix.multiply(shear);
    this.ortho.projectionMatrixInverse.copy(this.ortho.projectionMatrix).invert();
  }

  /**
   * View > Rotate 3D View…: turns the view about the orbit point, as if the model turned `aboutX`
   * degrees about the screen's horizontal, `aboutY` about its upright, then `aboutZ` about the
   * drawing's z axis (counter-clockwise, looking down each axis toward the orbit point).
   */
  rotateView(aboutX: number, aboutY: number, aboutZ: number): void {
    this.stopGlide();
    const target = this.controls.target;
    const offset = this.camera.position.clone().sub(target);
    this.camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
    // the model turning one way is the camera turning the other
    offset.applyAxisAngle(right, -THREE.MathUtils.degToRad(aboutX));
    offset.applyAxisAngle(up, -THREE.MathUtils.degToRad(aboutY));
    offset.applyAxisAngle(new THREE.Vector3(0, 0, 1), -THREE.MathUtils.degToRad(aboutZ));
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(target);
    this.controls.update();
    this.updateClipping();
    this.requestRender();
  }

  /** Moves the model to the right and up the screen, in heights of what the view shows at the orbit point. */
  panBy(right: number, up: number): void {
    this.stopGlide();
    const target = this.controls.target;
    const height =
      this.camera === this.ortho
        ? (2 * this.orthoHalf) / this.ortho.zoom
        : 2 * this.camera.position.distanceTo(target) * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    this.camera.updateMatrixWorld();
    // the model going one way is the camera going the other
    const shift = new THREE.Vector3()
      .addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).normalize(), -right * height)
      .addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1).normalize(), -up * height);
    this.camera.position.add(shift);
    target.add(shift);
    this.controls.update();
    this.updateClipping();
    this.requestRender();
  }

  /** Zooms by `factor` (above 1 nearer) toward the orbit point, as the wheel does at the window's centre. */
  zoomBy(factor: number): void {
    this.stopGlide();
    if (this.camera === this.ortho) {
      this.ortho.zoom = THREE.MathUtils.clamp(this.ortho.zoom * factor, this.controls.minZoom, this.controls.maxZoom);
      this.ortho.updateProjectionMatrix();
    } else {
      const target = this.controls.target;
      const offset = this.camera.position.clone().sub(target);
      const distance = THREE.MathUtils.clamp(offset.length() / factor, this.controls.minDistance, this.controls.maxDistance);
      this.camera.position.copy(target).addScaledVector(offset.normalize(), distance);
    }
    this.controls.update();
    this.updateClipping();
    this.requestRender();
  }

  /** Switches between the perspective and the orthogonal camera, keeping the view's direction and size. */
  private setProjection(p: Viz3D["projection"]): void {
    const to = p === "orthogonal" ? this.ortho : this.persp;
    const from = this.camera;
    if (to === from) return;
    this.stopGlide();
    const target = this.controls.target;
    const dir = from.position.clone().sub(target);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    if (to === this.ortho) {
      // the height the perspective camera sees at the target
      this.orthoHalf = Math.max(dir.length() * tan, 1);
      this.ortho.zoom = 1;
      this.ortho.position.copy(from.position);
    } else {
      // stand back as far as the perspective camera needs to see as much
      const half = this.orthoHalf / this.ortho.zoom;
      this.persp.position.copy(target).addScaledVector(dir.normalize(), half / tan);
    }
    this.camera = to;
    this.controls.object = to;
    this.resize();
    this.updateClipping();
    this.controls.update();
  }

  /** The insets to keep clear, or none when the palettes would leave too little of a narrow canvas. */
  /**
   * The part of the view the picture is centred in, CSS px from the view's left and right edges (both 0
   * unless palettes cover its sides): the camera's axis meets the middle of what is left. Render
   * Studio's frame is laid out from it.
   */
  get clearSides(): { left: number; right: number } {
    return this.clearInsets(this.host.clientWidth);
  }

  private clearInsets(w: number): { left: number; right: number } {
    const { left, right } = this.insets;
    return left + right < w * 0.6 ? { left, right } : { left: 0, right: 0 };
  }

  /** Draws at the next animation frame, once however many changes asked for it. */
  requestRender(): void {
    if (!this.shown || this.frameId !== 0) return;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = 0;
      this.draw();
    });
  }

  /** Draws the view: the model, then (unless `selection` is false: a capture) the selection's highlight over it. */
  private draw(selection = true): void {
    if (!this.renderer || !this.shown) return;
    this.shearOblique();
    this.renderer.setClearColor(this.background());
    this.grayLines();
    this.placeSun();
    this.syncLookGrid();
    this.syncLookAxes();
    this.checkPhoto();
    this.syncNear();
    for (const fn of this.beforeRender) fn();
    const rendered = this.hook !== null && isRealistic(this.mode);
    // a capture is drawn in full, and so is a realistic picture, which refines in its own way
    const moving = selection && !rendered && this.isMoving();
    const step = moving ? this.movingStep() : 0;
    const ratio = step > 0 ? Math.max(Math.min(this.baseRatio, MOVING_RATIO_LEAST), this.baseRatio * MOVING[step].ratio) : this.baseRatio;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    if (this.hook && isRealistic(this.mode)) {
      // a picture still refining asks for the next frame itself
      if (this.hook.draw(this.mode, this.renderer, this.camera)) this.requestRender();
    } else if (step > 0) {
      const { renderer } = this;
      this.overPhoto(() => this.renderLighter(renderer, MOVING[step].detail));
      // the view drawn in full once it rests
      this.restSoon();
    } else {
      const { renderer } = this;
      // a capture (renderNow) has the model alone, never somebody's photo
      const model = (): void => this.withGround(() => renderer.render(this.scene, this.camera), selection);
      if (selection) this.overPhoto(model);
      else model();
      this.shadeCorners(renderer);
    }
    this.freeRetired();
    if (selection) this.drawSelection(this.renderer);
    if (selection && !rendered) this.paceProbe(this.renderer, moving, step);
    if (this.pictureWaits) {
      // the render feature drew this frame because it is further along: the panes try again
      this.pictureWaits = false;
      this.lookSerial++;
    }
    for (const fn of this.afterRender) fn();
    // the drawing tool's preview follows the camera
    if (this.drawer) this.paintDrawer();
  }

  /**
   * Darkens the picture just drawn where faces meet (cornerShade.ts), in the modes that shade the
   * faces; a stage at night is left to its lights.
   */
  private shadeCorners(renderer: THREE.WebGLRenderer): void {
    if (isLineMode(this.mode) || this.viz.sun === "off") return;
    if (!this.corners) {
      this.corners = new CornerShade();
      this.corners.setClipping(this.clipHelper.visible ? this.clipPlanes : null);
    }
    const cutOuts = this.faces.flatMap((g): CutOut[] => (g.cutout && g.mesh.visible ? [{ mesh: g.mesh, mask: this.textureFor(this.masks, g.texture, g.clamp, "mask"), cut: CUTOUT_ALPHA }] : []));
    this.corners.draw(
      renderer,
      this.scene,
      this.camera,
      { ratio: renderer.getPixelRatio(), lines: this.viz.shaded.edges, distance: this.camera.position.distanceTo(this.controls.target) },
      cutOuts,
    );
  }

  /**
   * Shows the ground grid on the plane at height `z` (null: none), its cells powers of ten of `base` mm. The
   * editor's own layout has it, by the Show Grid switch; a page that only shows a model never asks for it.
   */
  setGround(z: number | null, base = 1): void {
    if (this.groundGrid.height === z && this.groundGrid.base === base) return;
    this.groundGrid.height = z;
    this.groundGrid.base = base;
    this.showEmpty();
    this.requestRender();
  }

  /** Renders with the ground grid under the model, where `wanted`: in the modes that show a model, not one drawn on paper or lit as a photograph. */
  private withGround(render: () => void, wanted: boolean): void {
    if (!wanted || this.planeGrid || this.mode === "sketch" || isRealistic(this.mode)) {
      render();
      return;
    }
    const across =
      this.camera === this.ortho
        ? (this.orthoHalf * 2) / this.ortho.zoom
        : 2 * this.camera.position.distanceTo(this.controls.target) * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    this.groundGrid.with(this.scene, this.camera, this.controls.target, across, this.viz.sun === "off" ? GROUND_AT_NIGHT : GROUND_BY_DAY, render);
  }

  /** Whether the camera is moving: a drag that has moved it is under way, or it moved a moment ago. */
  private isMoving(): boolean {
    return this.dragging || performance.now() - this.movedAt < REST_MS;
  }

  /**
   * The step of MOVING a frame of the moving view is drawn at. A view that starts to move while
   * frames at rest are slow starts a step or two lighter, without two slow frames first.
   */
  private movingStep(): number {
    const pace = this.pace;
    const full = Math.min(pace.full[0], pace.full[1]);
    if (pace.step === 0 && full > SLOW_FRAME_MS) {
      pace.step = full > 3 * SLOW_FRAME_MS ? 3 : 1;
      pace.slow = pace.fast = 0;
      pace.skip = 1;
    }
    return pace.step;
  }

  /** Draws the view again once it is at rest, in full. */
  private restSoon(): void {
    clearTimeout(this.restTimer);
    this.restTimer = window.setTimeout(() => {
      if (this.isMoving()) this.restSoon();
      else this.requestRender();
    }, REST_MS);
  }

  /**
   * Draws the scene lighter for a frame of the moving view: `detail` of each object's triangles
   * (lightOf), no edges over shaded faces when triangles are left out, and the shadows as last
   * cast. Everything is as it was once the frame is drawn: only this frame sees the lighter model.
   */
  private renderLighter(renderer: THREE.WebGLRenderer, detail: number): void {
    const full = this.faces.map((g) => g.mesh.geometry);
    const lines = this.edges.map((e) => e.lines.visible);
    const shaded = !isLineMode(this.mode);
    const shadows = renderer.shadowMap.autoUpdate;
    if (detail < 1) {
      for (const g of this.faces) {
        const light = this.lightOf(g, detail);
        if (light) g.mesh.geometry = light;
      }
      // where the edges are the picture (the line modes) they stay
      if (shaded) for (const e of this.edges) e.lines.visible = false;
    }
    renderer.shadowMap.autoUpdate = false;
    const allPoints = this.clouds.lighter(detail);
    try {
      this.withGround(() => renderer.render(this.scene, this.camera), true);
    } finally {
      allPoints();
      renderer.shadowMap.autoUpdate = shadows;
      this.faces.forEach((g, i) => (g.mesh.geometry = full[i]));
      this.edges.forEach((e, i) => (e.lines.visible = lines[i]));
    }
  }

  /**
   * A face group's geometry with `detail` of each shown object's triangles, spread evenly through
   * the object, two at a time so the two halves of a four-sided face stay together; null when the
   * group has no object big enough to draw less of.
   */
  private lightOf(g: FaceGroup, detail: number): THREE.BufferGeometry | null {
    if (g.light === "none") return null;
    const full = g.mesh.geometry;
    if (!g.light) {
      // room for the lightest step's triangles of every object, shown or not
      const most = lightTriangleRuns(flatRuns(g.runs), LIGHT_DETAIL_MOST, null).length / 3;
      if (most * 3 >= g.index.count) {
        g.light = "none";
        return null;
      }
      const index = new THREE.BufferAttribute(new Uint32Array(most * 3), 1);
      const geometry = new THREE.BufferGeometry();
      geometry.setIndex(index);
      g.light = { geometry, index, count: 0, detail: 0, serial: -1 };
    }
    const light = g.light;
    // the faces' own attributes, as they are now (normals come when shadows are first cast)
    for (const [name, attribute] of Object.entries(full.attributes)) if (light.geometry.attributes[name] !== attribute) light.geometry.setAttribute(name, attribute);
    light.geometry.boundingSphere = full.boundingSphere;
    if (light.detail !== detail || light.serial !== this.modelSerial) {
      const tris = lightTriangleRuns(flatRuns(g.runs), Math.min(detail, LIGHT_DETAIL_MOST), this.objectVisible);
      (light.index.array as Uint32Array).set(tris.subarray(0, light.index.array.length));
      light.count = tris.length;
      light.index.needsUpdate = true;
      light.detail = detail;
      light.serial = this.modelSerial;
    }
    light.geometry.setDrawRange(0, light.count);
    return light.geometry;
  }

  /**
   * Times the frame just drawn on the GPU, for drawing lighter while the view moves: a fence put
   * after the frame's commands is looked at every few ms until the GPU is through them. One
   * frame is timed at a time.
   */
  private paceProbe(renderer: THREE.WebGLRenderer, moving: boolean, step: number): void {
    if (this.probe) return;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const sync = typeof gl.fenceSync === "function" ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (!sync) return;
    gl.flush();
    const probe = { sync, at: performance.now(), moving, step };
    this.probe = probe;
    const look = (due: number): void => {
      if (this.probe !== probe) return;
      const now = performance.now();
      const status = this.disposed || gl.isContextLost() ? gl.WAIT_FAILED : gl.clientWaitSync(sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED && now - probe.at < PROBE_GIVE_UP_MS) {
        window.setTimeout(look, PROBE_MS, now + PROBE_MS);
        return;
      }
      this.probe = null;
      gl.deleteSync(sync);
      // a look that came late because the page was busy says nothing of the GPU for that wait
      if (status !== gl.WAIT_FAILED) this.paceNote(now - probe.at - Math.max(0, now - due), probe.moving, probe.step);
    };
    window.setTimeout(look, PROBE_MS, probe.at + PROBE_MS);
  }

  /** Takes in what a frame took on the GPU (ms): slow frames of the moving view step it lighter, a long run of fast ones a step back. */
  private paceNote(ms: number, moving: boolean, step: number): void {
    const pace = this.pace;
    if (!moving) {
      pace.full = [pace.full[1], ms];
      return;
    }
    // a frame drawn before the step last changed says nothing of this one
    if (step !== pace.step) return;
    if (pace.skip > 0) {
      pace.skip--;
      return;
    }
    if (ms > SLOW_FRAME_MS) {
      pace.fast = 0;
      if (++pace.slow < 2 || pace.step >= MOVING.length - 1) return;
      // slow again soon after a step back: that step back was a wrong try
      if (performance.now() - pace.easedAt < RECOVER_TRIED_MS) pace.recover = Math.min(pace.recover * 2, RECOVER_FRAMES_MOST);
      pace.step++;
      pace.slow = 0;
      pace.skip = 1;
    } else if (ms < FAST_FRAME_MS) {
      pace.slow = 0;
      if (pace.step === 0 || ++pace.fast < pace.recover) return;
      pace.step--;
      pace.fast = 0;
      pace.skip = 1;
      pace.easedAt = performance.now();
    } else {
      pace.slow = pace.fast = 0;
    }
  }

  /** The Render palette's settings changed: the view draws again, and the panes' pictures with it. */
  restyled(): void {
    this.lookSerial++;
    if (!this.shown) for (const fn of this.picturesStale) fn();
    this.requestRender();
  }

  // ---- for features (ext.on3d): collaborators' cursors, the sun study, exports ----

  /** Called before each frame is drawn (features place their own objects in threeScene here). */
  readonly beforeRender = new Set<() => void>();

  /** Called after each frame is drawn (the view panes draw their pictures again when the model has changed). */
  readonly afterRender = new Set<() => void>();

  /**
   * Called while the view is hidden when pictures drawn from it would come out differently now (the
   * render feature has the scene ready, or the Render palette's settings changed): the floating view
   * panes draw theirs again, there being no frame of the view's own to follow.
   */
  readonly picturesStale = new Set<() => void>();

  /** The three.js scene the model is in (world millimetres, z up). */
  get threeScene(): THREE.Scene {
    return this.scene;
  }

  get activeCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.camera;
  }

  /** The point the camera orbits. */
  get orbitTarget(): THREE.Vector3 {
    return this.controls.target;
  }

  get domElement(): HTMLCanvasElement {
    return this.canvas;
  }

  get glRenderer(): THREE.WebGLRenderer | null {
    return this.renderer;
  }

  /** Draws at the next animation frame. */
  redraw(): void {
    // hidden, a picture drawn Shaded while the render feature got ready: it can be Realistic now
    if (!this.shown && this.pictureWaits) {
      this.pictureWaits = false;
      for (const fn of this.picturesStale) fn();
    }
    this.requestRender();
  }

  /**
   * Adds geometry a feature shows with the model (Site Context's buildings and terrain): it is
   * shown while its design layer is, and counts like the model when framing, for the clip planes
   * and for the "No 3D objects" message.
   */
  addContent(obj: THREE.Object3D, layer: string): void {
    this.content.set(obj, { layer, box: new THREE.Box3().setFromObject(obj) });
    // solid faces take the shade where faces meet, as the model's do
    obj.traverse((o) => {
      if (o instanceof THREE.Mesh && [o.material].flat().every((m: THREE.Material) => !m.transparent)) o.layers.enable(SHADED_LAYER);
    });
    this.scene.add(obj);
    this.updateClipping();
    this.applyVisibility();
  }

  removeContent(obj: THREE.Object3D): void {
    if (!this.content.delete(obj)) return;
    obj.removeFromParent();
    this.updateClipping();
    this.applyVisibility();
  }

  /** Draws now, so the canvas can be read straight after (image and video capture): the model without the selection's highlight, which the next frame puts back. */
  renderNow(): void {
    this.draw(false);
    if (this.selected.size > 0 || this.backdrop) this.requestRender();
  }

  /** Puts the camera at `position` looking at `target` (following a collaborator's view). */
  lookFrom(position: THREE.Vector3Like, target: THREE.Vector3Like): void {
    this.stopGlide();
    this.camera.position.set(position.x, position.y, position.z);
    this.controls.target.set(target.x, target.y, target.z);
    this.controls.update();
    this.requestRender();
  }

  /** Calls `fn` whenever the user moves the camera; returns a function that stops it. */
  onCameraChange(fn: () => void): () => void {
    this.controls.addEventListener("change", fn);
    return () => this.controls.removeEventListener("change", fn);
  }

  /** Where the pointer of `e` meets the model, or null over empty space. */
  pointAt(e: MouseEvent): THREE.Vector3 | null {
    return this.hitAt(e)?.point ?? null;
  }

  /** The face under the pointer of `e`: where it meets the model and the face's normal, toward the viewer. */
  faceAt(e: MouseEvent): FaceHit | null {
    const hit = this.hitAt(e);
    if (!hit?.face) return null;
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    const eye = this.camera === this.persp ? this.camera.position.clone().sub(hit.point) : new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2);
    if (n.dot(eye) < 0) n.negate();
    return { point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z], objectId: this.objectOfHit(hit) };
  }

  /** The object a face under the pointer belongs to. */
  private objectOfHit(hit: THREE.Intersection): string | null {
    const cloud = this.clouds.idOf(hit.object);
    if (cloud) return cloud;
    const group = this.faceByMesh.get(hit.object);
    if (!hit.face || !group) return null;
    // the face's first vertex is 3 x its triangle number (see build)
    const run = findRun(group.runs, Math.floor(hit.face.a / 3));
    const owner = run ? (this.objectIds[run.obj] ?? null) : null;
    // a door or window drawn in its wall: the one whose opening the point is in (openingIn3d.ts)
    if (!owner || !this.openingOf) return owner;
    const p = hit.point;
    return this.openingOf(owner, { x: p.x, y: p.y, z: p.z }) ?? owner;
  }

  /**
   * The textured face under the pointer of `e`: the triangle hit, its corners in world mm and its
   * texture coordinates (v up, as the mapping has them). Null over an untextured face, a face whose
   * group has no uv attribute, or empty space.
   */
  textureHitAt(e: MouseEvent): TextureHit | null {
    const hit = this.hitAt(e);
    if (!hit?.face) return null;
    const group = this.faceByMesh.get(hit.object);
    const uv = group?.mesh.geometry.getAttribute("uv") as THREE.BufferAttribute | undefined;
    if (!group || !uv) return null;
    const xyz = group.mesh.geometry.getAttribute("position").array as Float32Array;
    const uvs = uv.array as Float32Array;
    const m = hit.object.matrixWorld;
    const corners: number[] = [];
    const out: number[] = [];
    // the index holds vertex numbers: vertex v's position is xyz[3v..], its uv uvs[2v..]
    for (const vertex of [hit.face.a, hit.face.b, hit.face.c]) {
      const p = new THREE.Vector3(xyz[3 * vertex], xyz[3 * vertex + 1], xyz[3 * vertex + 2]).applyMatrix4(m);
      corners.push(p.x, p.y, p.z);
      // build stores v as 1 − v (ownUvs), so it is turned back here
      out.push(uvs[2 * vertex], 1 - uvs[2 * vertex + 1]);
    }
    const n = hit.face.normal.clone().transformDirection(m);
    const eye = this.camera === this.persp ? this.camera.position.clone().sub(hit.point) : new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2);
    if (n.dot(eye) < 0) n.negate();
    return {
      objectId: this.objectOfHit(hit),
      point: [hit.point.x, hit.point.y, hit.point.z],
      normal: [n.x, n.y, n.z],
      corners,
      uvs: out,
      texture: group.texture,
    };
  }

  /**
   * Every triangle of the object's faces (its runs in every face group), as world corners: 9 numbers a
   * triangle, model mm. Empty when the object has no faces in the model.
   */
  objectTriangles(id: string): Float32Array {
    return objectCornersKeyed(this.worldSets(false).sets, this.objectIds.indexOf(id));
  }

  /**
   * The face groups as the pure picking loops take them (meshPick.ts): their keys (the module keeps the runs and positions),
   * and their world matrix as it is now; with uvOnly, the groups that have uvs.
   */
  private worldSets(uvOnly: boolean): { groups: FaceGroup[]; sets: KeyedWorldSet[] } {
    const groups = uvOnly ? this.faces.filter((g) => !!g.mesh.geometry.getAttribute("uv")) : this.faces;
    const sets = groups.map((g) => ({
      key: g.held.key,
      load: g.held.load,
      matrix: g.mesh.matrixWorld.elements,
      identity: g.mesh.matrixWorld.equals(IDENTITY_MATRIX),
    }));
    return { groups, sets };
  }

  /**
   * The triangle of object `id` whose world corners are `corners` (as objectTriangles gives them), with
   * its texture coordinates as textureHitAt gives them; null when the model has no such triangle, or
   * none of its faces has uvs. `point` and `normal` are carried over as the caller holds them.
   */
  textureTriangleOf(id: string, corners: readonly number[], point: Vec3, normal: Vec3): TextureHit | null {
    const obj = this.objectIds.indexOf(id);
    if (obj < 0) return null;
    const { groups, sets } = this.worldSets(true);
    const hit = cornersMatchKeyed(sets, obj, corners);
    if (!hit) return null;
    const g = groups[hit.set]!;
    const uvs = (g.mesh.geometry.getAttribute("uv") as THREE.BufferAttribute).array as Float32Array;
    const out: number[] = [];
    for (let k = 0; k < 3; k++) out.push(uvs[2 * (3 * hit.t + k)], 1 - uvs[2 * (3 * hit.t + k) + 1]);
    return { objectId: id, point, normal, corners: Array.from(hit.world), uvs: out, texture: g.texture };
  }

  /** Draws line segments (6 numbers each, world mm) over the model: what a tool has chosen, and fainter what it could; null takes them away. */
  setHighlightLines(chosen: ArrayLike<number> | null, others?: ArrayLike<number>, coloured?: readonly { readonly segments: ArrayLike<number>; readonly color: number }[]): void {
    for (const lines of this.highlightLines) {
      lines.removeFromParent();
      lines.geometry.dispose();
      (lines.material as THREE.Material).dispose();
    }
    this.highlightLines = [];
    const add = (segments: ArrayLike<number> | null | undefined, color: number, order: number): void => {
      if (!segments?.length) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(segments), 3));
      const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      lines.renderOrder = order;
      this.scene.add(lines);
      this.highlightLines.push(lines);
    };
    add(others, PLANE_GRID_COLOR, 9);
    add(chosen, HIGHLIGHT_LINE_COLOR, 10);
    for (const c of coloured ?? []) add(c.segments, c.color, 11);
    this.requestRender();
  }

  /** The objects selected, with the objects inside them (ids of top-level objects and of objects in groups): drawn over the model in the selection's colour. */
  setSelected(ids: ReadonlySet<string>): void {
    if (ids.size !== this.selected.size || [...ids].some((id) => !this.selected.has(id))) this.selectedPlain = false;
    this.selected = ids;
    this.selectionStale = true;
    this.requestRender();
  }

  /** Shows what is selected in its own colours, only its edges marked, until something else is selected: a material just put on it can be seen. */
  showSelectedPlain(): void {
    this.selectedPlain = true;
    this.requestRender();
  }

  /** Gathers the selected objects' visible triangles and edge segments into the highlight's geometry. */
  private buildSelection(): void {
    this.selectionStale = false;
    const ids = this.selected;
    const chosen = new Uint8Array(this.objectIds.length);
    for (let o = 0; o < chosen.length && ids.size > 0; o++) chosen[o] = this.objectVisible[o] === 1 && ids.has(this.objectIds[o]) ? 1 : 0;
    const pick: PickState = { visible: this.objectVisible, chosen, parts: Uint8Array.from(this.partIds, (id) => (ids.has(id) ? 1 : 0)) };
    // the picked runs' items (9 floats a triangle, 6 a segment), read from the groups the module keeps; none past the cap
    const [faces, edges] = ids.size === 0 ? [EMPTY, EMPTY] : gatherSelectionKeyed(this.faces.map((g) => g.held), this.edges.filter((e) => !e.found || isLineMode(this.mode)).map((e) => e.held), pick, SELECTION_CAP);
    this.selectionHasFaces = faces.length > 0;
    this.selectionHasEdges = edges.length > 0;
    this.selectionTint.geometry.dispose();
    this.selectionTint.geometry = pointsGeometry(faces);
    // the faint edges share the edges' geometry, so it is disposed once
    this.selectionEdges.geometry.dispose();
    this.selectionEdges.geometry = this.selectionHidden.geometry = pointsGeometry(edges);
  }

  /**
   * Draws the selection's highlight over the frame just drawn: its edges in the selection's colour,
   * fainter where faces hide them, and its faces tinted where faces are drawn. Over a Realistic or
   * Path Traced picture, whose depths are the render feature's own, its edges alone, all of them.
   */
  private drawSelection(renderer: THREE.WebGLRenderer): void {
    if (this.selectionStale) this.buildSelection();
    // a selected cloud by its box's edges
    const outline = this.selected.size ? this.clouds.selection(this.selected, ACCENT) : null;
    if (outline && outline.parent !== this.selectionScene) this.selectionScene.add(outline);
    else if (!outline) this.selectionScene.children.find((c) => this.clouds.isOutline(c))?.removeFromParent();
    if (!this.selectionHasFaces && !this.selectionHasEdges && !outline) return;
    const rendered = this.hook !== null && isRealistic(this.mode);
    this.selectionTint.visible = this.selectionHasFaces && !this.selectedPlain && !rendered && this.mode !== "wireframe";
    this.selectionHidden.visible = this.selectionHasEdges && !rendered;
    this.selectionEdges.visible = this.selectionHasEdges;
    this.selectionLines.depthTest = !rendered;
    for (const m of [this.selectionFaces, this.selectionThrough, this.selectionLines]) m.color.set(ACCENT);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(this.selectionScene, this.camera);
    renderer.autoClear = autoClear;
  }

  /** Where the pointer of `e` meets the level plane at height `z`; null when it looks away from that plane. */
  pointAtHeight(e: MouseEvent, z: number): Vec3 | null {
    this.aimRay(e);
    const { origin, direction } = this.raycaster.ray;
    if (Math.abs(direction.z) < 1e-9) return null;
    const t = (z - origin.z) / direction.z;
    if (t <= 0) return null;
    return [origin.x + t * direction.x, origin.y + t * direction.y, z];
  }

  /** Where the pointer of `e` meets a plane; null when it runs along the plane or away from it. */
  pointOnPlane(e: MouseEvent, point: Vec3, normal: Vec3): Vec3 | null {
    this.aimRay(e);
    const { origin, direction } = this.raycaster.ray;
    const across = direction.x * normal[0] + direction.y * normal[1] + direction.z * normal[2];
    if (Math.abs(across) < 1e-9) return null;
    const t = ((point[0] - origin.x) * normal[0] + (point[1] - origin.y) * normal[1] + (point[2] - origin.z) * normal[2]) / across;
    if (t <= 0) return null;
    return [origin.x + t * direction.x, origin.y + t * direction.y, origin.z + t * direction.z];
  }

  /** How far along a line (`along` of length 1) the pointer of `e` comes nearest it; null when the line runs straight at the viewer. */
  alongLine(e: MouseEvent, point: Vec3, along: Vec3): number | null {
    this.aimRay(e);
    const { origin, direction } = this.raycaster.ray;
    const w: Vec3 = [origin.x - point[0], origin.y - point[1], origin.z - point[2]];
    const b = direction.x * along[0] + direction.y * along[1] + direction.z * along[2];
    const across = 1 - b * b;
    if (across < 1e-4) return null;
    const onRay = direction.x * w[0] + direction.y * w[1] + direction.z * w[2];
    const onLine = along[0] * w[0] + along[1] * w[1] + along[2] * w[2];
    return (onLine - b * onRay) / across;
  }

  /** Where a model point falls on the page, in CSS pixels; null behind the viewer. */
  screenOf(p: Vec3): { x: number; y: number } | null {
    this.camera.updateMatrixWorld();
    const q = new THREE.Vector3(p[0], p[1], p[2]).project(this.camera);
    if (q.z > 1) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((q.x + 1) / 2) * rect.width, y: rect.top + ((1 - q.y) / 2) * rect.height };
  }

  /**
   * Shows the look's axes through the origin and its sky (SketchUp's): built the first time they are
   * wanted and taken away when the look has none. The sky's colours follow the camera each time the
   * view draws, so the horizon stays where the view reaches it.
   */
  private syncLookAxes(): void {
    if (lookCanvas()?.axes3d !== "sketchup") {
      this.dropLookAxes();
      return;
    }
    if (!this.lookAxes) {
      this.lookAxes = buildLookAxes();
      for (const a of this.lookAxes) this.scene.add(a);
    }
    if (!this.lookSky) {
      this.lookSky = buildLookSky();
      this.scene.add(this.lookSky);
    }
    this.camera.updateMatrixWorld();
    const u = (this.lookSky.material as THREE.ShaderMaterial).uniforms;
    (u.invProjection.value as THREE.Matrix4).copy(this.camera.projectionMatrixInverse);
    (u.camWorld.value as THREE.Matrix4).copy(this.camera.matrixWorld);
  }

  /** Takes the look's axes and sky out of the scene and frees them. */
  private dropLookAxes(): void {
    for (const a of this.lookAxes ?? []) {
      a.removeFromParent();
      a.geometry.dispose();
      (a.material as THREE.Material).dispose();
    }
    this.lookAxes = null;
    const sky = this.lookSky;
    if (sky) {
      sky.removeFromParent();
      sky.geometry.dispose();
      (sky.material as THREE.Material).dispose();
      this.lookSky = null;
    }
  }

  /**
   * Shows, as Rhino's viewports do, the grid of the construction plane the view looks square on
   * (Front: world XZ, Right: world YZ, a plan or a turned view: world XY), in the look's colours.
   * It is built again only when its plane or its size changes, and taken away while the look has none.
   */
  private syncLookGrid(): void {
    const look = lookCanvas();
    if (!look?.grid3d) {
      this.dropLookGrid();
      return;
    }
    const plane = lookGridPlane(this.camera);
    const level = this.lookGridLevel();
    if (this.lookGrid?.plane === plane && this.lookGrid.level === level) return;
    this.dropLookGrid();
    const lines = buildLookGrid(plane, level, look.gridColors);
    this.scene.add(lines);
    this.lookGrid = { plane, level, lines };
  }

  /** The size level of the look's grid: each level doubles it, the least that covers the visible model with a margin (level 0 is 100 m across). */
  private lookGridLevel(): number {
    const box = this.visibleBox();
    const reach = 1.2 * Math.max(...[box.min.x, box.max.x, box.min.y, box.max.y, box.min.z, box.max.z].map(Math.abs));
    let level = 0;
    while (level < 40 && LOOK_GRID_HALF_MM * 2 ** level < reach) level++;
    return level;
  }

  /** Takes the look's grid out of the scene and frees it. */
  private dropLookGrid(): void {
    const g = this.lookGrid;
    if (!g) return;
    g.lines.removeFromParent();
    g.lines.geometry.dispose();
    (g.lines.material as THREE.Material).dispose();
    this.lookGrid = null;
  }

  /**
   * Draws a grid on `plane` (the working plane) over the visible model, its lines a round number
   * of millimetres apart, with its x axis red and its y axis green from its origin; null takes it away.
   */
  setPlaneGrid(plane: PlaneFrame | null): void {
    if (this.planeGrid) {
      this.planeGrid.removeFromParent();
      this.planeGrid.traverse((o) => {
        if (o instanceof THREE.LineSegments || o instanceof THREE.Line) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      this.planeGrid = null;
    }
    if (plane) {
      const x = new THREE.Vector3(...plane.x).normalize();
      const y = new THREE.Vector3(...plane.y).normalize();
      const n = new THREE.Vector3().crossVectors(x, y).normalize();
      const origin = new THREE.Vector3(...plane.origin);
      // as wide as the visible model, about 20 cells across, the cell 1, 2 or 5 times a power of ten
      const span = Math.max(this.visibleBox().getSize(new THREE.Vector3()).length(), 1000);
      const raw = span / 20;
      const ten = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 5, 10].map((k) => k * ten).find((v) => v >= raw) ?? 10 * ten;
      const cells = 2 * Math.ceil(span / step / 2);
      const grid = new THREE.GridHelper(cells * step, cells, PLANE_GRID_COLOR, PLANE_GRID_COLOR);
      const gridMaterial = grid.material as THREE.LineBasicMaterial;
      gridMaterial.transparent = true;
      gridMaterial.opacity = 0.35;
      gridMaterial.depthWrite = false;
      const axis = (dir: THREE.Vector3, color: number): THREE.Line =>
        new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(step * 3)]), new THREE.LineBasicMaterial({ color }));
      const group = new THREE.Group();
      // the grid lies in its own x-z plane: x along the plane's x, its y up the normal, z against the plane's y
      grid.matrixAutoUpdate = false;
      grid.matrix.makeBasis(x, n, y.clone().negate()).setPosition(origin);
      const axes = new THREE.Group();
      axes.position.copy(origin);
      axes.add(axis(x, PLANE_X_COLOR), axis(y, PLANE_Y_COLOR));
      group.add(grid, axes);
      this.scene.add(group);
      this.planeGrid = group;
    }
    this.requestRender();
  }

  /** Frames the visible model looking along `toward` (from the model to the viewer): square on to a plane with that normal. */
  lookAlong(toward: Vec3): void {
    const dir = new THREE.Vector3(...toward);
    if (!(dir.lengthSq() > 0)) return;
    dir.normalize();
    // straight down (or up) leans a hair toward the front, as Top does, so orbiting keeps its bearings
    if (Math.abs(dir.z) > 0.999999) dir.y -= 0.001;
    this.frameView(dir);
  }

  /** The light from above and from the side, as the Visualization palette's sun and ambient light have it (viewLight.ts). */
  private lightSky(): void {
    const l = viewLight(this.viz);
    // a surface gives back a pi'th of what falls on it
    this.sky.intensity = Math.PI * l.up;
    this.sky.groundColor.set(GROUND_TINT).multiplyScalar(l.up > 0 ? l.down / l.up : 0);
    this.side.intensity = Math.PI * l.side;
  }

  /**
   * The sun on the camera side, so the faces the user looks at are lit, or where the Heliodon puts
   * it (no sun below the horizon). A shadow-casting sun's shadow camera takes in the visible model.
   */
  private placeSun(): void {
    const box = this.visibleBox();
    const centre = box.getCenter(new THREE.Vector3());
    const radius = sceneRadius(box.getSize(new THREE.Vector3()).length());
    if (this.ground.visible) {
      // well past where the shadows reach, a hair under the model's lowest point
      this.ground.position.set(centre.x, centre.y, box.min.z - radius * 1e-4);
      this.ground.scale.set(radius * 20, radius * 20, 1);
    }
    if (this.viz.sun === "heliodon") {
      const place = sunPlace(this.viz);
      this.sun.position.set(place.dir.x, place.dir.y, place.dir.z).multiplyScalar(radius * 2).add(centre);
      this.sun.target.position.copy(centre);
      this.sun.intensity = place.altitude > 0 ? Math.PI * viewLight(this.viz).sun : 0;
    } else if (this.viz.sun === "off") {
      this.sun.position.copy(this.camera.position);
      this.sun.target.position.copy(this.controls.target);
      this.sun.intensity = 0;
    } else {
      this.sun.position.copy(this.camera.position);
      this.sun.target.position.copy(this.controls.target);
      this.sun.intensity = Math.PI * viewLight(this.viz).sun;
    }
    if (!this.sun.castShadow) return;
    const reach = (radius + this.sun.target.position.distanceTo(centre)) * 1.1;
    const d = this.sun.position.distanceTo(this.sun.target.position);
    const cam = this.sun.shadow.camera;
    cam.left = -reach;
    cam.right = reach;
    cam.top = reach;
    cam.bottom = -reach;
    cam.near = Math.max(reach * 1e-3, d - reach);
    cam.far = d + reach;
    cam.updateProjectionMatrix();
    // about a texel and a half along the normal, against shadow acne
    this.sun.shadow.normalBias = (reach * 3) / this.sun.shadow.mapSize.x;
  }

  /** The nearest face under the pointer that the clip cube leaves, or null. */
  private hitAt(e: MouseEvent): THREE.Intersection | null {
    this.aimRay(e);
    const face = this.faces.every((g) => g.mesh.matrixWorld.equals(IDENTITY_MATRIX)) ? this.castRay() : this.castRayWhole();
    if (!this.clouds.size) return face;
    // a point of a cloud near the pointer, when it is nearer than the face
    const rect = this.canvas.getBoundingClientRect();
    const clipped = this.clipHelper.visible;
    const point = this.clouds.pick(this.camera, e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, (p) => !clipped || this.clipBox.containsPoint(p));
    return point && (!face || point.distance < face.distance) ? point : face;
  }

  /** hitAt's ray against every triangle shown, as three's raycaster does it: for face groups that are placed by a matrix. */
  private castRayWhole(): THREE.Intersection | null {
    // faces are tested even in wireframe, where they are not drawn
    const hits = this.raycaster.intersectObjects(this.faces.map((g) => g.mesh), false);
    const clipped = this.clipHelper.visible;
    return hits.find((h) => !clipped || this.clipBox.containsPoint(h.point)) ?? null;
  }

  /**
   * hitAt's ray against the boxes over the triangles (PickBoxes), then against the triangles of the
   * boxes it passes through, nearer than the nearest face found so far. It finds the face
   * castRayWhole finds: the same test on the same corners, the first met of two just as near.
   */
  private castRay(): THREE.Intersection | null {
    const { ray, near, far } = this.raycaster;
    const o = [ray.origin.x, ray.origin.y, ray.origin.z];
    const d = [ray.direction.x, ray.direction.y, ray.direction.z];
    const clipped = this.clipHelper.visible;
    const visible = this.objectVisible;
    // a face lying in a box's side is in it: the boxes are tested a hair wide
    const pad = this.modelRadius() * 1e-6 + 1e-6;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const point = new THREE.Vector3();
    let nearest = Infinity;
    let found: { group: FaceGroup; triangle: number; point: THREE.Vector3 } | null = null;
    for (const group of this.faces) {
      const { start, end, obj, box } = group.pick;
      const xyz = group.mesh.geometry.getAttribute("position").array as Float32Array;
      for (let k = 0; k < start.length; k++) {
        if (visible[obj[k]] === 0) continue;
        // where the ray is inside the box, between the pointer and the nearest face so far
        let lo = 0;
        let hi = nearest;
        let through = true;
        for (let axis = 0; axis < 3 && through; axis++) {
          const least = box[k * 6 + axis] - pad;
          const most = box[k * 6 + 3 + axis] + pad;
          if (d[axis] === 0) {
            through = o[axis] >= least && o[axis] <= most;
            continue;
          }
          const t1 = (least - o[axis]) / d[axis];
          const t2 = (most - o[axis]) / d[axis];
          lo = Math.max(lo, Math.min(t1, t2));
          hi = Math.min(hi, Math.max(t1, t2));
          // an empty box (its corners not numbers) compares false and is passed over
          through = lo <= hi;
        }
        if (!through) continue;
        for (let t = start[k]; t < end[k]; t++) {
          const i = t * 9;
          a.set(xyz[i], xyz[i + 1], xyz[i + 2]);
          b.set(xyz[i + 3], xyz[i + 4], xyz[i + 5]);
          c.set(xyz[i + 6], xyz[i + 7], xyz[i + 8]);
          // both sides of a face count, as both are drawn
          if (ray.intersectTriangle(a, b, c, false, point) === null) continue;
          const distance = ray.origin.distanceTo(point);
          if (distance < near || distance > far || distance >= nearest) continue;
          if (clipped && !this.clipBox.containsPoint(point)) continue;
          nearest = distance;
          found = { group, triangle: t, point: point.clone() };
        }
      }
    }
    if (!found) return null;
    const i = found.triangle * 9;
    const xyz = found.group.mesh.geometry.getAttribute("position").array as Float32Array;
    a.set(xyz[i], xyz[i + 1], xyz[i + 2]);
    b.set(xyz[i + 3], xyz[i + 4], xyz[i + 5]);
    c.set(xyz[i + 6], xyz[i + 7], xyz[i + 8]);
    // the face's first vertex is 3 x its triangle number (see build)
    const face = { a: found.triangle * 3, b: found.triangle * 3 + 1, c: found.triangle * 3 + 2, normal: THREE.Triangle.getNormal(a, b, c, new THREE.Vector3()), materialIndex: 0 };
    return { distance: nearest, point: found.point, object: found.group.mesh, faceIndex: found.triangle, face };
  }

  /** Points the raycaster along the pointer of `e`. */
  private aimRay(e: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this.shearOblique();
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.viz.oblique && this.camera === this.ortho) {
      // an oblique view's rays run slantwise: from the near plane to the far one under the pointer
      const near = new THREE.Vector3(this.pointer.x, this.pointer.y, -1).unproject(this.camera);
      const far = new THREE.Vector3(this.pointer.x, this.pointer.y, 1).unproject(this.camera);
      this.raycaster.ray.set(near, far.sub(near).normalize());
    }
  }

  /**
   * Walkthrough: W/S or Up/Down move along the view, level; A/D or Left/Right step aside; Q/E go
   * down and up; Shift goes four times as far. Returns whether the key was one of them.
   */
  private walk(e: KeyboardEvent): boolean {
    // a look's own keys (SketchUp's A, E, Q, S; whatever goes to Rhino's command line) stay its own
    if (e.metaKey || e.ctrlKey || e.altKey || lookOwnsKey(e)) return false;
    const step = (this.modelRadius() / 40) * (e.shiftKey ? 4 : 1);
    const ahead = this.controls.target.clone().sub(this.camera.position).setZ(0);
    if (ahead.lengthSq() === 0) ahead.set(0, 1, 0);
    ahead.normalize();
    const side = new THREE.Vector3(ahead.y, -ahead.x, 0);
    const up = new THREE.Vector3(0, 0, 1);
    const moves: Record<string, THREE.Vector3> = {
      w: ahead,
      arrowup: ahead,
      s: ahead.clone().negate(),
      arrowdown: ahead.clone().negate(),
      d: side,
      arrowright: side,
      a: side.clone().negate(),
      arrowleft: side.clone().negate(),
      e: up,
      q: up.clone().negate(),
    };
    const move = moves[e.key.toLowerCase()];
    if (!move) return false;
    const by = move.clone().multiplyScalar(step);
    this.camera.position.add(by);
    this.controls.target.add(by);
    this.controls.update();
    this.requestRender();
    return true;
  }

  private pick(e: PointerEvent): void {
    if (this.onFacePick) {
      this.onFacePick(this.faceAt(e), e.shiftKey, e);
      return;
    }
    this.onPick?.(this.objectAt(e.clientX, e.clientY), e.shiftKey);
  }

  /**
   * A pointer lifted or was cancelled. A press that stayed one pointer and moved no further than a
   * click (or a tap, for a finger) picks; a finger's second tap close to its first orbits about the
   * point as a double-click does. Two fingers tapped together do neither.
   */
  private release(e: PointerEvent, cancelled: boolean): void {
    const press = this.press;
    this.down.delete(e.pointerId);
    if (this.middleOrbit) {
      this.middleOrbit = false;
      this.applyButtons();
    }
    if (this.down.size === 0) {
      this.press = null;
      this.canvas.classList.remove("moving");
      if (this.dragging) {
        // the drag is over: the view is at rest, and drawn in full at once
        this.dragging = false;
        this.movedAt = -Infinity;
        this.requestRender();
      }
    }
    if (this.steer?.id === e.pointerId) this.steer = null;
    if (!press || cancelled || press.id !== e.pointerId || press.more) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > (press.touch ? TAP_SLOP : CLICK_SLOP)) return;
    // Flyover's Interactive Origin: a click sets the centre the view turns about
    if (this.nav === "origin") {
      this.orbitAbout(e);
      return;
    }
    this.pick(e);
    if (!press.touch) return;
    const now = performance.now();
    const prev = this.lastTap;
    if (prev && now - prev.at <= DOUBLE_TAP_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= DOUBLE_TAP_PX) {
      this.lastTap = null;
      this.orbitAbout(e);
    } else {
      this.lastTap = { x: e.clientX, y: e.clientY, at: now };
    }
  }

  /**
   * What a left drag does from now on (Navigation); `sensitivity` scales how far a drag turns the
   * view. The middle button still zooms and the right pans, whatever the left does. `viewing`: the
   * drag is the tool (a viewing tool), so the cursor is an open hand rather than the arrow.
   */
  setNavigation(nav: Navigation, sensitivity = 1, viewing = false): void {
    this.nav = nav;
    this.viewingNav = viewing;
    this.steer = null;
    this.canvas.classList.toggle("viewing", viewing);
    this.applyButtons();
    this.controls.rotateSpeed = sensitivity;
  }

  /**
   * Whether a press of the left button draws a selection box rather than turning the view: Rodeo's own look, with
   * Shift held (the box adds); a look with a select left button (Vectorworks), a plain drag. Not while a viewing tool,
   * a face-picking tool or a drawing tool has the press, nor by touch.
   */
  private boxPress(e: PointerEvent): boolean {
    if (e.button !== 0 || e.pointerType === "touch" || this.down.size > 0) return false;
    if (this.nav !== "orbit" || this.viewingNav || this.facePick !== null) return false;
    if (this.drawer && (!this.drawer.hit || this.drawer.hit(e))) return false;
    const look = lookMouse();
    return look === null ? e.shiftKey : look.left === "select";
  }

  /** The box as it is drawn: a rectangle over the view (the stage's own element, which takes no pointer). */
  private paintBox(): void {
    const b = this.box;
    if (!b) return;
    if (!this.boxEl) {
      this.boxEl = h("div", { cls: "view3d-box", attrs: { "aria-hidden": "true" } });
      this.stage.append(this.boxEl);
    }
    const s = this.stage.getBoundingClientRect();
    Object.assign(this.boxEl.style, {
      left: `${Math.min(b.x0, b.x1) - s.left}px`,
      top: `${Math.min(b.y0, b.y1) - s.top}px`,
      width: `${Math.abs(b.x1 - b.x0)}px`,
      height: `${Math.abs(b.y1 - b.y0)}px`,
      display: "block",
    });
  }

  private hideBox(): void {
    if (this.boxEl) this.boxEl.style.display = "none";
  }

  /** A box let go: a click (no drag) picks as a click does, and a drag takes the objects it holds (onBox). */
  private finishBox(e: PointerEvent): void {
    const b = this.box;
    this.box = null;
    this.hideBox();
    if (!b) return;
    if (!b.moved) {
      this.pick(e);
      return;
    }
    const r = this.canvas.getBoundingClientRect();
    const box: ScreenBox = {
      x0: Math.min(b.x0, b.x1) - r.left,
      y0: Math.min(b.y0, b.y1) - r.top,
      x1: Math.max(b.x0, b.x1) - r.left,
      y1: Math.max(b.y0, b.y1) - r.top,
    };
    // drawn leftwards is a crossing, as in 2D
    this.onBox?.(box, e.clientX < b.x0, b.additive);
  }

  /** A right button let go: a press without a drag opens the menu, or the contextmenu event still to come does (see its listener). */
  private endRight(): void {
    const p = this.rightPress;
    this.rightPress = null;
    if (!p) return;
    if (!p.menuAt) this.rightEnd = { moved: p.moved };
    else if (!p.moved) this.onMenu?.(p.menuAt.x, p.menuAt.y);
  }

  /**
   * The objects a box over the view takes, by the model as it is drawn on screen (view3dBox.ts): the triangles and
   * the lines of the objects shown, cut where the section box leaves them out. Hidden objects behind others count.
   */
  idsInBox(box: ScreenBox, crossing: boolean): string[] {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return [];
    this.camera.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const w = rect.width;
    const hgt = rect.height;
    const clipped = this.clipHelper.visible;
    const shapes = new Map<number, { tris: number[]; segs: number[] }>();
    const shapeOf = (o: number): { tris: number[]; segs: number[] } => {
      let s = shapes.get(o);
      if (!s) shapes.set(o, (s = { tris: [], segs: [] }));
      return s;
    };
    const world = new THREE.Vector3();
    /** pushes the screen x and y (CSS px, from the canvas's top left) of the point (x, y, z), through the matrix m; NaN behind the eye */
    const screen = (m: ArrayLike<number>, x: number, y: number, z: number, out: number[]): void => {
      const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      if (!(cw > 0)) {
        out.push(Number.NaN, Number.NaN);
        return;
      }
      const nx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / cw;
      const ny = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / cw;
      out.push(((nx + 1) / 2) * w, ((1 - ny) / 2) * hgt);
    };
    /** whether the section box leaves out the point (x, y, z) of a mesh placed by `mw` */
    const leftOut = (mw: THREE.Matrix4, x: number, y: number, z: number): boolean => {
      if (!clipped) return false;
      world.set(x, y, z).applyMatrix4(mw);
      return !this.clipBox.containsPoint(world);
    };
    for (const g of this.faces) {
      const pos = g.mesh.geometry.getAttribute("position").array as Float32Array;
      const mw = g.mesh.matrixWorld;
      const m = new THREE.Matrix4().multiplyMatrices(vp, mw).elements;
      for (const run of g.runs) {
        if (this.objectVisible[run.obj] !== 1) continue;
        const s = shapeOf(run.obj);
        // a triangle is 9 numbers of position: its three corners in order
        for (let t = run.start; t < run.end; t++) {
          const i = 9 * t;
          if (leftOut(mw, (pos[i]! + pos[i + 3]! + pos[i + 6]!) / 3, (pos[i + 1]! + pos[i + 4]! + pos[i + 7]!) / 3, (pos[i + 2]! + pos[i + 5]! + pos[i + 8]!) / 3)) continue;
          screen(m, pos[i]!, pos[i + 1]!, pos[i + 2]!, s.tris);
          screen(m, pos[i + 3]!, pos[i + 4]!, pos[i + 5]!, s.tris);
          screen(m, pos[i + 6]!, pos[i + 7]!, pos[i + 8]!, s.tris);
        }
      }
    }
    for (const e of this.edges) {
      const pos = e.lines.geometry.getAttribute("position").array as Float32Array;
      const mw = e.lines.matrixWorld;
      const m = new THREE.Matrix4().multiplyMatrices(vp, mw).elements;
      for (const run of e.runs) {
        if (this.objectVisible[run.obj] !== 1) continue;
        const s = shapeOf(run.obj);
        // a segment is two vertices of 3 numbers each
        for (let k = run.start; k < run.end; k++) {
          const i = 6 * k;
          if (leftOut(mw, (pos[i]! + pos[i + 3]!) / 2, (pos[i + 1]! + pos[i + 4]!) / 2, (pos[i + 2]! + pos[i + 5]!) / 2)) continue;
          screen(m, pos[i]!, pos[i + 1]!, pos[i + 2]!, s.segs);
          screen(m, pos[i + 3]!, pos[i + 4]!, pos[i + 5]!, s.segs);
        }
      }
    }
    const objs: ObjectOnScreen[] = [];
    for (const [id, s] of shapes) objs.push({ id, tris: s.tris, segs: s.segs });
    const out = new Set<string>();
    for (const o of objectsInBox(box, crossing, objs)) {
      const id = this.objectIds[o];
      if (id !== undefined) out.add(id);
    }
    return [...out];
  }

  /** The object a click picks at a point of the screen (client px), thin ones it just missed too (pickNear.ts), or null over empty space. */
  objectAt(clientX: number, clientY: number): string | null {
    return pickNear((dx, dy) => {
      const hit = this.hitAt({ clientX: clientX + dx, clientY: clientY + dy } as MouseEvent);
      const id = hit ? this.objectOfHit(hit) : null;
      return hit && id !== null ? { id, far: hit.distance } : null;
    });
  }

  /** The buttons' drags: the left as the navigation has it, the middle and right as Rodeo or the look (setLookMouse) has them. */
  applyButtons(): void {
    const nav = this.nav;
    // a drawer of handles alone leaves the buttons to the view
    const drawing = this.drawer !== null && !this.drawer.hit;
    const left = drawing ? null : nav === "orbit" || nav === "origin" ? THREE.MOUSE.ROTATE : nav === "pan" ? THREE.MOUSE.PAN : null;
    const look = lookMouse();
    let middle: THREE.MOUSE | null = look ? BUTTON[look.middle] : THREE.MOUSE.DOLLY;
    const right = look ? (look.right === "menu" ? null : BUTTON[look.right]) : THREE.MOUSE.PAN;
    // Ctrl or Cmd with the middle button orbits, in a look whose left button selects (see the pointerdown capture)
    if (this.middleOrbit) middle = THREE.MOUSE.ROTATE;
    // a drawing tool has the left button: where no other button orbits, the middle does (the wheel still zooms)
    if (drawing && middle !== THREE.MOUSE.ROTATE && right !== THREE.MOUSE.ROTATE) middle = THREE.MOUSE.ROTATE;
    this.controls.mouseButtons = { LEFT: left, MIDDLE: middle, RIGHT: right };
    this.setHint(look);
  }

  /** The hint the view gives for its drags (its tooltip), as the look has the buttons. */
  private setHint(look: ReturnType<typeof lookMouse>): void {
    const hint =
      look === null
        ? "Drag to orbit · Shift-drag selects a box · right-drag pans · wheel zooms"
        : look.left === "select"
          ? "Drag a box to select · Ctrl+middle-drag (Cmd on a Mac) orbits · middle-drag pans · wheel zooms"
          : look.right === "orbit"
            ? "Drag to orbit · middle-drag pans · right-drag orbits · wheel zooms"
            : look.middle === "orbit"
              ? "Drag to orbit · middle-drag orbits · right-click for the menu · wheel zooms"
              : "Drag to orbit · middle-drag pans · right-click for the menu · wheel zooms";
    if (hint === this.hint) return;
    this.hint = hint;
    this.canvas.title = hint;
  }

  /**
   * Has a 2D tool draw in the view (draw3d.ts), or no tool (null): while one does, the left button is
   * its and the view's cursor a crosshair, and it paints over the view.
   */
  setDrawer(d: ViewDrawer | null): void {
    if (d === this.drawer) return;
    if (this.drawPress !== null) {
      this.drawPress = null;
      this.drawer?.leave();
      this.controls.enabled = true;
    }
    this.drawer = d;
    this.canvas.classList.toggle("drawing", d !== null && !d.hit);
    this.applyButtons();
    if (d && !this.drawLayer) {
      this.drawLayer = h("canvas", { cls: "view3d-draw-layer", attrs: { "aria-hidden": "true" } }) as HTMLCanvasElement;
      this.canvas.after(this.drawLayer);
    }
    this.paintDrawer();
  }

  /** The drawing tool's preview is painted again at the next frame (its pointer moved, or what it draws changed). */
  repaintDrawer(): void {
    if (this.drawFrame !== 0) return;
    this.drawFrame = requestAnimationFrame(() => {
      this.drawFrame = 0;
      this.paintDrawer();
    });
  }

  /** Paints the drawing tool's preview over the view now (and clears it without one). */
  private paintDrawer(): void {
    const layer = this.drawLayer;
    if (!layer) return;
    const w = this.canvas.clientWidth;
    const hgt = this.canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(hgt * dpr));
    if (layer.width !== bw || layer.height !== bh) {
      layer.width = bw;
      layer.height = bh;
    }
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    if (!this.drawer || !this.shown || w === 0 || hgt === 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawer.paint(ctx, w, hgt);
  }

  /**
   * Places model points on the canvas as the camera stands now (CanvasPoint), for painting many of
   * them: the camera is read once.
   */
  projector(): (x: number, y: number, z: number) => CanvasPoint {
    this.camera.updateMatrixWorld();
    this.shearOblique();
    const toView = this.camera.matrixWorldInverse.clone();
    const proj = this.camera.projectionMatrix.clone();
    const persp = this.camera === this.persp;
    const near = this.camera.near;
    const w = this.canvas.clientWidth;
    const hgt = this.canvas.clientHeight;
    const v = new THREE.Vector3();
    return (x, y, z) => {
      v.set(x, y, z).applyMatrix4(toView);
      // an orthogonal view draws everything in it, behind the camera's point or not
      const depth = persp ? -v.z - near : 1;
      v.applyMatrix4(proj);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * hgt, depth };
    };
  }

  /**
   * Shows 2D objects on their layers' planes (line segments, 6 numbers each, world mm), drawn as the
   * model's edges are, and the selected ones in the selection's colour, so what a 2D tool draws in the
   * view shows there; null takes them away.
   */
  setFlatLines(segments: ArrayLike<number> | null, selected?: ArrayLike<number>): void {
    for (const lines of this.flatLines) {
      lines.removeFromParent();
      lines.geometry.dispose();
      (lines.material as THREE.Material).dispose();
    }
    this.flatLines = [];
    const add = (segs: ArrayLike<number> | null | undefined, color: string | number): void => {
      if (!segs?.length) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(segs), 3));
      const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, toneMapped: false }));
      this.scene.add(lines);
      this.flatLines.push(lines);
    };
    add(segments, EDGE_COLOR);
    add(selected, ACCENT);
    this.showEmpty();
    this.requestRender();
  }

  /** Whether the visible layers have no 3D objects. */
  get bare(): boolean {
    return this.modelItems === 0;
  }

  /**
   * Says "No 3D objects" only when the view has nothing to show: no visible model, no 2D objects on
   * their planes, and no look grid or axes (Rhino's and SketchUp's give the empty view something to show).
   */
  private showEmpty(): void {
    const look = lookCanvas();
    this.empty.hidden = this.groundGrid.height !== null || this.modelItems > 0 || this.flatLines.length > 0 || look?.grid3d === true || look?.axes3d !== undefined;
  }

  /**
   * Turns the view about the middle of the faces of objects `ids`, or of the visible model when none
   * of them has faces (Flyover's Object Center).
   */
  orbitAboutObjects(ids: ReadonlySet<string>): void {
    const box = this.objectsBox(ids);
    if (box.isEmpty()) box.copy(this.visibleBox());
    if (box.isEmpty()) return;
    this.stopGlide();
    box.getCenter(this.controls.target);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Frames objects `ids` from the current direction (Fit to Objects), or the visible model when none of them is drawn. `flat`:
   * the points of the selected 2D objects, which lie on their layers' planes and so are not among the faces.
   */
  fitObjects(ids: ReadonlySet<string>, flat: readonly Vec3[] = []): void {
    const box = this.objectsBox(ids);
    for (const p of flat) box.expandByPoint(new THREE.Vector3(p[0], p[1], p[2]));
    const dir = this.camera.position.clone().sub(this.controls.target);
    this.frameView(dir.lengthSq() > 0 ? dir : new THREE.Vector3(...VIEW_DIRS.iso), box.isEmpty() ? undefined : box);
  }

  /** The box round the faces of objects `ids`, or null when none is drawn (Create Animation's centre). */
  boundsOf(ids: ReadonlySet<string>): { readonly min: Vec3; readonly max: Vec3 } | null {
    const box = this.objectsBox(ids);
    return box.isEmpty() ? null : { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
  }

  /** The box round each of objects `ids` that is drawn, in one pass over the faces (a box per object, as Compare outlines changes). */
  boundsEach(ids: ReadonlySet<string>): Map<string, { readonly min: Vec3; readonly max: Vec3 }> {
    const boxes = new Map<string, THREE.Box3>();
    const p = new THREE.Vector3();
    if (ids.size) {
      for (const g of this.faces) {
        const pos = g.mesh.geometry.getAttribute("position");
        for (const run of g.runs) {
          const id = this.objectIds[run.obj];
          if (!ids.has(id)) continue;
          let box = boxes.get(id);
          if (!box) boxes.set(id, (box = new THREE.Box3()));
          for (let i = run.start * 3; i < run.end * 3; i++) box.expandByPoint(p.fromBufferAttribute(pos, i));
        }
      }
    }
    const out = new Map<string, { readonly min: Vec3; readonly max: Vec3 }>();
    for (const [id, box] of boxes) out.set(id, { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] });
    return out;
  }

  /** The objects drawn with faces, top-level ones and ones in a group. */
  idsWithFaces(): Set<string> {
    const out = new Set<string>();
    for (const g of this.faces)
      for (const run of g.runs) {
        out.add(this.objectIds[run.obj]!);
        if (run.part >= 0) out.add(this.partIds[run.part]!);
      }
    return out;
  }

  /** The box round the faces of objects `ids`, top-level ones or ones in a group (empty when none is drawn). */
  private objectsBox(ids: ReadonlySet<string>): THREE.Box3 {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    if (!ids.size) return box;
    for (const g of this.faces) {
      const pos = g.mesh.geometry.getAttribute("position");
      // a triangle's first vertex is 3 x its number (see build)
      for (const run of g.runs) if (ids.has(this.objectIds[run.obj]) || (run.part >= 0 && ids.has(this.partIds[run.part]))) for (let i = run.start * 3; i < run.end * 3; i++) box.expandByPoint(p.fromBufferAttribute(pos, i));
    }
    box.union(this.clouds.box(undefined, ids));
    return box;
  }

  /**
   * Puts the eye `height` above the plane at `z`, looking level the way it looks now (Walkthrough's
   * Viewer Height).
   */
  standAt(z: number, height: number): void {
    this.stopGlide();
    const eye = this.camera.position;
    const ahead = this.controls.target.clone().sub(eye).setZ(0);
    if (ahead.lengthSq() === 0) ahead.set(0, 1, 0);
    ahead.setLength(Math.max(this.controls.target.distanceTo(eye), 1));
    eye.z = z + height;
    this.controls.target.copy(eye).add(ahead);
    this.controls.update();
    this.requestRender();
  }

  /**
   * A steered drag moved `dx`, `dy` CSS px: walking forward (up the screen) and turning, looking
   * round, riding up and down, or moving along the sightline.
   */
  private steerBy(dx: number, dy: number): void {
    const eye = this.camera.position;
    const target = this.controls.target;
    const step = this.modelRadius() / STEER_PX;
    const turn = (axis: THREE.Vector3, angle: number): void => {
      target.sub(eye).applyAxisAngle(axis, angle).add(eye);
    };
    const up = new THREE.Vector3(0, 0, 1);
    if (this.nav === "walk") {
      const ahead = target.clone().sub(eye).setZ(0);
      if (ahead.lengthSq() > 0) {
        const by = ahead.normalize().multiplyScalar(-dy * step);
        eye.add(by);
        target.add(by);
      }
      turn(up, -dx * TURN_PER_PX);
    } else if (this.nav === "look") {
      turn(up, -dx * TURN_PER_PX);
      // tilting no further than straight up or down
      const sight = target.clone().sub(eye);
      const pitch = Math.asin(THREE.MathUtils.clamp(sight.z / sight.length(), -1, 1));
      const tilt = THREE.MathUtils.clamp(pitch - dy * TURN_PER_PX, -MAX_PITCH, MAX_PITCH) - pitch;
      const side = new THREE.Vector3().crossVectors(sight, up);
      if (side.lengthSq() > 0) turn(side.normalize(), tilt);
    } else if (this.nav === "elevator") {
      eye.z -= dy * step;
      target.z -= dy * step;
    } else if (this.nav === "move") {
      const sight = target.clone().sub(eye).normalize().multiplyScalar(-dy * step);
      eye.add(sight);
      target.add(sight);
    }
    this.controls.update();
    this.requestRender();
  }

  /** Makes the point under the pointer the centre the view orbits about; nothing happens over empty space. */
  private orbitAbout(e: MouseEvent): void {
    const hit = this.hitAt(e);
    if (!hit) return;
    this.controls.target.copy(hit.point);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Lights the model with the light objects that are on, on visible layers: directional ones, then
   * the ones nearest the point the view looks at, MAX_LAMPS in all (see nearestLamps). While the
   * sun casts shadows, so do the first of them of each kind, SHADOW_LAMPS.
   */
  private applyLights(): void {
    this.applyBeams();
    const target = this.controls.target;
    const shown = this.viz.lights ? nearestLamps(this.lights.filter((l) => l.on && l.brightness > 0 && this.isLayerVisible(l.layerId)), target) : [];
    const left = { ...SHADOW_LAMPS };
    const shadows = new Set(this.viz.shadows ? shown.filter((l) => left[l.kind]-- > 0) : []);
    const gain = this.viz.sun === "off" ? NIGHT_LAMP_GAIN : 1;
    const ids = `${gain} ${shown.map((l) => (shadows.has(l) ? `${l.id}+shadow` : l.id)).join(" ")}`;
    if (ids === this.lampIds && shown.length === this.lamps.children.filter((c) => c instanceof THREE.Light).length) return;
    this.lampIds = ids;
    for (const l of [...this.lamps.children]) {
      this.lamps.remove(l);
      if (l instanceof THREE.Light) l.dispose();
    }
    const box = shadows.size ? this.visibleBox() : null;
    for (const l of shown) {
      const parts = lamp(l, gain);
      const light = parts[0];
      if (box && shadows.has(l) && (light instanceof THREE.SpotLight || light instanceof THREE.PointLight || light instanceof THREE.DirectionalLight)) {
        lampShadow(light, box, target, (base) => this.shadowMap(base));
      }
      this.lamps.add(...parts);
    }
    this.requestRender();
  }

  /** What the view is drawn on: paper for Sketch, night with the sun off, else a light grey. */
  private background(): number {
    return this.mode === "sketch" ? PAPER : this.viz.sun === "off" ? NIGHT_BACKGROUND : (lookBackground() ?? BACKGROUND);
  }

  /** Draws every spot that is on as a beam while there's haze (Viz3D.haze), not only the MAX_LAMPS that light the model. */
  private applyBeams(): void {
    const gain = this.viz.sun === "off" ? NIGHT_LAMP_GAIN : 1;
    const haze = this.viz.lights ? this.viz.haze : 0;
    const spots = haze > 0 ? this.lights.filter((l) => l.kind === "spot" && l.on && l.brightness > 0 && this.isLayerVisible(l.layerId)) : [];
    const key = `${haze} ${gain} ${spots.map((l) => l.id).join(" ")}`;
    if (key === this.beamKey && this.lights === this.beamLights) return;
    this.beamKey = key;
    this.beamLights = this.lights;
    disposeBeams(this.beams);
    if (spots.length) {
      const box = this.visibleBox();
      const beams = spots.map((l) => ({
        at: new THREE.Vector3(...l.position),
        aim: new THREE.Vector3(...l.direction).normalize(),
        spread: l.spread,
        beam: l.beam,
        color: l.color,
        strength: SUN_INTENSITY * l.brightness * gain * VIEW_BEAMS,
      }));
      // each beam stops at the first thing its axis meets: the deck, not the ground under it
      const reaches = surfaceReaches(
        beams.map((b) => ({ at: b.at.toArray(), aim: b.aim.toArray(), far: boxReach(b.at, b.aim, box) })),
        this.faces.map((f) => f.mesh.geometry),
      );
      this.beams.add(...beamGroup(beams.map((b, i) => ({ ...b, reach: reaches[i] })), box, 0.001, haze).children);
    }
    this.requestRender();
  }

  /** Once the view settles, lights the model with the light objects nearest where it now looks. */
  private queueLamps(): void {
    if (!this.viz.lights || this.lights.length <= MAX_LAMPS) return;
    clearTimeout(this.lampTimer);
    this.lampTimer = window.setTimeout(() => this.applyLights(), LAMP_SETTLE_MS);
  }

  private isLayerVisible(layer: string): boolean {
    return this.visibleLayers === null || this.visibleLayers.has(layer);
  }

  /** The layers the view shows (setVisibleLayers), or null for all of them. */
  get shownLayers(): ReadonlySet<string> | null {
    return this.visibleLayers;
  }

  /** Points the camera at the visible geometry from `dir`, sized to fit whatever the window's shape. */
  private frameView(dir: THREE.Vector3, fitted?: THREE.Box3): void {
    this.stopGlide();
    this.framed = true;
    // the projection's lens again, after looking through a camera
    if (this.persp.fov !== this.viz.lens) {
      this.persp.fov = this.viz.lens;
      this.persp.updateProjectionMatrix();
    }
    this.updateClipping();
    const box = fitted ?? this.visibleBox();
    const center = box.getCenter(new THREE.Vector3());
    const radius = sceneRadius(box.getSize(new THREE.Vector3()).length());
    const halfV = THREE.MathUtils.degToRad(this.viz.lens / 2);
    // fit the width the palettes leave clear
    const w = this.host.clientWidth;
    const clear = this.clearInsets(w);
    const share = w > 0 ? Math.max(0.2, (w - clear.left - clear.right) / w) : 1;
    const halfH = Math.atan(Math.tan(halfV) * this.aspect * share);
    const distance = (radius / Math.sin(Math.min(halfV, halfH))) * 1.1;
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir.normalize(), distance);
    if (this.camera === this.ortho) {
      // as much as the perspective camera would show at the centre
      this.orthoHalf = distance * Math.tan(halfV);
      this.ortho.zoom = 1;
      this.setOrthoFrustum();
      this.ortho.updateProjectionMatrix();
    }
    this.controls.update();
    this.requestRender();
  }

  /** Box of the visible layers' geometry; the 2D objects shown on their planes when there is none; else the whole model; a 5 m cube when empty. */
  private visibleBox(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const [layer, layerBox] of this.layerBoxes) {
      if (this.isLayerVisible(layer)) box.union(layerBox);
    }
    for (const c of this.content.values()) {
      if (this.isLayerVisible(c.layer)) box.union(c.box);
    }
    box.union(this.clouds.box((layer) => this.isLayerVisible(layer)));
    if (box.isEmpty() && this.bare) for (const lines of this.flatLines) box.expandByObject(lines);
    if (box.isEmpty()) box.copy(this.wholeBox());
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(5000, 5000, 5000));
    return box;
  }

  /** Box of the model and the features' content, visible or not. */
  private wholeBox(): THREE.Box3 {
    const box = this.modelBox.clone();
    for (const c of this.content.values()) box.union(c.box);
    box.union(this.clouds.box());
    return box;
  }

  private modelRadius(): number {
    const box = this.wholeBox();
    if (box.isEmpty()) return 2500;
    return sceneRadius(box.getSize(new THREE.Vector3()).length());
  }

  /** Clip planes and dolly limits from the whole model's size, so the depth buffer stays precise. */
  private updateClipping(): void {
    // a matched photo may have been taken from far off a small model: the camera can stand there
    const radius = Math.max(this.modelRadius(), this.backdrop ? this.backdrop.eye.distanceTo(this.backdrop.target) / 25 : 0);
    const clip = clipPlanes(radius);
    this.clipNear = clip.near;
    for (const cam of [this.persp, this.ortho]) {
      cam.near = clip.near;
      cam.far = clip.far;
      cam.updateProjectionMatrix();
    }
    this.controls.minDistance = clip.near;
    this.controls.maxDistance = this.persp.far / 2;
    this.syncNear();
  }

  /**
   * Moves the perspective camera's near plane out to the drawn model while the camera stands well off
   * it (cameraNear), so faces that lie close together stop fighting in the depth buffer. Only when the
   * near plane changes by more than a twentieth, so a slow orbit does not rebuild the projection each frame.
   */
  private syncNear(): void {
    if (this.camera !== this.persp) return;
    const box = this.drawnBox();
    const distance = box.isEmpty() ? 0 : box.distanceToPoint(this.camera.position);
    const near = cameraNear({ near: this.clipNear, far: this.persp.far }, distance);
    if (Math.abs(near - this.persp.near) <= 0.05 * this.persp.near) return;
    this.persp.near = near;
    this.persp.updateProjectionMatrix();
  }

  /** A box round everything the perspective camera could cut: the model, its section box, the grids and axes, and the lamps and their beams. */
  private drawnBox(): THREE.Box3 {
    const box = this.wholeBox();
    box.union(this.visibleBox());
    if (this.clipHelper.visible) box.union(this.clipBox);
    for (const a of this.lookAxes ?? []) box.expandByObject(a);
    if (this.lookGrid) box.expandByObject(this.lookGrid.lines);
    if (this.planeGrid) box.expandByObject(this.planeGrid);
    box.expandByObject(this.lamps);
    box.expandByObject(this.beams);
    return box;
  }

  /** Frees the materials of the model before (retired). */
  private freeRetired(): void {
    if (!this.retired.length) return;
    for (const m of this.retired) m.dispose();
    this.retired = [];
  }

  /**
   * Frees the textures `stale` picks, by index and the bytes each was decoded from, with their masks
   * and clamped copies.
   */
  private dropTextures(stale: (idx: number, from: { readonly image: Uint8Array; readonly mask: Uint8Array | undefined; readonly tint: string | null } | undefined) => boolean): void {
    for (const [idx, tex] of [...this.textures]) {
      if (!stale(idx, this.textureBytes.get(idx))) continue;
      releaseTexture(tex);
      this.textures.delete(idx);
      const mask = this.masks.get(idx);
      if (mask) releaseTexture(mask);
      this.masks.delete(idx);
      this.textureBytes.delete(idx);
      for (const [key, copy] of [...this.clamped]) {
        if (!key.startsWith(`${idx}|`)) continue;
        releaseTexture(copy);
        this.clamped.delete(key);
      }
    }
  }

  /**
   * Empties the scene and frees its GPU memory and textures. `replacing`: a new model follows at
   * once (setModel), which keeps the textures it still shows and frees the materials after its
   * first frame.
   */
  private clearModel(replacing = false): void {
    this.serial++;
    this.modelOf = null;
    // a hidden view draws no frame to free them after
    const later = replacing && this.shown && this.renderer !== null;
    for (const g of this.faces) {
      this.scene.remove(g.mesh);
      if (replacing) this.lastFaces.set(g.merged.key, g);
      else freeFaces(g);
      for (const m of [g.shaded, g.textured, g.plain]) {
        if (m && later) this.retired.push(m);
        else m?.dispose();
      }
    }
    if (!later) this.freeRetired();
    for (const e of this.edges) {
      this.scene.remove(e.lines);
      // lines found for a face group's meshes go with that group
      if (!e.found) {
        if (replacing) this.lastEdges.set(e.merged.key, e);
        else freeEdges(e);
      }
      if (e.dashed) this.scene.remove(e.dashed);
      for (const l of e.sketch ?? []) this.scene.remove(l);
    }
    if (!replacing) {
      this.freeLast();
      this.dropTextures(() => true);
      this.forgetNumbers();
    }
    this.corners?.dropCutOuts();
    this.faces = [];
    this.edges = [];
    this.faceByMesh.clear();
    this.loading.clear();
    this.objectLayer = [];
    this.objectVisible = new Uint8Array(0);
    this.layerBoxes.clear();
    this.modelBox.makeEmpty();
  }

  /** Frees what is left of the last model's groups: those the new one did not carry over. */
  private freeLast(): void {
    for (const g of this.lastFaces.values()) freeFaces(g);
    for (const e of this.lastEdges.values()) freeEdges(e);
    this.lastFaces.clear();
    this.lastEdges.clear();
  }

  private forgetNumbers(): void {
    this.objectIds = [];
    this.partIds = [];
    this.objectNumbers.clear();
    this.partNumbers.clear();
  }

  /**
   * Merges the meshes into one geometry per colour, opacity and texture, and one edge set per colour. A group whose meshes
   * are the very ones the last model's group was made of (an edit leaves most as they were) takes that one's geometry, its
   * buffers on the graphics card, its picking boxes and the module's copy.
   */
  private build(meshes: readonly Mesh3D[]): void {
    // numbers of objects long gone pile up: start again, with every group merged anew
    const most = 2 * meshes.length + 1000;
    if (this.objectIds.length > most || this.partIds.length > most) {
      this.freeLast();
      this.forgetNumbers();
    }
    const faceBuilds = new Map<string, FaceBuild>();
    const edgeBuilds = new Map<string, EdgeBuild>();
    // pass 1: count what each merged array needs, so each is allocated once
    meshes.forEach((m, at) => {
      const tris = Math.floor(m.triangles.length / 9);
      if (tris > 0) {
        const { key, opacity, texture, clamp } = this.faceKey(m);
        let fb = faceBuilds.get(key);
        if (!fb) {
          fb = {
            color: m.color,
            opacity,
            recessed: m.recessed === true,
            texture,
            clamp,
            meshes: [],
            order: [],
            kept: null,
            imageSize: this.imageSizeOf(texture) ?? DEFAULT_IMAGE_MM,
            edged: false,
            tris: 0,
            fill: 0,
            positions: EMPTY,
            uvs: null,
            runs: [],
          };
          faceBuilds.set(key, fb);
        }
        fb.tris += tris;
        fb.meshes.push(m);
        fb.order.push(at);
        if (m.edges.length > 0) fb.edged = true;
      }
      const segs = Math.floor(m.edges.length / 6);
      if (segs > 0) {
        let eb = edgeBuilds.get(m.color);
        if (!eb) {
          eb = { segs: 0, fill: 0, positions: EMPTY, runs: [], meshes: [], kept: null, boxes: new Map() };
          edgeBuilds.set(m.color, eb);
        }
        eb.segs += segs;
        eb.meshes.push(m);
      }
    });
    for (const [key, fb] of faceBuilds) {
      const last = this.lastFaces.get(key);
      if (!last || last.merged.imageSize !== this.imageSizeOf(fb.texture) || !sameMeshes(last.merged.meshes, fb.meshes)) continue;
      fb.kept = last;
      this.lastFaces.delete(key);
    }
    for (const [key, eb] of edgeBuilds) {
      const last = this.lastEdges.get(key);
      if (!last || !sameMeshes(last.merged.meshes, eb.meshes)) continue;
      eb.kept = last;
      this.lastEdges.delete(key);
    }
    // the rest go before their successors are allocated
    this.freeLast();
    try {
      this.merge(meshes, faceBuilds, edgeBuilds);
    } catch (err) {
      // out of memory part way: a geometry carried over that is not in the new model yet is freed here, the others with the model
      const taken = new Set([...this.faces, ...this.edges].map((g) => g.merged));
      for (const { kept } of faceBuilds.values()) if (kept && !taken.has(kept.merged)) freeFaces(kept);
      for (const { kept } of edgeBuilds.values()) if (kept && !taken.has(kept.merged)) freeEdges(kept);
      throw err;
    }
  }

  /** Copies the geometry of the groups not carried over (build) and puts every group in the scene. */
  private merge(meshes: readonly Mesh3D[], faceBuilds: ReadonlyMap<string, FaceBuild>, edgeBuilds: ReadonlyMap<string, EdgeBuild>): void {
    for (const fb of faceBuilds.values()) {
      if (fb.kept) continue;
      fb.positions = new Float32Array(fb.tris * 9);
      if (this.imageSizeOf(fb.texture) !== null) fb.uvs = new Float32Array(fb.tris * 6);
    }
    for (const eb of edgeBuilds.values()) if (!eb.kept) eb.positions = new Float32Array(eb.segs * 6);

    // pass 2: copy the geometry in, recording which object (and which object inside a group) each run belongs to
    for (const m of meshes) {
      const tris = Math.floor(m.triangles.length / 9);
      const segs = Math.floor(m.edges.length / 6);
      if (tris === 0 && segs === 0) continue;
      const obj = this.objectOf(m);
      const part = this.partOf(m);
      const fb = tris > 0 ? faceBuilds.get(this.faceKey(m).key)! : null;
      if (fb && !fb.kept) {
        const src = m.triangles.subarray(0, tris * 9);
        const t0 = fb.fill;
        fb.positions.set(src, t0 * 9);
        if (fb.uvs && m.uvs?.length === tris * 6) ownUvsInto(m.uvs, fb.uvs.subarray(t0 * 6, (t0 + tris) * 6));
        else if (fb.uvs) boxUvsInto(src, fb.uvs.subarray(t0 * 6, (t0 + tris) * 6), fb.imageSize);
        fb.fill += tris;
        // its layer's box takes these in with the boxes rays are cast against (pickBoxes)
        fb.runs.push({ start: t0, end: fb.fill, obj, part });
      }
      const eb = segs > 0 ? edgeBuilds.get(m.color)! : null;
      if (eb && !eb.kept) {
        const src = m.edges.subarray(0, segs * 6);
        const s0 = eb.fill;
        eb.positions.set(src, s0 * 6);
        eb.fill += segs;
        eb.runs.push({ start: s0, end: eb.fill, obj, part });
        extendBounds(eb.boxes, m.layerId, src);
      }
    }

    this.objectVisible = new Uint8Array(this.objectIds.length);
    for (const [key, fb] of faceBuilds) this.addFaces(key, fb);
    this.setBehind([...faceBuilds.values()].map((fb) => fb.order));
    for (const [key, eb] of edgeBuilds) this.addEdges(key, eb);
    for (const { merged } of [...this.faces, ...this.edges]) for (const [layer, b] of merged.boxes) this.growLayerBox(layer, b);
    for (const box of this.layerBoxes.values()) this.modelBox.union(box);
  }

  /** A face group's geometry with what is worked out from it. */
  private mergedFaces(key: string, fb: FaceBuild): Pick<FaceGroup, "merged" | "index" | "runs" | "pick" | "held" | "light" | "meshLines"> & { geometry: THREE.BufferGeometry } {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(fb.positions, 3));
    if (fb.uvs) geometry.setAttribute("uv", new THREE.BufferAttribute(fb.uvs, 2));
    const { pick, boxes } = this.pickBoxes(fb);
    boundBy(geometry, boxes);
    const index = new THREE.BufferAttribute(new Uint32Array(fb.tris * 3), 1);
    geometry.setIndex(index);
    const runs = fb.runs;
    const held: KeyedRunSet = { key: newHeldSetKey(), load: () => ({ runs: flatRuns(runs), xyz: positionsOf(geometry) }) };
    // the geometry goes from model to model with the module's copy, so it is what the copy lives as long as
    watchHeldSet(geometry, held.key);
    return { geometry, index, runs, pick, held, light: null, meshLines: null, merged: { key, meshes: fb.meshes, imageSize: this.imageSizeOf(fb.texture), boxes, whole: false } };
  }

  /** Puts a face group in the scene. Its mesh and materials are always new, so faces that lie on each other are drawn in the same order as in a model built whole. */
  private addFaces(key: string, fb: FaceBuild): void {
    const { geometry, index, runs, pick, held, light, meshLines, merged } = fb.kept ? { ...fb.kept, geometry: fb.kept.mesh.geometry } : this.mergedFaces(key, fb);
    const shaded = faceMaterial(fb.color, fb.opacity, fb.recessed);
    const textured = fb.texture >= 0 ? faceMaterial(fb.color, fb.opacity, fb.recessed) : null;
    if (this.viz.shadows) this.giveNormals(geometry);
    const mesh = new THREE.Mesh(geometry, shaded);
    // glass lets the sun through
    mesh.castShadow = fb.opacity >= 0.95;
    mesh.receiveShadow = true;
    const cutout = textured !== null && this.resourceByIndex.get(fb.texture)?.mask !== undefined;
    // glass takes no shade where faces meet, and what is seen through it keeps its own
    if (cutout) mesh.layers.enable(FRONT_LAYER);
    else if (fb.opacity >= 0.95) mesh.layers.enable(fb.edged ? SHADED_LAYER : UNLINED_LAYER);
    const group: FaceGroup = { merged, mesh, index, runs, pick, held, texture: fb.texture, recessed: fb.recessed, clamp: fb.clamp, cutout, shaded, textured, plain: null, light, meshLines };
    this.scene.add(mesh);
    this.faces.push(group);
    this.faceByMesh.set(mesh, group);
  }

  /** Sets back the opaque groups that a later solid in the same place hides (sameSpot.ts); `order` is each group's meshes' places in the model. */
  private setBehind(order: readonly (readonly number[])[]): void {
    const at = this.faces.flatMap((g, i) => (g.shaded.opacity >= 1 && !g.cutout ? [i] : []));
    for (const k of behindGroups(at.map((i) => ({ obj: (r) => this.faces[i]!.runs[r]!.obj, order: order[i]!, boxes: this.faces[i]!.pick.whole })))) {
      const g = this.faces[at[k]!]!;
      g.recessed = true;
      setBack(g.shaded, true);
      if (g.textured) setBack(g.textured, true);
    }
  }

  /** The boxes rays are cast against (PickBoxes) for a face group being built, and the box it has on each layer. */
  private pickBoxes(fb: FaceBuild): { pick: PickBoxes; boxes: Map<string, number[]> } {
    const chunks = pickChunks(fb.positions, fb.runs, PICK_CHUNK);
    const boxes = new Map<string, number[]>();
    fb.runs.forEach((run, r) => growBox(boxes, this.objectLayer[run.obj]!, chunks.whole.subarray(6 * r, 6 * r + 6)));
    return { pick: { start: chunks.start, end: chunks.end, obj: chunks.obj, box: chunks.box, whole: chunks.whole }, boxes };
  }

  /** Normals for shadows, made the first time a sun casts them on these faces. */
  private giveNormals(geometry: THREE.BufferGeometry): void {
    if (geometry.getAttribute("normal")) return;
    geometry.setAttribute("normal", faceNormals(geometry.getAttribute("position").array as Float32Array));
  }

  /** An edge set's geometry with what is worked out from it. */
  private mergedEdges(key: string, eb: EdgeBuild): Pick<EdgeGroup, "merged" | "index" | "runs" | "held"> & { geometry: THREE.BufferGeometry } {
    const runs = eb.runs;
    const { geometry, index, held } = lineGeometry(eb.positions, runs, eb.boxes);
    return { geometry, index, runs, held, merged: { key, meshes: eb.meshes, imageSize: null, boxes: eb.boxes, whole: false } };
  }

  private addEdges(key: string, eb: EdgeBuild): void {
    const { geometry, index, runs, held, merged } = eb.kept ? { ...eb.kept, geometry: eb.kept.lines.geometry } : this.mergedEdges(key, eb);
    const lines = new THREE.LineSegments(geometry, this.edgeMaterial);
    this.scene.add(lines);
    this.edges.push({ merged, lines, index, runs, held, found: null, dashed: null, sketch: null });
  }

  /**
   * Puts the lines of the meshes that hold no edges in the scene, once a model's first line mode is on: a Vectorworks
   * mesh and most imports are faces alone, and Wireframe, Hidden Line and Sketch would show nothing of them.
   */
  private addMeshLines(): void {
    if (!isLineMode(this.mode) || this.edges.some((e) => e.found)) return;
    for (const g of this.faces) {
      g.meshLines ??= findMeshLines(g);
      for (const { geometry, kind, merged, index, runs, held } of g.meshLines) {
        const lines = new THREE.LineSegments(geometry, this.edgeMaterial);
        this.scene.add(lines);
        const edge: EdgeGroup = { merged, lines, index, runs, held, found: kind, dashed: null, sketch: null };
        this.edges.push(edge);
        this.showLines(edge);
      }
    }
    dropMeshEdgesRoom();
    this.selectionStale = true;
  }

  /**
   * Merge key of a mesh: colour, opacity, the texture when it has an image or a preview to take a colour
   * from, and the directions its texture does not repeat in (so clamped faces form their own group).
   */
  private faceKey(m: Mesh3D): { key: string; opacity: number; texture: number; clamp: string } {
    const opacity = Math.min(1, Math.max(0, m.opacity));
    const res = this.resourceByIndex.get(m.texture);
    const texture = res?.image?.length || res?.preview?.length ? m.texture : -1;
    const clamp = texture >= 0 && m.textureClamp ? `${m.textureClamp.u ? "u" : ""}${m.textureClamp.v ? "v" : ""}` : "";
    return { key: `${m.color}|${opacity}|${texture}|${m.recessed ? "r" : ""}|${clamp}`, opacity, texture, clamp };
  }

  /** Image size in mm of a texture that has an image, or null. */
  private imageSizeOf(index: number): number | null {
    const res = this.resourceByIndex.get(index);
    if (!res?.image || res.image.length === 0) return null;
    return res.imageSize && res.imageSize > 0 ? res.imageSize : DEFAULT_IMAGE_MM;
  }

  /** Number of the object a mesh belongs to: the one it had in the last model, or a new one. */
  private objectOf(m: Mesh3D): number {
    let obj = this.objectNumbers.get(m.objectId);
    if (obj === undefined) {
      obj = this.objectIds.length;
      this.objectNumbers.set(m.objectId, obj);
      this.objectIds.push(m.objectId);
    }
    this.objectLayer[obj] ??= m.layerId;
    return obj;
  }

  /** Number of the object inside a top-level group a mesh belongs to (Mesh3D.partId), as objectOf; -1 for none. */
  private partOf(m: Mesh3D): number {
    if (m.partId === undefined) return -1;
    let part = this.partNumbers.get(m.partId);
    if (part === undefined) {
      part = this.partIds.length;
      this.partNumbers.set(m.partId, part);
      this.partIds.push(m.partId);
    }
    return part;
  }

  /** Grows the bounding box of a layer by a box (least x, y, z, then greatest). */
  private growLayerBox(layer: string, b: ArrayLike<number>): void {
    let box = this.layerBoxes.get(layer);
    if (!box) {
      box = new THREE.Box3();
      this.layerBoxes.set(layer, box);
    }
    box.expandByPoint(new THREE.Vector3(b[0], b[1], b[2]));
    box.expandByPoint(new THREE.Vector3(b[3], b[4], b[5]));
  }

  /** Rewrites every index buffer to the objects on visible layers and sets the draw ranges. */
  /** The light objects' shadows are drawn again at the next frame: what the model shows has changed. */
  private staleShadows(): void {
    for (const c of this.lamps.children) if (c instanceof THREE.Light && c.castShadow && "shadow" in c && c.shadow instanceof THREE.LightShadow) c.shadow.needsUpdate = true;
  }

  private applyVisibility(): void {
    this.modelSerial++;
    this.selectionStale = true;
    for (let o = 0; o < this.objectLayer.length; o++) {
      const layer = this.objectLayer[o];
      // a number whose object is gone (objectNumbers) has no layer
      this.objectVisible[o] = layer !== undefined && this.isLayerVisible(layer) ? 1 : 0;
    }
    let items = 0;
    for (const g of this.faces) {
      const n = showRuns(g, 3, this.objectVisible);
      g.mesh.geometry.setDrawRange(0, n);
      items += n / 3;
    }
    const grayed = this.grayedLayers.size > 0 ? Uint8Array.from(this.objectLayer, (l, o) => (l !== undefined && this.objectVisible[o] === 1 && this.grayedLayers.has(l) ? 1 : 0)) : null;
    this.objectGrayed = grayed?.includes(1) ? grayed : null;
    for (const e of this.edges) items += this.showLines(e) / 2;
    for (const [obj, c] of this.content) {
      obj.visible = this.isLayerVisible(c.layer);
      if (obj.visible) items++;
    }
    items += this.clouds.applyVisibility((layer) => this.isLayerVisible(layer));
    this.linesGrayed = this.objectGrayed !== null && isLineMode(this.mode);
    this.modelItems = items;
    this.showEmpty();
    this.staleShadows();
    this.requestRender();
  }

  /** Has a group's lines be those of the visible objects, the grayed layers' pale in the line modes; returns how many vertices are drawn. */
  private showLines(e: EdgeGroup): number {
    const { geometry } = e.lines;
    geometry.clearGroups();
    e.lines.material = this.edgeMaterial;
    const grayed = isLineMode(this.mode) ? this.objectGrayed : null;
    let n: number;
    if (grayed && e.runs.some((r) => grayed[r.obj] === 1)) {
      // the pale ones first in the index, then the rest
      const pale = fillIndexRuns(flatRuns(e.runs), 2, grayed);
      const plain = fillIndexRuns(flatRuns(e.runs), 2, this.objectVisible.map((v, o) => (grayed[o] === 1 ? 0 : v)));
      const index = e.index.array as Uint32Array;
      index.set(pale);
      index.set(plain, pale.length);
      e.index.needsUpdate = true;
      e.merged.whole = false;
      geometry.addGroup(0, pale.length, 0);
      geometry.addGroup(pale.length, plain.length, 1);
      e.lines.material = [this.grayedMaterial, this.edgeMaterial];
      n = pale.length + plain.length;
    } else n = showRuns(e, 2, this.objectVisible);
    geometry.setDrawRange(0, n);
    return n;
  }

  /** The colour a grayed layer's lines have over the background: as faint as the plan's ghosted layers. */
  private grayLines(): void {
    if (!this.objectGrayed) return;
    const ink = new THREE.Color(EDGE_COLOR).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const paper = new THREE.Color(this.background()).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const mix = (i: number, p: number): number => p + (i - p) * GRAYED_LINES;
    this.grayedMaterial.color.setRGB(mix(ink.r, paper.r), mix(ink.g, paper.g), mix(ink.b, paper.b), THREE.SRGBColorSpace);
    // they never stand in front of the others where there are no faces
    this.grayedMaterial.depthWrite = this.mode !== "wireframe";
  }

  /** Puts each face group in the material of the mode, shows or hides the faces, the dashed hidden edges and the sketch strokes. */
  private applyMode(): void {
    this.addMeshLines();
    if (this.objectGrayed && isLineMode(this.mode) !== this.linesGrayed) for (const e of this.edges) this.showLines(e);
    this.linesGrayed = this.objectGrayed !== null && isLineMode(this.mode);
    const sketch = this.mode === "sketch";
    const lines = this.mode === "hidden" || this.mode === "dashed";
    // Shaded and Textured, and the realistic modes, which draw as Shaded without their renderer
    const shaded = !sketch && !lines && this.mode !== "wireframe";
    const o = this.viz.shaded;
    for (const g of this.faces) {
      const k = g.recessed ? 1 : 0;
      // cut-out textures (plants, image props) keep their pictures, as a white card they would be wrong
      const textured = g.cutout || (shaded && (this.mode === "textured" || o.textures) && o.colors);
      g.mesh.material = sketch
        ? this.paperFaces[k]
        : lines
          ? this.hiddenFaces[k]
          : textured && g.textured?.userData.ready
            ? g.textured
            : o.colors
              ? g.shaded
              : this.plainOf(g);
      g.mesh.visible = this.mode !== "wireframe";
      g.mesh.receiveShadow = !o.groundOnly;
    }
    this.ground.visible = shaded && o.groundOnly && this.viz.shadows;
    for (const e of this.edges) {
      if (e.found === "facets") {
        e.lines.visible = this.mode === "wireframe";
        continue;
      }
      if (sketch && !e.sketch) {
        // the same geometry again, so the same draw range
        e.sketch = this.sketchMaterials.map((m) => {
          const l = new THREE.LineSegments(e.lines.geometry, m);
          l.renderOrder = 1;
          this.scene.add(l);
          return l;
        });
      }
      for (const l of e.sketch ?? []) l.visible = sketch;
      e.lines.visible = !sketch && ((o.edges && !e.found) || !shaded);
      if (this.mode === "dashed" && !e.dashed) {
        // the same geometry, so the same draw range; dashes need the distance along the edges
        e.dashed = new THREE.LineSegments(e.lines.geometry, this.dashedMaterial);
        e.lines.geometry.setAttribute("lineDistance", lineDistances(e.lines.geometry.getAttribute("position").array));
        e.dashed.renderOrder = 1;
        this.scene.add(e.dashed);
      }
      if (e.dashed) e.dashed.visible = this.mode === "dashed";
    }
    this.staleShadows();
  }

  /** Every material the model and the selection's highlight are drawn with, for the clip planes. */
  private materials(): THREE.Material[] {
    const out: THREE.Material[] = [...this.hiddenFaces, ...this.paperFaces, ...this.sketchMaterials, this.edgeMaterial, this.grayedMaterial, this.dashedMaterial, this.selectionFaces, this.selectionThrough, this.selectionLines];
    for (const g of this.faces) {
      out.push(g.shaded);
      if (g.textured) out.push(g.textured);
      if (g.plain) out.push(g.plain);
    }
    out.push(...this.clouds.materials());
    return out;
  }

  /** Cuts the model to the clip cube (fractions of its box along each axis), with the cube's outline shown, or uncuts it. */
  private applyClip(): void {
    const c = this.viz.clip;
    // the cube is fractions of the model's box, its point clouds' too
    const frame = this.modelBox.clone().union(this.clouds.box());
    const on = c.on && !frame.isEmpty();
    if (on) {
      const { min, max } = frame;
      // a side left whole sits a hair outside the model: a face lying exactly on a clip plane would speckle
      const edge = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) * 1e-4 + 0.01;
      const at = (lo: number, hi: number, f: number) => (f <= 0 ? lo - edge : f >= 1 ? hi + edge : lo + (hi - lo) * f);
      const x0 = at(min.x, max.x, Math.min(c.x[0], c.x[1]));
      const x1 = at(min.x, max.x, Math.max(c.x[0], c.x[1]));
      const y0 = at(min.y, max.y, Math.min(c.y[0], c.y[1]));
      const y1 = at(min.y, max.y, Math.max(c.y[0], c.y[1]));
      const z0 = at(min.z, max.z, Math.min(c.z[0], c.z[1]));
      const z1 = at(min.z, max.z, Math.max(c.z[0], c.z[1]));
      // a plane keeps what lies on the side its normal points to
      this.clipPlanes[0].set(new THREE.Vector3(1, 0, 0), -x0);
      this.clipPlanes[1].set(new THREE.Vector3(-1, 0, 0), x1);
      this.clipPlanes[2].set(new THREE.Vector3(0, 1, 0), -y0);
      this.clipPlanes[3].set(new THREE.Vector3(0, -1, 0), y1);
      this.clipPlanes[4].set(new THREE.Vector3(0, 0, 1), -z0);
      this.clipPlanes[5].set(new THREE.Vector3(0, 0, -1), z1);
      this.clipBox.set(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
    }
    this.clipHelper.visible = on;
    const planes = on ? this.clipPlanes : null;
    this.corners?.setClipping(planes);
    for (const m of this.materials()) {
      if ((m.clippingPlanes ?? null) === planes) continue;
      m.clippingPlanes = planes;
      // what the cube cuts away must not shade what is left: its shadow would speckle the cut faces' insides
      m.clipShadows = true;
      // and a face seen from behind (the inside of a cut solid) must not shade itself: only faces turned to the sun cast
      m.shadowSide = on ? THREE.FrontSide : null;
      m.needsUpdate = true;
    }
    // the clip cube's planes move without a new set of them
    this.staleShadows();
  }

  /** A decoded image as a texture that repeats across faces. */
  private mapTexture(bitmap: ImageBitmap, colorSpace: THREE.ColorSpace): THREE.Texture {
    const tex = new THREE.Texture(bitmap);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = colorSpace;
    tex.anisotropy = this.renderer?.capabilities.getMaxAnisotropy() ?? 1;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * The texture (or mask) a group's faces show. A group whose faces do not repeat across (u) or up (v)
   * gets a copy of it that clamps those directions to the edge: the image once, its edge pixels running on.
   * Copies are kept per index, directions and kind, and released with the originals.
   */
  private textureFor(source: Map<number, THREE.Texture>, idx: number, clamp: string, kind: "map" | "mask"): THREE.Texture | null {
    const tex = source.get(idx);
    if (!tex || !clamp) return tex ?? null;
    const key = `${idx}|${clamp}|${kind}`;
    let copy = this.clamped.get(key);
    if (!copy) {
      copy = tex.clone();
      copy.wrapS = clamp.includes("u") ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      copy.wrapT = clamp.includes("v") ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      copy.needsUpdate = true;
      this.clamped.set(key, copy);
    }
    return copy;
  }

  /** Gives the faces of a texture without an image the average colour of its preview. */
  private loadPreviewColour(idx: number, preview: Uint8Array, mime: string): void {
    const serial = this.serial;
    this.loading.add(idx);
    const done = createImageBitmap(new Blob([new Uint8Array(preview)], { type: mime })).then(
      (bitmap) => {
        const colour = serial === this.serial ? averageColour(bitmap) : null;
        bitmap.close();
        if (serial !== this.serial) return;
        this.loading.delete(idx);
        if (!colour) return;
        for (const f of this.faces) {
          if (f.texture === idx && f.textured) {
            f.textured.color.copy(colour);
            f.textured.userData.ready = true;
            f.textured.needsUpdate = true;
          }
        }
        this.textureSerial++;
        this.applyMode();
        this.requestRender();
      },
      () => {
        if (serial === this.serial) this.loading.delete(idx);
      },
    );
    this.track(idx, done);
  }

  /**
   * Decodes the images of the textured groups (in Textured, and Shaded with textures; else in Shaded,
   * the cut-out ones'), each
   * with its mask; each map appears once its image is ready. A texture without an image shows its plain
   * colour, or the average colour of its preview where its colour is a pattern (colourFromPreview).
   */
  private loadTextures(all = false): void {
    if (!all && this.mode !== "textured" && this.mode !== "shaded") return;
    const every = all || this.mode === "textured" || this.viz.shaded.textures;
    const serial = this.serial;
    for (const g of this.faces) {
      const idx = g.texture;
      if (!every && !g.cutout) continue;
      if (idx < 0 || !g.textured || g.textured.userData.ready || this.textures.has(idx) || this.loading.has(idx)) continue;
      const res = this.resourceByIndex.get(idx);
      if (!res) continue;
      if (!res.image?.length) {
        if (res.preview?.length && colourFromPreview(res)) this.loadPreviewColour(idx, res.preview, res.previewMime);
        continue;
      }
      this.loading.add(idx);
      const from = { image: res.image, mask: res.mask, tint: tintOf(res) };
      const mask = res.mask?.length ? createImageBitmap(new Blob([new Uint8Array(res.mask)], { type: res.maskMime ?? "" })) : null;
      const done = Promise.all([textureBitmap({ ...res, image: res.image }), mask]).then(
        ([bitmap, maskBitmap]) => {
          if (serial !== this.serial) {
            bitmap.close();
            maskBitmap?.close();
            return;
          }
          this.loading.delete(idx);
          this.textures.set(idx, this.mapTexture(bitmap, THREE.SRGBColorSpace));
          if (maskBitmap) this.masks.set(idx, this.mapTexture(maskBitmap, THREE.NoColorSpace));
          this.textureBytes.set(idx, from);
          this.showTexture(idx);
          this.textureSerial++;
          this.applyMode();
          this.requestRender();
        },
        () => {
          // an image that does not decode leaves its faces in their colour
          if (serial === this.serial) this.loading.delete(idx);
        },
      );
      this.track(idx, done);
    }
  }

  /** Puts the decoded texture `idx` on the faces that show it. */
  private showTexture(idx: number): void {
    const masked = this.masks.has(idx);
    // the image shows as it is, so the material colour goes to white; a mask cuts it out
    for (const f of this.faces) {
      if (f.texture !== idx || !f.textured) continue;
      f.textured.map = this.textureFor(this.textures, idx, f.clamp, "map");
      f.textured.color.set(0xffffff);
      if (masked) {
        f.textured.alphaMap = this.textureFor(this.masks, idx, f.clamp, "mask");
        f.textured.alphaTest = CUTOUT_ALPHA;
      }
      f.textured.userData.ready = true;
      f.textured.needsUpdate = true;
    }
  }

  /** Keeps a texture's decode for ensureTextures until it settles. */
  private track(idx: number, done: Promise<void>): void {
    const settled = done.finally(() => {
      if (this.decoding.get(idx) === settled) this.decoding.delete(idx);
    });
    this.decoding.set(idx, settled);
  }
}

/**
 * Texture coordinates an object gives itself (fractions of the image, v up) for the texture: the
 * image bitmaps aren't flipped, so their first row, the image's top, is at v = 0.
 */
/** How far out the look's axes run from the origin, mm (no end in view), and the dash of the dotted half, mm. */
const LOOK_AXIS_LENGTH_MM = 1_000_000;
const LOOK_AXIS_DASH_MM = 400;

/**
 * The look's axes through the origin: X red, Y green, Z blue, each two lines, the positive half solid
 * and the negative half dotted (SketchUp's drawing axes). One LineSegments per half.
 */
function buildLookAxes(): THREE.LineSegments[] {
  const out: THREE.LineSegments[] = [];
  const axes: readonly (readonly [THREE.Vector3, number])[] = [
    [new THREE.Vector3(1, 0, 0), PLANE_X_COLOR],
    [new THREE.Vector3(0, 1, 0), PLANE_Y_COLOR],
    [new THREE.Vector3(0, 0, 1), LOOK_GRID_Z_NUMBER],
  ];
  for (const [dir, colour] of axes) {
    for (const sign of [1, -1]) {
      const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(sign * LOOK_AXIS_LENGTH_MM)]);
      if (sign > 0) {
        out.push(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: colour })));
      } else {
        const dotted = new THREE.LineSegments(geometry, new THREE.LineDashedMaterial({ color: colour, dashSize: LOOK_AXIS_DASH_MM, gapSize: LOOK_AXIS_DASH_MM }));
        dotted.computeLineDistances();
        out.push(dotted);
      }
    }
  }
  return out;
}

/**
 * The sky and the ground, as SketchUp 2026's default style draws them: a quad over the whole view, its
 * colour from each pixel's view ray. Above the horizon the sky runs from the horizon's #bfe6f4 up to
 * #40b3e3 at the top of the window; below it the ground is a flat #bfc0c6 (both read from SketchUp
 * 2026's own help image of its window). Drawn first, under the model.
 */
function buildLookSky(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: { invProjection: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() } },
    vertexShader: `
      varying vec2 vNdc;
      void main() {
        vNdc = position.xy;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }`,
    fragmentShader: `
      uniform mat4 invProjection;
      uniform mat4 camWorld;
      varying vec2 vNdc;
      void main() {
        vec4 a = invProjection * vec4(vNdc, -1.0, 1.0);
        vec4 b = invProjection * vec4(vNdc, 1.0, 1.0);
        vec3 dir = normalize(mat3(camWorld) * normalize(b.xyz / b.w - a.xyz / a.w));
        // the ray through the top edge of the window (ndc y = 1) sets the top colour
        vec4 ta = invProjection * vec4(0.0, 1.0, -1.0, 1.0);
        vec4 tb = invProjection * vec4(0.0, 1.0, 1.0, 1.0);
        vec3 topDir = normalize(mat3(camWorld) * normalize(tb.xyz / tb.w - ta.xyz / ta.w));
        float t = clamp(dir.z / max(topDir.z, 0.001), 0.0, 1.0);
        vec3 horizon = vec3(191.0, 230.0, 244.0) / 255.0;
        vec3 top = vec3(64.0, 179.0, 227.0) / 255.0;
        vec3 ground = vec3(191.0, 192.0, 198.0) / 255.0;
        vec3 sky = mix(horizon, top, t);
        gl_FragColor = vec4(dir.z > 0.0 ? sky : ground, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  sky.renderOrder = -1000;
  sky.frustumCulled = false;
  return sky;
}

/** A construction plane of the look's 3D grid: world XY (the floor), XZ (standing from the front) or YZ (from the side). */
type LookGridPlane = "xy" | "xz" | "yz";

/** The look's 3D grid: 100 cells across, 1 m minor cells at level 0 (doubling per level), the half-width in mm at level 0. */
const LOOK_GRID_HALF_MM = 50000;
const LOOK_GRID_STEP_MM = 1000;
/** the Z axis's colour on the vertical grid axis (Rhino's blue) */
const LOOK_GRID_Z = "#3a5bd9";
const LOOK_GRID_Z_NUMBER = 0x3a5bd9;
/** the plane's horizontal (u) and vertical (v) directions, and which axis colour each one's line through the origin takes */
const LOOK_GRID_AXES: Readonly<Record<LookGridPlane, { readonly u: readonly [number, number, number]; readonly v: readonly [number, number, number]; readonly uAxis: "xAxis" | "yAxis"; readonly vAxis: "yAxis" | "zAxis" }>> = {
  xy: { u: [1, 0, 0], v: [0, 1, 0], uAxis: "xAxis", vAxis: "yAxis" },
  xz: { u: [1, 0, 0], v: [0, 0, 1], uAxis: "xAxis", vAxis: "zAxis" },
  yz: { u: [0, 1, 0], v: [0, 0, 1], uAxis: "yAxis", vAxis: "zAxis" },
};

/**
 * The construction plane a camera looks square on, as Rhino's viewports take theirs: world XY for a
 * plan or a turned view, XZ from the front or back, YZ from the side or the other side.
 */
function lookGridPlane(camera: THREE.Camera): LookGridPlane {
  const d = camera.getWorldDirection(new THREE.Vector3());
  if (Math.abs(d.z) > 0.9999) return "xy";
  if (Math.abs(d.y) > 0.9999) return "xz";
  if (Math.abs(d.x) > 0.9999) return "yz";
  return "xy";
}

/**
 * One line set for a construction plane at `level`: minor lines every 1 m (doubled per level), a
 * major line every 5, and the two axes through the origin across the whole grid in their colours.
 */
function buildLookGrid(plane: LookGridPlane, level: number, colors: LookCanvas["gridColors"]): THREE.LineSegments {
  const axes = LOOK_GRID_AXES[plane];
  const step = LOOK_GRID_STEP_MM * 2 ** level;
  const half = LOOK_GRID_HALF_MM * 2 ** level;
  const minor = new THREE.Color(colors?.minor ?? "#a3a3a3");
  const major = new THREE.Color(colors?.major ?? "#8a8a8a");
  const colourOf = (name: "xAxis" | "yAxis" | "zAxis"): THREE.Color =>
    new THREE.Color(name === "zAxis" ? LOOK_GRID_Z : (colors?.[name] ?? colors?.major ?? "#8a8a8a"));
  const uColour = colourOf(axes.uAxis);
  const vColour = colourOf(axes.vAxis);
  const pos: number[] = [];
  const col: number[] = [];
  // a segment from (s0, t0) to (s1, t1) in the plane's u and v, both ends one colour
  const seg = (s0: number, t0: number, s1: number, t1: number, c: THREE.Color): void => {
    for (const [s, t] of [[s0, t0], [s1, t1]] as const) {
      pos.push(s * axes.u[0] + t * axes.v[0], s * axes.u[1] + t * axes.v[1], s * axes.u[2] + t * axes.v[2]);
      col.push(c.r, c.g, c.b);
    }
  };
  for (let k = -LOOK_GRID_CELLS_HALF; k <= LOOK_GRID_CELLS_HALF; k++) {
    const c = k * step;
    // the line along u at v = c: the u axis at k = 0
    seg(-half, c, half, c, k === 0 ? uColour : k % 5 === 0 ? major : minor);
    // the line along v at u = c: the v axis at k = 0
    seg(c, -half, c, half, k === 0 ? vColour : k % 5 === 0 ? major : minor);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, depthWrite: false }));
}

/** Half the look's grid's cells: 50 cells each side of the origin, 100 across. */
const LOOK_GRID_CELLS_HALF = 50;

/** Average colour of the middle of an image (where a texture preview shows its swatch), or null. */
function averageColour(bitmap: ImageBitmap): THREE.Color | null {
  const size = 16;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const { width: w, height: h } = bitmap;
  ctx.drawImage(bitmap, w * 0.3, h * 0.3, w * 0.4, h * 0.4, 0, 0, size, size);
  const px = ctx.getImageData(0, 0, size, size).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    r += px[i];
    g += px[i + 1];
    b += px[i + 2];
    n++;
  }
  return n ? new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace) : null;
}

/**
 * Each triangle's normal on its three corners, a byte per component. Flat shading has no use for
 * them, but a receiving face looks its shadow up a little along its normal, and without one that
 * lookup comes to nothing.
 */
function faceNormals(positions: Float32Array): THREE.BufferAttribute {
  return new THREE.BufferAttribute(flatNormals(positions), 3, true);
}

/**
 * Lit, double-sided faces with flat normals. The polygon offset keeps the edge lines on top; a
 * recessed face (a wall's) sits a little further back, so a face lying on it (a door frame) wins.
 */
/** A light object as three.js lights it: the light, and the target a spot or directional one aims at. */
/**
 * The light objects to light the view with: every directional one, then the nearest to `target` of
 * each other kind, MAX_LAMPS in all. How many of each kind there are is set by the lights, not by
 * where the view looks (each kind has its share of the places by how many of it there are), so
 * moving the view never changes it: three.js compiles every material's shader again for another
 * count of lights of a kind, seconds in a large model.
 */
function nearestLamps(lights: readonly Light3D[], target: THREE.Vector3): Light3D[] {
  if (lights.length <= MAX_LAMPS) return [...lights];
  const byKind = new Map<Light3D["kind"], Light3D[]>();
  for (const l of lights) {
    const list = byKind.get(l.kind);
    if (list) list.push(l);
    else byKind.set(l.kind, [l]);
  }
  const out = (byKind.get("directional") ?? []).slice(0, MAX_LAMPS);
  const kinds = [...byKind].filter(([kind]) => kind !== "directional").map(([, list]) => list);
  const places = MAX_LAMPS - out.length;
  const others = kinds.reduce((n, list) => n + list.length, 0);
  // shares by the largest remainder: whole places first, then one each to the largest fractions
  const exact = kinds.map((list) => (places * list.length) / Math.max(1, others));
  const counts = exact.map(Math.floor);
  let left = places - counts.reduce((a, b) => a + b, 0);
  for (const i of exact.map((_, i) => i).sort((a, b) => exact[b] - counts[b] - (exact[a] - counts[a]))) {
    if (left-- <= 0) break;
    counts[i]++;
  }
  kinds.forEach((list, i) => {
    const near = list.map((l) => ({ l, d: target.distanceToSquared(new THREE.Vector3(...l.position)) })).sort((a, b) => a.d - b.d);
    out.push(...near.slice(0, counts[i]).map((x) => x.l));
  });
  return out;
}

function lamp(l: Light3D, gain: number): THREE.Object3D[] {
  const color = new THREE.Color(l.color);
  const at = new THREE.Vector3(...l.position);
  const aim = new THREE.Vector3(...l.direction);
  if (l.kind === "point") {
    const light = new THREE.PointLight(color, LAMP_CANDELA * l.brightness * gain, 0, 2);
    light.position.copy(at);
    return [light];
  }
  const light =
    l.kind === "spot"
      ? new THREE.SpotLight(color, LAMP_CANDELA * l.brightness * gain, 0, Math.min(l.spread / 2, Math.PI / 2), l.spread > 0 ? 1 - l.beam / l.spread : 0, 2)
      : new THREE.DirectionalLight(color, SUN_INTENSITY * l.brightness);
  // a directional light shines the same way everywhere: from anywhere back along its direction
  if (l.kind === "spot") light.position.copy(at);
  else light.position.copy(aim).negate();
  light.target.position.copy(light.position).add(aim);
  return [light, light.target];
}

/**
 * Lets a light object cast shadows on `box`, the visible model. A directional one shines the same way
 * from anywhere, so it stands back beyond the model with its shadow camera round it, as the sun does;
 * a spot's or point light's camera reaches from the lamp to the far side of it, its shadows sharpest
 * where the view looks, `look`. They are drawn once, and again when what the model shows changes
 * (staleShadows), not as the view moves.
 */
function lampShadow(light: THREE.SpotLight | THREE.PointLight | THREE.DirectionalLight, box: THREE.Box3, look: THREE.Vector3, mapSize: (base: number) => number): void {
  const shadow = light.shadow;
  light.castShadow = true;
  shadow.autoUpdate = false;
  shadow.needsUpdate = true;
  shadow.bias = -0.0003;
  if (light instanceof THREE.DirectionalLight) {
    const centre = box.getCenter(new THREE.Vector3());
    const radius = sceneRadius(box.getSize(new THREE.Vector3()).length());
    const aim = light.target.position.clone().sub(light.position).normalize();
    light.position.copy(centre).addScaledVector(aim, -2 * radius);
    light.target.position.copy(centre);
    const reach = radius * 1.1;
    const cam = light.shadow.camera;
    cam.left = -reach;
    cam.right = reach;
    cam.top = reach;
    cam.bottom = -reach;
    cam.near = 2 * radius - reach;
    cam.far = 2 * radius + reach;
    cam.updateProjectionMatrix();
    const size = mapSize(LAMP_SHADOW_MAP);
    shadow.mapSize.set(size, size);
    // about a texel and a half along the normal, against shadow acne
    shadow.normalBias = (reach * 3) / size;
    return;
  }
  const at = light.position;
  let far = 0;
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) far = Math.max(far, at.distanceTo(new THREE.Vector3(x, y, z)));
  }
  const map = mapSize(light instanceof THREE.PointLight ? POINT_SHADOW_MAP : LAMP_SHADOW_MAP);
  shadow.mapSize.set(map, map);
  // a point light's six cameras each look 45° either way
  let half = Math.PI / 4;
  if (light instanceof THREE.SpotLight) {
    light.shadow.focus = Math.min(1, SPOT_SHADOW_HALF_ANGLE / Math.max(light.angle, 1e-6));
    half = light.angle * light.shadow.focus;
  }
  shadow.camera.far = far * 1.05 + 1;
  shadow.camera.near = Math.max(0.01, shadow.camera.far / 2000);
  // about a texel and a half along the normal where the view looks (a metre off at least), against shadow acne
  shadow.normalBias = (1.5 * 2 * Math.max(1000, at.distanceTo(look)) * Math.tan(half)) / map;
}

function faceMaterial(color: string, opacity: number, recessed: boolean): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color, opacity, transparent: opacity < 1, side: THREE.DoubleSide, flatShading: true });
  setBack(m, recessed);
  return m;
}

/** Draws a material's faces behind the lines on them, recessed ones a little further back. */
function setBack(m: THREE.Material, recessed: boolean): void {
  m.polygonOffset = true;
  m.polygonOffsetFactor = recessed ? 2 : 1;
  m.polygonOffsetUnits = recessed ? 4 : 1;
}

/** An unlit white (or `color`) face for the hidden-line modes, set back as faceMaterial sets its faces. */
function hiddenMaterial(recessed: boolean, color = 0xffffff): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  setBack(m, recessed);
  return m;
}

/**
 * Three's dashed line shader stepping through a dash style's dashes and gaps (`dashes`, `dashCount`
 * of them, alternating) instead of one dash and one gap; as it was when its test isn't found.
 */
function dashedShader(fragment: string): string {
  const test = /if \( mod\( vLineDistance, totalSize \) > dashSize \) \{\s*discard;\s*\}/;
  if (!test.test(fragment)) return fragment;
  return fragment.replace("uniform float dashSize;", `uniform float dashSize;\nuniform float dashes[ ${MAX_DASHES} ];\nuniform int dashCount;`).replace(
    test,
    `float along = mod( vLineDistance, totalSize );
	for ( int i = 0; i < ${MAX_DASHES}; i ++ ) {
		if ( i >= dashCount ) break;
		if ( along < dashes[ i ] ) {
			if ( i % 2 == 1 ) discard;
			break;
		}
		along -= dashes[ i ];
	}`,
  );
}

/**
 * One pass of Sketch's pencil: the edge lines with each end moved on screen by up to `px` CSS px,
 * in a direction hashed from where it is in the model and the pass, so a corner's two edges keep
 * meeting, a stroke stays put as the view turns, and the passes differ. `userData.px` is a CSS
 * pixel in clip space, which the view sets as it resizes.
 */
function sketchMaterial(px: number, pass: number): THREE.LineBasicMaterial {
  const m = new THREE.LineBasicMaterial({ color: PENCIL, transparent: true, opacity: 0.8 });
  const pixel = new THREE.Vector2(0.002, 0.002);
  m.userData.px = pixel;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.sketchPx = { value: pixel };
    shader.uniforms.sketchWobble = { value: px };
    shader.uniforms.sketchPass = { value: pass * 17.31 + 3.7 };
    shader.vertexShader = shader.vertexShader
      .replace(
        "void main() {",
        `uniform vec2 sketchPx;
uniform float sketchWobble;
uniform float sketchPass;
vec2 sketchHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973) + sketchPass);
  p += dot(p, p.yxz + 33.33);
  return fract((p.xx + p.yz) * p.zy) * 2.0 - 1.0;
}
void main() {`,
      )
      .replace("#include <project_vertex>", "#include <project_vertex>\n\tgl_Position.xy += sketchHash(position * 0.37) * sketchWobble * sketchPx * gl_Position.w;");
  };
  return m;
}

/** Points (3 floats each) as a geometry to draw, as triangles or as line segments. */
function pointsGeometry(xyz: Float32Array): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(xyz, 3));
  return geometry;
}

/** Whether two groups are made of the very same meshes, in the same order. */
function sameMeshes(a: readonly Mesh3D[], b: readonly Mesh3D[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function freeFaces(g: FaceGroup): void {
  dropHeldSet(g.held.key);
  g.mesh.geometry.dispose();
  if (g.light && g.light !== "none") g.light.geometry.dispose();
  for (const l of g.meshLines ?? []) {
    dropHeldSet(l.held.key);
    l.geometry.dispose();
  }
}

/** The lines of a face group's meshes that hold no edges, creases and facets apart. */
function findMeshLines(g: FaceGroup): MeshLines[] {
  const { meshes, key, boxes } = g.merged;
  // one run a mesh, in the meshes' order (merge)
  const found: { run: Run; edges: MeshEdges }[] = [];
  g.runs.forEach((run, i) => {
    if (meshes[i]!.edges.length === 0) found.push({ run, edges: meshEdges(meshes[i]!.triangles) });
  });
  const from = g.mesh.geometry.getAttribute("position").array;
  const out: MeshLines[] = [];
  for (const kind of ["creases", "facets"] as const) {
    const segs = found.reduce((sum, f) => sum + f.edges[kind].length / 2, 0);
    if (segs === 0) continue;
    const positions = new Float32Array(segs * 6);
    const runs: Run[] = [];
    let at = 0;
    for (const { run, edges } of found) {
      const corners = edges[kind];
      if (corners.length === 0) continue;
      const first = 9 * run.start;
      for (let i = 0; i < corners.length; i++) {
        const c = first + 3 * corners[i]!;
        positions[3 * at + 3 * i] = from[c]!;
        positions[3 * at + 3 * i + 1] = from[c + 1]!;
        positions[3 * at + 3 * i + 2] = from[c + 2]!;
      }
      runs.push({ start: at / 2, end: (at += corners.length) / 2, obj: run.obj, part: run.part });
    }
    const { geometry, index, held } = lineGeometry(positions, runs, boxes);
    out.push({ geometry, index, runs, held, kind, merged: { key: `${kind}|${key}`, meshes, imageSize: null, boxes, whole: false } });
  }
  return out;
}

/** The geometry of line segments in runs, six numbers each, and what is worked out from it. */
function lineGeometry(positions: Float32Array, runs: readonly Run[], boxes: ReadonlyMap<string, number[]>): Pick<EdgeGroup, "index" | "held"> & { geometry: THREE.BufferGeometry } {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const index = new THREE.BufferAttribute(new Uint32Array(positions.length / 3), 1);
  geometry.setIndex(index);
  boundBy(geometry, boxes);
  const held: KeyedRunSet = { key: newHeldSetKey(), load: () => ({ runs: flatRuns(runs), xyz: positionsOf(geometry) }) };
  watchHeldSet(geometry, held.key);
  return { geometry, index, held };
}

function freeEdges(e: EdgeGroup): void {
  dropHeldSet(e.held.key);
  e.lines.geometry.dispose();
}

/** Grows a layer's box in `boxes` by the box `b` (least x, y, z, then greatest). */
function growBox(boxes: Map<string, number[]>, layer: string, b: ArrayLike<number>): void {
  let box = boxes.get(layer);
  if (!box) boxes.set(layer, (box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
  for (let k = 0; k < 3; k++) {
    if (b[k] < box[k]) box[k] = b[k];
    if (b[k + 3] > box[k + 3]) box[k + 3] = b[k + 3];
  }
}

/** Grows a layer's box in `boxes` by the points of `xyz` (3 floats per point). */
function extendBounds(boxes: Map<string, number[]>, layer: string, xyz: Float32Array): void {
  if (xyz.length < 3) return;
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i + 2 < xyz.length; i += 3) {
    const x = xyz[i];
    const y = xyz[i + 1];
    const z = xyz[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  growBox(boxes, layer, [x0, y0, z0, x1, y1, z1]);
}

/**
 * Gives a geometry its bounding sphere from its boxes on each layer, known already: three.js would walk every vertex for it
 * twice at the next frame (41 ms for 1.27 million triangles). It holds them all, so nothing seen is left out.
 */
function boundBy(geometry: THREE.BufferGeometry, boxes: ReadonlyMap<string, number[]>): void {
  const box = new THREE.Box3();
  for (const b of boxes.values()) box.union(new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5])));
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  if (Number.isFinite(sphere.radius)) geometry.boundingSphere = sphere;
}

/** Has a group's index hold the runs whose object is visible, unless it holds them all already and should; returns how many vertices it holds. */
function showRuns(g: { readonly merged: Merged; readonly runs: readonly Run[]; readonly index: THREE.BufferAttribute }, width: number, visible: Uint8Array): number {
  const whole = g.runs.every((r) => visible[r.obj] === 1);
  if (whole && g.merged.whole) return g.index.count;
  g.merged.whole = whole;
  return fillIndex(g.runs, g.index, width, visible);
}

/** Writes the vertices of the runs whose object is visible into `index`; returns how many were written (viewIndex.ts). */
function fillIndex(runs: readonly Run[], index: THREE.BufferAttribute, width: number, visible: Uint8Array): number {
  const out = fillIndexRuns(flatRuns(runs), width, visible);
  (index.array as Uint32Array).set(out.subarray(0, index.array.length));
  index.needsUpdate = true;
  return out.length;
}

/**
 * The distance along the edges at each end of each segment (two points each), for the dashes: on
 * from the segment before where it starts at that one's end (a curve's pieces), else from 0.
 * three's own (computeLineDistances) leaves indexed segments without them, so they drew solid.
 */
function lineDistances(p: ArrayLike<number>): THREE.BufferAttribute {
  return new THREE.BufferAttribute(lineDistancesOf(p), 1);
}

/** The run that holds item `item` (a triangle or segment number), or null. Runs are sorted by start. */
function findRun(runs: readonly Run[], item: number): Run | null {
  let lo = 0;
  let hi = runs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const run = runs[mid];
    if (item < run.start) hi = mid - 1;
    else if (item >= run.end) lo = mid + 1;
    else return run;
  }
  return null;
}

function releaseTexture(tex: THREE.Texture): void {
  if (tex.image instanceof ImageBitmap) tex.image.close();
  tex.dispose();
}
