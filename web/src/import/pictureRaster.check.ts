// Checks the picture drawing under Node (no canvas): a turned, mirrored, cut or polygon-clipped IMAGE picture is drawn
// into a PNG the way the app's canvas draws it (pictureRaster.ts). Run from web/:
//   npx tsx src/import/pictureRaster.check.ts
// Every picture is built here (a PNG from encodePng, a baseline JPEG embedded below), so no file is needed. The checks
// assert the pixels: a turn by 90 degrees lands each picture pixel where the turn puts it, exactly; a 30 degree turn
// gives the picture's colour where its pixel centres map and transparency outside it, found by an inverse map written
// apart from the code under test; mirrors and cuts take the part of the picture the app takes; a triangle clip is
// see-through outside the triangle; the size caps scale a picture down; and a file the decoders refuse comes back as a
// reason, not an exception.

import type { Pt } from "@rodeo.build/vwx/types";
import { decodePng } from "@rodeo.build/codecs";
import { encodePng } from "@rodeo.build/codecs";
import { cutPicture, decodePicture, drawPicture, type DecodedPicture } from "@rodeo.build/vwx/pictureRaster";
import { pictureCanvas, pictureFit, type PictureFit } from "@rodeo.build/vwx/pictureFit";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A 4 by 2 RGB picture whose pixels all differ: the colour of pixel (x, y) is (40 + 50x, 30 + 90y, 200 - 30x - 40y). */
const COLOUR = (x: number, y: number): [number, number, number] => [40 + 50 * x, 30 + 90 * y, 200 - 30 * x - 40 * y];
const W = 4;
const H = 2;
const rgb = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgb.set(COLOUR(x, y), 3 * (y * W + x));
const pngBytes = encodePng(W, H, 3, rgb);
const picture = decodePicture(pngBytes);
check(typeof picture === "object" && picture.width === W && picture.height === H, "a PNG of 4 by 2 pixels decodes to 4 by 2 pixels");
if (typeof picture === "string") throw new Error("the test PNG did not decode");

/** The colour of pixel (x, y) of a PNG drawn by pictureRaster, and its alpha. */
function pixelOf(bytes: Uint8Array, x: number, y: number): [number, number, number, number] {
  const png = decodePng(bytes);
  const o = 4 * (y * png.width + x);
  return [png.rgba[o], png.rgba[o + 1], png.rgba[o + 2], png.rgba[o + 3]];
}
const same = (p: [number, number, number, number], c: [number, number, number]): boolean => p[3] === 255 && p[0] === c[0] && p[1] === c[1] && p[2] === c[2];
/** The corners of a W by H picture at `at`, its rows along `u` and its columns along `v`, per pixel (as the DXF reader gives them). */
function cornersOf(at: Pt, uPix: Pt, vPix: Pt, w = W, h = H): [Pt, Pt, Pt, Pt] {
  const c1 = { x: at.x + uPix.x * w, y: at.y + uPix.y * w };
  const c3 = { x: at.x + vPix.x * h, y: at.y + vPix.y * h };
  return [at, c1, { x: c1.x + c3.x - at.x, y: c1.y + c3.y - at.y }, c3];
}

// ---- a turn by 90 degrees: each picture pixel lands where the turn puts it, exactly

