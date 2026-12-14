// Location maths: distance, grid snapping, distance bands, movement-mode detection, same-route check.
const cfg = require("./config");

const EARTH_R = 6371000;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(s));
}

function bearing(a, b) {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Move a point `dist` metres along `brng` degrees (used by the demo simulator).
function offset(p, dist, brng) {
  const d = dist / EARTH_R;
  const b = toRad(brng);
  const lat1 = toRad(p.lat);
  const lng1 = toRad(p.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lng2 =
    lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lng: toDeg(lng2) };
}

// Snap to a coarse grid so exact positions never reach the database or other users.
function snap(lat, lng) {
  const c = cfg.GRID_DEG;
  return { lat: Math.round(lat / c) * c, lng: Math.round(lng / c) * c };
}

// Only bands are ever shown - never an exact distance (prevents trilateration attacks).
function band(m) {
  if (m < 300) return "< 300 m";
  if (m < 650) return "~500 m";
  if (m < 1300) return "~1 km";
  return `~${Math.max(2, Math.round(m / 1000))} km`;
}

function headingDiff(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function modeForSpeed(kmh) {
  if (kmh >= cfg.SPEED_KMH.highspeed) return "highspeed";
  if (kmh >= cfg.SPEED_KMH.travelling) return "travelling";
  if (kmh >= cfg.SPEED_KMH.walking) return "walking";
  return "waiting";
}

/**
 * Keeps a short, in-memory trail of raw GPS points per user (never persisted)
 * and turns it into a smoothed speed, heading and movement mode.
 * Speed uses net displacement over the window, so GPS jitter while standing still cancels out.
 */
class Tracker {
  constructor() {
    this.trails = new Map(); // userId -> [{lat,lng,t,speed}]
    this.state = new Map(); // userId -> {mode, candidate, since, heading}
  }

  update(userId, p) {
    const t = p.t ?? Date.now();
    const trail = (this.trails.get(userId) || []).filter((q) => t - q.t <= 45000);
    trail.push({ lat: p.lat, lng: p.lng, t, speed: p.speed });
    while (trail.length > 20) trail.shift();
    this.trails.set(userId, trail);

    const first = trail[0];
    const last = trail[trail.length - 1];
    const span = (last.t - first.t) / 1000;
    const disp = span > 0 ? haversine(first, last) : 0;

    let speedMs = span >= 5 ? disp / span : 0;
    const deviceSpeeds = trail.map((q) => q.speed).filter((s) => typeof s === "number" && s >= 0);
    if (deviceSpeeds.length) {
      const sorted = [...deviceSpeeds].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      speedMs = span >= 5 ? (speedMs + median) / 2 : median;
    }
    const kmh = speedMs * 3.6;

    const st = this.state.get(userId) || { mode: null, candidate: null, since: t, heading: null };
    if (disp > 15) st.heading = bearing(first, last);
    else if (typeof p.heading === "number" && !Number.isNaN(p.heading)) st.heading = p.heading;

    const candidate = modeForSpeed(kmh);
    if (!st.mode) {
      st.mode = candidate;
    } else if (candidate !== st.mode) {
      if (st.candidate !== candidate) {
        st.candidate = candidate;
        st.since = t;
      } else if (t - st.since >= cfg.MODE_SWITCH_MS) {
        st.mode = candidate;
        st.candidate = null;
      }
    } else {
      st.candidate = null;
    }
    this.state.set(userId, st);

    return { speed: speedMs, kmh, heading: st.heading, mode: st.mode, radius: cfg.RADIUS[st.mode] };
  }

  last(userId) {
    const trail = this.trails.get(userId);
    return trail && trail.length ? trail[trail.length - 1] : null;
  }

  clear(userId) {
    this.trails.delete(userId);
    this.state.delete(userId);
  }
}

// Two people are probably on the same bus/train if they move the same way at a similar speed.
function sameRoute(a, b, distM) {
  const moving = (x) => x.mode !== "waiting" && x.speed > 1 && typeof x.heading === "number";
  if (!moving(a) || !moving(b) || distM > 1300) return false;
  const ratio = a.speed / b.speed;
  return headingDiff(a.heading, b.heading) <= 35 && ratio >= 0.6 && ratio <= 1.67;
}

module.exports = { haversine, bearing, offset, snap, band, headingDiff, modeForSpeed, Tracker, sameRoute };
