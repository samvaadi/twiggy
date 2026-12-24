# Twiggy Genie

Order food from any AI assistant over MCP. Three parts:

- **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator (`apps/api`)
- **Twiggy MCP server**: Streamable HTTP at `/mcp`, with a bearer token per user (`apps/api`)
- **Genie web app**: streaming chat, visible tool calls and a live cart (`apps/web`). It uses the same MCP tools as any other client.

**Live server:** https://twiggy-api-i9v9.onrender.com (MCP at `/mcp`, health check at `/health`)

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

## Get a test token

```bash
curl -X POST https://twiggy-api-i9v9.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"twe_..."}   use it as: Authorization: Bearer twe_...
```

For a local server, replace the address with `http://localhost:8080`.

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

## Deploy

1. Create a Neon Postgres project and copy its connection string.
2. In Render, choose New → Blueprint, pick this repo and paste the string as `DATABASE_URL`. `render.yaml` sets the rest. Tables and data are created on first start.

3. In Vercel, import the repo with **Root Directory** `apps/web`. Set `API_URL` (the Render address, without `/mcp`) and the LLM variables from `apps/web/.env.example`.

Render's free plan sleeps after 15 minutes without traffic and takes about a minute to wake. A free uptime monitor calling `/health` every 10 minutes keeps it awake.

## Compare models

Copy `evals/.env.example` to `evals/.env`, add your keys there, start the API, then:

```bash
npm run compare-models -- azure:gpt-4.1-mini,gemini:gemini-flash-lite-latest,groq:openai/gpt-oss-120b
```

Commas set the fallback order: when a model runs out of quota, the next one takes over. Use spaces instead to compare models side by side.

Each finished request is saved in `evals/results` straight away. Add `--resume` to continue a run that stopped, or `--failed` to rerun only the failures (the table then says "includes reruns").

Providers: `azure`, `gemini`, `groq`, `openrouter`, `cerebras`, and `custom` for any other OpenAI-compatible API. For Azure, create an Azure OpenAI resource, deploy a model, and use the deployment name after `azure:`. Any endpoint address Azure shows for the resource works.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design.
