// The DWG header variables, in the order the AcDb:Header section holds them, from the Open Design
// Alliance's Open Design Specification for .dwg files (v5.4.1, section 9, "Data section AcDb:Header").
// Each entry is a value's type as the spec gives it and the releases that hold it. The reader in
// read.ts walks this list in order, so a variable the spec puts in one release and not another moves
// every bit after it; keep the order exactly as the spec lists it.
//
// Releases are AutoCAD's version codes: 1012 R13, 1014 R14, 1015 R2000, 1018 R2004, 1021 R2007,
// 1024 R2010, 1027 R2013, 1032 R2018. From R2007 the text (TV) and the handle (H) values are not in
// the data stream: the text is in the string stream, and the handles (except HANDSEED) are in the handle
// stream, which dwgR2007Handles.ts reads (read.ts reads the text and leaves the data-stream reading as it was).

/** The bit-coded type of a header value (the spec's abbreviations). */
export type HeaderKind =
  | "B" // one bit
  | "BS" // bit short
  | "BL" // bit long
  | "BD" // bit double
  | "RC" // raw byte
  | "RD" // raw double (the spec's RD, not used in the header)
  | "3BD" // three bit doubles, a point
  | "2RD" // two raw doubles, a point
  | "TV" // text, a length and that many bytes before R2007 (the spec's TV)
  | "T" // text as R13 and R14 give it (the spec's T: the same encoding as TV before R2007)
  | "H" // handle, from the data stream before R2007
  | "CMC" // colour: index (BS), from R2004 a true colour (BL), a flag byte and its book and name text
  | "BLL"; // length in three bits and that many bytes, R2013 on

export interface HeaderItem {
  /** the variable's name without the $ (ODA's name), or a placeholder for an unnamed unknown */
  readonly name: string;
  readonly kind: HeaderKind;
  /** the first release that holds it (inclusive) */
  readonly from: number;
  /** the last release that holds it (inclusive) */
  readonly to: number;
}

const FIRST = 1012;
const LAST = 1032;

