/**
 * Input and output schemas shared by the MCP tools and the REST routes.
 * Inputs are strict: an unknown argument (a price, an address, a misspelled
 * "quantity") is an error the caller sees, never something silently ignored.
 */
import { z } from "zod";

const restaurantId = z.string().trim().min(1).max(100).describe("restaurant_id copied exactly from a search_restaurants result. Never guess it; search first if you do not have it.");
const dishId = z.string().trim().min(1).max(100).describe("dish_id copied exactly from a search_restaurants or get_menu result. Not a dish name. Never guess it; search again if you do not have it.");
const orderId = z.string().trim().max(100).describe("Order id returned by place_order");
const excludeAllergens = z.array(z.string().max(60)).max(20).optional()
  .describe('Extra allergens the user mentioned in chat, e.g. ["peanut"]. Profile allergens are always excluded.');

export const searchInput = z.strictObject({
  query: z.string().trim().max(200).optional()
    .describe('Dish, cuisine or restaurant name, e.g. "paneer biryani" or "chinese". Typos are fine. Omit to browse.'),
  cuisine: z.string().trim().max(60).optional()
    .describe('Cuisine, e.g. "Chinese". If it is not available, the reply lists the cuisines that are.'),
  veg_only: z.boolean().optional().describe("Only vegetarian dishes. The profile diet is always applied anyway."),
  max_price: z.number().positive().optional().describe("Highest price of one dish in rupees, before the delivery fee"),
  max_total: z.number().positive().optional()
    .describe('Highest total for one dish plus delivery fee, in rupees. Use this for requests like "under ₹300".'),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating, 0 to 5"),
  max_eta_minutes: z.number().positive().optional().describe("Latest delivery time in minutes from now"),
  spice_min: z.number().int().min(0).max(5).optional().describe('Lowest spice level, 0 to 5. "Spicy" means 3 or more.'),
  spice_max: z.number().int().min(0).max(5).optional().describe('Highest spice level, 0 to 5. "Mild" means 2 or less.'),
  exclude_allergens: excludeAllergens,
  open_now: z.boolean().default(true).describe("Only restaurants taking orders now"),
  sort_by: z.enum(["relevance", "price", "eta", "rating"]).default("relevance"),
  limit: z.number().int().min(1).max(20).default(5).describe("Number of restaurants to return"),
});
export type SearchInput = z.output<typeof searchInput>;

export const menuInput = z.strictObject({
  restaurant_id: restaurantId,
  query: z.string().trim().max(100).optional().describe('Only dishes matching these words, e.g. "dosa"'),
  exclude_allergens: excludeAllergens,
  include_unsafe: z.boolean().default(false)
    .describe("Also list dishes that break the user's diet or allergens, marked allowed=false. They can never be ordered."),
});
export type MenuInput = z.output<typeof menuInput>;

/** A sanity limit against typos, high enough for office orders. */
export const MAX_QTY = 100;
export const addInput = z.strictObject({
  dish_id: dishId,
  quantity: z.number().int().min(1).max(MAX_QTY).default(1).describe("How many to add to what is already in the cart (1 to 100)"),
});
export const updateInput = z.strictObject({
  dish_id: dishId,
  quantity: z.number().int().min(0).max(MAX_QTY).describe("The new quantity (replaces the old one). 0 removes the dish."),
});
export const removeInput = z.strictObject({ dish_id: dishId });
export const placeInput = z.strictObject({
  confirmation_id: z.string().trim().max(200).describe("The confirmation_id returned by preview_order"),
  high_value_ack: z.boolean().optional()
    .describe("Only for orders above ₹2,000. Set to true only after place_order returned HIGH_VALUE_CONFIRMATION_REQUIRED and the user then said yes again."),
});
export const trackInput = z.strictObject({ order_id: orderId.optional().describe("Order id. Omit for the latest order.") });
export const cancelInput = z.strictObject({ order_id: orderId });
export const listOrdersInput = z.strictObject({ limit: z.number().int().min(1).max(20).default(5) });
export const noInput = z.strictObject({});

// ---------- Outputs ----------

const vegType = z.enum(["veg", "egg", "nonveg"]);
const status = z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]);

