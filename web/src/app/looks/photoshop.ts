// View › Work Like › Photoshop: Adobe Photoshop 2027 for Windows, laid out as its Essentials workspace
// in the dark theme. A dark window with the menu bar across the top and the options bar under it, a
// two-column toolbox down the left (its groups as Photoshop's default toolbar sorts them, the "…" button
// that opens All Tools, and the foreground and background squares at its foot), the Color, Properties
// and Layers palettes docked right, the picture on a grey pasteboard, and the document's foot with its
// zoom box, document sizes and the tool's hint. Every button, key and menu row runs one of Rodeo's own
// tools or menu commands, and the icons are Rodeo's own line icons, with those for the tools that have
// none drawn here. Nothing is copied from Adobe: only its English names for things.

import "./photoshop.css";
import type { ToolId } from "../state.ts";
import type { Command, LookButton, LookSpec } from "./types.ts";
import { commandChecked, lookIcon, runCommand } from "./commands.ts";
import { copiesPixels, copyPixels, dropPixelClip, hasPixelClip, pastePixels } from "../raster/clipboard.ts";
import { defaultColors, swapColors } from "../raster/colors.ts";
import { targetImage } from "../raster/pixels.ts";
import { pixelSelection } from "../raster/selection.ts";

/** A tool as a command, in a mode when it names one. */
const tool = (id: ToolId, mode?: string): Command => (mode === undefined ? { tool: id } : { tool: id, mode });
/** A menu command by its path as Rodeo builds its menus. */
const m = (path: string): Command => ({ menu: path });

/**
 * A key that works on pixels while `onPixels()` holds (a picture is the target, or part of it is
 * selected), as Photoshop's do, and runs Rodeo's own command on objects otherwise.
 */
const either = (onPixels: () => boolean, pixels: () => unknown, objects: string, before?: () => void): Command => ({
  run: () => {
    if (onPixels()) {
      void pixels();
      return;
    }
    // objects copied: Paste pastes them, not pixels copied earlier
    before?.();
    runCommand(m(objects));
  },
});

/** Shift with a tool's letter: the next tool behind the same toolbox button (Shift+M from the Rectangular to the Elliptical Marquee). */
const cycle = (face: LookButton): Command => ({
  run: () => {
    const all = [face, ...(face.more ?? [])];
    const at = all.findIndex((b) => commandChecked(b.do));
    runCommand(all[(at + 1) % all.length].do);
  },
});

/** A toolbox button: its name, what it runs, the key its tooltip shows, its flyout and its own icon. */
const btn = (label: string, use: Command, keys?: string, more?: readonly LookButton[], icon?: string): LookButton => ({
  label,
  do: use,
  ...(keys ? { keys } : {}),
  ...(more ? { more } : {}),
  ...(icon ? { icon } : {}),
});

