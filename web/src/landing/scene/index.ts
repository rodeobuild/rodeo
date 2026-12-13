// The 3D drawing behind the landing page's hero and story: one house, shown four ways. As a plan
// its lines are drawn on the ground; as a model its walls stand up from them and the roofs come
// down; rendered, the paper-white model takes its materials, sun and shadows (by day in the light
// theme, lit from inside at night in the dark one); on its site the streets and blocks rise around
// it. The hero plays the first three once and then follows its Plan | Model | Render buttons; the
// story below scrubs through all four as the page scrolls.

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
  PCFSoftShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { clamp, damp, easeInOut, easeOut, easeSpring, lerp, ramp, reducedMotion } from "../lib.ts";
import { buildHouse } from "./house.ts";
import { say } from "../i18n/say.ts";

type Mode = "plan" | "model" | "render" | "site";

/** Everything that changes from one way of showing the house to another. */
interface Pose {
  draw: number;
  rise: number;
  shade: number;
  site: number;
  /** the camera: its turn about the house, its height angle, its distance, what it looks at, its lens */
  az: number;
  el: number;
  dist: number;
  ty: number;
  fov: number;
  /** where the house sits in the window: a share of its width and height off centre */
  sx: number;
  sy: number;
}

const KEYS = ["draw", "rise", "shade", "site", "az", "el", "dist", "ty", "fov", "sx", "sy"] as const;

const VIEWS: Record<Mode, Omit<Pose, "sx" | "sy">> = {
  plan: { draw: 1, rise: 0, shade: 0, site: 0, az: 0, el: 1.52, dist: 56, ty: 0, fov: 22 },
  model: { draw: 1, rise: 1, shade: 0, site: 0, az: -0.62, el: 0.6, dist: 50, ty: 1.3, fov: 24 },
  render: { draw: 1, rise: 1, shade: 1, site: 0, az: -0.8, el: 0.2, dist: 44, ty: 1.9, fov: 25 },
  site: { draw: 1, rise: 1, shade: 1, site: 1, az: -0.42, el: 0.58, dist: 168, ty: 2, fov: 26 },
};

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

