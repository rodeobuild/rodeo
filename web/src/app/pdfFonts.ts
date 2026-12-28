// The fonts a PDF export embeds for the scripts Rodeo's writer has no font of its own for (the pdf package's
// pdfScripts.ts): HarfBuzz and one Noto font per script (OFL-1.1, public/licences/noto-fonts.txt), each fetched only
// when a drawing being exported has that script. Where one can't be fetched the characters stay "?", as noted.

import type { HarfBuzz, ScriptFonts, ScriptKey } from "@rodeo.build/pdf/pdfScripts";
import { moduleBytes } from "./formatWasm.ts";

/** Each script's font file, beside the bundle (under Node, in node_modules, or the command line's own folder). */
const FONT_URLS: Readonly<Record<ScriptKey, () => URL>> = {
  thai: () => new URL("../../node_modules/@fontsource/noto-sans-thai/files/noto-sans-thai-thai-400-normal.woff", import.meta.url),
  hebrew: () => new URL("../../node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff", import.meta.url),
  arabic: () => new URL("../../node_modules/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff", import.meta.url),
  devanagari: () => new URL("../../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff", import.meta.url),
  georgian: () => new URL("../../node_modules/@fontsource/noto-sans-georgian/files/noto-sans-georgian-georgian-400-normal.woff", import.meta.url),
  armenian: () => new URL("../../node_modules/@fontsource/noto-sans-armenian/files/noto-sans-armenian-armenian-400-normal.woff", import.meta.url),
  emoji: () => new URL("../../node_modules/@fontsource/noto-emoji/files/noto-emoji-emoji-400-normal.woff", import.meta.url),
};

/** The fonts for `keys`, those that could be fetched; undefined when none could, or HarfBuzz didn't start. */
export async function loadPdfFonts(keys: readonly ScriptKey[]): Promise<ScriptFonts | undefined> {
  try {
    const [hb, { ScriptFonts }] = await Promise.all([import("harfbuzzjs"), import("@rodeo.build/pdf/pdfScripts")]);
    const files = new Map<ScriptKey, Uint8Array>();
    await Promise.all(
      keys.map(async (key) => {
        try {
          files.set(key, new Uint8Array((await moduleBytes(FONT_URLS[key]())) as ArrayBuffer));
        } catch (err) {
          console.warn(`no font for ${key} text:`, err);
        }
      }),
    );
    return files.size > 0 ? new ScriptFonts(hb as unknown as HarfBuzz, files) : undefined;
  } catch (err) {
    console.warn("no fonts for the PDF's other scripts:", err);
    return undefined;
  }
}
