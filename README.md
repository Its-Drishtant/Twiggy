# drishatnt & Genie

A working local food-commerce app seeded with the supplied **120 restaurants, 3,000 dishes and 40 intents**. Includes a persistent SQLite backend, authenticated Streamable HTTP MCP server, React frontend, offline ordering agent, optional Gemini integration and optional Google sign-in.

**No real purchases or deliveries occur.** The order lifecycle is simulated. The app currently runs offline; no Gemini key or Google OAuth credentials are configured. Nothing has been published or deployed.

## Run locally

Requires Node.js **22.13+** with `node:sqlite` (tested with Node 25.8.1).

```powershell
npm ci
npm run build
npm start
```

Open **http://localhost:4317**. Use **Try the demo**, or create an email/password account. Demo accounts have an explicitly labeled city-centre address. Normal accounts must add their address and coordinates in Profile before checkout. There are no delivery fees in this simulation.

`npm run dev` enables Vite development middleware. SQLite data persists under `runtime/`; it is excluded from Git. Restarting does not lose users, carts, confirmations, orders or chat history. Keep a persistent disk if hosting later.

## Manual Gemini setup — optional

The app remains usable without an API key. To configure your own key yourself:

1. Create a local configuration file without overwriting an existing one:

   ```powershell
   if (!(Test-Path .env)) { Copy-Item .env.example .env }
   notepad .env
   ```

2. In your editor, fill **only your local `.env`**:

   ```dotenv
   LLM_API_KEY=
   LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
   LLM_MODEL=gemini-3.8-flash
   ```

3. Save and restart the server. The header will show **Gemini connected** when a key is configured. This indicates configuration, not a successful provider request. Provider failures are shown explicitly; they do not silently fall back to offline mode.
4. Run a small request to confirm your account has access to the model. Configure current token prices in the optional `LLM_*_USD_PER_MILLION` fields if you want cost estimates.

`.env` is ignored by Git. Never put a secret in a `VITE_` variable, frontend code, screenshots, command-line arguments or a commit. The server makes provider requests; the browser never receives the Gemini key. Enabling Gemini sends conversation text, preferences and relevant tool results to your selected provider. Do not paste sensitive information into the chat unnecessarily.

The Gemini integration follows Google's [OpenAI compatibility API](https://aistudio.google.com/docs/openai). The requested model is documented as [gemini-3.8-flash](https://aistudio.google.com/docs/models/gemini-3.8-flash). **Live Gemini behavior has not been tested with an API key.** Offline test results are not LLM-quality results.

## Google sign-in — optional, manual setup

The login dialog includes **Continue with Google**, disabled until the server is configured. Existing email/password login remains available.

You must perform these setup steps yourself; this project does not create credentials, enable APIs, grant access or change your Google account:

1. In your own Google Cloud project, configure the OAuth consent screen. In testing mode, add the intended test users.
2. Create an OAuth client of type **Web application**.
3. Register this exact authorized redirect URI:

   ```text
   http://localhost:4317/api/auth/google/callback
   ```

4. Enter your client ID and client secret in the ignored `.env` file:

   ```dotenv
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   PUBLIC_URL=http://localhost:4317
   ```

5. Restart the app, open it at that exact origin, and use Continue with Google. For a future deployment, use the actual HTTPS origin and register its exact callback URI separately.

Only `openid email` scopes are requested. No Gmail, Drive or Calendar access, refresh token or offline Google access is requested. The server uses authorization-code flow with PKCE, single-use state, a browser-bound HttpOnly cookie, nonce and verified ID-token claims. Signing keys are fetched only from Google's fixed HTTPS JWKS endpoint; RS256 verification uses Node's built-in crypto implementation. No additional package was installed for Google sign-in.

Users are keyed by Google's stable `sub`, not by email. **Existing accounts are never automatically linked by matching email.** An email collision asks the person to use their existing email/password login. Google tokens are discarded after validation; an expiring, single-use HttpOnly handoff cookie exchanges for a normal drishatnt session. No bearer token appears in a redirect URL.

See Google's [OpenID Connect server-flow documentation](https://developers.google.com/identity/openid-connect/openid-connect). Automated validation and account-isolation tests pass; the live Google consent flow still requires your credentials and a manual smoke test.

## MCP contract and test token

Endpoint: **`POST http://localhost:4317/mcp`**, official MCP SDK v1, stateless Streamable HTTP. All eight tools expose Zod-derived input and output JSON schemas. Each request requires the user's bearer token.

```powershell
$body = @{ diet='veg'; allergens=@('peanut'); city='Bengaluru'; budget=500 } | ConvertTo-Json
$result = Invoke-RestMethod -Method Post -Uri http://localhost:4317/api/eval/token -ContentType application/json -Body $body
$headers = @{ Authorization = "Bearer $($result.token)" }
```

