// The soft shade the 3D view gives the places where faces meet (Shaded and Textured): a wall darkens
// a little toward the floor, the ceiling and the next wall, and a thing standing on another toward
// where it touches, so the eye reads how they join. And a fine line along a corner that has no edge of
// its own: two objects run into one another meet in a line neither of them holds, and an imported
// model may hold no edges at all, so its square corners are lined too.
//
// It is worked out from the picture, not the model, so it costs the same for a shed as for a city:
// the faces are drawn once more for their depth and which way they face, each point then looks about
// it for faces standing over it (at one pixel a CSS pixel), that is smoothed without crossing from
// one surface to another, and the picture on the canvas is darkened by it. The canvas's own picture
// is left as three.js drew it otherwise: its smooth edges, its depth.

import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/** the camera layer, besides the usual one, of the faces that take the shade */
export const SHADED_LAYER = 30;
/** and of those whose objects hold no edges: their outer corners are lined as well */
export const UNLINED_LAYER = 29;
/** and of what only stands in front of them, taking none: a scan's points, a plant cut out of a picture */
export const FRONT_LAYER = 31;

/** how far about it a point looks for faces standing over it, CSS px, for what is as far off as the point the view orbits */
const REACH_PX = 44;
/** and the least and the most, CSS px: nearer things look wider about them, further ones less */
const REACH_LEAST = 10;
const REACH_MOST = 90;
/** how dark the deepest corner gets (0 not at all, 1 black), and the line along a corner without an edge */
const SHADE = 0.62;
const LINE = 0.34;
/** the most pixels the depth picture has; a larger canvas's is drawn smaller */
const MOST_PIXELS = 7_000_000;

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

/** where a point of the picture is, in the camera's frame, from its depth: that of the depth picture's pixel it falls in, whose middle it is taken at */
const PLACE = /* glsl */ `
uniform mat4 fromClip;
uniform vec2 fullSize;    // the depth picture's, px
vec2 middle( vec2 uv ) {
  return ( floor( uv * fullSize ) + 0.5 ) / fullSize;
}
vec3 place( vec2 uv, float depth ) {
  vec4 p = fromClip * vec4( vec3( uv, depth ) * 2.0 - 1.0, 1.0 );
  return p.xyz / p.w;
}`;

/** a depth kept in three bytes of a colour, and read back */
const PACK = /* glsl */ `
vec3 packDepth( float d ) {
  vec3 p = fract( min( d, 0.9999999 ) * vec3( 1.0, 255.0, 65025.0 ) );
  return p - vec3( p.yz / 255.0, 0.0 );
}
float unpackDepth( vec3 c ) {
  return dot( c, vec3( 1.0, 1.0 / 255.0, 1.0 / 65025.0 ) );
}`;

