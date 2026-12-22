// How big exports are written: in a worker of their own (ifcWrite.ts, rhinoWrite.ts, modelWrite.ts), or on the page. On by default.
// The export checks (scripts/export-check.ts, run on the dev server) switch it off to write the same drawing on the page and compare
// the bytes, and set a seed, so the writers' random numbers (GUIDs, ids) and the clock are the same in both writes. The seeding is
// compiled out of a production build (import.meta.env.DEV is false there).

/**
 * `minTriangles` overrides every format's gate (a check sets 0 to force the worker, Infinity to force the page); `lastTriangles`
 * is the size of the last model the gate looked at (the check reads it to pick sizes).
 */
export const exportAside = { on: true, seed: null as number | null, minTriangles: null as number | null, lastTriangles: 0 };

/** The time the checks' writes see: `new Date()` and Date.now() give it in a seeded realm (the page or a worker). */
export const SEEDED_TIME = 1797933600000;

/**
 * Makes this realm (the page or a worker) draw its random numbers from `seed`, and see the clock at SEEDED_TIME, from the
 * start: a check calls it before each write, so both routes write the same bytes (the writers' GUIDs are made from both).
 * Only on the dev server: a production build has no such code.
 */
export function seedRandom(seed: number): void {
  if (!import.meta.env.DEV) return;
  const RealDate = (globalThis as { __realDate?: DateConstructor }).__realDate ?? Date;
  (globalThis as { __realDate?: DateConstructor }).__realDate = RealDate;
  globalThis.Date = class extends RealDate {
    constructor(...args: ConstructorParameters<DateConstructor>) {
      if (args.length) super(...args);
      else super(SEEDED_TIME);
    }
    static now(): number {
      return SEEDED_TIME;
    }
  } as DateConstructor;
  let state = seed >>> 0 || 1;
  let mathState = seed >>> 0 || 1;
  crypto.getRandomValues = <T extends ArrayBufferView | null>(b: T): T => {
    const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
    for (let i = 0; i < u.length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      u[i] = state & 0xff;
    }
    return b;
  };
  Math.random = (): number => {
    mathState = (Math.imul(mathState, 1103515245) + 12345) >>> 0;
    return mathState / 2 ** 32;
  };
}

/**
 * A model from this many triangles up is written in a worker. Measured on the public samples (Sweet Home 3D's Loft, about 5 s held
 * on the page for 3MF and 20 s for 3DM, against 17 ms in a worker; a small drawing held 7 to 33 ms, and the worker's start made its
 * export 2 to 4 times slower), so a drawing is worth the worker when the page would be held for tens of milliseconds or more.
 */
export const WORKER_FROM_TRIANGLES = 50_000;

/** Whether a model of `n` triangles is written in a worker (the gate of every format, unless exportAside.minTriangles overrides it). */
export function workerWorthIt(n: number, from: number = WORKER_FROM_TRIANGLES): boolean {
  exportAside.lastTriangles = n;
  return exportAside.on && typeof Worker === "function" && n >= (exportAside.minTriangles ?? from);
}

interface HasObjects {
  readonly objects: readonly { readonly pieces: readonly { readonly triangles: ArrayLike<number> }[] }[];
}

/** How many triangles a model's pieces hold, its layers' and its symbols'. */
export function trianglesOf(model: { readonly layers: readonly HasObjects[]; readonly symbols?: readonly HasObjects[] }): number {
  let n = 0;
  for (const holder of [...model.layers, ...(model.symbols ?? [])]) {
    for (const o of holder.objects) for (const p of o.pieces) n += p.triangles.length / 9;
  }
  return n;
}

/** What a writer worker posts back: `ready` once its code has loaded, then `done` with the file or `error`. */
export type WriteReply =
  | { readonly type: "ready" }
  | { readonly type: "done"; readonly blob: Blob; readonly [extra: string]: unknown }
  | { readonly type: "error"; readonly name: string; readonly message: string; readonly stack?: string };

/**
 * Writes a file in a worker of its own. `start` makes the worker: it must be written inline in the caller as
 * `new Worker(new URL("./x.worker.ts", import.meta.url), { type: "module" })`, or the build does not bundle the worker. `send`
 * posts the worker its job (it may post in pieces, and may be async). A worker that fails before `ready` has not started:
 * `onPage` writes the file on the page. After `ready`, a failure rejects with the worker's message. If `start` throws, `onPage`
 * is used at once.
 */
export function writeInWorker(start: () => Worker, send: (worker: Worker) => void | Promise<void>, onPage: () => Blob | Promise<Blob>): Promise<Blob> {
  return writeResultInWorker<{ blob: Blob }>(start, send, async () => ({ blob: await onPage() })).then((r) => r.blob);
}

/**
 * As writeInWorker, for a writer that answers more than its file: the worker's `done` message carries `blob` and the rest of
 * `T` (its counts, say), and `onPage` gives the same `T` when the page writes it. Resolves with the `done` message's fields.
 */
export function writeResultInWorker<T extends { blob: Blob }>(start: () => Worker, send: (worker: Worker) => void | Promise<void>, onPage: () => T | Promise<T>): Promise<T> {
  let worker: Worker;
  try {
    worker = start();
  } catch {
    return Promise.resolve().then(onPage);
  }
  return new Promise<T>((resolve, reject) => {
    let ready = false;
    let settled = false;
    const end = (): void => {
      settled = true;
      worker.terminate();
    };
    const onPageInstead = (): void => {
      if (settled) return;
      end();
      Promise.resolve().then(onPage).then(resolve, reject);
    };
    worker.onmessage = (e: MessageEvent<WriteReply>) => {
      const m = e.data;
      if (m.type === "ready") {
        ready = true;
      } else if (m.type === "done") {
        end();
        resolve(m as unknown as T);
      } else {
        end();
        const err = new Error(m.message);
        err.name = m.name;
        if (m.stack) err.stack = m.stack;
        reject(err);
      }
    };
    worker.onmessageerror = onPageInstead;
    worker.onerror = (e) => {
      if (settled) return;
      if (!ready) return onPageInstead();
      end();
      reject(new Error(e.message || "The drawing is too big to write here."));
    };
    Promise.resolve()
      .then(() => send(worker))
      .then(undefined, (err: unknown) => {
        if (settled) return;
        if (!ready) return onPageInstead();
        end();
        reject(err);
      });
  });
}
