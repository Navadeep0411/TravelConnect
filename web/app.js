// TravelConnect AI - web client (mobile-first). Plain JavaScript, no build step.

// ------------------------------------------------------------------ helpers
const $ = (sel, el = document) => el.querySelector(sel);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k === "svg") el.innerHTML = v; // trusted static icon markup only
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

const initials = (name) => (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
function ago(t) {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
function hash01(n) {
  let x = (Number(n) * 2654435761) % 4294967296;
  x = (x ^ (x >>> 15)) >>> 0;
  return (x % 10000) / 10000;
}
function offset(p, dist, brng) {
  const R = 6371000, d = dist / R, b = (brng * Math.PI) / 180;
  const la1 = (p.lat * Math.PI) / 180, lo1 = (p.lng * Math.PI) / 180;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: (la2 * 180) / Math.PI, lng: (lo2 * 180) / Math.PI };
}

const ICON = {
  discover: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>',
  requests: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>',
  chats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  collab: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6"/></svg>',
  profile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  verified: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 2.2 3.2-.4.9 3.1 2.8 1.6-1.3 3 1.3 3-2.8 1.6-.9 3.1-3.2-.4L12 22l-2.4-2.2-3.2.4-.9-3.1L2.7 15.5l1.3-3-1.3-3 2.8-1.6.9-3.1 3.2.4z"/><path d="M8.5 12.5l2.3 2.3 4.7-5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg>',
};
const icon = (name, cls = "") => h("span", { class: cls, svg: ICON[name], "aria-hidden": "true", style: "display:inline-flex" });

const MODE_LABEL = { waiting: "Waiting", walking: "Walking", travelling: "Travelling", highspeed: "High-speed travel" };
const radiusLabel = (m) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
const INTEREST_SUGGESTIONS = ["AI", "Machine Learning", "Data Science", "Web Development", "Mobile apps", "Cybersecurity", "Cloud", "Design", "Startups", "Hackathons", "Open source", "Blockchain", "Product", "Research", "Finance", "Robotics"];
const LOC_SOURCES = [
  ["gps", "Real GPS"],
  ["sim-waiting", "Wait"],
  ["sim-walking", "Walk"],
  ["sim-bus", "Bus"],
  ["sim-train", "Train"],
];
const DEFAULT_POS = { lat: 17.4435, lng: 78.3772 };

// ------------------------------------------------------------------ state & API
const state = {
  token: store.get("tc_token"),
  me: null,
  status: null,
  tab: "discover",
  nearby: null,
  requests: { incoming: [], outgoing: [] },
  reqSeg: "incoming",
  connections: [],
  unread: new Set(),
  chat: null,
  posts: null,
  locSource: store.get("tc_loc") || "sim-bus",
  locInfo: null,
  socket: null,
  verifySent: false,
};

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && state.token && !path.startsWith("/auth/")) {
    signOutLocal();
    throw new Error("Your session ended. Please log in again.");
  }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast${isError ? " error" : ""}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

async function run(fn, btn) {
  if (btn) btn.disabled = true;
  try {
    return await fn();
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ------------------------------------------------------------------ bottom sheet
function openSheet(...content) {
  const sheet = $("#sheet");
  sheet.replaceChildren(h("div", { class: "grab" }), ...content);
  sheet.hidden = false;
  $("#sheet-backdrop").hidden = false;
}
function closeSheet() {
  $("#sheet").hidden = true;
  $("#sheet-backdrop").hidden = true;
}
document.addEventListener("click", (e) => { if (e.target.id === "sheet-backdrop") closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

// ------------------------------------------------------------------ location engine
const loc = {
  watchId: null,
  timer: null,
  keepAlive: null,
  pos: null,
  heading: 60,
  lastFix: null,
  lastSent: 0,

  async start() {
    this.stop();
    if (!state.me?.travel_on) return;
    if (state.locSource === "gps") {
      if (!navigator.geolocation) {
        toast("GPS is not available here. Using simulation.", true);
        return setSource("sim-waiting");
      }
      this.watchId = navigator.geolocation.watchPosition(
        (p) => {
          this.lastFix = { lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed, heading: p.coords.heading, accuracy: p.coords.accuracy };
          this.send(this.lastFix);
        },
        () => {
          toast("Location permission denied. Switched to simulation.", true);
          setSource("sim-waiting");
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }
      );
      // Browsers stop sending fixes when you stand still - resend the last one so you stay discoverable.
      this.keepAlive = setInterval(() => this.lastFix && this.send(this.lastFix, true), 10000);
    } else {
      if (!this.pos) this.pos = await startPosition();
      const speeds = { "sim-waiting": 0, "sim-walking": 1.4, "sim-bus": 11, "sim-train": 25 };
      const tick = () => {
        const v = speeds[state.locSource] || 0;
        if (v > 0) {
          this.heading = (this.heading + (Math.random() * 6 - 3) + 360) % 360;
          this.pos = offset(this.pos, v * 3, this.heading);
        }
        const jittered = offset(this.pos, Math.random() * 4, Math.random() * 360);
        this.send({ ...jittered, accuracy: 8 }, true);
      };
      tick();
      this.timer = setInterval(tick, 3000);
    }
  },

  stop() {
    if (this.watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    clearInterval(this.timer);
    clearInterval(this.keepAlive);
    this.timer = this.keepAlive = null;
  },

  async send(p, force = false) {
    if (!force && Date.now() - this.lastSent < 2500) return;
    this.lastSent = Date.now();
    try {
      const r = await api("/location", { method: "POST", body: p });
      if (!r.ignored) {
        const changed = !state.locInfo || state.locInfo.mode !== r.mode;
        state.locInfo = r;
        if (state.tab === "discover" && changed) refreshDiscover();
      }
    } catch (err) {
      if (/Travel Mode/.test(err.message)) this.stop();
    }
  },
};

function startPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(DEFAULT_POS);
    const done = (p) => resolve(p);
    const t = setTimeout(() => done(DEFAULT_POS), 4000);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(t); done({ lat: p.coords.latitude, lng: p.coords.longitude }); },
      () => { clearTimeout(t); done(DEFAULT_POS); },
      { timeout: 4000, maximumAge: 60000 }
    );
  });
}

function setSource(src) {
  state.locSource = src;
  store.set("tc_loc", src);
  loc.start();
  if (state.tab === "discover") render();
}

