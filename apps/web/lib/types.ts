/** Shapes the browser uses. They come from the API's own schemas, so a change there fails this app's type check. */
import type { UIMessage } from "ai";
import type { PreviewOutput } from "../../api/src/schemas";

export type { CartOutput as Cart, ListOrdersOutput as Orders, OrderOutput as Order } from "../../api/src/schemas";
/** `not_included` is added by Genie: dishes the user named that this order does not have. */
export type Preview = PreviewOutput & { not_included?: string[] };

export interface Profile { diet: string; allergens: string[]; city: string; address: string; budget: number }
export interface Me { user: { id: string; email: string; name: string; isEval: boolean }; profile: Profile }
/** Shown under each reply. */
export interface ReplyInfo { model?: string; ms?: number; tokens?: number }
export type GenieMessage = UIMessage<ReplyInfo>;

export const DIETS = [
  { id: "veg", label: "Vegetarian" }, { id: "jain", label: "Jain" },
  { id: "eggetarian", label: "Eggetarian" }, { id: "nonveg", label: "Non-vegetarian" },
] as const;
export const ALLERGENS = [
  { id: "peanut", label: "Peanut" }, { id: "tree_nut", label: "Tree nuts" }, { id: "dairy", label: "Dairy" }, { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" }, { id: "egg", label: "Egg" }, { id: "shellfish", label: "Shellfish" },
] as const;

const labels = new Map<string, string>([...DIETS, ...ALLERGENS].map((x) => [x.id, x.label]));
export const labelOf = (id: string) => labels.get(id) ?? id;
