// The building materials a part can be made of: a name, the colour it is shaded and filled with, and
// what family it belongs to. A kind's "material" setting is a popup of these names; the name is what
// the drawing keeps, so schedules read "Oak" or "Aluminium" as they stand. Pure data.

export interface Material {
  /** the name kept in the drawing and shown everywhere: never changed once shipped */
  readonly label: string;
  /** #rrggbb */
  readonly color: string;
  readonly group: "Masonry" | "Concrete" | "Timber" | "Metal" | "Glass" | "Roofing" | "Finishes" | "Insulation" | "Ground";
  /** 0 to 1; 1 when left out */
  readonly opacity?: number;
  /** a LIBRARY id (render/library.data.ts) whose photo the material shows in the drawing, when there is one */
  readonly texture?: string;
  /** how wide one repeat of that photo is in the model, mm (1500 when left out) */
  readonly textureSize?: number;
}

export const MATERIALS: readonly Material[] = [
  { label: "Brick Red", color: "#a4553f", group: "Masonry", texture: "red_brick", textureSize: 2000 },
  { label: "Brick Buff", color: "#c9a877", group: "Masonry", texture: "yellow_brick", textureSize: 2000 },
  { label: "Brick Grey", color: "#8b8782", group: "Masonry", texture: "dark_brick_wall", textureSize: 2000 },
  { label: "Blockwork", color: "#a9a6a0", group: "Masonry" },
  { label: "Stone", color: "#b5ab98", group: "Masonry", texture: "rustic_stone_wall_02", textureSize: 1500 },
  { label: "Sandstone", color: "#d2b98b", group: "Masonry", texture: "sandstone_blocks_05", textureSize: 1500 },
  { label: "Render White", color: "#f1efe8", group: "Masonry", texture: "white_stucco", textureSize: 2000 },
  { label: "Render Grey", color: "#c9c8c3", group: "Masonry" },
  { label: "Concrete", color: "#b9b9b4", group: "Concrete", texture: "concrete_wall_008", textureSize: 2000 },
  { label: "Concrete Polished", color: "#a3a5a6", group: "Concrete", texture: "concrete_floor_worn_001", textureSize: 2000 },
  { label: "Screed", color: "#c9c6bd", group: "Concrete" },
  { label: "Oak", color: "#b98b56", group: "Timber", texture: "oak_veneer_01", textureSize: 1000 },
  { label: "Pine", color: "#dcb983", group: "Timber" },
  { label: "Walnut", color: "#6e4a2f", group: "Timber" },
  { label: "Cedar Cladding", color: "#a8693d", group: "Timber", texture: "weathered_brown_planks", textureSize: 1500 },
  { label: "Softwood Framing", color: "#e2c794", group: "Timber" },
  { label: "Plywood", color: "#d8b785", group: "Timber" },
  { label: "Painted Timber White", color: "#f4f3ee", group: "Timber" },
  { label: "Painted Timber Black", color: "#2a2b2d", group: "Timber" },
  { label: "Steel", color: "#8d9399", group: "Metal" },
  { label: "Stainless Steel", color: "#c4c8cc", group: "Metal" },
  { label: "Aluminium", color: "#b8bcc0", group: "Metal" },
  { label: "Aluminium Black", color: "#2b2d30", group: "Metal" },
  { label: "Aluminium White", color: "#eeeeec", group: "Metal" },
  { label: "Brass", color: "#b8975a", group: "Metal" },
  { label: "Zinc", color: "#8a9096", group: "Metal" },
  { label: "Copper", color: "#b9744e", group: "Metal" },
  { label: "Glass", color: "#cfe6f2", group: "Glass", opacity: 0.3 },
  { label: "Glass Frosted", color: "#e6eff2", group: "Glass", opacity: 0.6 },
  { label: "Slate", color: "#4b5560", group: "Roofing", texture: "roof_slates_03", textureSize: 1000 },
  { label: "Clay Tile", color: "#b5593c", group: "Roofing", texture: "clay_roof_tiles_02", textureSize: 1000 },
  { label: "Concrete Tile", color: "#7d7a75", group: "Roofing" },
  { label: "Standing Seam Metal", color: "#6f7880", group: "Roofing", texture: "corrugated_iron", textureSize: 1500 },
  { label: "Shingle", color: "#6b6258", group: "Roofing" },
  { label: "Thatch", color: "#b89b5e", group: "Roofing" },
  { label: "Roof Membrane", color: "#5a5d60", group: "Roofing" },
  { label: "Green Roof", color: "#7f9a5b", group: "Roofing" },
  { label: "Plaster", color: "#efece4", group: "Finishes", texture: "white_plaster_02", textureSize: 2000 },
  { label: "Plasterboard", color: "#e9e6df", group: "Finishes" },
  { label: "Paint White", color: "#f7f6f2", group: "Finishes" },
  { label: "Ceramic Tile White", color: "#f0f0ee", group: "Finishes", texture: "long_white_tiles", textureSize: 1000 },
  { label: "Terracotta Tile", color: "#c47a52", group: "Finishes" },
  { label: "Carpet Grey", color: "#8f8a80", group: "Finishes" },
  { label: "Vinyl", color: "#c8c2b4", group: "Finishes" },
  { label: "uPVC White", color: "#f5f5f3", group: "Finishes" },
  { label: "Composite", color: "#5c5f63", group: "Finishes" },
  { label: "Mineral Wool", color: "#f0d98a", group: "Insulation" },
  { label: "Rigid Insulation", color: "#f3e3b0", group: "Insulation" },
  { label: "Air Gap", color: "#eef3f6", group: "Insulation", opacity: 0.15 },
  { label: "Damp-Proof Membrane", color: "#2f3540", group: "Insulation" },
  { label: "Asphalt", color: "#4a4b4d", group: "Ground", texture: "asphalt_02", textureSize: 2000 },
  { label: "Gravel", color: "#b3ada2", group: "Ground", texture: "gravel_floor_02", textureSize: 1000 },
  { label: "Paving", color: "#c2bdb2", group: "Ground", texture: "concrete_pavers", textureSize: 1000 },
  { label: "Grass", color: "#86a45a", group: "Ground", texture: "leafy_grass", textureSize: 2000 },
  { label: "Earth", color: "#8a6a4a", group: "Ground" },
];

const byLabel = new Map(MATERIALS.map((m) => [m.label.toLowerCase(), m]));

/** The material named `label` (any case); Concrete's look under the name given when there is none of that name. */
export function materialOf(label: string): Material {
  return byLabel.get(String(label).trim().toLowerCase()) ?? { label: String(label), color: "#b9b9b4", group: "Concrete" };
}

/** A popup's choices: every material, or those of `groups`, in the table's order. */
export function materialChoices(...groups: Material["group"][]): { value: string; label: string }[] {
  return MATERIALS.filter((m) => !groups.length || groups.includes(m.group)).map((m) => ({ value: m.label, label: m.label }));
}