// Icons drawn for the tools that have no fitting Rodeo icon, in Rodeo's line style (24-unit grid).
const MARQUEE_ICON = lookIcon('<rect x="4" y="5" width="16" height="14" stroke-dasharray="2.5 2"/>');
const ELLIPSE_MARQUEE_ICON = lookIcon('<ellipse cx="12" cy="12" rx="8" ry="6.5" stroke-dasharray="2.5 2"/>');
const ROW_MARQUEE_ICON = lookIcon('<rect x="3" y="10.5" width="18" height="3" stroke-dasharray="2 1.5"/>');
const COLUMN_MARQUEE_ICON = lookIcon('<rect x="10.5" y="3" width="3" height="18" stroke-dasharray="2 1.5"/>');
const LASSO_ICON = lookIcon('<path d="M8.5 16.5c-3.6-.9-5.2-3.4-3.8-5.8 1.6-2.7 6.4-4.3 10.5-3.1 3.8 1.1 4.5 4.5 2.4 6.7-1.9 2-6 1.9-7.2.4"/><path d="M9.5 16.5c.2 2 .4 3.4-.6 4.7"/>');
const POLY_LASSO_ICON = lookIcon('<path d="M5 9.5 12 4l7 5.5-2.5 8.5h-9z"/><path d="M9.5 18l-2 2.5"/>');
const MAGNETIC_LASSO_ICON = lookIcon('<path d="M4 19c0-7 3-13 8-13s8 6 8 10"/><path d="M4 19c1.5 1 3 1 4-.5"/><circle cx="9" cy="6.5" r="1.1" fill="currentColor"/><circle cx="19" cy="16" r="1.1" fill="currentColor"/>');
const OBJECT_SELECT_ICON = lookIcon('<rect x="3.5" y="3.5" width="9" height="9" stroke-dasharray="2 1.5"/><path d="M13 12.5l6.5 2.5-2.6 1.1 2.1 3.4-1.6 1-2.1-3.4-1.9 2z" fill="currentColor"/>');
const QUICK_SELECT_ICON = lookIcon('<circle cx="9.5" cy="9.5" r="5.5" stroke-dasharray="2 2"/><path d="M14 14l6 6"/>');
const WAND_ICON = lookIcon('<path d="M4.5 19.5 13.5 10.5"/><path d="M16 3.5v3.5M14.2 5.25h3.6M19.5 10v2.5M18.25 11.25h2.5"/>');
const CROP_ICON = lookIcon('<path d="M6.5 2.5V18h15"/><path d="M2.5 6.5H17V21"/>');
const EYEDROPPER_ICON = lookIcon('<path d="M14.5 6.5l3 3"/><path d="M12.5 8.5l-7.2 7.2-.6 3.6 3.6-.6 7.2-7.2"/><path d="M16.5 4.5a2.1 2.1 0 013 3l-1.5 1.5-3-3z"/>');
const HEAL_ICON = lookIcon('<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M9.2 14.8l5.6-5.6"/>');
const PATCH_ICON = lookIcon('<path d="M6 9c0-3 3-4.5 6-4.5S18 6 18 9s1.5 5 0 7.5S13 20 12 18.5s-4 1-6-2S6 12 6 9z" stroke-dasharray="2 2"/>');
const REDEYE_ICON = lookIcon('<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>');
const STAMP_ICON = lookIcon('<circle cx="12" cy="7" r="2.5"/><path d="M12 9.5V14"/><path d="M7 14h10v3H7z"/><path d="M5 20.5h14"/>');
const PATTERN_STAMP_ICON = lookIcon('<circle cx="12" cy="7" r="2.5"/><path d="M12 9.5V14"/><path d="M7 14h10v3H7z"/><path d="M5 20.5h14" stroke-dasharray="1.5 2"/>');
const HISTORY_BRUSH_ICON = lookIcon('<path d="M14 5l5 5-7 7-5-5z"/><path d="M4.5 12.5a8 8 0 1 0 2.2-5.2"/><path d="M3.5 4.5v3.5H7"/>');
const ART_HISTORY_ICON = lookIcon('<path d="M14 5l5 5-7 7-5-5z"/><path d="M4.5 12.5a8 8 0 1 0 2.2-5.2" stroke-dasharray="2 2"/><path d="M3.5 4.5v3.5H7"/>');
const ERASER_ICON = lookIcon('<path d="M4 15.5l7.5-7.5 6 6-5 5H7.5z"/><path d="M11.5 8.5l6 6M4 20.5h16"/>');
const BG_ERASER_ICON = lookIcon('<path d="M4 15.5l7.5-7.5 6 6-5 5H7.5z"/><circle cx="18" cy="6" r="2.5" stroke-dasharray="2 1.5"/>');
const MAGIC_ERASER_ICON = lookIcon('<path d="M4 15.5l7.5-7.5 6 6-5 5H7.5z"/><path d="M19 2.5v3M17.5 4h3"/>');
const GRADIENT_ICON = lookIcon('<rect x="3.5" y="5.5" width="17" height="13" rx="1"/><path d="M7 15.5l10-7" stroke-dasharray="1.5 1.5"/>');
const BUCKET_ICON = lookIcon('<path d="M5 10l6-6 6 6-6 6z"/><path d="M5 10h12"/><path d="M19 15.5c0 1.2-.9 2-2 2s-2-.8-2-2c0-1 2-3 2-3s2 2 2 3z" fill="currentColor"/>');
const BLUR_ICON = lookIcon('<path d="M12 3.5c3 4 5.5 7 5.5 10a5.5 5.5 0 01-11 0c0-3 2.5-6 5.5-10z"/>');
const SHARPEN_ICON = lookIcon('<path d="M12 4l8 15H4z"/>');
const SMUDGE_ICON = lookIcon('<path d="M8 20c-1-3 0-6 3-9 2-2 4-3 6-4"/><path d="M14.5 4.5l3 3"/>');
const DODGE_ICON = lookIcon('<circle cx="10" cy="9" r="5"/><path d="M13.7 12.7l6.3 6.3"/>');
const BURN_ICON = lookIcon('<path d="M8 12V5.5a1.5 1.5 0 013 0V11M11 10V4a1.5 1.5 0 013 0v6M14 10V5.5a1.5 1.5 0 013 0V13c0 4-2.5 7-6 7-2.5 0-3.5-1.5-5-4l-2-3.5a1.4 1.4 0 012-2L8 14"/>');
const SPONGE_ICON = lookIcon('<path d="M5 9c0-2.5 3-4 7-4s7 1.5 7 4v6c0 2.5-3 4-7 4s-7-1.5-7-4z"/><circle cx="9.5" cy="12" r=".8" fill="currentColor"/><circle cx="14" cy="10.5" r=".8" fill="currentColor"/><circle cx="13" cy="15" r=".8" fill="currentColor"/>');
const BRUSH_ICON = lookIcon('<path d="M19 4.5c-3 .5-7 4-8.5 7l2.5 2.5C15.5 12.5 19 8.5 19.5 5.5z"/><path d="M10.5 11.5c-2.5 0-3.5 2-3.5 4.5 0 1.5-1 2.5-3 3 3.5 1 7 0 7.5-2.5"/>');
const PENCIL_ICON = lookIcon('<path d="M5 19l1-4L15.5 5.5l3 3L9 18z"/><path d="M13.5 7.5l3 3"/>');
const MIXER_ICON = lookIcon('<path d="M14 4l5 5-7 7-5-5z"/><path d="M6 15.5c-1.5 0-2.5 1-2.5 2.5 0 1 .6 1.7 2.5 2 1.9-.3 2.5-1 2.5-2 0-1.5-1-2.5-2.5-2.5z" fill="currentColor"/>');
const COLOR_REPLACE_ICON = lookIcon('<path d="M14 4l5 5-7 7-5-5z"/><circle cx="6" cy="18" r="2.5"/><path d="M8.5 18h4"/>');
const HAND_ICON = lookIcon('<path d="M9 12V5.5a1.3 1.3 0 012.6 0V11M11.6 10.5V4.5a1.3 1.3 0 012.6 0v6M14.2 10.5V5.5a1.3 1.3 0 012.6 0V13c0 4-2.5 7-5.5 7-2.5 0-3.5-1.5-5-3.5l-2.5-3.5a1.3 1.3 0 012-1.6L9 13"/>');
const ZOOM_ICON = lookIcon('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M10.5 8v5M8 10.5h5"/>');
const FREEFORM_PEN_ICON = lookIcon('<path d="M4 17c2-4 4-7 7-7s2 5 4 4 3-3 5-6"/><path d="M4 20l1-3"/>');
const CURVE_ICON = lookIcon('<path d="M3.5 17.5C8 5 14 19 20.5 6.5"/><circle cx="3.5" cy="17.5" r="1.6" fill="currentColor"/><circle cx="12" cy="13.2" r="1.6" fill="currentColor"/><circle cx="20.5" cy="6.5" r="1.6" fill="currentColor"/>');
const NIB = '<path d="M5 19 9 9.5 15 4.5l4 4-5 6z"/><path d="M9 9.5l5 5.5"/>';
const PEN_ICON = lookIcon(NIB);
const ADD_ICON = lookIcon(NIB + '<path d="M5 1.8v6M2 4.8h6"/>');
const DELETE_ICON = lookIcon(NIB + '<path d="M2 4.8h6"/>');
const ANCHOR_ICON = lookIcon('<path d="M3.5 19.5 12 5.5l8.5 14"/><rect x="10.5" y="3.5" width="3" height="3"/>');

