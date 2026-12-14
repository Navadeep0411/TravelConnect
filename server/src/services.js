// Core application logic: profiles, Travel Mode, location, discovery, requests, chat, safety, collab posts.
const db = require("./db");
const cfg = require("./config");
const geo = require("./geo");
const matching = require("./matching");
const icebreakers = require("./icebreakers");
const rt = require("./realtime");
const bus = require("./bus");
const authLib = require("./auth");

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const now = () => Date.now();
const tracker = new geo.Tracker();

// Fixed vocabulary for goals so "looking for" and "can offer" line up exactly.
const GOALS = [
  "Hackathon teammate",
  "Project partner",
  "Co-founder",
  "Mentor",
  "Developer",
  "Designer",
  "Data / ML help",
  "Internship or job referral",
  "Skill exchange",
  "Networking",
];
const GENDERS = ["", "female", "male", "nonbinary", "prefer_not"];
const REPORT_REASONS = ["Harassment", "Fake profile", "Spam", "Offensive language", "Scam", "Other"];

// ------------------------------------------------------------------ users

function parseJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function rowToUser(r) {
  if (!r) return null;
  return {
    ...r,
    skills: parseJson(r.skills, []),
    interests: parseJson(r.interests, []),
    looking_for: parseJson(r.looking_for, []),
    offering: parseJson(r.offering, []),
    links: parseJson(r.links, {}),
    embedding: r.embedding ? parseJson(r.embedding, null) : null,
    verified: !!r.verified,
    women_only: !!r.women_only,
    invisible: !!r.invisible,
    travel_on: !!r.travel_on,
    hidden: !!r.hidden,
    is_demo: !!r.is_demo,
  };
}

function getUser(id) {
  return rowToUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id));
}

function requireUser(id) {
  const u = getUser(id);
  if (!u) throw new AppError(404, "User not found.");
  return u;
}

// What the signed-in user sees about themselves.
function selfView(u) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    headline: u.headline,
    role: u.role,
    bio: u.bio,
    gender: u.gender,
    skills: u.skills,
    interests: u.interests,
    looking_for: u.looking_for,
    offering: u.offering,
    links: u.links,
    verified: u.verified,
    verified_org: u.verified_org,
    women_only: u.women_only,
    invisible: u.invisible,
    discover_scope: u.discover_scope,
    sos_contact: u.sos_contact,
    travel_on: u.travel_on,
    travel_until: u.travel_until,
    profile_complete: !!(u.headline && (u.skills.length || u.interests.length)),
  };
}

// Before a connection is accepted: no name, no links, no exact location.
function anonView(u) {
  return {
    id: u.id,
    headline: u.headline || "TravelConnect member",
    role: u.role,
    verified: u.verified,
    verified_org: u.verified_org,
    skills: u.skills,
    interests: u.interests,
    looking_for: u.looking_for,
    offering: u.offering,
  };
}

// After both people accept.
function connectedView(u) {
  return { ...anonView(u), name: u.name, bio: u.bio, links: u.links };
}

function cleanList(list, max = 15) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const s = String(item ?? "").trim().slice(0, 40);
    const k = s.toLowerCase();
    if (s && !seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
    if (out.length >= max) break;
  }
  return out;
}

