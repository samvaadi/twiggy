/**
 * Which dishes the user named, and whether each one is in the cart. An order comes from one restaurant, so with several
 * dishes the model used to take the best restaurant for the first and lose the others, or put them all in one search.
 * Code keeps the list here instead. It only informs and orders the steps: the server still checks every dish.
 */
import { containsName, matchedTokens, parseQuery, tokens } from "../../../api/src/domain/search";
import type { CartOutput, SearchOutput } from "../../../api/src/schemas";
import { plain } from "./policy";

type Hit = SearchOutput["restaurants"][number];
type Dish = Hit["dishes"][number];
/** Runs one search with the user's other limits. */
export type Search = (query: string) => Promise<SearchOutput | undefined>;

interface Named { label: string; terms: string[]; /** The closest dish at each restaurant that sells it. */ at: Map<string, { restaurant: string; dish: Dish }> }

const MAX_PARTS = 6;
/** The words between two dishes. "And" and "with" can also be part of one name ("Fish and Chips"). */
const JOIN = /\b(?:and|with|n|aur)\b|&|\+/i;
const SPLIT = /([,;.!?\n]+|\b(?:and|with|n|aur|plus|also|then|along)\b|&|\+)/i;
/** Parts that name something the user does not want, does not want yet, or leaves open. */
const NOT_WANTED = /\b(no|not|non|don'?t|dont|without|except|avoid|allerg\w*|intoleran\w*|remove|instead|swap|replace|change|cancel|hate|had|ate|or|either|ya|nahi|nahin|mat|bina|hata\w*|extra|toppings?)\b/i;
/** "Greek food" is a cuisine, even where someone sells a "Greek Salad". */
const A_KIND = /\b(food|cuisine|restaurants?|places?|khana)\b/i;
/** Sizes, measures and small talk that no dish needs to have in its name. */
const FILLER = new Set(tokens("small medium regular large big bowl plate cup glass side serving portion order orders piece first second third final last maybe just only thinking was so actually hello hi hey "
  + "one five six seven eight nine ten dozen couple few some ek do teen char chaar paanch"));
/** Alone, these describe a wish and not a dish, although "Hot and Sour Soup" contains two of them. */
const TASTE = new Set(tokens("hot cold sour sweet dessert tangy salty crispy crunchy healthy filling heavy veg drink"));

const termsOf = (text: string) => parseQuery(text).terms.filter((t) => !FILLER.has(t) && !/^\d+$/.test(t));
const within = (a: string[], b: string[]) => a.every((t) => b.includes(t));

/** The dish at this restaurant that has every word, with the shortest name first. Words may also come from the cuisine. */
function closest(terms: string[], r: Hit, exact: boolean): Dish | undefined {
  const matched = (words: string[]) => (exact ? terms.filter((t) => words.includes(t)) : matchedTokens(terms, words)).length;
  return r.dishes.filter((d) => matched(tokens(d.name)) > 0 && matched([...tokens(d.name), ...tokens(r.cuisine)]) === terms.length)
    .sort((a, b) => tokens(a.name).length - tokens(b.name).length)[0];
}

function readHits(label: string, terms: string[], found: SearchOutput | undefined, exact: boolean): Named {
  const at: Named["at"] = new Map();
  for (const r of found?.restaurants ?? []) {
    const dish = closest(terms, r, exact);
    if (dish) at.set(r.restaurant_id, { restaurant: r.name, dish });
  }
  return { label, terms, at };
}

/** Finds the dishes in the user's own words, so one is not lost when the model does not search for it. */
async function readParts(text: string, search: Search): Promise<Named[]> {
  const split = text.split(SPLIT);
  const parts = split.flatMap((words, i) => (i % 2 ? [] : [{ words: words.trim(), joined: JOIN.test(split[i - 1] ?? "") }])).filter((p) => p.words);
  const usable = parts.map((p) => ({ ...p, terms: NOT_WANTED.test(p.words) || A_KIND.test(p.words) ? [] : termsOf(p.words) }))
    .map((p) => (p.terms.every((t) => TASTE.has(t)) ? { ...p, terms: [] } : p));
  if (usable.filter((p) => p.terms.length).length < 2) return [];
  const look = async (words: string, terms: string[]) => {
    const label = words.split(/\s+/).filter((w) => tokens(w).some((t) => terms.includes(t))).join(" ");
    return readHits(label, terms, await search(terms.join(" ")), true);
  };
  const first = usable.slice(0, MAX_PARTS);
  const [alone, pairs] = await Promise.all([
    Promise.all(first.map((p) => (p.terms.length ? look(p.words, p.terms) : null))),
    // "Fish and chips" is one dish if a dish is called that.
    Promise.all(first.map(async (p, i) => {
      const before = first[i - 1];
      if (!p.joined || !p.terms.length || !before?.terms.length) return null;
      const pair = await look(`${before.words} and ${p.words}`, [...new Set([...before.terms, ...p.terms])]);
      for (const [id, { dish }] of pair.at) if (!JOIN.test(dish.name)) pair.at.delete(id);
      return pair.at.size ? pair : null;
    })),
  ]);
  return first.flatMap((_, i) => (pairs[i] ? [pairs[i]] : pairs[i + 1] ? [] : alone[i] ? [alone[i]] : []));
}

export class NamedDishes {
  private parts?: Promise<Named[]>;
  private readonly searched: Named[] = [];
  private known: Named[] = [];
  private refusedOnce = false;
  private readonly askedFor = new Set<string>();

  /**
   * @param text what the user just said
   * @param earlier the request it answers, when it only agrees ("yes, both of them")
   * @param cartAt the restaurant that the cart is already from
   */
  constructor(private readonly text: string, private readonly earlier: string | undefined, private readonly cartAt: string | undefined) {}

  private get words() { return plain(`${this.text} ${this.earlier ?? ""}`); }

  /** Whether a search is for something the user said, and not for the model's own idea. */
  isWanted(query: string | undefined): query is string {
    return !!query && plain(query).split(" ").some((w) => w.length > 2 && this.words.includes(w));
  }

  /** Reads one of the model's searches. `found` must hold every match, because the restaurant that has all dishes may be far down. */
  async searchedFor(query: string, found: SearchOutput, search: Search): Promise<void> {
    this.parts ??= readParts(this.text, search).then((own) => (own.some((p) => p.at.size) || !this.earlier ? own : readParts(this.earlier, search)));
    const parts = await this.parts;
    const terms = termsOf(query);
    const entry = readHits(query, terms, found, false);
    const mentioned = plain(query).split(" ").filter((w) => w.length > 2);
    const inFull = mentioned.every((w) => this.words.includes(w));
    // A dish the model thought of after a failed search ("chicken soup" for "chicken tikka") is not one the user named.
    const retry = !inFull && this.searched.some((n) => n.terms.some((t) => terms.includes(t)));
    const isRestaurant = !entry.at.size && found.restaurants.some((r) => containsName(terms, r.name));
    // Several dishes in one search: each counts, also those that nobody sells.
    const inside = entry.at.size ? [] : parts.filter((p) => p.terms.length && within(p.terms, terms));
    if (inside.length) this.searched.push(...inside);
    else if (terms.length && !retry && !isRestaurant && !terms.every((t) => TASTE.has(t))) this.searched.push(entry);
    const all = [...this.searched, ...parts.filter((p) => p.at.size)];
    // "Burger" is dropped when "cheese burger" is there too, and so is the same dish found twice.
    this.known = all.filter((n, i) => !all.some((o, j) => i !== j && within(n.terms, o.terms) && (o.terms.length > n.terms.length || j < i)));
  }

  /** True when the last search found no dish with the name that was asked for, only similar ones. */
  onlySimilar(query: string, found: SearchOutput): boolean {
    const terms = termsOf(query);
    return terms.length > 1 && found.restaurants.length > 0 && !this.several
      && !found.restaurants.some((r) => closest(terms, r, false) || containsName(terms, r.name));
  }

  private get several() { return this.known.length > 1; }

  /** Restaurants by how many of the dishes they have. The one the cart is from comes first among equals. */
  private places() {
    const ids = [...new Set(this.known.flatMap((n) => [...n.at.keys()]))];
    return ids.map((id) => ({ id, name: this.known.find((n) => n.at.has(id))!.at.get(id)!.restaurant, has: this.known.filter((n) => n.at.has(id)), lacks: this.known.filter((n) => !n.at.has(id)) }))
      .sort((a, b) => b.has.length - a.has.length || Number(b.id === this.cartAt) - Number(a.id === this.cartAt));
  }

  /** What a search result adds when the user named several dishes: where they can be ordered together. */
  plan(): object | null {
    if (!this.several) return null;
    const names = this.known.map((n) => n.label).join(", ");
    const places = this.places();
    const view = (p: (typeof places)[number]) => ({
      restaurant_id: p.id, name: p.name,
      dishes: p.has.map((n) => { const { dish } = n.at.get(p.id)!; return { searched_for: n.label, dish_id: dish.dish_id, name: dish.name, price: dish.price }; }),
      ...(p.lacks.length && { does_not_have: p.lacks.map((n) => n.label) }),
    });
    const complete = places.filter((p) => !p.lacks.length);
    if (complete.length) {
      return { one_restaurant_for_all: complete.slice(0, 3).map(view), note: `These restaurants have all of: ${names}. The user named them together, so add every one of them from one of these restaurants, with the quantity they said for each. Ask nothing first.` };
    }
    return { one_restaurant_for_all: [], closest: places.slice(0, 2).map(view), note: `No single restaurant has all of: ${names}. An order comes from one restaurant. Add what the first restaurant under \`closest\` has, and say what cannot be included.` };
  }

  /** Why a dish should not be added yet: another restaurant has it together with everything else. Said once, so the model can insist. */
  elsewhere(dishId: string): string | null {
    if (this.refusedOnce || this.cartAt || !this.several) return null;
    const at = this.known.flatMap((n) => [...n.at]).find(([, p]) => p.dish.dish_id === dishId);
    const complete = this.places().filter((p) => !p.lacks.length);
    if (!at || !complete.length || complete.some((p) => p.id === at[0]) || containsName(tokens(this.text), at[1].restaurant)) return null;
    this.refusedOnce = true;
    return `${at[1].restaurant} does not have everything the user named. Add the dishes from one of these instead: ${JSON.stringify(this.plan())}`;
  }

  /** The named dishes that a cart does not hold. */
  private absent(cart: Pick<CartOutput, "items">): Named[] {
    if (!this.several) return [];
    return this.known.filter((n) => !cart.items.some((i) => [...n.at.values()].some((p) => p.dish.dish_id === i.dish_id) || matchedTokens(n.terms, tokens(i.name)).length === n.terms.length));
  }

  /** Named dishes that are not in the cart although its restaurant has them. */
  stillToAdd(cart: Pick<CartOutput, "items" | "restaurant">) {
    const id = cart.restaurant?.restaurant_id;
    return id ? this.absent(cart).flatMap((n) => { const p = n.at.get(id); return p ? [{ named: n.label, dish_id: p.dish.dish_id, name: p.dish.name, price: p.dish.price }] : []; }) : [];
  }

  /** Whether the model must add another dish before the preview. Once per dish, so a refused one cannot hold up the reply. */
  mustAdd(cart: Pick<CartOutput, "items" | "restaurant">): boolean {
    const next = this.stillToAdd(cart).find((d) => !this.askedFor.has(d.dish_id));
    if (next) this.askedFor.add(next.dish_id);
    return !!next;
  }

  /** For the preview: what the user named and will not get. */
  notIncluded(cart: Pick<CartOutput, "items">): string[] { return this.absent(cart).map((n) => n.label); }
}
