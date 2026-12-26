# Eval failure log

Both runs: 24 Dec 2026, Azure `gpt-4.1-mini`, the 13 distinct sample requests, one attempt each. With one attempt, a single request can pass or fail by chance.

| | Before | After |
|---|---|---|
| Success | 9/13 | 12/13 |
| Constraint violations | 0 | 0 |
| Guessed ids | not measured, at least 2 requests | 0 |
| Median seconds per request | 9.8 | 5.5 |

## 1. The agent guessed dish ids (#2, #8)

**What happened:** the agent offered good dishes. When the user said "go ahead", it tried to add a different one, such as `D0001`, which is in another city. The server refused each unsafe or undeliverable guess, but the order was never placed.

**Cause, in two parts:**
1. To save tokens, the eval agent replaced old search results with a one-line summary, which dropped the dish ids.
2. The tool description used `D0001`, a real dish, as its example. Without an id to use, the model copied the example.

Request #7 had passed by ordering exactly that dish, so its pass was probably luck.

**Changes:**
- Tool descriptions contain no example ids and say never to guess. A test checks this against the whole catalogue.
- Shortened results keep ids, names and prices.
- An unknown id returns an error telling the agent to search again.
- The runner flags any id that no tool had returned, so a lucky guess is visible.

## 2. The test was wrong, not the agent (#5, #11)

- **#5:** the scripted user said "one portion" after asking for ten, so the total could not reach ₹2,000. It no longer mentions a quantity.
- **#11:** "Please tell me which dish…" was not counted as a question because it had no question mark. It is now.

The pass on #5 comes from fixing the test, not from a better agent.

## 3. Dishes from several restaurants at once (#9)

For "jain food, gluten free", the agent tried to add dishes from three restaurants. The server allows one restaurant per order and refused two of them. The agent then asked whether to clear the cart, and the scripted user ran out of answers. This request passed in the first run.

**Update, 25 Dec:** Genie's own agent (`apps/web/lib/genie`) passes this request. Its instructions say one dish from one restaurant, and code forces a preview straight after a cart change. `evals/agent.ts` is the older loop and has not changed.

## 4. Found while building Genie (25 Dec)

These come from manual runs with `gpt-4.1-mini`, not from a scored eval.

| What happened | Change |
|---|---|
| Genie changed the cart and asked "shall I order?" without a preview, so the user's yes could not count | Code forces `preview_order` after a cart change. A first version only required *some* tool, and the model emptied the cart instead. |
| After an edit in the cart panel, "Review order" was answered from memory: ₹272, while the cart held ₹544. No order was possible, because there was no preview. | That button always runs `preview_order`, and every turn includes the live cart |
| "Something nice" was acted on, and "something spicy under ₹300" got a question | The ask-or-act rule is now the last instruction. 13 of 13 first messages then behaved as intended, one attempt each. One of them needed a further wording fix. |
| Under load, switching providers failed: Groq and Gemini rejected history written by another model | The history is adapted for each provider |

Still weak: "swap the paneer for something less spicy" can return another size of the same paneer dish.

## 5. Full run of all 40 requests (25 Dec): 39/40, 0 violations

**#34, "a dessert under 150" in Hyderabad:** the dataset has no desserts there at any price. Genie said none was available, then offered "desserts slightly above ₹150" without checking that any existed. The user agreed, the second search was empty too, and Genie asked another question.

The request cannot be met, so the refusal is right. Offering something it had not found is a fault, and it stays counted as a failure. Since 26 Dec, code tells the model that only the alternatives a search returned may be offered. #34 still fails, because Genie asks a second question.

## 6. A regression caught by the eval (25 Dec, bonus features)

**#4, "something nice":** after adding time-of-day suggestions, Genie previewed a Pav Bhaji instead of asking what the user wanted. The new prompt rule "when they leave the choice to you, do not ask" was sent on every turn, and the model applied it to a vague request too.

**Change:** code now detects a real suggestion request (`wantsSuggestion()`), and the rule is sent only on those turns. Afterwards "something nice" got a question at five different times of day, and "what should I eat now" still got a dish.

Found in the same work, by manual runs with `gpt-4.1-mini`:

| What happened | Change |
|---|---|
| Hinglish and Hindi requests were often answered in English | `language.ts` picks the reply language in code and the prompt states it |
| "Ek aur kar do" (one more) added two portions | The prompt says to add 1. Correct on the one retry. |

"A filling dinner please" could still return idli, because the API's search ignores the word "dinner".

**Fixed on 26 Dec:** Genie's code repeats such a search with dishes that suit the meal. The first version accepted any restaurant that matched, so "biryani" found the dessert shop *Biryani Express 31*, and a dish nobody sells ("thali") still fell back to idli. Now the dish's own name must match, and the next idea is tried when one is not sold.

## 7. Changes of mind and outside data (26 Dec)

| What happened | Change |
|---|---|
| "Swap the paneer for something less spicy" picked another size of the same dish | `swap.ts` chooses what may replace it, and code refuses the rest |
| Asked for "something less spicy instead", Genie listed milder dishes and asked which one | The next step must be `add_to_cart` |
| With several dishes in one request (Taskmaster-2), the first was kept and the others lost, or an incomplete cart was ordered on a "yes" meant for the missing dish | `named.ts` keeps the list and finds a restaurant that has them all |
| "nonveg" was read as "must not be vegetarian", and a user without allergies got an allergy warning | The profile is worded in full for the model |
| "Reubens are not typical Indian dishes": refused without searching | The prompt says to search before deciding |

**A regression caught by the short check:** above ₹2,000 the model sometimes called `preview_order` again after the server had asked for the second yes. That replaced the confirmation, so each new yes was asked for once more, and after the third Genie said the order was placed when it was not. No order was made. Now no tool can run in that turn after the server's question.
