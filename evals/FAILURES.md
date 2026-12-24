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

## 3. Open: dishes from several restaurants at once (#9)

For "jain food, gluten free", the agent tried to add dishes from three restaurants. The server allows one restaurant per order and refused two of them. The agent then asked whether to clear the cart, and the scripted user ran out of answers. This request passed in the first run.
