// Central configuration. Values can be overridden in a .env file at the project root.
const path = require("node:path");

try {
  process.loadEnvFile(path.join(__dirname, "..", "..", ".env"));
} catch {
  // no .env file - defaults below are used
}

const env = process.env;
const num = (v, d) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : d);

const DATA_DIR = env.DATA_DIR || path.join(__dirname, "..", "..", "data");

module.exports = {
  PORT: num(env.PORT, 3000),
  DATA_DIR,
  DB_FILE: env.DB_FILE || path.join(DATA_DIR, "travelconnect.db"),
  DEMO_MODE: env.DEMO_MODE !== "false",
  DEV_SHOW_CODES: env.NODE_ENV !== "production",

  // AI
  GEMINI_API_KEY: env.GEMINI_API_KEY || "",
  GEMINI_MODEL: env.GEMINI_MODEL || "gemini-2.5-flash",
  EMBEDDING_MODEL: env.EMBEDDING_MODEL || "Xenova/all-MiniLM-L6-v2",
  EMBEDDING_DTYPE: env.EMBEDDING_DTYPE || "q8", // 8-bit quantised model: ~23 MB, near-identical results
  DISABLE_EMBEDDINGS: env.DISABLE_EMBEDDINGS === "true",

  // Dynamic radius (metres) per movement mode
  RADIUS: { waiting: 300, walking: 500, travelling: 1000, highspeed: 3000 },
  // Speed thresholds in km/h (from the design: 0-2 waiting, 2-8 walking, 8-80 travelling, >80 high speed)
  SPEED_KMH: { walking: 2, travelling: 8, highspeed: 80 },
  MODE_SWITCH_MS: 8000, // a new mode must hold this long before the radius changes (stops flicker)
  MAX_ACCURACY_M: 150, // ignore GPS fixes worse than this

  // Privacy
  GRID_DEG: 0.0005, // locations are snapped to a ~55 m grid before any distance is computed
  LOCATION_TTL_MS: 15 * 60 * 1000, // live location is deleted 15 min after the last update
  NEARBY_MIN_INTERVAL_MS: 2000, // anti-trilateration: nearby results are cached per user

  // Connection requests
  REQUESTS_PER_DAY: 10,
  MAX_PENDING_OUTGOING: 3,
  REQUEST_EXPIRY_MS: 24 * 60 * 60 * 1000,
  DECLINE_COOLDOWN_MS: 30 * 24 * 60 * 60 * 1000,

  // Safety
  AUTO_HIDE_REPORTS: 3, // distinct reporters before an account is hidden for review
  POST_TTL_MS: 6 * 60 * 60 * 1000,
  SESSION_TTL_MS: 30 * 24 * 60 * 60 * 1000,
};
