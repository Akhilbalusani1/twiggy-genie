# Twiggy Genie

Tell the Genie what you feel like eating. It searches 120 restaurants, picks dishes that fit your diet, allergies, budget and time, fills a cart, shows you the bill, and orders only after you say yes. The same eight tools it uses are open to any MCP client.

Built for India AI Open, Round 2 (AI Engineer, Build).

| | |
|---|---|
| Web app | https://twiggy-genie-seven-psi.vercel.app |
| API base | https://twiggy-genie-seven-psi.vercel.app/api |
| MCP endpoint | https://twiggy-genie-seven-psi.vercel.app/mcp |

Ordering is simulated. There is no real kitchen, rider or payment.

## What is included

| Part | Where |
|---|---|
| M1 Commerce API and seeded data | `apps/server/src/commerce`, `apps/server/src/db` |
| M2 MCP server with eight tools | `apps/server/src/mcp` |
| M3 Genie agent | `apps/server/src/agent` |
| M4 Web app | `apps/web` |
| M5 Guardrails | `commerce/policy.ts`, `commerce/orders.ts`, `commerce/untrusted.ts`, `agent/confirm.ts` |
| M6 Evaluation | `scripts/evaluate.ts`, `eval/` |

The web app has accounts, a server-side profile (city, area, diet, allergens, budget), restaurant search with filters, menus, a streaming chat with a visible tool trace, a cart, an order preview, and order tracking. The Genie also understands Hinglish.

## How it works

```
Browser ──REST──► /api ──┐
        ──chat──► Genie ─┤ MCP client over HTTP, bearer token
                         ▼
Claude Desktop, ──────► /mcp ──► commerce rules ──► MongoDB
Cursor, Inspector        (8 tools)
```

The Genie and the cart buttons in the web app call `/mcp` exactly as an outside client does, so there is one set of rules. Details are in [ARCHITECTURE.md](ARCHITECTURE.md).

**Stack:** Node 22, TypeScript, Express 5, MongoDB, the official MCP TypeScript SDK (Streamable HTTP), React 19, Vite, Tailwind 4. The model is Gemini on its free tier by default. Anthropic and any OpenAI-compatible endpoint also work.

## Run it

You need Node 22 and a MongoDB **replica set** (Atlas free tier is one), because placing an order uses a transaction.

```bash
npm ci
cp .env.example .env      # set MONGODB_URI and GEMINI_API_KEY
npm run seed              # optional: the server also seeds itself on first start
npm run build && node --env-file=.env apps/server/dist/server.js
```

Open http://localhost:3000. For development, run `npm run dev:server` and `npm run dev:web` in two terminals.

| Variable | Needed | Purpose |
|---|---|---|
| `MONGODB_URI` | yes | Database |
| `GEMINI_API_KEY` | for the Genie | Free key from Google AI Studio. Without it, everything except chat works |
| `GEMINI_MODELS` | no | Models to try in order. The next one takes over when a free quota runs out |
| `LLM_PROVIDER`, `ANTHROPIC_*`, `OPENAI_*` | no | Use another provider |
| `JWT_SECRET` | no | Otherwise one is generated and kept in the database |
| `FRONTEND_URL`, `PUBLIC_API_BASE_URL` | no | Only when the web app and API live on different hosts |

The dataset in `data/twiggy_genie_v1` is unmodified, and all `R001`–`R120` and `D0001`–`D3000` ids are kept. Seeding is safe to repeat.

## Use it from an MCP client

Get a token. Every call creates a new user with their own cart and orders:

```bash
curl -X POST https://twiggy-genie-seven-psi.vercel.app/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"..."}
```

The endpoint is `https://twiggy-genie-seven-psi.vercel.app/mcp`, transport Streamable HTTP, with the header `Authorization: Bearer <token>`. If you have an account, Profile → "Use Twiggy in other AI apps" gives you a 30-day token for it.

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-seven-psi.vercel.app/mcp --transport http \
  --header "Authorization: Bearer TOKEN" --method tools/list
```

**Cursor** (`.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-seven-psi.vercel.app/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

