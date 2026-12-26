import { describe, expect, it } from "vitest";
import { clockAt, dishIdeas, mealAt, mealNamed, MEALS } from "../lib/genie/daytime";
import { favouriteFor, lastOrder, usualOrder } from "../lib/genie/favourites";
import { replyLanguage } from "../lib/genie/language";
import { PREVIEW_REQUEST } from "../lib/genie/policy";
import { buildInstructions } from "../lib/genie/prompt";
import { languageOf, pickVoice, speakable } from "../lib/speech";

const india = (time: string) => new Date(`2026-12-25T${time}:00+05:30`);

describe("time of day", () => {
  it.each([
    ["04:59", "late-night"], ["05:00", "breakfast"], ["10:59", "breakfast"], ["11:00", "lunch"], ["15:59", "lunch"], ["16:00", "snack"],
    ["19:00", "dinner"], ["22:59", "dinner"], ["23:00", "late-night"], ["00:30", "late-night"],
  ])("%s in India is %s", (time, meal) => expect(mealAt(india(time))).toBe(meal));

  it.each([["a filling dinner please", "dinner"], ["get me a light jain lunch", "lunch"], ["Nashte mein kuch halka", "breakfast"], ["Shaam ke liye kuch chatpata", "snack"],
    ["Suggest a late-night bite for right now", "late-night"], ["मुझे नाश्ता चाहिए", "breakfast"], ["something nice", undefined], ["masala dosa", undefined]])("%j names %s", (text, meal) => expect(mealNamed(text)).toBe(meal));

  it("tells the model the Indian time and what suits it", () => {
    const profile = { diet: "veg", allergens: [], city: "X", address: "Y", budget: 500 };
    const turn = { approved: null, awaiting: null, previewFirst: false, suggest: false, offered: [], alreadyAsked: false };
    const text = buildInstructions(profile, { restaurant: null, items: [], total: 0 } as never, undefined, turn, india("08:05"), "Hinglish");
    expect(clockAt(india("08:05"))).toBe("8:05 AM");
    expect(text).toContain("8:05 AM in India: breakfast time");
    expect(text).toContain(MEALS.breakfast.suits);
    // The order to choose without asking belongs only to turns where the user asked for that.
    expect(text).not.toContain("wants you to choose");
    expect(buildInstructions(profile, { restaurant: null, items: [], total: 0 } as never, undefined, { ...turn, suggest: true }, india("08:05"), "English")).toContain("wants you to choose");
    expect(text).toContain("whole reply in Hinglish");
  });
});

it("has dish ideas for a meal, but no filling ones for a light lunch", () => {
  expect(dishIdeas("dinner", "a filling dinner")).toBe(MEALS.dinner.dishes);
  expect(dishIdeas("lunch", "a light lunch")).toEqual([]);
  expect(dishIdeas("breakfast", "a light breakfast")).toBe(MEALS.breakfast.dishes);
});

describe("favourites", () => {
  const order = (at: string, dishes: string[], status = "DELIVERED", quantity = 1) => ({
    order_id: at, status, restaurant: { restaurant_id: "r", name: "R" }, total: 1, placed_at: new Date(`${at}:00+05:30`).toISOString(), items: dishes.map((d) => ({ dish_id: d, name: d, quantity })),
  }) as Parameters<typeof usualOrder>[0][number];
  const ids = (f: ReturnType<typeof usualOrder>) => f?.items.map((i) => i.dish_id) ?? null;
  const now = india("20:00");

  it("finds the most repeated order, with its latest quantities", () => {
    const past = [order("2026-12-24T13:00", ["x"]), order("2026-12-23T20:00", ["b", "a"], "DELIVERED", 2), order("2026-12-22T20:00", ["a", "b"])];
    expect(usualOrder(past)?.items).toEqual([{ dish_id: "b", name: "b", quantity: 2 }, { dish_id: "a", name: "a", quantity: 2 }]);
    expect(ids(lastOrder(past))).toEqual(["x"]);
  });
  it("uses the latest order when nothing repeats, and ignores cancelled ones", () => {
    expect(ids(usualOrder([order("2026-12-24T13:00", ["x"]), order("2026-12-23T13:00", ["y"])]))).toEqual(["x"]);
    const cancelled = [order("2026-12-24T13:00", ["x"], "CANCELLED"), order("2026-12-23T13:00", ["x"], "CANCELLED"), order("2026-12-22T13:00", ["y"])];
    expect(ids(usualOrder(cancelled))).toEqual(["y"]);
    expect(ids(lastOrder(cancelled))).toEqual(["y"]);
    expect(usualOrder([])).toBeNull();
    expect(lastOrder([])).toBeNull();
  });
  it("needs a dish twice at the same time of day, and not in the last hours", () => {
    const past = [order("2026-12-24T20:30", ["a", "c"]), order("2026-12-23T19:30", ["a"]), order("2026-12-22T13:00", ["b"]), order("2026-12-21T20:00", ["b"])];
    expect(ids(favouriteFor("dinner", past, now))).toEqual(["a"]);
    expect(favouriteFor("lunch", past, now)).toBeNull();
    expect(favouriteFor("dinner", [order("2026-12-25T19:30", ["a"]), ...past], now)).toBeNull();
  });
});

describe("reply language", () => {
  const chat = (...texts: string[]) => replyLanguage(texts.map((text, i) => ({ id: String(i), role: "user", parts: [{ type: "text", text }] })));
  it.each([
    ["kuch spicy chahiye 300 ke andar", "Hinglish"], ["Kuch meetha", "Hinglish"], ["ek aur kar do", "Hinglish"], ["haan", "Hinglish"], ["मुझे मसाला डोसा चाहिए", "Hindi"],
    ["one masala dosa please", "English"], ["aloo paratha and dal makhani", "English"], ["do you have paneer?", "English"], ["make it two", "English"], ["yes", "English"],
  ])("%j is %s", (text, language) => expect(chat(text)).toBe(language));

  it("keeps the language of the chat after a bare answer or a button", () => {
    for (const bare of ["yes", "Yes, place the order", "ok", "No, don't order this", "Yes, confirm ₹2,500", PREVIEW_REQUEST]) expect(chat("kuch teekha", bare)).toBe("Hinglish");
    expect(chat("kuch teekha", "make it two please")).toBe("English");
  });
});

describe("reading replies aloud", () => {
  it("says prices as words, and drops markup and emoji", () => {
    expect(speakable("**Veg Thali** is ₹1,240 🎉. Shall I order?\n- One\n• Two")).toEqual(["Veg Thali is 1240 rupees.", "Shall I order?", "One", "Two"]);
    expect(speakable("कुल ₹240 है। ऑर्डर कर दूँ?")).toEqual(["कुल 240 रुपये है।", "ऑर्डर कर दूँ?"]);
    expect(speakable("👍")).toEqual([]);
  });
  it("uses a Hindi voice for Devanagari, and the spoken language otherwise", () => {
    expect(languageOf("ऑर्डर कर दूँ?", "en-IN")).toBe("hi-IN");
    expect(languageOf("Order kar doon?", "hi-IN")).toBe("hi-IN");
    expect(languageOf("Shall I order?", "en-IN")).toBe("en-IN");
  });
  it("prefers the Indian voice, and never reads Hindi with another language's voice", () => {
    const voices = [{ lang: "en-US" }, { lang: "en_IN" }];
    expect(pickVoice(voices, "en-IN")).toBe(voices[1]);
    expect(pickVoice([voices[0]!], "en-IN")).toBe(voices[0]);
    expect(pickVoice(voices, "hi-IN")).toBeUndefined();
  });
});
