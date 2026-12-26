# Architecture

```
Claude Desktop / Cursor / Inspector ─┐
                                     ├─ POST /mcp (bearer token) ─ MCP tools ─┐
Genie web app (apps/web) ────────────┤                                        ├─ services ─ domain rules ─ Postgres
                                     └─ /api/* (REST, SSE) ─ routes ──────────┘
```

One Node process (`apps/api`) serves the REST API and the MCP server. Both are thin layers over `src/services`, so a rule cannot hold in one and be missing from the other. `src/domain` holds pure rules with no database access. The database is Neon Postgres when `DATABASE_URL` is set, and embedded PGlite otherwise.

## Three design questions

**Why does the confirmation id live in code?** A prompt is a request, not a guarantee. Any MCP client can connect with its own model and its own prompt, and hidden text in restaurant data can try to skip the yes. So the server refuses `place_order` without an id that it issued itself. The id belongs to one user and one exact cart, lasts 5 minutes and works once. Details: [Confirmation id](#confirmation-id).

**How does the agent decide whether to ask or act?** It acts when the request gives any hint, because the profile fills in the rest and nothing is ordered before a yes to the preview. It asks one question when a wrong guess is likely: no hint at all, "make it two" with an empty cart, or a dish or restaurant that is unknown or refused. The model makes that choice, and code limits it: after one question it is told to act, and a request to choose ("what should I eat now?") is detected and must be acted on. Details: [Genie web app](#genie-web-app).

**One eval failure, and what we changed.** After the user said "go ahead", the agent sometimes tried to add a different dish, such as `D0001`, which is in another city. The server refused the wrong dishes, but the order was never placed. There were two causes. To save tokens we had shortened old search results and dropped the dish ids, and a tool description used `D0001` as its example, so the model copied it. Now shortened results keep the ids, no description contains a real id (a test checks this), and an unknown id returns an error that says to search again. Together with two fixes to the test itself, the first eval went from 9/13 to 12/13, with no guessed ids. More in [evals/FAILURES.md](evals/FAILURES.md).

## Where safety is enforced

| Risk | Enforced by |
|---|---|
| Allergen or diet violation | `checkDish()` on add, quantity change, preview and placement. Search and menus hide unsafe dishes. |
| Order without consent | `place_order` needs a confirmation id from `preview_order` |
| Order above ₹2,000 | The first `place_order` is always refused with `HIGH_VALUE_CONFIRMATION_REQUIRED`. The acknowledgement counts only after that. |
| Instructions hidden in restaurant text | Restaurant descriptions are never sent to the model. Names are cleaned when loaded. No tool takes an address, price or user id, and unknown arguments are rejected. |
| Closed restaurant, or another city | Checked on add, preview and placement |
| One user acting on another's data | The user id comes only from the token, and every query filters by it |

The server can prove a preview was made; it cannot see whether a third-party assistant really showed it to the user. Tool descriptions and server instructions tell the assistant to wait for a yes.

## Confirmation id

`preview_order` stores a random id tied to the user, the cart version, and a hash of the dishes, quantities, prices, delivery fee and address. It lasts 5 minutes and works once. `place_order` checks all of this in one transaction that locks the user's cart, so simultaneous calls create one order. Reusing an id returns the existing order's id, so a client that lost the first response can recover.

It lives in code because a prompt is only a request: other people's agents, and injected text, can ignore it.

## Genie web app

`apps/web` is a Next.js app. The browser talks only to its routes: `/api/chat` runs the agent, `/api/twiggy/*` forwards cart, order and profile calls (including the tracking stream), and `/api/auth/*` logs in. The API token stays in an httpOnly cookie that page scripts cannot read.

The agent (`apps/web/lib/genie`) connects to `/mcp` with the user's token, like any other client. It does not depend on Next.js, so the evals can run the same code.

**The model does not decide whether the user agreed.** `readTurn()` in `policy.ts` does:

- `place_order` is offered to the model only when the last reply contained a preview and the new message is a clear yes. "Yes but make it two" is not one.
- The confirmation id comes from that preview, not from the model. `high_value_ack` is set only when the server has asked for the second yes and the user has given it.
- After a clear yes, `place_order` is the forced first step and can run once per turn.
- After any cart change the next step is forced to be `preview_order`, so "shall I order?" always has a preview behind it.

**Ask or act.** Genie acts when the request gives any hint (dish, cuisine, taste, meal, diet or price), because the profile answers the rest and the user can still say no to the preview. It asks one question when there is no hint, when "make it two" meets an empty cart, or when a dish or restaurant is unknown or refused. The model makes this choice from the instructions. Code detects that Genie's last message was already a question and tells it to act.

**Several dishes.** An order comes from one restaurant. The model used to take the best restaurant for the first dish and lose the others. `named.ts` keeps the list of dishes the user named, adds to each search result which restaurants sell them all, and forces another `add_to_cart` while one is missing and available. The preview card lists anything left out.

**Swaps.** For "swap the paneer for something less spicy", `swap.ts` works out which cart item is meant, and `tools.ts` shows the model only dishes that are really different, and milder or cheaper if that was asked. The old dish is removed only after the new one was accepted, and the quantity stays.

**Skipped LLM calls.** When code already knows the next call and its arguments (the preview after a cart change, the order after a yes), `withoutForcedCalls()` in `providers.ts` answers without calling the LLM. The gate in `policy.ts` is the same.

**Hinglish and Hindi.** Code decides two things here, because the model was unreliable at them. `isYes()` knows yes in English, Hinglish and Devanagari, including English words as Hindi speech recognition spells them ("यस", "कन्फर्म"); any other word, such as "lekin" or "nahi", means it is not a yes. `language.ts` picks the reply language from the newest message that shows one, so pressing the English "Yes" button does not switch a Hinglish chat to English.

**Time of day.** `daytime.ts` maps Indian time to a meal and the dishes that suit it. A meal the user names wins over the clock (`mealNamed()`), and the time alone is never a reason to order. `wantsSuggestion()` detects requests such as "what should I eat now", and then Genie must act instead of asking.

The API's search ignores words such as "dinner", so a search for only that returned the best-rated dish of any kind (idli, once). `searchByIdea()` in `tools.ts` then searches for dishes that suit the meal and returns the first one that is sold, with the user's limits kept. A dish the user named is never replaced.

**Favourites.** `favourites.ts` works out the usual order, the last order and a favourite for each meal from the user's last 20 orders, without cancelled ones. They are loaded only when the user asks for their usual or for a suggestion. A favourite is added through `add_to_cart` like any other dish, so a new allergy or a closed restaurant still blocks it, and it still needs a preview and a yes.

**Voice.** `useVoice.ts` wraps the browser's Web Speech API. Heard words become an ordinary chat message, so voice adds no new path to an order. Speech stops before the microphone opens, so Genie cannot hear its own "shall I order?". If recognition breaks off halfway, or the user had already typed something, the words go into the message box and are not sent. Spoken questions have no question mark, so `isQuestion()` also recognises question words.

**Live state.** Each turn starts with the current profile and cart, because the user can also edit the cart in the side panel.

**LLM fallback.** When a provider fails or gives no output within 10 seconds, the next one in `LLM_CHAIN` gets the call, and the failed one is tried last for a minute. The history is adapted for each provider: Groq rejects reasoning text, and Gemini needs a signature on tool calls made by other models.

**Chat limits.** Each reply costs LLM credit, so `/api/chat` first calls `POST /api/me/chat-turn`: 15 a minute and 200 a day per user, and 2,000 a day overall, because anyone can create guests. The counts are in the API's memory, since the web app runs as several instances, and they reset when the API restarts. MCP clients are not affected.

## MCP server

- **Stateless Streamable HTTP.** Each POST is independent, so restarts and sleeping free instances do not break clients. GET and DELETE return 405, as the spec allows.
- **No elicitation.** It needs a session to receive the user's answer. The two-step ₹2,000 check works in every client instead.
- **Arguments** are repaired from each tool's own schema before validation (`dishId` → `dish_id`, `"2"` → 2, `null` → not given). Unknown arguments are still refused.
- **Results** are sent as `structuredContent` and as the same JSON in text, because clients differ in which one they show the model.
- **Errors** are tool errors with a stable `code`, a message, and safe alternatives where useful.

## Search

Matching runs in memory over one city (about 500 dishes) and tolerates typos and plurals. Constraints written inside `query` ("no peanuts", "under 300") become filters. When nothing matches, the response says why (diet, allergen, closed, unknown name) and offers safe alternatives.

## Rules and formulas

- **Delivery fee:** none by default, because neither the brief nor the dataset has one and any fee makes requests like "a dessert under 150" impossible. `DELIVERY_FEE_ENABLED=true` adds ₹30, plus ₹8 per km beyond 3 km, at most ₹80.
- **Cities and cuisines** come from the restaurants table. Ids are treated as opaque text.
- **Allergens:** lists are split, typos corrected, and broad words widened ("nuts" means peanut and tree nut; "seafood" means shellfish and fish). Words the menus have no label for are checked against dish names, and the cart warns about it.
- **ETA:** slowest dish's preparation time + distance at 20 km/h + 5 minutes.
- **Open:** `is_open` is true and the time in India is inside `open_hours`. `ENFORCE_OPEN_HOURS=false` skips the hours check only.

## Order simulator

Status is calculated from elapsed time whenever an order is read, and due stages are then saved. There is no background worker to fail. In simulated minutes: ACCEPTED at 1, PREPARING at 2, OUT_FOR_DELIVERY at the preparation time, DELIVERED at the ETA. `SIM_TIME_SCALE` is real seconds per simulated minute (default 5). Orders can be cancelled until they are out for delivery. `GET /api/orders/:id/stream` sends changes as server-sent events.