const LOOK_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D depths;
uniform sampler2D facing;
uniform vec2 size;        // this picture's, px
uniform float pixelAt1;   // a pixel's size where w is 1, mm
uniform float refW;       // w where the view orbits
uniform vec3 reach;       // REACH_PX, REACH_LEAST, REACH_MOST in this picture's px
uniform vec4 clipW;       // the projection's last row
${PLACE}
${PACK}
void main() {
  vec2 here = middle( vUv );
  float d = texture2D( depths, here ).x;
  vec4 f = texture2D( facing, here );
  // the background, and what takes no shade
  if ( d >= 1.0 || f.a > 0.5 ) {
    gl_FragColor = vec4( 1.0, packDepth( d ) );
    return;
  }
  vec3 p = place( here, d );
  vec3 n = normalize( f.xyz * 2.0 - 1.0 );
  float w = dot( clipW, vec4( p, 1.0 ) );
  float r = clamp( reach.x * sqrt( refW / w ), reach.y, reach.z );
  float far = r * w * pixelAt1;
  // sixteen turns and starts, one each to the pixels of a 4 x 4 tile, which the smoothing averages out again
  ivec2 at = ivec2( gl_FragCoord.xy ) & 3;
  int tile = at.x + at.y * 4;
  float turn = ( float( ( tile * 7 ) & 15 ) + 0.5 ) / 16.0;
  float start = ( float( ( tile * 11 + ( tile >> 2 ) * 5 ) & 15 ) + 0.5 ) / 16.0;
  float sum = 0.0;
  for ( int i = 0; i < 5; i ++ ) {
    float a = ( float( i ) + turn ) * 1.2566371;
    vec2 dir = vec2( cos( a ), sin( a ) );
    for ( int j = 0; j < 3; j ++ ) {
      float t = ( float( j ) + start ) / 3.0;
      vec2 uv = middle( vUv + dir * max( t * t * r, 1.0 + float( j ) ) / size );
      if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) continue;
      float e = texture2D( depths, uv ).x;
      if ( e >= 1.0 ) continue;
      vec3 v = place( uv, e ) - p;
      float vv = dot( v, v );
      // how far it stands over this face, and less the further off it is: a thing well in front casts nothing on what is behind
      float over = dot( n, v ) / sqrt( vv + 1e-12 );
      sum += clamp( over - 0.08, 0.0, 1.0 ) * clamp( 1.0 - vv / ( far * far ), 0.0, 1.0 );
    }
  }
  gl_FragColor = vec4( 1.0 - clamp( sum / 15.0 * 1.9, 0.0, 1.0 ), packDepth( d ) );
}`;

const SMOOTH_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D looked;
uniform sampler2D facing;
uniform vec2 size;
uniform float pixelAt1;
uniform vec4 clipW;
${PLACE}
${PACK}
void main() {
  vec4 c = texture2D( looked, vUv );
  float d = unpackDepth( c.yzw );
  vec2 here = middle( vUv );
  vec4 f = texture2D( facing, here );
  if ( d >= 0.99999 || f.a > 0.5 ) {
    gl_FragColor = c;
    return;
  }
  vec3 p = place( here, d );
  vec3 n = normalize( f.xyz * 2.0 - 1.0 );
  float near = 3.0 * pixelAt1 * dot( clipW, vec4( p, 1.0 ) );
  float sum = 0.0;
  float all = 0.0;
  // one whole tile about the pixel: every turn and start once
  for ( int y = -2; y < 2; y ++ ) {
    for ( int x = -2; x < 2; x ++ ) {
      vec2 uv = vUv + vec2( float( x ), float( y ) ) / size;
      vec4 s = texture2D( looked, uv );
      // only from the same face, or one that carries on from it
      float off = abs( dot( n, place( middle( uv ), unpackDepth( s.yzw ) ) - p ) );
      float k = max( 1.0 - off / near, 0.0 ) + 1e-4;
      sum += s.x * k;
      all += k;
    }
  }
  gl_FragColor = vec4( sum / all, c.yzw );
}`;

