# TravelConnect AI

**Turning travel time into networking opportunities.**

TravelConnect AI is a location-based, AI-powered networking app. While you travel, commute or wait, it finds people nearby who share your skills, interests and goals. You can connect only when both people agree.

Team: B Navadeep (24R01A67D4) · Pushpa (24R01A67K2) · Sriram Pranay (24R01A67J6)

---

## Run it

You need **Node.js 22.5 or newer** (it uses Node's built-in SQLite, so no database server is required).

```powershell
npm install
npm start
```

Open **http://localhost:3000**. On the first start, the AI matching model (Sentence-Transformers `all-MiniLM-L6-v2`, 8-bit, about 23 MB) downloads in the background into `data/models`. On a slow connection this can take a few minutes. Until it is ready, the app uses keyword matching. After that, it loads from disk in seconds. **Before the hackathon demo, start the app once on the demo laptop so the model is already downloaded.**

For AI icebreakers from Gemini, copy `.env.example` to `.env` and set `GEMINI_API_KEY`. Without a key, built-in templates are used.

Run the automated tests:

```powershell
npm test
```

### Demo in 60 seconds (one laptop)

1. Create an account. Then go to **Profile**, add a headline, skills, interests and goals, and press **Save**.
2. Go to **Discover** and turn on **Travel Mode**. Under *Location source*, choose **Bus** (a simulated 40 km/h ride). The radius switches from 300 m to **1 km** after a few seconds.
3. Press **Add demo people nearby**. About 14 fictional people appear on the radar with match scores. Some ride "your bus" and show **On your route**.
4. Press **Connect** on someone. The sheet explains *why this match*. Send the request: they accept within a few seconds and the chat unlocks.
5. In the chat, tap an **AI icebreaker**. The demo person replies.
6. After about 15 seconds, a demo person sends you a request. Accept or decline it in **Requests**.
7. Try the safety features: **Block / Report** (⋯ menu), **SOS**, Invisible mode, Women-only discovery, and email verification. In demo mode the verification code is shown on screen.

### Two real people (two phones or two browsers)

Open the app in two browsers (or a normal and a private window), create two accounts, turn on Travel Mode in both and use the same location source. They will discover each other and can send requests and chat in real time.

To use **real GPS on a phone**, the page must be served over HTTPS (browsers block location on plain http, except on localhost). For a quick test, run a tunnel such as `npx localtunnel --port 3000` and open its https link on the phone. Then choose **Real GPS** as the location source.

---

## Features

| Area | What it does |
|---|---|
| **Accounts** | Email and password (scrypt-hashed), session tokens, login rate-limit, delete my account and data |
| **Profile** | Headline, role, bio, skills, interests, *looking for* and *can offer* goals, links (shown only after connecting) |
| **Verification** | Verified badge via a college or company email (personal email domains are rejected) |
| **Travel Mode** | Location is shared only while it's on: for 30 min, 1 hour, or until turned off. Turning it off deletes your location |
| **Dynamic radius** | GPS speed: 0–2 km/h waiting **300 m**, 2–8 walking **500 m**, 8–80 travelling **1 km**, 80+ high-speed **3 km**. Speed is smoothed over about 45 s, and a mode must hold 8 s before the radius changes |
| **Same-route detection** | People moving in the same direction (±35°) at a similar speed are marked **On your route** and ranked higher |
| **AI matching** | `0.5 × semantic similarity` (Sentence-Transformers embeddings) + `0.3 × shared skills/interests` + `0.2 × goal fit` (+5 for same route), with the reasons shown |
| **Anonymous discovery** | Before acceptance you see only the headline, interests, distance band and match %. Names and links appear after both accept |
| **Connection requests** | Accept / Decline. A decline is never revealed to the sender. Limits: 10 requests a day, 3 pending, 1 pending per pair, 30-day cooldown after a decline, requests expire after 24 h |
| **Chat** | Real-time (Socket.IO), unlocked only after acceptance. Abuse filter blocks threats and insults; scam phrases (OTP, passwords, money) show a warning |
| **AI icebreakers** | Gemini API (if `GEMINI_API_KEY` is set) or built-in templates. Only interests and goals are sent to the AI, never names or location |
| **Interest groups nearby** | "5 people into AI are near you right now" when several people share an interest |
| **Collab board** | Post "Looking for a React developer" to people nearby. Posts expire after 6 hours. *I'm interested* sends a connection request |
| **Safety** | Block, report (3 reports hide an account for review), Invisible mode, Women-only discovery, verified-only discovery, SOS to a trusted contact plus a call-112 button |
| **Privacy** | Raw GPS is never stored. Locations are snapped to a ~55 m grid, only distance bands are shown, the radar uses randomised directions, results are cached for 2 s to stop trilateration, and location data is deleted 15 minutes after the last update |
| **Demo mode** | Fictional people who wait, walk, ride your bus or pass by. They accept requests, reply in chat and send you a request |

---

## How it works

```
Phone / browser (web app)
   │  REST + Socket.IO
   ▼
Node.js server (Express)
   ├── Location service ── speed → mode → radius, grid snapping, same-route check
   ├── Discovery ───────── nearby query + visibility rules (blocks, women-only, invisible)
   ├── AI matching ─────── Sentence-Transformers embeddings (transformers.js) + tags + goals
   ├── Requests & chat ─── consent rules, limits, moderation, real-time delivery
   ├── Icebreakers ─────── Gemini API (or templates)
   └── SQLite database ─── users, requests, connections, messages, reports, posts
```

User flow: **Travel Mode on → GPS speed sets the radius → find people nearby → AI scores and ranks them → send request → accept or decline → chat unlocks**.

### Project structure

```
server/src/
  index.js        server start-up (API, web app, Socket.IO, cleanup jobs)
  config.js       all limits and thresholds in one place
  db.js           SQLite schema
  geo.js          distance, grid snapping, movement-mode detection, same-route check
  matching.js     AI compatibility score
  icebreakers.js  Gemini / template conversation starters
  services.js     profiles, Travel Mode, discovery, requests, chat, safety, collab posts
  api.js          REST routes
  realtime.js     Socket.IO events
  demo.js         demo people and movement simulator
server/test/smoke.js   end-to-end tests
web/                   mobile-first web app (index.html, styles.css, app.js)
```

### API overview

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` | Accounts |
| GET/PUT/DELETE | `/api/me` | Profile and settings, delete account |
| POST | `/api/me/verify/start`, `/api/me/verify/confirm` | College or company email verification |
| POST | `/api/travel` | Travel Mode on/off (`{ on, durationMin }`) |
| POST | `/api/location` | Send a GPS fix (`{ lat, lng, speed?, heading?, accuracy? }`) |
| GET | `/api/nearby` | People nearby, with match scores |
| GET/POST | `/api/requests` | List or send requests |
| POST | `/api/requests/:id/accept`, `/api/requests/:id/decline` | Respond |
| DELETE | `/api/requests/:id` | Withdraw |
| GET | `/api/connections`, `/api/connections/:id/messages`, `/api/connections/:id/icebreakers` | Chats |
| POST | `/api/block`, `/api/report`, `/api/sos` | Safety |
| GET/POST/DELETE | `/api/posts` | Collab board |
| POST | `/api/demo/populate`, `/api/demo/reset` | Demo tools |

---

## Production roadmap

This hackathon build runs on one machine. To deploy it for real users:

- **Mobile app:** wrap the web app in Flutter or Capacitor, using background location while Travel Mode is on.
- **Database:** PostgreSQL + PostGIS (`ST_DWithin` on a geography column) in place of SQLite.
- **Auth and notifications:** Firebase Authentication (Google or phone sign-in) and Firebase Cloud Messaging for push when the app is closed.
- **Verification:** send the code by email (for example with SendGrid), and add LinkedIn sign-in.
- **SOS:** send an SMS with a live-location link through an SMS gateway.
- **Chat:** end-to-end encryption, plus an AI moderation model in place of the keyword filter.
- **Matching service:** move embeddings to a Python + Sentence-Transformers service, with a vector index (pgvector) for large cities.
