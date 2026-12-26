import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

const cityCenters = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
const initialProfile = {
  diet: "veg",
  allergens: [],
  city: "Bengaluru",
  budget: 500,
};
const rupee = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
async function api(path, token, method = "GET", body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "Request failed");
  return data;
}
async function stream(response, onEvent) {
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error?.message || "Connection failed");
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let at;
    while ((at = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      for (const line of block.split("\n"))
        if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)));
    }
  }
}

function Icon({ name, ...props }) {
  const paths = {
    arrow: "M5 12h14m-6-6 6 6-6 6",
    plus: "M12 5v14M5 12h14",
    bag: "M5 7h14l1 13H4L5 7Zm4 0V5a3 3 0 0 1 6 0v2",
    close: "m6 6 12 12M6 18 18 6",
    leaf: "M20 4c-9-2-17 2-15 9 2 7 13 6 15-9ZM6 18l9-9",
    spark: "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7Z",
    location:
      "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
    check: "m5 12 4 4L19 6",
    minus: "M5 12h14",
  };
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={paths[name] || paths.spark} />
    </svg>
  );
}

// Original CSS 3D illustration: layered bowl, rice, paneer and herbs; no external assets.
function FoodScene({ small = false }) {
  return (
    <div className={`food-scene ${small ? "small" : ""}`} aria-hidden="true">
      <div className="food-shadow" />
      <div className="plate">
        <div className="plate-rim" />
        <div className="rice-bed">
          {Array.from({ length: 45 }, (_, i) => (
            <i
              className="rice"
              key={i}
              style={{
                left: `${12 + ((i * 31) % 76)}%`,
                top: `${10 + ((i * 23) % 77)}%`,
                transform: `rotate(${i * 41}deg)`,
              }}
            />
          ))}
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className={`paneer p${i}`}>
              <b />
              <i />
            </div>
          ))}
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className={`herb h${i}`} />
          ))}
          <div className="chilli" />
        </div>
        <div className="bowl-side" />
      </div>
      <span className="floating-leaf leaf-one" />
      <span className="floating-leaf leaf-two" />
      <span className="pepper pepper-one" />
      <span className="pepper pepper-two" />
    </div>
  );
}

