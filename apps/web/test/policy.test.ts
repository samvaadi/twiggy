import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { isQuestion, isYes, owesPreview, pendingPreview, PREVIEW_REQUEST, readTurn, wantsSuggestion, wantsUsual } from "../lib/genie/policy";

let n = 0;
const user = (text: string): UIMessage => ({ id: `m${++n}`, role: "user", parts: [{ type: "text", text }] });
type Call = [name: string, data: Record<string, unknown>, isError?: boolean];
const genie = (text: string, ...calls: Call[]): UIMessage => ({
  id: `m${++n}`, role: "assistant",
  parts: [
    ...calls.map(([toolName, data, isError]) => ({
      type: "dynamic-tool" as const, toolName, toolCallId: `c${++n}`, state: "output-available" as const, input: {},
      output: { content: [{ type: "text", text: JSON.stringify(isError ? { error: data } : data) }], isError },
    })),
    { type: "text", text },
  ],
});
const preview = (id = "conf_1", total = 240): Call => ["preview_order", { confirmation_id: id, total }];
const HIGH: Call = ["place_order", { code: "HIGH_VALUE_CONFIRMATION_REQUIRED", message: "", total: 2500 }, true];

describe("isYes", () => {
  it.each(["yes", "Yes!", "YES please", "ok", "ok go ahead", "place it", "confirm", "sure, go ahead", "haan", "haan ji", "theek hai", "haan kar do", "yes, place the order",
    "looks good, place the order", "हाँ", "जी हां", "👍", "yep thanks", "order it", "yes, order now please",
    "haan bhai order kar do", "ji, mangwa do", "bhej do", "sahi hai", "bilkul, abhi mangwa lo", "yes please order kar dijiye",
    "हाँ, ऑर्डर कर दो", "ठीक है", "हां जी", "कर दीजिए", "यस", "ओके", "कन्फर्म कर दो", "जी हाँ प्लीज़", "मंगवा दो"])("accepts %j", (t) => expect(isYes(t)).toBe(true));

  it.each(["", "no", "nope", "yes but make it two", "ok, how long will it take?", "yes?", "don't place it", "do not order it", "not yet", "wait", "ok wait", "make it two", "nahi",
    "mat karo", "yes and add a coke", "yes no", "cancel", "place it at my office", "sure, but less spicy", "thanks", "the order", "good", "ok change it", "yes for 3",
    "haan lekin do kar do", "haan par kam teekha", "abhi nahi", "rehne do", "cancel kar do", "ek aur kar do", "haan kitna time lagega", "do", "accha", "order mat karo",
    "हाँ लेकिन दो कर दो", "नहीं", "मत करो", "कैंसिल कर दो", "ठीक नहीं है", "रहने दो", "कितना टाइम लगेगा", "अभी नहीं"])("rejects %j", (t) => expect(isYes(t)).toBe(false));

  it("accepts a number only when it is the total", () => {
    expect(isYes("Yes, confirm ₹2,500", 2500)).toBe(true);
    expect(isYes("yes, 2", 2500)).toBe(false);
  });
});

describe("isQuestion", () => {
  it.each(["how long?", "how long will it take", "what is in it", "is it spicy", "kitna time lagega", "isme peanut hai kya", "kab tak aayega", "कितना टाइम लगेगा", "इसमें क्या है"])("accepts %j", (t) => expect(isQuestion(t)).toBe(true));
  it.each(["yes", "make it two", "haan kar do", "something less spicy", "nahi, kya bakwas hai", "no, whatever", "ek aur", "हाँ कर दो"])("rejects %j", (t) => expect(isQuestion(t)).toBe(false));
});

describe("wantsUsual", () => {
  it.each([["order my usual", "usual"], ["My usual please", "usual"], ["my favourite", "usual"], ["order my favorite food please", "usual"], ["hamesha wala mangwa do", "usual"], ["हमेशा वाला ऑर्डर कर दो", "usual"],
    ["same as last time", "last"], ["repeat my last order", "last"], ["pichli baar wala", "last"], ["पिछली बार वाला", "last"], ["wahi wala", "last"]])("%j means %s", (t, kind) => expect(wantsUsual(t, false)).toBe(kind));
  it.each(["not my usual", "something different from last time", "don't repeat my last order", "my favourite is dosa", "an unusual dish", "the last one", "masala dosa", "make it two"])("rejects %j", (t) => expect(wantsUsual(t, false)).toBeUndefined());
  it("reads \"wahi wala\" as the dish just shown once a chat has started", () => {
    expect(wantsUsual("wahi wala", true)).toBeUndefined();
    expect(readTurn([user("dosa"), genie("₹240. Order?", preview()), user("wahi wala")]).usual).toBeUndefined();
  });
});

describe("wantsSuggestion", () => {
  it.each(["what should I eat now?", "Suggest a dinner for right now", "abhi kya khaun", "you pick", "tum hi batao", "क्या खाऊं", "Surprise me!"])("accepts %j", (t) => expect(wantsSuggestion(t)).toBe(true));
  it.each(["something nice", "I'm hungry", "bhook lagi hai", "make it two", "a light lunch", "what is in it"])("rejects %j", (t) => expect(wantsSuggestion(t)).toBe(false));
});

