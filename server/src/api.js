// REST API routes.
const express = require("express");
const svc = require("./services");
const auth = require("./auth");
const cfg = require("./config");
const matching = require("./matching");
const demo = require("./demo");

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((data) => res.json(data ?? { ok: true })).catch(next);

// ---- public
router.get("/status", (req, res) =>
  res.json({
    ok: true,
    ai: matching.getStatus(),
    icebreakers: cfg.GEMINI_API_KEY ? "gemini" : "template",
    demo: cfg.DEMO_MODE,
    goals: svc.GOALS,
    reportReasons: svc.REPORT_REASONS,
    radius: cfg.RADIUS,
  })
);
router.post("/auth/register", wrap((req) => svc.register(req.body || {})));
router.post("/auth/login", wrap((req) => svc.login(req.body || {})));

// ---- signed in
router.use(auth.requireAuth);

router.post("/auth/logout", wrap((req) => {
  auth.destroySession(req.token);
  return { ok: true };
}));

router.get("/me", wrap((req) => svc.selfView(svc.getUser(req.userId))));
router.put("/me", wrap((req) => svc.updateProfile(req.userId, req.body || {})));
router.delete("/me", wrap((req) => {
  demo.removeFor(req.userId);
  svc.deleteAccount(req.userId);
  return { deleted: true };
}));
router.post("/me/verify/start", wrap((req) => svc.startVerification(req.userId, req.body?.email)));
router.post("/me/verify/confirm", wrap((req) => svc.confirmVerification(req.userId, req.body?.code)));

router.post("/travel", wrap((req) => {
  const out = svc.setTravel(req.userId, !!req.body?.on, req.body?.durationMin);
  if (!req.body?.on) demo.removeFor(req.userId);
  return out;
}));
router.post("/location", wrap((req) => svc.updateLocation(req.userId, req.body || {})));
router.get("/nearby", wrap((req) => svc.nearby(req.userId)));

router.get("/requests", wrap((req) => svc.listRequests(req.userId)));
router.post("/requests", wrap((req) => svc.sendRequest(req.userId, req.body?.toId, req.body?.note)));
router.post("/requests/:id/accept", wrap((req) => svc.respondRequest(req.userId, req.params.id, true)));
router.post("/requests/:id/decline", wrap((req) => svc.respondRequest(req.userId, req.params.id, false)));
router.delete("/requests/:id", wrap((req) => svc.withdrawRequest(req.userId, req.params.id)));

router.get("/connections", wrap((req) => svc.listConnections(req.userId)));
router.get("/connections/:id/messages", wrap((req) => svc.getMessages(req.userId, req.params.id)));
router.post("/connections/:id/messages", wrap((req) => svc.sendMessage(req.userId, req.params.id, req.body?.body)));
router.get("/connections/:id/icebreakers", wrap((req) => svc.getIcebreakers(req.userId, req.params.id)));

router.post("/block", wrap((req) => svc.block(req.userId, req.body?.userId)));
router.post("/report", wrap((req) => svc.report(req.userId, req.body?.userId, req.body?.reason, req.body?.details)));
router.post("/sos", wrap((req) => svc.sos(req.userId)));

router.get("/posts", wrap((req) => svc.listPosts(req.userId)));
router.post("/posts", wrap((req) => svc.createPost(req.userId, req.body || {})));
router.delete("/posts/:id", wrap((req) => svc.deletePost(req.userId, req.params.id)));

router.post("/demo/populate", wrap((req) => {
  if (!cfg.DEMO_MODE) throw new svc.AppError(403, "Demo mode is off.");
  return demo.populate(req.userId);
}));
router.post("/demo/reset", wrap((req) => demo.removeFor(req.userId)));

// ---- errors
router.use((err, req, res, next) => {
  if (err instanceof svc.AppError) return res.status(err.status).json({ error: err.message });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON." });
  console.error(err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

module.exports = router;