export const dishOut = z.object({
  dish_id: z.string(), name: z.string(), price: z.number(),
  total_with_delivery: z.number().describe("Price of one portion plus the delivery fee"),
  veg_type: vegType, jain_friendly: z.boolean(), spice_level: z.number(), allergens: z.array(z.string()),
  rating: z.number(), eta_minutes: z.number(),
});
const restaurantOut = z.object({
  restaurant_id: z.string(), name: z.string(), cuisine: z.string(), rating: z.number(), price_band: z.number(),
  distance_km: z.number(), delivery_fee: z.number(), is_open: z.boolean(), open_hours: z.string(),
});
const restaurantHit = restaurantOut.extend({
  eta_minutes: z.number().describe("Fastest matching dish"),
  matching_dish_count: z.number(), dishes: z.array(dishOut),
});
export const searchOutput = z.object({
  message: z.string(), city: z.string(), budget: z.number().describe("The user's default budget per order"),
  applied_filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])),
  restaurants: z.array(restaurantHit),
  total_restaurants: z.number(),
  excluded: z.object({ diet: z.number(), allergen: z.number(), closed: z.number() }).describe("Matching dishes hidden, by reason"),
  unmatched_terms: z.array(z.string()).describe("Query words that matched nothing"),
  did_you_mean: z.array(z.object({ restaurant_id: z.string(), name: z.string(), cuisine: z.string() })),
  alternatives: z.array(restaurantHit).describe("Safe dishes that meet every filter except the query. Only filled when nothing matched."),
});
export type SearchOutput = z.output<typeof searchOutput>;
export type RestaurantHit = z.output<typeof restaurantHit>;

export const menuOutput = z.object({
  message: z.string(),
  restaurant: restaurantOut.extend({ city: z.string(), can_order: z.boolean(), cannot_order_reason: z.string().nullable() }),
  dishes: z.array(dishOut.extend({ allowed: z.boolean(), blocked_reasons: z.array(z.string()) })),
  hidden_unsafe_count: z.number(),
});
export type MenuOutput = z.output<typeof menuOutput>;

export const cartOutput = z.object({
  message: z.string(),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }).nullable(),
  items: z.array(z.object({
    dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number(),
    veg_type: vegType, spice_level: z.number(), allergens: z.array(z.string()),
  })),
  item_count: z.number(), subtotal: z.number(), delivery_fee: z.number(), total: z.number(), eta_minutes: z.number(),
  budget: z.number(), over_budget: z.boolean(), high_value: z.boolean(),
  warnings: z.array(z.string()),
});
export type CartOutput = z.output<typeof cartOutput>;

export const previewOutput = cartOutput.extend({
  confirmation_id: z.string(), expires_at: z.string(), delivery_address: z.string(), requires_high_value_ack: z.boolean(),
  next_step: z.string(),
});
export type PreviewOutput = z.output<typeof previewOutput>;

export const orderOutput = z.object({
  message: z.string(), order_id: z.string(), status,
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number() })),
  subtotal: z.number(), delivery_fee: z.number(), total: z.number(), delivery_address: z.string(),
  placed_at: z.string(), eta_minutes: z.number(), minutes_remaining: z.number(), can_cancel: z.boolean(),
  history: z.array(z.object({ status, at: z.string() })),
});
export type OrderOutput = z.output<typeof orderOutput>;

export const listOrdersOutput = z.object({
  message: z.string(),
  orders: z.array(z.object({
    order_id: z.string(), status, restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
    items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number() })),
    total: z.number(), placed_at: z.string(),
  })),
  usual: z.object({
    restaurant_id: z.string(), restaurant_name: z.string(), times_ordered: z.number(),
    dishes: z.array(z.object({ dish_id: z.string(), name: z.string(), usual_quantity: z.number() })),
  }).nullable().describe("The user's most frequent restaurant and dishes there, from past orders"),
});
export type ListOrdersOutput = z.output<typeof listOrdersOutput>;

export const profileOutput = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]), allergens: z.array(z.string()),
  city: z.string(), delivery_address: z.string(), budget: z.number(),
});