function cleanUrl(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function register({ email, password, name }) {
  email = String(email ?? "").trim().toLowerCase();
  name = String(name ?? "").trim().slice(0, 60);
  password = String(password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, "Enter a valid email address.");
  if (password.length < 8) throw new AppError(400, "Password must be at least 8 characters.");
  if (!name) throw new AppError(400, "Enter your name.");
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw new AppError(409, "An account with this email already exists.");
  const { salt, hash } = authLib.hashPassword(password);
  const r = db
    .prepare("INSERT INTO users (email, pass_hash, salt, name, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(email, hash, salt, name, now());
  const id = Number(r.lastInsertRowid);
  return { token: authLib.createSession(id), user: selfView(getUser(id)) };
}

const loginAttempts = new Map();
function login({ email, password }) {
  email = String(email ?? "").trim().toLowerCase();
  const key = email;
  const a = loginAttempts.get(key) || { n: 0, t: now() };
  if (now() - a.t > 15 * 60 * 1000) Object.assign(a, { n: 0, t: now() });
  if (a.n >= 8) throw new AppError(429, "Too many attempts. Try again in a few minutes.");
  const row = db.prepare("SELECT * FROM users WHERE email = ? AND is_demo = 0").get(email);
  if (!row || !authLib.checkPassword(String(password ?? ""), row.salt, row.pass_hash)) {
    a.n += 1;
    loginAttempts.set(key, a);
    throw new AppError(401, "Email or password is incorrect.");
  }
  loginAttempts.delete(key);
  return { token: authLib.createSession(row.id), user: selfView(rowToUser(row)) };
}

async function ensureEmbedding(u) {
  if (u.embedding || matching.getStatus() !== "ready") return u;
  const vec = await matching.embed(matching.profileText(u));
  if (vec) {
    db.prepare("UPDATE users SET embedding = ? WHERE id = ?").run(JSON.stringify(vec), u.id);
    u.embedding = vec;
  }
  return u;
}

function updateProfile(userId, p) {
  const u = requireUser(userId);
  const next = {
    name: p.name !== undefined ? String(p.name).trim().slice(0, 60) || u.name : u.name,
    headline: p.headline !== undefined ? String(p.headline).trim().slice(0, 80) : u.headline,
    role: p.role !== undefined ? String(p.role).trim().slice(0, 60) : u.role,
    bio: p.bio !== undefined ? String(p.bio).trim().slice(0, 400) : u.bio,
    gender: p.gender !== undefined && GENDERS.includes(p.gender) ? p.gender : u.gender,
    skills: p.skills !== undefined ? cleanList(p.skills) : u.skills,
    interests: p.interests !== undefined ? cleanList(p.interests) : u.interests,
    looking_for: p.looking_for !== undefined ? cleanList(p.looking_for).filter((g) => GOALS.includes(g)) : u.looking_for,
    offering: p.offering !== undefined ? cleanList(p.offering).filter((g) => GOALS.includes(g)) : u.offering,
    links:
      p.links !== undefined
        ? {
            linkedin: cleanUrl(p.links?.linkedin),
            github: cleanUrl(p.links?.github),
            portfolio: cleanUrl(p.links?.portfolio),
          }
        : u.links,
    women_only: p.women_only !== undefined ? !!p.women_only : u.women_only,
    invisible: p.invisible !== undefined ? !!p.invisible : u.invisible,
    discover_scope: ["everyone", "verified"].includes(p.discover_scope) ? p.discover_scope : u.discover_scope,
    sos_contact: p.sos_contact !== undefined ? String(p.sos_contact).trim().slice(0, 80) : u.sos_contact,
  };
  if (next.women_only && next.gender !== "female") {
    throw new AppError(400, "Women-only discovery is available when your gender is set to female.");
  }
  const textChanged = ["headline", "role", "bio", "skills", "interests", "looking_for", "offering"].some(
    (k) => JSON.stringify(next[k]) !== JSON.stringify(u[k])
  );
  db.prepare(
    `UPDATE users SET name=?, headline=?, role=?, bio=?, gender=?, skills=?, interests=?, looking_for=?, offering=?,
     links=?, women_only=?, invisible=?, discover_scope=?, sos_contact=? ${textChanged ? ", embedding = NULL" : ""}
     WHERE id=?`
  ).run(
    next.name,
    next.headline,
    next.role,
    next.bio,
    next.gender,
    JSON.stringify(next.skills),
    JSON.stringify(next.interests),
    JSON.stringify(next.looking_for),
    JSON.stringify(next.offering),
    JSON.stringify(next.links),
    next.women_only ? 1 : 0,
    next.invisible ? 1 : 0,
    next.discover_scope,
    next.sos_contact,
    userId
  );
  if (textChanged) ensureEmbedding(getUser(userId)).catch(() => {});
  return selfView(getUser(userId));
}

// College / company email verification. A code is "emailed"; in dev mode it is returned so the demo works offline.
const FREE_MAIL = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "proton.me", "protonmail.com", "rediffmail.com", "aol.com"];
function startVerification(userId, workEmail) {
  const email = String(workEmail ?? "").trim().toLowerCase();
  const m = email.match(/^[^\s@]+@([^\s@]+\.[^\s@]+)$/);
  if (!m) throw new AppError(400, "Enter a valid college or company email.");
  if (FREE_MAIL.includes(m[1])) throw new AppError(400, "Use your college or company email, not a personal one.");
  const code = String(Math.floor(100000 + Math.random() * 900000));
  db.prepare("UPDATE users SET verify_email = ?, verify_code = ? WHERE id = ?").run(email, code, userId);
  console.log(`[verify] code for user ${userId} (${email}): ${code}`);
  return { sent: true, devCode: cfg.DEV_SHOW_CODES ? code : undefined };
}

function confirmVerification(userId, code) {
  const row = db.prepare("SELECT verify_email, verify_code FROM users WHERE id = ?").get(userId);
  if (!row?.verify_code || String(code).trim() !== row.verify_code) throw new AppError(400, "That code is not correct.");
  const domain = row.verify_email.split("@")[1];
  db.prepare("UPDATE users SET verified = 1, verified_org = ?, verify_code = NULL WHERE id = ?").run(domain, userId);
  return selfView(getUser(userId));
}

function deleteAccount(userId) {
  tracker.clear(userId);
  db.prepare("DELETE FROM users WHERE id = ?").run(userId);
}

// ------------------------------------------------------------------ travel mode & location

function setTravel(userId, on, durationMin) {
  requireUser(userId);
  if (on) {
    const mins = Number(durationMin);
    const until = mins > 0 ? now() + Math.min(mins, 24 * 60) * 60000 : null;
    db.prepare("UPDATE users SET travel_on = 1, travel_until = ? WHERE id = ?").run(until, userId);
  } else {
    db.prepare("UPDATE users SET travel_on = 0, travel_until = NULL WHERE id = ?").run(userId);
    db.prepare("DELETE FROM locations WHERE user_id = ?").run(userId);
    tracker.clear(userId);
    nearbyCache.delete(userId);
  }
  return selfView(getUser(userId));
}

function updateLocation(userId, { lat, lng, speed, heading, accuracy }) {
  const u = requireUser(userId);
  if (!u.travel_on) throw new AppError(409, "Turn on Travel Mode to share your location.");
  lat = Number(lat);
  lng = Number(lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new AppError(400, "Invalid location.");
  }
  const acc = Number(accuracy);
  if (Number.isFinite(acc) && acc > cfg.MAX_ACCURACY_M) {
    return { ignored: true, reason: "GPS accuracy too low" };
  }
  const r = tracker.update(userId, {
    lat,
    lng,
    speed: Number.isFinite(Number(speed)) && speed !== null ? Number(speed) : undefined,
    heading: Number.isFinite(Number(heading)) && heading !== null ? Number(heading) : undefined,
  });
  const cell = geo.snap(lat, lng);
  db.prepare(
    `INSERT INTO locations (user_id, cell_lat, cell_lng, speed, heading, mode, radius, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET cell_lat=excluded.cell_lat, cell_lng=excluded.cell_lng, speed=excluded.speed,
       heading=excluded.heading, mode=excluded.mode, radius=excluded.radius, updated_at=excluded.updated_at`
  ).run(userId, cell.lat, cell.lng, r.speed, r.heading ?? null, r.mode, r.radius, now());
  return { mode: r.mode, radius: r.radius, speedKmh: Math.round(r.kmh) };
}

function getLocation(userId) {
  const l = db.prepare("SELECT * FROM locations WHERE user_id = ?").get(userId);
  if (!l || now() - l.updated_at > cfg.LOCATION_TTL_MS) return null;
  return l;
}

// ------------------------------------------------------------------ relationships

function isBlocked(a, b) {
  return !!db
    .prepare("SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)")
    .get(a, b, b, a);
}

function connectionBetween(a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  return db.prepare("SELECT * FROM connections WHERE a_id = ? AND b_id = ?").get(x, y) || null;
}

// The relationship as the viewer is allowed to see it. A decline is never revealed to the sender.
function pairState(viewerId, otherId) {
  const conn = connectionBetween(viewerId, otherId);
  if (conn) return { state: "connected", connectionId: conn.id };
  const cutoff = now() - cfg.REQUEST_EXPIRY_MS;
  const incoming = db
    .prepare("SELECT id FROM requests WHERE from_id = ? AND to_id = ? AND status = 'pending' AND created_at > ?")
    .get(otherId, viewerId, cutoff);
  if (incoming) return { state: "received", requestId: incoming.id };
  const outgoing = db
    .prepare(
      "SELECT id FROM requests WHERE from_id = ? AND to_id = ? AND status IN ('pending','declined') AND created_at > ? ORDER BY id DESC"
    )
    .get(viewerId, otherId, cutoff);
  if (outgoing) return { state: "sent", requestId: outgoing.id };
  return { state: "none" };
}

// Can `viewer` see `other` in discovery? (block, invisibility, women-only and verified-only rules)
function visibleTo(viewer, other) {
  if (other.id === viewer.id || other.hidden || other.invisible || !other.travel_on) return false;
  if (isBlocked(viewer.id, other.id)) return false;
  if (viewer.women_only && other.gender !== "female") return false;
  if (other.women_only && viewer.gender !== "female") return false;
  if (other.discover_scope === "verified" && !viewer.verified) return false;
  if (viewer.discover_scope === "verified" && !other.verified) return false;
  return true;
}

// ------------------------------------------------------------------ discovery

const nearbyCache = new Map();

async function nearby(viewerId) {
  const cached = nearbyCache.get(viewerId);
  if (cached && now() - cached.at < cfg.NEARBY_MIN_INTERVAL_MS) return cached.data;

  const viewer = requireUser(viewerId);
  const base = { travel: viewer.travel_on, located: false, people: [], clusters: [], ai: matching.getStatus() };
  if (!viewer.travel_on) return base;
  const vl = getLocation(viewerId);
  if (!vl) return base;

  const R = vl.radius;
  const dLat = R / 111320 + cfg.GRID_DEG;
  const dLng = R / (111320 * Math.cos((vl.cell_lat * Math.PI) / 180)) + cfg.GRID_DEG;
  const rows = db
    .prepare(
      `SELECT u.*, l.cell_lat, l.cell_lng, l.speed AS l_speed, l.heading AS l_heading, l.mode AS l_mode
       FROM locations l JOIN users u ON u.id = l.user_id
       WHERE l.user_id <> ? AND l.updated_at > ? AND l.cell_lat BETWEEN ? AND ? AND l.cell_lng BETWEEN ? AND ?`
    )
    .all(viewerId, now() - cfg.LOCATION_TTL_MS, vl.cell_lat - dLat, vl.cell_lat + dLat, vl.cell_lng - dLng, vl.cell_lng + dLng);

  await ensureEmbedding(viewer);
  const me = { speed: vl.speed, heading: vl.heading, mode: vl.mode };
  const people = [];
  for (const row of rows) {
    const other = rowToUser(row);
    if (!visibleTo(viewer, other)) continue;
    const dist = geo.haversine({ lat: vl.cell_lat, lng: vl.cell_lng }, { lat: row.cell_lat, lng: row.cell_lng });
    if (dist > R) continue;
    await ensureEmbedding(other);
    const onRoute = geo.sameRoute(me, { speed: row.l_speed, heading: row.l_heading, mode: row.l_mode }, dist);
    const m = matching.score(viewer, other, { sameRoute: onRoute });
    const rel = pairState(viewerId, other.id);
    const card = rel.state === "connected" ? connectedView(other) : anonView(other);
    people.push({
      ...card,
      band: geo.band(dist),
      sameRoute: onRoute,
      moving: row.l_mode,
      match: m.match,
      common: m.common,
      reasons: m.reasons,
      breakdown: m.breakdown,
      relation: rel,
    });
  }
  people.sort((a, b) => b.match - a.match);

  // "Event detection": several people with the same interest nearby.
  const counts = new Map();
  for (const p of people) {
    for (const t of p.interests) {
      const k = matching.norm(t);
      const e = counts.get(k) || { label: t, count: 0 };
      e.count += 1;
      counts.set(k, e);
    }
  }
  const clusters = [...counts.values()].filter((c) => c.count >= 3).sort((a, b) => b.count - a.count).slice(0, 3);

  const data = {
    travel: true,
    located: true,
    mode: vl.mode,
    radius: R,
    speedKmh: Math.round(vl.speed * 3.6),
    people: people.slice(0, 40),
    clusters,
    ai: matching.getStatus(),
  };
  nearbyCache.set(viewerId, { at: now(), data });
  return data;
}

function invalidateNearby(...ids) {
  for (const id of ids) nearbyCache.delete(id);
}

// ------------------------------------------------------------------ connection requests

function sendRequest(fromId, toId, note) {
  toId = Number(toId);
  const from = requireUser(fromId);
  const to = getUser(toId);
  if (!to || to.hidden) throw new AppError(404, "This person is no longer available.");
  if (toId === fromId) throw new AppError(400, "You can't connect with yourself.");
  if (isBlocked(fromId, toId)) throw new AppError(403, "You can't send a request to this person.");
  if (connectionBetween(fromId, toId)) throw new AppError(409, "You're already connected.");
  if (!visibleTo(from, to)) throw new AppError(403, "This person is not available right now.");

  // Must currently be within the sender's discovery radius.
  const fl = getLocation(fromId);
  const tl = getLocation(toId);
  if (!fl || !tl) throw new AppError(409, "You can only send requests to people near you right now.");
  const dist = geo.haversine({ lat: fl.cell_lat, lng: fl.cell_lng }, { lat: tl.cell_lat, lng: tl.cell_lng });
  if (dist > fl.radius * 1.2) throw new AppError(409, "This person has moved out of range.");

  const state = pairState(fromId, toId);
  if (state.state === "received") throw new AppError(409, "They've already sent you a request. Accept it from your Requests tab.");
  if (state.state === "sent") throw new AppError(409, "You already have a pending request to this person.");
  const cooled = db
    .prepare("SELECT 1 FROM requests WHERE from_id = ? AND to_id = ? AND declined = 1 AND responded_at > ?")
    .get(fromId, toId, now() - cfg.DECLINE_COOLDOWN_MS);
  if (cooled) throw new AppError(429, "You can't send another request to this person right now.");

  const today = db.prepare("SELECT COUNT(*) AS n FROM requests WHERE from_id = ? AND created_at > ?").get(fromId, now() - 86400000).n;
  if (today >= cfg.REQUESTS_PER_DAY) throw new AppError(429, `Daily limit reached (${cfg.REQUESTS_PER_DAY} requests a day).`);
  const pending = db
    .prepare("SELECT COUNT(*) AS n FROM requests WHERE from_id = ? AND status IN ('pending','declined') AND created_at > ?")
    .get(fromId, now() - cfg.REQUEST_EXPIRY_MS).n;
  if (pending >= cfg.MAX_PENDING_OUTGOING) {
    throw new AppError(429, `You have ${cfg.MAX_PENDING_OUTGOING} requests waiting. Withdraw one or wait for a reply.`);
  }

  const text = String(note ?? "").trim().slice(0, 300);
  const r = db
    .prepare("INSERT INTO requests (from_id, to_id, note, created_at) VALUES (?, ?, ?, ?)")
    .run(fromId, toId, text, now());
  const requestId = Number(r.lastInsertRowid);
  invalidateNearby(fromId, toId);
  rt.emitTo(toId, "request:new", { requestId });
  bus.emit("request:new", { requestId, fromId, toId });
  return { requestId };
}

async function listRequests(userId) {
  const me = await ensureEmbedding(requireUser(userId));
  const cutoff = now() - cfg.REQUEST_EXPIRY_MS;
  const incomingRows = db
    .prepare("SELECT * FROM requests WHERE to_id = ? AND status = 'pending' AND created_at > ? ORDER BY created_at DESC")
    .all(userId, cutoff);
  const incoming = [];
  for (const r of incomingRows) {
    const other = getUser(r.from_id);
    if (!other || other.hidden || isBlocked(userId, other.id)) continue;
    await ensureEmbedding(other);
    const m = matching.score(me, other);
    incoming.push({ id: r.id, note: r.note, created_at: r.created_at, person: anonView(other), match: m.match, common: m.common, reasons: m.reasons });
  }
  const outgoing = db
    .prepare(
      "SELECT * FROM requests WHERE from_id = ? AND status IN ('pending','declined') AND created_at > ? ORDER BY created_at DESC"
    )
    .all(userId, cutoff)
    .map((r) => {
      const other = getUser(r.to_id);
      return other ? { id: r.id, note: r.note, created_at: r.created_at, status: "pending", person: anonView(other) } : null;
    })
    .filter(Boolean);
  return { incoming, outgoing };
}

function respondRequest(userId, requestId, accept) {
  const r = db.prepare("SELECT * FROM requests WHERE id = ?").get(Number(requestId));
  if (!r || r.to_id !== userId) throw new AppError(404, "Request not found.");
  if (r.status !== "pending" || now() - r.created_at > cfg.REQUEST_EXPIRY_MS) throw new AppError(409, "This request is no longer active.");
  if (!accept) {
    db.prepare("UPDATE requests SET status = 'declined', declined = 1, responded_at = ? WHERE id = ?").run(now(), r.id);
    invalidateNearby(r.from_id, r.to_id);
    return { declined: true }; // the sender is deliberately not told
  }
  db.prepare("UPDATE requests SET status = 'accepted', responded_at = ? WHERE id = ?").run(now(), r.id);
  const [a, b] = r.from_id < r.to_id ? [r.from_id, r.to_id] : [r.to_id, r.from_id];
  db.prepare("INSERT OR IGNORE INTO connections (a_id, b_id, created_at) VALUES (?, ?, ?)").run(a, b, now());
  const conn = connectionBetween(a, b);
  invalidateNearby(a, b);
  const accepter = getUser(userId);
  rt.emitTo(r.from_id, "request:accepted", { connectionId: conn.id, name: accepter.name });
  rt.emitTo(r.to_id, "connection:new", { connectionId: conn.id });
  bus.emit("connection:new", { connectionId: conn.id, a, b });
  return { connectionId: conn.id };
}

function withdrawRequest(userId, requestId) {
  const r = db.prepare("SELECT * FROM requests WHERE id = ?").get(Number(requestId));
  if (!r || r.from_id !== userId) throw new AppError(404, "Request not found.");
  if (r.status === "pending" || r.status === "declined") {
    // keep the decline flag so the cooldown still applies
    db.prepare("UPDATE requests SET status = 'withdrawn' WHERE id = ?").run(r.id);
  }
  invalidateNearby(r.from_id, r.to_id);
  return { withdrawn: true };
}

// ------------------------------------------------------------------ connections & chat

function otherIn(conn, userId) {
  return conn.a_id === userId ? conn.b_id : conn.a_id;
}

function requireConnection(userId, connectionId) {
  const conn = db.prepare("SELECT * FROM connections WHERE id = ?").get(Number(connectionId));
  if (!conn || (conn.a_id !== userId && conn.b_id !== userId)) throw new AppError(404, "Conversation not found.");
  if (isBlocked(conn.a_id, conn.b_id)) throw new AppError(403, "This conversation is no longer available.");
  return conn;
}

function listConnections(userId) {
  const rows = db
    .prepare("SELECT * FROM connections WHERE a_id = ? OR b_id = ? ORDER BY created_at DESC")
    .all(userId, userId);
  const out = [];
  for (const c of rows) {
    const other = getUser(otherIn(c, userId));
    if (!other || isBlocked(userId, other.id)) continue;
    const last = db.prepare("SELECT * FROM messages WHERE connection_id = ? ORDER BY id DESC LIMIT 1").get(c.id);
    out.push({
      id: c.id,
      created_at: c.created_at,
      person: connectedView(other),
      last: last ? { body: last.body, mine: last.sender_id === userId, at: last.created_at } : null,
      activity: last ? last.created_at : c.created_at,
    });
  }
  return out.sort((a, b) => b.activity - a.activity);
}

function getMessages(userId, connectionId) {
  const conn = requireConnection(userId, connectionId);
  const other = getUser(otherIn(conn, userId));
  const messages = db
    .prepare("SELECT * FROM messages WHERE connection_id = ? ORDER BY id ASC LIMIT 500")
    .all(conn.id)
    .map((m) => ({ id: m.id, body: m.body, mine: m.sender_id === userId, flagged: !!m.flagged, at: m.created_at }));
  return { connectionId: conn.id, person: connectedView(other), messages };
}

// Lightweight moderation: abusive messages are blocked, scam-like ones are delivered with a warning.
const BLOCKED_PATTERNS = [/\bkill (you|u)\b/i, /\bsend (me )?nudes?\b/i, /\bi will hurt\b/i, /\b(idiot|stupid|moron)\b/i];
const SCAM_PATTERNS = [/\botp\b/i, /\bpassword\b/i, /\b(send|transfer|pay) (me )?(money|rs\.?|₹|\$)/i, /\bupi\b/i, /\bgift ?card\b/i, /\bbank (details|account)\b/i];

function moderate(body) {
  if (BLOCKED_PATTERNS.some((p) => p.test(body))) throw new AppError(400, "Message blocked by the safety filter. Please keep it respectful.");
  return SCAM_PATTERNS.some((p) => p.test(body)) ? 1 : 0;
}

function sendMessage(userId, connectionId, body) {
  const conn = requireConnection(userId, connectionId);
  const text = String(body ?? "").trim();
  if (!text) throw new AppError(400, "Message is empty.");
  if (text.length > 1000) throw new AppError(400, "Message is too long.");
  const flagged = moderate(text);
  const r = db
    .prepare("INSERT INTO messages (connection_id, sender_id, body, flagged, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(conn.id, userId, text, flagged, now());
  const msg = { id: Number(r.lastInsertRowid), body: text, flagged: !!flagged, at: now() };
  const otherId = otherIn(conn, userId);
  rt.emitTo(userId, "message:new", { connectionId: conn.id, message: { ...msg, mine: true } });
  rt.emitTo(otherId, "message:new", { connectionId: conn.id, message: { ...msg, mine: false } });
  bus.emit("message:new", { connectionId: conn.id, senderId: userId, recipientId: otherId, body: text });
  return { ...msg, mine: true };
}

const iceCache = new Map();
async function getIcebreakers(userId, connectionId) {
  const conn = requireConnection(userId, connectionId);
  const key = `${conn.id}:${userId}`;
  if (iceCache.has(key)) return iceCache.get(key);
  const me = requireUser(userId);
  const other = requireUser(otherIn(conn, userId));
  const { common } = matching.score(me, other);
  const result = await icebreakers.generate(me, other, common);
  iceCache.set(key, result);
  return result;
}

// ------------------------------------------------------------------ safety

function block(userId, otherId) {
  otherId = Number(otherId);
  if (otherId === userId) throw new AppError(400, "You can't block yourself.");
  requireUser(otherId);
  db.prepare("INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(userId, otherId, now());
  db.prepare(
    "UPDATE requests SET status = 'withdrawn' WHERE status = 'pending' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))"
  ).run(userId, otherId, otherId, userId);
  invalidateNearby(userId, otherId);
  return { blocked: true };
}

function report(userId, otherId, reason, details) {
  otherId = Number(otherId);
  if (!REPORT_REASONS.includes(reason)) throw new AppError(400, "Choose a reason for the report.");
  requireUser(otherId);
  db.prepare("INSERT INTO reports (reporter_id, reported_id, reason, details, created_at) VALUES (?, ?, ?, ?, ?)").run(
    userId,
    otherId,
    reason,
    String(details ?? "").trim().slice(0, 500),
    now()
  );
  block(userId, otherId);
  const n = db.prepare("SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE reported_id = ?").get(otherId).n;
  if (n >= cfg.AUTO_HIDE_REPORTS) {
    db.prepare("UPDATE users SET hidden = 1 WHERE id = ?").run(otherId);
    console.warn(`[safety] user ${otherId} hidden for review after ${n} reports`);
  }
  return { reported: true, blocked: true };
}

function sos(userId) {
  const u = requireUser(userId);
  db.prepare("INSERT INTO sos_events (user_id, contact, created_at) VALUES (?, ?, ?)").run(userId, u.sos_contact, now());
  console.warn(`[SOS] user ${userId} triggered SOS. Trusted contact: ${u.sos_contact || "(none set)"}`);
  // Production: send SMS / push with a live-location link to the trusted contact via an SMS gateway.
  return {
    contact: u.sos_contact,
    message: u.sos_contact
      ? `Alert sent to ${u.sos_contact} with your live location.`
      : "No trusted contact set. Add one in Profile → Safety contact.",
    emergencyNumber: "112",
  };
}

// ------------------------------------------------------------------ collaboration posts

function createPost(userId, { title, body, tags }) {
  const l = getLocation(userId);
  if (!l) throw new AppError(409, "Turn on Travel Mode to post to people near you.");
  title = String(title ?? "").trim().slice(0, 80);
  if (!title) throw new AppError(400, "Add a title, e.g. \"Looking for a React developer\".");
  const r = db
    .prepare("INSERT INTO posts (user_id, title, body, tags, cell_lat, cell_lng, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(userId, title, String(body ?? "").trim().slice(0, 400), JSON.stringify(cleanList(tags, 6)), l.cell_lat, l.cell_lng, now(), now() + cfg.POST_TTL_MS);
  return { id: Number(r.lastInsertRowid) };
}

function listPosts(userId) {
  const viewer = requireUser(userId);
  const l = getLocation(userId);
  if (!l) return { located: false, posts: [] };
  const R = Math.max(l.radius, 1000);
  const rows = db.prepare("SELECT * FROM posts WHERE expires_at > ? ORDER BY created_at DESC LIMIT 200").all(now());
  const posts = [];
  for (const p of rows) {
    const dist = geo.haversine({ lat: l.cell_lat, lng: l.cell_lng }, { lat: p.cell_lat, lng: p.cell_lng });
    if (dist > R) continue;
    const author = getUser(p.user_id);
    if (!author || author.hidden) continue;
    const mine = author.id === userId;
    if (!mine && (isBlocked(userId, author.id) || (viewer.women_only && author.gender !== "female") || (author.women_only && viewer.gender !== "female"))) continue;
    const rel = mine ? { state: "self" } : pairState(userId, author.id);
    posts.push({
      id: p.id,
      title: p.title,
      body: p.body,
      tags: parseJson(p.tags, []),
      created_at: p.created_at,
      band: geo.band(dist),
      mine,
      author: rel.state === "connected" ? connectedView(author) : anonView(author),
      relation: rel,
    });
  }
  return { located: true, posts };
}

function deletePost(userId, postId) {
  db.prepare("DELETE FROM posts WHERE id = ? AND user_id = ?").run(Number(postId), userId);
  return { deleted: true };
}

// ------------------------------------------------------------------ housekeeping

function cleanup() {
  const t = now();
  // Travel Mode timers that ran out
  const expired = db.prepare("SELECT id FROM users WHERE travel_on = 1 AND travel_until IS NOT NULL AND travel_until < ?").all(t);
  for (const { id } of expired) setTravel(id, false);
  // Temporary location data
  const stale = db.prepare("SELECT user_id FROM locations WHERE updated_at < ?").all(t - cfg.LOCATION_TTL_MS);
  for (const { user_id } of stale) tracker.clear(user_id);
  db.prepare("DELETE FROM locations WHERE updated_at < ?").run(t - cfg.LOCATION_TTL_MS);
  db.prepare("UPDATE requests SET status = 'expired' WHERE status = 'pending' AND created_at < ?").run(t - cfg.REQUEST_EXPIRY_MS);
  db.prepare("DELETE FROM posts WHERE expires_at < ?").run(t);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(t);
}

module.exports = {
  AppError,
  GOALS,
  REPORT_REASONS,
  tracker,
  getUser,
  selfView,
  register,
  login,
  updateProfile,
  ensureEmbedding,
  startVerification,
  confirmVerification,
  deleteAccount,
  setTravel,
  updateLocation,
  getLocation,
  nearby,
  invalidateNearby,
  pairState,
  sendRequest,
  listRequests,
  respondRequest,
  withdrawRequest,
  listConnections,
  getMessages,
  sendMessage,
  getIcebreakers,
  block,
  report,
  sos,
  createPost,
  listPosts,
  deletePost,
  cleanup,
};
