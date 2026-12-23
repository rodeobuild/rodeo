// Plays the 3D projects (house.ts, stage.ts, gears.ts), one after another, on one canvas. Each is
// shown the same ways: as a plan its lines are drawn on the ground; as a model it stands up from
// them; rendered, the paper-white model takes its materials, light and shadows (by day in the light
// theme, at night in the dark one). Then it folds back into its plan, the lines are rubbed out, and
// the next is drawn. Two pages play them, and each says where the drawing sits and when it runs (the
// Host): the landing page's hero and story (index.ts), and the editor's Start page (app/startArt.ts).

import {
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { clamp, damp, lerp, ramp, reducedMotion } from "../lib.ts";
import type { Mode, Moment, Project, View } from "./kit.ts";

/** The projects in the order they play. */
export const ORDER = ["house", "stage", "gears"] as const;
export type ProjectName = (typeof ORDER)[number];
const LOADERS: Record<ProjectName, () => Promise<Project>> = {
  house: () => import("./house.ts").then((m) => m.buildHouse()),
  stage: () => import("./stage.ts").then((m) => m.buildStage()),
  gears: () => import("./gears.ts").then((m) => m.buildGears()),
};
/** how long it stays on a rendered project before it plays the next, in seconds */
const HOLD = 7;

/** Where a drawing sits on its canvas: a share of the width and height off centre, how much further back the camera stands, and how much larger it is drawn. */
export interface Place {
  readonly sx: number;
  readonly sy: number;
  readonly back: number;
  readonly zoom: number;
}

/** A view of a project, and where it sits. */
export type Pose = { -readonly [K in keyof View]: View[K] } & { sx: number; sy: number; zoom: number };

const KEYS = ["draw", "rise", "shade", "site", "az", "el", "dist", "ty", "fov", "sx", "sy", "zoom"] as const;

export const mix = (a: Pose, b: Pose, t: number, out: Pose): Pose => {
  for (const k of KEYS) out[k] = lerp(a[k], b[k], t);
  return out;
};

/** What the page that shows the drawing decides. */
export interface Host {
  /** the drawing has only a small room, so its parts keep closer together */
  small(): boolean;
  /** the ground by day, where the page behind it is not the landing page's warm white */
  readonly ground?: number;
  /** where it sits; `folding` while it folds away for the next */
  place(mode: Mode, project: Project, folding: boolean): Place;
  /** whether to draw another frame now */
  visible(): boolean;
  /** whether the next project may play by itself now, from its opening */
  rolling(): boolean;
  /** the pose the page wants, given the one the projects' own loop has got to */
  want?(playing: Pose): Pose;
  /** the visitor's own turn of the view: about the project, and up */
  turn?(dt: number, rise: number): readonly [number, number];
  /** the way of showing changed */
  onMode?(mode: Mode): void;
  /** another project was asked for */
  onProject?(name: ProjectName): void;
  /** after each frame */
  after?(): void;
}

const INK = { day: new Color(0x1d2026), night: new Color(0xe9ebef) };
const PAPER = { day: new Color(0xfbfbf9), night: new Color(0x15171b) };
const BRAND = { day: new Color(0xf4661d), night: new Color(0xff6f31) };
const GROUND = { day: new Color(0xe6e6e3), night: new Color(0x15171b) };
const PAGE = { day: new Color(0xf3f3f1), night: new Color(0x0b0c0e) };

const GRID_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

// a drawing grid: a line every metre and a stronger one every five, thinning out with distance
const GRID_FRAGMENT = /* glsl */ `
  varying vec3 vWorld;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uReach;
  float lines(vec2 p, float step) {
    vec2 q = p / step;
    vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q);
    return 1.0 - min(min(g.x, g.y), 1.0);
  }
  void main() {
    vec2 p = vWorld.xz;
    float crowd = max(fwidth(p.x), fwidth(p.y));
    float minor = lines(p, 1.0) * (1.0 - smoothstep(0.08, 0.4, crowd));
    float major = lines(p, 5.0) * (1.0 - smoothstep(0.5, 2.2, crowd));
    float fade = 1.0 - smoothstep(uReach * 0.3, uReach, length(p));
    float a = max(minor * 0.45, major) * fade * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

/** A soft round fall-off, for the ground to fade out into the page. */
function falloff(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "#fff");
    g.addColorStop(0.45, "#fff");
    g.addColorStop(1, "#000");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

export interface Player {
  /** the project on show */
  readonly project: Project;
  /** where the drawing has got to */
  readonly cur: Readonly<Pose>;
  /** the camera before its picture is moved across the canvas, for a pointer's rays */
  readonly camera: PerspectiveCamera;
  /** Loads the first project and draws it. */
  begin(): Promise<void>;
  /** A way of showing the project on show, where the page wants it. */
  pose(mode: Mode): Pose;
  /** Shows it one way, and ends its opening. */
  setMode(mode: Mode): void;
  /** Folds the project on show and plays another; nothing to do for the one on show. */
  goTo(name: ProjectName): void;
  /** Plays the opening of the project on show again. */
  replay(): void;
  /** No project follows by itself any more. */
  stop(): void;
  /** in its opening: being drawn, stood up, rendered */
  opening(): boolean;
  /** drawn, rendered and at rest: another frame would only sway it */
  settled(): boolean;
  setNight(night: boolean): void;
  resize(width: number, height: number): void;
  /** Goes on drawing, while the host says it is visible. */
  wake(): void;
  /** Stops, and gives the graphics memory back. The canvas can't be used again. */
  dispose(): void;
}

/** Makes the player. Throws where there is no WebGL. */
export function createPlayer(canvas: HTMLCanvasElement, host: Host, first: ProjectName, startNight: boolean): Player {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  const fog = new Fog(PAGE.night.clone(), 60, 200);
  scene.fog = fog;

  const camera = new PerspectiveCamera(25, 1, 0.5, 600);
  const bare = new PerspectiveCamera();

  // ---- the ground: a grid to draw on, and a lit disc that takes the shadows once rendered ----
  const gridMaterial = new ShaderMaterial({
    vertexShader: GRID_VERTEX,
    fragmentShader: GRID_FRAGMENT,
    uniforms: { uColor: { value: new Color() }, uOpacity: { value: 1 }, uReach: { value: 70 } },
    transparent: true,
    depthWrite: false,
  });
  const grid = new Mesh(new PlaneGeometry(400, 400), gridMaterial);
  grid.rotation.x = -Math.PI / 2;
  grid.position.y = -0.01;
  grid.renderOrder = -2;
  scene.add(grid);

  const groundMaterial = new MeshStandardMaterial({ roughness: 1, transparent: true, alphaMap: falloff(), depthWrite: false });
  const ground = new Mesh(new CircleGeometry(150, 72), groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.005;
  ground.receiveShadow = true;
  ground.renderOrder = -1;
  scene.add(ground);

  // ---- light: the sun (the moon at night), the sky, and the lamps indoors ----
  const sun = new DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const sky = new HemisphereLight(0xffffff, 0xffffff, 1);
  scene.add(sky);
  // three lamps, which each project puts where it wants them (the number of lights never changes, as that rebuilds every material)
  const lamps = [0, 1, 2].map(() => {
    const lamp = new PointLight(0xffffff, 0, 13, 2);
    scene.add(lamp);
    return lamp;
  });

  // the pen that draws the plan
  const pen = new Mesh(new CircleGeometry(0.16, 20), new MeshBasicMaterial({ depthTest: false, transparent: true }));
  pen.rotation.x = -Math.PI / 2;
  pen.renderOrder = 5;
  scene.add(pen);

  const groundDay = host.ground === undefined ? GROUND.day : new Color(host.ground);
  const projects = new Map<ProjectName, Project>();
  /** the project on show, the one asked for, and the one that takes its place once it has folded up */
  let showing: ProjectName = first;
  let current: Project | null = null;
  let asked: ProjectName = first;
  let next: ProjectName | null = null;

  let width = 1;
  let height = 1;
  let mode: Mode = "render";
  let time = 0;
  /** when the opening began, or -1 once it is over */
  let introAt = reducedMotion ? -1 : 0;
  let night = startNight ? 1 : 0;
  let nightTarget = night;
  let settle = reducedMotion ? 1 : 0;
  /** whether the next project follows by itself, and how long it has been on this one */
  let playing = !reducedMotion;
  let held = 0;
  let gone = false;

  const onShow = (): Project => {
    if (!current) throw new Error("the player has not begun");
    return current;
  };
  const pose = (m: Mode, folding = false): Pose => {
    const project = onShow();
    const view = (m === "site" ? project.views.site : undefined) ?? project.views[m === "site" ? "render" : m];
    const { sx, sy, back, zoom } = host.place(m, project, folding);
    return { ...view, dist: view.dist * back, sx, sy, zoom };
  };
  const cur = {} as Pose;
  const goal = {} as Pose;

  const setMode = (m: Mode): void => {
    mode = m;
    introAt = -1;
    host.onMode?.(m);
  };

  // ---- which project: it folds back into its plan, the lines are rubbed out, and the next is drawn ----
  const load = async (name: ProjectName): Promise<Project> => {
    const had = projects.get(name);
    if (had) return had;
    const made = await LOADERS[name]();
    const already = projects.get(name);
    if (already || gone) return already ?? made;
    projects.set(name, made);
    made.group.visible = false;
    scene.add(made.group);
    for (const line of made.lines) line.resolution.set(width, height);
    // its materials are made ready now, so its first frame does not hold the page up
    await renderer.compileAsync(made.group, camera, scene).catch(() => undefined);
    return made;
  };
  const goTo = (name: ProjectName): void => {
    if (asked === name) return;
    asked = name;
    held = 0;
    host.onProject?.(name);
    load(name)
      .then(() => {
        if (asked === name) next = name === showing ? null : name;
        wake();
      })
      .catch((e: unknown) => {
        console.error(`[scene] the "${name}" project did not load:`, e);
        if (asked !== name) return;
        playing = false;
        asked = showing;
        host.onProject?.(showing);
      });
  };
  /** The next project takes the folded one's place, and its opening plays. */
  const swap = (): void => {
    const made = next === null ? undefined : projects.get(next);
    if (!made || next === null) return;
    onShow().group.visible = false;
    showing = next;
    current = made;
    made.group.visible = true;
    next = null;
    held = 0;
    settle = 0;
    Object.assign(cur, { draw: 0, rise: 0, shade: 0, site: 0 });
    setMode("render");
    if (host.rolling() && !reducedMotion) introAt = time;
  };

  /** The pose the projects' own loop has got to: the opening (the plan drawn, stood up, rendered), then the way picked. */
  const loop = (): Pose => {
    if (introAt < 0) return pose(mode);
    const t = time - introAt;
    const m: Mode = t < 2.5 ? "plan" : t < 4.3 ? "model" : "render";
    const at = pose(m);
    if (t < 2.5) at.draw = clamp(t / 2.1);
    if (t >= 4.3) setMode("render");
    else host.onMode?.(m);
    return at;
  };

  // ---- one frame ----
  const inkNow = new Color();
  const paperNow = new Color();
  const tmp2 = new Color();
  const penAt = new Vector3();
  const look = new Vector3();
  let shadowReach = 0;
  let fetched = false;

  const frame = (dt: number): void => {
    time += dt;
    const still = reducedMotion;
    if (next !== null && cur.rise < 0.06 && cur.draw < 0.02) swap();
    const played = loop();
    Object.assign(goal, host.want?.(played) ?? played);
    if (next !== null) Object.assign(goal, pose("plan", true), { draw: cur.rise < 0.12 ? 0 : 1 });
    // the pen keeps up with the opening; otherwise lines come and go a little slower
    const drawRate = introAt >= 0 ? 14 : 7;
    // and the last of a folding project goes flat at once, so no floor is left without its lines
    const riseRate = next !== null && cur.rise < 0.25 ? 14 : 4.6;
    for (const k of KEYS) cur[k] = still ? goal[k] : damp(cur[k], goal[k], k === "draw" ? drawRate : k === "rise" ? riseRate : 4.6, dt);
    if (playing && introAt < 0 && next === null && host.rolling()) {
      held += dt;
      if (held > HOLD) goTo(ORDER[(ORDER.indexOf(showing) + 1) % ORDER.length] ?? "house");
    }
    // once the first is rendered the others are fetched, where they will follow or can be picked
    if (!fetched && introAt < 0 && (playing || host.onProject)) {
      fetched = true;
      for (const name of ORDER) load(name).catch(() => undefined);
    }
    night = still ? nightTarget : damp(night, nightTarget, 4, dt);
    settle = still ? 1 : damp(settle, cur.draw > 0.985 ? 1 : 0, 3.2, dt);
    const { draw, rise, shade, site } = cur;

    // the plan's lines and the pen at their end
    const project = onShow();
    const { plan } = project;
    plan.show(draw);
    const ink = inkNow.copy(INK.day).lerp(INK.night, night);
    const brand = tmp2.copy(BRAND.day).lerp(BRAND.night, night);
    plan.line.color.copy(brand).lerp(ink, settle);
    plan.line.opacity = lerp(1, 0.16, shade) * (1 - 0.7 * site) * lerp(1, project.planUnder, ramp(rise, 0.1, 0.7));
    plan.line.linewidth = lerp(1.6, 1.1, rise);
    pen.visible = draw > 0.002 && draw < 0.995;
    if (pen.visible) {
      plan.penAt(draw, penAt);
      pen.position.set(penAt.x, 0.03, penAt.z);
      (pen.material as MeshBasicMaterial).color.copy(brand);
      pen.scale.setScalar(1 + 0.25 * Math.sin(time * 18));
    }
    const figureAlpha = ramp(draw, 0.9, 1) * plan.line.opacity;
    for (const plate of project.figures) {
      const m = plate.material as MeshBasicMaterial;
      m.color.copy(plan.line.color);
      m.opacity = figureAlpha;
      plate.visible = figureAlpha > 0.01;
    }

    // the project itself
    const moment: Moment = { draw, rise, shade, site, night, time, dt, still, small: host.small(), ink, paper: paperNow.copy(PAPER.day).lerp(PAPER.night, night) };
    project.frame(moment);

    // the ground
    (gridMaterial.uniforms.uColor?.value as Color).copy(ink);
    if (gridMaterial.uniforms.uOpacity) gridMaterial.uniforms.uOpacity.value = lerp(0.2, 0.13, night) * lerp(1, 0.3, shade) * (1 - site * 0.85);
    if (gridMaterial.uniforms.uReach) gridMaterial.uniforms.uReach.value = lerp(64, 40, shade);
    groundMaterial.color.copy(groundDay).lerp(GROUND.night, night);
    groundMaterial.opacity = shade * (1 - site);
    ground.visible = groundMaterial.opacity > 0.01;
    ground.scale.setScalar(0.3);

    // light
    const sunTurn = lerp(0.95, -2.3, night) + (still ? 0 : Math.sin(time * 0.22) * 0.75 * site * (1 - night));
    const sunUp = lerp(0.82, 0.62, night);
    sun.position.set(Math.sin(sunTurn) * Math.cos(sunUp), Math.sin(sunUp), Math.cos(sunTurn) * Math.cos(sunUp)).multiplyScalar(90);
    sun.color.setHex(0xfff5e8).lerp(tmp2.setHex(0x8fa6ff), night);
    sun.intensity = lerp(2.5, 0.5, night) * lerp(1, lerp(project.sun[0], project.sun[1], night), shade);
    sky.color.setHex(0xe6eeff).lerp(tmp2.setHex(0x252d47), night);
    sky.groundColor.setHex(0xecebe6).lerp(tmp2.setHex(0x0b0c0f), night);
    sky.intensity = lerp(0.75, 0.6, night);
    scene.environmentIntensity = lerp(project.room[0], project.room[1], night);
    lamps.forEach((lamp, i) => {
      const set = project.lamps[i];
      lamp.intensity = set ? lerp(set.day, set.night, night) * shade : 0;
      if (!set) return;
      lamp.position.set(...set.at);
      lamp.color.setHex(set.color);
    });
    const reach = lerp(17, 44, site);
    if (Math.abs(reach - shadowReach) > 0.5) {
      shadowReach = reach;
      const cam = sun.shadow.camera;
      cam.left = cam.bottom = -reach;
      cam.right = cam.top = reach;
      cam.near = 10;
      cam.far = 200;
      cam.updateProjectionMatrix();
    }

    // the camera
    const sway = still ? 0 : Math.sin(time * 0.21) * 0.07 * rise;
    const [turnAz, turnEl] = host.turn?.(dt, rise) ?? [0, 0];
    const az = cur.az + sway + turnAz;
    const el = clamp(cur.el + turnEl, 0.06, 1.54);
    look.set(project.look[0], cur.ty, lerp(project.look[1], project.look[2], rise));
    camera.position.set(look.x + cur.dist * Math.cos(el) * Math.sin(az), look.y + cur.dist * Math.sin(el), look.z + cur.dist * Math.cos(el) * Math.cos(az));
    camera.lookAt(look);
    camera.fov = cur.fov;
    camera.zoom = cur.zoom;
    camera.aspect = width / height;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    bare.copy(camera);
    camera.setViewOffset(width, height, -cur.sx * width, -cur.sy * height, width, height);
    fog.color.copy(PAGE.day).lerp(PAGE.night, night);
    fog.near = cur.dist + 20;
    fog.far = cur.dist + 150;

    renderer.toneMappingExposure = lerp(1, 1.08, night);
    renderer.render(scene, camera);
    host.after?.();
  };

  // ---- run while the drawing can be seen ----
  let raf = 0;
  let last = 0;
  const tick = (now: number): void => {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    frame(dt);
    canvas.classList.add("ready");
    wake();
  };
  const wake = (): void => {
    if (raf || gone || !current || document.hidden) return;
    if (!host.visible()) {
      last = 0;
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  const onPageShow = (): void => {
    last = 0;
    wake();
  };
  document.addEventListener("visibilitychange", onPageShow);
  canvas.addEventListener("webglcontextlost", (e) => {
    if (!gone) e.preventDefault();
  });

  return {
    get project() {
      return onShow();
    },
    cur,
    camera: bare,
    async begin() {
      const made = await load(first);
      if (gone) return;
      current = made;
      made.group.visible = true;
      Object.assign(cur, pose(reducedMotion ? "render" : "plan"), reducedMotion ? {} : { draw: 0 });
      wake();
    },
    pose,
    setMode,
    goTo,
    replay() {
      introAt = reducedMotion ? -1 : time;
    },
    stop() {
      playing = false;
    },
    opening: () => introAt >= 0,
    settled: () => canvas.classList.contains("ready") && introAt < 0 && next === null && cur.shade > 0.995 && Math.abs(night - nightTarget) < 0.005,
    setNight(on) {
      nightTarget = on ? 1 : 0;
      wake();
    },
    resize(w, h) {
      width = w;
      height = h;
      const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(4.2e6 / (width * height)));
      renderer.setPixelRatio(Math.max(1, dpr));
      renderer.setSize(width, height, false);
      for (const made of projects.values()) for (const line of made.lines) line.resolution.set(width, height);
      // a new size empties the canvas, so it is drawn again at once
      if (current && canvas.classList.contains("ready")) frame(0);
    },
    wake,
    dispose() {
      gone = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onPageShow);
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
