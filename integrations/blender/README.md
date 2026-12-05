# Rodeo and Blender

Two Rodeo plug-ins that work with Blender on your computer, through one bridge script that runs inside Blender:

- **Live Link to Blender** (`live-link-to-blender.js`): while it's on, Blender's scene follows the drawing as you edit it. Objects you add, change or delete in Rodeo are added, replaced or removed in Blender within about a second, and what you add in Blender (materials, lights, modifiers, a camera) stays.
- **Render in Blender** (`render-in-blender.js`): adds **Blender** to Rodeo's **File › Export › Render Image…**. The model, the camera and the sun go to Blender, Blender renders the picture with Cycles (or EEVEE), and it comes back to Rodeo's render viewer.

`rodeo_bridge.py` is the bridge. It listens on `http://127.0.0.1:7416` for Rodeo. Run it in Blender 4.2 or later; on a Mac Blender is `/Applications/Blender.app/Contents/MacOS/Blender`.

## Live link

1. Start Blender with the bridge, with its window:

   ```bash
   blender -P integrations/blender/rodeo_bridge.py
   ```

   Or, in a Blender that's already open, open `rodeo_bridge.py` in the **Text Editor** and press **Run Script**. It prints `Blender … follows Rodeo live on http://127.0.0.1:7416`. Running it again restarts it.

2. In Rodeo, open **Tools › Plug-ins › Plug-in Manager…**, import `live-link-to-blender.js` and turn it on.

3. Choose **Plug-ins › Start Live Link to Blender**. The first time, Rodeo asks whether the plug-in may reach `http://127.0.0.1:7416`, and Chrome may ask whether rodeo.build may reach devices on your network: allow both.

Blender gets a **Rodeo** collection with a collection for each design layer, and an object for each object the 3D view shows (a group or a symbol is one object, as it is when you pick it in 3D). Each object is a mesh in metres, z up, at its place in the drawing, with a material for each of its colours ("Rodeo #d8d4cc").

From then on, each change in Rodeo reaches Blender once your edits pause (about a quarter of a second after the last one, and at least once a second while they keep coming):

- a new object is added, a changed one has its mesh replaced, a deleted one is removed;
- moving an object to another layer moves it to that layer's collection, and a layer with nothing left goes;
- hiding a layer, a class or objects takes them out of Blender, and showing them brings them back;
- opening another drawing, or bringing another tab to the front, makes Blender show that drawing instead.

Blender knows each object by its Rodeo id (the custom property `rodeo_id`), so a changed object is the same Blender object with a new mesh. What you add to it in Blender stays: a material of your own in one of its slots, its modifiers, where you moved it. Lights, cameras and anything else you make in Blender are left alone. An object Rodeo takes away and brings back (deleted and undone, or grouped and ungrouped) gets your materials back.

**Plug-ins › Stop Live Link to Blender** stops it; Blender keeps what it has. **Start** again sends only what changed meanwhile.

Save the `.blend` to keep your materials and lights. Next time, open it in Blender (with the bridge running) and start the link from the same drawing: the objects find their Rodeo ids again, and only what changed is replaced. Opening a `.blend`, or the bridge starting again, makes Rodeo send everything once more.

What doesn't go: textures and the Render palette's materials (each object has its colours), light objects, the sky and the camera. It's one way: changes made in Blender don't come back to Rodeo.

## Render in Blender

1. Start the bridge with no window:

   ```bash
   blender -b -P integrations/blender/rodeo_bridge.py -- --port 7416
   ```

   It prints `Blender … renders for Rodeo on http://127.0.0.1:7416` and whether it found a GPU (Metal, OptiX, CUDA, HIP or oneAPI). Leave it running; Ctrl+C stops it.

2. In Rodeo, open **Tools › Plug-ins › Plug-in Manager…**, import `render-in-blender.js` and turn it on.

3. Open **File › Export › Render Image…** and choose **Blender · plug-in** as the Engine. Choose Cycles or EEVEE and the samples, then **Render**. Allow the plug-in to reach `http://127.0.0.1:7416` the first time.

The first Cycles picture after the bridge starts takes longer: Blender compiles its GPU kernels once.

A render opens the model in an empty scene, so a Blender that is following the drawing live doesn't render for Render Image (it would lose its scene). To use both, run a second bridge with `-b` on another port (`-- --port 7417`) and set Render Image's **Bridge port** to it.

What goes to Blender for a picture:

- The visible design layers as binary glTF, as **File › Export › Export Model** writes it: each object's mesh with its class or object colour and opacity.
- The camera: Render Image's camera or the 3D view's, perspective or orthogonal, with its field of view.
- The sun where the Realistic picture has it: the Heliodon's place, date and time (none at night or with the Render palette's sun off), a plain sky, and a grey ground under the model for its shadows.

Not sent: textures, the Render palette's materials and library materials, light objects, the sky settings, fog and the effects.

## Which pages may use it

The bridge only answers pages at `https://rodeo.build` and at `localhost` or `127.0.0.1` (a Rodeo you run yourself). A Rodeo at another address needs `--allow-origin https://that.address`. It listens on `127.0.0.1` only, so other computers can't reach it.

## What the bridge answers

| Request | Does |
|---|---|
| `GET /status` | `{ ok, blender, gpu, live, scene }`: `live` is true for a Blender with its window (or started with `--live`) |
| `POST /scene` | live: one change, added, replaced or removed objects (below) |
| `GET /scene` | live: Blender's Rodeo objects, each with its id, name, collections, vertex and face counts, materials and bounds in metres |
| `POST /render` | render (`-b`): a glTF model in, a PNG out, as above |

A change for `POST /scene` is the length of its JSON head (4 bytes, little-endian), the head, spaces up to a multiple of 4 bytes, then every part's triangles in order as 32-bit floats, millimetres, z up. The head is `{ scene, drawing, keep?, remove?, objects: [{ id, name, kind, layer, layerId, parts: [{ color, opacity, count }] }] }`. With `keep`, every Rodeo object whose id isn't in it is removed (the first change after Start); without it, `scene` must be the one the bridge last answered with, or it answers 409 with its new `scene` and the plug-in sends everything again. The plug-in finds what changed with `openvwx.on("change")`, `openvwx.doc.meshDigests()` and `openvwx.doc.meshes(ids)` (`web/src/features/plugins/API.md`), so any plug-in can mirror the model the same way.

## Checks

```bash
blender -b --factory-startup -P integrations/blender/live_check.py
```

runs the live scene code inside Blender with no Rodeo: objects added on their layers' collections, replaced in place keeping a material, a modifier and a light of Blender's own, recoloured, renamed, moved between layers, removed and brought back, a change for a scene Blender no longer has, and changes it refuses.

## Other renderers

The plug-in call `openvwx.render.engine` can bridge to any renderer that can be driven from outside: a render farm's API, a service, or an app with a command line. Enscape and D5 Render are driven by their own plug-ins inside the modelling apps they support; unless they offer a way for another program to start a render, a bridge to them can hand over the model and camera (glTF) but not bring a picture back. See `web/src/features/plugins/API.md` for the call.
