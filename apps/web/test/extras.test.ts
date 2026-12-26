import { describe, expect, it } from "vitest";
import { clockAt, mealAt, mealNamed, MEALS } from "../lib/genie/daytime";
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
    const turn = { approved: null, awaiting: null, previewFirst: false, suggest: false, alreadyAsked: false };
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
