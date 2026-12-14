// AI conversation starters. Uses the Gemini API when GEMINI_API_KEY is set,
// otherwise falls back to templates built from the shared interests.
// Only interests, skills and goals are sent to the model - never names, contacts or location.
const cfg = require("./config");

function fallback(a, b, common) {
  const topics = common.length ? common : b.interests.length ? b.interests : b.skills;
  const t1 = topics[0] || "tech";
  const t2 = topics[1] || topics[0] || "your field";
  const out = [
    `What are you building with ${t1} at the moment?`,
    `How did you first get into ${t2}?`,
  ];
  if (b.looking_for.includes("Hackathon teammate") || a.looking_for.includes("Hackathon teammate")) {
    out.push("Are you forming a team for any upcoming hackathon?");
  } else if (b.offering.includes("Mentor")) {
    out.push(`If you were starting ${t1} again today, what would you learn first?`);
  } else {
    out.push(`Any ${t1} communities or events nearby you'd recommend?`);
  }
  return out;
}

async function withGemini(a, b, common) {
  const desc = (u) =>
    [
      u.headline && `Headline: ${u.headline}`,
      u.skills.length && `Skills: ${u.skills.join(", ")}`,
      u.interests.length && `Interests: ${u.interests.join(", ")}`,
      u.looking_for.length && `Looking for: ${u.looking_for.join(", ")}`,
      u.offering.length && `Can offer: ${u.offering.join(", ")}`,
    ]
      .filter(Boolean)
      .join("\n");

  const prompt = `Two people just connected on a professional networking app while commuting.
Person A (the one who will send the message):
${desc(a)}

Person B:
${desc(b)}

Shared topics: ${common.join(", ") || "none listed"}

Write 3 short, friendly, specific conversation starters Person A could send to Person B.
Each under 18 words. No names, no emojis, nothing about location or personal details.
Return ONLY a JSON array of 3 strings.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.GEMINI_MODEL)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.8 },
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
  const arr = JSON.parse(text);
  if (!Array.isArray(arr)) throw new Error("Gemini returned no list");
  return arr.map((s) => String(s).trim()).filter(Boolean).slice(0, 3);
}

async function generate(a, b, common) {
  if (cfg.GEMINI_API_KEY) {
    try {
      const list = await withGemini(a, b, common);
      if (list.length) return { source: "gemini", list };
    } catch (err) {
      console.warn(`[ai] Gemini icebreakers failed, using templates: ${err.message}`);
    }
  }
  return { source: "template", list: fallback(a, b, common) };
}

module.exports = { generate };
