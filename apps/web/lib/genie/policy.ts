/**
 * Decisions about ordering that are made in code, not by the model:
 * whether the user agreed, and whether Genie may ask another question.
 */
import type { UIMessage } from "ai";
import { messageText, NOT_SENT, type ToolRun, toolRuns } from "./results";

/** Any one of these is a yes, provided every other word in the message is harmless filler. */
const YES = new Set(("yes yeah yea yep yup ya yess yesss ok okay okey sure confirm confirmed proceed absolutely definitely "
  + "haan haa han ha haanji hanji ji bilkul chalega karo kardo kar mangwao mangao हाँ हां हा जी ठीक करो कर बिल्कुल").split(" "));
const YES_PHRASE = /\b(go ahead|do it|(place|order|book) (it|this|that|now)|place (the |my |this )?order|looks (good|great|fine|perfect)|sounds (good|great)|(theek|thik) hai)\b/;
const FILLER = new Set(("please pls plz place the my this that it order now go ahead do looks look sounds good great fine perfect all correct right "
  + "thanks thank you genie i book for me and total amount of rs inr rupees "
  + "theek thik hai h do na de dijiye dena lo mera bhai है दो दीजिए ऑर्डर").split(" "));

/**
 * True only for a clear yes. Anything else in the message ("yes but make it two", "ok, how long?")
 * means the user wants something more, so it does not count. A number counts only if it is the order total.
 */
export function isYes(text: string, total?: number): boolean {
  if (/[?？]/.test(text)) return false;
  const clean = text.toLowerCase().normalize("NFC").replace(/(\d),(?=\d)/g, "$1").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  if (!clean) return /👍|✅|👌/u.test(text);
  const words = clean.split(" ");
  if (!words.some((w) => YES.has(w)) && !YES_PHRASE.test(clean)) return false;
  return words.every((w) => YES.has(w) || FILLER.has(w) || (total !== undefined && w === String(total)));
}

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
  /** The user pressed "Review order", or asked something about the waiting preview ("how long will it take?"). */
  previewFirst: boolean;
  /** Genie's last message was already a question, so it must act now. */
  alreadyAsked: boolean;
}

export function readTurn(messages: UIMessage[]): Turn {
  const last = messages.at(-1);
  const before = messages.slice(0, -1);
  const pending = last?.role === "user" ? pendingPreview(before) : null;
  const yes = !!pending && isYes(messageText(last), pending.total);
  const lastReply = before.findLast((m) => m.role === "assistant");
  const onlyLooked = toolRuns(lastReply).every((r) => r.state !== "ok" || LOOKUPS.has(r.name));
  return {
    approved: yes ? pending : null,
    awaiting: pending && !yes ? pending : null,
    previewFirst: last?.role === "user" && (messageText(last) === PREVIEW_REQUEST || (!!pending && /[?？]/.test(messageText(last)))),
    alreadyAsked: !pending && onlyLooked && /\?/.test(messageText(lastReply)),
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
