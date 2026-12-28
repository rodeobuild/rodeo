// What a 3D mouse says and how the drawing moves for it (spaceMouse.ts reads the device and moves the view).

/** The cap as it is held. Pushed: right, toward you, down. Turned, right-handed about the same three. Raw, about ±350 at the most. */
export interface CapState {
  readonly push: readonly [number, number, number];
  readonly turn: readonly [number, number, number];
  /** bit n is button n */
  readonly buttons: number;
}

export const AT_REST: CapState = { push: [0, 0, 0], turn: [0, 0, 0], buttons: 0 };

/** The readings of a cap pushed or turned all the way. */
const FULL = 350;
/** The share of the way the cap goes before anything moves: a hand resting on it isn't a push. */
const REST = 0.06;
/** At full push for a second: view heights panned, powers of e zoomed, degrees turned. */
const PAN = 1;
const ZOOM = 1.5;
const TURN = 120;

/** The cap after an input report (WebHID gives its number apart from its bytes): 1 the push, and on newer models the turn after it; 2 the turn; 3 the buttons. */
export function capAfter(cap: CapState, report: number, data: DataView): CapState {
  const three = (at: number): [number, number, number] => [data.getInt16(at, true), data.getInt16(at + 2, true), data.getInt16(at + 4, true)];
  if (report === 1 && data.byteLength >= 6) return { ...cap, push: three(0), ...(data.byteLength >= 12 ? { turn: three(6) } : {}) };
  if (report === 2 && data.byteLength >= 6) return { ...cap, turn: three(0) };
  if (report === 3 && data.byteLength >= 1) {
    let buttons = 0;
    for (let i = 0; i < Math.min(data.byteLength, 4); i++) buttons |= data.getUint8(i) << (8 * i);
    return { ...cap, buttons: buttons >>> 0 };
  }
  return cap;
}

/** A reading as −1 to 1: nothing at rest, then slow at first, for fine control. */
function share(raw: number): number {
  const v = Math.max(-1, Math.min(1, raw / FULL));
  const past = (Math.abs(v) - REST) / (1 - REST);
  return past <= 0 ? 0 : Math.sign(v) * past * past;
}

/** Whether the cap is pushed or turned further than a hand resting on it does. */
export const moving = (cap: CapState): boolean => [...cap.push, ...cap.turn].some((v) => share(v) !== 0);

/** How the drawing moves in some seconds of the cap held as it is. */
export interface CapMove {
  /** to the right and up the screen, in view heights */
  readonly right: number;
  readonly up: number;
  /** above 1 nearer */
  readonly zoom: number;
  /** degrees about the screen's right and about the vertical (View3D.rotateView) */
  readonly aboutX: number;
  readonly aboutZ: number;
}

/** The move of `seconds` in the 3D view (or on the plan, where the cap pushed away goes up the sheet and lifted comes nearer), or null when there is none. */
export function moveOf(cap: CapState, seconds: number, opts: { readonly plan: boolean; readonly speed: number; readonly reversed: boolean }): CapMove | null {
  const k = seconds * opts.speed * (opts.reversed ? -1 : 1);
  const [right, toward, down] = cap.push.map(share);
  const [tilt, , twist] = cap.turn.map(share);
  const move = opts.plan
    ? { right: right * PAN * k, up: -toward * PAN * k, zoom: Math.exp(-down * ZOOM * k), aboutX: 0, aboutZ: 0 }
    : { right: right * PAN * k, up: -down * PAN * k, zoom: Math.exp(toward * ZOOM * k), aboutX: tilt * TURN * k, aboutZ: -twist * TURN * k };
  return move.right || move.up || move.zoom !== 1 || move.aboutX || move.aboutZ ? move : null;
}