// ------------------------------------------------------------------ data loading
async function loadMe() {
  state.me = await api("/me");
}
async function loadNearby() {
  state.nearby = await api("/nearby");
}
async function loadRequests() {
  state.requests = await api("/requests");
  updateBadges();
}
async function loadConnections() {
  state.connections = await api("/connections");
  updateBadges();
}
async function loadPosts() {
  state.posts = await api("/posts");
}

async function refreshDiscover() {
  try {
    await loadNearby();
    if (state.tab === "discover" && $("#sheet").hidden) renderMain();
  } catch {}
}

// ------------------------------------------------------------------ realtime
function connectSocket() {
  if (state.socket || typeof io !== "function") return;
  const s = io({ auth: { token: state.token } });
  state.socket = s;
  s.on("request:new", async () => {
    toast("New connection request nearby");
    await loadRequests().catch(() => {});
    if (state.tab === "requests") renderMain();
    refreshDiscover();
  });
  s.on("request:accepted", async ({ name }) => {
    toast(`${name} accepted your request. Chat is unlocked!`);
    await Promise.all([loadConnections(), loadRequests()]).catch(() => {});
    refreshDiscover();
    if (state.tab === "chats" || state.tab === "requests") renderMain();
  });
  s.on("connection:new", async () => {
    await loadConnections().catch(() => {});
    if (state.tab === "chats" && !state.chat) renderMain();
  });
  s.on("message:new", ({ connectionId, message }) => {
    if (state.chat && state.chat.connectionId === connectionId) {
      if (!state.chat.messages.some((m) => m.id === message.id)) state.chat.messages.push(message);
      if (state.tab === "chats") renderMain(true);
    } else if (!message.mine) {
      state.unread.add(connectionId);
      toast("New message");
    }
    loadConnections().then(() => state.tab === "chats" && !state.chat && renderMain()).catch(() => {});
  });
  s.on("connect_error", () => {});
}

// ------------------------------------------------------------------ shell
function render() {
  const root = $("#root");
  if (!state.token || !state.me) {
    root.replaceChildren(authView());
    return;
  }
  if (!$(".topbar", root)) {
    root.replaceChildren(
      h("header", { class: "topbar" },
        h("div", { class: "brand" }, h("img", { src: "/icon.svg", alt: "" }), "TravelConnect", h("span", {}, "AI")),
        h("div", { class: "spacer" }),
        h("button", { class: "sos-btn", onclick: openSos, "aria-label": "Emergency SOS" }, "SOS")
      ),
      h("main", { id: "main" }),
      h("nav", { class: "tabs", "aria-label": "Main" },
        tabBtn("discover", "Discover"),
        tabBtn("requests", "Requests"),
        tabBtn("chats", "Chats"),
        tabBtn("collab", "Collab"),
        tabBtn("profile", "Profile")
      )
    );
  }
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
  updateBadges();
  renderMain();
}

function tabBtn(id, label) {
  return h("button", { class: "tab", "data-tab": id, onclick: () => switchTab(id) },
    icon(id), h("span", {}, label), h("span", { class: "badge", hidden: true, "data-badge": id }));
}

async function switchTab(id) {
  state.tab = id;
  if (id !== "chats") state.chat = null;
  render();
  try {
    if (id === "discover") await loadNearby();
    if (id === "requests") await loadRequests();
    if (id === "chats") await loadConnections();
    if (id === "collab") await loadPosts();
    if (state.tab === id) renderMain();
  } catch (err) {
    toast(err.message, true);
  }
}

function updateBadges() {
  const set = (id, n) => {
    const b = document.querySelector(`[data-badge="${id}"]`);
    if (!b) return;
    b.textContent = n;
    b.hidden = !n;
  };
  set("requests", state.requests.incoming.length);
  set("chats", state.unread.size);
}

function renderMain(keepBottom = false) {
  const main = $("#main");
  if (!main) return;
  const views = { discover: discoverView, requests: requestsView, chats: chatsView, collab: collabView, profile: profileView };
  const prevScroll = main.scrollTop;
  main.replaceChildren(views[state.tab]());
  main.scrollTop = keepBottom ? main.scrollHeight : prevScroll;
}

// ------------------------------------------------------------------ auth
function authView() {
  let mode = "login";
  const err = h("div", { class: "error" });
  const name = h("input", { class: "input", placeholder: "Your name", autocomplete: "name" });
  const email = h("input", { class: "input", type: "email", placeholder: "Email", autocomplete: "email" });
  const pass = h("input", { class: "input", type: "password", placeholder: "Password (8+ characters)", autocomplete: "current-password" });
  const nameField = h("label", { class: "field", hidden: true }, "Name", name);
  const submit = h("button", { class: "btn primary block", type: "submit" }, "Log in");
  const swapText = h("span", {}, "New here? ");
  const swapBtn = h("button", { type: "button" }, "Create an account");

  const form = h("form", { class: "stack", onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      submit.disabled = true;
      try {
        const body = { email: email.value, password: pass.value, name: name.value };
        const r = await api(mode === "login" ? "/auth/login" : "/auth/register", { method: "POST", body });
        state.token = r.token;
        store.set("tc_token", r.token);
        state.me = r.user;
        state.tab = r.user.profile_complete ? "discover" : "profile";
        await startSession();
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        submit.disabled = false;
      }
    } },
    nameField,
    h("label", { class: "field" }, "Email", email),
    h("label", { class: "field" }, "Password", pass),
    err,
    submit
  );

  swapBtn.addEventListener("click", () => {
    mode = mode === "login" ? "register" : "login";
    nameField.hidden = mode === "login";
    submit.textContent = mode === "login" ? "Log in" : "Create account";
    swapText.textContent = mode === "login" ? "New here? " : "Already have an account? ";
    swapBtn.textContent = mode === "login" ? "Create an account" : "Log in";
    pass.autocomplete = mode === "login" ? "current-password" : "new-password";
    err.textContent = "";
  });

  return h("div", { class: "auth" },
    h("div", { class: "hero" },
      h("img", { src: "/icon.svg", alt: "" }),
      h("h1", {}, "TravelConnect AI"),
      h("p", { class: "sub" }, "Turn travel time into networking. Meet people nearby who share your skills and goals, only when you both agree.")
    ),
    form,
    h("div", { class: "switch-link" }, swapText, swapBtn)
  );
}