// The toolbox's buttons, each once, so the drawer and the groups share them. The flyout tools are
// buttons of their own, listed in the drawer in the order of the table.
const MOVE = btn("Move Tool", tool("select"), "V");

const MARQUEE_ELLIPSE = btn("Elliptical Marquee Tool", tool("pxselect", "ellipse"), "M", undefined, ELLIPSE_MARQUEE_ICON);
const MARQUEE_ROW = btn("Single Row Marquee Tool", tool("pxselect", "row"), undefined, undefined, ROW_MARQUEE_ICON);
const MARQUEE_COLUMN = btn("Single Column Marquee Tool", tool("pxselect", "column"), undefined, undefined, COLUMN_MARQUEE_ICON);
const MARQUEE = btn("Rectangular Marquee Tool", tool("pxselect", "rect"), "M", [MARQUEE_ELLIPSE, MARQUEE_ROW, MARQUEE_COLUMN], MARQUEE_ICON);

const LASSO_POLY = btn("Polygonal Lasso Tool", tool("pxselect", "polygon"), "L", undefined, POLY_LASSO_ICON);
const LASSO_MAGNETIC = btn("Magnetic Lasso Tool", tool("pxselect", "magnetic"), "L", undefined, MAGNETIC_LASSO_ICON);
const LASSO = btn("Lasso Tool", tool("pxselect", "lasso"), "L", [LASSO_POLY, LASSO_MAGNETIC], LASSO_ICON);

