// The parameters Vectorworks 2026's Door and Window plug-ins have after the ones Rodeo's own tables hold
// (building/doorWindowFields.ts: the 442 and 385 of 2023), in their order, each with its type and what it holds in a door or
// window just placed. The layout only grows: 430, 442, 672 and 706 door fields in 2021, 2023, 2026 and 2027, 356, 385, 618 and
// 724 of a window, each the start of the next, and a file Vectorworks 2027 saves back to 2023 keeps all of them.
//
// Read off the format records of a public Vectorworks 2026 drawing (version 31.4) and held against the 2027 ones of
// github.com/lkraider/vwx-rosetta (Apache-2.0). Two values are not that drawing's: a part's pen colour, which there is a place
// in its own palette, is black (257 in every palette), and a window has no stool, as in the 2027 file, for Rodeo draws none.

import type { FieldDefault } from "./openings.ts";

/** the eight parameters of how a part looks in plan; `@Part=Class` in the lists below */
function look(part: string, cls: string): FieldDefault[] {
  // two names are not spelt as the rest are
  const names = { leaf: part === "Leaf" ? "2DDoorLeafClass" : `2D${part}Class`, line: part === "Header" ? "2DHaderLineStyle" : `2D${part}LineStyle` };
  return [
    { name: names.leaf, type: 18, value: cls },
    { name: `2D${part}PenType`, type: 8, value: "By Object" },
    { name: `2D${part}PenColor`, type: 28, value: 257 },
    { name: names.line, type: 26, value: 0 },
    { name: `2D${part}PenWeight`, type: 27, value: 4615 },
    { name: `2D${part}FillType`, type: 8, value: "By Object" },
    { name: `2D${part}FillColor`, type: 28, value: 257 },
    { name: `2D${part}Fill`, type: 25, value: 0 },
  ];
}

const BOOLEAN = 2;
const TEXTS: ReadonlySet<number> = new Set([4, 8, 14, 18]);

/** `name|type|value`, or `@Part` for a part's look, with semicolons between */
export const listed = (text: string): readonly FieldDefault[] =>
  text.split(";").flatMap((entry): FieldDefault[] => {
    if (entry.startsWith("@")) {
      const [part, cls = ""] = entry.slice(1).split("=");
      return look(part, cls);
    }
    const [name, kind, value] = entry.split("|");
    const type = Number(kind);
    return [{ name, type, value: TEXTS.has(type) ? value : type === BOOLEAN ? value === "1" : Number(value) }];
  });

/** a door's, after `FoldingDoorShowPassageLeafSwings` */
export const DOOR_2026: readonly FieldDefault[] = listed(
  "JambMaterial|24|0;RailsMaterial|24|0;PanelsMaterial|24|0;SashesMaterial|24|0;IntTrimMaterial|24|0;" +
  "ExtTrimMaterial|24|0;LintelMaterial|24|0;ThresholdMaterial|24|0;BarnRailHardwareMaterial|24|0;" +
  "BarnDoorHangersMaterial|24|0;GlazingMaterial|24|0;SidelightGlazingMaterial|24|0;TransomGlazingMaterial|24|0;" +
  "LouverMaterial|24|0;PocketDoorRecessMaterial|24|0;IntJambTexture|29|-1;ExtJambTexture|29|-1;IntRailsTexture|29|-1;" +
  "ExtRailsTexture|29|-1;IntPanelsTexture|29|-1;ExtPanelsTexture|29|-1;IntSashesTexture|29|-1;ExtSashesTexture|29|-1;" +
  "IntTrimTexture|29|-1;ExtTrimTexture|29|-1;LintelTexture|29|-1;ThresholdTexture|29|-1;BarnRailHardwareTexture|29|-1;" +
  "BarnDoorHangersTexture|29|-1;GlazingTexture|29|-1;SidelightGlazingTexture|29|-1;TransomGlazingTexture|29|-1;" +
  "LouverTexture|29|-1;PocketDoorRecessTexture|29|-1;LeftShimGap|7|0;RightShimGap|7|0;TopShimGap|7|0;BottomShimGap|7|0;" +
  "UseLeftShimGapForRight|2|1;UseRightShimGapForTop|2|1;UseTopShimGapForBottom|2|0;UseWallShimGaps|2|0;GapBelowLeaf|7|0;" +
  "InteriorSide|8|Right Side of Wall;BarnWallSurface|8|Out;DoubleActingHingeSide|8|Left;DoubleActingPrimarySwingDir|8|In;" +
  "DoubleEgressSwingDir|8|Left Out / Right In;FoldingHingeSide|8|Left;FoldingSwingDir|8|In;OverheadOpenDir|8|In;" +
  "PocketLeafOpenDir|8|Left;PocketLeafLocation|8|In;SlidingLeafOpenDir|8|Left;SlidingLeafLocation|8|In;" +
  "SwingHingeSide|8|Left;SwingDirection|8|In;rtFlipState|2|0;rtRightSideState|2|0;ThresholdIntExtension|7|0;" +
  "AssemblyOffset|7|0;AssemblyOffsetRef|4|Center of Assembly;@Frame;@FrameAbove;@FrameAbove;@FrameBelow;@Leaf;@Sash;" +
  "@LeafSashBelow;@Glazing;@Louver;@Astragal;@Trim;@Threshold;@WallLines;@Swing;@Overhead;@OpDir;@Header=Ceiling-Main;" +
  "@Loci=NonPlot;2DDetailFrameLow|1|1;2DDetailFrameMedium|1|2;2DDetailFrameHigh|1|2;2DDetailLeafLow|1|1;" +
  "2DDetailLeafMedium|1|2;2DDetailLeafHigh|1|4;2DDetailGlazingAndLouversLow|1|1;2DDetailGlazingAndLouversMedium|1|1;" +
  "2DDetailGlazingAndLouversHigh|1|2;2DDetailFrameAbove|1|0;2DDetailFrameBelow|1|6;2DDetailSashBelow|1|6;" +
  "2DDetailAstragal|1|7;2DDetailTrim|1|6;2DDetailThresold|1|6;2DDetailWallLines|1|0;2DDetailSwing|1|7;" +
  "2DDetailOverhead|1|7;2DDetailOpDir|1|7;3DDetailLeaf|1|6;OpDirArrowByClass|2|0;2DDetailSashLow|1|1;" +
  "2DDetailSashMedium|1|2;2DDetailSashHigh|1|2",
);

