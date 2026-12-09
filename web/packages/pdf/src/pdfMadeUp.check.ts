// The made-up PDF files the page checks build: page trees that inherit, content from snippets, and cut or changed copies.
// Pure data (no checks run here): pdfPageWasm.check.ts and pdfOpenWasm.check.ts compare them.

export const bytesOf = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
export const latin1 = (b: Uint8Array): string => Array.from(b, (c) => String.fromCharCode(c)).join("");

export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
export const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

export type Def = { num: number; body: string } | { num: number; dict: string; data: Uint8Array };
export function pdfFile(defs: Def[], trailer: string): Uint8Array {
  const parts: string[] = ["%PDF-1.4\n"];
  for (const d of defs) {
    if ("body" in d) parts.push(`${d.num} 0 obj\n${d.body}\nendobj\n`);
    else parts.push(`${d.num} 0 obj\n${d.dict.replace(/>>$/, `/Length ${d.data.length} >>`)}\nstream\n${latin1(d.data)}\nendstream\nendobj\n`);
  }
  parts.push(`trailer\n<< /Size ${defs.length + 1} ${trailer} >>\n%%EOF\n`);
  return bytesOf(parts.join(""));
}

/** A made-up file: a page tree of two or three pages with what each inherits, drawn from snippets of content. */
const SNIPPETS = [
  "0 0 1 rg 10 10 200 100 re f",
  "1 0 0 RG 5 w 0 0 m 300 300 l S",
  "BT /F1 14 Tf 20 20 Td (Hello, page) Tj ET",
  "/Im Do",
  "q 100 0 0 80 30 30 cm /Im Do Q",
  "/G1 gs 0 1 0 rg 50 50 60 60 re f",
  "/OC /MC0 BDC 0 0 1 rg 0 0 40 40 re f EMC",
  "/OC /MC1 BDC 0 0 1 rg 0 0 40 40 re f EMC",
  "/Fm Do",
  "BT /F1 9 Tf [(A) 300 (B)] TJ ET",
  "0 0 m 100 100 l 200 0 l h f",
  "q 0 0 300 300 re W n 1 0 1 rg 0 0 400 400 re f Q",
  "/Sh1 sh",
  "BI /W 2 /H 2 /BPC 8 /CS /RGB ID ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000 EI",
];

export function fileCase(seed: number): Uint8Array {
  const r = rng(seed);
  const n = () => 20 + Math.floor(r() * 500);
  const contentA = Array.from({ length: 3 + Math.floor(r() * 8) }, () => pick(r, SNIPPETS)).join("\n");
  const contentB = Array.from({ length: 1 + Math.floor(r() * 5) }, () => pick(r, SNIPPETS)).join("\n");
  const rotate = pick(r, ["", "/Rotate 90", "/Rotate 180", "/Rotate 270", "/Rotate -90", "/Rotate 45"]);
  const crop = r() < 0.5 ? "/CropBox [10 10 500 700]" : r() < 0.5 ? "/CropBox [700 700 100 100]" : "";
  const unit = r() < 0.3 ? "/UserUnit 2" : r() < 0.2 ? "/UserUnit -1" : "";
  const group = r() < 0.4 ? "/Group << /S /Transparency /CS /DeviceRGB /I true /K false >>" : r() < 0.2 ? "/Group << /S /Other >>" : "";
  const boxes = r() < 0.5 ? "/BleedBox [0 0 600 800] /TrimBox [5 5 595 795] /ArtBox [1 1 2 2]" : "";
  const content: Def[] = [
    { num: 1, body: `<< /Type /Catalog /Pages 2 0 R ${r() < 0.8 ? "/Metadata 9 0 R" : ""} ${r() < 0.7 ? "/Outlines 10 0 R" : ""} ${r() < 0.5 ? "/PageLabels 11 0 R" : ""} ${r() < 0.6 ? "/Names 12 0 R" : ""} ${r() < 0.7 ? "/AcroForm 13 0 R" : ""} >>` },
    { num: 2, body: `<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 600 800] ${rotate} >>` },
    { num: 3, body: `<< /Type /Page /Parent 2 0 R /Contents [5 0 R 6 0 R] /Resources 7 0 R ${crop} ${unit} ${group} ${boxes} /Annots [14 0 R] >>` },
    { num: 4, body: `<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F1 8 0 R >> >> /MediaBox [0 0 ${n()} ${n()}] >>` },
    { num: 5, dict: "<< >>", data: bytesOf(contentA) },
    { num: 6, dict: "<< >>", data: bytesOf(contentB) },
    { num: 7, body: "<< /Font << /F1 8 0 R >> /XObject << /Im 15 0 R /Fm 21 0 R >> /ExtGState << /G1 16 0 R >> /Properties << /MC0 17 0 R /MC1 18 0 R >> /Shading << /Sh1 19 0 R >> >>" },
    { num: 8, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" },
    { num: 9, dict: "<< /Type /Metadata /Subtype /XML >>", data: bytesOf("<?xpacket?><x:xmpmeta><rdf:RDF><rdf:Description><dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">A &amp; B &#233; &#x1F600; &#38;lt;</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>") },
    { num: 10, body: "<< /Type /Outlines /Count -3 >>" },
    { num: 11, body: "<< /Nums [0 << /S /D >>] >>" },
    { num: 12, body: "<< /EmbeddedFiles << /Names [(a.txt) 20 0 R (b.txt) 20 0 R] >> >>" },
    { num: 13, body: `<< /DR << /Font << /Helv 8 0 R >> >> ${r() < 0.6 ? "/NeedAppearances true" : ""} /Fields [] >>` },
    { num: 14, body: "<< /Type /Annot /Subtype /Widget /Rect [10 10 100 40] /AP << /N 21 0 R >> >>" },
    { num: 15, dict: "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB >>", data: bytesOf("ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000") },
    { num: 16, body: "<< /LW 2 /ca 0.5 >>" },
    { num: 17, body: "<< /Type /OCG /Name (Layer é) >>" },
    { num: 18, body: "<< /Type /OCMD /OCGs [17 0 R] /P /AllOn >>" },
    { num: 19, body: "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 300 0] /Function 22 0 R >>" },
    { num: 20, body: "<< /Type /Filespec /F (a.txt) >>" },
    { num: 21, dict: "<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources 7 0 R >>", data: bytesOf("0 0 1 rg 0 0 90 30 re f /Fm Do") },
    { num: 22, body: "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>" },
    { num: 30, body: "<< /Title (Hello \\(x\\)) /Author <FEFF0041> /Subject (S) /Keywords <EFBBBF41> /Creator (c) /Producer (p) /CreationDate (D:2020) /ModDate (D:2021) >>" },
  ];
  // some cases drop the catalogue (the page objects are scanned) or the document information
  const drop = r();
  const kept = content.filter((d) => !(drop < 0.1 && d.num === 1) && !(drop > 0.9 && d.num === 30));
  const trailer = drop < 0.1 ? "" : "/Root 1 0 R /Info 30 0 R";
  return pdfFile(kept, trailer);
}

/** The ways a made-up file is made: as built, cut short, and with bytes changed. */
export function variants(r: () => number, file: Uint8Array): Uint8Array[] {
  const cut = file.slice(0, Math.floor(r() * file.length));
  const changed = Uint8Array.from(file);
  for (let k = 0; k < 3; k++) changed[Math.floor(r() * changed.length)] = Math.floor(r() * 256);
  return [file, cut, changed];
}