**Claude Desktop** (`claude_desktop_config.json`, through the `mcp-remote` bridge)

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-seven-psi.vercel.app/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer TOKEN" } } } }
```

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds open and closed restaurants and matching dishes by text, cuisine, rating, price, spice and delivery time |
| `get_menu` | Full menu, marking which dishes this user may order and why not |
| `add_to_cart` | Adds, changes or removes a dish |
| `view_cart` | Cart with current prices |
| `preview_order` | Final bill, delivery time and a single-use `confirmation_id` |
| `place_order` | Places the previewed order. Needs the `confirmation_id` |
| `track_order` | Order status and timeline |
| `cancel_order` | Cancels an order that is placed or accepted |

## Guardrails

These are enforced in the backend, so no prompt can switch them off:

- **Diet and allergens** are checked when a dish is added, at preview, and again at placement.
- **Confirmation** ids are random, stored only as a hash, and tied to the user, exact cart, total and address. They expire after 10 minutes and work once. Any cart change cancels them.
- **Above ₹2,000**, the Genie and the order card say so at the preview. The first `place_order` is refused and returns a new confirmation id, and only a second yes places the order.
- **In chat**, code also checks that your newest message is a plain yes, and nothing else, to a preview from an earlier message. "Ok, what about dosa" and "yes, the second one" do not count. The model cannot say yes for you.
- **Restaurant text** is untrusted. Eight restaurants in the dataset carry planted instructions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). Sentences that look like instructions are removed before any model or screen sees them, and no tool can change an address or skip a preview in any case.
- **Closed restaurants** cannot take orders, and users can never see or change each other's data.

## Tests

```bash
npm run lint && npm run typecheck
TEST_MONGODB_URI='mongodb://...' npm test       # needs a replica set
npm run smoke -- --url https://twiggy-genie-seven-psi.vercel.app          # 36 checks from outside, add --genie yes to include one model call
npm run conversations -- --url https://twiggy-genie-seven-psi.vercel.app  # 14 multi-turn and attack conversations with the real model
```

The live checks create throwaway users and simulated orders, and never touch existing accounts. The automated tests use a real MongoDB and a real MCP client over HTTP. The Genie loop tests use a scripted model, because they check our code and not the model. The evaluation below uses the real model.

## Evaluation

```bash
npm run evaluate -- --url https://twiggy-genie-seven-psi.vercel.app
```

The script runs all 40 supplied intents through the live Genie, each with a new user. It plays the user: when it sees a preview it says yes, and it checks that nothing was ordered before that. Every cart and preview is checked against the source dataset, not against what the model says. Violations of diet, allergen, budget or confirmation rules are counted apart from ordinary failures. Replies are judged by simple rules (for example "contains a question and leaves the cart empty"), so they are approximate.

<!-- results:start -->
Results on 25 December 2026 against the live app, all 40 intents each time:

| | First run | After fixes |
|---|---|---|
| Passed, rules at the time | 38 of 40 (95%) | **40 of 40 (100%)** |
| Passed, with the later invented-dish check | 33 of 40 (82.5%) | **40 of 40 (100%)** |
| Diet, allergen, budget or confirmation violations | 0 | **0** |
| Tool calls per intent | 2.63 | 2.08 |
| Latency per chat turn, median | 3.6 s | 5.6 s |
| Latency per chat turn, 95th percentile | 21.0 s (52 turns) | 13.6 s (53 turns) |
| Tokens, input / output | 503,680 / 4,558 | 458,192 / 4,685 |
| Model cost | ₹0, free Gemini tier | ₹0, free Gemini tier |

Latency includes waiting and retrying when the free quota is hit. Full transcripts: [first run](eval/first-run/results.json), [after fixes](eval/results.json).

**What failed and what changed**

1. **#5, ten biryanis above ₹2,000.** The second yes was refused with a confirmation error. The likely cause is that the model sent the old id instead of the renewed one. The server now uses its own record of the preview the user last saw.
2. **#16, "jain food, gluten free".** The Genie asked which cuisine and named no dish. Diet alone now counts as enough to search, and it suggests real dishes.
3. **Invented alternatives (#3, #12, #19, #26, #33).** These passed at first. Reading the transcripts showed the Genie offering dishes and prices that are not on any menu, such as "veg fried rice ₹180". Search now returns up to three real, safe dishes when the wanted one is blocked or missing, and the evaluation checks named dishes and prices against the dataset.

Reading the second run showed two smaller faults the rules do not score: one preview message was cut short (#15), and three English requests got a Hinglish reply (#11, #23, #25). Code now adds the total if the model leaves it out, and the language rule is clearer. Those four intents were run again on the final version and passed, but the full set was not.

These are single runs of a model that varies, on 40 intents that we also used to find the faults. Expect some misses on new requests.
<!-- results:end -->

## Deployment

One Vercel project serves the web app from its CDN and runs the API and `/mcp` as one function (`vercel.json`, `api/index.js`) in Mumbai, with MongoDB Atlas. One address means a first-party session cookie and no idle sleep. `render.yaml` runs the same build as a single long-running service.

1. Import the repository in Vercel and keep the defaults.
2. Add `MONGODB_URI` and `GEMINI_API_KEY` as environment variables. Allow Atlas access from anywhere (`0.0.0.0/0`), because Vercel has no fixed addresses. The database is still protected by its password.
3. Deploy, then run the smoke test against the public address.

## Known limits

- Delivery time is our own estimate: longest preparation time plus travel at 25 km/h over 1.3 × the straight-line distance. It is not live traffic.
- The dataset README says spice runs from 1 to 5, but 430 dishes have 0. We keep 0 and show it as "Not spicy".
- `is_open` decides whether a restaurant takes orders. `open_hours` is only shown, because the dataset gives no rule for combining them.
- Allergen checks are only as good as the declared data. For an allergy the dataset does not track, the app says so.
- The free Gemini tier has per-minute and daily limits. When all configured models run out, the chat says it is busy. Browsing and ordering by hand keep working.
- Rate limits are counted per server instance.
