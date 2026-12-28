// The photo behind the model after View › Match Photo (matchPhoto.ts): drawn at the view's size, fitted
// whole and centred where the camera's axis meets the view, and turned level as the camera is, with the
// angle of view that keeps the photo's pixels under the model. view3d.ts takes it away once the view moves.

import * as THREE from "three";
import { fitPhoto, viewFov } from "./photoMatch.ts";

/** A matched photo: its picture and size, its own vertical angle of view, and the turn that levels it. */
export interface MatchedPhoto {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  /** degrees */
  readonly fov: number;
  /** radians, clockwise */
  readonly roll: number;
}

export class PhotoBackdrop {
  private texture: THREE.CanvasTexture | null = null;
  private made = "";

  constructor(private readonly photo: MatchedPhoto) {}

  /** The view's vertical angle of view, degrees, for a view `width` px wide (what is clear of palettes) and `height` high. */
  lens(width: number, height: number): number {
    return viewFov(this.photo.fov, fitPhoto(this.photo.width, this.photo.height, width, height).height, height);
  }

  /** The picture for a view `width` × `height` CSS px, its middle `x` px from the left and `clear` px wide, on `ground`. */
  picture(width: number, height: number, x: number, clear: number, ratio: number, ground: number): THREE.Texture {
    const key = [width, height, x, clear, ratio, ground].join(" ");
    if (this.texture && key === this.made) return this.texture;
    this.texture?.dispose();
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = `#${ground.toString(16).padStart(6, "0")}`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const shown = fitPhoto(this.photo.width, this.photo.height, clear, height);
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.translate(x, height / 2);
    ctx.rotate(this.photo.roll);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.photo.image, -shown.width / 2, -shown.height / 2, shown.width, shown.height);
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.made = key;
    return this.texture;
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = null;
  }
}
