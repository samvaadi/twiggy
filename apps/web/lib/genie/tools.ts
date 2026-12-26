/**
 * What happens around the MCP tools inside Genie: the confirmation gate, better meal searches, honest offers and swaps.
 * The server checks every call again, so nothing here is needed for safety.
 */
import type { ToolSet } from "ai";
import type { CartOutput, MenuOutput, PreviewOutput, SearchOutput } from "../../../api/src/schemas";
import type { NamedDishes } from "./named";
import type { Pending } from "./policy";
import { readOutput, type ToolOutput } from "./results";
import { fitsSwap, type Swap, swapOptions } from "./swap";

type Call = (name: string, args: unknown) => Promise<ToolOutput>;

/** Keeps only dishes with the idea in their own name. The API also matches restaurants, and "Biryani Express" may sell desserts. */
function dishesNamed(idea: string, found: SearchOutput | undefined): SearchOutput["restaurants"] {
  const words = idea.toLowerCase().split(" ");
  return (found?.restaurants ?? []).map((r) => ({ ...r, dishes: r.dishes.filter((d) => words.every((w) => d.name.toLowerCase().includes(w))) })).filter((r) => r.dishes.length);
}

/**
 * When the user named only a meal, the model searches for that word ("dinner") or for a dish it thought of ("thali"),
 * which may not be sold here. This then searches for our own ideas and returns the first one that is. All other filters
 * stay. A dish the user named themselves is never replaced, and the result says what was searched for.
 */
async function searchByIdea(first: ToolOutput, args: unknown, ideas: string[], userText: string, search: (args: unknown) => Promise<ToolOutput>): Promise<ToolOutput> {
  const found = readOutput(first).data as SearchOutput | undefined;
  if (!found || found.applied_filters.cuisine) return first;
  const query = String(found.applied_filters.query ?? "");
  if (query) {
    const words = query.split(" ");
    const ownIdea = words.every((w) => ideas.some((i) => i.includes(w)) && !userText.toLowerCase().includes(w));
    if (!ownIdea || words.some((w) => dishesNamed(w, found).length)) return first;
  }
  // The new query replaces the model's words but keeps the limits it wrote there, which come back as filters.
  const { query: _, ...limits } = args as { query?: string };
  const { max_total, max_eta_minutes, spice_min, spice_max, veg_only, exclude_allergens, jain_only } = found.applied_filters;
  const kept = Object.fromEntries(Object.entries({ max_total, max_eta_minutes, spice_min, spice_max, veg_only, exclude_allergens }).filter(([, v]) => v !== undefined));
  const results = await Promise.all(ideas.map((idea) => search({ ...limits, ...kept, query: jain_only ? `jain ${idea}` : idea })));
  for (const [i, r] of results.entries()) {
    const data = readOutput(r).data as SearchOutput | undefined;
    const restaurants = dishesNamed(ideas[i]!, data);
    if (!restaurants.length) continue;
    const message = `${query ? `No ${query} here, so searched` : "Searched"} for ${ideas[i]}: ${restaurants.length} restaurant(s) have it.`;
    return { ...r, content: [{ type: "text", text: JSON.stringify({ ...data, message, restaurants, total_restaurants: restaurants.length }) }] };
  }
  return first;
}

/** The largest page the search tool allows. */
const ALL = 20;

const withData = (r: ToolOutput, data: object): ToolOutput => ({ ...r, content: [{ type: "text", text: JSON.stringify(data) }] });

/** After a search that found nothing, Genie used to offer "something slightly above ₹150" that did not exist either. */
function onlyRealOffers(r: ToolOutput): ToolOutput {
  const found = readOutput(r).data as SearchOutput | undefined;
  if (!found || found.restaurants.length) return r;
  const rule = found.alternatives.length
    ? "The dishes in `alternatives` are the only ones you may offer, by name and price. Never offer to raise a limit or to look for something else, because nothing else was found."
    : "There is nothing else to offer. Say so, and ask what they would like instead.";
  return withData(r, { ...found, message: `${found.message.split(/ (?:Explain this|Tell the user)/)[0]} ${rule}` });
}

/**
 * Tools for a turn that swaps a dish. The menu shows only real replacements, and adding one also removes the old dish,
 * so a swap is never left half done: if the new dish is refused, the cart is as it was.
 */
function swapTools(run: Call, swap: Swap, restaurantId: string) {
  const refused = new Map<string, string>();
  let menuShown = false;
  let done = false;
  return {
    get_menu: async (args: unknown) => {
      const other = (args as { restaurant_id?: string }).restaurant_id;
      if (menuShown && other && other !== restaurantId) return run("get_menu", args);
      menuShown = true;
      const r = await run("get_menu", { restaurant_id: restaurantId });
      const menu = readOutput(r).data as MenuOutput | undefined;
      if (!menu) return r;
      const dishes = swapOptions(swap, menu.dishes);
      for (const d of menu.dishes) if (!fitsSwap(swap, d)) refused.set(d.dish_id, d.name);
      const kind = `${swap.milder ? "less spicy " : ""}${swap.cheaper ? "cheaper " : ""}`;
      return withData(r, { ...menu, dishes, message: dishes.length
        ? `${dishes.length} ${kind}dishes at ${menu.restaurant.name} can replace ${swap.item.name}.`
        : `No ${kind}dish at ${menu.restaurant.name} can replace ${swap.item.name}. The cart has not changed. Say so and ask one question: keep it, or look at another restaurant?` });
    },
    add_to_cart: async (args: unknown) => {
      const { dish_id, quantity } = args as { dish_id?: string; quantity?: number };
      if (done) return run("add_to_cart", args);
      if (refused.has(String(dish_id))) {
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "NOT_A_SWAP", message: `${refused.get(String(dish_id))} is not what the user asked for. Choose a dish from the get_menu result.` } }) }] };
      }
      const added = await run("add_to_cart", { dish_id, quantity: swap.newQuantity ? quantity ?? swap.item.quantity : swap.item.quantity });
      if (added.isError) return added;
      done = true;
      const removed = await run("remove_from_cart", { dish_id: swap.item.dish_id });
      // An error only means that the model had already removed it.
      const cart = readOutput(removed).data;
      return cart ? withData(removed, { ...cart, message: `Swapped ${swap.item.name} for the new dish. ${String(cart.message ?? "")}`.trim() }) : added;
    },
  };
}

