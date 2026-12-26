# Twiggy Genie

Order food from any AI assistant over MCP. Three parts:

- **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator (`apps/api`)
- **Twiggy MCP server**: Streamable HTTP at `/mcp`, with a bearer token per user (`apps/api`)
- **Genie web app**: streaming chat, visible tool calls and a live cart (`apps/web`). It uses the same MCP tools as any other client.

**Live app:** https://web-sand-two-31xgnrix73.vercel.app (choose "Try as guest", no account needed)

[![Tests](https://github.com/samvaadi/twiggy/actions/workflows/test.yml/badge.svg)](https://github.com/samvaadi/twiggy/actions/workflows/test.yml)

**Live server:** https://twiggy-api-i9v9.onrender.com (MCP at `/mcp`, health check at `/health`)

## Get a test token
![Click_on profile](click_on_profile.png)
![Go to the bottom of the page and create a token](Create_token.png)
**NOTE : Creating a token via the live app requires you to sign up as a user, not try as a guest**

## Setup & Quick Start

```bash
npm install
npm run seed      # loads Data/twiggy_genie_v1 into the database
npm run dev:api   # http://localhost:8080
npm run dev:web   # http://localhost:3000 (needs apps/web/.env)
npm test
```

With no `DATABASE_URL` set, the API uses an embedded Postgres (**PGlite**) stored in `apps/api/.pglite`. Set `DATABASE_URL` to use a real Postgres instance such as Neon. Migrations run automatically at startup.

### Run Genie Locally

1. Copy `apps/web/.env.example` to `apps/web/.env` and add the API key of at least one LLM provider.
2. `LLM_CHAIN` sets the fallback order: when one provider is out of quota, slow (>10s), or down, the next takes over.
3. Start the API (`npm run dev:api`), then run `npm run dev:web`.

### Use Neon Locally

Run `neon link` and `neon env pull` to write the connection string to `.env.local` (gitignored), then run `npm run dev:api:neon`. *(This uses the live database; prefer `npm run dev:api` for everyday work.)*

---

## Environment Variables (`.env.example`)

Below is the consolidated `.env.example` reference for `apps/web/.env`, `apps/api/.env`, and `evals/.env`.

```env
# --- Web App (apps/web/.env) ---
API_URL=http://localhost:8080
# Comma-separated fallback order (error or 10s timeout triggers next)
LLM_CHAIN=azure:gpt-4.1-mini,gemini:gemini-flash-lite-latest,groq:openai/gpt-oss-120b

# LLM Provider Keys (at least one required)
AZURE_OPENAI_API_KEY=your_azure_key
AZURE_OPENAI_ENDPOINT=https://your-resource.openai.azure.com/
GEMINI_API_KEY=your_gemini_key
GROQ_API_KEY=your_groq_key
OPENROUTER_API_KEY=
CEREBRAS_API_KEY=

# --- API Server (apps/api/.env - Optional for local PGlite) ---
DATABASE_URL=                  # Leave empty for embedded PGlite; set for Neon Postgres
ENFORCE_OPEN_HOURS=true        # Set false to ignore opening times (closed restaurants still reject)
DELIVERY_FEE_ENABLED=false     # Set true for ₹30 + ₹8/km beyond 3 km (capped at ₹80)
SIM_TIME_SCALE=5               # Real seconds per simulated minute
```

---

## Test Logins & Tokens

No manual signup is required to test Twiggy Genie:

* **Web App Guest Mode:** Open the live or local app and click **"Try as guest"** to start immediately with an isolated session.
* **API / MCP Test Token (`/api/eval/token`):** Generates a fresh, isolated user with a custom diet, allergen list, city, and budget.

```bash
curl -X POST https://twiggy-api-i9v9.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"twe_..."}   use it as: Authorization: Bearer twe_...
```

For a local server, replace the host with `http://localhost:8080`.

* `diet`: `veg`, `jain`, `eggetarian`, or `nonveg`.
* Allergens are normalized (e.g., `peanuts`, `groundnut`, and `peanut` all become `peanut`).
* Signed-in users can also create personal MCP tokens on Genie's **Profile** page or via `POST /api/me/tokens`.
* **Opening hours note:** The live Render server sets `ENFORCE_OPEN_HOURS=false` so it can be tested at night. Restaurants explicitly marked closed in the dataset still refuse every order.

---

## Connect an MCP Client

Server URL: `https://twiggy-api-i9v9.onrender.com/mcp` (Streamable HTTP)\
Header: `Authorization: Bearer <token>`

* **MCP Inspector:** Run `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, enter the URL, and add the header.
* **Cursor (`mcp.json`):**

  ```json
  { "mcpServers": { "twiggy": { "url": "https://twiggy-api-i9v9.onrender.com/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
  ```
* **Claude Desktop (`claude_desktop_config.json`):**

  ```json
  { "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-api-i9v9.onrender.com/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer <token>" } } } }
  ```

| Tool | What it does |
| --- | --- |
| `search_restaurants`, `get_menu` | Find dishes that are safe for the user |
| `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart` | Manage the cart |
| `preview_order` | Final check; returns a single-use `confirmation_id` valid for 5 minutes. Orders nothing. |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 it asks for a second confirmation. |
| `track_order`, `cancel_order`, `list_orders` | Follow, cancel, and review orders |
| `get_profile` | Diet, allergens, city, address, and budget |

---

## Feature Status

| Feature | Status | Notes |
| --- | --- | --- |
| **Commerce API & Order Simulator** | Done | Express + TypeScript, PGlite/Neon, elapsed-time status + SSE |
| **Stateless MCP Server (`/mcp`)** | Done | Streamable HTTP, 13 typed tools, input repair, strict validation |
| **Safety & Guardrails** | Done | Diet/allergen checks, 5-min preview ID, ₹2,000 double-confirm, prompt-injection stripping |
| **Genie Web App (`apps/web`)** | Done | Streaming chat, visible tool calls, live cart, `httpOnly` cookie auth |
| **Menu, Orders & Quick Changes** | Done | Safe-only menu tab, live Orders tab with Reorder, preview quick-edit buttons |
| **Multi-dish & Swap Logic** | Done | `named.ts` keeps all requested dishes at one restaurant; `swap.ts` handles mild/cheap swaps |
| **Voice, Hinglish & Hindi** | Done | Web Speech API (Chrome/Edge/Safari), Devanagari & Hinglish `isYes()` & language tracking |
| **Time of Day & Favourites** | Done | IST meal-aware suggestions (`daytime.ts`), past-order usuals (`favourites.ts`) |
| **LLM Fallback & Rate Limits** | Done | Azure → Gemini → Groq (10s timeout), 15/min & 200/day per user, 2,000/day global |
| **Taskmaster-2 Held-out Eval (60)** | Pending | Before fixes: 39/60. Dev set improved 19/30 → 29/30; held-out rerun pending |
| **Third-Party Preview Visibility** | Known Limit | Server proves a preview was created, not that an external assistant showed it to the user |

---

## AI Usage Log

How AI models are used at runtime and during development/evaluation:

### Runtime Usage (Genie Agent)

* **Model Chain:** `azure:gpt-4.1-mini` (primary) → `gemini:gemini-flash-lite-latest` → `groq:openai/gpt-oss-120b`.
* **Fallback Trigger:** Switches to the next provider on errors or after **10 seconds** with no output; failed providers are deprioritized for 1 minute.
* **Cost & Speed Optimization:** Deterministic steps (post-edit `preview_order`, confirmed `place_order`) are executed in code via `withoutForcedCalls()` without spending an LLM call.
* **Zero-LLM Core:** The `/mcp` server and `/api/*` routes never call an LLM.

### Eval Usage (26 December 2026 — 40 sample requests)

| Measure | Result |
| --- | --- |
| Task success | 39/40 (98%) |
| Constraint violations | 0 |
| Average tool calls per request | 3.8 |
| Time per reply, median / 95th percentile | 2.9 s / 9.0 s |
| Time per request, all replies, median | 6.5 s |
| Tokens per request, in / out | 23,063 / 184 |
| Cost per request / whole run | \$0.0095 / \$0.38 (list price) |

* Graded from database orders and tool outputs (not model text). The 1 failure was *"a dessert under 150"* in Hyderabad where no restaurant sells desserts (Genie asked a second question).
* **External Dataset (Taskmaster-2, CC BY 4.0):** 30 dev requests improved from **19/30 → 29/30** with 0 violations after fixing multi-dish handling.
* **Compare Models:** Run `npm run compare-models -- azure:gpt-4.1-mini,gemini:gemini-flash-lite-latest,groq:openai/gpt-oss-120b` (commas for fallback order, spaces for side-by-side).

---

## Deploy

1. Create a **Neon Postgres** project and copy its connection string.
2. In **Render**, choose **New → Blueprint**, select this repo, and paste the string as `DATABASE_URL` (`render.yaml` configures the rest).
3. In **Vercel**, import the repo with Root Directory `apps/web`, set `API_URL` (Render URL without `/mcp`), and add the LLM variables from `.env.example`.

*(Render's free plan sleeps after 15 minutes of inactivity; a free uptime monitor pinging `/health` every 10 minutes keeps it awake.)*

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full design.