const QUICK_SELECT = btn("Quick Selection Tool", tool("pxselect", "quick"), "W", undefined, QUICK_SELECT_ICON);
const MAGIC_WAND = btn("Magic Wand Tool", tool("pxselect", "wand"), "W", undefined, WAND_ICON);
const OBJECT_SELECT = btn("Object Selection Tool", tool("pxselect", "object"), "W", [QUICK_SELECT, MAGIC_WAND], OBJECT_SELECT_ICON);

const CROP = btn("Crop Tool", tool("pxcrop"), "C", undefined, CROP_ICON);

const RULER = btn("Ruler Tool", tool("measure", "single"), "I");
const EYEDROPPER = btn("Eyedropper Tool", tool("paint", "eyedropper"), "I", [RULER], EYEDROPPER_ICON);

const HEAL_REMOVE = btn("Remove Tool", tool("paint", "remove"), "J", undefined, HEAL_ICON);
const HEAL = btn("Healing Brush Tool", tool("paint", "heal"), "J", undefined, HEAL_ICON);
const PATCH = btn("Patch Tool", tool("paint", "patch"), "J", undefined, PATCH_ICON);
const RED_EYE = btn("Red Eye Tool", tool("paint", "redeye"), "J", undefined, REDEYE_ICON);
const SPOT_HEAL = btn("Spot Healing Brush Tool", tool("paint", "spotheal"), "J", [HEAL_REMOVE, HEAL, PATCH, RED_EYE], HEAL_ICON);

const PENCIL = btn("Pencil Tool", tool("paint", "pencil"), "B", undefined, PENCIL_ICON);
const COLOR_REPLACE = btn("Color Replacement Tool", tool("paint", "colorreplace"), "B", undefined, COLOR_REPLACE_ICON);
const MIXER = btn("Mixer Brush Tool", tool("paint", "mixer"), "B", undefined, MIXER_ICON);
const BRUSH = btn("Brush Tool", tool("paint", "brush"), "B", [PENCIL, COLOR_REPLACE, MIXER], BRUSH_ICON);

const PATTERN_STAMP = btn("Pattern Stamp Tool", tool("paint", "pattern"), "S", undefined, PATTERN_STAMP_ICON);
const CLONE = btn("Clone Stamp Tool", tool("paint", "clone"), "S", [PATTERN_STAMP], STAMP_ICON);

const ART_HISTORY = btn("Art History Brush Tool", tool("paint", "arthistory"), "Y", undefined, ART_HISTORY_ICON);
const HISTORY = btn("History Brush Tool", tool("paint", "history"), "Y", [ART_HISTORY], HISTORY_BRUSH_ICON);

const BG_ERASER = btn("Background Eraser Tool", tool("paint", "bgeraser"), "E", undefined, BG_ERASER_ICON);
const MAGIC_ERASER = btn("Magic Eraser Tool", tool("paint", "magiceraser"), "E", undefined, MAGIC_ERASER_ICON);
const ERASER = btn("Eraser Tool", tool("paint", "eraser"), "E", [BG_ERASER, MAGIC_ERASER], ERASER_ICON);

const BUCKET = btn("Paint Bucket Tool", tool("paint", "bucket"), "G", undefined, BUCKET_ICON);
const GRADIENT = btn("Gradient Tool", tool("paint", "gradient"), "G", [BUCKET], GRADIENT_ICON);

const SHARPEN = btn("Sharpen Tool", tool("paint", "sharpen"), undefined, undefined, SHARPEN_ICON);
const SMUDGE = btn("Smudge Tool", tool("paint", "smudge"), undefined, undefined, SMUDGE_ICON);
const BLUR = btn("Blur Tool", tool("paint", "blur"), undefined, [SHARPEN, SMUDGE], BLUR_ICON);