{
  // rows run up (+y), columns run to the left (-x): the picture's top-left pixel is at the bottom-left of the canvas
  const c = cornersOf({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 });
  const g = pictureCanvas(c, null, W, H);
  const r = g && g !== "clipped away" ? drawPicture(picture, c, null) : null;
  check(!!r && !!g && typeof g === "object" && g.width === 2 && g.height === 4, `a quarter turn draws on a 2 by 4 canvas (${g && typeof g === "object" ? `${g.width} by ${g.height}` : g})`);
  let exact = 0;
  let wrong = 0;
  if (r && g && typeof g === "object") {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      // the centre of picture pixel (x, y) on the canvas, by the canvas's own map (its affine in canvas pixels)
      const [a, b, cc, d, e, f] = g.affine;
      const cx = a * (x + 0.5) + cc * (y + 0.5) + e;
      const cy = b * (x + 0.5) + d * (y + 0.5) + f;
      const p = pixelOf(r.bytes, Math.floor(cx), Math.floor(cy));
      if (same(p, COLOUR(x, y))) exact++;
      else wrong++;
    }
  }
  check(wrong === 0 && exact === W * H, `a quarter turn puts each of the 8 pixels at its turned place, exactly (${exact} exact, ${wrong} wrong)`);
  // the top-left pixel (0, 0) is the canvas's bottom-left pixel (0, 3), by the turn above
  check(!!r && same(pixelOf(r.bytes, 0, 3), COLOUR(0, 0)), "the picture's top-left pixel sits at the canvas's bottom-left (0, 3)");
}

// ---- a turn by 30 degrees: the picture's colour where its pixel centres map, transparent outside

{
  // the left two columns of the picture red, the right two blue, so a centre well inside a half is that colour exactly
  const RED: [number, number, number] = [220, 20, 20];
  const BLUE: [number, number, number] = [20, 20, 220];
  const half = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) half.set(x < 2 ? RED : BLUE, 3 * (y * W + x));
  const halfPic = decodePicture(encodePng(W, H, 3, half));
  const cos = Math.cos(Math.PI / 6);
  const sin = Math.sin(Math.PI / 6);
  const c = cornersOf({ x: 0, y: 0 }, { x: cos, y: sin }, { x: -sin, y: cos });
  const g = pictureCanvas(c, null, W, H);
  if (typeof halfPic === "string" || !g || g === "clipped away") throw new Error("the 30 degree set-up failed");
  const r = drawPicture(halfPic, c, null);
  if (!r) throw new Error("the 30 degree picture did not draw");
  // an independent inverse: a canvas point to a point of the picture, from the drawing's corners and the canvas's scale
  const U = { x: (c[1].x - c[0].x) / W, y: (c[1].y - c[0].y) / W };
  const V = { x: (c[3].x - c[0].x) / H, y: (c[3].y - c[0].y) / H };
  const toPicture = (qx: number, qy: number): Pt => {
    const X = g.show.x0 + qx / g.perUnit.x;
    const Y = g.show.y1 - qy / g.perUnit.y;
    // P(px, py) = c0 + U·px + V·(H - py), with U and V the per-pixel vectors: solve for px and H - py
    const rx = X - c[0].x;
    const ry = Y - c[0].y;
    const det = U.x * V.y - V.x * U.y;
    return { x: (rx * V.y - ry * V.x) / det, y: H - (U.x * ry - U.y * rx) / det };
  };
  const onPicture = (q: Pt): boolean => q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= H;
  let inside = 0;
  let edge = 0;
  let wrongColour = 0;
  let wrongAlpha = 0;
  for (let cy = 0; cy < g.height; cy++) for (let cx = 0; cx < g.width; cx++) {
    const p = pixelOf(r.bytes, cx, cy);
    // the share of the pixel on the picture, measured here on a finer grid (64 by 64) than the code's 256 points
    let n = 0;
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) if (onPicture(toPicture(cx + (i + 0.5) / 64, cy + (j + 0.5) / 64))) n++;
    const want = Math.round((255 * n) / 4096);
    if (Math.abs(p[3] - want) > 4) wrongAlpha++;
    if (want === 255) inside++;
    else if (want > 0) edge++;
    // a sample reads only the red texels up to 1.5 pixels across, and only the blue ones from 2.5 (the bilinear mix between
    // them lies in between), so a pixel whose centre is in those windows takes that half's colour exactly, whatever its share
    const q = toPicture(cx + 0.5, cy + 0.5);
    const rgb = (k: [number, number, number]): boolean => p[0] === k[0] && p[1] === k[1] && p[2] === k[2];
    if (onPicture(q) && q.x > 0.2 && q.x < 1.4 && !rgb(RED)) wrongColour++;
    if (onPicture(q) && q.x > 2.6 && q.x < W - 0.2 && !rgb(BLUE)) wrongColour++;
  }
  check(wrongAlpha === 0 && inside > 0 && edge > 0, `a 30 degree picture is opaque inside its turned edges, see-through outside, and each pixel its edges cross is as opaque as its share on the picture, within 4 of 255 (${inside} inside, ${edge} on an edge, ${wrongAlpha} wrong)`);
  check(wrongColour === 0, `a 30 degree picture takes each half's colour where its pixel centres map (${wrongColour} wrong)`);
  check(r.width === g.width && r.height === g.height, `the 30 degree PNG is the canvas's size (${r.width} by ${r.height})`);
}