/** Builds the list in the spec's order, so the unknown placeholders are numbered as they fall. */
function headerList(): HeaderItem[] {
  const out: HeaderItem[] = [];
  let unknown = 0;
  const add = (from: number, to: number, kind: HeaderKind, ...names: string[]): void => {
    for (const name of names) out.push({ name, kind, from, to });
  };
  const unk = (from: number, to: number, kind: HeaderKind): void => {
    unknown++;
    out.push({ name: `UNKNOWN_${unknown}`, kind, from, to });
  };
  const all = (kind: HeaderKind, ...names: string[]): void => add(FIRST, LAST, kind, ...names);
  const r1314 = (kind: HeaderKind, ...names: string[]): void => add(FIRST, 1014, kind, ...names);
  const r2000 = (kind: HeaderKind, ...names: string[]): void => add(1015, LAST, kind, ...names);
  const from2004 = (kind: HeaderKind, ...names: string[]): void => add(1018, LAST, kind, ...names);
  const from2007 = (kind: HeaderKind, ...names: string[]): void => add(1021, LAST, kind, ...names);
  const from2010 = (kind: HeaderKind, ...names: string[]): void => add(1024, LAST, kind, ...names);
  const from2013 = (kind: HeaderKind, ...names: string[]): void => add(1027, LAST, kind, ...names);
  const to2018 = (kind: HeaderKind, ...names: string[]): void => add(FIRST, 1032, kind, ...names);

  // the start (after the section's size, and the R2007 size in bits and the R2013 REQUIREDVERSIONS,
  // which the reader reads before this list)
  for (let k = 0; k < 4; k++) unk(FIRST, LAST, "BD");
  for (let k = 0; k < 4; k++) unk(FIRST, LAST, "TV");
  unk(FIRST, LAST, "BL");
  unk(FIRST, LAST, "BL");
  r1314("BS", "UNKNOWN_BS_R14");
  add(1012, 1017, "H", "CVPORT"); // the current viewport entity header, before R2004
  all("B", "DIMASO", "DIMSHO");
  r1314("B", "DIMSAV");
  all("B", "PLINEGEN", "ORTHOMODE", "REGENMODE", "FILLMODE", "QTEXTMODE", "PSLTSCALE", "LIMCHECK");
  r1314("B", "BLIPMODE");
  from2004("B", "UNDOCUMENTED");
  all("B", "USRTIMER", "SKPOLY", "ANGDIR", "SPLFRAME");
  r1314("B", "ATTREQ", "ATTDIA");
  all("B", "MIRRTEXT", "WORLDVIEW");
  r1314("B", "WIREFRAME");
  all("B", "TILEMODE", "PLIMCHECK", "VISRETAIN");
  r1314("B", "DELOBJ");
  all("B", "DISPSILH", "PELLIPSE");
  all("BS", "PROXYGRAPHICS");
  r1314("BS", "DRAGMODE");
  all("BS", "TREEDEPTH", "LUNITS", "LUPREC", "AUNITS", "AUPREC");
  r1314("BS", "OSMODE");
  all("BS", "ATTMODE");
  r1314("BS", "COORDS");
  all("BS", "PDMODE");
  r1314("BS", "PICKSTYLE");
  from2004("BL", "UNKNOWN_BL_2004_1", "UNKNOWN_BL_2004_2", "UNKNOWN_BL_2004_3");
  all("BS", "USERI1", "USERI2", "USERI3", "USERI4", "USERI5", "SPLINESEGS", "SURFU", "SURFV", "SURFTYPE", "SURFTAB1", "SURFTAB2", "SPLINETYPE", "SHADEDGE", "SHADEDIF", "UNITMODE", "MAXACTVP", "ISOLINES", "CMLJUST", "TEXTQLTY");
  all("BD", "LTSCALE", "TEXTSIZE", "TRACEWID", "SKETCHINC", "FILLETRAD", "THICKNESS", "ANGBASE", "PDSIZE", "PLINEWID", "USERR1", "USERR2", "USERR3", "USERR4", "USERR5", "CHAMFERA", "CHAMFERB", "CHAMFERC", "CHAMFERD", "FACETRES", "CMLSCALE", "CELTSCALE");
  to2018("TV", "MENU");
  all("BL", "TDCREATE_DAYS", "TDCREATE_MS", "TDUPDATE_DAYS", "TDUPDATE_MS");
  from2004("BL", "UNKNOWN_BL_2004_4", "UNKNOWN_BL_2004_5", "UNKNOWN_BL_2004_6");
  all("BL", "TDINDWG_DAYS", "TDINDWG_MS", "TDUSRTIMER_DAYS", "TDUSRTIMER_MS");
  all("CMC", "CECOLOR");
  all("H", "HANDSEED");
  all("H", "CLAYER", "TEXTSTYLE", "CELTYPE");
  from2007("H", "CMATERIAL");
  all("H", "DIMSTYLE", "CMLSTYLE");
  r2000("BD", "PSVPSCALE");
  // paper space, then model space: the base point, extents, limits, elevation, UCS and its orthographic references
  for (const space of ["PSPACE", "MSPACE"]) {
    all("3BD", `INSBASE_${space}`);
    all("3BD", `EXTMIN_${space}`);
    all("3BD", `EXTMAX_${space}`);
    all("2RD", `LIMMIN_${space}`);
    all("2RD", `LIMMAX_${space}`);
    all("BD", `ELEVATION_${space}`);
    all("3BD", `UCSORG_${space}`);
    all("3BD", `UCSXDIR_${space}`);
    all("3BD", `UCSYDIR_${space}`);
    all("H", `UCSNAME_${space}`);
    if (space === "PSPACE") {
      r2000("H", "PUCSORTHOREF");
      r2000("BS", "PUCSORTHOVIEW");
      r2000("H", "PUCSBASE");
      r2000("3BD", "PUCSORGTOP", "PUCSORGBOTTOM", "PUCSORGLEFT", "PUCSORGRIGHT", "PUCSORGFRONT", "PUCSORGBACK");
    } else {
      r2000("H", "UCSORTHOREF");
      r2000("BS", "UCSORTHOVIEW");
      r2000("H", "UCSBASE");
      r2000("3BD", "UCSORGTOP", "UCSORGBOTTOM", "UCSORGLEFT", "UCSORGRIGHT", "UCSORGFRONT", "UCSORGBACK");
    }
  }
  // from R2000 the two text variables come here; R13 and R14 give DIMPOST and DIMAPOST with the
  // other dimension text, below, as the spec lists them
  r2000("TV", "DIMPOST", "DIMAPOST");
  r1314("B", "DIMTOL", "DIMLIM", "DIMTIH", "DIMTOH", "DIMSE1", "DIMSE2", "DIMALT", "DIMTOFL", "DIMSAH", "DIMTIX", "DIMSOXD");
  r1314("RC", "DIMALTD", "DIMZIN");
  r1314("B", "DIMSD1", "DIMSD2");
  r1314("RC", "DIMTOLJ", "DIMJUST", "DIMFIT");
  r1314("B", "DIMUPT");
  r1314("RC", "DIMTZIN", "DIMALTZ", "DIMALTTZ", "DIMTAD");
  r1314("BS", "DIMUNIT", "DIMAUNIT", "DIMDEC", "DIMTDEC", "DIMALTU", "DIMALTTD");
  r1314("H", "DIMTXSTY");
  all("BD", "DIMSCALE", "DIMASZ", "DIMEXO", "DIMDLI", "DIMEXE", "DIMRND", "DIMDLE", "DIMTP", "DIMTM");
  from2007("BD", "DIMFXL", "DIMJOGANG");
  from2007("BS", "DIMTFILL");
  from2007("CMC", "DIMTFILLCLR");
  r2000("B", "DIMTOL", "DIMLIM", "DIMTIH", "DIMTOH", "DIMSE1", "DIMSE2");
  r2000("BS", "DIMTAD", "DIMZIN", "DIMAZIN");
  from2007("BS", "DIMARCSYM");
  all("BD", "DIMTXT", "DIMCEN", "DIMTSZ", "DIMALTF", "DIMLFAC", "DIMTVP", "DIMTFAC", "DIMGAP");
  r1314("T", "DIMPOST", "DIMAPOST", "DIMBLK", "DIMBLK1", "DIMBLK2");
  r2000("BD", "DIMALTRND");
  r2000("B", "DIMALT");
  r2000("BS", "DIMALTD");
  r2000("B", "DIMTOFL", "DIMSAH", "DIMTIX", "DIMSOXD");
  all("CMC", "DIMCLRD", "DIMCLRE", "DIMCLRT");
  r2000("BS", "DIMADEC", "DIMDEC", "DIMTDEC", "DIMALTU", "DIMALTTD", "DIMAUNIT", "DIMFRAC", "DIMLUNIT", "DIMDSEP", "DIMTMOVE", "DIMJUST");
  r2000("B", "DIMSD1", "DIMSD2");
  r2000("BS", "DIMTOLJ", "DIMTZIN", "DIMALTZ", "DIMALTTZ");
  r2000("B", "DIMUPT");
  r2000("BS", "DIMATFIT");
  from2007("B", "DIMFXLON");
  from2010("B", "DIMTXTDIRECTION");
  from2010("BD", "DIMALTMZF");
  from2010("TV", "DIMALTMZS");
  from2010("BD", "DIMMZF");
  from2010("TV", "DIMMZS");
  r2000("H", "DIMTXSTY", "DIMLDRBLK", "DIMBLK", "DIMBLK1", "DIMBLK2");
  from2007("H", "DIMLTYPE", "DIMLTEX1", "DIMLTEX2");
  r2000("BS", "DIMLWD", "DIMLWE");
  all("H", "BLOCK_CONTROL", "LAYER_CONTROL", "STYLE_CONTROL", "LINETYPE_CONTROL", "VIEW_CONTROL", "UCS_CONTROL", "VPORT_CONTROL", "APPID_CONTROL", "DIMSTYLE_CONTROL");
  add(FIRST, 1015, "H", "VIEWPORT_ENTITY_HEADER_CONTROL");
  all("H", "DICTIONARY_ACAD_GROUP", "DICTIONARY_ACAD_MLINESTYLE", "DICTIONARY_NAMED_OBJECTS");
  r2000("BS", "TSTACKALIGN", "TSTACKSIZE");
  r2000("TV", "HYPERLINKBASE", "STYLESHEET");
  r2000("H", "DICTIONARY_LAYOUTS", "DICTIONARY_PLOTSETTINGS", "DICTIONARY_PLOTSTYLES");
  from2004("H", "DICTIONARY_MATERIALS", "DICTIONARY_COLORS");
  from2007("H", "DICTIONARY_VISUALSTYLE");
  from2013("H", "UNKNOWN_H_2013");
  r2000("BL", "FLAGS");
  r2000("BS", "INSUNITS", "CEPSNTYPE");
  // CPSNID is only there when CEPSNTYPE is 3; the reader drops it when it is not
  r2000("H", "CPSNID_IF_CEPSNTYPE_3"); // read as CPSNID
  r2000("TV", "FINGERPRINTGUID", "VERSIONGUID");
  from2004("RC", "SORTENTS", "INDEXCTL", "HIDETEXT", "XCLIPFRAME", "DIMASSOC", "HALOGAP");
  from2004("BS", "OBSCUREDCOLOR", "INTERSECTIONCOLOR");
  from2004("RC", "OBSCUREDLTYPE", "INTERSECTIONDISPLAY");
  from2004("TV", "PROJECTNAME");
  all("H", "BLOCK_RECORD_PAPER_SPACE", "BLOCK_RECORD_MODEL_SPACE", "LTYPE_BYLAYER", "LTYPE_BYBLOCK", "LTYPE_CONTINUOUS");
  from2007("B", "CAMERADISPLAY");
  from2007("BL", "UNKNOWN_BL_2007_1", "UNKNOWN_BL_2007_2");
  from2007("BD", "UNKNOWN_BD_2007_1", "STEPSPERSEC", "STEPSIZE", "3DDWFPREC", "LENSLENGTH", "CAMERAHEIGHT");
  from2007("RC", "SOLIDHIST", "SHOWHIST");
  from2007("BD", "PSOLWIDTH", "PSOLHEIGHT", "LOFTANG1", "LOFTANG2", "LOFTMAG1", "LOFTMAG2");
  from2007("BS", "LOFTPARAM");
  from2007("RC", "LOFTNORMALS");
  from2007("BD", "LATITUDE", "LONGITUDE", "NORTHDIRECTION");
  from2007("BL", "TIMEZONE");
  from2007("RC", "LIGHTGLYPHDISPLAY", "TILEMODELIGHTSYNCH", "DWFFRAME", "DGNFRAME");
  from2007("B", "UNKNOWN_B_2007");
  from2007("CMC", "INTERFERECOLOR");
  from2007("H", "INTERFEREOBJVS", "INTERFEREVPVS", "DRAGVS");
  from2007("RC", "CSHADOW");
  from2007("BD", "UNKNOWN_BD_2007_2");
  // four short values that only type 5 and 6 objects have; they end the list up to R2004. From R2007 the data stream
  // ends before them: its last variable ends where the string stream starts, on the 21 public R2007 files and the 14
  // R2010 to R2018 ones, and the four read there were the string stream's own bits (1, 180, -28662, -32693 on all 35)
  add(1014, 1018, "BS", "UNKNOWN_BS_1", "UNKNOWN_BS_2", "UNKNOWN_BS_3", "UNKNOWN_BS_4");
  return out;
}

/** Every header item, in the spec's order, with its releases. */
export const HEADER_ITEMS: readonly HeaderItem[] = headerList();

/** The items one release holds, in the order they are read. */
export function headerItemsFor(v: number): readonly HeaderItem[] {
  return HEADER_ITEMS.filter((item) => v >= item.from && v <= item.to);
}