const BURN = btn("Burn Tool", tool("paint", "burn"), "O", undefined, BURN_ICON);
const SPONGE = btn("Sponge Tool", tool("paint", "sponge"), "O", undefined, SPONGE_ICON);
const DODGE = btn("Dodge Tool", tool("paint", "dodge"), "O", [BURN, SPONGE], DODGE_ICON);

const FREEFORM_PEN = btn("Freeform Pen Tool", tool("freehand", "medium"), "P", undefined, FREEFORM_PEN_ICON);
const CURVATURE = btn("Curvature Pen Tool", tool("polyline", "cubic"), "P", undefined, CURVE_ICON);
const ADD_ANCHOR = btn("Add Anchor Point Tool", tool("reshape", "add"), "P", undefined, ADD_ICON);
const DELETE_ANCHOR = btn("Delete Anchor Point Tool", tool("reshape", "delete"), "P", undefined, DELETE_ICON);
const CONVERT_POINT = btn("Convert Point Tool", tool("reshape", "change"), "P", undefined, ANCHOR_ICON);
const PEN = btn("Pen Tool", tool("polyline", "bezier"), "P", [FREEFORM_PEN, CURVATURE, ADD_ANCHOR, DELETE_ANCHOR, CONVERT_POINT], PEN_ICON);

const TYPE = btn("Horizontal Type Tool", tool("text"), "T");

const DIRECT = btn("Direct Selection Tool", tool("reshape", "vertices"), "A");
const PATH_SELECT = btn("Path Selection Tool", tool("select"), "A", [DIRECT]);

const ELLIPSE = btn("Ellipse Tool", tool("circle"), "U");
const TRIANGLE = btn("Triangle Tool", tool("triangle"), "U");
const POLYGON = btn("Polygon Tool", tool("polygon"), "U");
const LINE = btn("Line Tool", tool("line"), "U");
const RECT = btn("Rectangle Tool", tool("rect"), "U", [ELLIPSE, TRIANGLE, POLYGON, LINE]);

const ROTATE_VIEW = btn("Rotate View Tool", tool("rotateplan"), "R");
const HAND = btn("Hand Tool", tool("pan"), "H", [ROTATE_VIEW], HAND_ICON);
const ZOOM = btn("Zoom Tool", tool("zoom", "in"), "Z", undefined, ZOOM_ICON);

/** Every tool, flyout tools included, in the order of the toolbox. */
const ALL_TOOLS: readonly LookButton[] = [
  MOVE,
  MARQUEE, MARQUEE_ELLIPSE, MARQUEE_ROW, MARQUEE_COLUMN,
  LASSO, LASSO_POLY, LASSO_MAGNETIC,
  OBJECT_SELECT, QUICK_SELECT, MAGIC_WAND,
  CROP,
  EYEDROPPER, RULER,
  SPOT_HEAL, HEAL_REMOVE, HEAL, PATCH, RED_EYE,
  BRUSH, PENCIL, COLOR_REPLACE, MIXER,
  CLONE, PATTERN_STAMP,
  HISTORY, ART_HISTORY,
  ERASER, BG_ERASER, MAGIC_ERASER,
  GRADIENT, BUCKET,
  BLUR, SHARPEN, SMUDGE,
  DODGE, BURN, SPONGE,
  PEN, FREEFORM_PEN, CURVATURE, ADD_ANCHOR, DELETE_ANCHOR, CONVERT_POINT,
  TYPE,
  PATH_SELECT, DIRECT,
  RECT, ELLIPSE, TRIANGLE, POLYGON, LINE,
  HAND, ROTATE_VIEW,
  ZOOM,
];

/** The Bitmap rows' path, as Rodeo's Modify menu holds them. */
const BM = "Modify › Bitmap › ";

