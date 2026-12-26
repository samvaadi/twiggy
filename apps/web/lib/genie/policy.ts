/**
 * Decisions about ordering that are made in code, not by the model:
 * whether the user agreed, and whether Genie may ask another question.
 */
import type { UIMessage } from "ai";
import { type Meal, mealNamed } from "./daytime";
import type { RestaurantHit } from "../../../api/src/schemas";
import { messageText, NOT_SENT, type ToolRun, toolRuns } from "./results";

/** Hindi vowel signs can be typed in more than one way, so the lists and the message go through the same normalisation. */
const wordSet = (list: string) => new Set(list.normalize("NFC").split(" "));

/**
 * Any one of these is a yes, provided every other word in the message is harmless filler.
 * Speech recognition set to Hindi writes English words in Devanagari ("यस", "ओके", "कन्फर्म").
 */
const YES = wordSet("yes yeah yea yep yup ya yess yesss ok okay okey sure confirm confirmed proceed absolutely definitely "
  + "haan haa han ha haanji hanji ji bilkul chalega karo kardo kar kardijiye karde mangwao mangao mangwado mangado mangwa manga bhejo bhej bhejdo "
  + "हाँ हां हा हाँजी हांजी जी ठीक करो कर करें कीजिए कीजिये करिए बिल्कुल बिलकुल चलेगा मंगवाओ मँगवाओ मंगाओ मंगवा मंगा भेजो भेज यस ओके ओक कन्फर्म कंफर्म श्योर");
const YES_PHRASE = /\b(go ahead|do it|(place|order|book) (it|this|that|now)|place (the |my |this )?order|looks (good|great|fine|perfect)|sounds (good|great)|(theek|thik|sahi) hai)\b/;
const FILLER = wordSet("please pls plz place the my this that it order now go ahead do looks look sounds good great fine perfect all correct right "
  + "thanks thank you genie i book for me and total amount of rs inr rupees rupaye rupay "
  + "theek thik sahi hai h do na de dijiye dena lo mera bhai yaar yeh ye isko ise abhi "
  + "है हैं दो दे दीजिए दीजिये दिजिए सही मेरा भाई यह ये इसे इसको अभी ऑर्डर आर्डर प्लीज़ प्लीज रुपये रुपए");

/** Lower-case words with single spaces, and numbers without their commas. */
export const plain = (text: string) =>
  text.toLowerCase().normalize("NFC").replace(/(\d),(?=\d)/g, "$1").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/**
 * True only for a clear yes. Anything else in the message ("yes but make it two", "ok, how long?")
 * means the user wants something more, so it does not count. A number counts only if it is the order total.
 */
export function isYes(text: string, total?: number): boolean {
  if (/[?？]/.test(text)) return false;
  const clean = plain(text);
  if (!clean) return /👍|✅|👌/u.test(text);
  const words = clean.split(" ");
  if (!words.some((w) => YES.has(w)) && !YES_PHRASE.test(clean)) return false;
  return words.every((w) => YES.has(w) || FILLER.has(w) || (total !== undefined && w === String(total)));
}

/** The user says to order, not only "yes". The button under a preview sends this too. */
const ORDER_IT = /\b(place|order|book|confirm|confirmed|mang(wa|a)\w*|bhej\w*)\b|ऑर्डर|आर्डर|म[ंँ]ग(वा|ा)|भेज|कन्फर्म|कंफर्म/u;
const DONE = /\b(add|include|remove|change|replace|swap|switch|clear|search|hata|badal)\s*(kar|kr)?\s*(diya|diye|di|kiya|kiye|liya|gaya)\b|(जोड़|ऐड कर|हटा|बदल|ऐड) ?(दिया|दिये|दिए|दी|किया|लिया)/gu;
const OFFERS_CHANGE = /\b(add|include|remove|change|replace|swap|switch|clear|empty|search|look|find|try|suggest|start|hata|badal|dhoondh?|dekh)\b(?! (anything|something|any) else(?! instead))|जोड़|ऐड|हटा|बदल|ढूंढ|ढूँढ|खोज/u;
const ASKS_TO_ORDER = /\b(place|confirm)\b|\border (it|this|these|them|now)\b|\b(shall|should|can|may) i order\b|\bready to order\b|\border (kar|karu|karun|karoon)\b|ऑर्डर कर|आर्डर कर/u;

/**
 * What a bare "yes" to a reply with a preview would agree to. Genie sometimes shows an incomplete cart and asks "should I
 * add the fries too?", and that yes used to place the order without them. "unclear" means both were asked at once.
 */
