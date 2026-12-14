// Email + password accounts with hashed passwords (scrypt) and random session tokens.
const crypto = require("node:crypto");
const db = require("./db");
const cfg = require("./config");

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString("hex") };
}

function checkPassword(password, salt, hash) {
  const a = crypto.scryptSync(password, salt, 64);
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(
    token,
    userId,
    Date.now() + cfg.SESSION_TTL_MS
  );
  return token;
}

function userIdFromToken(token) {
  if (!token || typeof token !== "string") return null;
  const row = db.prepare("SELECT user_id, expires_at FROM sessions WHERE token = ?").get(token);
  if (!row || row.expires_at < Date.now()) return null;
  return row.user_id;
}

function destroySession(token) {
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

function requireAuth(req, res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  const userId = userIdFromToken(token);
  if (!userId) return res.status(401).json({ error: "Please log in again." });
  req.userId = userId;
  req.token = token;
  next();
}

module.exports = { hashPassword, checkPassword, createSession, userIdFromToken, destroySession, requireAuth };
