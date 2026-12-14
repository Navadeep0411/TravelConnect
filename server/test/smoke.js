// End-to-end smoke test: starts the server on a temporary database and exercises the main flows.
// Run with: npm test
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "travelconnect-test-"));
process.env.DATA_DIR = tmp;
process.env.PORT = String(4100 + Math.floor(Math.random() * 500));
process.env.DISABLE_EMBEDDINGS = process.env.TEST_EMBEDDINGS ? "false" : "true";
process.env.GEMINI_API_KEY = "";

const geo = require("../src/geo");
const server = require("../src/index");
const BASE = `http://localhost:${process.env.PORT}/api`;

let passed = 0;
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}\n       ${err.message}`);
    process.exitCode = 1;
    throw err;
  }
}

async function call(token, method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function user(email, name, profile) {
  const r = await call(null, "POST", "/auth/register", { email, password: "password123", name });
  assert.equal(r.status, 200, r.data.error);
  const t = r.data.token;
  const p = await call(t, "PUT", "/me", profile);
  assert.equal(p.status, 200, p.data.error);
  return t;
}

const HERE = { lat: 17.4435, lng: 78.3772 };

(async () => {
  console.log("TravelConnect AI smoke test");

  await step("movement detection: waiting / walking / travelling with hysteresis", () => {
    const tr = new geo.Tracker();
    let p = { ...HERE };
    let r;
    for (let i = 0; i <= 10; i++) r = tr.update(1, { ...geo.offset(HERE, Math.random() * 5, Math.random() * 360), t: i * 3000 });
    assert.equal(r.mode, "waiting");
    assert.equal(r.radius, 300);
    for (let i = 11; i <= 30; i++) {
      p = geo.offset(p, 11 * 3, 90); // bus at ~40 km/h heading east
      r = tr.update(1, { ...p, t: i * 3000 });
    }
    assert.equal(r.mode, "travelling");
    assert.equal(r.radius, 1000);
    assert.ok(Math.abs(r.kmh - 39.6) < 3, `speed ${r.kmh}`);
    assert.ok(Math.abs(r.heading - 90) < 5, `heading ${r.heading}`);
  });

  await step("same-route detection", () => {
    assert.equal(geo.sameRoute({ mode: "travelling", speed: 11, heading: 90 }, { mode: "travelling", speed: 10.5, heading: 95 }, 200), true);
    assert.equal(geo.sameRoute({ mode: "travelling", speed: 11, heading: 90 }, { mode: "travelling", speed: 11, heading: 270 }, 200), false);
    assert.equal(geo.band(120), "< 300 m");
    assert.equal(geo.band(480), "~500 m");
    assert.equal(geo.band(950), "~1 km");
  });

  let A, B, C;
  await step("register and build profiles", async () => {
    A = await user("asha@example.com", "Asha", {
      headline: "Data Science student", role: "Student", gender: "female",
      skills: ["Python", "Pandas"], interests: ["Machine Learning", "Hackathons", "AI"],
      looking_for: ["Hackathon teammate", "Designer"], offering: ["Data / ML help"],
    });
    B = await user("bala@example.com", "Bala", {
      headline: "ML engineer", role: "Engineer", gender: "male",
      skills: ["PyTorch", "Python"], interests: ["ML", "Deep Learning"],
      looking_for: ["Networking"], offering: ["Mentor", "Data / ML help"],
    });
    C = await user("chitra@example.com", "Chitra", {
      headline: "UI/UX designer", role: "Designer", gender: "female",
      skills: ["Figma"], interests: ["Design", "Startups"],
      looking_for: ["Developer", "Hackathon teammate"], offering: ["Designer"],
    });
    const dup = await call(null, "POST", "/auth/register", { email: "asha@example.com", password: "password123", name: "X" });
    assert.equal(dup.status, 409);
    const bad = await call(null, "POST", "/auth/login", { email: "asha@example.com", password: "wrong-password" });
    assert.equal(bad.status, 401);
  });

  await step("location requires Travel Mode", async () => {
    const r = await call(A, "POST", "/location", HERE);
    assert.equal(r.status, 409);
  });

  await step("Travel Mode on + location updates", async () => {
    for (const [t, d, b] of [[A, 0, 0], [B, 150, 45], [C, 110, 20]]) {
      assert.equal((await call(t, "POST", "/travel", { on: true })).status, 200);
      const pos = geo.offset(HERE, d, b);
      const r = await call(t, "POST", "/location", { ...pos, accuracy: 10 });
      assert.equal(r.status, 200, r.data.error);
      assert.equal(r.data.radius, 300);
    }
  });

  let nearbyA;
  await step("discovery: anonymous cards, bands and AI match", async () => {
    const r = await call(A, "GET", "/nearby");
    assert.equal(r.status, 200);
    nearbyA = r.data.people;
    assert.equal(nearbyA.length, 2);
    for (const p of nearbyA) {
      assert.equal(p.name, undefined, "name must be hidden before acceptance");
      assert.equal(p.lat, undefined);
      assert.ok(["< 300 m", "~500 m"].includes(p.band));
      assert.ok(p.match > 0 && p.match <= 100);
    }
    const bala = nearbyA.find((p) => p.headline === "ML engineer");
    assert.ok(bala.common.length >= 1, "ML/Machine Learning + Python should be common");
    assert.ok(bala.reasons.some((x) => x.includes("Data / ML help") || x.includes("Shares")));
  });

  const idOf = (headline) => nearbyA.find((p) => p.headline === headline).id;
  let reqAB;
  await step("connection request + rules (no duplicates)", async () => {
    const r = await call(A, "POST", "/requests", { toId: idOf("ML engineer"), note: "Hi!" });
    assert.equal(r.status, 200, r.data.error);
    reqAB = r.data.requestId;
    const again = await call(A, "POST", "/requests", { toId: idOf("ML engineer") });
    assert.equal(again.status, 409);
    const inc = await call(B, "GET", "/requests");
    assert.equal(inc.data.incoming.length, 1);
    assert.equal(inc.data.incoming[0].person.name, undefined);
  });

  await step("decline is private to the sender and blocks re-requests", async () => {
    const d = await call(B, "POST", `/requests/${reqAB}/decline`);
    assert.equal(d.status, 200);
    const out = await call(A, "GET", "/requests");
    assert.equal(out.data.outgoing[0].status, "pending");
    const again = await call(A, "POST", "/requests", { toId: idOf("ML engineer") });
    assert.equal(again.status, 409);
  });

  let conn;
  await step("accept unlocks chat and reveals names", async () => {
    // C sends a request to A
    const nearC = await call(C, "GET", "/nearby");
    const aId = nearC.data.people.find((p) => p.headline === "Data Science student").id;
    const s = await call(C, "POST", "/requests", { toId: aId, note: "Hackathon?" });
    assert.equal(s.status, 200, s.data.error);
    const blockedChat = await call(A, "GET", "/connections");
    assert.equal(blockedChat.data.length, 0);
    const acc = await call(A, "POST", `/requests/${s.data.requestId}/accept`);
    assert.equal(acc.status, 200);
    conn = acc.data.connectionId;
    const list = await call(A, "GET", "/connections");
    assert.equal(list.data[0].person.name, "Chitra");
  });

  await step("chat, moderation and scam warning", async () => {
    const m = await call(A, "POST", `/connections/${conn}/messages`, { body: "Hi Chitra! Want to team up?" });
    assert.equal(m.status, 200);
    const bad = await call(C, "POST", `/connections/${conn}/messages`, { body: "you are stupid" });
    assert.equal(bad.status, 400);
    const scam = await call(C, "POST", `/connections/${conn}/messages`, { body: "share your OTP please" });
    assert.equal(scam.data.flagged, true);
    const msgs = await call(A, "GET", `/connections/${conn}/messages`);
    assert.equal(msgs.data.messages.length, 2);
    const outsider = await call(B, "GET", `/connections/${conn}/messages`);
    assert.equal(outsider.status, 404);
  });

  await step("AI icebreakers (template fallback without a Gemini key)", async () => {
    const r = await call(A, "GET", `/connections/${conn}/icebreakers`);
    assert.equal(r.status, 200);
    assert.equal(r.data.list.length, 3);
  });

  await step("women-only discovery", async () => {
    const on = await call(A, "PUT", "/me", { women_only: true });
    assert.equal(on.status, 200, on.data.error);
    await new Promise((r) => setTimeout(r, 2100)); // results are cached briefly (anti-trilateration)
    const fresh = await call(A, "GET", "/nearby");
    assert.ok(fresh.data.people.every((p) => p.headline !== "ML engineer"));
    const fromB = await call(B, "GET", "/nearby");
    assert.ok(fromB.data.people.every((p) => p.headline !== "Data Science student"));
    await call(A, "PUT", "/me", { women_only: false });
    const maleTry = await call(B, "PUT", "/me", { women_only: true });
    assert.equal(maleTry.status, 400);
  });

  await step("block and report", async () => {
    const nearB = await call(B, "GET", "/nearby");
    const cId = nearB.data.people.find((p) => p.headline === "UI/UX designer").id;
    const rep = await call(B, "POST", "/report", { userId: cId, reason: "Spam", details: "test" });
    assert.equal(rep.status, 200);
    await new Promise((r) => setTimeout(r, 2100));
    const after = await call(B, "GET", "/nearby");
    assert.ok(after.data.people.every((p) => p.id !== cId));
  });

  await step("collab posts and SOS", async () => {
    const p = await call(A, "POST", "/posts", { title: "Looking for a React developer", tags: ["React"] });
    assert.equal(p.status, 200);
    const list = await call(C, "GET", "/posts");
    assert.equal(list.data.posts.length, 1);
    const sos = await call(A, "POST", "/sos");
    assert.equal(sos.status, 200);
    assert.ok(sos.data.message);
  });

  await step("verification with college email", async () => {
    const personal = await call(A, "POST", "/me/verify/start", { email: "asha@gmail.com" });
    assert.equal(personal.status, 400);
    const s = await call(A, "POST", "/me/verify/start", { email: "asha@cmrtc.ac.in" });
    assert.ok(s.data.devCode);
    const c = await call(A, "POST", "/me/verify/confirm", { code: s.data.devCode });
    assert.equal(c.data.verified, true);
  });

  await step("Travel Mode off deletes location", async () => {
    await call(A, "POST", "/travel", { on: false });
    const r = await call(A, "GET", "/nearby");
    assert.equal(r.data.travel, false);
    await new Promise((res) => setTimeout(res, 2100));
    const fromB = await call(B, "GET", "/nearby");
    assert.ok(fromB.data.people.every((p) => p.headline !== "Data Science student"));
  });

  console.log(`\n${passed} checks passed`);
})()
  .catch(() => {})
  .finally(() => {
    server.close();
    setTimeout(() => {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      process.exit(process.exitCode || 0);
    }, 200);
  });