export function asksFor(reply: string): "order" | "change" | "unclear" {
  const questions = (reply.normalize("NFC").match(/[^.!?？।\n]*[?？]/gu) ?? []).map((q) => plain(q).replace(DONE, " "));
  if (!questions.some((q) => OFFERS_CHANGE.test(q))) return "order";
  return questions.some((q) => ASKS_TO_ORDER.test(q)) ? "unclear" : "change";
}

const QUESTION_START = /^(ok |okay |and |but |so )?(how|what|when|where|which|why|who|is|are|does|will)\b/;
const QUESTION_WORDS = wordSet("kitna kitne kitni kab kahan kaha kya kyun kyu kaun kaunsa kaunsi कितना कितने कितनी कब कहाँ कहां क्या क्यों कौन कौनसा कौनसी");
const NO_WORDS = wordSet("no nope nahi nahin nai mat नहीं नही मत ना");

/** Speech recognition leaves out question marks, and so do many people typing Hinglish ("kitna time lagega"). */
export function isQuestion(text: string): boolean {
  if (/[?？]/.test(text)) return true;
  const clean = plain(text);
  const words = clean.split(" ");
  return !words.some((w) => NO_WORDS.has(w)) && (QUESTION_START.test(clean) || words.some((w) => QUESTION_WORDS.has(w)));
}

const SUGGEST = /\b(suggest|recommend|(anything|whatever) (is fine|works|you (like|want))|surprise me|what (should|can|do|shall) (i|we) (eat|have|order|get)|(you|u) (pick|choose|decide)|kya (khau|khaun|khaaun|khaaye|khaye|khayen|khaen|mangwau|mangwaun|mangwaye|order karu|order karun|order karoon)|(tum|aap) (hi )?(batao|bata do|bataiye|choose karo|decide karo))\b|क्या (खाऊँ|खाऊं|खाएं|खाएँ|खाये|मंगवाऊं|मंगाऊं)|सुझाव|सजेस्ट|रिकमेंड/u;

/** The user leaves the choice to Genie ("what should I eat now"), which is a reason to act and not to ask. */
export const wantsSuggestion = (text: string): boolean => SUGGEST.test(plain(text));

const LAST_TIME = /\b(same (order )?as (last|yesterday|before)|last time|(my|the) (last|previous) order|(repeat|reorder)( my| the)?( last| previous)? order|order again|pichli baar|pichhli baar|pichla order|pichhla order|kal wala|kal wali)\b|पिछली बार|पिछला (ऑर्डर|आर्डर)|कल वाल/u;
const USUAL = /\b(usual|hamesha wal[aiey]|hamesha ki tarah|hamesha jaisa|roz wal[aiey]|(mera|meri|mere) (pasandida|pasandeeda))\b|\bmy fav(ou?rites?|s)?( (order|food|dish|meal|thing|one|again|please|now))*$|हमेशा (वाल|की तरह)|पसंदीदा/u;
/** In the middle of a chat, "wahi wala" means the dish Genie has just shown, not an old order. */
const SAME_ONE = /\b(wahi|wohi) (wal[aiey]|phir se|order|khana)\b|वही (वाल|फिर)/u;
const NOT_THAT = /\b(not|don ?t|other than|except|instead of|different|besides|change|nahi|nahin|mat)\b|नहीं|मत/u;

/** The user wants what they had before: their most common order, or the last one. */
export function wantsUsual(text: string, chatStarted: boolean): "usual" | "last" | undefined {
  const clean = plain(text);
  if (NOT_THAT.test(clean)) return undefined;
  if (LAST_TIME.test(clean) || (!chatStarted && SAME_ONE.test(clean))) return "last";
  return USUAL.test(clean) ? "usual" : undefined;
}

const NEW_ONE = /\b(else|other|another|different|new|naya|nayi|alag|kuch aur|aur kuch)\b|कुछ और|नया|अलग/u;

/** What the "Review order" buttons send. Handled in code, so the reply always comes from a fresh preview. */
export const PREVIEW_REQUEST = "Show me the order preview";

const CART_CHANGES = new Set(["add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart"]);
const LOOKUPS = new Set(["search_restaurants", "get_menu", "view_cart", "get_profile", "list_orders"]);

export interface Pending { confirmationId: string; total: number; /** The server has already asked for the second yes above ₹2,000. */ highValue: boolean }

