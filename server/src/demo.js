// Demo mode: fills the area around you with fictional people who move realistically,
// so the whole flow can be shown with a single phone or laptop.
// - "rider" people move exactly with you (same bus) -> shows route matching
// - "walking" / "waiting" people stay around the area
// - "traveller" people pass by in vehicles
// Demo people accept requests, reply in chat, and one of them sends you a request.
const crypto = require("node:crypto");
const db = require("./db");
const geo = require("./geo");
const bus = require("./bus");
const svc = require("./services");

const PROFILES = [
  { name: "Rahul Sharma", headline: "Data Science student", role: "Student", gender: "male", kind: "rider",
    skills: ["Python", "Pandas", "SQL"], interests: ["Machine Learning", "Data Science", "Hackathons"],
    looking_for: ["Hackathon teammate", "Project partner"], offering: ["Data / ML help"],
    bio: "Building a bus-delay prediction model for my final-year project." },
  { name: "Sneha Iyer", headline: "ML engineer working on NLP", role: "ML Engineer", gender: "female", kind: "rider",
    skills: ["PyTorch", "NLP", "Transformers"], interests: ["AI", "Deep Learning", "Research"],
    looking_for: ["Networking"], offering: ["Mentor", "Data / ML help"],
    bio: "I mentor students getting into NLP and LLM apps." },
  { name: "Aditya Verma", headline: "Android and Flutter developer", role: "Developer", gender: "male", kind: "rider",
    skills: ["Kotlin", "Flutter", "Firebase"], interests: ["Mobile apps", "Hackathons", "AI"],
    looking_for: ["Project partner", "Designer"], offering: ["Developer", "Skill exchange"],
    bio: "Shipped three apps to the Play Store. Always up for a weekend build." },
  { name: "Ishita Singh", headline: "Computer vision research intern", role: "Research intern", gender: "female", kind: "rider",
    skills: ["Python", "OpenCV", "Computer Vision"], interests: ["AI", "Research", "Robotics"],
    looking_for: ["Project partner", "Mentor"], offering: ["Data / ML help"],
    bio: "Working on traffic-sign detection for Indian roads." },
  { name: "Ananya Kulkarni", headline: "UI/UX designer", role: "Designer", gender: "female", kind: "waiting",
    skills: ["Figma", "Prototyping", "User research"], interests: ["Design", "Startups", "Web Development"],
    looking_for: ["Developer", "Co-founder"], offering: ["Designer"],
    bio: "Designing a mental-health journaling app. Need a developer partner." },
  { name: "Karthik Rao", headline: "Cybersecurity student and CTF player", role: "Student", gender: "male", kind: "waiting",
    skills: ["Linux", "Networking", "Ethical hacking"], interests: ["Cybersecurity", "CTF"],
    looking_for: ["Hackathon teammate", "Mentor"], offering: ["Skill exchange"],
    bio: "Top 50 in a national CTF last year." },
  { name: "Divya Pillai", headline: "Data analyst in fintech", role: "Data Analyst", gender: "female", kind: "waiting",
    skills: ["SQL", "Power BI", "Excel"], interests: ["Data Science", "Finance"],
    looking_for: ["Mentor", "Skill exchange"], offering: ["Data / ML help"],
    bio: "Want to move from dashboards to machine learning." },
  { name: "Priya Nair", headline: "Full-stack web developer", role: "Developer", gender: "female", kind: "walking",
    skills: ["React", "Node.js", "MongoDB"], interests: ["Web Development", "Open source", "Hackathons"],
    looking_for: ["Hackathon teammate", "Designer"], offering: ["Developer"],
    bio: "Maintainer of a small open-source React component library." },
  { name: "Arjun Mehta", headline: "EdTech startup founder", role: "Founder", gender: "male", kind: "walking",
    skills: ["Product", "Growth"], interests: ["Startups", "EdTech", "AI"],
    looking_for: ["Co-founder", "Developer"], offering: ["Networking", "Internship or job referral"],
    bio: "Building AI tutoring for government-school students. Hiring interns." },
  { name: "Kavya Shetty", headline: "Freelance brand designer", role: "Freelancer", gender: "female", kind: "walking", declines: true,
    skills: ["Illustrator", "Branding"], interests: ["Design", "Photography"],
    looking_for: ["Skill exchange", "Networking"], offering: ["Designer"],
    bio: "Brand identities for small businesses." },
  { name: "Vikram Reddy", headline: "Backend engineer at a fintech", role: "Software Engineer", gender: "male", kind: "traveller",
    skills: ["Java", "Spring Boot", "PostgreSQL"], interests: ["Distributed systems", "Finance", "Open source"],
    looking_for: ["Networking"], offering: ["Mentor", "Developer"],
    bio: "Happy to review resumes for backend roles." },
  { name: "Meera Joshi", headline: "Product manager, AI products", role: "Product Manager", gender: "female", kind: "traveller",
    skills: ["Roadmaps", "Analytics"], interests: ["Product", "Startups", "AI"],
    looking_for: ["Networking"], offering: ["Mentor", "Internship or job referral"],
    bio: "PM for a conversational AI team." },
  { name: "Rohan Gupta", headline: "Cloud and DevOps engineer", role: "DevOps Engineer", gender: "male", kind: "traveller",
    skills: ["AWS", "Docker", "Kubernetes"], interests: ["Cloud", "Open source"],
    looking_for: ["Networking"], offering: ["Mentor", "Developer"],
    bio: "Kubernetes in production since 2019." },
  { name: "Nikhil Bansal", headline: "Web3 developer", role: "Developer", gender: "male", kind: "traveller",
    skills: ["Solidity", "Web3"], interests: ["Blockchain", "Finance", "Startups"],
    looking_for: ["Co-founder"], offering: ["Developer"],
    bio: "Exploring on-chain credentials for colleges." },
];