export const look: LookSpec = {
  id: "photoshop",
  name: "Photoshop",
  theme: "dark",
  // Photoshop's menu bar: each Rodeo menu is named by exactly one id. Image, Select and Filter take none of
  // Rodeo's leftovers (their ids match no Rodeo menu); Rodeo's Modify menu leftovers go to Layer.
  menus: [
    {
      id: "File",
      title: "File",
      rows: [
        "File › New",
        "File › Open…",
        "File › Open Recent",
        "-",
        "File › Close",
        "File › Close All",
        "-",
        "File › Save",
        "File › Save As…",
        "-",
        "File › Export",
        "-",
        "File › Print…",
      ],
    },
    {
      id: "Edit",
      title: "Edit",
      rows: [
        "Edit › Undo",
        "Edit › Redo",
        "-",
        "Edit › Cut",
        "Edit › Copy",
        "Edit › Paste",
        "Edit › Paste in Place",
        "-",
        BM + "Fill…",
        BM + "Stroke…",
        BM + "Clear",
        "-",
        "Modify › Scale Objects…",
        "Modify › Rotate…",
        "Modify › Rotate Left 90°",
        "Modify › Rotate Right 90°",
        "Modify › Flip Horizontal",
        "Modify › Flip Vertical",
        "-",
        "Edit › Preferences…",
      ],
    },
    {
      id: "Image",
      title: "Image",
      rows: [
        BM + "Mode",
        "-",
        BM + "Adjustments",
        "-",
        BM + "Auto Tone",
        BM + "Auto Contrast",
        BM + "Auto Color",
        "-",
        BM + "Image Size…",
        BM + "Canvas Size…",
        BM + "Image Rotation",
        BM + "Crop",
        BM + "Trim…",
        BM + "Reveal All",
      ],
    },
    {
      id: "Modify",
      title: "Layer",
      rows: [
        BM + "New Pixel Layer",
        BM + "Layer via Copy",
        BM + "Layer via Cut",
        "-",
        BM + "Layer Properties…",
        "-",
        "Modify › Group",
        "Modify › Ungroup",
        "Modify › Send to Front",
        "Modify › Send Forward",
        "Modify › Send Backward",
        "Modify › Send to Back",
        "-",
        BM + "Rasterize",
        "-",
        BM + "Merge Down",
        BM + "Merge Visible",
        BM + "Flatten Image",
      ],
    },
    {
      id: "Text",
      title: "Type",
      rows: ["Text › Format Text…", "-", "Text › Text Along Path…"],
    },
    {
      id: "Select",
      title: "Select",
      rows: [
        BM + "Pixel Selection › All",
        BM + "Pixel Selection › Deselect",
        BM + "Pixel Selection › Reselect",
        BM + "Pixel Selection › Inverse",
        "-",
        BM + "Pixel Selection › Subject",
        BM + "Pixel Selection › Color Range…",
        "-",
        BM + "Pixel Selection › Modify",
        BM + "Pixel Selection › Grow",
        BM + "Pixel Selection › Similar",
        "-",
        BM + "Pixel Selection › Load Selection…",
        BM + "Pixel Selection › Save Selection…",
      ],
    },
    {
      id: "Filter",
      title: "Filter",
      rows: [
        BM + "Filter › Last Filter",
        "-",
        BM + "Filter › Blur",
        BM + "Filter › Distort",
        BM + "Filter › Noise",
        BM + "Filter › Pixelate",
        BM + "Filter › Render",
        BM + "Filter › Sharpen",
        BM + "Filter › Stylize",
        BM + "Filter › Other",
      ],
    },
    {
      id: "View",
      title: "View",
      rows: [
        "View › Zoom In",
        "View › Zoom Out",
        "View › Fit to Window",
        "View › Normal Scale",
        "-",
        "View › Rulers",
        "View › Show Grid",
        "View › Snap to Grid",
      ],
    },
    {
      id: "Model|AEC|Tools|Plug-ins|Stage",
      title: "Plugins",
      // Photoshop's add-on menu also holds the Rodeo things that run as add-ons: the agents, voice,
      // Render Studio and the whole Studies menu
      rows: [
        "Tools › Plug-ins › Plug-in Manager…",
        "Tools › Plug-ins › Run Script…",
        "-",
        "Window › Agents",
        "Tools › Voice Commands…",
        "-",
        "View › Render Studio",
        "-",
        "Studies",
      ],
    },
    {
      id: "Window",
      title: "Window",
      rows: [
        "Window › Workspaces",
        "-",
        "Window › Palettes › Color",
        "Window › Palettes › Swatches",
        "-",
        "Window › Palettes › Object Info",
        "Window › Palettes › Adjustments",
        "Window › Palettes › Navigation",
        "Window › Palettes › Channels",
        "Window › Palettes › History",
        "Window › Palettes › Histogram",
      ],
    },
    {
      id: "Help",
      title: "Help",
      rows: ["Help › User Guide", "Help › Tutorials", "Help › What's New…", "-", "Help › About Rodeo…"],
    },
  ],
  // the application's words for Rodeo's, as Photoshop writes them
  terms: {
    Navigation: "Layers",
    "Object Info": "Properties",
    New: "New…",
    "New Pixel Layer": "New Layer",
    "Fit to Window": "Fit on Screen",
    "Normal Scale": "Actual Pixels",
    "Previous Selection": "Reselect",
    "Select None": "Deselect",
    "Invert Selection": "Inverse",
    "Send to Front": "Bring to Front",
    "Send Forward": "Bring Forward",
    Workspaces: "Workspace",
    "Show Grid": "Grid",
  },
  // Color with Swatches over, Properties with Adjustments as its tab, then Layers with Channels as its tab
  palettes: {
    psColor: { where: "right", order: 0, weight: 230 },
    psSwatches: { where: "right", tabOf: "psColor" },
    objectInfo: { where: "right", order: 1, weight: 230 },
    psAdjustments: { where: "right", tabOf: "objectInfo" },
    navigation: { where: "right", order: 2, weight: 520 },
    psChannels: { where: "right", tabOf: "navigation" },
    psHistory: { where: "hidden" },
    psHistogram: { where: "hidden" },
    basic: { where: "hidden" },
    toolsets: { where: "hidden" },
    attributes: { where: "hidden" },
    resources: { where: "hidden" },
    snapping: { where: "hidden" },
    visualization: { where: "hidden" },
    workingPlanes: { where: "hidden" },
    agents: { where: "hidden" },
  },
  docks: { right: 230 },
  topBar: false,
  menuBar: true,
  // Essentials' toolbox: two columns down the left, the "…" that opens All Tools, then the colour squares
  toolbox: {
    side: "left",
    columns: 2,
    labels: false,
    fgBg: true,
    drawer: { title: "All Tools", buttons: ALL_TOOLS },
    // two tools a row, as Photoshop's toolbar stacks them: each row is one group
    groups: [
      { buttons: [MOVE, MARQUEE] },
      { buttons: [LASSO, OBJECT_SELECT] },
      { buttons: [CROP] },
      { buttons: [EYEDROPPER, SPOT_HEAL] },
      { buttons: [BRUSH, CLONE] },
      { buttons: [HISTORY, ERASER] },
      { buttons: [GRADIENT, BLUR] },
      { buttons: [DODGE, PEN] },
      { buttons: [TYPE, PATH_SELECT] },
      { buttons: [RECT, HAND] },
      { buttons: [ZOOM] },
    ],
  },
  modeBar: "options",
  modeFields: "menus",
  viewBar: "hidden",
  snapPill: false,
  rails: false,
  grid: false,
  gridColors: { minor: "rgba(255, 255, 255, 0.06)", major: "rgba(255, 255, 255, 0.14)" },
  viewCube: false,
  // the pasteboard around the picture, and the 3D view's ground behind it
  paper: "#2b2b2b",
  // File › New: Photoshop's default document, 7 × 5 inches at 300 ppi on white
  newCanvas: { width: 2100, height: 1500, ppi: 300 },
  background3d: "#2b2b2b",
  // the Layers palette with Photoshop's own stack of layers (panels/psLayers.ts)
  panels: {
    navigation: { kind: "psLayers" },
  },
  // the document's foot: the zoom box, the document sizes, then the tool's hint
  statusBar: {
    rows: [[{ kind: "zoom" }, { kind: "docSize" }, { kind: "hint" }]],
  },
  // Photoshop's document title in the tabs: "name @ 25% (Layer 1, RGB/8) *" (docTabs.ts)
  docTitle: "photoshop",
  keys: {
    // tools, as their toolbox buttons pick them
    v: MOVE.do,
    m: MARQUEE.do,
    l: LASSO.do,
    w: OBJECT_SELECT.do,
    c: CROP.do,
    i: EYEDROPPER.do,
    j: SPOT_HEAL.do,
    b: BRUSH.do,
    s: CLONE.do,
    y: HISTORY.do,
    e: ERASER.do,
    g: GRADIENT.do,
    o: DODGE.do,
    p: PEN.do,
    t: TYPE.do,
    a: PATH_SELECT.do,
    u: RECT.do,
    h: HAND.do,
    r: ROTATE_VIEW.do,
    z: ZOOM.do,
    // Shift with the letter goes to the next tool behind the same button
    "⇧m": cycle(MARQUEE),
    "⇧l": cycle(LASSO),
    "⇧w": cycle(OBJECT_SELECT),
    "⇧i": cycle(EYEDROPPER),
    "⇧j": cycle(SPOT_HEAL),
    "⇧b": cycle(BRUSH),
    "⇧s": cycle(CLONE),
    "⇧y": cycle(HISTORY),
    "⇧e": cycle(ERASER),
    "⇧g": cycle(GRADIENT),
    "⇧o": cycle(DODGE),
    "⇧p": cycle(PEN),
    "⇧a": cycle(PATH_SELECT),
    "⇧u": cycle(RECT),
    // the default colours and their swap, at the toolbox's foot (fgBg.ts)
    d: { run: defaultColors },
    x: { run: swapColors },
    // palettes
    F6: { palette: "psColor" },
    F7: { palette: "navigation" },
    // Ctrl (⌘ on a Mac) with the keys Photoshop uses
    "Ctrl+O": m("File › Open…"),
    "Ctrl+S": m("File › Save"),
    "Ctrl+Shift+S": m("File › Save As…"),
    "Ctrl+P": m("File › Print…"),
    "Ctrl+Z": m("Edit › Undo"),
    "Ctrl+Shift+Z": m("Edit › Redo"),
    // with pixels selected, Copy and Cut take pixels and Paste puts them back as a new layer
    "Ctrl+X": either(copiesPixels, () => copyPixels(true), "Edit › Cut", dropPixelClip),
    "Ctrl+C": either(copiesPixels, () => copyPixels(false), "Edit › Copy", dropPixelClip),
    "Ctrl+V": either(hasPixelClip, pastePixels, "Edit › Paste"),
    "Ctrl+Shift+V": m("Edit › Paste in Place"),
    "Ctrl+K": m("Edit › Preferences…"),
    "Ctrl+J": m(BM + "Layer via Copy"),
    "Ctrl+Shift+J": m(BM + "Layer via Cut"),
    "Ctrl+E": m(BM + "Merge Down"),
    "Ctrl+Shift+E": m(BM + "Merge Visible"),
    "Ctrl+G": m("Modify › Group"),
    "Ctrl+Shift+G": m("Modify › Ungroup"),
    "Ctrl+A": either(() => targetImage() !== null, () => runCommand(m(BM + "Pixel Selection › All")), "Edit › Select All"),
    "Ctrl+D": either(() => pixelSelection() !== null, () => runCommand(m(BM + "Pixel Selection › Deselect")), "Edit › Select None"),
    // Delete clears the selected pixels, or deletes the selected objects when no pixels are selected
    Delete: either(() => pixelSelection() !== null && targetImage() !== null, () => runCommand(m(BM + "Clear")), "Edit › Delete"),
    Backspace: either(() => pixelSelection() !== null && targetImage() !== null, () => runCommand(m(BM + "Clear")), "Edit › Delete"),
    "Ctrl+Shift+D": m(BM + "Pixel Selection › Reselect"),
    "Ctrl+Shift+I": m(BM + "Pixel Selection › Inverse"),
    "Ctrl+I": m(BM + "Adjustments › Invert"),
    "Ctrl+L": m(BM + "Adjustments › Levels…"),
    "Ctrl+M": m(BM + "Adjustments › Curves…"),
    "Ctrl+U": m(BM + "Adjustments › Hue/Saturation…"),
    "Ctrl+B": m(BM + "Adjustments › Color Balance…"),
    "Ctrl+Shift+U": m(BM + "Adjustments › Desaturate"),
    "Ctrl+Alt+Shift+B": m(BM + "Adjustments › Black & White…"),
    "Ctrl+Alt+I": m(BM + "Image Size…"),
    "Ctrl+Alt+C": m(BM + "Canvas Size…"),
    "Ctrl+Shift+L": m(BM + "Auto Tone"),
    "Ctrl+Alt+Shift+L": m(BM + "Auto Contrast"),
    "Ctrl+Shift+B": m(BM + "Auto Color"),
    "Ctrl+Alt+F": m(BM + "Filter › Last Filter"),
    "Ctrl+0": m("View › Fit to Window"),
    "Ctrl+1": m("View › Normal Scale"),
    "Ctrl+=": m("View › Zoom In"),
    "Ctrl+-": m("View › Zoom Out"),
    "Ctrl+R": m("View › Rulers"),
  },
  mouse: { middle: "pan", right: "menu" },
};
