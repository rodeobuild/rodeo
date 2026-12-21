// What the fake model answers: pick({ asked, step, since, isWorker }) gives one step's
// { think?, titles?, say?, calls? }. A step with calls runs them in the editor and asks again.

const handles = (text) => [...new Set(text.match(/@\d+/g) ?? [])];

const HOUSE = [
  {
    kind: "walls",
    name: "Outside walls",
    path: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }],
    closed: true,
    thickness: 300,
    height: 2700,
    openings: [
      { type: "door", segment: 0, at: 2200, width: 1000, style: "panel" },
      { type: "window", segment: 0, at: 6200, width: 1800, height: 1300 },
      { type: "window", segment: 1, at: 3000, width: 1500 },
      { type: "window", segment: 2, at: 2500, width: 1800 },
      { type: "window", segment: 2, at: 6500, width: 1200 },
    ],
  },
  { kind: "floor", name: "Ground floor", outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }], top: 0, thickness: 200 },
  { kind: "walls", name: "Partition", path: [{ x: 4800, y: 150 }, { x: 4800, y: 5850 }], thickness: 100, height: 2700, openings: [{ type: "door", segment: 0, at: 2800, width: 850 }] },
];
const ROOF = [
  { kind: "roof", name: "Roof", outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }], eaves: 2700, style: "gable", pitch: 38, material: "slate" },
  { kind: "chimney", name: "Chimney", at: { x: 6800, y: 3000 }, size: [700, 500], top: 6200 },
  { kind: "lawn", name: "Lawn", outline: [{ x: -5000, y: -5000 }, { x: 14000, y: -5000 }, { x: 14000, y: 11000 }, { x: -5000, y: 11000 }] },
  { kind: "path", name: "Path", path: [{ x: 2200, y: -200 }, { x: 2200, y: -5000 }], width: 1200 },
  { kind: "tree", name: "Tree", at: { x: 11800, y: 8200 }, height: 6500, spread: 4200 },
  { kind: "tree", name: "Tree", at: { x: -2600, y: -2600 }, type: "conifer", height: 5200, spread: 2600 },
  { kind: "hedge", name: "Hedge", path: [{ x: -4600, y: 10600 }, { x: 13600, y: 10600 }], height: 1400 },
];

// an open box with one 1 mm side, a lid on it, and a pin run through the lid into the box's floor
const PARTS = [
  { kind: "part", name: "Box", add: [{ box: [0, 0, 0, 80, 50, 30] }], cut: [{ box: [1, 3, 3, 77, 47, 40] }] },
  { kind: "part", name: "Lid", add: [{ box: [0, 0, 30, 80, 50, 33] }] },
  { kind: "part", name: "Pin", add: [{ box: [36, 21, 1, 44, 29, 40] }] },
];

