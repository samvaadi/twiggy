import { describe, expect, it } from "vitest";
import { fitsSwap, readSwap, swapOptions } from "../lib/genie/swap";

const item = (name: string, unit_price = 300, spice_level = 4, quantity = 1) =>
  ({ dish_id: name, name, quantity, unit_price, line_total: unit_price * quantity, veg_type: "veg" as const, spice_level, allergens: [] });
const paneer = item("Chilli Paneer (Large)");

describe("which messages are a swap", () => {
  it.each([
    "swap the paneer for something less spicy", "Can you replace it with something milder?", "something less spicy instead",
    "actually, not so spicy please", "change it to a masala dosa", "make it less spicy",
    "paneer hata ke kuch kam teekha kar do", "iski jagah kuch kam spicy", "paneer badal do", "कुछ कम तीखा दो", "पनीर की जगह दाल",
  ])("%s", (text) => { expect(readSwap(text, [paneer])?.item).toBe(paneer); });

  it.each([
    "make it two", "change it to two", "change it to 2 plates please", "do kar do", "yes", "no", "how spicy is it?", "make it the large one instead",
    "change my address to MG Road", "add something less spicy too", "swap the restaurant", "ek aur kar do", "cancel it", "haan kar do",
  ])("not: %s", (text) => { expect(readSwap(text, [paneer])).toBeNull(); });

  it("needs something in the cart", () => { expect(readSwap("something less spicy instead", [])).toBeNull(); });

  it("reads what the new dish should be", () => {
    expect(readSwap("something cheaper instead", [paneer])).toMatchObject({ cheaper: true, milder: false });
    expect(readSwap("kuch sasta aur kam teekha", [paneer])).toMatchObject({ cheaper: true, milder: true });
    expect(readSwap("swap the paneer for two dosas", [paneer])).toMatchObject({ newQuantity: true, milder: false });
    expect(readSwap("swap the paneer for a dosa", [paneer])).toMatchObject({ newQuantity: false });
  });
});

it("finds the dish the user means, and does not guess", () => {
  const dal = item("Dal Fry");
  expect(readSwap("swap the paneer for something else", [dal, paneer])?.item).toBe(paneer);
  expect(readSwap("replace the dal with paneer", [dal, paneer])?.item).toBe(dal);
  expect(readSwap("something less spicy instead", [dal, paneer])).toBeNull();
  expect(readSwap("swap the paneer for dal", [paneer, item("Paneer Biryani")])).toBeNull();
});

describe("which dishes can replace it", () => {
  const dish = (name: string, spice_level: number, price = 200) => ({ name, spice_level, price });
  const swap = readSwap("swap the paneer for something less spicy", [paneer])!;

  it("rejects other sizes of the same dish and dishes that are just as spicy", () => {
    expect(fitsSwap(swap, dish("Chilli Paneer (Combo)", 2))).toBe(false);
    expect(fitsSwap(swap, dish("chilli paneer", 1))).toBe(false);
    expect(fitsSwap(swap, dish("Veg Manchurian", 4))).toBe(false);
    expect(fitsSwap(swap, dish("Veg Pulao", 1))).toBe(true);
  });

  it("prefers a dish without paneer, but has one rather than nothing", () => {
    const [tikka, pulao] = [dish("Paneer Butter Masala", 1), dish("Veg Pulao", 1)];
    expect(swapOptions(swap, [tikka, pulao])).toEqual([pulao]);
    expect(swapOptions(swap, [tikka])).toEqual([tikka]);
  });

  it("compares prices for something cheaper, and allows any other dish when the user names one", () => {
    const cheaper = readSwap("something cheaper instead", [paneer])!;
    expect(swapOptions(cheaper, [dish("Dal", 5, 299), dish("Thali", 1, 300)]).map((d) => d.name)).toEqual(["Dal"]);
    const named = readSwap("change it to paneer tikka", [paneer])!;
    expect(swapOptions(named, [dish("Paneer Tikka", 5, 900)])).toHaveLength(1);
  });
});