function App() {
  const [token, setToken] = useState(
    () => sessionStorage.getItem("twiggy -token") || "",
  );
  const [user, setUser] = useState(null),
    [health, setHealth] = useState(null),
    [cart, setCart] = useState(null),
    [restaurants, setRestaurants] = useState([]),
    [orders, setOrders] = useState([]);
  const [messages, setMessages] = useState([]),
    [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [tab, setTab] = useState("genie"),
    [modal, setModal] = useState(null),
    [preview, setPreview] = useState(null),
    [menu, setMenu] = useState(null),
    [query, setQuery] = useState("");
  const bottom = useRef(null),
    chatInput = useRef(null);
  const setSession = (t) => {
    sessionStorage.setItem("twiggy -token", t);
    setToken(t);
  };
  const refresh = async () => {
    if (!token) return;
    const [c, r] = await Promise.all([
      api("/cart", token),
      api("/restaurants", token),
    ]);
    setCart(c);
    setRestaurants(r.restaurants);
  };
  useEffect(() => {
    api("/health")
      .then(setHealth)
      .catch(() =>
        setError("Cannot reach twiggy . Start the backend and reload."),
      );
    const params = new URLSearchParams(location.search);
    if (params.get("google") === "success") {
      api("/auth/google/session", null, "POST", {})
        .then((r) => setSession(r.token))
        .catch((e) => setError(e.message));
      history.replaceState({}, "", location.pathname);
    }
    if (params.has("google_error")) {
      setError(
        params.get("google_error") === "GOOGLE_EMAIL_EXISTS"
          ? "This email already has an account. Please use email/password sign-in. Google accounts are not linked automatically."
          : "Google sign-in was cancelled or failed. Please try again.",
      );
      setModal("login");
      history.replaceState({}, "", location.pathname);
    }
  }, []);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    Promise.all([
      api("/me", token),
      api("/cart", token),
      api("/restaurants", token),
      api("/chat", token),
    ])
      .then(([u, c, r, h]) => {
        if (cancelled) return;
        setUser(u);
        setCart(c);
        setRestaurants(r.restaurants);
        setMessages(h.history.map((m, i) => ({ ...m, id: i })));
        const id = new URLSearchParams(location.search).get("confirmation");
        if (id)
          api(`/confirmations/${encodeURIComponent(id)}`, token)
            .then((p) => {
              setPreview(p);
              setModal("approval");
            })
            .catch((e) => setError(e.message));
      })
      .catch((e) => {
        setError(e.message);
        sessionStorage.removeItem("twiggy -token");
        setToken("");
      });
    const abort = new AbortController();
    fetch("/api/orders/events", {
      headers: { Authorization: `Bearer ${token}` },
      signal: abort.signal,
    })
      .then((r) =>
        stream(r, (e) => {
          if (e.type === "orders") setOrders(e.orders);
        }),
      )
      .catch((e) => {
        if (e.name !== "AbortError")
          setError("Live tracking disconnected. Refresh to reconnect.");
      });
    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [token]);
  useEffect(() => {
    bottom.current?.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [messages, busy]);
  const run = async (fn) => {
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(e.message);
    }
  };
  async function demo() {
    await run(async () => {
      const r = await api("/eval/token", null, "POST", {
        ...initialProfile,
        address: {
          label: "Demo address · Bengaluru city centre",
          lat: 12.9716,
          lng: 77.5946,
        },
      });
      setSession(r.token);
    });
  }
  async function send(text = input) {
    if (!text.trim() || busy) return;
    if (!token) {
      setModal("login");
      return;
    }
    setInput("");
    setError("");
    setBusy(true);
    setTab("genie");
    const uid = crypto.randomUUID(),
      aid = crypto.randomUUID();
    setMessages((m) => [
      ...m,
      { id: uid, role: "user", content: text },
      { id: aid, role: "assistant", content: "", tools: [] },
    ]);
    const update = (fn) =>
      setMessages((ms) => ms.map((m) => (m.id === aid ? fn(m) : m)));
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ message: text }),
      });
      await stream(response, (e) => {
        if (e.type === "delta")
          update((m) => ({ ...m, content: m.content + e.text }));
        if (e.type === "reply") update((m) => ({ ...m, content: e.text }));
        if (e.type === "tool_start")
          update((m) => ({
            ...m,
            tools: [
              ...(m.tools || []),
              { name: e.name, args: e.args, pending: true },
            ],
          }));
        if (e.type === "tool_end")
          update((m) => {
            const tools = [...m.tools];
            const ix = tools.findIndex((t) => t.name === e.name && t.pending);
            if (ix >= 0)
              tools[ix] = {
                ...tools[ix],
                pending: false,
                result: e.result,
                error: e.error,
              };
            return { ...m, tools };
          });
        if (e.type === "preview_invalidated") setPreview(null);
        if (e.type === "preview") {
          setPreview(e.preview);
          update((m) => ({ ...m, preview: e.preview }));
        }
        if (e.type === "order") {
          setPreview(null);
          update((m) => ({ ...m, order: e.order }));
        }
        if (e.type === "done") update((m) => ({ ...m, metrics: e.metrics }));
      });
      await refresh();
    } catch (e) {
      setError(e.message);
      update((m) => ({
        ...m,
        content:
          "The connection was interrupted. Check your cart and orders before retrying.",
      }));
    } finally {
      setBusy(false);
      chatInput.current?.focus();
    }
  }
  async function add(d) {
    if (!token) return setModal("login");
    await run(async () => {
      const c = await api("/tools/add_to_cart", token, "POST", {
        dish_id: d.id,
        quantity: 1,
      });
      setCart(c);
      setPreview(null);
    });
  }
  async function checkout() {
    await run(async () => {
      const p = await api("/tools/preview_order", token, "POST", {});
      setPreview(p);
      setModal("approval");
    });
  }
  async function approvePreview() {
    await run(async () => {
      const a = await api(
        `/confirmations/${preview.confirmation_id}/approve`,
        token,
        "POST",
        {},
      );
      if (a.approved < a.required) {
        setPreview({ ...preview, approved: a.approved, required: a.required });
        return;
      }
      const order = await api("/tools/place_order", token, "POST", {
        confirmation_id: preview.confirmation_id,
      });
      setOrders((o) => [order, ...o.filter((x) => x.id !== order.id)]);
      setMessages((m) => [
        ...m,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `Your order is placed! Follow its progress below.`,
          order,
        },
      ]);
      setPreview(null);
      setModal(null);
      setTab("orders");
      await refresh();
    });
  }
  const activeOrders = orders.filter(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
  );
  const isAuth = !user && (modal === "login" || modal === "signup");
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <header className="topnav">
        <button
          className="logo"
          onClick={() => {
            setModal(null);
            setTab("genie");
          }}
        >
          Twiggy
        </button>
        <nav aria-label="Primary">
          {[
            ["genie", "Home"],
            ["explore", "Menu"],
            ["orders", "Orders"],
          ].map(([id, l]) => (
            <button
              key={id}
              className={!isAuth && tab === id ? "on" : ""}
              onClick={() => {
                setModal(null);
                setTab(id);
              }}
            >
              {l}
            </button>
          ))}
          {!user && (
            <button
              className={modal === "login" ? "on" : ""}
              onClick={() => setModal("login")}
            >
              Login
            </button>
          )}
        </nav>
        <button
          className="pill-outline"
          onClick={() => setModal(user ? "profile" : "signup")}
        >
          {user ? "Profile" : "Sign Up"}
        </button>
      </header>
      {isAuth ? (
        <main id="main" className="auth-page">
          <section className="auth-card">
            <h1>{modal === "signup" ? "Create account" : "Welcome Back"}</h1>
            {error && (
              <p className="error-banner" role="alert">
                {error}
              </p>
            )}
            <AuthForm
              key={modal}
              initialSignup={modal === "signup"}
              onSubmit={async (path, body) =>
                run(async () => {
                  const result = await api(path, null, "POST", body);
                  setSession(result.token);
                  setModal(null);
                  setTab("genie");
                })
              }
              onDemo={() => {
                demo();
                setModal(null);
              }}
            />
          </section>
          <Plate />
        </main>
      ) : (
        <>
          {tab === "genie" && (
            <section className="home-hero">
              <div className="home-copy">
                <h1>The Pleasant Experience to Your Taste Buds</h1>
                <p>
                  Exquisite food for your special dining experience.
                  <br />
                  What do you want to order?
                </p>
                <div className="home-actions">
                  <button
                    className="pill"
                    onClick={() => {
                      if (!user) return setModal("login");
                      chatInput.current?.scrollIntoView({ block: "center" });
                      chatInput.current?.focus({ preventScroll: true });
                    }}
                  >
                    Order Now
                  </button>
                  <button className="browse" onClick={() => setTab("explore")}>
                    Browse Menu <Icon name="arrow" />
                  </button>
                </div>
                <div className="picks">
                  {[
                    ["fish", "Roasted Fish", "I would like roasted fish"],
                    ["pasta", "Pasta", "I would like a pasta dish"],
                    ["chicken", "Roast Chicken", "I would like roast chicken"],
                  ].map(([img, name, q]) => (
                    <button key={img} className="pick" onClick={() => send(q)}>
                      <img src={`/${img}.webp`} alt="" />
                      <strong>{name}</strong>
                      <span>Ask Genie</span>
                    </button>
                  ))}
                </div>
              </div>
              <Plate />
            </section>
          )}
          <div className="page-shell">
            <aside className="side-nav">
              <span className="eyebrow">THE GOOD STUFF</span>
              <nav aria-label="Main navigation">
                {[
                  ["genie", "spark", "Ask Genie"],
                  ["explore", "leaf", "Explore menus"],
                  ["orders", "bag", "Your orders"],
                ].map(([id, icon, label]) => (
                  <button
                    key={id}
                    className={tab === id ? "nav-active" : ""}
                    onClick={() => setTab(id)}
                  >
                    <Icon name={icon} />
                    {label}
                    {id === "orders" && activeOrders.length > 0 && (
                      <span className="count">{activeOrders.length}</span>
                    )}
                  </button>
                ))}
              </nav>
              <div className="side-note">
                <span className="drawn-star">✳</span>
                <p>
                  Good food.
                  <br />
                  Less scrolling.
                </p>
                <small>
                  A little help for your
                  <br />
                  biggest little decision.
                </small>
              </div>
              <div className="profile-summary">
                <Icon name="leaf" />
                <p>
                  {user?.profile.diet === "nonveg"
                    ? "All diets welcome"
                    : user?.profile.diet === "jain"
                      ? "Jain-friendly"
                      : user?.profile.diet === "eggetarian"
                        ? "Veg & egg"
                        : "Vegetarian picks"}
                  <small>
                    {user?.profile.allergens.length
                      ? `Avoiding ${user.profile.allergens.join(", ")}`
                      : "Your preferences, remembered."}
                  </small>
                </p>
              </div>
              {user && (
                <button
                  className="logout text-button"
                  onClick={() =>
                    run(async () => {
                      await api("/auth/logout", token, "POST", {});
                      sessionStorage.removeItem("twiggy -token");
                      setToken("");
                      setUser(null);
                      setCart(null);
                      setMessages([]);
                      setOrders([]);
                      setRestaurants([]);
                      setPreview(null);
                    })
                  }
                >
                  Sign out ↗
                </button>
              )}
            </aside>
            <main id="main" className="main-content">
              <div className="section-heading">
                <span className="eyebrow">A LITTLE HUNGRY?</span>
                <span className="edition">
                  THE EVERYDAY FOOD CLUB · EST. 2026
                </span>
              </div>
              {error && (
                <div className="error-banner" role="alert">
                  <span>{error}</span>
                  <button
                    aria-label="Dismiss error"
                    onClick={() => setError("")}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              )}
              {tab === "genie" && (
                <>
                  <section
                    className="chat-section"
                    aria-labelledby="genie-heading"
                  >
                    <div className="chat-heading">
                      <div className="genie-mark">✳</div>
                      <div>
                        <h2 id="genie-heading">A table for you & Genie.</h2>
                        <p>
                          {health?.agent_mode === "llm"
                            ? "Your food assistant, powered by Gemini."
                            : "Offline assistant · real menus, real safety checks."}
                        </p>
                      </div>
                      <span className="chat-live">READY WHEN YOU ARE</span>
                    </div>
                    {!messages.length && (
                      <div className="conversation-starters">
                        <p>Start with a craving. We’ll take it from there.</p>
                        <div>
                          {[
                            "Something spicy under ₹300",
                            "A light Jain lunch",
                            "Vegetarian, no dairy, under ₹350",
                          ].map((s, i) => (
                            <button key={s} onClick={() => send(s)}>
                              <span>{["↗", "☀", "♡"][i]}</span>
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div
                      className="messages"
                      role="log"
                      aria-label="Conversation with Genie"
                      aria-live="polite"
                      aria-relevant="additions"
                    >
                      {messages.map((m) => (
                        <article key={m.id} className={`message ${m.role}`}>
                          <span className="message-avatar">
                            {m.role === "user" ? "YOU" : "✳"}
                          </span>
                          <div className="message-body">
                            {m.tools?.length > 0 && (
                              <details className="trace">
                                <summary>
                                  {m.tools.some((t) => t.pending)
                                    ? "Checking your options…"
                                    : `${m.tools.length} tools used · see what happened`}
                                </summary>
                                {m.tools.map((t, i) => (
                                  <details
                                    key={i}
                                    className={t.error ? "tool-error" : ""}
                                  >
                                    <summary>
                                      {t.pending ? "◌" : t.error ? "!" : "✓"}{" "}
                                      {t.name.replaceAll("_", " ")}
                                    </summary>
                                    <pre>
                                      {JSON.stringify(
                                        { input: t.args, result: t.result },
                                        null,
                                        2,
                                      )}
                                    </pre>
                                  </details>
                                ))}
                              </details>
                            )}
                            {m.content ? (
                              <p>{m.content}</p>
                            ) : (
                              <span className="thinking">
                                Genie is checking the menu<span>…</span>
                              </span>
                            )}
                            {m.preview && (
                              <div className="inline-preview">
                                <strong>Review before you order</strong>
                                <span>
                                  {m.preview.items
                                    .map((d) => `${d.quantity} × ${d.name}`)
                                    .join(" · ")}
                                </span>
                                <span>
                                  {rupee(m.preview.total)} · about{" "}
                                  {m.preview.eta_minutes} min
                                </span>
                                <button
                                  disabled={
                                    busy ||
                                    !preview ||
                                    m.preview.confirmation_id !==
                                      preview.confirmation_id
                                  }
                                  className="primary compact"
                                  onClick={() => send("yes")}
                                >
                                  Yes, confirm this order <Icon name="check" />
                                </button>
                              </div>
                            )}
                            {m.order && (
                              <OrderCard
                                order={
                                  orders.find((o) => o.id === m.order.id) ||
                                  m.order
                                }
                                compact
                              />
                            )}
                          </div>
                        </article>
                      ))}
                      <div ref={bottom} />
                    </div>
                    <form
                      className="composer"
                      onSubmit={(e) => {
                        e.preventDefault();
                        send();
                      }}
                    >
                      <label className="sr-only" htmlFor="chat-input">
                        Tell Genie what you would like to eat
                      </label>
                      <textarea
                        id="chat-input"
                        ref={chatInput}
                        rows="1"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            send();
                          }
                        }}
                        placeholder="Something spicy, under ₹300, no peanuts…"
                        maxLength="3000"
                      />
                      <button
                        type="submit"
                        className="send-button"
                        disabled={busy || !input.trim()}
                        aria-label="Send message"
                      >
                        <Icon name="arrow" />
                      </button>
                    </form>
                    <div className="chat-footnote">
                      <Icon name="check" /> Your diet comes first. Your order
                      waits for your yes.
                    </div>
                  </section>
                </>
              )}
              {tab === "explore" && (
                <section className="explore">
                  <span className="handwritten">find your flavour.</span>
                  <h1>
                    Good things
                    <br />
                    <em>on the menu.</em>
                  </h1>
                  <label className="search-box">
                    <span className="sr-only">
                      Search restaurants and dishes
                    </span>
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search a dish, restaurant or cuisine"
                    />
                    <span>↗</span>
                  </label>
                  {!user && (
                    <button className="primary" onClick={demo}>
                      Start demo to browse local menus <Icon name="arrow" />
                    </button>
                  )}
                  <div className="restaurant-grid">
                    {restaurants
                      .filter((r) =>
                        `${r.name} ${r.cuisine} ${r.eligible_dishes.map((d) => d.name).join(" ")}`
                          .toLowerCase()
                          .includes(query.toLowerCase()),
                      )
                      .map((r, i) => (
                        <button
                          className={`restaurant-card tone-${i % 3}`}
                          key={r.id}
                          onClick={() =>
                            run(async () => {
                              setMenu(
                                await api(`/restaurants/${r.id}/menu`, token),
                              );
                              setModal("menu");
                            })
                          }
                        >
                          <div className="restaurant-art">
                            <FoodScene small />
                            <span className="cuisine-stamp">{r.cuisine}</span>
                          </div>
                          <div className="restaurant-details">
                            <h3>{r.name}</h3>
                            <span className="rating">★ {r.rating}</span>
                            <p>
                              {r.cuisine} · {r.city}
                            </p>
                            <small>
                              From{" "}
                              {rupee(
                                Math.min(
                                  ...r.eligible_dishes.map((d) => d.price),
                                ),
                              )}{" "}
                              <span>View menu ↗</span>
                            </small>
                          </div>
                        </button>
                      ))}
                  </div>
                  {user &&
                    !restaurants.filter((r) =>
                      `${r.name} ${r.cuisine} ${r.eligible_dishes.map((d) => d.name).join(" ")}`
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                    ).length && <p>No matching menus. Try another search.</p>}
                </section>
              )}
              {tab === "orders" && (
                <section className="orders-section">
                  <span className="handwritten">from our kitchen to you.</span>
                  <h1>
                    Your delicious
                    <br />
                    <em>little history.</em>
                  </h1>
                  <p className="muted">
                    Demo deliveries advance automatically. No payment is taken.
                  </p>
                  {orders.length ? (
                    orders.map((o) => (
                      <OrderCard
                        key={o.id}
                        order={o}
                        onCancel={() =>
                          run(async () => {
                            await api("/tools/cancel_order", token, "POST", {
                              order_id: o.id,
                            });
                            setOrders((await api("/orders", token)).orders);
                          })
                        }
                      />
                    ))
                  ) : (
                    <div className="empty-orders">
                      <Icon name="bag" width="40" height="40" />
                      <h3>Your first favourite is waiting.</h3>
                      <p>Order with Genie and follow every step here.</p>
                      <button
                        className="primary"
                        onClick={() => setTab("genie")}
                      >
                        Find something good <Icon name="arrow" />
                      </button>
                    </div>
                  )}
                </section>
              )}
              <footer>
                Made for real appetites.
                <span>120 kitchens · 6 cities · one little Genie</span>
              </footer>
            </main>
            <aside className="cart-panel" aria-labelledby="cart-heading">
              <div className="cart-title">
                <h2 id="cart-heading">Your little feast.</h2>
                <span className="cart-count">
                  {cart?.items.reduce((n, d) => n + d.quantity, 0) || 0}
                </span>
              </div>
              <p className="cart-subtitle">GOOD CHOICES GO HERE.</p>
              {cart?.items.length ? (
                <>
                  <div className="cart-restaurant">
                    <Icon name="location" />
                    {cart.restaurant?.name}
                  </div>
                  <div className="cart-items">
                    {cart.items.map((d) => (
                      <div className="cart-item" key={d.id}>
                        <span
                          className={`diet-dot ${d.veg_type !== "veg" ? "nonveg" : ""}`}
                          aria-label={d.veg_type}
                        />
                        <div>
                          <h3>{d.name}</h3>
                          <p>
                            {d.spice_level}/5 spice · {d.veg_type}
                          </p>
                          <p className="allergen-label">
                            {d.allergens.length
                              ? `Contains: ${d.allergens.join(", ")}`
                              : "No listed allergens"}
                          </p>
                          <div className="quantity">
                            <button
                              aria-label={`Remove one ${d.name}`}
                              disabled={busy}
                              onClick={() =>
                                run(async () => {
                                  setCart(
                                    await api(
                                      "/tools/add_to_cart",
                                      token,
                                      "POST",
                                      {
                                        dish_id: d.id,
                                        quantity: Math.max(1, d.quantity - 1),
                                        operation:
                                          d.quantity === 1 ? "remove" : "set",
                                      },
                                    ),
                                  );
                                  setPreview(null);
                                })
                              }
                            >
                              <Icon name="minus" width="14" />
                            </button>
                            <span>{d.quantity}</span>
                            <button
                              aria-label={`Add one ${d.name}`}
                              disabled={busy}
                              onClick={() => add(d)}
                            >
                              <Icon name="plus" width="14" />
                            </button>
                          </div>
                        </div>
                        <strong>{rupee(d.price * d.quantity)}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="cart-totals">
                    <p>
                      Food subtotal<span>{rupee(cart.total)}</span>
                    </p>
                    <p>
                      Delivery & fees
                      <span>
                        ₹0 <small>demo</small>
                      </span>
                    </p>
                    <p className="total">
                      Total<span>{rupee(cart.total)}</span>
                    </p>
                    <p className="eta">
                      ◷ About {cart.eta_minutes} minutes
                      {cart.eta_estimated ? " · city-centre estimate" : ""}
                    </p>
                  </div>
                  {cart.total > 2000 && (
                    <div className="safety-note warning">
                      Above ₹2,000. We’ll ask you to confirm twice.
                    </div>
                  )}
                  <button
                    className="primary checkout"
                    disabled={busy}
                    onClick={checkout}
                  >
                    Review your order <Icon name="arrow" />
                  </button>
                  <button
                    className="clear-cart text-button"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        setCart(await api("/cart", token, "DELETE"));
                        setPreview(null);
                      })
                    }
                  >
                    Clear cart
                  </button>
                </>
              ) : (
                <div className="empty-cart">
                  <div className="drawn-bag">
                    <Icon name="bag" width="54" height="54" />
                    <span>♡</span>
                  </div>
                  <h3>Room for something good.</h3>
                  <p>
                    Tell Genie what you’re craving.
                    <br />
                    Your picks will appear here.
                  </p>
                  <span className="handwritten">don’t be shy!</span>
                </div>
              )}
              <div className="safety-note">
                <Icon name="leaf" />
                <div>
                  <strong>A little care in every order.</strong>
                  <p>
                    Diet & allergen checks happen before anything reaches your
                    cart.
                  </p>
                </div>
              </div>
              <small className="allergen-disclaimer">
                Allergen checks use the supplied menu data. Cross-contact
                information is not available in this demo.
              </small>
              {activeOrders[0] && (
                <div className="tracking-mini">
                  <span className="status-dot" />
                  <strong>{activeOrders[0].status.replaceAll("_", " ")}</strong>
                  <button
                    className="text-button"
                    onClick={() => setTab("orders")}
                  >
                    Track ↗
                  </button>
                </div>
              )}
            </aside>
          </div>
          {modal && !isAuth && (
            <Modal
              title={
                modal === "profile"
                  ? "Your table, your preferences."
                  : modal === "menu"
                    ? menu?.restaurant.name
                    : "One last look."
              }
              onClose={() => {
                setModal(null);
                setError("");
              }}
            >
              {error && (
                <p className="error-banner" role="alert">
                  {error}
                </p>
              )}
              {modal === "profile" && (
                <ProfileForm
                  profile={user.profile}
                  onLogout={() =>
                    run(async () => {
                      await api("/auth/logout", token, "POST", {});
                      sessionStorage.removeItem("twiggy -token");
                      setToken("");
                      setUser(null);
                      setCart(null);
                      setMessages([]);
                      setOrders([]);
                      setRestaurants([]);
                      setPreview(null);
                      setModal(null);
                    })
                  }
                  onSave={(p) =>
                    run(async () => {
                      const profile = await api("/profile", token, "PUT", p);
                      setUser({ ...user, profile });
                      setPreview(null);
                      setModal(null);
                      await refresh();
                    })
                  }
                />
              )}
              {modal === "menu" && menu && (
                <div className="menu-list">
                  <p className="muted">
                    Filtered for your diet and allergens.{" "}
                    {menu.restaurant.is_open
                      ? "Open now."
                      : "Currently closed."}
                  </p>
                  {menu.dishes.map((d) => (
                    <article className="menu-dish" key={d.id}>
                      <div>
                        <h3>
                          <span
                            className={`diet-dot ${d.veg_type !== "veg" ? "nonveg" : ""}`}
                          />
                          {d.name}
                        </h3>
                        <p>
                          {d.veg_type} · Spice {d.spice_level}/5 ·{" "}
                          {d.eta_minutes} min
                        </p>
                        <p className="allergen-label">
                          {d.allergens.length
                            ? `Contains ${d.allergens.join(", ")}`
                            : "No listed allergens"}
                          {d.jain_friendly ? " · Jain-friendly" : ""}
                        </p>
                        <strong>{rupee(d.price)}</strong>
                      </div>
                      <button
                        className="add-button"
                        disabled={!menu.restaurant.is_open || busy}
                        onClick={() => add(d)}
                      >
                        Add <Icon name="plus" width="16" />
                      </button>
                    </article>
                  ))}
                </div>
              )}
              {modal === "approval" && preview && (
                <div className="approval">
                  <p className="eyebrow">
                    NOT ORDERED YET · YOUR APPROVAL MATTERS
                  </p>
                  {preview.items.map((d) => (
                    <div className="approval-row" key={d.id}>
                      <span>
                        {d.quantity} × {d.name}
                        <small>
                          {d.allergens.length
                            ? `Contains ${d.allergens.join(", ")}`
                            : "No listed allergens"}
                        </small>
                      </span>
                      <strong>{rupee(d.quantity * d.price)}</strong>
                    </div>
                  ))}
                  <div className="approval-row total">
                    <span>Total · including all fees</span>
                    <strong>{rupee(preview.total)}</strong>
                  </div>
                  <p>Arriving in about {preview.eta_minutes} minutes.</p>
                  <p className="muted">
                    Deliver to: {user?.profile.address?.label}
                  </p>
                  <p className="muted">
                    Preview expires at{" "}
                    {new Date(preview.expires_at).toLocaleTimeString()}.
                  </p>
                  {preview.total > user.profile.budget && (
                    <p className="safety-note warning">
                      This exceeds your default budget of{" "}
                      {rupee(user.profile.budget)}.
                    </p>
                  )}
                  {preview.total > 2000 && (
                    <p className="safety-note warning">
                      {preview.approved
                        ? "Please confirm once more to approve this order above ₹2,000."
                        : "Orders above ₹2,000 need two separate approvals."}
                    </p>
                  )}
                  <button className="primary checkout" onClick={approvePreview}>
                    {preview.total > 2000 && !preview.approved
                      ? "Approve higher spend"
                      : "Yes, place this order"}{" "}
                    <Icon name="check" />
                  </button>
                  <button
                    className="text-button cancel-approval"
                    onClick={() => setModal(null)}
                  >
                    Keep thinking · don’t order yet
                  </button>
                </div>
              )}
            </Modal>
          )}
        </>
      )}
    </>
  );
}