const DARKEN_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D depths;
uniform sampler2D facing;
uniform sampler2D smoothed;
uniform vec2 lowSize;     // the smoothed picture's, px
uniform float pixelAt1;   // a pixel of the depth picture where w is 1, mm
uniform float lowPixelAt1;
uniform vec4 clipW;
uniform float shade;
uniform float line;
${PLACE}
${PACK}
vec3 facingAt( vec2 uv ) {
  return normalize( texture2D( facing, uv ).xyz * 2.0 - 1.0 );
}
// a corner between this pixel and the next one along: both sides flat, each standing over the other (an
// inner one), or each falling away from the other, about square, on what has no edges of its own (an outer one)
float corner( vec3 p, vec3 n, float unlined, vec2 to, float px ) {
  vec2 b = middle( vUv ) + to;
  vec4 fb = texture2D( facing, b );
  if ( fb.a > 0.5 ) return 0.0;
  vec3 m = normalize( fb.xyz * 2.0 - 1.0 );
  float bend = dot( n, m );
  if ( bend > 0.93 ) return 0.0;
  // the line they meet in runs across the step taken here, not along it (the other step finds those)
  vec2 along = abs( cross( n, m ).xy );
  if ( to.x > 0.0 ? along.x > along.y : along.y >= along.x ) return 0.0;
  // a mesh of many small faces isn't drawn over with lines
  if ( dot( facingAt( vUv - to ), n ) < 0.995 || dot( facingAt( b + to ), m ) < 0.995 ) return 0.0;
  if ( dot( facingAt( vUv - 3.0 * to ), n ) < 0.995 || dot( facingAt( b + 3.0 * to ), m ) < 0.995 ) return 0.0;
  vec3 v = place( b, texture2D( depths, b ).x ) - p;
  float over = dot( n, v );
  float under = - dot( m, v );
  bool outer = over < 0.0 && under < 0.0;
  if ( outer ? max( unlined, fb.a ) < 0.1 : over <= 0.0 || under <= 0.0 ) return 0.0;
  // they touch: no further apart than a pixel or two along a face seen this much from the side
  float slant = max( min( abs( n.z ), abs( m.z ) ), 0.08 );
  return step( length( v ), 3.0 * px / slant ) * ( outer ? smoothstep( 0.6, 0.45, bend ) : smoothstep( 0.93, 0.75, bend ) );
}
void main() {
  vec2 here = middle( vUv );
  float d = texture2D( depths, here ).x;
  vec4 f = texture2D( facing, here );
  if ( d >= 1.0 || f.a > 0.5 ) discard;
  vec3 p = place( here, d );
  vec3 n = normalize( f.xyz * 2.0 - 1.0 );
  float w = dot( clipW, vec4( p, 1.0 ) );
  // the four smoothed pixels about this one, those on its own face
  vec2 at = vUv * lowSize - 0.5;
  vec2 whole = floor( at );
  vec2 part = at - whole;
  float near = 2.0 * lowPixelAt1 * w;
  float sum = 0.0;
  float all = 0.0;
  for ( int i = 0; i < 4; i ++ ) {
    vec2 next = vec2( float( i & 1 ), float( i >> 1 ) );
    vec2 uv = ( whole + next + 0.5 ) / lowSize;
    vec4 s = texture2D( smoothed, uv );
    vec2 mixed = mix( 1.0 - part, part, next );
    float off = abs( dot( n, place( middle( uv ), unpackDepth( s.yzw ) ) - p ) );
    float k = mixed.x * mixed.y * max( 1.0 - off / near, 0.0 ) + 1e-4;
    sum += s.x * k;
    all += k;
  }
  float dark = shade * ( 1.0 - sum / all );
  if ( line > 0.0 ) {
    vec2 px = 1.0 / fullSize;
    float l = line * max( corner( p, n, f.a, vec2( px.x, 0.0 ), pixelAt1 * w ), corner( p, n, f.a, vec2( 0.0, px.y ), pixelAt1 * w ) );
    dark = 1.0 - ( 1.0 - dark ) * ( 1.0 - l );
  }
  // a shade is a little cooler than the light; the least bit of noise keeps a long soft one from banding
  vec3 left = 1.0 - dark * vec3( 1.0, 0.96, 0.9 );
  float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
  gl_FragColor = vec4( left + noise / 255.0, 1.0 );
}`;

/** How the picture being shaded is drawn. */
export interface CornerLook {
  /** the canvas's pixels in a CSS pixel */
  readonly ratio: number;
  /** a fine line along corners without an edge of their own (with the objects' edges shown) */
  readonly lines: boolean;
  /** how far from the camera the point it orbits is, mm */
  readonly distance: number;
}

/** A face group cut out by a mask, drawn into the depth picture only where the mask leaves it. */
export interface CutOut {
  readonly mesh: THREE.Mesh;
  readonly mask: THREE.Texture | null;
  readonly cut: number;
}

type Targets = { readonly full: THREE.WebGLRenderTarget; readonly low: readonly [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] };

export class CornerShade {
  /** draws which way a face faces, its alpha what it takes: nothing for the shade, a little for outer corners lined too (what takes neither has a whole one) */
  private readonly faces = facingMaterial(0);
  private readonly unlined = facingMaterial(0.25);
  private readonly cutOuts = new Map<THREE.Texture | null, THREE.MeshBasicMaterial>();
  private readonly look = quadMaterial(LOOK_FRAGMENT, { depths: null, facing: null, size: new THREE.Vector2(), pixelAt1: 1, refW: 1, reach: new THREE.Vector3(), clipW: new THREE.Vector4(), fromClip: new THREE.Matrix4(), fullSize: new THREE.Vector2() });
  private readonly smooth = quadMaterial(SMOOTH_FRAGMENT, { looked: null, facing: null, size: new THREE.Vector2(), pixelAt1: 1, clipW: new THREE.Vector4(), fromClip: new THREE.Matrix4(), fullSize: new THREE.Vector2() });
  private readonly darken = quadMaterial(DARKEN_FRAGMENT, {
    depths: null,
    facing: null,
    smoothed: null,
    fullSize: new THREE.Vector2(),
    lowSize: new THREE.Vector2(),
    pixelAt1: 1,
    lowPixelAt1: 1,
    clipW: new THREE.Vector4(),
    fromClip: new THREE.Matrix4(),
    shade: SHADE,
    line: LINE,
  });
  private readonly quad = new FullScreenQuad();
  private pictures: Targets | null = null;
  private readonly clear = new THREE.Color();
  private readonly buffer = new THREE.Vector2();

  constructor() {
    // the canvas's colours times the shade, as the screen has them; its alpha as it is
    this.darken.blending = THREE.CustomBlending;
    this.darken.blendSrc = THREE.ZeroFactor;
    this.darken.blendDst = THREE.SrcColorFactor;
    this.darken.blendSrcAlpha = THREE.ZeroFactor;
    this.darken.blendDstAlpha = THREE.OneFactor;
    this.darken.transparent = true;
  }

  /** The clip cube's planes, as the model's own materials have them (null: whole). */
  setClipping(planes: THREE.Plane[] | null): void {
    for (const m of [this.faces, this.unlined, ...this.cutOuts.values()]) {
      if ((m.clippingPlanes ?? null) === planes) continue;
      m.clippingPlanes = planes;
      m.needsUpdate = true;
    }
  }

  /**
   * Darkens the picture of `scene` just drawn on the canvas through `camera`. What takes the shade is
   * on SHADED_LAYER or UNLINED_LAYER, what stands in front of it on FRONT_LAYER; `cutOuts` are drawn by their masks.
   */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, look: CornerLook, cutOuts: readonly CutOut[]): void {
    renderer.getDrawingBufferSize(this.buffer);
    const { full, low } = this.targets(this.buffer.x, this.buffer.y, look.ratio);
    const was = {
      target: renderer.getRenderTarget(),
      autoClear: renderer.autoClear,
      shadows: renderer.shadowMap.autoUpdate,
      alpha: renderer.getClearAlpha(),
      override: scene.overrideMaterial,
      matrices: scene.matrixWorldAutoUpdate,
      layers: camera.layers.mask,
      materials: cutOuts.map((c) => c.mesh.material),
    };
    renderer.getClearColor(this.clear);
    try {
      // the faces' depth and which way they face; three.js has just placed everything and drawn the shadows
      renderer.shadowMap.autoUpdate = false;
      scene.matrixWorldAutoUpdate = false;
      renderer.setRenderTarget(full);
      renderer.setClearColor(0x000000, 1);
      renderer.autoClear = true;
      scene.overrideMaterial = this.faces;
      camera.layers.set(SHADED_LAYER);
      renderer.render(scene, camera);
      renderer.autoClear = false;
      scene.overrideMaterial = this.unlined;
      camera.layers.set(UNLINED_LAYER);
      renderer.render(scene, camera);
      scene.overrideMaterial = was.override;
      for (const c of cutOuts) c.mesh.material = this.cutOut(c);
      camera.layers.set(FRONT_LAYER);
      renderer.render(scene, camera);

      const m = camera.projectionMatrix.elements;
      const pixelAt1 = 2 / (Math.abs(m[5]) * full.height);
      const lowPixelAt1 = 2 / (Math.abs(m[5]) * low[0].height);
      for (const [material, pixel] of [[this.look, lowPixelAt1], [this.smooth, lowPixelAt1], [this.darken, pixelAt1]] as const) {
        const u = material.uniforms;
        (u.fromClip.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
        (u.clipW.value as THREE.Vector4).set(m[3], m[7], m[11], m[15]);
        u.pixelAt1.value = pixel;
        u.facing.value = full.texture;
        (u.fullSize.value as THREE.Vector2).set(full.width, full.height);
      }
      for (const material of [this.look, this.smooth]) (material.uniforms.size.value as THREE.Vector2).set(low[0].width, low[0].height);
      // the low picture's pixels in a CSS pixel
      const css = (low[0].height * look.ratio) / this.buffer.y;
      this.look.uniforms.depths.value = full.depthTexture;
      this.look.uniforms.refW.value = camera instanceof THREE.PerspectiveCamera ? Math.max(look.distance, 1e-6) : 1;
      (this.look.uniforms.reach.value as THREE.Vector3).set(REACH_PX * css, REACH_LEAST * css, REACH_MOST * css);
      this.pass(renderer, this.look, low[0]);
      this.smooth.uniforms.looked.value = low[0].texture;
      this.pass(renderer, this.smooth, low[1]);

      const u = this.darken.uniforms;
      u.depths.value = full.depthTexture;
      u.smoothed.value = low[1].texture;
      (u.lowSize.value as THREE.Vector2).set(low[1].width, low[1].height);
      u.lowPixelAt1.value = lowPixelAt1;
      u.line.value = look.lines ? LINE : 0;
      this.pass(renderer, this.darken, was.target);
    } finally {
      cutOuts.forEach((c, i) => (c.mesh.material = was.materials[i]));
      camera.layers.mask = was.layers;
      scene.overrideMaterial = was.override;
      scene.matrixWorldAutoUpdate = was.matrices;
      renderer.shadowMap.autoUpdate = was.shadows;
      renderer.setRenderTarget(was.target);
      renderer.setClearColor(this.clear, was.alpha);
      renderer.autoClear = was.autoClear;
    }
  }

  dispose(): void {
    this.free();
    this.quad.dispose();
    this.dropCutOuts();
    for (const m of [this.faces, this.unlined, this.look, this.smooth, this.darken]) m.dispose();
  }

  /** The masks of a model gone: what cuts faces out by them goes too. */
  dropCutOuts(): void {
    for (const m of this.cutOuts.values()) m.dispose();
    this.cutOuts.clear();
  }

  private pass(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    renderer.setRenderTarget(to);
    this.quad.material = material;
    this.quad.render(renderer);
  }

  private cutOut(c: CutOut): THREE.Material {
    let m = this.cutOuts.get(c.mask);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, alphaMap: c.mask, alphaTest: c.mask ? c.cut : 0 });
      m.clippingPlanes = this.faces.clippingPlanes;
      this.cutOuts.set(c.mask, m);
    }
    return m;
  }

  /** The pictures it works in, for a canvas `w` × `h` px at `ratio` of them a CSS pixel. */
  private targets(w: number, h: number, ratio: number): Targets {
    const scale = Math.min(1, Math.sqrt(MOST_PIXELS / Math.max(1, w * h)));
    const fw = Math.max(1, Math.round(w * scale));
    const fh = Math.max(1, Math.round(h * scale));
    // a pixel a CSS pixel, but never finer than the depth picture itself
    const step = Math.max(1, ratio * scale);
    const lw = Math.max(1, Math.round(fw / step));
    const lh = Math.max(1, Math.round(fh / step));
    const had = this.pictures;
    if (had && had.full.width === fw && had.full.height === fh && had.low[0].width === lw && had.low[0].height === lh) return had;
    this.free();
    const make = (tw: number, th: number, depthTexture: THREE.DepthTexture | null): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(tw, th, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: depthTexture !== null, depthTexture });
    this.pictures = { full: make(fw, fh, new THREE.DepthTexture(fw, fh, THREE.UnsignedIntType)), low: [make(lw, lh, null), make(lw, lh, null)] };
    return this.pictures;
  }

  private free(): void {
    if (!this.pictures) return;
    const { full, low } = this.pictures;
    full.depthTexture?.dispose();
    for (const t of [full, ...low]) t.dispose();
    this.pictures = null;
  }
}

/** NoBlending keeps the alpha as it is given: an opaque material is otherwise drawn with a whole one. */
function facingMaterial(opacity: number): THREE.MeshNormalMaterial {
  return new THREE.MeshNormalMaterial({ flatShading: true, side: THREE.DoubleSide, blending: THREE.NoBlending, opacity });
}

function quadMaterial(fragmentShader: string, values: Record<string, unknown>): THREE.ShaderMaterial {
  const uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
  return new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD_VERTEX, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
}
