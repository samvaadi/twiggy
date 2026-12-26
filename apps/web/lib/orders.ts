/** Small decisions for the orders tab and the preview card, kept apart from React so they can be tested. */
import type { MenuOutput } from "../../api/src/schemas";
import type { Orders, Preview } from "./types";

export type PastOrder = Orders["orders"][number];

export const isActive = (o: Pick<PastOrder, "status">) => o.status !== "DELIVERED" && o.status !== "CANCELLED";

/**
 * Why an order cannot be repeated as it was, or null. Checked before the cart is touched, so a failed reorder never
 * costs the user the cart they had. The API checks every dish again when it is added.
 */
export function reorderProblem(menu: MenuOutput, items: PastOrder["items"]): string | null {
  if (!menu.restaurant.can_order) return menu.restaurant.cannot_order_reason ?? `${menu.restaurant.name} is not taking orders now.`;
  const missing = items.filter((i) => !menu.dishes.some((d) => d.dish_id === i.dish_id && d.allowed)).map((i) => i.name);
  return missing.length ? `${missing.join(" and ")} no longer ${missing.length === 1 ? "fits" : "fit"} your profile, or ${missing.length === 1 ? "is" : "are"} not on the menu.` : null;
}

export interface QuickReply { label: string; text: string }

/** Common changes to a preview, as ordinary chat messages. With several dishes "something milder" is unclear, so there are none. */
export function quickReplies(preview: Pick<Preview, "items">): QuickReply[] {
  const [item, ...others] = preview.items;
  if (!item || others.length) return [];
  return [
    ...(item.quantity === 1 ? [{ label: "Make it two", text: "Make it two" }] : []),
    ...(item.spice_level > 1 ? [{ label: "Something milder", text: "Something less spicy instead" }] : []),
    { label: "Something cheaper", text: "Something cheaper instead" },
  ];
}