function Modal({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const prior = document.activeElement;
    ref.current.showModal();
    return () => {
      prior?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-inner">
        <div className="modal-heading">
          <h2 id="modal-title">{title}</h2>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function AuthForm({ onSubmit, onDemo, initialSignup }) {
  const [signup, setSignup] = useState(initialSignup),
    [show, setShow] = useState(false),
    [google, setGoogle] = useState(false);
  useEffect(() => {
    api("/auth/providers")
      .then((p) => setGoogle(p.google))
      .catch(() => {});
  }, []);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSubmit(signup ? "/auth/signup" : "/auth/login", {
          email: f.get("email"),
          password: f.get("password"),
        });
      }}
      className="form"
    >
      <p className="muted">
        {signup
          ? "Join Twiggy to save your food preferences."
          : "Sign in to Twiggy to order your favorite dishes."}
      </p>
      <label>
        Email
        <input name="email" type="email" required autoComplete="email" />
      </label>
      <label>
        Password
        <input
          name="password"
          type={show ? "text" : "password"}
          required
          minLength="10"
          maxLength="128"
          autoComplete={signup ? "new-password" : "current-password"}
        />
        <button
          type="button"
          className="show-pass"
          aria-pressed={show}
          onClick={() => setShow(!show)}
        >
          {show ? "Hide" : "Show"} password
        </button>
        <small>At least 10 characters.</small>
      </label>
      <button className="primary" type="submit">
        {signup ? "Create account" : "Log In"}
      </button>
      <div className="auth-divider">
        <span>or sign in with</span>
      </div>
      <button
        type="button"
        className="google-button"
        disabled={!google}
        aria-describedby="google-setup-note"
        onClick={() => {
          location.href = "/api/auth/google/start";
        }}
      >
        <span aria-hidden="true">G</span> Continue with Google
      </button>
      {!google && (
        <small id="google-setup-note" className="muted">
          Google sign-in is not configured yet. Email/password and demo access
          are available.
        </small>
      )}
      <button
        type="button"
        className="text-button"
        onClick={() => setSignup(!signup)}
      >
        {signup ? "Already a member? Sign in" : "New here? Create an account"}
      </button>
      <button type="button" className="secondary" onClick={onDemo}>
        Just exploring? Try the demo
      </button>
    </form>
  );
}
function Plate() {
  return (
    <div className="plate-art" aria-hidden="true">
      <div className="blob" />
      <svg className="swirl" viewBox="0 0 500 500">
        <path
          pathLength="1"
          d="M40 130C150 20 520 40 440 110S90 190 120 250s420-90 370 0-250 130-300 100"
        />
      </svg>
      <img className="hero-plate" src="/chicken.webp" alt="" />
      <i className="leaf l1" />
      <i className="leaf l2" />
      <i className="leaf l3" />
      <i className="chili c1" />
      <i className="chili c2" />
      <div className="taste">
        Taste the Pleasant Experience<b>★★★★★</b>
      </div>
    </div>
  );
}
function ProfileForm({ profile, onSave, onLogout }) {
  const [p, setP] = useState(profile);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSave({
          ...p,
          allergens: String(f.get("allergens"))
            .split(",")
            .map((a) => a.trim())
            .filter(Boolean),
          budget: Number(f.get("budget")),
          address: {
            label: f.get("address"),
            lat: Number(f.get("lat")),
            lng: Number(f.get("lng")),
          },
        });
      }}
    >
      <div className="form-grid">
        <label>
          City
          <select
            value={p.city}
            onChange={(e) => setP({ ...p, city: e.target.value })}
          >
            {Object.keys(cityCenters).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select
            value={p.diet}
            onChange={(e) => setP({ ...p, diet: e.target.value })}
          >
            <option value="veg">Vegetarian</option>
            <option value="jain">Jain</option>
            <option value="eggetarian">Eggetarian</option>
            <option value="nonveg">Non-vegetarian</option>
          </select>
        </label>
      </div>
      <label>
        Allergens to avoid
        <input
          name="allergens"
          defaultValue={p.allergens.join(", ")}
          placeholder="peanut, dairy, gluten"
        />
        <small>
          Separate with commas. Supported menu labels: peanut, tree_nut, dairy,
          egg, soy, gluten, shellfish, fish, sesame.
        </small>
      </label>
      <label>
        Default budget (₹)
        <input
          name="budget"
          type="number"
          min="1"
          max="100000"
          required
          defaultValue={p.budget}
        />
      </label>
      <label>
        Delivery address
        <input
          name="address"
          required
          minLength="3"
          defaultValue={p.address?.label || ""}
          placeholder="Flat, building, street, neighbourhood"
        />
      </label>
      <div className="form-grid">
        <label>
          Latitude
          <input
            name="lat"
            type="number"
            step="any"
            min="-90"
            max="90"
            required
            defaultValue={p.address?.lat ?? ""}
          />
        </label>
        <label>
          Longitude
          <input
            name="lng"
            type="number"
            step="any"
            min="-180"
            max="180"
            required
            defaultValue={p.address?.lng ?? ""}
          />
        </label>
      </div>
      <small className="muted">
        Copy coordinates from your map pin. We use them to estimate delivery
        time.
      </small>
      <button className="primary">
        Save preferences <Icon name="check" />
      </button>
      <button className="text-button" type="button" onClick={onLogout}>
        Sign out of this account
      </button>
    </form>
  );
}
function OrderCard({ order: o, onCancel, compact = false }) {
  const states = [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ];
  const ix = states.indexOf(o.status);
  return (
    <article className={`order-card ${compact ? "compact-order" : ""}`}>
      <div className="order-heading">
        <span className="eyebrow">ORDER {o.id.slice(0, 8).toUpperCase()}</span>
        <strong>{rupee(o.total)}</strong>
      </div>
      <h3>{o.restaurant?.name}</h3>
      <p>{o.items.map((d) => `${d.quantity} × ${d.name}`).join(" · ")}</p>
      <span
        className={`order-status ${o.status === "CANCELLED" ? "cancelled" : ""}`}
      >
        {o.status.replaceAll("_", " ")}
      </span>
      {o.status !== "CANCELLED" && (
        <ol className="order-progress" aria-label="Delivery progress">
          {states.map((s, i) => (
            <li
              key={s}
              className={i <= ix ? "complete" : ""}
              aria-current={i === ix ? "step" : undefined}
            >
              <span>{i < ix ? "✓" : i + 1}</span>
              <small>{s.toLowerCase().replaceAll("_", " ")}</small>
            </li>
          ))}
        </ol>
      )}
      {onCancel && ["PLACED", "ACCEPTED"].includes(o.status) && (
        <button className="text-button" onClick={onCancel}>
          Cancel order
        </button>
      )}
    </article>
  );
}

createRoot(document.getElementById("root")).render(<App />);