export interface TurnTools {
  /** The preview the user agreed to. Without it, place_order is not offered. */
  approved: Pending | null;
  /** Dishes to search for when the user named only a meal. */
  ideas: string[];
  userText: string;
  swap: { wanted: Swap; restaurantId: string } | null;
  /** The dishes the user named in this turn. */
  named: NamedDishes;
}

/**
 * One search by the model, read together with what the user named. All matches are fetched, because the restaurant that
 * has every dish may be far down each list, but the model sees only as many as it asked for.
 */
async function searchNamed(args: { query: string; cuisine?: string; limit?: number }, named: NamedDishes, run: (args: unknown) => Promise<ToolOutput>): Promise<ToolOutput> {
  const { limit = 5, cuisine, query, ...limits } = args;
  const search = async (q: string) => readOutput(await run({ ...limits, query: q, limit: ALL })).data as SearchOutput | undefined;
  let r = await run({ ...limits, query, cuisine, limit: ALL });
  let found = readOutput(r).data as SearchOutput | undefined;
  if (!found) return r;
  let note = "";
  // The model adds "Thai" to "pad thai", which hides the dish at every restaurant with another label.
  if (cuisine && !found.restaurants.length) {
    const wider = await run({ ...limits, query, limit: ALL });
    const others = readOutput(wider).data as SearchOutput | undefined;
    if (others?.restaurants.length) {
      [r, found] = [wider, others];
      note = ` No restaurant listed as ${cuisine} has it, so these are from other restaurants. That is fine for a dish the user named: do not ask about it.`;
    }
  }
  await named.searchedFor(query, found, search);
  if (named.onlySimilar(query, found)) note += ` No dish is called "${query}"; these are only similar. If you add one, use its real name and say that it is not what they named.`;
  return withData(r, { ...found, message: `${found.message}${note}`, restaurants: found.restaurants.slice(0, Number(limit) || 5), ...named.plan() });
}

/** Tells the model what is missing from a cart it has just changed, or from a preview it is about to describe. */
function withMissing(r: ToolOutput, named: NamedDishes, isPreview: boolean): ToolOutput {
  const cart = readOutput(r).data as (CartOutput & Partial<PreviewOutput>) | undefined;
  if (!cart?.items) return r;
  if (!isPreview) {
    const next = named.stillToAdd(cart);
    return next.length ? withData(r, { ...cart, still_to_add: next, message: `${cart.message} Not finished: add the dishes in still_to_add too, with the quantities the user said.` }) : r;
  }
  const missing = named.notIncluded(cart);
  return missing.length ? withData(r, { ...cart, not_included: missing, message: `${cart.message} Not in this order: ${missing.join(", ")}. Say that plainly and do not use those names for other dishes. Then ask only whether to order what is here.` }) : r;
}

/**
 * Times every call, and gives place_order the confirmation the user agreed to. The model's own
 * arguments for it are ignored, so it can neither mistype the id nor acknowledge a large total for the user.
 */
export function wrapTools(tools: ToolSet, { approved, ideas, userText, swap, named }: TurnTools): ToolSet {
  // One set for the whole turn, because a swap remembers what it has shown and done.
  let swapping: ReturnType<typeof swapTools> | undefined;
  return Object.fromEntries(Object.entries(tools).filter(([name]) => name !== "place_order" || approved).map(([name, tool]) => [name, {
    ...tool,
    execute: async (args: unknown, options: Parameters<NonNullable<typeof tool.execute>>[1]) => {
      const started = performance.now();
      const call: Call = async (n, a) => await tools[n]!.execute!(a as never, options) as ToolOutput;
      if (swap) swapping ??= swapTools(call, swap.wanted, swap.restaurantId);
      let r: ToolOutput;
      if (name === "search_restaurants") {
        const asked = (args ?? {}) as { query?: string };
        r = named.isWanted(asked.query) ? await searchNamed({ ...asked, query: asked.query }, named, (a) => call(name, a)) : await call(name, args);
        if (ideas.length) r = await searchByIdea(r, args, ideas, userText, (a) => call(name, a));
        r = onlyRealOffers(r);
      } else if (name === "place_order") r = await call(name, { confirmation_id: approved!.confirmationId, ...(approved!.highValue && { high_value_ack: true }) });
      else if (swapping && (name === "get_menu" || name === "add_to_cart")) r = await swapping[name](args);
      else {
        const elsewhere = name === "add_to_cart" ? named.elsewhere(String((args as { dish_id?: string }).dish_id)) : null;
        if (elsewhere) r = { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "NOT_ALL_HERE", message: elsewhere } }) }] };
        else r = await call(name, args);
        if (name === "add_to_cart" || name === "preview_order") r = withMissing(r, named, name === "preview_order");
      }
      return { content: r.content, ...(r.isError && { isError: true }), ms: Math.round(performance.now() - started) };
    },
  }])) as ToolSet;
}
