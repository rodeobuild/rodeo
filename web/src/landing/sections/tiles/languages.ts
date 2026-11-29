// The languages picture (the wide tile): an odometer drum of the word "Save" in each of the interface's
// 17 languages. The drum rolls up one language every 1.4 s; the code chip and the language's own name
// follow it. The words are copied from web/src/i18n/*.json (the English word is the key itself).
import { animate, easeInOut, h, ramp } from "../../lib.ts";

const STEP = 1.4; // seconds a language stays before the drum rolls to the next
// the 17 languages: code, the language's own name, and the translation of "Save" from its file
const LANGUAGES: readonly { code: string; name: string; word: string }[] = [
  { code: "en", name: "English", word: "Save" },
  { code: "de", name: "Deutsch", word: "Sichern" },
  { code: "es", name: "Español", word: "Guardar" },
  { code: "fr", name: "Français", word: "Enregistrer" },
  { code: "id", name: "Bahasa Indonesia", word: "Simpan" },
  { code: "it", name: "Italiano", word: "Salva" },
  { code: "ja", name: "日本語", word: "保存" },
  { code: "ko", name: "한국어", word: "저장" },
  { code: "nl", name: "Nederlands", word: "Opslaan" },
  { code: "pl", name: "Polski", word: "Zapisz" },
  { code: "pt-BR", name: "Português", word: "Salvar" },
  { code: "ru", name: "Русский", word: "Сохранить" },
  { code: "tr", name: "Türkçe", word: "Kaydet" },
  { code: "uk", name: "Українська", word: "Зберегти" },
  { code: "vi", name: "Tiếng Việt", word: "Lưu" },
  { code: "zh-CN", name: "简体中文", word: "保存" },
  { code: "zh-TW", name: "繁體中文", word: "儲存" },
];
const N = LANGUAGES.length;
const LOOP = N * STEP;
// the drum's row height, in ems of the word
const ROW = 1.2;

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;
  art.classList.add("tl-la-art");

  const words = LANGUAGES.map((l) => h("span", { class: "tl-la-word", lang: l.code, text: l.word }));
  const drum = h("div", { class: "tl-la-drum", "aria-hidden": "true" }, ...words);
  const code = h("span", { class: "tl-la-code", text: LANGUAGES[0]?.code ?? "en" });
  const name = h("span", { class: "tl-la-name", text: LANGUAGES[0]?.name ?? "English" });
  const menu = h(
    "div",
    { class: "tl-la-menu", "aria-hidden": "true" },
    h("span", { class: "tl-la-bar", style: "width: 46%" }),
    h("span", { class: "tl-la-bar", style: "width: 30%" }),
    h("span", { class: "tl-la-bar", style: "width: 38%" }),
    h("span", { class: "tl-la-bar", style: "width: 24%" }),
  );
  const row = h("div", { class: "tl-la-row" }, code, drum, name);
  art.append(menu, h("div", { class: "tl-la-stage" }, row));

  let shown = 0;
  animate(
    art,
    (time) => {
      const t = time % LOOP;
      // the drum holds on each language for most of its step and rolls in the first half
      const k = Math.floor(t / STEP);
      const w = k + easeInOut(ramp(t - k * STEP, 0, 0.7));
      for (let j = 0; j < N; j++) {
        const word = words[j];
        if (!word) continue;
        // how far this word is from the centre, in rows, wrapped so the drum is round
        const d = ((((j - w + N / 2) % N) + N) % N) - N / 2;
        const ad = Math.abs(d);
        const opacity = ad <= 1 ? 1 - 0.7 * ad : Math.max(0, 0.3 * (1 - (ad - 1) / 0.6));
        const scale = 1 - 0.28 * Math.min(ad, 1);
        word.style.transform = `translateY(${(d * ROW).toFixed(3)}em) scale(${scale.toFixed(3)})`;
        word.style.opacity = opacity.toFixed(3);
      }
      // the chip and the name show the language at the centre
      const cur = ((Math.round(w) % N) + N) % N;
      if (cur !== shown) {
        shown = cur;
        const lang = LANGUAGES[cur];
        if (lang) {
          code.textContent = lang.code;
          name.textContent = lang.name;
          name.lang = lang.code;
        }
      }
    },
    8.4,
  );
}
