// @name Live Link to Blender
// @description Keeps Blender's scene in step with the drawing as you edit it: objects you add, change or delete follow in Blender within a second, through rodeo_bridge.py.
// @version 1.0
// @author Rodeo

// The port rodeo_bridge.py listens on (its --port).
const PORT = 7416;
const BRIDGE = "http://127.0.0.1:" + PORT;
// the most objects asked of Rodeo at once, and the most triangle numbers one request carries (64 MB)
const BATCH = 500;
const MAX_FLOATS = 16 * 1024 * 1024;

let on = false;
// the scene of Blender's the bridge last answered for (null: Blender's scene is new to us, so everything goes)
let scene = null;
// what Blender has of each object, by Rodeo id: its digest when it was sent
const sent = new Map();
let running = null;
let again = false;

openvwx.on("change", () => {
  if (on) follow();
});

openvwx.menu.add("Start Live Link to Blender", async () => {
  let status;
  try {
    status = JSON.parse((await openvwx.fetch(BRIDGE + "/status")).text);
  } catch (err) {
    await openvwx.ui.alert("Blender isn't answering", "Start Blender with rodeo_bridge.py first:\n\nblender -P rodeo_bridge.py\n\n(" + err.message + ")");
    return;
  }
  if (!status.live) {
    await openvwx.ui.alert("Blender is rendering only", "This Blender was started with -b, for Render Image. Start Blender with its window to follow the drawing:\n\nblender -P rodeo_bridge.py");
    return;
  }
  on = true;
  scene = null;
  sent.clear();
  await follow();
  if (on) openvwx.ui.toast("Blender follows the drawing: " + sent.size + (sent.size === 1 ? " object" : " objects"));
});

openvwx.menu.add("Stop Live Link to Blender", () => {
  if (!on) return;
  on = false;
  openvwx.ui.toast("Live link to Blender off: Blender keeps what it has");
});

/** Brings Blender up to date; a change while it does runs it again once it is done. */
function follow() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await sync();
      } while (again && on);
    } catch (err) {
      on = false;
      openvwx.ui.toast("Live link to Blender stopped: " + err.message);
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Sends Blender the objects whose digests changed since it last had them, and the ids of those gone. */
async function sync() {
  let digests;
  try {
    digests = await openvwx.doc.meshDigests();
  } catch (err) {
    // no drawing open: Blender keeps what it has until one is
    if (/No drawing is open/.test(err.message)) return;
    throw err;
  }
  const everything = scene === null;
  const ids = Object.keys(digests);
  const changed = everything ? ids : ids.filter((id) => sent.get(id) !== digests[id]);
  const gone = everything ? [] : [...sent.keys()].filter((id) => !(id in digests));
  if (!everything && changed.length === 0 && gone.length === 0) return;
  const drawing = (await openvwx.doc.info()).fileName;
  // the first request says which objects stay (everything) or which go; the rest only add and replace
  let head = everything ? { keep: ids, drawing } : { remove: gone, drawing };
  if (everything) sent.clear();
  for (const id of gone) sent.delete(id);
  let waiting = [];
  let floats = 0;
  const send = async () => {
    const answer = await post(pack({ ...head, scene }, waiting));
    if (answer.resync) {
      // Blender's scene is new (the bridge restarted, a .blend was opened): everything again
      scene = null;
      sent.clear();
      again = true;
      return false;
    }
    scene = answer.scene;
    for (const m of waiting) sent.set(m.id, m.digest);
    head = { drawing };
    waiting = [];
    floats = 0;
    return true;
  };
  for (let i = 0; i < changed.length; i += BATCH) {
    for (const m of await openvwx.doc.meshes(changed.slice(i, i + BATCH))) {
      const size = m.parts.reduce((n, p) => n + p.triangles.length, 0);
      if (waiting.length && floats + size > MAX_FLOATS && !(await send())) return;
      waiting.push(m);
      floats += size;
    }
  }
  if (waiting.length || head.keep || head.remove) await send();
}

/**
 * A change as rodeo_bridge.py reads it: the JSON head's length (4 bytes, little-endian), the head,
 * spaces to a multiple of 4 bytes, then every part's triangles (float32 millimetres, z up) in order.
 */
function pack(head, meshes) {
  const objects = meshes.map((m) => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    layer: m.layer,
    layerId: m.layerId,
    parts: m.parts.map((p) => ({ color: p.color, opacity: p.opacity, count: p.triangles.length })),
  }));
  const text = new TextEncoder().encode(JSON.stringify({ ...head, objects }));
  const start = Math.ceil((4 + text.length) / 4) * 4;
  let size = start;
  for (const m of meshes) for (const p of m.parts) size += p.triangles.byteLength;
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, text.length, true);
  out.set(text, 4);
  out.fill(32, 4 + text.length, start);
  let at = start;
  for (const m of meshes) {
    for (const p of m.parts) {
      out.set(new Uint8Array(p.triangles.buffer, p.triangles.byteOffset, p.triangles.byteLength), at);
      at += p.triangles.byteLength;
    }
  }
  return out;
}

async function post(body) {
  let res;
  try {
    res = await openvwx.fetch(BRIDGE + "/scene", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
  } catch (err) {
    throw new Error("Blender isn't answering on port " + PORT + " (" + err.message + ")");
  }
  let said = {};
  try {
    said = JSON.parse(res.text);
  } catch (e) {
    // not JSON: its status says it
  }
  if (res.status === 409 && said.scene) return { resync: true };
  if (!res.ok) throw new Error(said.error || res.status + " " + res.statusText);
  return said;
}
