# Pixel editing (raster)

Claimed by: the raster lane (the integration session works web/src/app/raster and the raster package; ask before taking lines)
Paths: `web/src/app/raster`
Crates: raster (op 1906 is render layers' unpremultiply, from the editor port; other numbers belong to the raster lane).
Filters (blur, noise, pixelate, stylize, distort, other) taken by the port-ledger session 2026-12-21 while the lane was idle; the other lines stay the lane's.

## Brief

The Modify › Bitmap filters and tools still do their pixel loops in the editor: they import only the raster package's
types. Each filter is a per-pixel pass over the whole picture, run on Apply and on every preview step, so these are
heavy and plain: typed arrays in and out, no session. Start with the filters (blur, noise, pixelate, stylize,
distort, other), then the selection and retouch tools.

## Items

- [ ] ⬜ **Blur filters** — `web/src/app/raster/filters/blur.ts` — — — — per-pixel passes on Apply and preview; 275 lines
- [ ] ⬜ **Noise filters** — `web/src/app/raster/filters/noise.ts` — — — — per-pixel; 227 lines
- [ ] ⬜ **Pixelate filters** — `web/src/app/raster/filters/pixelate.ts` — — — — per-pixel and per-cell; 364 lines
- [ ] ⬜ **Stylize filters** — `web/src/app/raster/filters/stylize.ts` — — — — per-pixel; 355 lines
- [ ] ⬜ **Distort filters** — `web/src/app/raster/filters/distort.ts` — — — — per-pixel resampling; 287 lines
- [ ] ⬜ **Other filters** — `web/src/app/raster/filters/other.ts` — — — — per-pixel; 235 lines
- [ ] ⬜ **Colour modes** — `web/src/app/raster/adjust/mode.ts` — — — — per-pixel conversions; 248 lines
- [ ] ⬜ **Pixel selection tools** — `web/src/app/raster/select/tool.ts` — — — — mask building per gesture (flood and soften are package calls); 787 lines
- [ ] ⬜ **Scripted pixel steps** — `web/src/app/raster/scripted.ts` — — — — per-pixel steps for scripts; 367 lines
- [ ] ⬜ **Retouch and heal** — `web/src/app/raster/paint/retouchHeal.ts` — — — — per brush step (healBlend and inpaint are package calls); 258 lines
- [ ] ⬜ **Perspective crop** — `web/src/app/raster/perspectiveCrop.ts` — — — — resampling on Apply; 330 lines
- [x] ✅ **Render layers' unpremultiply** — `web/src/features/render/passes.ts` — raster op 1906 — `web/packages/raster/src/unpremultiplyWasm.check.ts` — 1,024 × 768 in 0.77 ms against 1.95

## Weak points

## Notes

Which raster package functions already have Rust is in [web/packages/RUST.md](../../web/packages/RUST.md).
