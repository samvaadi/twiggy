/** Which meal it is now. Every Twiggy city is in India, so the clock is always Indian time, wherever the server or browser is. */
export type Meal = "breakfast" | "lunch" | "snack" | "dinner" | "late-night";

interface MealInfo {
  /** The hour this meal starts. It lasts until the next one. */
  from: number;
  greeting: string;
  /** What suits this hour, for Genie. Ideas to search for, not a promise that a restaurant sells them. */
  suits: string;
  /** Example requests on the empty chat screen. */
  starters: string[];
}

export const MEALS: Record<Meal, MealInfo> = {
  breakfast: {
    from: 5, greeting: "Good morning. Time for breakfast.", suits: "light breakfast dishes such as idli, dosa, upma, poha or paratha",
    starters: ["Suggest a breakfast for right now", "A light breakfast under ₹150", "Nashte mein kuch halka", "Something quick, in 30 minutes"],
  },
  lunch: {
    from: 11, greeting: "It's lunch time.", suits: "a filling main such as a thali, rice dish, curry or grain bowl",
    starters: ["Suggest a lunch for right now", "Something spicy under ₹300 in 30 minutes", "Lunch mein kuch halka", "Lunch for two under ₹500"],
  },
  snack: {
    from: 16, greeting: "It's snack time.", suits: "a small evening snack such as chaat, pakora, a roll or pav",
    starters: ["Suggest a snack for right now", "A snack under ₹150", "Shaam ke liye kuch chatpata", "Kuch meetha"],
  },
  dinner: {
    from: 19, greeting: "It's dinner time.", suits: "a filling main such as a curry, biryani, thali or noodles",
    starters: ["Suggest a dinner for right now", "Something spicy under ₹300 in 30 minutes", "Kuch teekha, do logon ke liye", "A dessert under ₹150"],
  },
  "late-night": {
    from: 23, greeting: "Up late?", suits: "quick comfort food such as a roll, fried rice, noodles or biryani",
    starters: ["Suggest a late-night bite for right now", "Something quick, in 30 minutes", "Raat ki bhook, 200 ke andar", "Kuch meetha"],
  },
};

const HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" });
const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });

export function mealAt(now: Date): Meal {
  const hour = Number(HOUR.format(now));
  // Before the first meal of the day it is still last night.
  return (Object.keys(MEALS) as Meal[]).findLast((m) => hour >= MEALS[m].from) ?? "late-night";
}

const NAMED: Array<[Meal, RegExp]> = [
  ["late-night", /\b(late[ -]?night|midnight)\b/i],
  ["breakfast", /\b(breakfast|nashta|nashte|naashta|naashte)\b|नाश्त|ब्रेकफास्ट/i],
  ["lunch", /\b(lunch|dopahar)\b|दोपहर|लंच/i],
  ["snack", /\b(snacks?|shaam)\b|शाम|स्नैक/i],
  ["dinner", /\b(dinner|supper|raat ka khana|raat ke khane)\b|डिनर|रात का खाना|रात के खाने/i],
];

/** The meal a message names ("a filling dinner"), whatever the time is. */
export const mealNamed = (text: string): Meal | undefined => NAMED.find(([, words]) => words.test(text))?.[0];

/** "8:40 PM", in Indian time. */
export const clockAt = (now: Date): string => CLOCK.format(now).replace(/\s/g, " ");