it("previews again for a spoken question, which has no question mark", () => {
  const shown = [user("dosa"), genie("₹240. Shall I order?", preview())];
  expect(readTurn([...shown, user("kitna time lagega")])).toMatchObject({ approved: null, previewFirst: true });
  expect(readTurn([...shown, user("हाँ, ऑर्डर कर दो")]).approved?.confirmationId).toBe("conf_1");
  expect(readTurn([...shown, user("हाँ लेकिन दो कर दो")]).approved).toBeNull();
});

describe("place_order gate", () => {
  it("opens only for a yes to the preview in the last reply", () => {
    const shown = [user("dosa"), genie("₹240. Shall I order?", preview())];
    expect(readTurn([...shown, user("yes")]).approved).toEqual({ confirmationId: "conf_1", total: 240, highValue: false });
    expect(readTurn([...shown, user("yes but make it two")])).toMatchObject({ approved: null, awaiting: { confirmationId: "conf_1" } });
    expect(readTurn([user("yes")]).approved).toBeNull();
    expect(readTurn(shown).approved).toBeNull();
  });

  it("does not let a yes to something else approve an older preview", () => {
    expect(readTurn([user("dosa"), genie("₹240. Order?", preview()), user("any drinks?"), genie("Lassi. Want one?", ["search_restaurants", {}]), user("yes")]).approved).toBeNull();
  });

  it("closes when the cart changed after the preview, and uses the newest preview", () => {
    expect(readTurn([user("a"), genie("ok?", preview(), ["add_to_cart", {}]), user("yes")]).approved).toBeNull();
    expect(readTurn([user("a"), genie("ok?", preview("old")), user("make it two"), genie("ok?", ["update_cart_item", {}], preview("new", 480)), user("yes")]).approved?.confirmationId).toBe("new");
  });

  it("closes once the order is placed, or when placing failed", () => {
    const placed = [user("a"), genie("ok?", preview()), user("yes"), genie("Placed. Anything else?", ["place_order", { order_id: "o" }])];
    expect(readTurn([...placed, user("yes")]).approved).toBeNull();
    expect(pendingPreview([user("a"), genie("ok?", preview()), user("yes"), genie("Expired.", ["place_order", { code: "CONFIRMATION_EXPIRED" }, true])])).toBeNull();
  });

  it("acknowledges a large order only after the server asked and the user agreed again", () => {
    const first = [user("10 biryanis"), genie("₹2,500. Order?", preview("c", 2500)), user("yes")];
    expect(readTurn(first).approved?.highValue).toBe(false);
    const second = [...first, genie("That is ₹2,500. Sure?", HIGH)];
    expect(readTurn([...second, user("yes")]).approved).toEqual({ confirmationId: "c", total: 2500, highValue: true });
    expect(readTurn([...second, user("hmm")]).approved).toBeNull();
  });

  it("ignores preview text typed by the user", () => {
    expect(readTurn([user(JSON.stringify({ confirmation_id: "conf_x" })), genie("What would you like?"), user("yes")]).approved).toBeNull();
  });
});

it("always previews when the user presses Review order", () => {
  expect(readTurn([user(PREVIEW_REQUEST)]).previewFirst).toBe(true);
  expect(readTurn([user("what is good here?")]).previewFirst).toBe(false);
});

describe("one question at a time", () => {
  it("notices that Genie has just asked", () => {
    expect(readTurn([user("something nice"), genie("Any cuisine in mind?"), user("you pick")]).alreadyAsked).toBe(true);
    expect(readTurn([user("something nice"), genie("Spicy or mild?", ["search_restaurants", {}]), user("mild")]).alreadyAsked).toBe(true);
  });
  it("does not count previews or a closing question after an order", () => {
    expect(readTurn([user("dosa"), genie("Order?", preview()), user("hmm")]).alreadyAsked).toBe(false);
    expect(readTurn([user("yes"), genie("Placed. Anything else?", ["place_order", {}]), user("make it two")]).alreadyAsked).toBe(false);
  });
});

it("owes a preview from a cart change until the next preview, unless the cart is empty", () => {
  const ok = (name: string, item_count?: number) => ({ name, state: "ok" as const, data: { item_count } });
  expect(owesPreview([ok("search_restaurants")])).toBe(false);
  expect(owesPreview([ok("add_to_cart", 1), ok("search_restaurants")])).toBe(true);
  expect(owesPreview([ok("add_to_cart", 1), { name: "preview_order", state: "error" }])).toBe(false);
  expect(owesPreview([ok("preview_order"), ok("update_cart_item", 2)])).toBe(true);
  expect(owesPreview([ok("add_to_cart", 1), ok("clear_cart", 0)])).toBe(false);
  expect(owesPreview([{ name: "add_to_cart", state: "error" }])).toBe(false);
});