/** a window's, after `CustomSashOperation` */
export const WINDOW_2026: readonly FieldDefault[] = listed(
  "LeftShimGap|7|0;RightShimGap|7|0;TopShimGap|7|0;BottomShimGap|7|0;UseLeftShimGapForRight|2|1;" +
  "UseRightShimGapForTop|2|1;UseTopShimGapForBottom|2|1;UseWallShimGaps|2|0;JambMaterial|24|0;SashMaterial|24|0;" +
  "IntTrimMaterial|24|0;ExtTrimMaterial|24|0;IntShutterMaterial|24|0;ExtShutterMaterial|24|0;SillMaterial|24|0;" +
  "StoolMaterial|24|0;LintelMaterial|24|0;GlazingMaterial|24|0;TransomGlazingMaterial|24|0;LouverMaterial|24|0;" +
  "IntJambTexture|29|-1;ExtJambTexture|29|-1;IntSashTexture|29|-1;ExtSashTexture|29|-1;IntTrimTexture|29|-1;" +
  "ExtTrimTexture|29|-1;IntShutterTexture|29|-1;ExtShutterTexture|29|-1;SillTexture|29|-1;StoolTexture|29|-1;" +
  "LintelTexture|29|-1;GlazingTexture|29|-1;TransomGlazingTexture|29|-1;LouverTexture|29|-1;" +
  "Interior Side |8|Right Side of Wall;Awning Open Direction|8|Out;Casement Hinge Side|8|Left;" +
  "Casement Open Direction|8|Out;Hopper Open Direction|8|In;Sliding Active Sash Location|8|In;" +
  "Tilt/Turn Hinge Side|8|Left;Tilt/Turn Open Direction|8|Out;Vertical Pivot Opens Out Toward|8|Left;rtFlipSate|2|0;" +
  "rtRightSideState|2|0;TimberStoolExtension|7|0;MasonryStoolLip|7|0;MasonryStoolNosing|7|0;MasonryStoolExtension|7|0;" +
  "BrickStoolExtension|7|0;CustSashDirection|4|;CustSashSide|4|;Interior Side|8|Right Side of Wall;TimberSillLip|7|25;" +
  "TimberSillKeep|7|100;TimberSillHeight|7|150;TimberSillDepth|7|300;TimberSillExtension|7|0;TimberStoolLip|7|25;" +
  "TimberStoolNosing|7|75;MasonrySillLip|7|25;MasonrySillKeep|7|100;MasonrySillRise|7|25;MasonrySillHeight|7|150;" +
  "MasonrySillDepth|7|300;MasonrySillExtension|7|0;BrickSillLip|7|25;BrickSillRise|7|25;BrickSillDepth|7|300;" +
  "BrickSillExtension|7|0;BrickStoolLip|7|25;BrickStoolNosing|7|75;AssemblyOffset|7|0;" +
  "AssemblyOffsetRef|4|Center of Assembly;@Frame;@FrameAbove;@FrameAbove;@FrameBelow;@Sash;@SashBelow;@Glazing;@Louver;" +
  "@SillAndStool;@Trim;@Clerestory;@WallLines;@Swing;@AltPath;@OpDir;@Header=Ceiling-Main;@Loci=NonPlot;" +
  "2DDetailFrameLow|1|1;2DDetailMedium|1|2;2DDetailFrameHigh|1|2;2DDetailSashLow|1|1;2DDetailSashMedium|1|2;" +
  "2DDetailSashHigh|1|2;2DDetailGlazingAndLouversLow|1|1;2DDetailGlazingAndLouversMediium|1|1;" +
  "2DDetailGlazingAndLouversHigh|1|2;2DDetailFrameAbove|1|0;2DDetailFrameBelow|1|6;2DDetailSashBelow|1|6;" +
  "2DDetailTrim|1|6;2DDetailSillAndStool|1|6;2DDetailWallLines|1|0;2DDetailSwing|1|7;2DDetailAltPath|1|7;" +
  "2DDetailOpDir|1|7;StoolExtension|7|0;IncludeStool|2|0;Stool-Lip|7|25;StoolNosing|7|75;OpDirArrowByClass|2|0",
);
