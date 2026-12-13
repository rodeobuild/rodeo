// The formats picture: two drums of file types, one for what to convert from and one for what to convert
// to. The drums turn through the converter's real pairs, and the button under them opens that pair's page.

import { animate, clamp, damp, h, reducedMotion, s } from "../lib.ts";
import { PAGE_FORMATS, PAIRS, pageFormat, pairSlug } from "../../convert/pages.ts";
import { inLanguage, say } from "../i18n/say.ts";

/** The pairs the drums turn through, in order: each one is in PAIRS, so each has a page. */
const CURATED: readonly (readonly [string, string])[] = [
  ["dwg", "pdf"],
  ["rvt", "ifc"],
  ["skp", "obj"],
  ["dwg", "vwx"],
  ["pln", "ifc"],
  ["3dm", "stl"],
  ["pdf", "dxf"],
  ["obj", "step"],
  ["ifc", "glb"],
  ["blend", "glb"],
  ["vwx", "ifc"],
  ["dxf", "svg"],
  ["step", "stl"],
  ["rvt", "pdf"],
];
const PLAYLIST = CURATED.filter(([a, b]) => PAIRS.some(([x, y]) => x === a && y === b));

/** Every format that is the source of a pair, in the order PAIRS lists them. */
const SOURCES: readonly string[] = [...new Set(PAIRS.map(([a]) => a))];

/** The formats a source converts to, in the order PAIRS lists them. */
function targetsOf(from: string): string[] {
  return PAIRS.filter(([a]) => a === from).map(([, b]) => b);
}

/** The extension a format's drum item shows, with its dot: ".dwg". */
const extOf = (id: string): string => `.${pageFormat(id)?.extensions[0] ?? id}`;
/** The name under the extension: "AutoCAD DWG". */
const longOf = (id: string): string => pageFormat(id)?.long ?? id;
/** The short name in the button's label: "DWG". */
const shortOf = (id: string): string => pageFormat(id)?.short ?? id.toUpperCase();

const STEP_S = 2.8; // seconds between pairs
const PAUSE_S = 10; // seconds autoplay waits after the visitor presses something
const PULSE_S = 0.7; // seconds the dot takes to cross from one drum to the other
const TURN_RATE = 5; // how fast a drum settles on its target (lib.ts damp)
const FADE_RATE = 8; // how fast a list fades in or out while the drum turns
const WHEEL_MIN = 14; // a drum has at least this many slots, so it always fills the front
const MARQUEE_PX_S = 28; // the tag rows' speed, in pixels per second

/** The distance between two neighbouring items, in pixels: wider on a desktop, tighter on a phone. */
const pitchPx = (): number => (typeof matchMedia === "function" && matchMedia("(max-width: 560px)").matches ? 52 : 84);

/** An angle in degrees, wrapped to -180..180. */
const wrap = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

/** One item on a drum: its face, its extension and name (which scale and fade with the angle), and whether it is at the front. */
interface Slot {
  readonly face: HTMLElement;
  readonly ext: HTMLElement;
  readonly name: HTMLElement;
  /** where the slot sits on the wheel, in degrees */
  readonly angle: number;
  front: boolean;
}

/** One list on a drum. A new list is a new wheel, so the old one can fade while the drum turns. */
interface Wheel {
  readonly el: HTMLElement;
  /** the angle between two neighbouring items, in degrees */
  readonly step: number;
  /** how many times the list is written round the wheel to fill it */
  readonly repeats: number;
  readonly slots: Slot[];
  alpha: number;
}

/** A drum: a vertical cylinder of file types, turned by its wheel. */
class Drum {
  readonly el: HTMLElement;
  private current: Wheel | null = null;
  private fading: Wheel[] = [];
  /** the wheel's turn, in degrees; the item at the front is the one whose slot is at this angle */
  private angle = 0;
  private target = 0;
  private readonly onPick: (index: number) => void;

  constructor(onPick: (index: number) => void, place: string) {
    this.onPick = onPick;
    this.el = h("div", { class: `fm-drum ${place}` });
    this.el.append(h("span", { class: "fm-tick fm-tick-l", "aria-hidden": "true" }), h("span", { class: "fm-tick fm-tick-r", "aria-hidden": "true" }));
  }

