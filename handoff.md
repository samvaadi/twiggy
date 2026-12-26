# Handoff: what is left before submission

**Deadline:** Dec 27, 2026, end of day. Read CLAUDE.md first: it has what was built, tested and decided.

**Live:** API and MCP server at https://twiggy-api-i9v9.onrender.com, Genie at https://web-sand-two-31xgnrix73.vercel.app.

## State of the code (Dec 26, 23:35)
The agent fixes, the Menu and Orders tabs, quick replies and the docs are done. Tests pass: 158 API, 276 web.
**Render does not need a redeploy:** nothing in `apps/api` or `render.yaml` changed. Vercel deploys the web app by itself after a push.

## Left to do
- [ ] Optional, about 10 minutes each because of Azure's token limit, and never two at once: `npm run evals:external -- --held-out` (once, for the README's "not run yet"), then `npm run evals` (all 40, to refresh the README table).
- [ ] Render → Settings → Build & Deploy: confirm that Auto-Deploy is on (user).
- [ ] Optional: a short demo video (user).
- [ ] Until judging ends: check the token count once a day (Azure OpenAI resource → Monitoring → Metrics) and total usage every few days (portal → Education → Overview).
      If total usage passes $80 of the $100, remove the Azure key from Vercel and redeploy, so Genie uses Gemini and Groq.

## Done by the user on Dec 26
- [x] Uptime monitor calling `/health`, so Render's free plan does not sleep.
- [x] One full order through Cursor.
- [x] Voice with a real microphone.
- [x] Azure budget alert (Dec 25). It sends emails and does not stop spending.

## Known issues
- **#34, a dessert under 150 in Hyderabad, still fails:** none exists there, and Genie asks a second question. No wrong order is made.
- **Two different sandwiches for "two sandwiches"** (#30 of the external set): a fair reading, left alone.
- **Azure limit:** 100K tokens a minute. Above it Genie uses Gemini, which is a little slower and less consistent.
- **Slow replies:** two live replies took over 20 s on Dec 25; the next nine took 1.4 to 4 s. Cause unknown. Look in Vercel → Logs for lines containing `LLM`.
- **Chat limits are kept in memory**, so they reset when Render restarts or redeploys.
- **Group order through a shared link** is left out (user decision).

## External benchmark: why Genie scores lower there
Taskmaster-2 food orders, on version `0366c60`: **19/30** development and **39/60** held-out, 0 violations. This is our own adaptation, so it cannot be compared with published scores. The causes come from the development set only. Never read or tune on the held-out conversations.

| Cause | Status |
|---|---|
| Several dishes: only the first one's restaurant was kept, or the cart was incomplete | Fixed (`named.ts`) |
| A "yes" meant for the missing dish ordered the incomplete cart | Fixed (`policy.ts`, `named.ts`) |
| Refused or asked before searching | Fixed (`prompt.ts`) |
| "nonveg" read as "must not be vegetarian"; invented an allergy warning | Fixed (`prompt.ts`) |
| Another dish shown under the name the user asked for | Fixed: the result says when dishes are only similar |

After the fixes: **29/30** development. The held-out set has not been run again.

## Submission checklist
- [x] Public GitHub repo, no secrets (scan again before each push)
- [x] `POST /api/eval/token` live and documented
- [x] `/mcp` live (Streamable HTTP, bearer auth), tested in Inspector
- [x] `/mcp` tested in Cursor, with a full order (user, Dec 26). Claude Desktop not tried
- [x] 8 required tools with input and output schemas, plus the extras
- [x] Guardrails enforced in code, with tests for allergens, diet, ₹2,000, injection, closed restaurants and confirmations
- [ ] Tests on GitHub (CI): the workflow file is written, not pushed
- [x] Genie deployed: streaming, tool trace, live cart, preview before ordering
- [x] Eval script: at least 25 intents, results in the README, failure log
- [x] README.md + ARCHITECTURE.md covering the 3 walkthrough topics
- [x] At least one bonus feature working live

## Open decisions
- Opening hours: `render.yaml` sets `ENFORCE_OPEN_HOURS=false` so tests at night work. Set it to `true` after judging.
- LLM quotas (checked Dec 24): Azure for Students $100 for 12 months; our gpt-4.1-mini deployment allows 100 requests and 100K tokens a minute, no quota increases;
  when the credit ends the subscription is disabled, so keep a fallback. Groq free about 100 requests and 200K tokens a day per model; OpenRouter 50 free requests a day; Mistral has no free API;
  Cerebras is a $5, 30-day trial. One pass of the 13 distinct intents needs about 70 requests and 220K tokens.
- Simulator speed for the deployed demo: `SIM_TIME_SCALE=5` now, so a 25-minute order takes about 2 minutes. Change it if that is too slow for the demo.

## Decided
- Default LLM: Azure `gpt-4.1-mini`, then Gemini Flash-Lite, then Groq. A full 40-intent run should cost about $0.25 of Azure credit (estimate).