// ---- mirrored and cut squares: the part the app's cutPicture takes

function cutOf(corners: readonly Pt[], clip: readonly Pt[] | null): { fit: PictureFit; out: { width: number; height: number; bytes: Uint8Array } | null } {
  const fit = pictureFit(corners, clip);
  if (typeof fit !== "object") throw new Error("the picture is not square to the axes");
  return { fit, out: cutPicture(picture as DecodedPicture, fit) };
}

{
  // mirrored in x: the picture's column 0 lands at the right edge
  const { fit, out } = cutOf(cornersOf({ x: 4, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }), null);
  check(fit.flipX && !fit.flipY && out !== null && out.width === W && out.height === H, "a picture mirrored across x is square to the axes and keeps its size");
  let bad = 0;
  if (out) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!same(pixelOf(out.bytes, x, y), COLOUR(W - 1 - x, y))) bad++;
  check(bad === 0, `a picture mirrored across x has its pixel (x, y) at (3 - x, y), exactly (${bad} wrong)`);
}
{
  // mirrored in y: the picture's top row lands at the bottom
  const { fit, out } = cutOf(cornersOf({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }), null);
  check(!fit.flipX && fit.flipY, "a picture mirrored across y is flipped in y");
  let bad = 0;
  if (out) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!same(pixelOf(out.bytes, x, y), COLOUR(x, H - 1 - y))) bad++;
  check(bad === 0, `a picture mirrored across y has its pixel (x, y) at (x, 1 - y), exactly (${bad} wrong)`);
}
{
  // cut to the rectangle x 1 to 3 of a 4 by 2 picture: the picture's middle two columns, at their own size
  const { fit, out } = cutOf(cornersOf({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }), [{ x: 1, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 1, y: 2 }]);
  check(!fit.wholeForClip && out !== null && out.width === 2 && out.height === 2, `a picture cut to a rectangle is the cut part's size (${out?.width} by ${out?.height})`);
  let bad = 0;
  if (out) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) if (!same(pixelOf(out.bytes, x, y), COLOUR(x + 1, y))) bad++;
  check(bad === 0, `a picture cut to a rectangle takes the picture's pixels from column 1 on, exactly (${bad} wrong)`);
}

// ---- a triangle clip: see-through outside the triangle

{
  // a 4 by 4 square picture, its pixels all different, clipped to the triangle (0,0) (4,0) (0,4) in drawing units, which is
  // the lower-left half: in the canvas, which runs down from the top, the pixels with x < y (the diagonal left out)
  const square: DecodedPicture = { width: 4, height: 4, rgba: new Uint8Array(4 * 4 * 4) };
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) square.rgba.set([10 + 60 * x, 10 + 60 * y, 120, 255], 4 * (y * 4 + x));
  const c = cornersOf({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, 4, 4);
  const triangle = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }];
  const r = drawPicture(square, c, triangle);
  check(!!r && r.width === 4 && r.height === 4, "a picture clipped to a triangle draws on its own 4 by 4 canvas");
  let bad = 0;
  if (r) for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    if (x === y) continue; // the diagonal is the triangle's edge: a centre on it may go either way
    const p = pixelOf(r.bytes, x, y);
    const want = x < y ? [10 + 60 * x, 10 + 60 * y, 120, 255] : [0, 0, 0, 0];
    if (p[0] !== want[0] || p[1] !== want[1] || p[2] !== want[2] || p[3] !== want[3]) bad++;
  }
  check(bad === 0, `a triangle clip is the picture's pixels inside and see-through outside (${bad} wrong of 12 off the diagonal)`);
  const diagonal = r ? [0, 1, 2, 3].map((k) => pixelOf(r.bytes, k, k)[3]) : [];
  check(diagonal.length === 4 && diagonal.every((a) => Math.abs(a - 128) <= 9), `the pixels the triangle's edge halves are half see-through, as the canvas antialiases a clip (${diagonal.join(" ")})`);
}

