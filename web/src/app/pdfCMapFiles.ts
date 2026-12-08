// Where the PDF reader's predefined CMap files come from in the editor: fetched beside the app (public/cmaps, under
// Vite's BASE_URL). The package @rodeo.build/pdf has no fetch and no import.meta, so the program sets its source here,
// once, when this module loads. Under Node there is no import.meta.env: the fetch throws, which reads as absent, as before.

import { setCMapSource } from "@rodeo.build/pdf/pdfCMap";

setCMapSource(async (name) => {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}cmaps/${name}`);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
});