  /** Puts a new list on the drum, turning to item `index` while the old list fades out. */
  setList(ids: readonly string[], index: number): void {
    const old = this.current;
    if (old) {
      if (reducedMotion) old.el.remove();
      else this.fading.push(old);
    }
    const wheel = this.build(ids);
    wheel.alpha = old && !reducedMotion ? 0 : 1;
    this.current = wheel;
    this.el.append(wheel.el);
    this.goTo(index);
  }

  /** Turns the current list to item `index`, the short way round. */
  goTo(index: number): void {
    const wheel = this.current;
    if (!wheel) return;
    this.target = this.nearest(wheel, index);
  }

  /** Puts the drum on its target at once, for the first picture and for Reduce Motion. */
  snap(): void {
    this.angle = this.target;
    if (this.current) this.current.alpha = 1;
    for (const w of this.fading) w.el.remove();
    this.fading = [];
    this.render();
  }

  /** Moves the drum on by `dt` seconds: the turn settles, the old list fades out. */
  tick(dt: number): void {
    this.angle = reducedMotion ? this.target : damp(this.angle, this.target, TURN_RATE, dt);
    if (this.current) this.current.alpha = damp(this.current.alpha, 1, FADE_RATE, dt);
    this.fading = this.fading.filter((w) => {
      w.alpha = damp(w.alpha, 0, FADE_RATE, dt);
      if (w.alpha > 0.01) return true;
      w.el.remove();
      return false;
    });
    this.render();
  }

  /** The turn, in degrees, that brings item `index` to the front, nearest to where the drum is now. */
  private nearest(w: Wheel, index: number): number {
    const base = index * w.step;
    const cycle = 360 / w.repeats;
    return base + Math.round((this.angle - base) / cycle) * cycle;
  }

  /** Builds a wheel: each item sits on its own slot, round the cylinder, and faces out from it. */
  private build(ids: readonly string[]): Wheel {
    const n = ids.length;
    const repeats = Math.ceil(WHEEL_MIN / n);
    const count = n * repeats;
    const step = 360 / count;
    // the radius that puts neighbouring items one pitch apart along the drum's front
    const radius = pitchPx() / ((step * Math.PI) / 180);
    const el = h("div", { class: "fm-wheel", "aria-hidden": "true" });
    const slots: Slot[] = [];
    const wheel: Wheel = { el, step, repeats, slots, alpha: 1 };
    for (let k = 0; k < count; k++) {
      const id = ids[k % n] ?? "";
      const ext = h("span", { class: "fm-ext", text: extOf(id) });
      const name = h("span", { class: "fm-name", text: say(longOf(id)) });
      const face = h(
        "button",
        { type: "button", class: "fm-face", tabindex: -1, "aria-label": `${extOf(id)} ${say(longOf(id))}` },
        ext,
        name,
      );
      // the next item sits below the front, so turning to it brings it up
      const angle = -k * step;
      slots.push({ face, ext, name, angle, front: false });
      face.addEventListener("click", () => {
        if (this.current === wheel) this.onPick(k % n);
      });
      el.append(h("div", { class: "fm-slot", style: `transform: rotateX(${angle}deg) translateZ(${radius.toFixed(1)}px)` }, face));
    }
    return wheel;
  }

  /** Sets every item's size, fade and name for the turn the drum is at now. */
  private render(): void {
    const wheels = this.current ? [this.current, ...this.fading] : [...this.fading];
    for (const w of wheels) {
      w.el.style.transform = `rotateX(${this.angle}deg)`;
      for (const slot of w.slots) {
        // how far the item is from the front, in steps: 0 is straight at the visitor, 1 the next one along
        const a = wrap(slot.angle + this.angle);
        const d = Math.abs(a) / w.step;
        slot.ext.style.transform = `scale(${clamp(1 - 0.2 * d, 0.5, 1).toFixed(3)})`;
        slot.face.style.opacity = (w.alpha * clamp(1 - 0.22 * d * d)).toFixed(3);
        slot.name.style.opacity = clamp(1 - 2 * d).toFixed(3);
        const front = d < 0.5;
        if (front !== slot.front) {
          slot.front = front;
          slot.face.classList.toggle("fm-front", front);
        }
      }
    }
  }
}

