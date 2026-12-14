// AI compatibility matching.
// score = 0.5 x semantic similarity (Sentence-Transformers all-MiniLM-L6-v2 embeddings)
//       + 0.3 x shared skills/interests
//       + 0.2 x goal fit (what one person is looking for, the other offers)
//       (+0.05 when both are on the same route)
const path = require("node:path");
const cfg = require("./config");

let extractor = null;
let status = cfg.DISABLE_EMBEDDINGS ? "disabled" : "loading";
let loading = null;

function load() {
  if (cfg.DISABLE_EMBEDDINGS || loading) return loading;
  loading = (async () => {
    try {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = path.join(cfg.DATA_DIR, "models");
      extractor = await pipeline("feature-extraction", cfg.EMBEDDING_MODEL, { dtype: cfg.EMBEDDING_DTYPE });
      status = "ready";
      console.log(`[ai] embedding model ready (${cfg.EMBEDDING_MODEL})`);
    } catch (err) {
      status = "fallback";
      console.warn(`[ai] embedding model unavailable, using keyword matching: ${err.message}`);
    }
  })();
  return loading;
}

function getStatus() {
  return status;
}

function profileText(u) {
  const parts = [
    u.headline,
    u.role,
    u.skills.length ? `Skills: ${u.skills.join(", ")}` : "",
    u.interests.length ? `Interests: ${u.interests.join(", ")}` : "",
    u.looking_for.length ? `Looking for: ${u.looking_for.join(", ")}` : "",
    u.offering.length ? `Can offer: ${u.offering.join(", ")}` : "",
    u.bio,
  ];
  return parts.filter(Boolean).join(". ");
}

async function embed(text) {
  if (!extractor || !text.trim()) return null;
  const out = await extractor(text, { pooling: "mean", normalize: true });
  return Array.from(out.data);
}

// ---- tag normalisation (so "ML", "machine learning" and "AI/ML" count as the same thing)
const SYNONYMS = {
  ml: "machine learning",
  "ai/ml": "machine learning",
  "ai & ml": "machine learning",
  "artificial intelligence": "ai",
  dl: "deep learning",
  ds: "data science",
  js: "javascript",
  ts: "typescript",
  "react.js": "react",
  reactjs: "react",
  "node.js": "node",
  nodejs: "node",
  "web dev": "web development",
  "ui/ux": "design",
  "ui design": "design",
  "ux design": "design",
  "ui/ux design": "design",
  "cyber security": "cybersecurity",
  "computer vision": "computer vision",
  cv: "computer vision",
  "gen ai": "generative ai",
  genai: "generative ai",
  "spring boot": "spring",
  postgres: "postgresql",
};
// Broad families used for keyword fallback when the embedding model is not available.
const FAMILIES = [
  ["ai", "machine learning", "deep learning", "data science", "generative ai", "nlp", "computer vision", "python", "pytorch", "tensorflow", "research", "llm"],
  ["web development", "javascript", "typescript", "react", "node", "html", "css", "full stack", "frontend", "backend", "mongodb"],
  ["design", "figma", "prototyping", "user research", "branding", "illustrator", "photography"],
  ["startups", "product", "growth", "entrepreneurship", "edtech", "finance", "fintech", "business"],
  ["cybersecurity", "ctf", "linux", "networking", "ethical hacking"],
  ["cloud", "devops", "aws", "docker", "kubernetes", "open source"],
  ["mobile apps", "android", "kotlin", "flutter", "firebase", "ios"],
  ["sql", "power bi", "excel", "data analysis", "pandas", "data science"],
  ["blockchain", "web3", "solidity", "finance"],
  ["java", "spring", "postgresql", "distributed systems", "backend"],
];

function norm(tag) {
  const t = String(tag).trim().toLowerCase();
  return SYNONYMS[t] || t;
}

function tagMap(u) {
  const m = new Map();
  for (const t of [...u.skills, ...u.interests]) {
    const n = norm(t);
    if (n && !m.has(n)) m.set(n, t);
  }
  return m;
}

function families(tags) {
  const out = new Set();
  for (const t of tags) FAMILIES.forEach((f, i) => f.includes(t) && out.add(i));
  return out;
}

function overlap(a, b) {
  return [...a].filter((x) => b.has(x));
}

function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function goalFit(a, b) {
  const aLook = new Set(a.looking_for);
  const bLook = new Set(b.looking_for);
  const aOffer = new Set(a.offering);
  const bOffer = new Set(b.offering);
  const theyOffer = overlap(aLook, bOffer);
  const youOffer = overlap(bLook, aOffer);
  const bothLook = overlap(aLook, bLook);
  const reasons = [];
  if (theyOffer.length) reasons.push(`Offers what you're looking for: ${theyOffer[0]}`);
  if (youOffer.length) reasons.push(`Looking for ${youOffer[0]}, which you offer`);
  if (!theyOffer.length && !youOffer.length && bothLook.length) reasons.push(`You're both looking for: ${bothLook[0]}`);
  let score = 0;
  if (theyOffer.length && youOffer.length) score = 1;
  else if (theyOffer.length || youOffer.length) score = 0.7;
  else if (bothLook.length) score = 0.45;
  return { score, reasons };
}

/**
 * Compatibility between the viewer `a` and candidate `b`.
 * Both are user objects with parsed arrays and (optionally) an `embedding`.
 */
function score(a, b, { sameRoute = false } = {}) {
  const ta = tagMap(a);
  const tb = tagMap(b);
  const commonKeys = overlap(new Set(ta.keys()), new Set(tb.keys()));
  const union = new Set([...ta.keys(), ...tb.keys()]).size || 1;
  const smaller = Math.max(1, Math.min(ta.size, tb.size));
  const tagScore = Math.min(1, 0.5 * (commonKeys.length / union) + 0.5 * (commonKeys.length / smaller));

  let semantic;
  let method;
  if (a.embedding && b.embedding) {
    const c = cosine(a.embedding, b.embedding);
    semantic = Math.max(0, Math.min(1, (c - 0.15) / 0.6)); // MiniLM cosine of related profiles sits ~0.3-0.8
    method = "embeddings";
  } else {
    const fa = families([...ta.keys()]);
    const fb = families([...tb.keys()]);
    const shared = overlap(fa, fb).length;
    semantic = Math.min(1, shared / Math.max(1, Math.min(fa.size, fb.size)));
    method = "keywords";
  }

  const goal = goalFit(a, b);
  let s = 0.5 * semantic + 0.3 * tagScore + 0.2 * goal.score;
  if (sameRoute) s = Math.min(1, s + 0.05);

  const common = commonKeys.map((k) => tb.get(k));
  const reasons = [];
  if (sameRoute) reasons.push("Likely on your route");
  if (common.length) reasons.push(`Shares ${common.slice(0, 3).join(", ")}`);
  reasons.push(...goal.reasons);
  if (!common.length && semantic >= 0.55) reasons.push("Works in a closely related field");
  if (b.verified) reasons.push(`Verified${b.verified_org ? ` (${b.verified_org})` : ""}`);

  return {
    match: Math.round(s * 100),
    common,
    reasons,
    breakdown: {
      semantic: Math.round(semantic * 100),
      tags: Math.round(tagScore * 100),
      goals: Math.round(goal.score * 100),
      method,
    },
  };
}

module.exports = { load, getStatus, profileText, embed, score, norm };