const scenarios = [
  {
    match: /will (it|this) print/i,
    steps: [{ titles: ["Checking it prints"], calls: [{ name: "check_3d", args: { print: true } }] }, { say: "The lid is **1 mm** thick, and the pin runs into the other two." }],
  },
  {
    match: /print|parts/i,
    steps: [
      { titles: ["Working out the box and lid", "Choosing wall thicknesses"], say: "Three parts: a box, its lid and a pin.", calls: [{ name: "build", args: { layer: "Design Layer-1", elements: PARTS } }] },
      {
        titles: ["Checking it prints and looking round it"],
        calls: [
          { name: "check_3d", args: { layerId: "Design Layer-1", print: true } },
          { name: "look_3d", args: { views: [{ preset: "iso" }, { preset: "leftRearIso" }, { preset: "lowerRightIso" }], exploded: 100 } },
        ],
      },
      { calls: [{ name: "camera", args: { preset: "iso", exploded: 0 } }] },
      { say: "One side of the box is **1 mm**, and the pin runs into its floor." },
    ],
  },
  {
    match: /house|build|model/i,
    steps: [
      {
        think: "The drawing is empty, so I can build straight on the design layer. A small house: outside walls with a door and windows, a floor, one partition; then a gable roof, a chimney and a garden round it. I'll build in two stages and look after each.",
        say: "I'll build a small house on the design layer.",
        calls: [{ name: "overview", args: {} }],
      },
      { calls: [{ name: "build", args: { layer: "Design Layer-1", elements: HOUSE } }] },
      { say: "Walls and floor are in. Now the roof and the garden.", calls: [{ name: "build", args: { layer: "Design Layer-1", elements: ROOF } }] },
      { calls: [{ name: "look_3d", args: { preset: "iso" } }] },
      { calls: [{ name: "camera", args: { orbit: 150, seconds: 3 } }] },
      {
        say: ({ since, textOf }) => {
          const ids = handles(since.map(textOf).join(" ")).slice(0, 12);
          return `Built a 9 × 6 m house with a slate roof and a garden.\n\n- The outside walls ${ids[1] ?? ""} are 300 mm, with a front door and five windows\n- The partition ${ids[3] ?? ""} splits it into two rooms\n- The roof ${ids[5] ?? ""} is a 38° gable with a chimney ${ids[6] ?? ""}\n\n| Part | Size |\n| --- | --- |\n| Footprint | 9,000 × 6,000 mm |\n| Storey height | 2,700 mm |\n\nWant a porch over the door next?`;
        },
      },
    ],
  },
  {
    match: /raise|taller|higher|which|pick/i,
    steps: [
      { think: "They haven't said which walls, and nothing is selected. I'll ask them to point.", calls: [{ name: "pick", args: { ask: "Select the walls to raise" } }] },
      {
        say: ({ since, textOf }) => {
          const got = since.map(textOf).join(" ");
          const ids = handles(got);
          if (/skipped/.test(got)) return "No walls chosen, so I've left the drawing as it is.";
          return `Got ${ids.length === 1 ? "it" : `all ${ids.length}`}: ${ids.slice(0, 5).join(" ")}. Tell me how high and I'll raise ${ids.length === 1 ? "it" : "them"}.`;
        },
      },
    ],
  },
  {
    match: /where|place|click/i,
    steps: [
      { calls: [{ name: "pick", args: { ask: "Click where the tree goes", kind: "point" } }] },
      { say: ({ since, textOf }) => `That spot is ${(since.map(textOf).join(" ").match(/\{"point".*?\}\}/) ?? ["unknown"])[0]}.` },
    ],
  },
  {
    match: /tour|look around|camera|orbit|fly|show me/i,
    steps: [
      { think: "They want to see the model from a few places. I'll move the camera rather than take pictures.", say: "Taking you round the model.", calls: [{ name: "camera", args: { preset: "iso" } }] },
      { calls: [{ name: "camera", args: { orbit: 120, seconds: 2.4 } }] },
      { calls: [{ name: "camera", args: { preset: "top" } }] },
      { calls: [{ name: "camera", args: { eye: [16000, -9000, 5200], target: [4500, 3000, 1400], lens: 40 } }] },
      { say: "That's the model from the front right, round the back, from above, and from eye level on the street side." },
    ],
  },
  {
    match: /this|these|selected|selection|it\b/i,
    steps: [
      {
        think: "The Now note lists what is selected, so I can answer about those objects directly.",
        say: ({ asked }) => {
          const ids = handles(asked.split("## Now")[1] ?? "");
          if (!ids.length) return "Nothing is selected. Select the objects you mean and ask again.";
          return `You have ${ids.length} object${ids.length === 1 ? "" : "s"} selected: ${ids.slice(0, 6).join(", ")}.\n\n${ids[0]} is the one I'd start with: it sets the height for the rest.`;
        },
      },
    ],
  },
  {
    match: /fail|error/i,
    steps: [
      { say: "Trying something that won't work.", calls: [{ name: "edit", args: { method: "noSuchMethod", args: [] } }] },
      { say: "That edit failed, so I stopped." },
    ],
  },
  {
    match: /team|delegate|survey/i,
    steps: [
      {
        say: "I'll split this between two subagents.",
        calls: [{ name: "delegate", args: { tasks: [{ title: "Survey the layers", instructions: "List the layers." }, { title: "Check the classes", instructions: "List the classes." }] } }],
      },
      { say: "Both reports are in: **2 layers**, **1 class**, nothing out of place." },
    ],
  },
];

const WORKER = [
  { think: "One read is enough.", calls: [{ name: "overview", args: {} }] },
  { say: "Read the drawing: nothing unusual." },
];

const DEFAULT = [
  {
    think: "A general question about the drawing. I should read the overview first, then answer briefly.\n\nThe overview gives layers, classes and the editor's state in one call.",
    calls: [{ name: "overview", args: {} }],
  },
  {
    say: "This is a **blank drawing** in millimetres.\n\n- One design layer, *Design Layer-1*, at 1:50\n- One class, `None`\n- Nothing drawn yet\n\nTell me what you'd like to build and I'll start on it.",
  },
];

export function pick({ asked, step, since, isWorker, textOf }) {
  const question = asked.split("## Now")[0];
  const steps = isWorker ? WORKER : (scenarios.find((s) => s.match.test(question))?.steps ?? DEFAULT);
  const s = steps[Math.min(step, steps.length - 1)];
  const say = typeof s.say === "function" ? s.say({ asked, since, textOf }) : s.say;
  return { ...s, say, calls: step < steps.length ? s.calls : undefined };
}
