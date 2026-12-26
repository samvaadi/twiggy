/** Which meal it is now. Every Twiggy city is in India, so the clock is always Indian time, wherever the server or browser is. */
export type Meal = "breakfast" | "lunch" | "snack" | "dinner" | "late-night";

interface MealInfo {
  /** The hour this meal starts. It lasts until the next one. */
  from: number;
  greeting: string;
  /** What suits this hour, for Genie. Ideas to search for, not a promise that a restaurant sells them. */
  suits: string;
  /** Words to search for, best first, when the user names only the meal. */
  dishes: string[];
  /** Example requests on the empty chat screen. */
  starters: string[];
}

export const MEALS: Record<Meal, MealInfo> = {
  breakfast: {
    from: 5, greeting: "Good morning. Time for breakfast.", suits: "light breakfast dishes such as idli, dosa, upma, poha or paratha",
    dishes: ["idli", "dosa", "upma", "poha", "paratha"],
    starters: ["Suggest a breakfast for right now", "A light breakfast under ₹150", "Nashte mein kuch halka", "Something quick, in 30 minutes"],
  },
  lunch: {
    from: 11, greeting: "It's lunch time.", suits: "a filling main such as a thali, rice dish, curry or grain bowl",
    dishes: ["thali", "biryani", "curry", "paneer", "dal", "rice"],
    starters: ["Suggest a lunch for right now", "Something spicy under ₹300 in 30 minutes", "Lunch mein kuch halka", "Lunch for two under ₹500"],
  },
  snack: {
    from: 16, greeting: "It's snack time.", suits: "a small evening snack such as chaat, pakora, a roll or pav",
    dishes: ["chaat", "pakora", "pav", "roll", "vada"],
    starters: ["Suggest a snack for right now", "A snack under ₹150", "Shaam ke liye kuch chatpata", "Kuch meetha"],
  },
  dinner: {
    from: 19, greeting: "It's dinner time.", suits: "a filling main such as a curry, biryani, thali or noodles",
    dishes: ["biryani", "thali", "curry", "paneer", "dal", "noodles", "rice"],
    starters: ["Suggest a dinner for right now", "Something spicy under ₹300 in 30 minutes", "Kuch teekha, do logon ke liye", "A dessert under ₹150"],
  },
  "late-night": {
    from: 23, greeting: "Up late?", suits: "quick comfort food such as a roll, fried rice, noodles or biryani",
    dishes: ["roll", "fried rice", "noodles", "biryani"],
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

const LIGHT = /\b(light|halka|halki|halke)\b|हल्क/i;

/**
 * Dish words for a request that names only a meal. The API's search ignores words such as "dinner", so without these
 * it would return the best-rated dish of any kind. None for a light lunch or dinner, because these ideas are filling.
 */
export const dishIdeas = (meal: Meal, text: string): string[] =>
  (LIGHT.test(text) && meal !== "breakfast" && meal !== "snack" ? [] : MEALS[meal].dishes);

/** The meal a message names ("a filling dinner"), whatever the time is. */
export const mealNamed = (text: string): Meal | undefined => NAMED.find(([, words]) => words.test(text))?.[0];

/** "8:40 PM", in Indian time. */
export const clockAt = (now: Date): string => CLOCK.format(now).replace(/\s/g, " ");