// ------------------------------------------------------------------ discover
function discoverView() {
  const me = state.me;
  const n = state.nearby;
  const wrap = h("div", {});

  const toggle = h("input", { type: "checkbox", checked: me.travel_on, "aria-label": "Travel Mode" });
  toggle.addEventListener("change", () => {
    if (toggle.checked) {
      toggle.checked = false;
      openTravelSheet();
    } else {
      run(async () => {
        state.me = await api("/travel", { method: "POST", body: { on: false } });
        loc.stop();
        state.locInfo = null;
        state.nearby = null;
        toast("Travel Mode off. Your location was deleted.");
        render();
      });
    }
  });

  const info = state.locInfo || (n?.located ? { mode: n.mode, radius: n.radius, speedKmh: n.speedKmh } : null);
  wrap.append(
    h("div", { class: "travel-card" },
      h("div", { class: "row between" },
        h("div", {},
          h("h3", {}, "Travel Mode"),
          h("p", {}, me.travel_on
            ? `Visible to people nearby${me.travel_until ? ` until ${new Date(me.travel_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}. Only an approximate distance is shared.`
            : "Turn on to discover people nearby. Location is shared only while this is on.")
        ),
        h("label", { class: "toggle" }, toggle, h("span", {}))
      ),
      me.travel_on && info
        ? h("div", { class: "mode-pill" }, h("span", { class: "dot" }),
            `${MODE_LABEL[info.mode] || info.mode} · ${radiusLabel(info.radius)} radius${info.speedKmh > 0 ? ` · ${info.speedKmh} km/h` : ""}`)
        : me.travel_on ? h("div", { class: "mode-pill" }, h("span", { class: "dot" }), "Finding your location…") : null
    )
  );

  if (me.invisible && me.travel_on) wrap.append(h("div", { class: "notice", style: "margin-top:12px" }, "Invisible mode is on: you can browse, but nobody can see you."));

  if (me.travel_on) {
    wrap.append(
      h("div", { style: "margin-top:12px" },
        h("div", { class: "small muted", style: "margin:0 0 6px 4px" }, "Location source"),
        h("div", { class: "seg", role: "group", "aria-label": "Location source" },
          LOC_SOURCES.map(([id, label]) => h("button", { class: state.locSource === id ? "on" : "", onclick: () => setSource(id) }, label))
        )
      )
    );
  }

  if (!me.profile_complete) {
    wrap.append(h("div", { class: "notice", style: "margin-top:12px" }, "Add a headline and your interests in Profile so the AI can match you."));
  }

  if (!me.travel_on) {
    wrap.append(h("div", { class: "empty" }, h("strong", {}, "You're offline"), "Switch on Travel Mode while you commute or wait, and we'll show relevant people around you."));
    return wrap;
  }
  if (!n || !n.located) {
    wrap.append(h("div", { class: "empty" }, h("strong", {}, "Locating you…"), "This takes a few seconds."));
    return wrap;
  }

  wrap.append(radar(n));

  const top = (n.clusters || [])[0];
  if (top) {
    const others = n.clusters.slice(1).map((c) => c.label);
    wrap.append(h("div", { class: "cluster" },
      `${top.count} people into ${top.label} are near you right now${others.length ? ` (also: ${others.join(", ")})` : ""}`));
  }

  if (!n.people.length) {
    wrap.append(
      h("div", { class: "empty" }, h("strong", {}, "No one nearby yet"),
        state.status?.demo ? "For a demo, add fictional people around you." : "Try again in a busier place.",
        state.status?.demo ? h("div", { style: "margin-top:12px" }, h("button", { class: "btn primary", onclick: (e) => addDemo(e.currentTarget) }, "Add demo people nearby")) : null
      )
    );
    return wrap;
  }

  wrap.append(h("h2", {}, `${n.people.length} ${n.people.length === 1 ? "person" : "people"} nearby`));
  wrap.append(h("div", { class: "stack" }, n.people.map(personCard)));
  wrap.append(h("p", { class: "small muted", style: "text-align:center;margin-top:16px" },
    n.ai === "ready" ? "Matched with Sentence-Transformers embeddings (all-MiniLM-L6-v2)." : n.ai === "loading" ? "AI model is loading; using keyword matching for now." : "Using keyword matching."));
  return wrap;
}

function radar(n) {
  const S = 240, C = S / 2, R = 108;
  const ns = "http://www.w3.org/2000/svg";
  const el = (tag, attrs) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const svg = el("svg", { viewBox: `0 0 ${S} ${S}`, class: "radar", role: "img", "aria-label": `${n.people.length} people within ${radiusLabel(n.radius)}` });
  const rings = [300, 500, 1000, 3000].filter((v) => v <= n.radius);
  rings.forEach((v, i) => {
    const r = (R * v) / n.radius;
    svg.append(el("circle", { cx: C, cy: C, r, fill: "#F2672E", "fill-opacity": 0.05, stroke: "#F2672E", "stroke-opacity": 0.45, "stroke-dasharray": i === rings.length - 1 ? "4 4" : "none" }));
    const label = el("text", { x: C, y: C - r + 12, "text-anchor": "middle", "font-size": 9, fill: "#c2410c" });
    label.textContent = radiusLabel(v);
    svg.append(label);
  });
  // Spread each person somewhere inside their distance band (stable per person, never their real spot).
  const distFor = (band, k) => {
    const within = (lo, hi) => lo + (hi - lo) * k;
    if (band.startsWith("<")) return within(70, 290);
    if (band === "~500 m") return within(320, 640);
    if (band === "~1 km") return within(680, 1200);
    return parseFloat(band.replace("~", "")) * within(800, 1000);
  };
  for (const p of n.people) {
    const r = Math.max(16, Math.min(R * 0.96, (R * distFor(p.band, hash01(p.id * 7 + 3))) / n.radius));
    const a = hash01(p.id) * Math.PI * 2;
    const x = C + r * Math.cos(a), y = C + r * Math.sin(a);
    const fill = p.match >= 75 ? "#1F9D8B" : p.match >= 50 ? "#F2672E" : "#9AA3B2";
    svg.append(el("circle", { cx: x, cy: y, r: p.sameRoute ? 7 : 5.5, fill, stroke: p.sameRoute ? "#111827" : "#fff", "stroke-width": 2 }));
  }
  svg.append(el("circle", { cx: C, cy: C, r: 8, fill: "#F2672E", stroke: "#fff", "stroke-width": 3 }));
  return h("div", {},
    h("div", { class: "radar-wrap" }, svg),
    h("div", { class: "radar-note" }, "Dots show distance bands only. Directions are randomised for privacy. Green = strong match, outlined = on your route.")
  );
}

function personCard(p) {
  const rel = p.relation || { state: "none" };
  const connected = rel.state === "connected";
  const title = connected ? p.name : p.headline;
  const meta = [p.band, p.moving ? MODE_LABEL[p.moving] : null].filter(Boolean).join(" · ");

  let actions;
  if (rel.state === "none") actions = [h("button", { class: "btn primary", onclick: () => openConnect(p) }, "Connect")];
  else if (rel.state === "sent") actions = [h("button", { class: "btn ghost", disabled: true }, "Request sent")];
  else if (rel.state === "received") actions = [
    h("button", { class: "btn teal", onclick: (e) => respond(rel.requestId, true, e.currentTarget) }, "Accept"),
    h("button", { class: "btn ghost", onclick: (e) => respond(rel.requestId, false, e.currentTarget) }, "Decline"),
  ];
  else actions = [h("button", { class: "btn dark", onclick: () => openChat(rel.connectionId) }, "Message")];

  return h("div", { class: "card person" },
    h("div", { class: "top" },
      h("div", { class: `avatar ${connected ? "" : "anon"}` }, connected ? initials(p.name) : initials(p.role || p.headline)),
      h("div", { class: "who" },
        h("div", { class: "t" }, h("span", { class: "name" }, title), p.verified ? h("span", { class: "verified", title: "Verified", svg: ICON.verified }) : null),
        h("div", { class: "m" }, connected ? `${p.headline} · ${meta}` : meta)
      ),
      h("div", { class: "match" }, h("b", {}, `${p.match}%`), h("small", {}, "MATCH"))
    ),
    p.sameRoute || p.common.length
      ? h("div", { class: "chips" },
          p.sameRoute ? h("span", { class: "chip orange" }, "On your route") : null,
          p.common.slice(0, 4).map((c) => h("span", { class: "chip teal" }, c)))
      : null,
    h("ul", { class: "reasons" }, p.reasons.filter((r) => r !== "Likely on your route" && !r.startsWith("Shares")).slice(0, 2).map((r) => h("li", {}, r))),
    h("div", { class: "actions" }, actions,
      h("button", { class: "icon-btn", "aria-label": "More options", svg: ICON.more, onclick: () => openSafety(p.id, title) }))
  );
}

function openTravelSheet() {
  const go = (mins) =>
    run(async () => {
      state.me = await api("/travel", { method: "POST", body: { on: true, durationMin: mins } });
      closeSheet();
      state.locInfo = null;
      await loc.start();
      render();
      setTimeout(refreshDiscover, 1500);
    });
  openSheet(
    h("h3", {}, "Share your location for…"),
    h("p", { class: "sub" }, "Only a rounded, approximate distance is shown to others. Your location is deleted when Travel Mode ends."),
    h("div", { class: "stack" },
      h("button", { class: "btn ghost block", onclick: () => go(30) }, "30 minutes"),
      h("button", { class: "btn ghost block", onclick: () => go(60) }, "1 hour"),
      h("button", { class: "btn primary block", onclick: () => go(0) }, "Until I turn it off")
    )
  );
}

function openConnect(p) {
  const common = p.common[0] || p.interests[0] || "tech";
  const note = h("textarea", { class: "input", maxlength: 300 }, `Hi! I noticed we're both into ${common}. Would you like to connect?`);
  const bar = (label, v) =>
    h("div", { style: "margin:6px 0" },
      h("div", { class: "row between small" }, h("span", { class: "muted" }, label), h("b", {}, `${v}%`)),
      h("div", { style: "height:6px;background:var(--tint);border-radius:6px;overflow:hidden" },
        h("div", { style: `height:100%;width:${v}%;background:var(--teal)` })));
  openSheet(
    h("h3", {}, `Connect with this ${p.headline}?`),
    h("p", { class: "sub" }, `${p.band} away · ${p.match}% match`),
    h("div", { class: "card tint" },
      h("div", { class: "kicker" }, "Why this match"),
      h("ul", { class: "reasons", style: "margin-top:8px" }, p.reasons.map((r) => h("li", {}, r))),
      h("div", { style: "margin-top:10px" },
        bar(`Profile similarity (${p.breakdown.method === "embeddings" ? "AI embeddings" : "keywords"})`, p.breakdown.semantic),
        bar("Shared skills and interests", p.breakdown.tags),
        bar("Goals fit", p.breakdown.goals))
    ),
    h("label", { class: "field", style: "margin-top:14px" }, "Add a note", note),
    h("p", { class: "small muted" }, "They'll see your headline and interests. Your name and links are shared only if they accept."),
    h("button", { class: "btn primary block", onclick: (e) => run(async () => {
      await api("/requests", { method: "POST", body: { toId: p.id, note: note.value } });
      closeSheet();
      toast("Request sent");
      state.nearby = await api("/nearby").catch(() => state.nearby);
      renderMain();
    }, e.currentTarget) }, "Send request")
  );
}

async function addDemo(btn) {
  await run(async () => {
    const r = await api("/demo/populate", { method: "POST" });
    toast(`Added ${r.added} demo people around you`);
    await new Promise((res) => setTimeout(res, 2100));
    await loadNearby();
    if (state.tab === "discover") renderMain();
  }, btn);
}

// ------------------------------------------------------------------ safety (block / report / SOS)
function openSafety(userId, label, after) {
  openSheet(
    h("h3", {}, label),
    h("div", { class: "stack", style: "margin-top:10px" },
      h("button", { class: "btn ghost block", onclick: (e) => run(async () => {
        await api("/block", { method: "POST", body: { userId } });
        closeSheet();
        toast("Blocked. They can no longer see or contact you.");
        await afterSafety(after);
      }, e.currentTarget) }, "Block"),
      h("button", { class: "btn danger block", onclick: () => openReport(userId, label, after) }, "Report"),
      h("button", { class: "btn ghost block", onclick: closeSheet }, "Cancel")
    )
  );
}

function openReport(userId, label, after) {
  let reason = null;
  const reasons = state.status?.reportReasons || ["Harassment", "Fake profile", "Spam", "Offensive language", "Scam", "Other"];
  const chips = h("div", { class: "chips" });
  const drawChips = () => chips.replaceChildren(...reasons.map((r) =>
    h("button", { class: `chip selectable ${reason === r ? "on" : ""}`, type: "button", onclick: () => { reason = r; drawChips(); } }, r)));
  drawChips();
  const details = h("textarea", { class: "input", placeholder: "What happened? (optional)", maxlength: 500 });
  openSheet(
    h("h3", {}, `Report ${label}`),
    h("p", { class: "sub" }, "Reports are confidential. We also block this person for you."),
    chips,
    h("label", { class: "field", style: "margin-top:12px" }, "Details", details),
    h("button", { class: "btn danger block", style: "margin-top:12px", onclick: (e) => {
      if (!reason) return toast("Choose a reason", true);
      run(async () => {
        await api("/report", { method: "POST", body: { userId, reason, details: details.value } });
        closeSheet();
        toast("Thanks. The report was sent and they are blocked.");
        await afterSafety(after);
      }, e.currentTarget);
    } }, "Send report")
  );
}

async function afterSafety(after) {
  state.chat = null;
  await Promise.all([loadNearby(), loadRequests(), loadConnections()]).catch(() => {});
  if (after) after();
  renderMain();
}

function openSos() {
  openSheet(
    h("h3", {}, "Emergency SOS"),
    h("p", { class: "sub" }, state.me.sos_contact
      ? `This alerts your trusted contact (${state.me.sos_contact}) with your live location.`
      : "Add a trusted contact in Profile → Safety contact so we can alert them."),
    h("div", { class: "stack" },
      h("button", { class: "btn block", style: "background:var(--red);color:#fff", onclick: (e) => run(async () => {
        const r = await api("/sos", { method: "POST" });
        closeSheet();
        toast(r.message, !r.contact);
      }, e.currentTarget) }, "Send SOS alert"),
      h("a", { class: "btn ghost block", href: "tel:112", style: "text-decoration:none" }, "Call 112 (emergency)"),
      h("button", { class: "btn ghost block", onclick: closeSheet }, "Cancel")
    )
  );
}

// ------------------------------------------------------------------ requests
async function respond(requestId, accept, btn) {
  await run(async () => {
    const r = await api(`/requests/${requestId}/${accept ? "accept" : "decline"}`, { method: "POST" });
    toast(accept ? "Connected! Chat is unlocked." : "Declined. They won't be notified.");
    await Promise.all([loadRequests(), loadConnections(), loadNearby()]).catch(() => {});
    if (accept && r.connectionId) return openChat(r.connectionId);
    renderMain();
  }, btn);
}

function requestsView() {
  const { incoming, outgoing } = state.requests;
  const seg = h("div", { class: "seg", style: "margin:6px 0 14px" },
    h("button", { class: state.reqSeg === "incoming" ? "on" : "", onclick: () => { state.reqSeg = "incoming"; renderMain(); } }, `Received (${incoming.length})`),
    h("button", { class: state.reqSeg === "outgoing" ? "on" : "", onclick: () => { state.reqSeg = "outgoing"; renderMain(); } }, `Sent (${outgoing.length})`)
  );
  const wrap = h("div", {}, h("h1", {}, "Requests"), h("p", { class: "sub" }, "Nobody can message you until you accept. Declining is private: the sender is never told."), seg);

  if (state.reqSeg === "incoming") {
    if (!incoming.length) wrap.append(h("div", { class: "empty" }, h("strong", {}, "No requests right now"), "When someone nearby wants to connect, it shows up here."));
    else wrap.append(h("div", { class: "stack" }, incoming.map((r) =>
      h("div", { class: "card person" },
        h("div", { class: "top" },
          h("div", { class: "avatar anon" }, initials(r.person.role || r.person.headline)),
          h("div", { class: "who" },
            h("div", { class: "t" }, h("span", { class: "name" }, r.person.headline), r.person.verified ? h("span", { class: "verified", svg: ICON.verified }) : null),
            h("div", { class: "m" }, ago(r.created_at))),
          h("div", { class: "match" }, h("b", {}, `${r.match}%`), h("small", {}, "MATCH"))
        ),
        r.note ? h("div", { class: "card tint", style: "font-size:14px" }, `"${r.note}"`) : null,
        r.common.length ? h("div", { class: "chips" }, r.common.slice(0, 4).map((c) => h("span", { class: "chip teal" }, c))) : null,
        h("div", { class: "actions" },
          h("button", { class: "btn ghost", onclick: (e) => respond(r.id, false, e.currentTarget) }, "Decline"),
          h("button", { class: "btn teal", onclick: (e) => respond(r.id, true, e.currentTarget) }, "Accept"),
          h("button", { class: "icon-btn", "aria-label": "Block or report", svg: ICON.more, onclick: () => openSafety(r.person.id, r.person.headline) }))
      ))));
  } else {
    if (!outgoing.length) wrap.append(h("div", { class: "empty" }, h("strong", {}, "No pending requests"), `You can have up to 3 requests waiting and send ${10} a day.`));
    else wrap.append(h("div", { class: "stack" }, outgoing.map((r) =>
      h("div", { class: "card" },
        h("div", { class: "row between" },
          h("div", {}, h("b", {}, r.person.headline), h("div", { class: "small muted" }, `Waiting for reply · sent ${ago(r.created_at)}`)),
          h("button", { class: "btn ghost sm", onclick: (e) => run(async () => {
            await api(`/requests/${r.id}`, { method: "DELETE" });
            await loadRequests();
            toast("Request withdrawn");
            renderMain();
          }, e.currentTarget) }, "Withdraw"))
      ))));
  }
  return wrap;
}

// ------------------------------------------------------------------ chats
async function openChat(connectionId) {
  state.tab = "chats";
  state.unread.delete(connectionId);
  try {
    const data = await api(`/connections/${connectionId}/messages`);
    state.chat = { ...data, ice: null };
    render();
    renderMain(true);
    const ice = await api(`/connections/${connectionId}/icebreakers`).catch(() => null);
    if (state.chat && state.chat.connectionId === connectionId) {
      state.chat.ice = ice;
      if (state.tab === "chats") renderMain(true);
    }
  } catch (err) {
    toast(err.message, true);
  }
}

function chatsView() {
  if (state.chat) return chatView();
  const wrap = h("div", {}, h("h1", {}, "Chats"), h("p", { class: "sub" }, "Conversations open only after both people accept."));
  if (!state.connections.length) {
    wrap.append(h("div", { class: "empty" }, h("strong", {}, "No connections yet"), "Send a request from Discover. When it's accepted, the chat appears here."));
    return wrap;
  }
  wrap.append(...state.connections.map((c) =>
    h("button", { class: "conv", onclick: () => openChat(c.id) },
      h("div", { class: "avatar" }, initials(c.person.name)),
      h("div", { class: "who" },
        h("b", {}, c.person.name, state.unread.has(c.id) ? h("span", { class: "chip orange", style: "margin-left:6px;font-size:10px" }, "new") : null),
        h("span", {}, c.last ? `${c.last.mine ? "You: " : ""}${c.last.body}` : c.person.headline)),
      h("span", { class: "small muted" }, ago(c.activity))
    )));
  return wrap;
}

function chatView() {
  const c = state.chat;
  const input = h("input", { class: "input", placeholder: "Message", maxlength: 1000, "aria-label": "Message" });
  const send = async (text) => {
    const body = (text ?? input.value).trim();
    if (!body) return;
    input.value = "";
    const res = await new Promise((resolve) => {
      if (state.socket?.connected) state.socket.emit("message:send", { connectionId: c.connectionId, body }, resolve);
      else api(`/connections/${c.connectionId}/messages`, { method: "POST", body: { body } }).then((m) => resolve({ ok: true, message: m }), (e) => resolve({ ok: false, error: e.message }));
    });
    if (!res.ok) {
      toast(res.error, true);
      input.value = body;
      return;
    }
    if (!c.messages.some((m) => m.id === res.message.id)) c.messages.push(res.message);
    renderMain(true);
    $(".composer input")?.focus();
  };

  const sentByMe = c.messages.some((m) => m.mine);
  const iceBox = !sentByMe
    ? h("div", { class: "ice" },
        h("span", { class: "kicker" }, c.ice?.source === "gemini" ? "AI icebreakers · Gemini" : "AI icebreakers"),
        c.ice ? c.ice.list.map((q) => h("button", { onclick: () => send(q) }, q)) : h("div", { class: "small muted" }, "Thinking of good openers…"))
    : null;

  return h("div", { class: "chat" },
    h("div", { class: "chat-head" },
      h("button", { class: "icon-btn", "aria-label": "Back", svg: ICON.back, onclick: () => { state.chat = null; loadConnections().then(renderMain); renderMain(); } }),
      h("div", { class: "avatar" }, initials(c.person.name)),
      h("div", { class: "who" }, h("b", {}, c.person.name), h("span", {}, "Connected · chat unlocked")),
      h("button", { class: "icon-btn", "aria-label": "Profile and safety", svg: ICON.more, onclick: () => openPersonSheet(c.person) })
    ),
    h("div", { class: "safety-note" }, "Stay safe: never share OTPs, passwords or money. Meet only in public places."),
    iceBox,
    h("div", { class: "messages" }, c.messages.map((m) =>
      h("div", { class: `msg ${m.mine ? "me" : "them"}` }, m.body,
        m.flagged && !m.mine ? h("span", { class: "flag" }, "Possible scam: never share OTPs, passwords or money.") : null))),
    h("form", { class: "composer", onsubmit: (e) => { e.preventDefault(); send(); } },
      input,
      h("button", { class: "btn primary", type: "submit", "aria-label": "Send", svg: ICON.send }))
  );
}

function openPersonSheet(p) {
  const links = Object.entries(p.links || {}).filter(([, v]) => v);
  openSheet(
    h("div", { class: "row" },
      h("div", { class: "avatar lg" }, initials(p.name)),
      h("div", {},
        h("h3", {}, p.name, " ", p.verified ? h("span", { class: "verified", svg: ICON.verified }) : null),
        h("div", { class: "muted" }, p.headline),
        p.verified_org ? h("div", { class: "small muted" }, `Verified with ${p.verified_org}`) : null)),
    p.bio ? h("p", { style: "font-size:14px;line-height:1.5" }, p.bio) : null,
    p.skills.length ? h("div", {}, h("h2", {}, "Skills"), h("div", { class: "chips" }, p.skills.map((s) => h("span", { class: "chip" }, s)))) : null,
    p.interests.length ? h("div", {}, h("h2", {}, "Interests"), h("div", { class: "chips" }, p.interests.map((s) => h("span", { class: "chip" }, s)))) : null,
    p.looking_for.length ? h("p", { class: "small" }, h("b", {}, "Looking for: "), p.looking_for.join(", ")) : null,
    p.offering.length ? h("p", { class: "small" }, h("b", {}, "Can offer: "), p.offering.join(", ")) : null,
    links.length ? h("div", { class: "chips", style: "margin:10px 0" }, links.map(([k, v]) => h("a", { class: "chip", href: v, target: "_blank", rel: "noopener noreferrer" }, k[0].toUpperCase() + k.slice(1)))) : null,
    h("div", { class: "stack", style: "margin-top:14px" },
      h("button", { class: "btn ghost block", onclick: () => openSafety(p.id, p.name) }, "Block or report"),
      h("button", { class: "btn ghost block", onclick: closeSheet }, "Close"))
  );
}

// ------------------------------------------------------------------ collab board
function collabView() {
  const wrap = h("div", {}, h("h1", {}, "Collab board"), h("p", { class: "sub" }, "Looking for a teammate? Post it to people near you. Posts disappear after 6 hours."));
  // The draft lives in state so the periodic refresh never wipes what you are typing.
  const d = (state.collabDraft ||= { title: "", body: "", tags: "" });
  const keep = (key) => (e) => { d[key] = e.target.value; };
  const title = h("input", { class: "input", placeholder: "e.g. Looking for a React developer", maxlength: 80, value: d.title, oninput: keep("title") });
  const body = h("textarea", { class: "input", placeholder: "What are you building? (optional)", maxlength: 400, value: d.body, oninput: keep("body") });
  const tags = h("input", { class: "input", placeholder: "Tags, comma separated: React, Hackathon", value: d.tags, oninput: keep("tags") });
  wrap.append(h("form", { class: "card stack", onsubmit: (e) => {
      e.preventDefault();
      run(async () => {
        await api("/posts", { method: "POST", body: { title: title.value, body: body.value, tags: tags.value.split(",").map((s) => s.trim()).filter(Boolean) } });
        toast("Posted to people nearby");
        state.collabDraft = null;
        await loadPosts();
        renderMain();
      }, e.submitter);
    } },
    title, body, tags, h("button", { class: "btn primary", type: "submit" }, "Post nearby")));

  const p = state.posts;
  if (!p) return wrap;
  if (!p.located) {
    wrap.append(h("div", { class: "empty" }, h("strong", {}, "Travel Mode is off"), "Turn on Travel Mode in Discover to see and create posts near you."));
    return wrap;
  }
  if (!p.posts.length) {
    wrap.append(h("div", { class: "empty" }, h("strong", {}, "No posts nearby"), "Be the first: tell people what you're building."));
    return wrap;
  }
  wrap.append(h("h2", {}, "Near you"), h("div", { class: "stack" }, p.posts.map((post) => {
    const rel = post.relation;
    let action;
    if (post.mine) action = h("button", { class: "btn ghost sm", onclick: (e) => run(async () => { await api(`/posts/${post.id}`, { method: "DELETE" }); await loadPosts(); renderMain(); }, e.currentTarget) }, "Delete");
    else if (rel.state === "connected") action = h("button", { class: "btn dark sm", onclick: () => openChat(rel.connectionId) }, "Message");
    else if (rel.state === "sent") action = h("button", { class: "btn ghost sm", disabled: true }, "Request sent");
    else if (rel.state === "received") action = h("button", { class: "btn teal sm", onclick: () => switchTab("requests") }, "See request");
    else action = h("button", { class: "btn primary sm", onclick: (e) => run(async () => {
      await api("/requests", { method: "POST", body: { toId: post.author.id, note: `Re: "${post.title}". I'm interested!` } });
      toast("Request sent to the poster");
      await loadPosts();
      renderMain();
    }, e.currentTarget) }, "I'm interested");
    return h("div", { class: "card stack" },
      h("div", {}, h("b", { style: "font-size:15px;color:var(--ink)" }, post.title),
        h("div", { class: "small muted" }, `${post.mine ? "You" : post.author.name || post.author.headline} · ${post.band} · ${ago(post.created_at)}`)),
      post.body ? h("div", { style: "font-size:14px;line-height:1.45" }, post.body) : null,
      post.tags.length ? h("div", { class: "chips" }, post.tags.map((t) => h("span", { class: "chip" }, t))) : null,
      h("div", {}, action));
  })));
  return wrap;
}

// ------------------------------------------------------------------ profile
function tagEditor(values, suggestions, placeholder) {
  const list = [...values];
  const box = h("div", { class: "stack" });
  const input = h("input", { class: "input", placeholder });
  const chips = h("div", { class: "chips" });
  const sugg = h("div", { class: "chips" });
  const draw = () => {
    chips.replaceChildren(...list.map((v) =>
      h("button", { type: "button", class: "chip selectable on", "aria-label": `Remove ${v}`, onclick: () => { list.splice(list.indexOf(v), 1); draw(); } }, v, " ×")));
    sugg.replaceChildren(...suggestions.filter((s) => !list.some((v) => v.toLowerCase() === s.toLowerCase())).map((s) =>
      h("button", { type: "button", class: "chip selectable", onclick: () => { list.push(s); draw(); } }, `+ ${s}`)));
  };
  const add = () => {
    for (const part of input.value.split(",")) {
      const v = part.trim();
      if (v && !list.some((x) => x.toLowerCase() === v.toLowerCase()) && list.length < 15) list.push(v);
    }
    input.value = "";
    draw();
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } });
  input.addEventListener("blur", add);
  draw();
  box.append(chips, input, suggestions.length ? sugg : null);
  box.getValues = () => { add(); return list; };
  return box;
}

function goalPicker(values) {
  const set = new Set(values);
  const box = h("div", { class: "chips" });
  const draw = () => box.replaceChildren(...(state.status?.goals || []).map((g) =>
    h("button", { type: "button", class: `chip selectable ${set.has(g) ? "on" : ""}`, "aria-pressed": set.has(g) ? "true" : "false",
      onclick: () => { set.has(g) ? set.delete(g) : set.add(g); draw(); } }, g)));
  draw();
  box.getValues = () => [...set];
  return box;
}

function profileView() {
  const me = state.me;
  const f = {
    name: h("input", { class: "input", value: me.name, maxlength: 60 }),
    headline: h("input", { class: "input", value: me.headline, maxlength: 80, placeholder: "e.g. Data Science student" }),
    role: h("input", { class: "input", value: me.role, maxlength: 60, placeholder: "e.g. Student, Developer, Founder" }),
    bio: h("textarea", { class: "input", maxlength: 400, placeholder: "What are you working on?" }, me.bio),
    gender: h("select", { class: "input" },
      [["", "Prefer not to say"], ["female", "Female"], ["male", "Male"], ["nonbinary", "Non-binary"]].map(([v, l]) => h("option", { value: v, selected: me.gender === v }, l))),
    skills: tagEditor(me.skills, [], "Add a skill and press Enter (e.g. Python)"),
    interests: tagEditor(me.interests, INTEREST_SUGGESTIONS, "Add an interest and press Enter"),
    looking: goalPicker(me.looking_for),
    offering: goalPicker(me.offering),
    linkedin: h("input", { class: "input", value: me.links.linkedin || "", placeholder: "https://linkedin.com/in/…" }),
    github: h("input", { class: "input", value: me.links.github || "", placeholder: "https://github.com/…" }),
    portfolio: h("input", { class: "input", value: me.links.portfolio || "", placeholder: "https://…" }),
    sos: h("input", { class: "input", value: me.sos_contact, maxlength: 80, placeholder: "e.g. Amma - 98xxxxxx10" }),
  };

  const save = (e) => {
    e?.preventDefault();
    run(async () => {
      state.me = await api("/me", { method: "PUT", body: {
        name: f.name.value, headline: f.headline.value, role: f.role.value, bio: f.bio.value, gender: f.gender.value,
        skills: f.skills.getValues(), interests: f.interests.getValues(), looking_for: f.looking.getValues(), offering: f.offering.getValues(),
        links: { linkedin: f.linkedin.value, github: f.github.value, portfolio: f.portfolio.value }, sos_contact: f.sos.value,
      } });
      toast("Profile saved. Matches will update.");
      renderMain();
    }, e?.submitter);
  };

  const setting = (key, label, help, disabled) => {
    const input = h("input", { type: "checkbox", checked: me[key], disabled });
    input.addEventListener("change", () => run(async () => {
      state.me = await api("/me", { method: "PUT", body: { [key]: input.checked } });
      toast("Saved");
      renderMain();
    }).finally(() => { input.checked = state.me[key]; }));
    return h("div", { class: "switch" }, h("div", { class: "label" }, label, h("small", {}, help)), h("label", { class: "toggle" }, input, h("span", {})));
  };

  const scope = h("select", { class: "input" },
    h("option", { value: "everyone", selected: me.discover_scope === "everyone" }, "Everyone nearby"),
    h("option", { value: "verified", selected: me.discover_scope === "verified" }, "Verified people only"));
  scope.addEventListener("change", () => run(async () => { state.me = await api("/me", { method: "PUT", body: { discover_scope: scope.value } }); toast("Saved"); }));

  // verification
  const vEmail = h("input", { class: "input", type: "email", placeholder: "you@college.edu or you@company.com" });
  const vCode = h("input", { class: "input", inputmode: "numeric", placeholder: "6-digit code", maxlength: 6 });
  const verifyCard = me.verified
    ? h("div", { class: "card tint row" }, h("span", { class: "verified", svg: ICON.verified }), h("span", {}, `Verified with ${me.verified_org}`))
    : h("div", { class: "card stack" },
        h("div", {}, h("b", {}, "Get a verified badge"), h("div", { class: "small muted" }, "Verify with your college or company email. Verified people get more accepts.")),
        state.verifySent
          ? h("div", { class: "row" }, vCode, h("button", { class: "btn dark", type: "button", onclick: (e) => run(async () => {
              state.me = await api("/me/verify/confirm", { method: "POST", body: { code: vCode.value } });
              state.verifySent = false;
              toast("Verified!");
              renderMain();
            }, e.currentTarget) }, "Verify"))
          : h("div", { class: "row" }, vEmail, h("button", { class: "btn dark", type: "button", onclick: (e) => run(async () => {
              const r = await api("/me/verify/start", { method: "POST", body: { email: vEmail.value } });
              state.verifySent = true;
              toast(r.devCode ? `Demo mode: your code is ${r.devCode}` : "Code sent. Check your inbox.");
              renderMain();
            }, e.currentTarget) }, "Send code")));

  const demoBox = state.status?.demo
    ? h("div", { class: "section" },
        h("h2", {}, "Demo tools"),
        h("div", { class: "demo-box stack" },
          h("div", { class: "small muted" }, `AI matching: ${state.status.ai === "ready" ? "Sentence-Transformers model ready" : state.status.ai === "loading" ? "model loading…" : "keyword fallback"} · Icebreakers: ${state.status.icebreakers === "gemini" ? "Gemini" : "templates"}`),
          h("button", { class: "btn primary block", type: "button", onclick: (e) => addDemo(e.currentTarget) }, "Add demo people around me"),
          h("button", { class: "btn ghost block", type: "button", onclick: (e) => run(async () => { await api("/demo/reset", { method: "POST" }); toast("Demo people removed"); }, e.currentTarget) }, "Remove demo people")))
    : null;

  return h("div", {},
    h("div", { class: "row", style: "margin:6px 0 14px" },
      h("div", { class: "avatar lg" }, initials(me.name)),
      h("div", {}, h("h1", { style: "margin:0" }, me.name), h("div", { class: "small muted" }, me.email))),
    !me.profile_complete ? h("div", { class: "notice" }, "Complete your profile: add a headline and some skills or interests so the AI can match you.") : null,
    verifyCard,
    h("form", { class: "stack", onsubmit: save },
      h("h2", {}, "About you"),
      h("label", { class: "field" }, "Name", f.name),
      h("label", { class: "field" }, "Headline", f.headline),
      h("label", { class: "field" }, "Role", f.role),
      h("label", { class: "field" }, "Bio", f.bio),
      h("label", { class: "field" }, "Gender ", h("span", { class: "help" }, "Optional. Used only for women-only discovery."), f.gender),
      h("h2", {}, "Skills"), f.skills,
      h("h2", {}, "Interests"), f.interests,
      h("h2", {}, "I'm looking for"), f.looking,
      h("h2", {}, "I can offer"), f.offering,
      h("h2", {}, "Links ", h("span", { class: "help" }, "shown only after you connect")),
      f.linkedin, f.github, f.portfolio,
      h("h2", {}, "Safety contact"),
      h("label", { class: "field" }, h("span", { class: "help" }, "Alerted when you press SOS."), f.sos),
      h("button", { class: "btn primary block", type: "submit", style: "margin-top:8px" }, "Save profile")
    ),
    h("div", { class: "section" },
      h("h2", {}, "Privacy and safety"),
      setting("invisible", "Invisible mode", "Browse without being seen by anyone."),
      setting("women_only", "Women-only discovery", me.gender === "female" ? "See and be seen only by women." : "Set your gender to female to use this.", me.gender !== "female" && !me.women_only),
      h("label", { class: "field", style: "margin-top:6px" }, "Who can discover me", scope)
    ),
    demoBox,
    h("div", { class: "section stack" },
      h("button", { class: "btn ghost block", type: "button", onclick: signOut }, "Log out"),
      h("button", { class: "btn danger block", type: "button", onclick: (e) => {
        if (!confirm("Delete your account, connections, messages and location data? This can't be undone.")) return;
        run(async () => { await api("/me", { method: "DELETE" }); toast("Your account and data were deleted."); signOutLocal(); }, e.currentTarget);
      } }, "Delete my account and data"))
  );
}

// ------------------------------------------------------------------ session lifecycle
let pollTimer;
async function startSession() {
  try {
    if (!state.me) await loadMe();
  } catch {
    return signOutLocal();
  }
  state.status = await api("/status").catch(() => null);
  connectSocket();
  render();
  await Promise.all([loadRequests(), loadConnections(), state.me.travel_on ? loadNearby() : null]).catch(() => {});
  if (state.me.travel_on) loc.start();
  render();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!state.me) return;
    if (state.tab === "discover" && state.me.travel_on) refreshDiscover();
    if (state.tab === "collab" && state.me.travel_on) {
      loadPosts().then(() => {
        const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
        if (state.tab === "collab" && $("#sheet").hidden && !typing) renderMain();
      }).catch(() => {});
    }
  }, 4000);
  // keep AI status fresh while the model loads
  if (state.status?.ai === "loading") {
    const t = setInterval(async () => {
      state.status = await api("/status").catch(() => state.status);
      if (state.status?.ai !== "loading") clearInterval(t);
    }, 5000);
  }
}

async function signOut() {
  await api("/auth/logout", { method: "POST" }).catch(() => {});
  signOutLocal();
}

function signOutLocal() {
  loc.stop();
  clearInterval(pollTimer);
  state.socket?.disconnect();
  Object.assign(state, { token: null, me: null, socket: null, nearby: null, chat: null, connections: [], requests: { incoming: [], outgoing: [] }, unread: new Set(), tab: "discover" });
  store.del("tc_token");
  $("#root").replaceChildren();
  render();
}

if (state.token) startSession();
else render();
