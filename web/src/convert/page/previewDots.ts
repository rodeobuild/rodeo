// A preview's point clouds as dots, and the frame that fits them with its triangles: shared by the converter's 3D
// preview (preview3d.ts) and its pictures (thumb.ts), so the pictures don't load the preview's orbit controls.

import * as THREE from "three";
import type { PreviewMesh } from "./preview3d.ts";

/** The model's points as dots `px` pixels across, in their own colours (not shaded); null when it has none. */
export function previewDots(mesh: PreviewMesh, px: number): THREE.Points | null {
  if (!mesh.points || mesh.points.length < 3) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(mesh.points, 3));
  if (mesh.pointColors) geometry.setAttribute("color", new THREE.BufferAttribute(mesh.pointColors, 3, true));
  geometry.computeBoundingSphere();
  const material = new THREE.PointsMaterial({ size: px, sizeAttenuation: false, vertexColors: !!mesh.pointColors, toneMapped: false });
  return new THREE.Points(geometry, material);
}

/**
 * The sphere a view fits: the triangles' (when there are any) and the dots' together. A model of one point (or none)
 * still gets a frame, of radius 1.
 */
export function previewFrame(geometry: THREE.BufferGeometry, mesh: PreviewMesh, dots: THREE.Points | null): { center: THREE.Vector3; radius: number } {
  let sphere = mesh.triangles > 0 ? (geometry.boundingSphere?.clone() ?? null) : null;
  const ds = dots?.geometry.boundingSphere;
  if (ds) sphere = sphere ? sphere.union(ds) : ds.clone();
  sphere ??= new THREE.Sphere();
  return { center: sphere.center.clone(), radius: Number.isFinite(sphere.radius) && sphere.radius > 0 ? sphere.radius : 1 };
}
