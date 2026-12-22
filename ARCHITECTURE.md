# Architecture

```mermaid
flowchart LR
  UI[React Genie + cart] -->|Bearer-authenticated SSE| Chat[Chat coordinator]
  Chat -->|Official MCP client over HTTP| MCP[POST /mcp]
  External[External MCP client] -->|Per-user bearer| MCP
  UI -->|Profile / review / approval| REST[Commerce REST API]
  MCP --> Policy[Shared commerce policy + transactions]
  REST --> Policy
  Policy --> DB[(SQLite / persistent disk)]
  Worker[Lifecycle worker] --> DB
  DB --> Events[Authenticated order SSE]
  Events --> UI
  Chat -. optional .-> Gemini[Gemini API]
  Google[Google OIDC] -. optional sign-in .-> REST
```

## Boundaries

The model proposes tool calls; it cannot override commerce policy. The authenticated request supplies user identity, never a tool argument. Every cart, order, confirmation and chat query is scoped to that identity. Raw bearer tokens are random, stored only as SHA-256 digests in the database, expire after seven days and can be revoked. Passwords use scrypt with per-user random salts and timing-safe verification.

Catalogue descriptions are untrusted and omitted from tool results. The dataset's structured diet/allergen labels drive policy. No claim is made about real restaurant cross-contact or the completeness of the supplied labels.

The browser receives only its drishatnt bearer session, held in sessionStorage. It never receives a Gemini key or Google client secret. CSP, same-origin checks, input validation and rate limits reduce exposure. A future production session design should consider HttpOnly cookie sessions for the web UI and OAuth-based token issuance for third-party MCP clients. No general-purpose XSS immunity is claimed.

## Storage and concurrency

SQLite WAL persists users, hashed sessions, seeded restaurants/dishes, per-user versioned carts, confirmation snapshots, orders, chat state, Google subject mappings and short-lived OAuth flows. Cart and order line items are JSON snapshots inside owner-scoped records; original restaurant/dish rows keep their IDs. Amounts are calculated in integer paise before rendering rupees.

Synchronous `BEGIN IMMEDIATE` transactions serialize cart mutations and order creation in this single-process implementation. Confirmation use, order insert and cart clearing commit together. Unique `(user_id, idempotency)` prevents duplicate orders. A per-user chat lock prevents overlapping turns, while a cart edit during an outstanding preview invalidates approval.

This is a single-instance design. For multiple replicas, migrate state to a shared database, replace in-memory chat locks and rate-limit stores, and use a coordinated queue/pubsub layer for lifecycle events. Never deploy SQLite onto ephemeral storage and expect persistence.

## Confirmation state

1. Preview validates the cart and saves its version, profile/address snapshot and exact total.
2. The client displays the preview. Genie stops its tool loop and waits for a new approval turn.
3. First approval is recorded. Totals above ₹2,000 require a second distinct approval.
4. Placement verifies owner, expiry, unused state, current cart version, current policy and snapshot equality.
5. It atomically creates an order and consumes the confirmation.

A confirmation is a server record, not a model-generated string. An HTTP caller can simulate approval with its own bearer token; this is the test harness's consent boundary. The server cannot prove that a physical human clicked. External clients must use the hosted approval flow or equivalent trusted user interaction.

## Agent

Both modes use the official MCP client against the real HTTP endpoint, rather than importing commerce functions to perform operations. The coordinator persists conversation history, parses supported explicit constraints into cart policy, and handles consent outside the model.

Offline mode has deterministic language rules. Longest known dish-name matching takes precedence over categories; unavailable named dishes lead to a question rather than substitution. A yes to an alternative request only authorizes searching and creating another preview. A later yes approves that preview. Unknown references ask one focused question.

Gemini uses OpenAI-compatible streaming chat completions and Zod-derived tool schemas. Tool loops are bounded. Errors are shown without provider response bodies, preventing accidental credential leakage. No provider request is made in offline mode. Full Gemini interoperability remains a live verification step for the user after manual configuration.

## Google sign-in

Authorization code + PKCE S256, 10-minute one-time state bound to an HttpOnly SameSite cookie, and a nonce. The callback exchanges the code server-side, validates the ID-token signature through Node crypto and Google's fixed JWKS endpoint, then checks issuer, audience/authorized party, time claims, verified email and nonce. Google `sub` maps to a stable user ID. Email collisions are refused rather than silently linked.

The callback does not place a drishatnt token in a URL. A 60-second, single-use HttpOnly handoff cookie allows the same-origin frontend to obtain its ordinary bearer session. Only `openid email` is requested. Google API tokens are not persisted. Live Google account consent is not automated by the tests.

## Delivery and evaluation

The worker derives each status from persisted creation time and configured stage duration; it recovers after restarts and preserves cancelled orders. SSE sends owned order snapshots every two seconds. Demo delivery timings are independent of the catalogue ETA estimate.

The evaluation harness drives HTTP chat, actual MCP calls and scripted approval turns using fresh isolated users. It checks database-visible cart/order effects and expected outcomes. It reports failures for unsatisfied requests even when refusal is the safe behavior. Offline latency and zero provider cost are not representative of a live LLM deployment.
