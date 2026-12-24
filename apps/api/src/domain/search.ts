/**
 * Free-text matching for search. It runs in memory over one city's catalogue
 * (about 20 restaurants, 500 dishes), so no Postgres extension is needed and
 * PGlite and Neon behave the same.
 */
import { isCanonical, normalizeAllergens } from "./allergens";

const SYNONYMS: Record<string, string> = {
  biriyani: "biryani", briyani: "biryani", sweet: "dessert", mithai: "dessert", shrimp: "prawn", jhinga: "prawn",
  murgh: "chicken", gosht: "mutton", chai: "tea",
};

function singular(t: string): string {
  if (t.length > 4 && t.endsWith("ies")) return `${t.slice(0, -3)}y`;
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

export function tokens(text: string): string[] {
  const words = text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  return [...new Set(words.filter(Boolean).map(singular).map((t) => SYNONYMS[t] ?? t))];
}

/** Normalised the same way as queries, so "arrives" also covers "arrive". */
const STOPWORDS = new Set(tokens(
  "a an the some any of for and or with from in on at to by is are am be i im ill id me my we us our you your they it its this that " +
  "want need get give order find show buy bring please can could would like love have eat hungry craving recommend whatever suggest " +
  "something anything nice good great best tasty yummy delicious popular top light cheap quick fast fresh new " +
  "food foods dish dishes meal meals item items lunch dinner breakfast snack brunch restaurant restaurants place places cuisine " +
  "no not without budget max maximum rupees rupee rs inr around about approx roughly minutes minute mins min hour hours " +
  "today tonight now two three four people person office home delivery deliver arrives"
));

function bigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

/** Equal, a prefix ("choco" → "chocolate"), or a likely typo ("panner" → "paneer"). Numbers must match exactly. */
export function tokenMatches(query: string, target: string): boolean {
  if (query === target) return true;
  if (/\d/.test(query) || query.length < 4 || target.length < 4) return false;
  if (target.startsWith(query)) return true;
  const a = bigrams(query);
  const b = bigrams(target);
  let common = 0;
  for (const g of a) if (b.has(g)) common++;
  return (2 * common) / (a.size + b.size) >= 0.65;
}

export function matchedTokens(query: readonly string[], target: readonly string[]): string[] {
  return query.filter((q) => target.some((t) => tokenMatches(q, t)));
}

/** Share of query tokens found in the target, from 0 to 1. */
export function overlap(query: readonly string[], target: readonly string[]): number {
  return query.length ? matchedTokens(query, target).length / query.length : 0;
}

export interface ParsedQuery {
  terms: string[];
  vegOnly?: true;
  jainOnly?: true;
  spiceMin?: number;
  spiceMax?: number;
  maxTotal?: number;
  maxEta?: number;
  excludeAllergens: string[];
}

/**
 * Models often paste the whole request into `query`. Constraint phrases are
 * turned into real filters instead of being ignored or, worse, matched as
 * words ("no peanuts" must not search for peanuts).
 */
export function parseQuery(raw: string): ParsedQuery {
  const out: ParsedQuery = { terms: [], excludeAllergens: [] };
  let q = ` ${raw.toLowerCase()} `;
  const take = (re: RegExp, fn: (m: string[]) => boolean | void) => {
    q = q.replace(re, (...m) => (fn(m as string[]) === false ? m[0] : " "));
  };
  const exclude = (term: string, keepUnknown: boolean) => {
    const found = normalizeAllergens([term]).filter((a) => isCanonical(a) || (keepUnknown && !STOPWORDS.has(tokens(a)[0] ?? "")));
    if (!found.length) return false;
    out.excludeAllergens.push(...found);
  };
  const money = `(?:₹|rs\\.?|inr)?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k\\b)?(?:\\s*(?:rs\\b\\.?|rupees?|inr|bucks|/-))?`;
  const amount = (n: string, k?: string) => Number(n.replace(/,/g, "")) * (k ? 1000 : 1);
  const cap = (m: string[]) => { out.maxTotal ??= amount(m[1]!, m[2]); };

  take(/\bnon[\s-]?veg(etarian)?\b/g, () => {});
  take(/\b(?:not? (?:too |very |so )?spic[ey]|less spicy|without spice|mild)\b/g, () => { out.spiceMax = 2; });
  take(/\b(?:spicy|spiciest|teekha|tikha)\b/g, () => { out.spiceMin = 3; });
  take(/\b(?:no|without) meat\b|\bmeat[\s-]?(?:less|free)\b/g, () => { out.vegOnly = true; });
  take(/\b(?:allergic to|allergy to|no|without)\s+(?:any\s+|added\s+)?(tree nuts?|soy sauce|[a-z]+)/g, (m) => exclude(m[1]!, true));
  take(/\b(tree nut|[a-z]+)[\s-](?:free|allergy)\b/g, (m) => exclude(m[1]!, false));
  take(/\bhalf an hour\b/g, () => { out.maxEta = 30; });
  take(/\b(?:an|one|1) hour\b/g, () => { out.maxEta = 60; });
  take(/\b(\d+)\s*-?\s*min(?:ute)?s?\b/g, (m) => { out.maxEta = Number(m[1]); });
  take(/\b\d+(?:\.\d+)?\s*k(?:m|ms|ilomet(?:er|re)s?)\b/g, () => {});
  // A lower bound must not be mistaken for a limit; there is no such filter, so it is dropped.
  take(new RegExp(`\\b(?:above|over|more than|at least|minimum)\\s*${money}`, "g"), () => {});
  take(new RegExp(`\\b(?:under|below|within|less than|up ?to|max(?:imum)?|budget(?: of| is)?)\\s*(?=₹|rs|inr|\\d[\\d,.])${money}`, "g"), cap);
  take(/(?:₹|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/g, cap);
  take(/\b(\d[\d,]*(?:\.\d+)?)\s*(k\b)?\s*(?:rs\b|rupees?\b|inr\b|bucks\b|\/-)/g, cap);
  take(/\b(?:pure )?veg(?:etarian)?\b/g, () => { out.vegOnly = true; });
  take(/\bjain\b/g, () => { out.jainOnly = true; });
  out.terms = tokens(q).filter((t) => !STOPWORDS.has(t));
  return out;
}

/** "Lemon Rice (Special)" and "Lemon Rice" are the same dish for variety purposes. */
export const baseName = (name: string) => name.replace(/\s*\([^()]*\)\s*$/, "").trim() || name;

/** True when every word of a name appears in the query, so "The Good Place" is found although its words are generic. */
export function containsName(query: readonly string[], name: string): boolean {
  const words = tokens(name);
  return words.length > 0 && words.every((w) => query.includes(w));
}
