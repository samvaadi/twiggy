/** Turns a chat reply into text that a speech engine reads well. */
const DEVANAGARI = /\p{Script=Devanagari}/u;

export type SpeechLang = "en-IN" | "hi-IN";

/** Devanagari needs a Hindi voice. Hinglish in Latin letters is read by the voice of the language the user speaks in. */
export const languageOf = (text: string, spoken: SpeechLang): SpeechLang => (DEVANAGARI.test(text) ? "hi-IN" : spoken);

/** Sentences without markup or emoji, and with "₹240" said as "240 rupees". Short pieces also avoid Chrome cutting off long speech. */
export function speakable(text: string): string[] {
  const rupees = DEVANAGARI.test(text) ? "रुपये" : "rupees";
  return text
    .replace(/₹\s?(\d[\d,]*(?:\.\d+)?)/g, (_, n: string) => `${n.replace(/,/g, "")} ${rupees}`)
    .replace(/[*_`#]+|^\s*[-•]\s+/gm, "")
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, "")
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.replace(/\s+([.!?,।])/g, "$1").trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** The best installed voice for a language, or undefined when there is none. Android writes "en_IN". */
export function pickVoice<V extends { lang: string }>(voices: V[], lang: SpeechLang): V | undefined {
  const code = (v: V) => v.lang.replace("_", "-").toLowerCase();
  return voices.find((v) => code(v) === lang.toLowerCase()) ?? voices.find((v) => code(v).split("-")[0] === lang.slice(0, 2));
}