/** The preview that Genie's last message left waiting for an answer, if any. */
export function pendingPreview(messages: UIMessage[]): Pending | null {
  const lastReply = messages.findLast((m) => m.role === "assistant");
  let pending = null as Pending | null;
  for (const m of messages) {
    for (const r of toolRuns(m)) {
      if (r.name === "preview_order" && r.state === "ok") {
        pending = { confirmationId: String(r.data!.confirmation_id), total: Number(r.data!.total), highValue: false };
      } else if (pending && CART_CHANGES.has(r.name) && r.state === "ok") {
        pending = null;
      } else if (pending && r.name === "place_order" && r.error?.code !== NOT_SENT) {
        pending = r.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" ? { ...pending, highValue: true } : null;
      }
    }
    // An older preview does not count: the "yes" may be answering whatever Genie said since.
    if (m === lastReply && !toolRuns(m).some((r) => r.name === "preview_order" || r.name === "place_order")) return null;
  }
  return pending;
}

export interface Turn {
  /** Set only when the user has just agreed to the preview they were shown. Without it, place_order is not offered to the model. */
  approved: Pending | null;
  /** A preview is waiting, but the latest message is not a clear yes. */
  awaiting: Pending | null;
  /** The user said yes, but Genie had offered to change the order, so it is not an approval. */
  agreedChange?: boolean;
  /** The request that this message only answers, when Genie had asked something. It holds the dish names. */
  request?: string;
  /** The user pressed "Review order", or asked something about the waiting preview ("how long will it take?"). */
  previewFirst: boolean;
  /** The user asked Genie to choose. */
  suggest: boolean;
  /** They asked for something other than what they know, so a favourite is not a good suggestion. */
  somethingNew?: boolean;
  /** The user asked for what they had before. */
  usual?: "usual" | "last";
  /** The meal the user named, if any. */
  meal?: Meal;
  /** The user accepted Genie's offer after a search that found nothing: the dishes that search suggested instead. */
  offered: RestaurantHit[];
  /** Genie's last message was already a question, so it must act now. */
  alreadyAsked: boolean;
}

/** The alternatives from the last search in a reply, if that search found nothing else. */
function alternativesIn(reply: UIMessage | undefined): RestaurantHit[] {
  const search = toolRuns(reply).findLast((r) => r.name === "search_restaurants" && r.state === "ok");
  const found = search?.data as { restaurants?: unknown[]; alternatives?: RestaurantHit[] } | undefined;
  return found && !found.restaurants?.length ? found.alternatives ?? [] : [];
}

export function readTurn(messages: UIMessage[]): Turn {
  const last = messages.at(-1);
  const before = messages.slice(0, -1);
  const pending = last?.role === "user" ? pendingPreview(before) : null;
  const lastReply = before.findLast((m) => m.role === "assistant");
  const agreed = !!pending && isYes(messageText(last), pending.total);
  const asked = !agreed || pending.highValue || ORDER_IT.test(plain(messageText(last))) ? "order" : asksFor(messageText(lastReply));
  const yes = agreed && asked === "order";
  const onlyLooked = toolRuns(lastReply).every((r) => r.state !== "ok" || LOOKUPS.has(r.name));
  const text = messageText(last);
  const alreadyAsked = !pending && onlyLooked && /\?/.test(messageText(lastReply));
  return {
    approved: yes ? pending : null,
    awaiting: pending && !yes ? pending : null,
    agreedChange: asked === "change",
    request: alreadyAsked || asked === "change" ? messageText(before.findLast((m) => m.role === "user" && !isYes(messageText(m)))) || undefined : undefined,
    previewFirst: last?.role === "user" && (messageText(last) === PREVIEW_REQUEST || asked === "unclear" || (!!pending && isQuestion(messageText(last)))),
    usual: last?.role === "user" ? wantsUsual(messageText(last), !!lastReply) : undefined,
    somethingNew: NEW_ONE.test(plain(messageText(last))),
    suggest: last?.role === "user" && wantsSuggestion(messageText(last)),
    meal: last?.role === "user" ? mealNamed(messageText(last)) : undefined,
    offered: alreadyAsked && (wantsSuggestion(text) || isYes(text)) ? alternativesIn(lastReply) : [],
    alreadyAsked,
  };
}

/**
 * True while a turn has changed the cart and not yet previewed the result. Genie must not stop there:
 * its "shall I order?" would have no preview behind it, so the user's yes could not count.
 */
export function owesPreview(runs: Array<Pick<ToolRun, "name" | "state" | "data">>): boolean {
  let owed = false;
  for (const r of runs) {
    if (r.name === "preview_order") owed = false; // a refused preview counts too: Genie has to explain it
    else if (CART_CHANGES.has(r.name) && r.state === "ok") owed = Number(r.data?.item_count) > 0;
  }
  return owed;
}
