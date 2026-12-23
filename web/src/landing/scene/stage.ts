// The stage: a festival rig drawn as a lighting plot, whose truss is hoisted from the deck on its
// towers as the plan stands up. Rendered, the screen comes on, the fixtures sweep their beams in
// step and a crowd comes in to watch. By day the beams are tinted glass over the page; at night
// they are light added to the dark. Lengths are metres.

import {
  type BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CustomBlending,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Mesh,
  Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { easeInOut, easeOut, lerp, ramp } from "../lib.ts";
import { edgeOpacity, figure, grow, Kit, lineOf, Plan, type Moment, type Paint, type Project } from "./kit.ts";

type Kind = "deck" | "skirt" | "riser" | "gear" | "truss" | "fixture" | "crowd" | "band";

const PALETTE: Record<Kind, Paint> = {
  deck: { day: 0x3a3d44, night: 0x4a4e59, rough: 0.5 },
  skirt: { day: 0x25272c, night: 0x24262d, rough: 0.9 },
  riser: { day: 0x4b4f58, night: 0x3f434d, rough: 0.7 },
  gear: { day: 0x2a2c32, night: 0x2d3038, rough: 0.7 },
  truss: { day: 0xb4b8c0, night: 0x9aa1b0, rough: 0.35, metal: 0.8, fades: true },
  fixture: { day: 0x24262b, night: 0x32353e, rough: 0.5 },
  crowd: { day: 0x5b5f69, night: 0x343845, rough: 0.95 },
  band: { day: 0xe9e7e1, night: 0xf0ece2, rough: 0.9 },
};

const DECK = 1.1; // the deck's height
const TRIM = 7.4; // the truss's, once flown
const SIZE = 0.42; // the truss's own width
const HALF = 6; // half the deck's width
const BACK = -5;
const FRONT = 2.5;
const THRUST = 7.4; // the middle of the round stage out in the crowd
const THRUST_R = 1.8;

const BEAMS = [new Color(0xff6f31), new Color(0x4d8dff), new Color(0xffc27a), new Color(0xff3d6e)] as const;

/** A length of box truss along x, centred: its tubes as one solid, and their centre lines for the line drawing. */
function trussOf(length: number): { solid: BufferGeometry; lines: number[] } {
  const s = SIZE / 2;
  const bays = Math.max(1, Math.round(length / 0.75));
  const tubes: BufferGeometry[] = [];
  const lines: number[] = [];
  const up = new Vector3(0, 1, 0);
  const tube = (a: Vector3, b: Vector3, r: number): void => {
    const way = b.clone().sub(a);
    const g = new CylinderGeometry(r, r, way.length(), 5, 1, true);
    g.applyQuaternion(new Quaternion().setFromUnitVectors(up, way.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    tubes.push(g);
    lines.push(a.x, a.y, a.z, b.x, b.y, b.z);
  };
  const x0 = -length / 2;
  for (const [y, z] of [[-s, -s], [-s, s], [s, -s], [s, s]] as const) tube(new Vector3(x0, y, z), new Vector3(-x0, y, z), 0.035);
  for (let i = 0; i < bays; i++) {
    const a = x0 + (length * i) / bays;
    const b = x0 + (length * (i + 1)) / bays;
    const flip = i % 2 === 0 ? 1 : -1;
    for (const side of [-s, s]) {
      tube(new Vector3(a, -s * flip, side), new Vector3(b, s * flip, side), 0.018);
      tube(new Vector3(a, side, -s * flip), new Vector3(b, side, s * flip), 0.018);
    }
  }
  return { solid: mergeGeometries(tubes), lines };
}

/** Light: added to the dark at night, a tint over the paper by day. One blend does both, by how much it covers. */
function lightMaterial(color: Color, fragment: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: color.clone().convertLinearToSRGB() }, uPower: { value: 0 }, uNight: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalV;
      varying vec3 vEye;
      void main() {
        vUv = uv;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalMatrix * normal;
        vEye = -view.xyz;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalV;
      varying vec3 vEye;
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uNight;
      void main() {
        float a;
        ${fragment}
        a *= uPower;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor * a, a * (1.0 - uNight));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    toneMapped: false,
  });
}

/** What the screen shows: rings going out from the lasso, in the page's own colours. */
function screenMaterial(): ShaderMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.strokeStyle = ctx.fillStyle = "#fff";
    ctx.lineWidth = 34;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.ellipse(300, 212, 158, 122, (-12 * Math.PI) / 180, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(260, 172, 80, 80, 11);
    ctx.fill();
    ctx.stroke(new Path2D("M147.2 197.8C87.2 267.8 170 360 104 400S36 440 40 472"));
    ctx.beginPath();
    ctx.arc(147.2, 197.8, 31, 0, Math.PI * 2);
    ctx.fill();
  }
  return new ShaderMaterial({
    uniforms: { uMark: { value: new CanvasTexture(canvas) }, uTime: { value: 0 }, uOn: { value: 0 }, uPaper: { value: new Color() } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D uMark;
      uniform float uTime;
      uniform float uOn;
      uniform vec3 uPaper;
      void main() {
        vec2 p = (vUv - 0.5) * vec2(9.0, 4.2);
        float d = length(p * vec2(0.82, 1.0));
        float ring = smoothstep(0.35, 0.9, sin(d * 3.4 - uTime * 2.2) * 0.5 + 0.5);
        vec3 deep = mix(vec3(0.16, 0.02, 0.05), vec3(0.02, 0.04, 0.16), smoothstep(-4.5, 4.5, p.x + sin(uTime * 0.4) * 3.0));
        vec3 lit = mix(vec3(1.0, 0.28, 0.06), vec3(0.95, 0.09, 0.26), smoothstep(0.5, 4.0, d));
        vec3 show = mix(deep, lit, ring * smoothstep(5.2, 1.2, d));
        // the lasso, breathing with the rings
        float size = 3.1 + 0.14 * sin(uTime * 2.2);
        vec2 q = p / size + 0.5;
        float mark = texture2D(uMark, q).a * step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
        show = mix(show, vec3(1.0, 0.97, 0.92), mark);
        // the panels it is made of
        vec2 cell = abs(fract(vUv * vec2(18.0, 8.0)) - 0.5);
        show *= 1.0 - 0.16 * smoothstep(0.47, 0.5, max(cell.x, cell.y));
        gl_FragColor = vec4(mix(uPaper, show, uOn), 1.0);
        #include <colorspace_fragment>
      }
    `,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

/** The same scatter each time: 0 to 1 for a whole number. */
const scatter = (n: number): number => {
  const v = Math.sin(n * 127.1 + 3.7) * 43758.5453;
  return v - Math.floor(v);
};

export function buildStage(): Project {
  const kit = new Kit(PALETTE);
  const plan = new Plan();
  const trussLine = new LineMaterial({ linewidth: 1, transparent: true });

  // ---- the ground: the deck, its thrust and the round stage at its end, the band's risers and gear ----
  const drum = (kind: Kind, r: number, height: number, x: number, y: number, z: number, delay: number, sides = 48): Mesh => {
    const g = new CylinderGeometry(r, r, height, sides);
    g.translate(0, height / 2, 0);
    return kit.piece(kit.solid(kind, g, [x, y, z], kit.edgeLine, kit.group, 30), delay);
  };
  const box = (kind: Kind, x1: number, z1: number, x2: number, z2: number, y0: number, y1: number, delay: number): Mesh => kit.piece(kit.box(kind, [x1, z1, x2, z2, y0, y1]), delay);
  box("skirt", -HALF, BACK, HALF, FRONT, 0, DECK - 0.12, 0);
  box("deck", -HALF, BACK, HALF, FRONT, DECK - 0.12, DECK, 0.02);
  box("skirt", -1, FRONT, 1, THRUST - THRUST_R + 0.2, 0, DECK - 0.12, 0.08);
  box("deck", -1, FRONT, 1, THRUST - THRUST_R + 0.2, DECK - 0.12, DECK, 0.1);
  drum("skirt", THRUST_R, DECK - 0.12, 0, 0, THRUST, 0.14);
  drum("deck", THRUST_R, 0.12, 0, DECK - 0.12, THRUST, 0.16);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) box("skirt", Math.min(side * (HALF + 0.35 * i), side * (HALF + 0.35 * (i + 1))), 0.2, Math.max(side * (HALF + 0.35 * i), side * (HALF + 0.35 * (i + 1))), 1.7, 0, DECK - 0.27 * (i + 1), 0.1);
    // the amplifiers, and the wedges at the front
    for (const x of [2.7, 3.85]) box("gear", side * x - 0.5, -3.5, side * x + 0.5, -2.9, DECK, DECK + 1.15, 0.3);
    box("gear", side * 2.6 - 0.35, 1.7, side * 2.6 + 0.35, 2.1, DECK, DECK + 0.32, 0.32);
  }
  box("riser", -1.6, -3.9, 1.6, -1.5, DECK, DECK + 0.45, 0.24);
  for (const [x, z, r, h] of [[0, -2.5, 0.36, 0.55], [-0.62, -2.3, 0.22, 0.6], [0.62, -2.3, 0.26, 0.45], [-0.28, -2.05, 0.18, 0.66], [0.3, -2.05, 0.18, 0.66]] as const) drum("band", r, h, x, DECK + 0.45, z, 0.36, 24);

  // ---- the screen at the back, on its legs ----
  const screenArt = screenMaterial();
  const screen = new Mesh(new PlaneGeometry(9, 4.2), screenArt);
  screen.position.set(0, DECK + 0.8 + 2.1, -4.29);
  const wall = box("gear", -4.6, -4.55, 4.6, -4.32, DECK + 0.7, DECK + 5.1, 0.42);
  for (const x of [-3.9, 3.9]) box("gear", x - 0.08, -4.5, x + 0.08, -4.38, DECK, DECK + 0.7, 0.36);
  kit.group.add(screen);

  // ---- the rig: towers that grow, and a truss that is hoisted up them ----
  const trussSolid = kit.finish("truss").material;
  const lay = (length: number, parent: Group): Group => {
    const { solid, lines } = trussOf(length);
    const g = new Group();
    const mesh = new Mesh(solid, trussSolid);
    mesh.castShadow = true;
    g.add(mesh, lineOf(lines, trussLine));
    parent.add(g);
    return g;
  };
  const SIDE = 7;
  const UP = -4.75; // the back truss
  const MID = -1.3;
  const DOWN = 2.2; // the front truss
  const towers: Group[] = [];
  for (const x of [-SIDE, SIDE]) {
    for (const z of [UP, DOWN]) {
      const stand = new Group();
      const mast = lay(TRIM + 0.7, stand);
      mast.rotation.z = Math.PI / 2;
      mast.position.y = (TRIM + 0.7) / 2;
      stand.position.set(x, 0, z);
      kit.group.add(stand);
      towers.push(stand);
      box("gear", x - 0.6, z - 0.6, x + 0.6, z + 0.6, 0, 0.16, 0.05);
    }
  }
  const rig = new Group();
  kit.group.add(rig);
  for (const z of [UP, MID, DOWN]) lay(2 * SIDE - SIZE, rig).position.z = z;
  for (const x of [-SIDE, SIDE]) {
    const run = lay(DOWN - UP - SIZE, rig);
    run.rotation.y = Math.PI / 2;
    run.position.set(x, 0, (UP + DOWN) / 2);
  }

  // the loudspeakers: a curved hang of boxes out from each front corner
  const hangs: Group[] = [];
  for (const side of [-1, 1]) {
    const hang = new Group();
    let y = 0;
    let z = 0;
    for (let i = 0; i < 8; i++) {
      const tilt = 0.02 + i * i * 0.011;
      const g = new Group();
      kit.box("gear", [-0.5, -0.28, 0.5, 0.28, -0.32, 0], kit.edgeLine, g);
      g.position.set(0, y, z);
      g.rotation.x = tilt;
      hang.add(g);
      y -= 0.34 * Math.cos(tilt);
      z -= 0.34 * Math.sin(tilt);
    }
    hang.position.set(side * (SIDE + 1.15), -0.5, DOWN + 0.4);
    rig.add(hang);
    hangs.push(hang);
    const arm = lay(1.6, rig);
    arm.position.set(side * (SIDE + 0.8), 0, DOWN);
  }

  // ---- the fixtures, each with its beam and the pool it throws ----
  interface Light {
    readonly head: Group;
    readonly beam: ShaderMaterial;
    readonly pool: Mesh;
    readonly glow: ShaderMaterial;
    readonly x: number;
    readonly z: number;
    readonly row: number;
  }
  const lights: Light[] = [];
  const LENGTH = 15;
  const SPREAD = 1.25;
  const cone = new ConeGeometry(SPREAD, LENGTH, 40, 1, true);
  cone.translate(0, -LENGTH / 2, 0);
  const pools = new Group();
  kit.group.add(pools);
  const symbol = (x: number, z: number): void => {
    plan.arc(x, z, 0.24, 0, Math.PI * 2, 10);
    plan.seg(x, z, x, z + 0.42);
    plan.catch(x, z);
  };
  const hangLight = (x: number, z: number, row: number, color: Color): void => {
    const mount = new Group();
    mount.position.set(x, -SIZE / 2 - 0.05, z);
    kit.box("fixture", [-0.2, -0.13, 0.2, 0.13, -0.14, 0], kit.edgeLine, mount);
    const head = new Group();
    head.position.y = -0.36;
    const can = new CylinderGeometry(0.15, 0.19, 0.46, 14);
    can.translate(0, -0.06, 0);
    kit.solid("fixture", can, [0, 0, 0], kit.edgeLine, head, 30);
    // brightest at the lens and where the eye looks along the middle of it, gone by the floor
    const beam = lightMaterial(color, /* glsl */ `
      float along = 1.0 - vUv.y;
      float mid = abs(dot(normalize(vNormalV), normalize(vEye)));
      a = pow(1.0 - along, 1.35) * pow(mid, 1.7) * smoothstep(0.0, 0.05, vWorld.y) * 0.62;
    `);
    const shaft = new Mesh(cone, beam);
    shaft.position.y = -0.3;
    shaft.renderOrder = 4;
    const lens = lightMaterial(color, "a = 1.0;");
    const glass = new Mesh(new CircleGeometry(0.16, 18), lens);
    glass.rotation.x = Math.PI / 2;
    glass.position.y = -0.3;
    head.add(shaft, glass);
    mount.add(head);
    rig.add(mount);
    const glow = lightMaterial(color, "a = pow(max(0.0, 1.0 - length(vUv - 0.5) * 2.0), 1.6) * 0.75;");
    const pool = new Mesh(new PlaneGeometry(1, 1), glow);
    pool.rotation.x = -Math.PI / 2;
    pool.renderOrder = 1;
    pools.add(pool);
    lights.push({ head, beam, pool, glow, x, z, row });
    // the lens is as bright as its beam
    lens.uniforms.uPower = beam.uniforms.uPower ?? { value: 0 };
    lens.uniforms.uNight = beam.uniforms.uNight ?? { value: 1 };
  };
  const [ORANGE, BLUE, WARM, PINK] = BEAMS;
  for (const [i, x] of [-5.4, -3.24, -1.08, 1.08, 3.24, 5.4].entries()) hangLight(x, MID, 0, i % 2 === 0 ? ORANGE : PINK);
  for (const x of [-5.2, -2.6, 0, 2.6, 5.2]) hangLight(x, DOWN, 1, x === 0 ? WARM : BLUE);
  for (const x of [-4.4, -1.5, 1.5, 4.4]) hangLight(x, UP, 2, ORANGE);

  // ---- the people: four on the stage, one out on the round, and the crowd ----
  const bodyShape = new CapsuleGeometry(0.2, 0.85, 3, 8);
  bodyShape.translate(0, 0.62, 0);
  const headShape = new SphereGeometry(0.15, 10, 8);
  headShape.translate(0, 1.4, 0);
  const person = mergeGeometries([bodyShape, headShape]);
  const players = ([[-2.4, 0.1], [2.4, 0.2], [0, -3.1], [-4.6, -1], [0, THRUST]] as const).map(([x, z], i) => {
    const mesh = new Mesh(person, kit.finish("band").material);
    mesh.position.set(x, i === 2 ? DECK + 0.45 : DECK, z);
    mesh.castShadow = true;
    kit.group.add(mesh);
    return mesh;
  });
  const spots: { x: number; z: number; tall: number; beat: number }[] = [];
  for (let row = 0; row < 15; row++) {
    for (let col = -13; col <= 13; col++) {
      const n = row * 31 + col;
      const x = col * 0.68 + (row % 2) * 0.34 + (scatter(n) - 0.5) * 0.34;
      const z = 4.5 + row * 0.72 + (scatter(n + 500) - 0.5) * 0.34;
      // a clear way round the thrust and the round stage, and a crowd that thins out at its edges
      if (Math.abs(x) < 1.7 && z < THRUST) continue;
      if (Math.hypot(x, z - THRUST) < THRUST_R + 0.75) continue;
      if (Math.hypot(x / 8, (z - 5) / 10) > 0.72 + scatter(n + 90) * 0.32) continue;
      spots.push({ x, z, tall: 0.9 + scatter(n + 7) * 0.2, beat: scatter(n + 40) * Math.PI * 2 });
    }
  }
  const crowd = new InstancedMesh(person, kit.finish("crowd").material, spots.length);
  crowd.castShadow = true;
  crowd.receiveShadow = true;
  crowd.frustumCulled = false;
  kit.group.add(crowd);

  // ---- the plan: the deck, the thrust, the gear, the truss with its lacing, the fixtures, the barrier, dimensions ----
  plan.rect(-HALF, BACK, HALF, FRONT, true);
  plan.seg(-1, FRONT, -1, THRUST - 1.5);
  plan.arc(0, THRUST, THRUST_R, Math.PI * 1.5 - 0.59, -Math.PI / 2 + 0.59, 44);
  plan.seg(1, THRUST - 1.5, 1, FRONT);
  plan.catch(0, THRUST);
  for (const side of [-1, 1]) {
    plan.rect(side * HALF, 0.2, side * (HALF + 1.05), 1.7);
    for (const i of [1, 2]) plan.seg(side * (HALF + 0.35 * i), 0.2, side * (HALF + 0.35 * i), 1.7);
    for (const x of [2.7, 3.85]) plan.rect(side * x - 0.5, -3.5, side * x + 0.5, -2.9);
    plan.rect(side * 2.6 - 0.35, 1.7, side * 2.6 + 0.35, 2.1);
  }
  plan.rect(-1.6, -3.9, 1.6, -1.5);
  for (const [x, z, r] of [[0, -2.5, 0.36], [-0.62, -2.3, 0.22], [0.62, -2.3, 0.26]] as const) plan.arc(x, z, r, 0, Math.PI * 2, 14);
  plan.rect(-4.6, -4.55, 4.6, -4.32);
  const lacing = (x1: number, z1: number, x2: number, z2: number): void => {
    const long = Math.hypot(x2 - x1, z2 - z1);
    const [ux, uz] = [(x2 - x1) / long, (z2 - z1) / long];
    const s = SIZE / 2;
    const at = (d: number, side: number): [number, number] => [x1 + ux * d - uz * s * side, z1 + uz * d + ux * s * side];
    plan.seg(...at(0, 1), ...at(long, 1));
    plan.seg(...at(long, -1), ...at(0, -1));
    const bays = Math.round(long / 0.6);
    for (let i = 0; i < bays; i++) plan.seg(...at((long * i) / bays, i % 2 === 0 ? 1 : -1), ...at((long * (i + 1)) / bays, i % 2 === 0 ? -1 : 1));
  };
  for (const z of [UP, MID, DOWN]) lacing(-SIDE + SIZE / 2, z, SIDE - SIZE / 2, z);
  for (const x of [-SIDE, SIDE]) {
    lacing(x, UP + SIZE / 2, x, DOWN - SIZE / 2);
    for (const z of [UP, DOWN]) plan.rect(x - 0.6, z - 0.6, x + 0.6, z + 0.6, true);
    plan.rect(x + Math.sign(x) * 1.15 - 0.5, DOWN + 0.12, x + Math.sign(x) * 1.15 + 0.5, DOWN + 0.68);
  }
  for (const l of lights) symbol(l.x, l.z);
  // the barrier in front of the crowd, round the thrust
  plan.arc(0, THRUST, THRUST_R + 0.7, Math.PI * 1.5 - 0.72, -Math.PI / 2 + 0.72, 40);
  for (const side of [-1, 1]) {
    plan.seg(side * 1.65, FRONT + 1.6, side * 1.65, THRUST - 1.9);
    plan.seg(side * 1.65, FRONT + 1.6, side * 8.4, FRONT + 1.6);
  }
  plan.dim(-HALF, -6.5, HALF, -6.5, 1);
  plan.dim(9.2, BACK, 9.2, FRONT, -1);
  plan.build(kit.group);
  const figures = [figure("12 000", 0, -6.98), figure("7 500", 8.72, -1.25, true)];
  kit.group.add(...figures);

  // ---- a frame ----
  const dummy = new Object3D();
  const aim = new Vector3();
  const from = new Vector3();
  const turned = new Quaternion();

  const frame = (m: Moment): void => {
    const { rise, shade, night, time } = m;
    kit.raise(rise);
    kit.paint(m);
    trussLine.color.copy(m.ink);
    trussLine.opacity = edgeOpacity(m) * 0.8 * (1 - ramp(shade, 0.2, 0.8));
    // the tubes come in with the render: before it they would hide the lines that stand for them
    trussSolid.opacity = ramp(shade, 0.1, 0.6);
    trussSolid.depthWrite = shade > 0.35;

    // the towers grow, then the rig goes up them with everything on it
    for (const [i, tower] of towers.entries()) grow(tower, easeOut(ramp(rise, 0.02 + i * 0.03, 0.4 + i * 0.03)));
    const flown = easeInOut(ramp(rise, 0.22, 1));
    rig.position.y = lerp(0.5, TRIM, flown);
    grow(rig, easeOut(ramp(rise, 0.02, 0.2)));
    // the loudspeakers unfold from the ground as they leave it
    for (const hang of hangs) hang.scale.y = Math.max(0.01, ramp(flown, 0, 0.45));

    screen.visible = wall.visible && wall.scale.y > 0.98;
    const on = screenArt.uniforms;
    if (on.uTime) on.uTime.value = m.still ? 1.2 : time;
    if (on.uOn) on.uOn.value = ramp(shade, 0.25, 0.7);
    (on.uPaper?.value as Color).copy(m.paper);

    // the show: the rows fan out and in together, one after the other
    const t = m.still ? 2.2 : time;
    const power = ramp(shade, 0.45, 1);
    lights.forEach((l, i) => {
      const side = l.x / 6;
      const fan = Math.sin(t * 0.9 + l.row * 1.7);
      const nod = Math.sin(t * 0.62 + l.row * 2.1);
      const roll = l.row === 0 ? side * (0.15 + 0.62 * fan) : l.row === 1 ? -side * (0.35 + 0.3 * fan) : side * 0.75 + 0.25 * Math.sin(t * 0.8 + i);
      const pitch = l.row === 0 ? -0.42 - 0.34 * nod : l.row === 1 ? 0.42 + 0.2 * nod : -0.85 - 0.22 * nod;
      // the middle one of the front truss stays on whoever is out on the round
      const solo = l.row === 1 && l.x === 0;
      l.head.rotation.set(solo ? -0.68 : pitch, 0, solo ? 0 : roll);
      const pulse = solo ? 0.85 : 0.72 + 0.28 * Math.sin(t * 2.2 - i * 0.7);
      const beam = l.beam.uniforms;
      if (beam.uPower) beam.uPower.value = power * pulse * lerp(0.75, 1, night);
      if (beam.uNight) beam.uNight.value = night;

      // where its middle meets the deck or the ground
      from.set(l.x, rig.position.y - SIZE / 2 - 0.4, l.z);
      aim.set(0, -1, 0).applyQuaternion(turned.setFromEuler(l.head.rotation));
      let floor = DECK;
      let far = (from.y - floor) / -aim.y;
      const hitX = from.x + aim.x * far;
      const hitZ = from.z + aim.z * far;
      const deck = (Math.abs(hitX) < HALF && hitZ > BACK && hitZ < FRONT) || Math.hypot(hitX, hitZ - THRUST) < THRUST_R || (Math.abs(hitX) < 1 && hitZ >= FRONT && hitZ < THRUST);
      if (!deck) {
        floor = 0;
        far = from.y / -aim.y;
      }
      l.pool.position.set(from.x + aim.x * far, floor + 0.015 + i * 0.001, from.z + aim.z * far);
      const wide = (2.6 * far * SPREAD) / LENGTH;
      l.pool.scale.set(wide, wide / Math.max(0.4, -aim.y), 1);
      l.pool.visible = power > 0.01 && from.z + aim.z * far > BACK + 0.4;
      const glow = l.glow.uniforms;
      if (glow.uPower) glow.uPower.value = power * pulse * lerp(0.5, 0.8, night);
      if (glow.uNight) glow.uNight.value = night;
    });

    // the people come in with the light, and keep time with it
    const here = easeOut(ramp(shade, 0.15, 0.8));
    players.forEach((p, i) => {
      grow(p, here);
      p.rotation.y = m.still ? 0 : Math.sin(time * 2.2 + i) * 0.4;
      p.rotation.z = m.still ? 0 : Math.sin(time * 4.4 + i * 1.3) * 0.05;
    });
    crowd.visible = here > 0.01;
    if (crowd.visible) {
      spots.forEach((s, i) => {
        const hop = m.still ? 0 : Math.max(0, Math.sin(time * 4.4 + s.beat * 0.35)) * 0.13 * shade;
        dummy.position.set(s.x, hop, s.z);
        dummy.rotation.set(0, s.beat, m.still ? 0 : Math.sin(time * 2.2 + s.beat) * 0.05);
        dummy.scale.set(s.tall, s.tall * here, s.tall);
        dummy.updateMatrix();
        crowd.setMatrixAt(i, dummy.matrix);
      });
      crowd.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    group: kit.group,
    views: {
      plan: { draw: 1, rise: 0, shade: 0, site: 0, az: 0, el: 1.52, dist: 62, ty: 0, fov: 22 },
      model: { draw: 1, rise: 1, shade: 0, site: 0, az: 0.6, el: 0.42, dist: 66, ty: 4.3, fov: 22 },
      render: { draw: 1, rise: 1, shade: 1, site: 0, az: 0.42, el: 0.2, dist: 66, ty: 3.6, fov: 22 },
    },
    look: [0, 1.6, 1.6],
    plan,
    planUnder: 0,
    figures,
    lines: [plan.line, kit.edgeLine, trussLine],
    lamps: [
      { at: [-3.4, 5.4, -0.6], color: 0xff6f31, day: 20, night: 90 },
      { at: [3.4, 5.4, -0.6], color: 0xff3d6e, day: 20, night: 80 },
      { at: [0, 5.6, 6.6], color: 0x4d8dff, day: 0, night: 110 },
    ],
    room: [0.42, 0.12],
    sun: [0.9, 0.7],
    back: 1.16,
    mm: 1000,
    snap: "Endpoint",
    frame,
  };
}
