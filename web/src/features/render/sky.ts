// The sun and the sky of a render, in render space (metres, y up): sunState places the sun for the
// Heliodon's place, date and time, and skyTexture paints the environment as an equirectangular HDR
// texture that lights the model and shows behind it. The physical sky is Sky.js's Preetham model
// (three.js's examples) evaluated per texel, without its sun disc: the sun is a light of its own.
// The pixels are the astro package's (packages/astro/src/sky.ts, run by astro.wasm once it is in use);
// this file places the sun and wraps the pixels in three.js textures.

import * as THREE from "three";
import type { Viz3D } from "../../app/heliodon.ts";
import { sunPlace } from "@rodeo.build/vwx/sun";
import { skyPixels, skyWithSunPixels, type SkyParams } from "@rodeo.build/astro/sky";
import { withWasm } from "../../app/formatWasm.ts";
import type { RenderSettings } from "./settings.ts";
import { dirToRender } from "./space.ts";

export interface SunState {
  /** toward the sun, render space, unit length */
  readonly dir: THREE.Vector3;
  /** degrees above the horizon */
  readonly altitude: number;
  /** above the horizon */
  readonly up: boolean;
  /** its light's colour (linear), warmer near the horizon */
  readonly color: THREE.Color;
}

type Rgb = readonly [number, number, number];

let astroStarted = false;
/** Starts the astro package's WebAssembly (the sky's pixels) the first time a sky is built; until then its TypeScript runs. */
function startSkyWasm(): void {
  if (astroStarted) return;
  astroStarted = true;
  void withWasm(import("@rodeo.build/astro"), "astro").catch(() => undefined);
}

/** The sun the Visualization palette's Heliodon settings place, as render space sees it. */
export function sunState(viz: Pick<Viz3D, "latitude" | "dayOfYear" | "hour" | "north">, turbidity: number): SunState {
  const place = sunPlace(viz);
  return {
    dir: dirToRender(place.dir.x, place.dir.y, place.dir.z),
    altitude: place.altitude,
    up: place.altitude > 0,
    color: sunColour(place.altitude, turbidity),
  };
}

/**
 * The environment as an equirectangular, linear, RGBA float texture `width` × width/2 (y up,
 * mapping EquirectangularReflectionMapping): the physical sky for the sun (no sun disc: the sun is a
 * light of its own), a gradient, one colour or a studio's soft boxes, times env.intensity. Under a
 * physical sky lies the ground in env.ground, lit by that sky and by `sunLight`, the sun's light
 * on a face square to it (sceneBuilder's), 0 while it is off.
 */
export function skyTexture(env: RenderSettings["environment"], sun: SunState, width = 512, sunLight = 0): THREE.DataTexture {
  startSkyWasm();
  const height = Math.max(1, Math.round(width / 2));
  const data = skyPixels(skyParams(env, sun, width, sunLight));

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  // azimuth wraps all the way round, so the seam at the back of the sky must not clamp
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * `sky` (a skyTexture) with the sun in it, for a path tracer: a disc `radius` degrees across, or a
 * texel and a half when that is more (so the texture holds it), whose light on a face square to it
 * is `irradiance` in the sun's colour. Sampled with the sky, the sun lights without the noise of
 * one light among many lamps, and casts shadows as soft as it is wide.
 */
export function skyWithSun(sky: THREE.DataTexture, sun: SunState, irradiance: number, radius: number): THREE.DataTexture {
  startSkyWasm();
  const { width, height, data } = sky.image as unknown as { width: number; height: number; data: Float32Array };
  const out = skyWithSunPixels(data, width, height, {
    sunDir: [sun.dir.x, sun.dir.y, sun.dir.z],
    sunUp: sun.up,
    sunColour: [sun.color.r, sun.color.g, sun.color.b],
    irradiance,
    radius,
  });
  const texture = new THREE.DataTexture(out, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.mapping = sky.mapping;
  texture.colorSpace = sky.colorSpace;
  texture.minFilter = sky.minFilter;
  texture.magFilter = sky.magFilter;
  texture.generateMipmaps = false;
  texture.wrapS = sky.wrapS;
  texture.needsUpdate = true;
  return texture;
}

/** The astro package's sky parameters for an environment, a sun and a width. */
function skyParams(env: RenderSettings["environment"], sun: SunState, width: number, sunLight: number): SkyParams {
  return {
    width,
    kind: env.sky,
    intensity: env.intensity,
    turbidity: env.turbidity,
    sunDir: [sun.dir.x, sun.dir.y, sun.dir.z],
    sunAltitude: sun.altitude,
    sunUp: sun.up,
    sunColour: [sun.color.r, sun.color.g, sun.color.b],
    sunLight,
    zenith: rgbOf(env.zenith),
    horizon: rgbOf(env.horizon),
    ground: rgbOf(env.ground),
  };
}

/** The sun's light: red-orange on the horizon, near white from 25° up, warmer as the air is hazier. */
function sunColour(altitude: number, turbidity: number): THREE.Color {
  const t = clamp(altitude / 25, 0, 1);
  const haze = clamp((turbidity - 2) / 8, 0, 1);
  const g = lerp(0.45 - 0.05 * haze, 0.96 - 0.03 * haze, t);
  const b = lerp(0.2 - 0.05 * haze, 0.9 - 0.06 * haze, t);
  return new THREE.Color(1, g, b);
}

function rgbOf(css: string): Rgb {
  const c = new THREE.Color(css);
  return [c.r, c.g, c.b];
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
