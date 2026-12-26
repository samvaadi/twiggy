import { describe, expect, it } from "vitest";
import type { MenuOutput } from "../../api/src/schemas";
import { readSwap } from "../lib/genie/swap";
import { isYes } from "../lib/genie/policy";
import { isActive, quickReplies, reorderProblem } from "../lib/orders";
import type { Preview } from "../lib/types";

const item = (over: Partial<Preview["items"][number]> = {}) => ({ dish_id: "a", name: "Chilli Tofu", quantity: 1, unit_price: 200, line_total: 200, spice_level: 4, veg_type: "veg", ...over }) as Preview["items"][number];
const menu = (over: object = {}, dishes = [{ dish_id: "a", allowed: true }]) => ({ restaurant: { name: "Bowl", can_order: true, cannot_order_reason: null, ...over }, dishes }) as unknown as MenuOutput;
const was = [{ dish_id: "a", name: "Chilli Tofu", quantity: 2 }];

describe("quick replies under a preview", () => {
  it("offers only changes that make sense for the dish", () => {
    expect(quickReplies({ items: [item()] }).map((q) => q.label)).toEqual(["Make it two", "Something milder", "Something cheaper"]);
    expect(quickReplies({ items: [item({ quantity: 2, spice_level: 1 })] }).map((q) => q.label)).toEqual(["Something cheaper"]);
    expect(quickReplies({ items: [item(), item({ dish_id: "b" })] })).toEqual([]);
  });

  it("sends messages Genie understands, and never a yes", () => {
    const sent = quickReplies({ items: [item()] }).map((q) => q.text);
    expect(sent.map((t) => isYes(t, 200))).toEqual([false, false, false]);
    expect(sent.map((t) => { const s = readSwap(t, [item()]); return s && { milder: s.milder, cheaper: s.cheaper }; }))
      .toEqual([null, { milder: true, cheaper: false }, { milder: false, cheaper: true }]);
  });
});

describe("reordering", () => {
  it("allows an order whose dishes are all still available", () => expect(reorderProblem(menu(), was)).toBeNull());
  it("explains a closed restaurant", () => {
    expect(reorderProblem(menu({ can_order: false, cannot_order_reason: "Bowl is closed." }), was)).toBe("Bowl is closed.");
  });
  it("refuses dishes that are gone or no longer safe", () => {
    expect(reorderProblem(menu({}, []), was)).toContain("Chilli Tofu no longer fits");
    expect(reorderProblem(menu({}, [{ dish_id: "a", allowed: false }]), was)).toContain("Chilli Tofu");
  });
  it("counts only unfinished orders as on the way", () => {
    expect((["PLACED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const).map((status) => isActive({ status }))).toEqual([true, true, false, false]);
  });
});