Every call creates a **fresh user** and returns exactly `{"token":"..."}`. Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`. Without an address, evaluation users get an explicit city-centre test fixture so the required profile-only contract can exercise checkout. Production signup never invents an address. Set `ENABLE_EVAL=false` outside a controlled demo/evaluation environment.

In an already available MCP Inspector or a compatible client, select Streamable HTTP, use the `/mcp` URL and add `Authorization: Bearer <your token>`. No Inspector package is installed by this project. The automated integration suite connects with the **official MCP Client**, initializes the protocol, lists schemas and exercises all commerce operations over HTTP. Claude/Cursor/Inspector UI interoperability has not been manually verified.

| Tool                 | Important inputs                                                                   |
| -------------------- | ---------------------------------------------------------------------------------- |
| `search_restaurants` | cuisine, city, diet, query, max_price, min_rating, max_eta, spice range, allergens |
| `get_menu`           | restaurant_id                                                                      |
| `add_to_cart`        | dish_id, quantity, operation: add/set/remove, optional constraints                 |
| `view_cart`          | none                                                                               |
| `preview_order`      | none; returns confirmation_id, expiry and approval_url                             |
| `place_order`        | confirmation_id, optional idempotency_key                                          |
| `track_order`        | order_id                                                                           |
| `cancel_order`       | order_id                                                                           |

Pass explicit request constraints in `add_to_cart.constraints`, e.g. `{"max_total":300,"max_eta":30,"allergens":["peanut"]}`. Constraints are persisted and validated again at checkout. Search prices are per dish; cart limits are total payable amounts. Profile safety cannot be relaxed by tool arguments.

### Confirmation and approval

`preview_order` binds a random confirmation ID to user, cart version, profile, address and total for five minutes. A mutation invalidates outstanding confirmations. `place_order` validates and consumes the confirmation in a transaction. Retries with the same idempotency key return the existing order.

**This implementation is deliberately stricter than a preview-only contract:** placement also requires explicit approval recorded by Genie or the hosted approval page. Above ₹2,000, two separate approvals are required. An external assistant should show the supplied approval URL and let the same user approve in the web app; it must not invent consent. A browser with a different user's session cannot approve that preview.

For automated tests using evaluation-only users, the test harness may simulate the human approval step with:

```text
POST /api/confirmations/{confirmation_id}/approve
Authorization: Bearer <same user's token>
Content-Type: application/json

{}
```

Call twice for totals above ₹2,000, then call `place_order`. A preview ID alone does **not** prove human consent. The HTTP approval route authenticates the caller; it cannot independently prove a physical person clicked. MCP tools themselves do not expose the approval operation.

## Commerce and agent behavior

- Signup/login, revocable seven-day bearer sessions, profile editing and per-user cart/order isolation.
- Jain requires both `veg_type=veg` and `jain_friendly=true`; eggetarian allows veg and egg. Profile exclusions and request exclusions are combined.
- Diet, allergens, availability, city, quantity and explicit price/ETA limits are checked in code at mutation, preview and placement. Diet/allergen safety uses the supplied labels; cross-contact is unknown.
- One restaurant per cart. ETA = slowest dish prep + Haversine distance travel at 20 km/h, rounded up. This is an estimate, not a routing or delivery guarantee.
- `is_open` is the dataset's authoritative availability flag. `open_hours` is metadata; no live restaurant-hours integration exists.
- Persistent lifecycle: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED, 15 seconds per stage by default. Cancellation is allowed only before PREPARING. SSE pushes progress to the orders screen and chat order cards.
- Genie calls the **real MCP endpoint** with the user's token. Tool traces show inputs and results; the live cart reflects committed backend state.
- Offline mode supports dish/cuisine searches, known dietary/allergen/budget/ETA phrases, quantity edits, less-spicy swaps, clarification, confirmation, cancellation, tracking and “my usual” from past orders. It is a deterministic parser with limited language coverage, not an LLM.
- A named dish is not silently replaced. If Bhel Puri cannot meet a no-peanut request, Genie explains that and asks whether to look for an alternative. Agreeing to an alternative creates a new preview; it is not approval to place that order.
- Catalogue descriptions are never sent to the model or returned in tool results. This removes the supplied description-injection channel. Structured safety fields remain authoritative.
- Gemini mode streams provider text and uses the same tools. `place_order` is unavailable to the model: a separate user approval turn triggers server-controlled placement.

## Verification

```powershell
npm test
npm run build
# Start the app first, in another terminal:
npm run eval
```

Tests use isolated in-memory databases and a temporary HTTP server on port 4321. They never use provider credentials. Override `TEST_PORT` if occupied. Evaluations use the running app at port 4317; override `EVAL_BASE_URL` if needed. To evaluate Gemini after configuring it yourself, set `EVAL_MODE=llm`; those requests incur your provider's normal charges.

Measured offline results: **38/38 tests pass; 34/40 intents succeed (85%); 0 observed constraint violations; 3.375 average agent tool calls; 155 ms average local latency; US$0 provider cost.** The six failed tasks request unavailable catalogue matches; they remain failures rather than being hidden by substitutions. Current results are in [reports/eval-offline.json](reports/eval-offline.json). See [reports/verification.md](reports/verification.md) for the requirement-by-requirement assessment and remaining gaps.

The first evaluation exposed IP-based chat throttling that grouped separate users together. It was changed to per-user throttling. A user-reported regression exposed a missing named-dish match: a Bhel Puri request selected Pav Bhaji. Longest catalogue-name matching and explicit alternative consent now prevent this, with an HTTP/MCP regression test.

## Design and accessibility

Original CSS 3D bowl, paneer, herbs and shadows; warm cream/green/rust palette, editorial typography and restrained handwritten accents. Palmo was a visual reference for the focused food object and warmth; none of its assets, code or layout were copied. This is CSS 3D, not a WebGL scene. No new 3D packages were installed.

Semantic controls, labeled inputs, native modal focus management, visible focus rings, keyboard chat submission, allergen text independent of color, responsive cart layout, `prefers-reduced-motion`, and forced-colors fallbacks are included. Browser checks cover desktop ordering and mobile layout; this is not a certified accessibility audit.

## Project layout

```text
server/       auth, Google OIDC, SQLite, commerce, MCP schemas, agent, HTTP/SSE
web/          React interface and original CSS 3D illustration
data/         supplied JSON, original IDs unchanged
tests/        commerce, real HTTP/MCP and Google identity validation
scripts/      reproducible 40-intent evaluation
reports/      measured results and verification notes
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for trust boundaries and tradeoffs. No public repository, deployment, payment integration, voice, weather or group ordering has been created.