/** A dimension's figure, written on a small plate that lies on the ground beside its line. */
function figure(text: string, x: number, z: number, turned: boolean): Mesh {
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

export function start(canvas: HTMLCanvasElement): void {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  const fog = new Fog(PAGE.night.clone(), 60, 200);
  scene.fog = fog;

  const camera = new PerspectiveCamera(25, 1, 0.5, 600);
  const house = buildHouse();
  scene.add(house.group);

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
  const lamps = [
    [-2.4, 2.5, -1.4],
    [4.3, 2.5, 2.4],
    [4.3, 5.2, -1.7],
  ].map(([x, y, z]) => {
    const lamp = new PointLight(0xffb469, 0, 13, 2);
    lamp.position.set(x ?? 0, y ?? 0, z ?? 0);
    scene.add(lamp);
    return lamp;
  });

  // the dimensions' figures, in millimetres as a drawing gives them
  const figures = [figure("12 500", 0.25, -6.38, false), figure("8 000", -2, -4.72, false), figure("4 500", 4.25, -4.72, false), figure("8 500", 7.92, 0.25, true)];
  scene.add(...figures);

  // the pen that draws the plan
  const pen = new Mesh(new CircleGeometry(0.16, 20), new MeshBasicMaterial({ depthTest: false, transparent: true }));
  pen.rotation.x = -Math.PI / 2;
  pen.renderOrder = 5;
  scene.add(pen);

  // ---- the page: where it is scrolled to decides what is shown ----
  const heroEl = document.querySelector<HTMLElement>(".hero");
  const storyEl = document.querySelector<HTMLElement>(".story");
  const beats = [...document.querySelectorAll<HTMLElement>(".beat")];
  const modesEl = document.getElementById("modes");
  const hud = document.getElementById("hud");
  const hudX = document.getElementById("hud-x");
  const hudY = document.getElementById("hud-y");
  const hudSnap = document.getElementById("hud-snap");
  const snapMark = document.createElement("div");
  snapMark.className = "snap-mark";
  heroEl?.append(snapMark);

  let width = 1;
  let height = 1;
  let wide = true;
  let fit = 1;
  let heroMode: Mode = "render";
  let introAt = reducedMotion ? -1 : 0;
  let night = document.documentElement.dataset.theme === "light" ? 0 : 1;
  let nightTarget = night;
  let settle = reducedMotion ? 1 : 0;
  let time = 0;
  let userAz = 0;
  let userEl = 0;
  let dragging = false;
  const pointer = new Vector2(0, 0);
  const pointerPx = new Vector2(-1, -1);
  let pointerIn = false;

  const pose = (mode: Mode, inStory: boolean): Pose => ({
    ...VIEWS[mode],
    dist: VIEWS[mode].dist * fit,
    sx: wide ? (mode === "site" ? 0.2 : 0.235) : 0,
    sy: wide ? (mode === "plan" ? 0 : 0.03) : inStory ? -0.19 : 0.25,
  });

  const cur: Pose = { ...pose("plan", false), draw: reducedMotion ? 1 : 0 };
  if (reducedMotion) Object.assign(cur, pose("render", false));
  const goal: Pose = { ...cur };

  const mix = (a: Pose, b: Pose, t: number, out: Pose): Pose => {
    for (const k of KEYS) out[k] = lerp(a[k], b[k], t);
    return out;
  };

  const setHeroMode = (mode: Mode): void => {
    heroMode = mode;
    introAt = -1;
    for (const b of modesEl?.querySelectorAll("button") ?? []) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  };
  modesEl?.addEventListener("click", (e) => {
    const mode = (e.target as HTMLElement).closest("button")?.dataset.mode as Mode | undefined;
    if (mode) setHeroMode(mode);
  });

  /** What the page asks for at this scroll position: the hero's mode, then the story's beats in turn. */
  const scratchA = {} as Pose;
  const want = (): Pose => {
    let hero = pose(heroMode, false);
    if (introAt >= 0) {
      // the opening: the plan is drawn, stands up and is rendered, once
      const t = time - introAt;
      const mode: Mode = t < 2.5 ? "plan" : t < 4.3 ? "model" : "render";
      hero = pose(mode, false);
      if (t < 2.5) hero.draw = clamp(t / 2.1);
      if (t >= 4.3) setHeroMode("render");
      else for (const b of modesEl?.querySelectorAll("button") ?? []) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    }
    if (!storyEl || beats.length === 0) return hero;
    const y = scrollY;
    const stops: number[] = [Math.min(innerHeight * 0.12, 120)];
    const poses: Pose[] = [hero];
    for (const beat of beats) {
      // the place where the beat's words sit in the middle of a wide window, or low in a narrow one, under the drawing
      const card = beat.querySelector<HTMLElement>(".beat-card") ?? beat;
      const top = card.getBoundingClientRect().top + y;
      stops.push(top + card.offsetHeight / 2 - innerHeight * (wide ? 0.5 : 0.74));
      poses.push(pose((beat.dataset.beat as Mode | undefined) ?? "render", true));
    }
    if (y <= (stops[0] ?? 0)) return hero;
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i] ?? 0;
      const b = stops[i + 1] ?? 0;
      if (y < b) return mix(poses[i] ?? hero, poses[i + 1] ?? hero, easeInOut(ramp((y - a) / (b - a), 0.14, 0.86)), scratchA);
    }
    return poses[poses.length - 1] ?? hero;
  };

  // ---- size ----
  const resize = (): void => {
    width = canvas.clientWidth || innerWidth;
    height = canvas.clientHeight || innerHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(4.2e6 / (width * height)));
    renderer.setPixelRatio(Math.max(1, dpr));
    renderer.setSize(width, height, false);
    wide = width > 820;
    const aspect = width / height;
    fit = wide ? clamp(1.62 / aspect, 0.92, 1.5) : clamp(1.05 / aspect, 1.3, 2.4);
    for (const line of [house.planLine, house.edgeLine, house.roofLine, house.blockLine]) line.resolution.set(width, height);
  };
  resize();
  addEventListener("resize", resize);

  // ---- the pointer: it leans the view, drags it round, and reads out where it is on the plan ----
  addEventListener(
    "pointermove",
    (e) => {
      pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
      pointerPx.set(e.clientX, e.clientY);
      pointerIn = e.pointerType === "mouse";
      if (dragging) {
        userAz = clamp(userAz - e.movementX * 0.0042, -1.3, 1.3);
        userEl = clamp(userEl + e.movementY * 0.003, -0.16, 0.3);
      }
    },
    { passive: true },
  );
  const main = document.querySelector("main");
  main?.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const el = e.target as Element;
    if (!el.closest(".hero, .story") || el.closest("a, button, .hero-copy, .beat-card, .modes")) return;
    dragging = true;
    document.documentElement.classList.add("orbiting");
    e.preventDefault();
  });
  addEventListener("pointerup", () => {
    dragging = false;
    document.documentElement.classList.remove("orbiting");
  });
  document.addEventListener("rodeo:theme", () => {
    nightTarget = document.documentElement.dataset.theme === "light" ? 0 : 1;
  });

  const raycaster = new Raycaster();
  const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  const projected = new Vector3();
  const thousands = (mm: number): string => Math.round(mm).toLocaleString("en-US").replace(/,/g, " ");

  const readout = (): void => {
    const show = pointerIn && wide && scrollY < innerHeight * 0.5 && !dragging;
    hud?.classList.toggle("on", show);
    if (!show) {
      snapMark.classList.remove("on");
      return;
    }
    // the pointer's place in the camera's (shifted) picture
    const sx = cur.sx * 2;
    const sy = cur.sy * 2;
    raycaster.setFromCamera(new Vector2(pointer.x - sx, -(pointer.y - sy)), bare);
    if (!raycaster.ray.intersectPlane(groundPlane, hit)) return;
    let snapped: Vector3 | null = null;
    let best = 13;
    for (const corner of house.corners) {
      projected.copy(corner).project(bare);
      const px = ((projected.x + sx + 1) / 2) * width;
      const py = ((-projected.y + sy + 1) / 2) * height;
      const d = Math.hypot(px - pointerPx.x, py - pointerPx.y);
      if (d < best) {
        best = d;
        snapped = corner;
        snapMark.style.transform = `translate(${px}px, ${py}px)`;
      }
    }
    const at = snapped ?? hit;
    if (hudX) hudX.textContent = thousands(at.x * 1000);
    if (hudY) hudY.textContent = thousands(-at.z * 1000);
    if (hudSnap) hudSnap.textContent = snapped ? say("Endpoint") : "";
    snapMark.classList.toggle("on", snapped !== null);
  };

  // the camera before its picture is shifted across the window, for the pointer's rays
  const bare = new PerspectiveCamera();

  // ---- one frame ----
  const tmp = new Color();
  const tmp2 = new Color();
  const penAt = new Vector3();
  const look = new Vector3();
  let shadowReach = 0;

  const frame = (dt: number): void => {
    time += dt;
    const target = want();
    Object.assign(goal, target);
    const still = reducedMotion;
    for (const k of KEYS) cur[k] = still ? goal[k] : damp(cur[k], goal[k], k === "draw" ? 14 : 4.6, dt);
    night = still ? nightTarget : damp(night, nightTarget, 4, dt);
    settle = still ? 1 : damp(settle, cur.draw > 0.985 ? 1 : 0, 3.2, dt);
    if (!dragging) {
      userAz = damp(userAz, 0, 0.9, dt);
      userEl = damp(userEl, 0, 0.9, dt);
    }
    const { draw, rise, shade, site } = cur;

    // the plan's lines and the pen at their end
    const shown = draw * house.planSegments;
    house.plan.geometry.instanceCount = Math.ceil(shown);
    house.plan.visible = shown > 0.01;
    const ink = tmp.copy(INK.day).lerp(INK.night, night);
    const brand = tmp2.copy(BRAND.day).lerp(BRAND.night, night);
    house.planLine.color.copy(brand).lerp(ink, settle);
    house.planLine.opacity = lerp(1, 0.16, shade) * (1 - 0.7 * site);
    house.planLine.linewidth = lerp(1.6, 1.1, rise);
    pen.visible = draw > 0.002 && draw < 0.995;
    if (pen.visible) {
      house.penAt(draw, penAt);
      pen.position.set(penAt.x, 0.03, penAt.z);
      (pen.material as MeshBasicMaterial).color.copy(brand);
      pen.scale.setScalar(1 + 0.25 * Math.sin(time * 18));
    }

    const figureAlpha = ramp(draw, 0.9, 1) * house.planLine.opacity;
    for (const plate of figures) {
      const m = plate.material as MeshBasicMaterial;
      m.color.copy(house.planLine.color);
      m.opacity = figureAlpha;
      plate.visible = figureAlpha > 0.01;
    }

    // walls stand up; roofs come down
    for (const piece of house.pieces) {
      if (piece.roof) {
        const k = easeOut(ramp(rise, piece.delay, Math.min(1, piece.delay + 0.16)));
        piece.mesh.visible = k > 0.002;
        piece.mesh.position.y = piece.y + (1 - k) * 5;
      } else {
        const k = easeOut(clamp((rise * 1.55 - piece.delay) / 0.45));
        piece.mesh.visible = k > 0.002;
        piece.mesh.scale.y = Math.max(k, 0.002);
      }
    }
    const roofAlpha = easeOut(ramp(rise, 0.6, 0.86));
    for (const piece of house.blocks) {
      const k = easeOut(clamp((site * 1.6 - piece.delay) / 0.4));
      piece.mesh.visible = k > 0.002;
      piece.mesh.scale.y = Math.max(k, 0.002);
    }
    house.trees.forEach((tree, i) => {
      const far = tree.userData.site === true;
      const k = far ? easeOut(ramp(site, 0.3, 0.95)) : easeSpring(ramp(shade, 0.2 + (i % 6) * 0.07, 0.75 + (i % 6) * 0.04));
      tree.visible = k > 0.002;
      tree.scale.setScalar(Math.max(0.001, k * (tree.userData.size as number)));
    });

    // surfaces: paper while it is a line drawing, their own colours once rendered
    const paper = tmp2.copy(PAPER.day).lerp(PAPER.night, night);
    for (const f of house.finishes) {
      f.material.color.copy(f.day).lerp(f.night, night).multiplyScalar(shade);
      f.material.emissive.copy(paper).multiplyScalar(1 - shade);
      if (f.glow) f.material.emissive.add(tmp.copy(f.glow).multiplyScalar(night * shade * (f.glass ? 0.5 : 0.4)));
      if (f.glass) f.material.opacity = lerp(0.04, lerp(0.42, 0.5, night), shade);
    }
    house.roofFinish.material.opacity = roofAlpha;
    const blockFinish = house.blocks[0]?.mesh.material as MeshStandardMaterial | undefined;
    if (blockFinish) blockFinish.opacity = clamp(site * 1.4);
    const roadFinish = (house.roads.userData.finish as { material: MeshStandardMaterial }).material;
    roadFinish.opacity = site * 0.9;
    house.roads.visible = site > 0.01;

    tmp.copy(INK.day).lerp(INK.night, night);
    const edge = lerp(0.95, lerp(0.24, 0.14, night), shade);
    house.edgeLine.color.copy(tmp);
    house.edgeLine.opacity = edge;
    house.roofLine.color.copy(tmp);
    house.roofLine.opacity = edge * roofAlpha;
    house.blockLine.color.copy(tmp);
    house.blockLine.opacity = lerp(0.3, 0.16, night) * clamp(site * 1.4);

    // the ground
    (gridMaterial.uniforms.uColor?.value as Color).copy(tmp);
    if (gridMaterial.uniforms.uOpacity) gridMaterial.uniforms.uOpacity.value = lerp(0.2, 0.13, night) * lerp(1, 0.3, shade) * (1 - site * 0.85);
    if (gridMaterial.uniforms.uReach) gridMaterial.uniforms.uReach.value = lerp(64, 40, shade);
    groundMaterial.color.copy(GROUND.day).lerp(GROUND.night, night);
    groundMaterial.opacity = shade * (1 - site);
    ground.visible = groundMaterial.opacity > 0.01;
    ground.scale.setScalar(0.3);

    // light
    const sunTurn = lerp(0.95, -2.3, night) + (still ? 0 : Math.sin(time * 0.22) * 0.75 * site * (1 - night));
    const sunUp = lerp(0.82, 0.62, night);
    sun.position.set(Math.sin(sunTurn) * Math.cos(sunUp), Math.sin(sunUp), Math.cos(sunTurn) * Math.cos(sunUp)).multiplyScalar(90);
    sun.color.setHex(0xfff5e8).lerp(tmp2.setHex(0x8fa6ff), night);
    sun.intensity = lerp(2.5, 0.5, night);
    sky.color.setHex(0xe6eeff).lerp(tmp2.setHex(0x252d47), night);
    sky.groundColor.setHex(0xecebe6).lerp(tmp2.setHex(0x0b0c0f), night);
    sky.intensity = lerp(0.75, 0.6, night);
    scene.environmentIntensity = lerp(0.42, 0.1, night);
    for (const lamp of lamps) lamp.intensity = night * shade * 34;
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
    const lean = still || !pointerIn ? 0 : 1;
    const az = cur.az + sway + userAz - pointer.x * 0.035 * lean * rise;
    const el = clamp(cur.el + userEl + pointer.y * 0.02 * lean * rise, 0.06, 1.54);
    look.set(0.3, cur.ty, lerp(1.6, 0.9, rise));
    camera.position.set(look.x + cur.dist * Math.cos(el) * Math.sin(az), look.y + cur.dist * Math.sin(el), look.z + cur.dist * Math.cos(el) * Math.cos(az));
    camera.lookAt(look);
    camera.fov = cur.fov;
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
    readout();
  };

  // ---- run while the drawing can be seen ----
  let raf = 0;
  let last = 0;
  const onScreen = (): boolean => !storyEl || scrollY < storyEl.offsetTop + storyEl.offsetHeight + innerHeight * 0.2;
  const tick = (now: number): void => {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    frame(dt);
    if (!canvas.classList.contains("ready")) canvas.classList.add("ready");
    wake();
  };
  const wake = (): void => {
    if (raf || document.hidden) return;
    if (!onScreen()) {
      last = 0;
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  addEventListener("scroll", wake, { passive: true });
  document.addEventListener("visibilitychange", () => {
    last = 0;
    wake();
  });
  // the opening is the visitor's to skip: scrolling ends it
  addEventListener(
    "scroll",
    () => {
      if (introAt >= 0 && scrollY > 60) setHeroMode("render");
    },
    { passive: true },
  );
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  wake();
}
