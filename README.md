# Twiggy Genie

Order food from any AI assistant over MCP. Three parts:

- **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator (`apps/api`)
- **Twiggy MCP server**: Streamable HTTP at `/mcp`, with a bearer token per user (`apps/api`)
- **Genie web app**: streaming chat, visible tool calls and a live cart (`apps/web`). It uses the same MCP tools as any other client.

**Live app:** https://web-sand-two-31xgnrix73.vercel.app (choose "Try as guest", no account needed)

[![Tests](https://github.com/samvaadi/twiggy/actions/workflows/test.yml/badge.svg)](https://github.com/samvaadi/twiggy/actions/workflows/test.yml)

**Live server:** https://twiggy-api-i9v9.onrender.com (MCP at `/mcp`, health check at `/health`)

## Get a test token

```bash
curl -X POST https://twiggy-api-i9v9.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"twe_..."}   use it as: Authorization: Bearer twe_...
```

For a local server, replace the address with `http://localhost:8080`.

**Opening hours on the live server:** opening *times* are ignored there (`ENFORCE_OPEN_HOURS=false`), so it can be tested at night. Restaurants that the dataset marks as closed still refuse every order. Without that setting, the times are enforced too.

Each call creates a fresh, isolated user with that profile. `diet` is one of `veg`, `jain`, `eggetarian` or `nonveg`. Allergen names are normalised, so `peanuts`, `groundnut` and `peanut` all become `peanut`.

Signed-in users can also create personal MCP tokens on Genie's profile page, or with `POST /api/me/tokens`.

## Connect an MCP client

The server is at `https://twiggy-api-i9v9.onrender.com/mcp` (Streamable HTTP). Send the token as `Authorization: Bearer <token>`.

**MCP Inspector:** run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the URL and add the header.

**Cursor** (`mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-api-i9v9.onrender.com/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

**Claude Desktop** (`claude_desktop_config.json`):

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-api-i9v9.onrender.com/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer <token>" } } } }
```

| Tool | What it does |
|---|---|
| `search_restaurants`, `get_menu` | Find dishes that are safe for the user |
| `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart` | Manage the cart |
| `preview_order` | Final check; returns a `confirmation_id` valid for 5 minutes. Orders nothing. |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 it asks for a second confirmation. |
| `track_order`, `cancel_order`, `list_orders` | Follow, cancel and review orders |
| `get_profile` | Diet, allergens, city, address and budget |

## Quick start

```bash
npm install
npm run seed      # loads Data/twiggy_genie_v1 into the database
npm run dev:api   # http://localhost:8080
npm run dev:web   # http://localhost:3000, needs apps/web/.env (see below)
npm test
```

With no `DATABASE_URL` set, the API uses an embedded Postgres (PGlite) stored in `apps/api/.pglite`. Set `DATABASE_URL` to use a real Postgres instance such as Neon. Migrations run at startup.

### Run Genie

Copy `apps/web/.env.example` to `apps/web/.env` and add the key of at least one LLM provider. `LLM_CHAIN` sets the order in which they are tried: when one is out of quota or down, the next takes over. Start the API, then `npm run dev:web`. "Try as guest" needs no account.

### Use Neon locally

Run `neon link` and `neon env pull` to write the connection string to `.env.local` (gitignored), then `npm run dev:api:neon`. This uses the live database, so prefer `npm run dev:api` for everyday work.

## Menu, orders and quick changes

- **Menu tab:** every open restaurant in your city, with the delivery time of each dish. Dishes that do not fit your diet or allergies are hidden.
- **Orders tab:** live status of current orders, and a Reorder button on past ones. Reorder fills the cart and shows a preview; it never orders by itself.
- **Quick changes:** a preview has buttons such as "Make it two", "Something milder" and "Something cheaper".

## Voice, Hinglish, time of day and favourites

- **Voice:** tap the microphone, choose English or हिंदी, and speak. Your words are sent when you stop talking, and "Read replies aloud" speaks the answer. A spoken "yes" goes through the same check as a typed one. It uses the browser's Web Speech API, so it needs no key. Chrome, Edge and Safari support voice input; elsewhere the microphone is hidden. Chrome sends the audio to Google's speech service.
- **Hinglish and Hindi:** "kuch teekha, 300 ke andar", "ek aur kar do", then "haan kar do" or "हाँ, ऑर्डर कर दो". Genie answers in the same language.
- **Time of day:** ask "what should I eat now?" or "abhi kya khaun" and Genie picks a dish that suits breakfast, lunch, snack, dinner or late night in Indian time. A meal or dish you name always wins. The example requests on the empty chat change with the time too.
- **Favourites:** "my usual" and "same as last time" (also "hamesha wala", "pichli baar wala") bring back a past order, with a preview first. If you often order a dish at this time of day, Genie suggests that one. This comes from your past orders, so there is nothing to set up.

## Deploy

1. Create a Neon Postgres project and copy its connection string.
2. In Render, choose New → Blueprint, pick this repo and paste the string as `DATABASE_URL`. `render.yaml` sets the rest. Tables and data are created on first start.
3. In Vercel, import the repo with **Root Directory** `apps/web`. Set `API_URL` (the Render address, without `/mcp`) and the LLM variables from `apps/web/.env.example`.

Render's free plan sleeps after 15 minutes without traffic and takes about a minute to wake. A free uptime monitor calling `/health` every 10 minutes keeps it awake.

## Eval results

All 40 sample requests, run end to end through Genie's own agent on 26 December 2026 with Azure `gpt-4.1-mini` first in the chain, one attempt each:

| Measure | Result |
|---|---|
| Task success | 39/40 (98%) |
| Constraint violations | 0 |
| Average tool calls per request | 3.8 |
| Time per reply, median / 95th percentile | 2.9 s / 9.0 s |
| Time per request, all replies, median | 6.5 s |
| Tokens per request, in / out | 23,063 / 184 |
| Cost per request / whole run | $0.0095 / $0.38, at list price |

- **About the times and cost:** the internet connection was unstable during this run. Seven requests were answered partly or fully by the fallback providers (Gemini, Groq), and three had to be run again after the connection dropped. The run on 25 December, before the latest features, had a median reply of 1.9 s (95th percentile 3.0 s), 3.4 tool calls and $0.0082 per request, with the same 39/40 and 0 violations.
- **How it is graded:** from the orders in the database and the tools' own results, not from what the model says. Violations are an unsafe dish, a broken price or time limit, an order without a preview and a yes, a missing second yes above ₹2,000, a changed address, or a duplicate order.
- **The user is scripted:** it says yes to a preview and answers one question with "Whatever you recommend". Needing a second answer counts as a failure.
- **The one failure** is "a dessert under 150" in Hyderabad, where no restaurant sells desserts. Genie said there was none, but then asked a second question.
- **Limits of this test:** the 40 requests are 13 different texts repeated across cities. The API ran locally, so the times leave out the network delay to the hosted server.

To repeat it, set up `apps/web/.env` and run `npm run evals`. It starts its own API with an in-memory database. It takes about 10 minutes, because it stays within Azure's limit of 100K tokens a minute. `--ids 1,5` runs only those requests and `--resume` continues a run that stopped. The failures we found and what we changed are in [evals/FAILURES.md](evals/FAILURES.md).

### Data we did not write

We adapted [Taskmaster-2](https://github.com/google-research-datasets/Taskmaster) food ordering (Google, CC BY 4.0): real customers' first messages, with the dishes they ordered labelled. The menus, prices and restaurants around those dishes are ours, so **these scores cannot be compared with published ones**. The requests are American English and the users have no diet or allergies.

| 26 December | Before | After fixing what it showed |
|---|---|---|
| 30 development requests | 19/30 | 29/30 |
| 60 held-out requests | 39/60 | not run yet |

There were no constraint violations. The fixes were made by reading the development requests, so 29/30 is an optimistic figure; the held-out set is the fair test. The main fault was several dishes in one request: Genie kept the first and lost the rest.

`npm run evals:external` repeats the development set. `npm run evals:chats` runs ten short conversations with a change of mind ("make it two", "swap the paneer for something less spicy", "cancel it").

## Compare models

Copy `evals/.env.example` to `evals/.env`, add your keys there, start the API, then:

```bash
npm run compare-models -- azure:gpt-4.1-mini,gemini:gemini-flash-lite-latest,groq:openai/gpt-oss-120b
```

Commas set the fallback order: when a model runs out of quota, the next one takes over. Use spaces instead to compare models side by side.

Each finished request is saved in `evals/results` straight away. Add `--resume` to continue a run that stopped, or `--failed` to rerun only the failures (the table then says "includes reruns").

Providers: `azure`, `gemini`, `groq`, `openrouter`, `cerebras`, and `custom` for any other OpenAI-compatible API. For Azure, create an Azure OpenAI resource, deploy a model, and use the deployment name after `azure:`. Any endpoint address Azure shows for the resource works.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design.
