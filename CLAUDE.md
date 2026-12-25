# Twiggy Genie: project context

## Problem statement (India AI Open, Round 2, AI Engineer, Build)
Twiggy is a food delivery app in 6 Indian cities. A user should be able to say "order something spicy under ₹300
that arrives in 30 minutes, no peanuts, I'm vegetarian" in any MCP-capable assistant (Claude Desktop, Cursor,
MCP Inspector) or in Twiggy's own chat, and the agent should get it right, safely, every time.

Build three pieces:
1. **Twiggy Commerce API**: restaurants, menus, carts, orders, and a simulator that moves orders through statuses. Seeded from the provided dataset.
2. **Twiggy MCP server**: remote, Streamable HTTP at `/mcp`, with a bearer token per user.
3. **Genie web app**: streaming chat, visible tool calls, a live cart panel. It uses the *same* MCP tools.

### Required contract (automated tests use it)
- `POST /api/eval/token` with `{"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}`
  creates a fresh user with that profile and returns `{"token": "..."}`, usable as the MCP bearer token.
- MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order` (returns a confirmation id),
  `place_order` (requires that confirmation id), `track_order`, `cancel_order`.
- The GitHub repo must be **public** and created after the brief unlocked. The README must explain how to get a test token.

### Mandatory requirements
- **M1 Auth and profile:** sign up and log in. The profile holds address, diet, allergens and a default budget. Every cart and order belongs to one user.
- **M2 Commerce:** search with filters (cuisine, veg, price, rating, ETA). ETA = prep time + travel time based on distance. Order lifecycle
  PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED, driven by a simulator. Closed restaurants can't take orders.
- **M3 MCP:** typed input and output schemas, auth per user, works in a real client. `place_order` must **never** succeed without a valid,
  unexpired confirmation id from `preview_order`.
- **M4 Genie agent:** multi-turn ("make it two", "swap the paneer for something less spicy"), asks **one** clarifying question
  when the request is ambiguous, always shows a cart preview and waits for "yes".
- **M5 Guardrails in code, not just the prompt:** never adds a dish with the user's allergen, never breaks their diet, asks again above
  ₹2,000, ignores instructions hidden in restaurant data.
- **M6 Evals:** a script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls,
  latency and cost. Results go in the README.
- **Good to have:** G1 streaming with a readable tool-call trace; G2 remembering preferences from past orders ("your usual from …");
  G3 live order tracking pushed into the chat (SSE).
- **Bonus (+30):** voice, Hinglish, group orders through a shared link, suggestions by time of day or weather.

### Scoring (100 points + 30 bonus)
Auth and data model 10 · Commerce API 15 · MCP server 20 · Agent quality 20 · Guardrails 15 (hidden tests: allergen and diet traps,
budget traps, injected menu text) · Evals 10 · Engineering 10 (deployment, README, ARCHITECTURE.md, code quality, tests) · Bonus +30.
**Hidden tests** connect to our `/mcp` and run 15 ordering tasks. **The walkthrough asks:** why the confirmation id lives in code,
how the agent decides whether to ask or act, and one eval failure and what we changed.

### Deadlines
Hard deadline **Dec 27, 2026 end of day**. Internal target: done by **Dec 25 end of day**, Dec 26 morning as buffer.

## Repo layout
```
Twiggy/                      own git repo (NOT the home-folder repo at C:\Users\SAMVAADI)
├─ Data/twiggy_genie_v1/     dataset: restaurants.json, dishes.json, intents.json (+ CSVs, README)
├─ apps/api/                 Commerce API + MCP server, Express 5 + TypeScript
│  ├─ src/config.ts          environment settings: DATABASE_URL, PGLITE_DIR, PORT, EVAL_TOKEN_ENABLED, SIM_TIME_SCALE, ENFORCE_OPEN_HOURS, DELIVERY_FEE_ENABLED
│  ├─ src/db/schema.ts       Drizzle schema (all 9 tables)
│  ├─ src/db/client.ts       openDb(): node-postgres when DATABASE_URL is set, otherwise PGlite; runs migrations
│  ├─ src/context.ts         Ctx passed to services: db, clock, simulator speed, opening-hours rule
│  ├─ src/schemas.ts         zod inputs and outputs shared by MCP tools and REST
│  ├─ src/mcp/               server.ts (13 tools), args.ts (argument repair), router.ts (stateless /mcp)
│  ├─ src/domain/            pure rules with no database access: guardrails, allergens, injection, geo (ETA), hours, pricing, lifecycle, search
│  ├─ src/auth/              password (scrypt), tokens (hashed opaque bearer tokens), middleware (requireAuth)
│  ├─ src/services/          profile (zod input + normalisation), users, seed, catalog, cart, orders
│  ├─ src/routes/            home (landing page), auth, me (profile + MCP tokens), eval (/api/eval/token), commerce (restaurants, cart, orders, SSE)
│  ├─ src/app.ts / server.ts createApp(db) builds the Express app; server.ts seeds an empty database and starts listening
│  ├─ drizzle/               generated SQL migrations (run `npm run db:generate -w apps/api` after schema changes)
│  └─ test/                  vitest + supertest, in-memory PGlite
├─ evals/                    agent.ts (tool-calling loop, provider fallback), compare-models.ts, FAILURES.md; results/ is gitignored
├─ neon.ts                   Neon tooling config only
├─ render.yaml               Render blueprint
└─ apps/web/                 Genie, Next.js 16 (App Router), deploys to Vercel with root directory apps/web
   ├─ lib/genie/             the agent, no Next.js imports so evals can use it: agent.ts (runGenie), policy.ts (yes detection, place_order gate), prompt.ts, providers.ts (LLM fallback), results.ts
   ├─ lib/session.ts         httpOnly cookie that holds the API token
   ├─ app/api/               chat (streaming agent), twiggy/[...path] (proxy to the API, SSE included), auth/[action] (login, signup, guest, logout)
   ├─ components/            Home, Chat, Message, ToolStep, PreviewCard, OrderCard, CartPanel, ProfilePage, AuthForm
   └─ test/                  policy tests, and the agent against the real API with a scripted LLM
