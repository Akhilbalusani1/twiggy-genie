# Architecture

## Boundaries

| Layer | Code | Responsibility |
|---|---|---|
| Web app | `apps/web/src` | Components → hooks → `services/api.ts`. Shows only what the server returned |
| REST API | `apps/server/src/modules` | Accounts, profile, chat stream. Cart and order routes only forward to MCP tools |
| Genie | `apps/server/src/agent` | Model loop, prompt, chat confirmation gate |
| MCP | `apps/server/src/mcp` | `server.ts` defines the tools, `client.ts` is how our own app calls them |
| Commerce | `apps/server/src/commerce` | Catalogue, policy, cart, preview, orders, delivery time, simulator |
| Database | `apps/server/src/db` | Typed collections, indexes, seeding |
| Shared | `packages/shared` | Zod schemas and view types used on both sides |

## One set of tools

The Genie opens an MCP client to our own `/mcp` over HTTP, with a short-lived token for the signed-in user. It lists the tools and gives those definitions to the model. Cart buttons in the web app take the same route. So the Genie, the buttons and an outside client such as Cursor cannot behave differently, at the cost of one extra local or public HTTP hop per call.

`/mcp` uses stateless Streamable HTTP with JSON responses, so any server instance can answer any call.

## Identity

- Passwords are hashed with bcrypt. A login creates a session row and a signed JWT that holds the user id and session id.
- Browsers keep it in an HttpOnly cookie. State-changing cookie requests must come from our own origin.
- MCP clients send it as a bearer token. `POST /api/eval/token` creates a new user each time.
- Tools have **no user id parameter**. The user always comes from the verified token, so a model or client cannot ask for someone else's cart. Another user's order id answers "not found".

## Data

`restaurants`, `dishes` (seeded, read-only) · `users`, `sessions` · `carts` (one per user, with a version number) · `confirmations` · `orders` · `conversations` · `meta` (dataset checksum, generated signing key). Every user-owned query filters by the authenticated user id.

## From cart to order

```
add_to_cart ─► cart version + 1, open confirmations cancelled
preview_order ─► re-check rules ─► random id returned, SHA-256 of it stored with
                 user, cart version, cart hash, total, address, expiry (10 min)
yes ─► place_order(id) ─► one MongoDB transaction:
        confirmation valid, unused, unexpired, same user, same cart, same total
        rules and prices checked again
        total above ₹2,000 and first yes? refuse, issue a new id
        mark id used, create order, empty cart
```

Replay fails in two places: the id is marked used in the transaction, and `orders.confirmation_hash` is unique.

**Why this is code and not a prompt:** a model can misread a message or be tricked by text it reads. The id proves that a preview with exactly this content was made. In our own chat there is a second gate, `placementRefusal`: the preview must be from an earlier turn, and the user's newest message must consist only of words that mean yes, plus at most the exact total that was shown. The id sent is then taken from our own record of that preview, so a miscopied id cannot lose or misdirect a yes. An outside MCP client has its own user interface, so there the server can only require the id and the second step above ₹2,000.

## Where each rule is enforced

| Risk | Enforced in |
|---|---|
| Allergen or diet conflict | `commerce/policy.ts`, called on add, preview and placement. Search leaves such dishes out |
| Large order | `commerce/orders.ts` |
| Order without a yes | `commerce/orders.ts` and `agent/confirm.ts` |
| Prompt injection in restaurant text | `commerce/untrusted.ts` removes it. The prompt labels tool text as data. No tool can change an address or skip a preview |
| Closed restaurant | `commerce/policy.ts` |
| Abuse | Rate limits on login, tokens, chat and MCP. Input schemas on every route and tool |

## Ask or act

The model decides, guided by one test: is there anything to search for? "Something nice" has no dish, cuisine or limit, so it asks. "Spicy under 300" does, so it searches, picks, fills the cart and shows a preview. "Order me biryani" fits several different dishes. Search then returns `several_kinds`, and the Genie offers two or three and asks which. Putting this signal in the tool result worked more reliably than a prompt rule alone. A wrong guess costs the user one message, because nothing is ordered before the yes. If nothing matches, it loosens one limit at a time and says which one, but never diet or allergens. When the wanted dish is blocked or missing, search itself returns three real dishes the user may have, so the model has no reason to guess.

## Conversation memory

The last 8 turns are stored per user and sent to the model. Search and menu results are reduced to dish id, name and price, so "the second one" or "add that" can be matched to a dish that was really offered. After each preview, code checks that the reply states the total and, above ₹2,000, the second confirmation. If the model left either out, code adds the sentence.

## Model providers

`agent/providers.ts` hides three providers behind one interface. The Gemini provider holds a list of models. A model that hits its quota, or does not start answering within 15 seconds, rests for a while and the next one answers, including in the middle of a turn. The rules above do not depend on which model it is.

## Delivery time and simulator

Delivery time = longest preparation time in the order + travel. Travel is the haversine distance × 1.3 for real roads, at 25 km/h, rounded up. Without a chosen area, the city centre is used. This is our assumption, not an official formula.

An order's status is a function of the time since it was placed: accepted at 45 s, preparing at 3 min, out for delivery at 6 min, delivered at 10 min. Reading an order moves it forward and records each step, so it also works on serverless hosting with no background worker. An order can be cancelled only while placed or accepted.

## Evaluation

`scripts/evaluate.ts` uses only the public HTTP API. It judges carts and orders from server state and the source dataset, and records replies, tool calls, latency and tokens per intent in `eval/results.json`. Infrastructure errors are retried and then counted as failures. They are never skipped.