// ---- the caps: a picture drawn over 4096 pixels a side is scaled down to it

{
  const wide: DecodedPicture = { width: 4500, height: 2, rgba: new Uint8Array(4500 * 2 * 4).fill(255) };
  // a clip with five points (the closing one repeated) is not a rectangle, so it is drawn on a canvas, not cut
  const everything = [{ x: -1, y: -1 }, { x: 5000, y: -1 }, { x: 5000, y: 5000 }, { x: -1, y: 5000 }, { x: -1, y: -1 }];
  const c = cornersOf({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, 4500, 2);
  const r = drawPicture(wide, c, everything);
  check(!!r && r.width === 4096 && r.height === 2, `a canvas over 4096 pixels a side is scaled to it (${r?.width} by ${r?.height})`);
  const fit: PictureFit = { show: { x0: 0, y0: 0, x1: 4500, y1: 2 }, part: { left: 0, top: 0, right: 1, bottom: 1 }, flipX: false, flipY: false, wholeForClip: false };
  const cut = cutPicture(wide, fit);
  check(!!cut && cut.width === 4096 && cut.height === 2, `a cut over 4096 pixels a side is scaled to it (${cut?.width} by ${cut?.height})`);
}

/** A baseline JPEG (SOF0) of 4 by 2 pixels, red on the left half and blue on the right, made by macOS sips from a PNG. */
const JPEG_HALVES = "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAABKADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgAEAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/Nbxl/yMl5/2z/8ARa1zFdP4y/5GS8/7Z/8Aota5iv8AV7we/wCSRyj/ALBqH/pqJh4q/wDJUZp/2EVv/Tkj/9k=";

// ---- a JPEG: a baseline JPEG of two solid halves (red, blue), from sips, decodes and cuts to its own colours

{
  const jpeg = Buffer.from(JPEG_HALVES, "base64");
  const decoded = decodePicture(new Uint8Array(jpeg));
  check(typeof decoded === "object" && decoded.width === 4 && decoded.height === 2, `a baseline JPEG decodes to its 4 by 2 pixels (${typeof decoded === "object" ? `${decoded.width} by ${decoded.height}` : decoded})`);
  if (typeof decoded === "object") {
    const at = (x: number, y: number): number[] => [...decoded.rgba.subarray(4 * (y * 4 + x), 4 * (y * 4 + x) + 4)];
    const red = at(0, 0);
    const blue = at(3, 1);
    check(red[0] > 180 && red[2] < 90 && blue[2] > 180 && blue[0] < 90 && red[3] === 255 && blue[3] === 255, `a JPEG's halves keep their colours, opaque (red ${red.slice(0, 3)}, blue ${blue.slice(0, 3)})`);
  }
}

// ---- refusals: a reason, not an exception

check(decodePicture(new TextEncoder().encode("GIF89a........")) === "not PNG or JPEG", "a GIF is refused as not PNG or JPEG");
check(decodePicture(new Uint8Array([1, 2, 3])) === "not PNG or JPEG", "bytes that are neither are refused as not PNG or JPEG");
{
  const bad = Uint8Array.from(pngBytes);
  bad[24] = 3; // the bit depth of an RGB PNG must be 8 or 16 for this reader: 3 is refused
  check(decodePicture(bad) === "not decoded", "a PNG with a bit depth the reader refuses is 'not decoded'");
  check(decodePicture(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])) === "not decoded", "a JPEG cut short is 'not decoded'");
}

