# Twiggy Genie

Order food from any AI assistant over MCP. Three parts:

- **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator (`apps/api`)
- **Twiggy MCP server**: Streamable HTTP at `/mcp`, with a bearer token per user (`apps/api`, in progress)
- **Genie web app**: streaming chat, visible tool calls and a live cart (`apps/web`, in progress)

## Quick start

```bash
npm install
npm run seed      # loads Data/twiggy_genie_v1 into the database
npm run dev:api   # http://localhost:8080
npm test
```

With no `DATABASE_URL` set, the API uses an embedded Postgres (PGlite) stored in `apps/api/.pglite`. Set `DATABASE_URL` to use a real Postgres instance such as Neon. Migrations run at startup.

## Get a test token

```bash
curl -X POST http://localhost:8080/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"twe_..."}   use it as: Authorization: Bearer twe_...
```

Each call creates a fresh, isolated user with that profile. `diet` is one of `veg`, `jain`, `eggetarian` or `nonveg`. Allergen names are normalised, so `peanuts`, `groundnut` and `peanut` all become `peanut`.

Signed-in users can also create personal MCP tokens with `POST /api/me/tokens`.