const sims = new Map(); // demo user id -> sim state
const groups = new Map(); // owner (real user) id -> [demo ids]
let timer = null;

const rand = (a, b) => a + Math.random() * (b - a);

function removeFor(ownerId) {
  for (const id of groups.get(ownerId) || []) sims.delete(id);
  groups.delete(ownerId);
  const ids = db.prepare("SELECT id FROM users WHERE is_demo = 1 AND demo_owner = ?").all(ownerId).map((r) => r.id);
  for (const id of ids) svc.tracker.clear(id);
  db.prepare("DELETE FROM users WHERE is_demo = 1 AND demo_owner = ?").run(ownerId);
  svc.invalidateNearby(ownerId);
  return { removed: ids.length };
}

function populate(ownerId) {
  const anchor = svc.tracker.last(ownerId);
  if (!anchor || !svc.getLocation(ownerId)) {
    throw new svc.AppError(409, "Turn on Travel Mode and share your location first.");
  }
  removeFor(ownerId);
  const ids = [];
  const insert = db.prepare(
    `INSERT INTO users (email, pass_hash, salt, name, headline, role, bio, gender, skills, interests, looking_for, offering,
       links, verified, verified_org, travel_on, is_demo, demo_owner, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
  );
  PROFILES.forEach((p, i) => {
    const slug = p.name.toLowerCase().replace(/[^a-z]+/g, "");
    const verified = i % 3 !== 2;
    const r = insert.run(
      `demo-${ownerId}-${i}@demo.travelconnect.local`,
      crypto.randomBytes(32).toString("hex"),
      crypto.randomBytes(16).toString("hex"),
      p.name,
      p.headline,
      p.role,
      p.bio,
      p.gender,
      JSON.stringify(p.skills),
      JSON.stringify(p.interests),
      JSON.stringify(p.looking_for),
      JSON.stringify(p.offering),
      JSON.stringify({ linkedin: `https://www.linkedin.com/in/${slug}-demo`, github: `https://github.com/${slug}-demo`, portfolio: "" }),
      verified ? 1 : 0,
      verified ? (i % 2 ? "demo-college.edu" : "demo-company.com") : "",
      ownerId,
      Date.now()
    );
    const id = Number(r.lastInsertRowid);
    ids.push(id);
    let state;
    if (p.kind === "rider") state = { kind: "rider", dist: rand(15, 120), brng: rand(0, 360) };
    else if (p.kind === "waiting") state = { kind: "waiting", pos: geo.offset(anchor, rand(40, 260), rand(0, 360)) };
    else if (p.kind === "walking") state = { kind: "walking", pos: geo.offset(anchor, rand(120, 450), rand(0, 360)), heading: rand(0, 360) };
    else state = { kind: "traveller", pos: geo.offset(anchor, rand(300, 850), rand(0, 360)), heading: rand(0, 360) };
    sims.set(id, { ...state, owner: ownerId, profile: p });
  });
  groups.set(ownerId, ids);
  step(); // place everyone immediately
  svc.invalidateNearby(ownerId);

  // A couple of collab-board posts from nearby demo people.
  const posts = [
    [4, { title: "Looking for a Flutter developer", body: "Designing a mental-health journaling app. Figma is ready, I need someone to build it.", tags: ["Flutter", "Design"] }],
    [8, { title: "Hiring 2 interns: React and ML", body: "EdTech startup, AI tutoring. Remote-friendly, stipend.", tags: ["React", "Machine Learning", "Internship"] }],
  ];
  for (const [i, post] of posts) {
    try {
      svc.createPost(ids[i], post);
    } catch {}
  }

  // One nearby person reaches out first, to show an incoming request.
  setTimeout(() => {
    try {
      const riderId = ids[0];
      if (svc.pairState(riderId, ownerId).state === "none") {
        svc.sendRequest(riderId, ownerId, "Hi! Looks like we're on the same bus and both into ML. Want to connect?");
      }
    } catch (err) {
      console.log(`[demo] auto-request skipped: ${err.message}`);
    }
  }, 15000);

  return { added: ids.length };
}