// ---- inverted clip (clip mode 1: the picture shows outside the boundary and is hidden inside it)
// An 8 by 8 picture whose pixel (x, y) is (10 + 20x, 10 + 20y, 100); its corners are the drawing's square 0 to 8, so canvas
// pixel (x, y) is picture pixel (x, y). The boundary is the square 2 to 6 in drawing units.

{
  const N = 8;
  const big = new Uint8Array(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) big.set([10 + 20 * x, 10 + 20 * y, 100], 3 * (y * N + x));
  const pic8 = decodePicture(encodePng(N, N, 3, big)) as DecodedPicture;
  const corners: Pt[] = [{ x: 0, y: 0 }, { x: N, y: 0 }, { x: N, y: N }, { x: 0, y: N }];
  const square: Pt[] = [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 }];
  const triangle: Pt[] = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 0, y: 8 }];
  const alphaAt = (png: { rgba: Uint8Array; width: number }, x: number, y: number): number[] => [...png.rgba.subarray(4 * (y * png.width + x), 4 * (y * png.width + x) + 4)];
  const decodeOut = (r: { bytes: Uint8Array } | null) => (r ? decodePng(r.bytes) : null);

  // a plain clip cuts the canvas to its box (4 by 4 here), and every pixel of it is inside the clip
  const plain = decodeOut(drawPicture(pic8, corners, square));
  check(!!plain && plain.width === 4 && plain.height === 4 && [...plain.rgba.subarray(3)].filter((_, i) => i % 4 === 0).every((a) => a === 255), "a plain square clip is cut to its 4 by 4 box, opaque throughout");
  const inv = decodeOut(drawPicture(pic8, corners, square, true));
  check(!!inv && inv.width === N && inv.height === N, "an inverted square clip keeps the picture's whole 8 by 8 box");
  // the picture with no clip, as the reference: the inverted clip's alpha must be 0 inside the boundary and 255 outside
  const whole = decodeOut(drawPicture(pic8, corners, null));
  if (inv && whole) {
    const inside = alphaAt(inv, 3, 3);
    const outside = alphaAt(inv, 0, 0);
    const outBr = alphaAt(inv, 7, 7);
    check(inside[3] === 0, `an inverted square clip hides the picture inside its boundary (pixel 3,3 alpha ${inside[3]})`);
    check(outside[3] === 255 && outside[0] === 10 && outside[2] === 100 && outBr[3] === 255 && outBr[0] === 150, `and shows it outside, exact (pixel 0,0 ${outside.join(",")}, pixel 7,7 ${outBr.join(",")})`);
    // away from the boundary's edges every pixel is the reference's colour or see-through, one or the other
    let wrong = 0;
    let shown = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      const edgeNear = Math.min(Math.abs(cx - 2), Math.abs(cx - 6), Math.abs(cy - 2), Math.abs(cy - 6)) < 1;
      if (edgeNear) continue;
      const hidden = cx > 2 && cx < 6 && cy > 2 && cy < 6;
      const got = alphaAt(inv, x, y);
      if (hidden ? got[3] !== 0 : got[3] !== 255 || got[0] !== whole.rgba[4 * (y * N + x)]) wrong++;
      if (!hidden) shown++;
    }
    check(wrong === 0 && shown > 0, `away from its edges the inverted clip is exact (${shown} pixels shown, ${wrong} wrong)`);
  }

  // a triangle boundary inverted: the picture shows in the corner the triangle leaves (drawing x + y > 8) and is hidden inside it
  const tri = decodeOut(drawPicture(pic8, corners, triangle, true));
  if (tri) {
    check(alphaAt(tri, 1, 6)[3] === 0, `an inverted triangle clip hides the picture inside the triangle (pixel 1,6 alpha ${alphaAt(tri, 1, 6)[3]})`);
    check(alphaAt(tri, 6, 1)[3] === 255, `and shows it where the triangle leaves it (pixel 6,1 alpha ${alphaAt(tri, 6, 1)[3]})`);
  }
}

console.log(failures === 0 ? "\nall picture raster checks pass" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
