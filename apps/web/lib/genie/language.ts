/** Which language Genie should answer in. Smaller models drift back to English, so code decides and the prompt states it. */
import type { UIMessage } from "ai";
import { isYes, PREVIEW_REQUEST } from "./policy";
import { messageText } from "./results";

export type ReplyLanguage = "Hindi" | "Hinglish" | "English";

/** Common Hindi words in Latin letters. No dish names, and no words that are also English ("do", "main", "me"). */
const HINGLISH = new Set(("kuch kuchh kucch chahiye chaiye hai hain ke ka ki ko se mein aur nahi nahin mat haan haa ji bhai yaar kar karo kardo karna karke dena dijiye chalega bilkul "
  + "teekha tikha teekhi meetha mitha meethi halka halki chatpata garam sasta accha acha achha thoda thodi zyada jyada kam bina andar upar "
  + "kya kitna kitne kitni kab kahan kaun kaunsa kyun abhi aaj raat shaam subah nashta nashte khana khaun khaana khilao bhook bhookh lagi mujhe mera mere hum humein "
  + "ek teen chaar logon liye wala wali wale badal hatao hata dikhao batao wahi pichli pichla hamesha pasandida phir mangwao mangwa theek thik sahi isko isme iska rehne").split(" "));
const REFUSAL = /^no\b[,.! ]*(thanks|thank you|don't order this|dont order this)?[.!]*$/i;

/** Bare answers, and what the buttons send, say nothing about the language the user speaks. */
const isBare = (text: string) => text === PREVIEW_REQUEST || REFUSAL.test(text.trim()) || isYes(text.replace(/₹\s?[\d,]+/g, " "));

function detect(text: string): ReplyLanguage | null {
  if (/\p{Script=Devanagari}/u.test(text)) return "Hindi";
  if (text.toLowerCase().split(/[^a-z]+/).some((w) => HINGLISH.has(w))) return "Hinglish";
  return isBare(text) ? null : "English";
}

/** The language of the newest message that shows one. "English" also covers languages this cannot tell apart. */
export function replyLanguage(messages: UIMessage[]): ReplyLanguage {
  for (const m of messages.toReversed()) {
    const found = m.role === "user" ? detect(messageText(m)) : null;
    if (found) return found;
  }
  return "English";
}
