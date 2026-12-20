// Check-only: main's unpremultiply, frozen from web/src/features/render/passes.ts at 8a81afc33 (the render layers'
// picture pass). The check compares the module and unpremultiplyTs with it. Never imported by the app.

export function unpremultiplyMain(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0 || a === 255) continue;
    const k = 255 / a;
    data[i] = data[i] * k;
    data[i + 1] = data[i + 1] * k;
    data[i + 2] = data[i + 2] * k;
  }
}