/** A chevron button beside or under a drum: `up` is the previous item, otherwise the next. */
function nudge(label: string, up: boolean, onPress: () => void): HTMLButtonElement {
  const chevron = s(
    "svg",
    { viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", {
      d: up ? "M4 9.5 8 5.5l4 4" : "M4 6.5 8 10.5l4-4",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
  const button = h("button", { type: "button", class: "fm-nudge", "aria-label": label }, chevron);
  button.addEventListener("click", onPress);
  return button;
}

/** A row of tags: the list written four times over, so the row can slide by exactly one list and join up. */
function tagRow(exts: readonly string[], back: boolean): HTMLElement {
  const tracks = [0, 1, 2, 3].map(() => h("div", { class: "fm-track" }, ...exts.map((x) => h("span", { class: "fm-tag", text: `.${x}` }))));
  return h("div", { class: back ? "fm-row fm-row-back" : "fm-row" }, ...tracks);
}

/** The arrow on the button, as the hero's Open Rodeo button draws it. */
const arrow = (): SVGSVGElement =>
  s(
    "svg",
    { viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", {
      d: "M3 8h9.5M8.5 3.5 13 8l-4.5 4.5",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );

export function mount(el: HTMLElement): void {
  const card = h("div", { class: "card fm-card" });
  const stage = h("div", { class: "fm-stage" });

  // which pair is on the drums now, and the autoplay's place in the playlist
  let src = "";
  let dst = "";
  let pairIndex = 0;
  let since = 0;
  let pausedFor = 0;
  let pulse = Infinity; // seconds since the pair changed; Infinity when no dot is travelling

  const ctaText = h("span", { class: "fm-cta-text" });
  const cta = h("a", { class: "btn primary big", href: "/convert" }, ctaText, arrow());
  const dot = h("span", { class: "fm-dot", "aria-hidden": "true" });
  const connect = h("span", { class: "fm-connect", "aria-hidden": "true" });
  const mid = h(
    "div",
    { class: "fm-mid", "aria-hidden": "true" },
    connect,
    dot,
    h(
      "div",
      { class: "fm-core" },
      s(
        "svg",
        { class: "fm-mark", viewBox: "0 0 512 512", "aria-hidden": "true" },
        s("ellipse", { cx: 300, cy: 212, rx: 158, ry: 122, transform: "rotate(-12 300 212)", fill: "none", stroke: "currentColor", "stroke-width": 34 }),
        s("rect", { x: 260, y: 172, width: 80, height: 80, rx: 11, fill: "currentColor" }),
        s("path", {
          d: "M147.2 197.8C87.2 267.8 170 360 104 400S36 440 40 472",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 34,
          "stroke-linecap": "round",
        }),
        s("circle", { cx: 147.2, cy: 197.8, r: 31, fill: "currentColor" }),
      ),
    ),
  );

  /** Shows the pair a → b on the drums and on the button. */
  function show(a: string, b: string): void {
    if (a === src && b === dst) return;
    const targets = targetsOf(a);
    if (a !== src) {
      src = a;
      fromDrum.goTo(SOURCES.indexOf(a));
      toDrum.setList(targets, targets.indexOf(b));
    } else {
      toDrum.goTo(targets.indexOf(b));
    }
    dst = b;
    ctaText.textContent = say("Convert {0} to {1}", shortOf(a), shortOf(b));
    cta.setAttribute("href", inLanguage(`/convert/${pairSlug(a, b)}`));
    if (reducedMotion) {
      fromDrum.snap();
      toDrum.snap();
    } else {
      pulse = 0;
    }
  }

  const fromPick = (index: number): void => {
    const id = SOURCES[index] ?? src;
    show(id, targetsOf(id)[0] ?? dst);
  };
  const toPick = (index: number): void => {
    show(src, targetsOf(src)[index] ?? dst);
  };
  const fromStep = (dir: number): void => {
    const count = SOURCES.length;
    const id = SOURCES[(SOURCES.indexOf(src) + dir + count) % count] ?? src;
    show(id, targetsOf(id)[0] ?? dst);
  };
  const toStep = (dir: number): void => {
    const targets = targetsOf(src);
    const at = targets.indexOf(dst);
    show(src, targets[(at + dir + targets.length) % targets.length] ?? dst);
  };

  const fromDrum = new Drum(fromPick, "fm-drum-from");
  const toDrum = new Drum(toPick, "fm-drum-to");

  // grid: FROM drum | its chevrons | the middle | TO drum | its chevrons, with the labels in the row above
  stage.append(
    h("span", { class: "fm-label fm-label-from", "aria-hidden": "true", text: say("from") }),
    h("span", { class: "fm-label fm-label-to", "aria-hidden": "true", text: say("to") }),
    fromDrum.el,
    h("div", { class: "fm-chevs fm-chevs-from" }, nudge(say("Previous format to convert from"), true, () => fromStep(-1)), nudge(say("Next format to convert from"), false, () => fromStep(1))),
    mid,
    toDrum.el,
    h("div", { class: "fm-chevs fm-chevs-to" }, nudge(say("Previous format to convert to"), true, () => toStep(-1)), nudge(say("Next format to convert to"), false, () => toStep(1))),
  );

  const action = h("div", { class: "fm-action" }, cta, h("a", { class: "fm-all", href: inLanguage("/convert") }, say("All conversions")));
  card.append(stage, action);

  // any press in the picture leaves the drums where the visitor put them for a while
  const pause = (): void => {
    pausedFor = PAUSE_S;
  };
  card.addEventListener("pointerdown", pause);
  card.addEventListener("keydown", pause);

  // the readable formats, in two rows that slide in opposite directions
  const exts = PAGE_FORMATS.filter((f) => f.read).map((f) => f.extensions[0] ?? f.id);
  const half = Math.ceil(exts.length / 2);
  const rows = [tagRow(exts.slice(0, half), false), tagRow(exts.slice(half), true)];
  const marquee = h("div", { class: "fm-marquee", "aria-hidden": "true" }, ...rows);

  // each row slides by exactly one list's width, at a fixed speed: measured once the type is in
  const measureMarquee = (): void => {
    for (const row of rows) {
      const track = row.querySelector<HTMLElement>(".fm-track");
      if (!track || track.offsetWidth === 0) continue;
      row.style.setProperty("--fm-shift", `${-track.offsetWidth}px`);
      row.style.animationDuration = `${track.offsetWidth / MARQUEE_PX_S}s`;
    }
  };

  el.append(card, marquee);
  measureMarquee();
  void document.fonts?.ready.then(measureMarquee);

  // the first pair, set at once with no turn
  const [first, second] = PLAYLIST[0] ?? ["dwg", "pdf"];
  fromDrum.setList(SOURCES, SOURCES.indexOf(first));
  show(first, second);
  fromDrum.snap();
  toDrum.snap();
  pulse = Infinity;

  /** Puts the dot along the connector: it travels from the FROM drum to the TO drum. */
  const drawDot = (): void => {
    const t = clamp(pulse / PULSE_S);
    dot.style.transform = `translateX(${(t * (connect.offsetWidth - 6)).toFixed(1)}px)`;
    dot.style.opacity = pulse < PULSE_S ? Math.sin(Math.PI * t).toFixed(3) : "0";
  };

  animate(
    card,
    (_time, dt) => {
      if (!reducedMotion) {
        if (pausedFor > 0) {
          pausedFor = Math.max(0, pausedFor - dt);
        } else {
          since += dt;
          if (since >= STEP_S) {
            since = 0;
            pairIndex = (pairIndex + 1) % PLAYLIST.length;
            const next = PLAYLIST[pairIndex];
            if (next) show(next[0], next[1]);
          }
        }
        pulse += dt;
        fromDrum.tick(dt);
        toDrum.tick(dt);
      }
      drawDot();
    },
    0,
  );
}
