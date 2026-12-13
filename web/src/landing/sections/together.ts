// The "together" picture: a house plan that two people and an agent draw on at once, on one 16 s loop.
// Lines are SVG so they stretch with the drawing; names, labels and pointers are HTML at fixed pixel
// sizes so they stay crisp at every width. One frame function drives every piece from one timeline.
import { animate, clamp, easeInOut, easeOut, h, ramp, s } from "../lib.ts";
import { say } from "../i18n/say.ts";

const LOOP = 16; // seconds for one loop
const STILL = 12.8; // Reduce Motion: the finished scene
const FADE = 15.2; // from here the scene fades back to its start over the last 0.8 s
const W = 800; // the drawing's width in units; its height is 520
const DECK_W = 500; // the deck's width once the east wall is out
const DECK_D = 96; // the deck's depth
const DECK_LEN = 2 * (DECK_W + DECK_D); // the deck's outline
const CMD = "npx -y @rodeo.build/cli mcp";
const PERSON = "Add a deck on the south side, 3 m deep.";
const TAGS = ["Claude", "ChatGPT", "Cursor", "Claude Code", "Any MCP agent"];

type Key = readonly [number, number, number]; // time, x, y in drawing units
type Styled = HTMLElement | SVGElement;

// the house, in drawing units: outer walls L..R by T..B, the east wall moves out by 60 when Ada drags it
const L = 150;
const R = 590;
const T = 112;
const B = 352;
const DIM_Y = 64;

// the agent's steps: when each starts and ends, and the value it measures
const STEPS: readonly { name: string; start: number; end: number; value?: string }[] = [
  { name: "measure south wall", start: 4.2, end: 7.6, value: "9.6 m" },
  { name: "draw deck 9.6 × 3.0", start: 7.6, end: 10.4 },
  { name: "add steps", start: 10.4, end: 11.6 },
];

// where each pointer is in time; after its last point it rests there (and drifts a little)
const ADA: readonly Key[] = [
  [0, 640, 140],
  [1.6, 590, 232],
  [2.0, 590, 232],
  [4.6, 650, 232],
  [6.2, 650, 232],
];
const KENJI: readonly Key[] = [
  [0, 100, 420],
  [2.2, 480, 280],
  [3.0, 480, 280],
  [5.2, 550, 320],
  [6.0, 550, 320],
];
const NOOR: readonly Key[] = [
  [0, 60, 300],
  [0.8, 60, 300],
  [2.6, 384, 196],
  [3.4, 384, 196],
];
const AGENT: readonly Key[] = [
  [5.0, 740, 404],
  [5.7, 650, 404],
  [7.8, 150, 404],
  [8.1, 150, 352],
  [10.2, 150, 352],
  [10.9, 420, 430],
];

/** Where a pointer is at time `u`: it eases from one timed point to the next, and rests after the last. */
function track(u: number, keys: readonly Key[]): [number, number] {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return [0, 0];
  if (u <= first[0]) return [first[1], first[2]];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (!a || !b) break;
    if (u <= b[0]) {
      const k = easeInOut((u - a[0]) / (b[0] - a[0]));
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
  }
  return [last[1], last[2]];
}

/** A point on the deck's outline, `p` of the way round from its top-left corner, clockwise. */
function outline(p: number): [number, number] {
  let d = clamp(p) * DECK_LEN;
  if (d <= DECK_W) return [L + d, B];
  d -= DECK_W;
  if (d <= DECK_D) return [L + DECK_W, B + d];
  d -= DECK_D;
  if (d <= DECK_W) return [L + DECK_W - d, B + DECK_D];
  return [L, B + DECK_D - (d - DECK_W)];
}

/** Thousands in mm as the drawing writes them: 9600 becomes "9 600". */
const fmt = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Moves an HTML piece of the drawing to a point, in drawing units; cqw keeps it in step with the drawing's width. */
function place(el: HTMLElement, x: number, y: number, tail = ""): void {
  el.style.transform = `translate(${((x / W) * 100).toFixed(3)}cqw, ${((y / W) * 100).toFixed(3)}cqw)${tail}`;
}

const setOp = (el: Styled, v: number): void => {
  el.style.opacity = v.toFixed(3);
};

/** A pointer: an arrow with its name on a flag. `cls` sets its colour. */
function cursor(cls: string, name: string): HTMLElement {
  return h(
    "div",
    { class: `tg-cur ${cls}`, "aria-hidden": "true" },
    s("svg", { class: "tg-arrow", viewBox: "0 0 14 18" }, s("path", { d: "M1 1 V14.6 L4.6 11.2 L7.1 16.9 L9.6 15.8 L7.1 10.3 H12.2 Z" })),
    h("span", { class: "tg-flag", text: name }),
  );
}

