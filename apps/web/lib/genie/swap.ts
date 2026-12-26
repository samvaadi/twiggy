/**
 * "Swap the paneer for something less spicy." Code works out which dish goes and which dishes may replace it,
 * because the model tends to pick another size of the same dish.
 */
import type { CartOutput } from "../../../api/src/schemas";
import { plain } from "./policy";

type CartItem = CartOutput["items"][number];
export interface Swap {
  item: CartItem;
  milder: boolean;
  cheaper: boolean;
  /** How the user called the old dish ("paneer"). Dishes without that word are preferred. */
  calledIt: string[];
  /** The user said a number, so the quantity may change too. */
  newQuantity: boolean;
}

const VERB = /\b(swap|replace|switch|exchange|instead|badal|badlo|badle|badalke|(ki|ke) (jagah|badle)|(hata|nikal) ?(ke|kar|do|kr))\b|बदल|की जगह|हटा/u;
/** "Change" can also mean a quantity or an address, so it needs a new dish or taste after it. */
const CHANGE = /\bchange\b.*\b(to|for|with|into)\b/;
const MILDER = /\b(less (spicy|hot|teekha|tikha)|milder|mild|(not|na) (so |too |that |as |zyada )?spicy|kam (teekha|teekhi|tikha|tikhi|spicy|mirch|masaledar))\b|कम (तीख|तीखा|मिर्च|स्पाइसी)/u;
const CHEAPER = /\b(cheaper|less expensive|less costly|lower price|sasta|sasti|saste|kam (daam|price|paise))\b|सस्त/u;
const NOT_A_DISH = /\b(address|city|location|profile|budget|allerg\w*|diet|quantity|restaurant|language)\b/;
/** Another size of the same dish is exactly what these ask for. */
const SIZE = /\b(large|larger|small|smaller|big|bigger|regular|combo|size|portions?)\b/;
const EXTRA = /\b(add|also|too|as well|another|bhi|extra)\b/;
const NUMBER = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|chaar|paanch|double|half)\b/;
const ONLY_NUMBER = /\b(to|for|with|into) (just |only )?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|chaar|paanch|double)( (portions?|plates?|pieces?|please|instead|of (it|them|those)))*$/;

/** Sizes and combos of one dish share this name. */
const base = (name: string) => name.replace(/\s*\([^()]*\)\s*$/, "").trim().toLowerCase();
const wordsOf = (name: string) => plain(name).split(" ").filter((w) => w.length > 2);

/** The swap a message asks for, or null when it is something else or the dish it means is unclear. */
export function readSwap(text: string, items: CartItem[]): Swap | null {
  const clean = plain(text);
  const [milder, cheaper] = [MILDER.test(clean), CHEAPER.test(clean)];
  const asks = VERB.test(clean) || CHANGE.test(clean);
  if (!items.length || NOT_A_DISH.test(clean) || SIZE.test(clean) || ONLY_NUMBER.test(clean)) return null;
  if (!asks && (!(milder || cheaper) || EXTRA.test(clean))) return null;

  // The old dish comes before "for", "with" or "to". The words after it may name the new one.
  const old = clean.split(/ (?:for|with|to|into|ki jagah|ke badle|hata ke|hatake|की जगह) /u)[0]!;
  const said = new Set(old.split(" "));
  const named = (i: CartItem) => wordsOf(base(i.name)).filter((w) => said.has(w));
  const most = Math.max(...items.map((i) => named(i).length));
  const meant = most ? items.filter((i) => named(i).length === most) : items;
  if (meant.length !== 1) return null;
  // "Do" is two and also "please do it" in Hindi, so it is only a number before a dish: not worth guessing here.
  return { item: meant[0]!, milder, cheaper, calledIt: named(meant[0]!), newQuantity: NUMBER.test(clean.replace(/\b(do|ek|one)\b/g, "")) };
}

/** Whether a dish is a real replacement: another dish, and milder or cheaper if the user asked for that. */
export function fitsSwap(swap: Swap, dish: { name: string; price: number; spice_level: number }): boolean {
  return base(dish.name) !== base(swap.item.name)
    && (!swap.milder || dish.spice_level < swap.item.spice_level)
    && (!swap.cheaper || dish.price < swap.item.unit_price);
}

/** The dishes to offer the model. "Swap the paneer" prefers dishes without paneer, unless there are none. */
export function swapOptions<D extends { name: string; price: number; spice_level: number }>(swap: Swap, dishes: D[]): D[] {
  const fit = dishes.filter((d) => fitsSwap(swap, d));
  // Without "less spicy" or "cheaper", the user may have named the new dish, and that may be another paneer dish.
  if (!swap.milder && !swap.cheaper) return fit;
  const without = fit.filter((d) => !wordsOf(d.name).some((w) => swap.calledIt.includes(w)));
  return without.length ? without : fit;
}
