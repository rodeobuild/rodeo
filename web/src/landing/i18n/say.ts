// The landing page's words in the page's language. `say(text, ...values)` gives the words for an
// English text, which is its own key in the words file (de.json beside it): "{0}" and "{1}" take the
// values. On the English page it gives the text back, and the German file is only loaded on /de, so
// the English page carries none of it. The server writes the same words into the German page's HTML
// (server/src/landingPages.ts), so a page's text is German before any script runs.

type Words = Readonly<Record<string, string>>;

/** Whether this page is the German one (its <html lang> says so: the server writes it). */
export const isGerman = (): boolean => document.documentElement.lang === "de";

let words: Words = {};

/** Resolves once the page's words are in: the scripts wait for it before they say anything. */
export const wordsReady: Promise<void> = isGerman()
  ? import("./de.json").then((m) => {
      words = (m as unknown as { default: Words }).default;
    })
  : Promise.resolve();

/** The English text in the page's language, with its values put in its {n}s. */
export function say(text: string, ...values: readonly (string | number)[]): string {
  const out = words[text] ?? text;
  return out.replace(/\{(\d+)\}/g, (_, n: string) => String(values[Number(n)] ?? ""));
}

/** The locale for numbers, money and dates: the page's language's. */
export const localeNow = (): string => (isGerman() ? "de-DE" : "en-GB");

/** A link's address in the page's language: the converter's pages have a German address (/de/convert). */
export const inLanguage = (path: string): string => (isGerman() ? `/de${path}` : path);