export function mount(el: HTMLElement): void {
  // ---- the house: double-line walls, two doors with their swings, three windows
  // outer walls at L/R/T/B, inner at 10 units in; the interior V wall at x 340, the H wall at y 232
  const walls = s("path", {
    class: "tg-wall",
    d: [
      `M${L} ${T} H200 M260 ${T} H430 M490 ${T} H${R}`, // top, with two windows
      `M160 122 H200 M260 122 H430 M490 122 H580`, // top, inner
      `M${L} ${T} V${B} M160 122 V342`, // west
      `M${L} ${B} H${R} M160 342 H580`, // south
      "M335 122 V282 M335 322 V342 M345 122 V282 M345 322 V342", // interior V, with its door
      "M345 227 H430 M470 227 H580 M345 237 H430 M470 237 H580", // interior H, with its door
    ].join(" "),
  });
  const doors = s("path", { class: "tg-wall", d: "M340 322 A40 40 0 0 1 300 282 M340 282 H300 M470 232 A40 40 0 0 1 430 272 M430 232 V272" });
  const windowsN = [
    s("rect", { class: "tg-wall", x: 200, y: T, width: 60, height: 10 }),
    s("rect", { class: "tg-wall", x: 430, y: T, width: 60, height: 10 }),
    s("path", { class: "tg-wall", d: "M200 117 H260 M430 117 H490" }),
  ];

  // the east side moves with Ada's drag; the walls that run into it stretch
  const extOuter = s("g", { transform: `translate(${R} 0) scale(0 1)` }, s("path", { class: "tg-wall", d: `M0 ${T} H60 M0 ${B} H60` }));
  const extInner = s("g", { transform: `translate(${R - 10} 0) scale(0 1)` }, s("path", { class: "tg-wall", d: "M0 122 H60 M0 342 H60 M0 227 H60 M0 237 H60" }));
  const selG = s(
    "g",
    { class: "tg-selg" },
    s("path", { class: "tg-sel", d: `M${R} ${T} V${B}` }),
    s("rect", { class: "tg-handle", x: R - 3.5, y: 146.5, width: 7, height: 7 }),
    s("rect", { class: "tg-handle", x: R - 3.5, y: 296.5, width: 7, height: 7 }),
  );
  const east = s(
    "g",
    { class: "tg-east" },
    selG,
    s("path", { class: "tg-wall", d: `M${R} ${T} V170 M${R} 220 V${B} M580 122 V170 M580 220 V342` }),
    s("rect", { class: "tg-wall", x: 580, y: 170, width: 10, height: 50 }),
    s("path", { class: "tg-wall", d: "M585 170 V220" }),
    s("path", { class: "tg-dim", d: `M${R} ${DIM_Y + 6} V106 M${R - 4} ${DIM_Y + 4} L${R + 4} ${DIM_Y - 4}` }),
  );

  // ---- the dimension line across the top; its label sits on the line, masking it behind
  const dimBase = s("path", { class: "tg-dim", d: `M${L} ${DIM_Y} H${R} M${L - 4} ${DIM_Y + 4} L${L + 4} ${DIM_Y - 4} M${L} ${DIM_Y + 6} V${T - 6}` });
  const dimExt = s("g", { transform: `translate(${R} 0) scale(0 1)` }, s("path", { class: "tg-dim", d: `M0 ${DIM_Y} H60` }));

  // ---- the agent's deck: outline, fill, thin boards left to right, two steps at the front edge
  const deckFill = s("rect", { class: "tg-deckfill", x: L, y: B, width: DECK_W, height: DECK_D });
  const deckLine = s("path", { class: "tg-deckline", pathLength: 1, d: `M${L} ${B} H${L + DECK_W} V${B + DECK_D} H${L} Z` });
  const boards: SVGPathElement[] = [];
  for (let i = 1; i < 20; i++) {
    const x = (L + (DECK_W * i) / 20).toFixed(2);
    boards.push(s("path", { class: "tg-board", d: `M${x} ${B} V${B + DECK_D}` }));
  }
  const step1 = s("rect", { class: "tg-stepblk", x: 330, y: B + DECK_D, width: 140, height: 10 });
  const step2 = s("rect", { class: "tg-stepblk", x: 330, y: B + DECK_D + 10, width: 140, height: 10 });
  const deckG = s("g", { class: "tg-deck" }, deckFill, deckLine, ...boards, step1, step2);

  // the agent's temporary dimension, flashed under the south wall while it walks along it
  const tempDim = s("path", { class: "tg-dim", d: `M${L} 372 H${L + DECK_W} M${L} 366 V378 M${L + DECK_W} 366 V378` });

  // Kenji's table, drawn from its corner to his pointer
  const table = s("rect", { class: "tg-table", x: 480, y: 280, width: 0, height: 0 });

  const svg = s(
    "svg",
    { class: "tg-svg", viewBox: `0 0 ${W} 520`, preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true" },
    deckG,
    table,
    walls,
    doors,
    ...windowsN,
    extOuter,
    extInner,
    east,
    dimBase,
    dimExt,
    tempDim,
  );

  // ---- HTML pieces on top: the pointers, the pin and its bubble, the dimension labels
  const adaEl = cursor("tg-ada", "Ada");
  const kenjiEl = cursor("tg-kenji", "Kenji");
  const noorEl = cursor("tg-noor", "Noor");
  const agentEl = cursor("tg-agent", "Agent");
  const bubble = h("span", { class: "tg-bubble", text: say("Wider door?") });
  const pin = h("div", { class: "tg-pin", "aria-hidden": "true" }, bubble);
  const dimLabel = h("div", { class: "tg-dimlabel", text: "8 400" });
  const tempLabel = h("div", { class: "tg-dimlabel tg-temp", text: "9 600" });
  const over = h("div", { class: "tg-over", "aria-hidden": "true" }, adaEl, kenjiEl, noorEl, agentEl, pin, dimLabel, tempLabel);
  place(tempLabel, L + DECK_W / 2, 372, " translate(-50%, -50%)");

  const draw = h("div", { class: "tg-draw" }, svg, over);

  // ---- the agent's chat: the person's line, the steps, the reply; the input is decorative
  const personText = say(PERSON);
  const sayLine = h("p", { class: "tg-say" });
  const rows = STEPS.map((st) => {
    const spin = h("span", { class: "tg-spin" });
    const tick = s(
      "svg",
      { class: "tg-tick", viewBox: "0 0 14 14" },
      s("path", { d: "M2.8 7.4 5.6 10.2 11.2 4.2", fill: "none", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    );
    const row = h(
      "div",
      { class: "tg-step" },
      h("span", { class: "tg-mark" }, spin, tick),
      h("span", { class: "tg-name", text: say(st.name) }),
      h("span", { class: "tg-val", text: say(st.value ?? "") }),
    );
    return { row, spin, start: st.start, end: st.end };
  });
  const reply = h("p", { class: "tg-reply", text: say("Done. Deck and two steps added.") });
  const thread = h("div", { class: "tg-thread" }, sayLine, ...rows.map((r) => r.row), reply);
  const sparkIcon = s(
    "svg",
    { viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: "M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z", fill: "currentColor" }),
  );
  const panel = h(
    "div",
    { class: "tg-panel" },
    h("div", { class: "tg-head" }, sparkIcon, h("span", { text: "Agent" })),
    h("div", { class: "tg-chat" }, thread),
    h("div", { class: "tg-input", "aria-hidden": "true", text: say("Ask for a change") }),
  );

  // ---- under the card: who it works with, and the command that starts it
  const card = h("div", { class: "card tg-card" }, draw, panel);
  const tags = h("div", { class: "tg-tags" }, ...TAGS.map((t) => h("span", { class: "tg-tag", text: say(t) })));
  const copyBtn = h(
    "button",
    { type: "button", class: "tg-copy", "aria-label": say("Copy the command") },
    s(
      "svg",
      { class: "tg-copy-icon", viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("rect", { x: 5.5, y: 5.5, width: 8, height: 8, rx: 2, fill: "none", stroke: "currentColor", "stroke-width": 1.5 }),
      s("path", { d: "M3.5 10.5V4A1.5 1.5 0 0 1 5 2.5H11.5", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round" }),
    ),
    s(
      "svg",
      { class: "tg-ok-icon", viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", { d: "M3.5 8.6 6.6 11.6 12.5 4.8", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    ),
  );
  copyBtn.addEventListener("click", () => {
    const done = (): void => {
      copyBtn.classList.add("tg-done");
      window.setTimeout(() => copyBtn.classList.remove("tg-done"), 1500);
    };
    try {
      void navigator.clipboard.writeText(CMD).then(done, () => undefined);
    } catch {
      // no clipboard here: the command is on screen to copy by hand
    }
  });
  const cmd = h("div", { class: "tg-cmd" }, h("code", { class: "tg-code", text: CMD }), copyBtn);
  el.append(card, tags, cmd);

  // ---- one frame: the state of every piece at time `time`
  const frame = (time: number): void => {
    const u = time % LOOP;
    const f = 1 - easeInOut(ramp(u, FADE, LOOP)); // the scene's fade back to its start
    // a slow drift for resting pointers, so the scene feels live
    const drift = (phase: number): [number, number] => [2.5 * Math.sin(time * 0.8 + phase), 2 * Math.cos(time * 0.6 + phase)];
    const arrive = ramp(u, 0, 0.4) * f; // pointers are there from the start and leave only at the reset

    // Ada drags the east wall out by 60 units; the walls running into it, its handles and the dimension follow
    const grow = easeInOut(ramp(u, 2.0, 4.6)) * f;
    const dx = 60 * grow;
    extOuter.setAttribute("transform", `translate(${R} 0) scale(${grow.toFixed(4)} 1)`);
    extInner.setAttribute("transform", `translate(${R - 10} 0) scale(${grow.toFixed(4)} 1)`);
    dimExt.setAttribute("transform", `translate(${R} 0) scale(${grow.toFixed(4)} 1)`);
    east.setAttribute("transform", `translate(${dx.toFixed(3)} 0)`);
    setOp(selG, ramp(u, 1.6, 2.0) * (1 - ramp(u, 6.2, 6.6)) * f);
    const count = fmt(Math.round(8400 + 1200 * grow));
    if (dimLabel.textContent !== count) dimLabel.textContent = count;
    place(dimLabel, (L + R) / 2 + dx / 2, DIM_Y, " translate(-50%, -50%)");
    const [ax, ay] = track(u, ADA);
    const [adx, ady] = drift(0);
    place(adaEl, ax + adx, ay + ady);
    setOp(adaEl, arrive);

    // Kenji draws a table from its corner; the outline is his colour while he draws, then the wall colour
    const [kx, ky] = track(u, KENJI);
    const [kdx, kdy] = drift(2);
    place(kenjiEl, kx + kdx, ky + kdy);
    setOp(kenjiEl, arrive);
    const [tx, ty] = track(Math.min(u, 5.2), KENJI);
    table.setAttribute("x", String(Math.min(480, tx)));
    table.setAttribute("y", String(Math.min(280, ty)));
    table.setAttribute("width", String(Math.abs(tx - 480)));
    table.setAttribute("height", String(Math.abs(ty - 280)));
    setOp(table, ramp(u, 2.9, 3.1) * f);
    table.classList.toggle("tg-draft", u >= 3.0 && u < 5.4);

    // Noor drops a pin outside the door swing, and its bubble grows out above and to the right
    const [nx, ny] = track(u, NOOR);
    const [ndx, ndy] = drift(4);
    place(noorEl, nx + ndx, ny + ndy);
    setOp(noorEl, arrive);
    const pinScale = easeOut(ramp(u, 3.0, 3.35));
    place(pin, 358, 206,` translate(-50%, -50%) scale(${pinScale.toFixed(3)})`);
    setOp(pin, ramp(u, 3.0, 3.1) * f);
    const bubbleScale = easeOut(ramp(u, 3.4, 4.2));
    bubble.style.transform = `scale(${bubbleScale.toFixed(3)})`;
    setOp(bubble, bubbleScale);

    // the agent walks the south wall, draws the deck round its outline, fills it, boards it, then adds the steps
    const drawing = u >= 8.2 && u <= 10.2;
    const [gx, gy] = drawing ? outline(easeInOut(ramp(u, 8.2, 10.2))) : track(u, AGENT);
    const [gdx, gdy] = drift(6);
    place(agentEl, gx + (drawing ? 0 : gdx), gy + (drawing ? 0 : gdy));
    setOp(agentEl, arrive);
    const flash = ramp(u, 6.0, 6.4) * (1 - ramp(u, 7.6, 8.0));
    setOp(tempDim, flash);
    setOp(tempLabel, flash);
    const p = easeInOut(ramp(u, 8.2, 10.2));
    deckLine.setAttribute("stroke-dashoffset", (1 - p).toFixed(4));
    setOp(deckFill, p);
    deckG.style.opacity = f.toFixed(3);
    boards.forEach((b, i) => {
      const start = 10.1 + (i * 1.1) / boards.length;
      setOp(b, ramp(u, start, start + 0.25));
    });
    setOp(step1, ramp(u, 10.9, 11.2));
    setOp(step2, ramp(u, 11.1, 11.4));

    // the chat: the person types, the steps run in turn, the reply lands
    const typed = personText.slice(0, Math.floor(ramp(u, 2.0, 3.8) * personText.length));
    if (sayLine.textContent !== typed) sayLine.textContent = typed;
    setOp(sayLine, ramp(u, 1.9, 2.1));
    for (const r of rows) {
      setOp(r.row, ramp(u, r.start, r.start + 0.25));
      r.row.classList.toggle("is-done", u >= r.end);
      r.spin.style.transform = `rotate(${((u * 480) % 360).toFixed(1)}deg)`;
    }
    setOp(reply, ramp(u, 11.8, 12.2));
    setOp(thread, f);
  };

  frame(0);
  animate(el, frame, STILL);
}