function step() {
  const t = Date.now();
  for (const [id, s] of sims) {
    const anchor = svc.tracker.last(s.owner);
    if (!anchor || t - anchor.t > 5 * 60 * 1000) continue;
    const ownerLoc = svc.getLocation(s.owner);
    const radius = ownerLoc ? ownerLoc.radius : 1000;
    let pos;
    if (s.kind === "rider") {
      pos = geo.offset(anchor, s.dist, s.brng); // moves exactly with you
    } else if (s.kind === "waiting") {
      if (geo.haversine(s.pos, anchor) > radius * 1.4) {
        s.pos = geo.offset(anchor, rand(100, radius * 0.8), rand(0, 360));
        svc.tracker.clear(id);
      }
      pos = geo.offset(s.pos, rand(0, 4), rand(0, 360)); // GPS jitter only
    } else {
      const speed = s.kind === "walking" ? 1.4 : 11;
      const leash = s.kind === "walking" ? Math.min(450, radius * 0.9) : Math.max(900, radius * 0.9);
      const d = geo.haversine(s.pos, anchor);
      if (d > radius * 1.6) {
        s.pos = geo.offset(anchor, rand(150, leash), rand(0, 360));
        svc.tracker.clear(id);
      } else if (d > leash) {
        s.heading = (geo.bearing(s.pos, anchor) + rand(-40, 40) + 360) % 360;
      } else {
        s.heading = (s.heading + rand(-12, 12) + 360) % 360;
      }
      s.pos = geo.offset(s.pos, speed * 3, s.heading);
      pos = s.pos;
    }
    try {
      svc.updateLocation(id, { lat: pos.lat, lng: pos.lng });
    } catch {
      sims.delete(id);
    }
  }
}

// ---- bot behaviour
function isDemo(id) {
  return sims.has(id);
}

const REPLIES = [
  [/hackathon/i, "Yes! I'm looking for a team for the next hackathon. What stack do you usually use?"],
  [/project|build|working on/i, (p) => `Right now I'm on: ${p.bio} Happy to share more after my stop.`],
  [/linkedin|github|portfolio/i, "Sure, my links are on my profile now that we're connected."],
  [/mentor|learn|advice/i, (p) => `Happy to help where I can. I mostly work with ${p.skills.slice(0, 2).join(" and ")}.`],
  [/\?/, (p) => `Good question! Mostly ${p.interests[0] || "tech"} these days. What about you?`],
];
function replyFor(profile, body) {
  for (const [re, r] of REPLIES) if (re.test(body)) return typeof r === "function" ? r(profile) : r;
  return "Sounds great! This commute just got a lot more useful.";
}

bus.on("request:new", ({ requestId, toId }) => {
  if (!isDemo(toId)) return;
  const accept = !sims.get(toId).profile.declines;
  setTimeout(() => {
    try {
      svc.respondRequest(toId, requestId, accept);
    } catch {}
  }, rand(2500, 4500));
});

bus.on("connection:new", ({ connectionId, a, b }) => {
  const demoId = isDemo(a) ? a : isDemo(b) ? b : null;
  if (!demoId || (isDemo(a) && isDemo(b))) return;
  setTimeout(() => {
    try {
      const p = sims.get(demoId)?.profile;
      if (p) svc.sendMessage(demoId, connectionId, `Hey, thanks for connecting! I'm into ${p.interests.slice(0, 2).join(" and ")}.`);
    } catch {}
  }, 2000);
});

bus.on("message:new", ({ connectionId, senderId, recipientId, body }) => {
  if (!isDemo(recipientId) || isDemo(senderId)) return;
  setTimeout(() => {
    try {
      const p = sims.get(recipientId)?.profile;
      if (p) svc.sendMessage(recipientId, connectionId, replyFor(p, body));
    } catch {}
  }, rand(1500, 3000));
});

function start() {
  if (timer) return;
  // Demo people from a previous run have no simulator state - remove them.
  db.prepare("DELETE FROM users WHERE is_demo = 1").run();
  timer = setInterval(step, 3000);
}

module.exports = { start, populate, removeFor };
