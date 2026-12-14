// TravelConnect AI server: REST API + Socket.IO + static web app.
const http = require("node:http");
const path = require("node:path");
const express = require("express");
const cfg = require("./config");
require("./db");
const svc = require("./services");
const matching = require("./matching");
const realtime = require("./realtime");
const demo = require("./demo");
const api = require("./api");

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "no-referrer");
  res.set("Permissions-Policy", "geolocation=(self)");
  next();
});
app.use(express.json({ limit: "64kb" }));
app.use("/api", api);
app.use(express.static(path.join(__dirname, "..", "..", "web"), { extensions: ["html"] }));
app.get(/^\/(?!api|socket\.io).*/, (req, res) => res.sendFile(path.join(__dirname, "..", "..", "web", "index.html")));

const server = http.createServer(app);
realtime.init(server, { onMessage: (userId, connectionId, body) => svc.sendMessage(userId, connectionId, body) });

if (cfg.DEMO_MODE) demo.start();
setInterval(() => {
  try {
    svc.cleanup();
  } catch (err) {
    console.error("[cleanup]", err);
  }
}, 60 * 1000);

matching.load(); // loads the embedding model in the background (first run downloads ~23 MB)

server.listen(cfg.PORT, () => {
  console.log(`\nTravelConnect AI running at http://localhost:${cfg.PORT}`);
  console.log(`  AI icebreakers: ${cfg.GEMINI_API_KEY ? "Gemini" : "templates (set GEMINI_API_KEY to use Gemini)"}`);
  console.log(`  Demo mode: ${cfg.DEMO_MODE ? "on" : "off"}\n`);
});

module.exports = server;