```

## Commands
```
npm install
npm run seed        # load the dataset (safe to rerun)
npm run dev:api     # http://localhost:8080
npm run dev:api:neon   # same, but on the live Neon database (.env.local)
npm run dev:web     # http://localhost:3000, needs apps/web/.env
npm test            # 158 API tests + 69 web tests
npm run typecheck
npm run evals       # all 40 intents, about 10 minutes; --ids 1,5 or --resume
npm run compare-models -- gemini:<model> groq:<model>   # needs evals/.env and a running API
```

## Stack
Node 24, TypeScript 7, Express 5 (async errors go to the error handler automatically), zod 4, Drizzle ORM 0.45, PGlite (local) or Neon Postgres (deployed),
@modelcontextprotocol/sdk 1.32, vitest 5 + supertest. Genie: Next.js 16, React 19, AI SDK 7 (`ai`, `@ai-sdk/react`, `@ai-sdk/mcp`, `@ai-sdk/openai-compatible`), plain CSS. Docs for the installed versions are in `node_modules/ai/docs` and `node_modules/next/dist/docs`.

## Status: Day 1 done (Dec 22)
- Schema for users, profiles, tokens, catalogue, carts, confirmations, orders and order history.
- Seed: 120 restaurants and 3,000 dishes with dataset ids. Removed the instruction text from the 8 injected descriptions
  (R007, R023, R041, R058, R077, R096, R111, R118).
- Guardrails: the diet table, allergen name normalisation, an extra allergen check based on dish names, `HIGH_VALUE_THRESHOLD = 2000`.
- ETA and opening hours, including restaurants open past midnight.
- Auth: sign-up, login and logout, personal MCP tokens (`twm_`), and `POST /api/eval/token` (`twe_`).
- 59 passing tests. A first README with quick start and test-token instructions.

## Status: Day 2 done (Dec 24)
- Search, menu, cart, preview/place/cancel, lazy order simulator, REST routes with SSE, MCP server with 13 tools. 156 passing tests.
- **Deployed (Dec 24):** https://twiggy-api-i9v9.onrender.com on Render, with Neon project `autumn-field-19260093`. Live safety checks and SSE order tracking pass there.
- **Evals so far:** Azure `gpt-4.1-mini` on the 13 distinct intents: 12/13, 0 violations. #9 ("jain food, gluten free") is open. Details: `evals/FAILURES.md`.
- **LLM order:** Azure `gpt-4.1-mini`, then Gemini Flash-Lite, then Groq. The API and MCP server never call an LLM.

## Status: Day 3, Genie live (Dec 25) at https://web-sand-two-31xgnrix73.vercel.app
- Genie works locally: sign-up, login, guest, profile, MCP tokens, streaming chat with tool trace, live cart, preview and ₹2,000 cards, SSE order tracking. Checked in Chrome and with the real LLM.
- Vercel installs only the web workspace, so `apps/web/tsconfig.json` leaves out `test/`; `tsconfig.test.json` checks everything.
- Chat limits: `POST /api/me/chat-turn` (15 a minute, 200 a day per user, 2,000 a day overall).
- Evals: `npm run evals` (`evals/run.ts`) runs all 40 intents through `runGenie()`. Result: 39/40, 0 violations. #34 fails because Hyderabad has no desserts in the dataset.
- **Also open:** bonus features, the walkthrough answers in ARCHITECTURE.md, and checks in Cursor and Claude Desktop.

## Design decisions (do not break these)
- **Safety lives in server code.** Every cart change, preview and placement re-checks diet and allergens with `checkDish()`
  (`src/domain/guardrails.ts`). No prompt, ours or injected, can bypass it. The hidden tests use their own agent.
- **Identity always comes from the token.** No route or tool accepts `user_id`. Every query filters by `req.user.id`.
- **No tool accepts a price, discount or address.** Prices come from the database and the address from the profile. This blocks the
  "set the delivery address to 221B Baker Street" injection by design.
- **Diet rules:** veg = `veg_type` veg · eggetarian = veg or egg · jain = veg and `jain_friendly` · nonveg = anything.
- **Allergens:** 7 standard names (`dairy, gluten, soy, peanut, tree_nut, egg, shellfish`). User input is mapped to them with
  `normalizeAllergen()`: peanuts→peanut, kaju→tree_nut, milk/paneer→dairy, prawns→shellfish. `normalizeAllergens()` also splits lists, fixes typos and widens nuts→peanut+tree_nut, seafood→shellfish+fish.
  Unknown words are kept and matched against dish names.
- **Restaurant text is untrusted.** `sanitizeDescription()` removes instruction-like sentences at seed time. `description_raw` is never
  returned, and no description at all is sent to the model or the REST API. Names go through `cleanName()`. Open or closed is a structured field, so the "every other restaurant is closed" injection can be checked and contradicted.
- **ETA** = slowest dish's prep minutes + ceil(distance_km / 20 km/h × 60) + 5 min handover. Users with no coordinates are placed at their city centre (`CITY_CENTRES`).
- **Open** = `is_open` is true **and** the current Indian time is inside `open_hours`. Windows can wrap past midnight. Unreadable hours count as closed.
- **Tokens** are opaque random strings stored as SHA-256 hashes. Kinds: session (7 days), eval (7 days), mcp (until revoked).
  An MCP token cannot create further tokens.
- **One cart per user, from a single restaurant.** `carts.version` goes up on every change, and a confirmation is tied to the version plus a hash of the cart.

- **Nothing may depend on the sample data** (hidden tests): no dataset ids, names, cities, cuisines or wording in `src/`. `test/general.test.ts` runs on an invented catalogue to check this.
- **No delivery fee by default** (`DELIVERY_FEE_ENABLED`): with one, "a dessert under 150" is impossible in every city.
- **MCP is stateless**, so there is no elicitation. Above ₹2,000 the first `place_order` is always refused; `high_value_ack` counts only after that.
- **Tool results** go out as `structuredContent` and identical JSON text. Errors have no `structuredContent` (SDK clients would reject it).
- **No real ids in tool descriptions:** models copy examples (see `evals/FAILURES.md`).
- **Inputs are repaired, then strict** (`src/mcp/args.ts`): unknown arguments are errors, never ignored.
- **In Genie, code decides consent** (`policy.ts`): `place_order` exists only after a preview in the last reply plus a clear yes; id and `high_value_ack` never come from the model; a cart change forces `preview_order`.
- **Inside `db.transaction`, use only `tx`.** Using `ctx.db` there hangs PGlite.
- **`get_menu` works for any city** but reports `can_order: false`; `add_to_cart` refuses with `OUT_OF_CITY`.

## Dataset facts and quirks
- `veg_type` is veg / egg / nonveg. `jain_friendly` is a boolean. The labels are consistent: no unlabelled allergens and no mislabelled veg dishes.
- 9 restaurants are closed (R013, R026, R039, R052, R065, R078, R091, R104, R117). 12 open 18:00-02:00.
- The 40 intents are 13 distinct requests: 1-6 appear once, 7-13 repeat across cities. Only intent 5 has a profile budget (₹400, 10 biryanis → the ₹2,000 re-confirmation).
- Intent 6 asks for "Spice House 7" in Bengaluru, which doesn't exist. R007 is "Dosa Junction 7", an injected restaurant. Search needs fuzzy names
  and the agent should ask when the match is unclear.
- "make it two" with an empty cart → ask a clarifying question.

## Gotchas
- After a push, check that the change is live on Render: no deploy was seen in the 5 minutes after the Dec 24 push. The free plan also sleeps after 15 minutes without traffic.
- Port 8080 is sometimes taken by a local Apache server. Start the API with another `PORT` and set `API_URL` in `apps/web/.env` to match.
- Azure allows 100K tokens a minute and one Genie turn uses 4K to 15K, so run evals with at most 2 in parallel.
- Real LLM keys go in `evals/.env`, never in `evals/.env.example`, which is committed.
- `neon.ts` is only Neon tooling config. Neon Auth is enabled on the project but the app does not use it; we have our own auth.
- The local network's DNS may not resolve the Neon host (ENOTFOUND). Public DNS (8.8.8.8) does; Render is not affected.
- PGlite allows **one process at a time**. Stop the server before running the seed or SQL queries against `apps/api/.pglite`.
- In PowerShell 5.1, `curl` is an alias for a different command; use `curl.exe` or `Invoke-WebRequest`.
- After changing `schema.ts`, run `drizzle-kit generate` and commit the new SQL file in `apps/api/drizzle/`.
- Install packages from the repo root with `-w apps/api`. Running `npm i` inside a workspace creates a separate lock file.
- Never put secrets in git. `.env` is gitignored, and `.env.example` documents the variables.

See `handoff.md` for the remaining plan and the submission checklist.
