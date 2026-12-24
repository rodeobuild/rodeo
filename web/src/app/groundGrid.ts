// The ground in Rodeo's own 3D view: a grid on the plane the drawing tools draw on (the active layer's), so
// an empty view has a floor to stand on and a model shows where it stands. It is drawn by ray, one triangle
// over the whole picture, so it has no edge, no size to rebuild and no clip plane to be cut by: each pixel
// finds where it looks at the plane. The cells are a power of ten apart and give way to the next power as the
// view moves off, minor lines first; all of it fades with distance, so nothing shimmers at the horizon. It
// writes no depth and stands a hair behind what lies on the ground, so a slab at its height covers it.

import * as THREE from "three";

/** What the grid is drawn with: 0 to 1 each, as they show (not linear light). */
export interface GroundColours {
  readonly line: readonly [number, number, number];
  /** how strong the finest and the every-tenth lines are */
  readonly minor: number;
  readonly major: number;
}

const X_AXIS = [0.86, 0.3, 0.32];
const Y_AXIS = [0.2, 0.62, 0.42];

/**
 * The spacing of the finest lines, and how far between it and the next the view is (0 to 1), for a view that
 * shows `across` mm: 12 of the finest cells or more, `base` (a unit's own length) times a power of ten.
 */
export function groundStep(across: number, base = 1): { readonly step: number; readonly blend: number } {
  const level = Math.log10(Math.max(across, 1e-3) / base / 12);
  const n = Math.floor(level);
  return { step: base * 10 ** n, blend: level - n };
}

const VERTEX = `
varying vec3 vNear;
varying vec3 vFar;
uniform mat4 uUnproject;
uniform mat3 uTurn;
void main() {
  vec4 a = uUnproject * vec4(position.xy, -1.0, 1.0);
  vec4 b = uUnproject * vec4(position.xy, 1.0, 1.0);
  // from the eye, along the world's axes: a drawing far from its origin keeps its precision
  vNear = uTurn * (a.xyz / a.w);
  vFar = uTurn * (b.xyz / b.w);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAGMENT = `
varying vec3 vNear;
varying vec3 vFar;
uniform mat4 uProject;
uniform mat3 uTurn;
uniform float uDrop;
uniform vec2 uFrom;
uniform vec2 uZero;
uniform vec3 uAim;
uniform float uStep;
uniform float uBlend;
uniform float uReach;
uniform bool uPersp;
uniform vec3 uLine;
uniform vec2 uStrength;
uniform vec3 uX;
uniform vec3 uY;

// one pixel wide lines, cell apart, fading as the cells close up
float lines(vec2 at, vec2 w, float cell) {
  vec2 c = at / cell;
  vec2 d = max(w / cell, 1e-6);
  vec2 g = clamp(1.0 - abs(fract(c - 0.5) - 0.5) / d, 0.0, 1.0) * (1.0 - smoothstep(0.12, 0.4, d));
  return max(g.x, g.y);
}

void main() {
  vec3 ray = vFar - vNear;
  if (abs(ray.z) < 1e-9 * length(ray)) discard;
  float t = (uDrop - vNear.z) / ray.z;
  vec3 p = vNear + t * ray;
  // behind the eye: above the horizon
  if (uPersp && dot(p, ray) <= 0.0) discard;
  vec2 at = p.xy + uFrom;
  vec2 w = fwidth(at);
  float a = lines(at, w, uStep) * uStrength.x * (1.0 - uBlend);
  a = max(a, lines(at, w, uStep * 10.0) * mix(uStrength.y, uStrength.x, uBlend));
  a = max(a, lines(at, w, uStep * 100.0) * uStrength.y);
  vec3 colour = uLine;
  vec2 axis = clamp(1.4 - abs(p.xy + uZero) / max(fwidth(p.xy + uZero), 1e-6), 0.0, 1.0);
  if (axis.y > 0.0) { colour = mix(colour, uX, axis.y); a = max(a, axis.y * 0.7); }
  if (axis.x > 0.0) { colour = mix(colour, uY, axis.x); a = max(a, axis.x * 0.7); }
  a *= 1.0 - smoothstep(0.15, 1.0, length(p - uAim) / uReach);
  // seen edge on it is only a smear
  a *= smoothstep(0.01, 0.12, abs(ray.z) / length(ray));
  if (a < 0.004) discard;
  // a hair further than it is, so what lies on the ground covers it
  vec3 q = uPersp ? p * 1.002 : p + normalize(ray) * uReach * 0.0004;
  vec4 clip = uProject * vec4(q * uTurn, 1.0);
  gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(colour, a);
}`;

export class GroundGrid {
  /** its height, mm; null while it is off */
  height: number | null = null;
  /** the length its cells are powers of ten of: 1 mm, or a foot where the drawing is in feet or inches */
  base = 1;
  private readonly material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    uniforms: {
      uUnproject: { value: new THREE.Matrix4() },
      uProject: { value: new THREE.Matrix4() },
      uTurn: { value: new THREE.Matrix3() },
      uDrop: { value: 0 },
      uFrom: { value: new THREE.Vector2() },
      uZero: { value: new THREE.Vector2() },
      uAim: { value: new THREE.Vector3() },
      uStep: { value: 1000 },
      uBlend: { value: 0 },
      uReach: { value: 1 },
      uPersp: { value: true },
      uLine: { value: new THREE.Vector3() },
      uStrength: { value: new THREE.Vector2() },
      uX: { value: new THREE.Vector3(...X_AXIS) },
      uY: { value: new THREE.Vector3(...Y_AXIS) },
    },
  });
  private readonly mesh: THREE.Mesh;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    // before the other see-through things, so glass shows it behind
    this.mesh.renderOrder = -1000;
  }

  /**
   * Runs `render` with the grid in `scene`, seen by `camera` whose view turns about `target` and shows `across`
   * mm there. It is in the scene for this picture alone, so nothing else that walks the scene meets it.
   */
  with(scene: THREE.Scene, camera: THREE.Camera, target: THREE.Vector3, across: number, colours: GroundColours, render: () => void): void {
    if (this.height === null) {
      render();
      return;
    }
    // the camera may have been turned since its last picture
    camera.updateMatrixWorld();
    const u = this.material.uniforms;
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    u.uUnproject.value.copy(camera.projectionMatrixInverse);
    u.uProject.value.copy(camera.projectionMatrix);
    u.uTurn.value.setFromMatrix4(new THREE.Matrix4().extractRotation(camera.matrixWorld));
    u.uDrop.value = this.height - eye.z;
    const { step, blend } = groundStep(across, this.base);
    // the lines' phase only: the eye's place within the widest cell, small whatever the coordinates
    const cell = step * 100;
    u.uFrom.value.set(eye.x - Math.floor(eye.x / cell) * cell, eye.y - Math.floor(eye.y / cell) * cell);
    u.uZero.value.set(eye.x, eye.y);
    u.uAim.value.copy(target).sub(eye);
    u.uAim.value.z = u.uDrop.value;
    u.uStep.value = step;
    u.uBlend.value = blend;
    u.uReach.value = Math.max(across * 4, eye.distanceTo(target) * 3);
    u.uPersp.value = (camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
    u.uLine.value.set(...colours.line);
    u.uStrength.value.set(colours.minor, colours.major);
    scene.add(this.mesh);
    try {
      render();
    } finally {
      this.mesh.removeFromParent();
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
