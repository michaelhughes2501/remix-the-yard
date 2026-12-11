// Routes for the tools carried over from Google AI Connect (the older copy of
// The Yard): daily mood check-ins, parole check-ins, test (UA) logs, public
// meetups, Safe Walk and achievements. Tables: migrations/005_ai_connect_tools.sql.
import crypto from "crypto";
import type { Express, RequestHandler } from "express";
import type { Db } from "./db.ts";

type Deps = {
  db: Db;
  requireAuth: RequestHandler;
  requireAgreements: RequestHandler;
  isModerator: (userId: string) => Promise<boolean>;
  isBlockedBetween: (a: string, b: string) => Promise<boolean>;
  blockedIds: (userId: string) => Promise<Set<string>>;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MOOD_LABELS = ["", "Struggling", "Uneasy", "Steady", "Hopeful", "Thriving"];

const text = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const isDate = (v: unknown): v is string => typeof v === "string" && DATE_RE.test(v);
const todayUtc = () => new Date().toISOString().slice(0, 10);

function strings(v: unknown, maxItems: number, maxLen: number): string[] {
  return Array.isArray(v) ? v.filter((s) => typeof s === "string").slice(0, maxItems).map((s) => s.slice(0, maxLen)) : [];
}

function goals(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).flatMap((g: any) =>
    g && typeof g.text === "string" ? [{ id: String(g.id ?? crypto.randomUUID()).slice(0, 60), text: g.text.slice(0, 200), completed: g.completed === true }] : [],
  );
}

/** Current and longest run of consecutive check-in days, counting today or yesterday as current. */
export function streaks(dates: string[], today: string) {
  const days = [...new Set(dates)].sort();
  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of days) {
    const t = Date.parse(`${d}T00:00:00Z`) / 86_400_000;
    run = prev !== null && t - prev === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = t;
  }
  const set = new Set(days);
  const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let cursor = set.has(today) ? today : dayBefore(today);
  let current = 0;
  while (set.has(cursor)) {
    current++;
    cursor = dayBefore(cursor);
  }
  return { currentStreak: current, longestStreak: longest };
}

const REFLECTION_PROMPTS = [
  { id: "control", category: "Growth Mindset", question: "What was one situation today where you controlled your reaction instead of letting the moment control you?" },
  { id: "victory", category: "Daily Wins", question: "What was a win today that nobody else saw, but made you proud of how far you've come?" },
  { id: "anchor", category: "Emotional Well-being", question: "When things felt heavy or uncertain today, what thought or action helped bring you back to steady ground?" },
  { id: "gratitude", category: "Gratitude & Perspective", question: "Name someone who showed you respect or kindness recently. How can you pay that energy forward?" },
  { id: "reentry", category: "Navigating The Free World", question: "What part of adapting to life on the outside felt a little more familiar or easier today than it did last month?" },
  { id: "boundaries", category: "Protection & Habits", question: "What is one boundary you protected today to keep your peace, your freedom, or your goals safe?" },
];

const MEETUP_CATEGORIES = ["coffee_fellowship", "yard_workout", "sober_social", "reentry_circle", "career_mixer", "safe_date"];
const CHECKIN_TYPES = ["in_person", "phone", "home_visit", "kiosk", "court"];
const CHECKIN_STATUSES = ["scheduled", "completed", "rescheduled", "missed"];
const UA_STATUSES = ["no_test_required", "scheduled", "completed_clean", "prescription_verified", "contested"];

export function registerReentryTools(app: Express, deps: Deps) {
  const { db, requireAuth, requireAgreements, isModerator, isBlockedBetween, blockedIds } = deps;

  const notify = (userId: string, type: string, content: string, link: string) =>
    db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), userId, type, content, link]);

  const moderatorIds = async (): Promise<string[]> =>
    ((await db.all("SELECT id FROM users WHERE role IN ('moderator', 'admin', 'super_admin') OR is_admin = 1")) as { id: string }[]).map((r) => r.id);

  const username = async (userId: string) => ((await db.get("SELECT username FROM users WHERE id = ?", [userId])) as any)?.username || "A member";

  // ---------- Daily check-ins (private to the member) ----------
  app.get("/api/checkins", requireAuth, async (req: any, res) => {
    const today = isDate(req.query.today) ? req.query.today : todayUtc();
    const checkins = (await db.all("SELECT * FROM daily_checkins WHERE user_id = ? ORDER BY date DESC", [req.userId])) as any[];
    const { currentStreak, longestStreak } = streaks(checkins.map((c) => c.date), today);
    const moodDistribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const emotionCounts: Record<string, number> = {};
    let moodSum = 0;
    let goalSum = 0;
    for (const c of checkins) {
      moodDistribution[c.mood_score] = (moodDistribution[c.mood_score] || 0) + 1;
      moodSum += c.mood_score;
      goalSum += c.goal_progress || 0;
      for (const e of c.emotions || []) emotionCounts[e] = (emotionCounts[e] || 0) + 1;
    }
    const n = checkins.length;
    res.json({
      checkins,
      stats: {
        currentStreak,
        longestStreak,
        totalCheckins: n,
        averageMood: n ? Number((moodSum / n).toFixed(1)) : 0,
        checkedInToday: checkins.some((c) => c.date === today),
        moodDistribution,
        topEmotions: Object.entries(emotionCounts).map(([emotion, count]) => ({ emotion, count })).sort((a, b) => b.count - a.count).slice(0, 8),
        averageGoalProgress: n ? Math.round(goalSum / n) : 0,
      },
    });
  });

  app.get("/api/checkins/today", requireAuth, async (req: any, res) => {
    const date = isDate(req.query.date) ? req.query.date : todayUtc();
    const checkin = await db.get("SELECT * FROM daily_checkins WHERE user_id = ? AND date = ?", [req.userId, date]);
    res.json({ checkedIn: !!checkin, checkin: checkin || null });
  });

  app.get("/api/checkins/reflection-prompts", requireAuth, (_req, res) => {
    res.json({ prompts: REFLECTION_PROMPTS });
  });

  // One check-in per day: posting again the same day updates it.
  app.post("/api/checkins", requireAuth, async (req: any, res) => {
    const b = req.body || {};
    const mood = Number(b.mood_score);
    if (!Number.isInteger(mood) || mood < 1 || mood > 5) return res.status(400).json({ error: "Pick a mood from 1 to 5." });
    if (b.date !== undefined && !isDate(b.date)) return res.status(400).json({ error: "Date must look like 2026-12-31." });
    const date = b.date || todayUtc();
    const progress = Number.isFinite(Number(b.goal_progress)) ? Math.min(100, Math.max(0, Math.round(Number(b.goal_progress)))) : 0;
    const values = [
      mood,
      text(b.mood_label, 40) || MOOD_LABELS[mood],
      JSON.stringify(strings(b.emotions, 20, 40)),
      progress,
      JSON.stringify(goals(b.goals_data)),
      text(b.daily_challenges, 2000),
      text(b.daily_wins, 2000),
      text(b.gratitude, 2000),
      text(b.notes, 4000),
    ];
    const existing = (await db.get("SELECT id FROM daily_checkins WHERE user_id = ? AND date = ?", [req.userId, date])) as any;
    let id: string;
    if (existing) {
      id = existing.id;
      await db.run(
        "UPDATE daily_checkins SET mood_score = ?, mood_label = ?, emotions = ?::jsonb, goal_progress = ?, goals_data = ?::jsonb, daily_challenges = ?, daily_wins = ?, gratitude = ?, notes = ?, updated_at = now() WHERE id = ?",
        [...values, id],
      );
    } else {
      id = crypto.randomUUID();
      await db.run(
        "INSERT INTO daily_checkins (id, user_id, date, mood_score, mood_label, emotions, goal_progress, goals_data, daily_challenges, daily_wins, gratitude, notes) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?::jsonb, ?, ?, ?, ?)",
        [id, req.userId, date, ...values],
      );
    }
    res.json({ success: true, isNew: !existing, checkin: await db.get("SELECT * FROM daily_checkins WHERE id = ?", [id]) });
  });

  app.put("/api/checkins/:id", requireAuth, async (req: any, res) => {
    const row = (await db.get("SELECT * FROM daily_checkins WHERE id = ? AND user_id = ?", [req.params.id, req.userId])) as any;
    if (!row) return res.status(404).json({ error: "Check-in not found" });
    const b = req.body || {};
    const mood = b.mood_score === undefined ? row.mood_score : Number(b.mood_score);
    if (!Number.isInteger(mood) || mood < 1 || mood > 5) return res.status(400).json({ error: "Pick a mood from 1 to 5." });
    await db.run(
      "UPDATE daily_checkins SET mood_score = ?, mood_label = ?, emotions = ?::jsonb, goal_progress = ?, goals_data = ?::jsonb, daily_challenges = ?, daily_wins = ?, gratitude = ?, notes = ?, updated_at = now() WHERE id = ? AND user_id = ?",
      [
        mood,
        text(b.mood_label, 40) || (b.mood_score === undefined ? row.mood_label : MOOD_LABELS[mood]),
        JSON.stringify(b.emotions === undefined ? row.emotions : strings(b.emotions, 20, 40)),
        b.goal_progress === undefined ? row.goal_progress : Math.min(100, Math.max(0, Math.round(Number(b.goal_progress) || 0))),
        JSON.stringify(b.goals_data === undefined ? row.goals_data : goals(b.goals_data)),
        b.daily_challenges === undefined ? row.daily_challenges : text(b.daily_challenges, 2000),
        b.daily_wins === undefined ? row.daily_wins : text(b.daily_wins, 2000),
        b.gratitude === undefined ? row.gratitude : text(b.gratitude, 2000),
        b.notes === undefined ? row.notes : text(b.notes, 4000),
        row.id,
        req.userId,
      ],
    );
    res.json({ success: true, checkin: await db.get("SELECT * FROM daily_checkins WHERE id = ?", [row.id]) });
  });

  app.delete("/api/checkins/:id", requireAuth, async (req: any, res) => {
    const r = await db.run("DELETE FROM daily_checkins WHERE id = ? AND user_id = ?", [req.params.id, req.userId]);
    if (!r.changes) return res.status(404).json({ error: "Check-in not found" });
    res.json({ success: true });
  });

  // ---------- Parole check-ins (private) ----------
  app.get("/api/parole-checkins", requireAuth, async (req: any, res) => {
    res.json(await db.all("SELECT * FROM parole_checkins WHERE user_id = ? ORDER BY checkin_date ASC, checkin_time ASC", [req.userId]));
  });

  app.post("/api/parole-checkins", requireAuth, async (req: any, res) => {
    const b = req.body || {};
    const location = text(b.location, 300);
    if (!isDate(b.checkin_date) || !location) return res.status(400).json({ error: "Check-in date and location are required." });
    const time = b.checkin_time === undefined || b.checkin_time === "" ? "09:00" : b.checkin_time;
    if (!TIME_RE.test(time)) return res.status(400).json({ error: "Time must look like 09:30." });
    const type = b.checkin_type || "in_person";
    const status = b.status || "scheduled";
    if (!CHECKIN_TYPES.includes(type) || !CHECKIN_STATUSES.includes(status)) return res.status(400).json({ error: "Unknown check-in type or status." });
    // An officer can only be one of the member's own.
    const officer = b.officer_id ? ((await db.get("SELECT id, name FROM parole_officers WHERE id = ? AND user_id = ?", [b.officer_id, req.userId])) as any) : null;
    const id = crypto.randomUUID();
    await db.run(
      "INSERT INTO parole_checkins (id, user_id, officer_id, officer_name, checkin_date, checkin_time, location, checkin_type, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, req.userId, officer?.id || null, officer?.name || text(b.officer_name, 120) || "Assigned officer", b.checkin_date, time, location, type, status, text(b.notes, 2000)],
    );
    res.json({ success: true, checkin: await db.get("SELECT * FROM parole_checkins WHERE id = ?", [id]) });
  });

  app.put("/api/parole-checkins/:id/status", requireAuth, async (req: any, res) => {
    const { status, notes } = req.body || {};
    if (!CHECKIN_STATUSES.includes(status)) return res.status(400).json({ error: "Unknown status." });
    const r = await db.run("UPDATE parole_checkins SET status = ?, notes = COALESCE(?, notes) WHERE id = ? AND user_id = ?", [status, notes === undefined ? null : text(notes, 2000), req.params.id, req.userId]);
    if (!r.changes) return res.status(404).json({ error: "Check-in not found" });
    res.json({ success: true });
  });

  app.delete("/api/parole-checkins/:id", requireAuth, async (req: any, res) => {
    await db.run("DELETE FROM parole_checkins WHERE id = ? AND user_id = ?", [req.params.id, req.userId]);
    res.json({ success: true });
  });

  // ---------- Test (UA) call-in log (private) ----------
  app.get("/api/ua-logs", requireAuth, async (req: any, res) => {
    res.json(await db.all("SELECT * FROM ua_test_logs WHERE user_id = ? ORDER BY call_date DESC, created_at DESC", [req.userId]));
  });

  app.post("/api/ua-logs", requireAuth, async (req: any, res) => {
    const b = req.body || {};
    const color = text(b.color_assigned, 40);
    if (!isDate(b.call_date) || !color) return res.status(400).json({ error: "Call date and assigned color are required." });
    const called = b.was_called === true || b.was_called === 1;
    const status = b.status || (called ? "scheduled" : "no_test_required");
    if (!UA_STATUSES.includes(status)) return res.status(400).json({ error: "Unknown status." });
    const id = crypto.randomUUID();
    await db.run(
      "INSERT INTO ua_test_logs (id, user_id, call_date, color_assigned, was_called, test_location, testing_window, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, req.userId, b.call_date, color, called ? 1 : 0, text(b.test_location, 300), text(b.testing_window, 80) || "7:00 AM - 6:00 PM", status, text(b.notes, 2000)],
    );
    res.json({ success: true, log: await db.get("SELECT * FROM ua_test_logs WHERE id = ?", [id]) });
  });

  app.put("/api/ua-logs/:id", requireAuth, async (req: any, res) => {
    const { status, notes } = req.body || {};
    if (!UA_STATUSES.includes(status)) return res.status(400).json({ error: "Unknown status." });
    const r = await db.run("UPDATE ua_test_logs SET status = ?, notes = COALESCE(?, notes) WHERE id = ? AND user_id = ?", [status, notes === undefined ? null : text(notes, 2000), req.params.id, req.userId]);
    if (!r.changes) return res.status(404).json({ error: "Log not found" });
    res.json({ success: true });
  });

  app.delete("/api/ua-logs/:id", requireAuth, async (req: any, res) => {
    await db.run("DELETE FROM ua_test_logs WHERE id = ? AND user_id = ?", [req.params.id, req.userId]);
    res.json({ success: true });
  });

  // ---------- Public meetups ----------
  // Upcoming meetups, without any made by or attended only by members on either side of a block.
  app.get("/api/yard-meetups", requireAuth, async (req: any, res) => {
    const blocked = await blockedIds(req.userId);
    const meetups = (await db.all(
      `SELECT m.*, u.username AS creator_name FROM yard_meetups m JOIN users u ON u.id = m.creator_id
       WHERE m.meetup_date >= ? ORDER BY m.meetup_date ASC, m.meetup_time ASC LIMIT 200`,
      [new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)],
    )) as any[];
    const visible = meetups.filter((m) => !blocked.has(m.creator_id));
    const rsvps = visible.length
      ? ((await db.all(
          `SELECT r.meetup_id, r.user_id, u.username FROM yard_meetup_rsvps r JOIN users u ON u.id = r.user_id
           WHERE r.meetup_id IN (${visible.map(() => "?").join(", ")}) ORDER BY r.created_at`,
          visible.map((m) => m.id),
        )) as any[])
      : [];
    res.json(visible.map((m) => {
      const all = rsvps.filter((r) => r.meetup_id === m.id);
      return {
        ...m,
        attendee_count: all.length,
        is_rsvped: all.some((r) => r.user_id === req.userId),
        is_mine: m.creator_id === req.userId,
        attendees: all.filter((r) => !blocked.has(r.user_id)).map((r) => ({ user_id: r.user_id, username: r.username })),
      };
    }));
  });

  app.post("/api/yard-meetups", requireAuth, requireAgreements, async (req: any, res) => {
    const b = req.body || {};
    const title = text(b.title, 120);
    const locationName = text(b.location_name, 160);
    const city = text(b.city, 80);
    const state = text(b.state, 40);
    if (!title || !locationName || !city || !state || !isDate(b.meetup_date) || typeof b.meetup_time !== "string" || !TIME_RE.test(b.meetup_time)) {
      return res.status(400).json({ error: "Please fill in the title, place, city, state, date and time." });
    }
    if (b.meetup_date < todayUtc()) return res.status(400).json({ error: "Pick a date from today on." });
    const category = MEETUP_CATEGORIES.includes(b.category) ? b.category : "coffee_fellowship";
    const max = Math.min(100, Math.max(2, Math.round(Number(b.max_attendees) || 15)));
    const id = crypto.randomUUID();
    await db.run(
      `INSERT INTO yard_meetups (id, creator_id, title, category, description, location_name, address, city, state, meetup_date, meetup_time, max_attendees, safety_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.userId, title, category, text(b.description, 2000) || "", locationName, text(b.address, 200) || locationName, city, state, b.meetup_date, b.meetup_time, max, text(b.safety_notes, 500)],
    );
    await db.run("INSERT INTO yard_meetup_rsvps (meetup_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", [id, req.userId]);
    res.json({ success: true, id });
  });

  // Toggles the member's RSVP.
  app.post("/api/yard-meetups/:id/rsvp", requireAuth, requireAgreements, async (req: any, res) => {
    const m = (await db.get("SELECT id, creator_id, max_attendees FROM yard_meetups WHERE id = ?", [req.params.id])) as any;
    if (!m || (await isBlockedBetween(req.userId, m.creator_id))) return res.status(404).json({ error: "Meetup not found" });
    const removed = await db.run("DELETE FROM yard_meetup_rsvps WHERE meetup_id = ? AND user_id = ?", [m.id, req.userId]);
    if (removed.changes) return res.json({ success: true, status: "cancelled" });
    const { n } = (await db.get("SELECT COUNT(*) AS n FROM yard_meetup_rsvps WHERE meetup_id = ?", [m.id])) as any;
    if (n >= m.max_attendees) return res.status(409).json({ error: "This meetup is full." });
    await db.run("INSERT INTO yard_meetup_rsvps (meetup_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", [m.id, req.userId]);
    if (m.creator_id !== req.userId) await notify(m.creator_id, "meetup_rsvp", `${await username(req.userId)} is coming to your meetup.`, "meetups");
    res.json({ success: true, status: "rsvped" });
  });

  // The creator or a moderator can remove a meetup.
  app.delete("/api/yard-meetups/:id", requireAuth, async (req: any, res) => {
    const m = (await db.get("SELECT creator_id FROM yard_meetups WHERE id = ?", [req.params.id])) as any;
    if (!m) return res.status(404).json({ error: "Meetup not found" });
    if (m.creator_id !== req.userId && !(await isModerator(req.userId))) return res.status(403).json({ error: "Only the person who made this meetup can remove it." });
    await db.run("DELETE FROM yard_meetups WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  });

  // ---------- Safe Walk ----------
  // A member shares their trip and location with one trusted member (or the moderators)
  // until they arrive. Only the walker, that contact, and moderators for walks sent to
  // them or raised as alerts can see it.
  const canSee = async (s: any, userId: string) =>
    s.user_id === userId || (s.contact_id && s.contact_id === userId) || ((s.contact_type === "moderator" || s.status === "alert") && (await isModerator(userId)));

  const ownWalk = (id: string, userId: string) => db.get("SELECT * FROM safe_walk_sessions WHERE id = ? AND user_id = ?", [id, userId]) as Promise<any>;

  const coord = (v: unknown, limit: number) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= limit ? v : null);

  const tellContact = async (s: any, type: string, content: string) => {
    if (s.contact_type === "moderator") {
      for (const id of await moderatorIds()) if (id !== s.user_id) await notify(id, type, content, "safe-walk");
    } else if (s.contact_id) {
      await notify(s.contact_id, type, content, "safe-walk");
    }
  };

  // The member's connections they could pick as a trusted contact.
  app.get("/api/safe-walk/contacts", requireAuth, async (req: any, res) => {
    const blocked = await blockedIds(req.userId);
    const rows = (await db.all(
      "SELECT u.id, u.username AS name FROM connections c JOIN users u ON u.id = c.receiver_id WHERE c.requester_id = ? ORDER BY u.username",
      [req.userId],
    )) as any[];
    res.json(rows.filter((r) => !blocked.has(r.id)));
  });

  app.get("/api/safe-walk/current", requireAuth, async (req: any, res) => {
    res.json((await db.get("SELECT * FROM safe_walk_sessions WHERE user_id = ? AND status IN ('active', 'alert') ORDER BY started_at DESC LIMIT 1", [req.userId])) || null);
  });

  app.post("/api/safe-walk/start", requireAuth, requireAgreements, async (req: any, res) => {
    const b = req.body || {};
    const destination = text(b.destination, 200);
    const eta = b.eta_minutes === undefined || b.eta_minutes === "" ? 30 : Math.round(Number(b.eta_minutes));
    if (!destination) return res.status(400).json({ error: "Where are you headed?" });
    if (!Number.isFinite(eta) || eta < 1 || eta > 720) return res.status(400).json({ error: "Expected time must be between 1 minute and 12 hours." });
    let contactType: "member" | "moderator" = "moderator";
    let contactId: string | null = null;
    let contactName = "The Yard moderators";
    if (b.contact_id) {
      if (b.contact_id === req.userId) return res.status(400).json({ error: "Pick someone other than yourself." });
      const contact = (await db.get("SELECT id, username FROM users WHERE id = ?", [b.contact_id])) as any;
      if (!contact || (await isBlockedBetween(req.userId, contact.id))) return res.status(404).json({ error: "Member not found" });
      contactType = "member";
      contactId = contact.id;
      contactName = contact.username;
    }
    const lat = coord(b.lat, 90);
    const lng = coord(b.lng, 180);
    await db.run("UPDATE safe_walk_sessions SET status = 'completed', completed_at = now() WHERE user_id = ? AND status IN ('active', 'alert')", [req.userId]);
    const id = crypto.randomUUID();
    const crumbs = lat !== null && lng !== null ? [{ lat, lng, time: new Date().toISOString() }] : [];
    await db.run(
      `INSERT INTO safe_walk_sessions (id, user_id, contact_id, contact_name, contact_type, destination, eta_minutes, start_lat, start_lng, current_lat, current_lng, breadcrumbs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)`,
      [id, req.userId, contactId, contactName, contactType, destination, eta, lat, lng, lat, lng, JSON.stringify(crumbs)],
    );
    const s = await ownWalk(id, req.userId);
    await tellContact(s, "safe_walk_start", `${await username(req.userId)} started a Safe Walk to ${destination} (about ${eta} min) and picked you to check on them.`);
    res.json({ success: true, session: s });
  });

  app.put("/api/safe-walk/:id/location", requireAuth, async (req: any, res) => {
    const s = await ownWalk(req.params.id, req.userId);
    if (!s || !["active", "alert"].includes(s.status)) return res.status(404).json({ error: "No active walk" });
    const lat = coord(req.body?.lat, 90);
    const lng = coord(req.body?.lng, 180);
    if (lat === null || lng === null) return res.status(400).json({ error: "Location missing" });
    const crumbs = [...(Array.isArray(s.breadcrumbs) ? s.breadcrumbs : []), { lat, lng, time: new Date().toISOString() }].slice(-100);
    await db.run("UPDATE safe_walk_sessions SET current_lat = ?, current_lng = ?, breadcrumbs = ?::jsonb, updated_at = now() WHERE id = ?", [lat, lng, JSON.stringify(crumbs), s.id]);
    res.json({ success: true });
  });

  app.put("/api/safe-walk/:id/arrive", requireAuth, async (req: any, res) => {
    const s = await ownWalk(req.params.id, req.userId);
    if (!s) return res.status(404).json({ error: "Walk not found" });
    await db.run("UPDATE safe_walk_sessions SET status = 'arrived', completed_at = now(), updated_at = now() WHERE id = ?", [s.id]);
    await tellContact(s, "safe_walk_arrived", `${await username(req.userId)} arrived safely at ${s.destination}.`);
    res.json({ success: true });
  });

  app.post("/api/safe-walk/:id/alert", requireAuth, async (req: any, res) => {
    const s = await ownWalk(req.params.id, req.userId);
    if (!s) return res.status(404).json({ error: "Walk not found" });
    const lat = coord(req.body?.lat, 90);
    const lng = coord(req.body?.lng, 180);
    await db.run(
      "UPDATE safe_walk_sessions SET status = 'alert', alert_notes = ?, current_lat = COALESCE(?, current_lat), current_lng = COALESCE(?, current_lng), updated_at = now() WHERE id = ?",
      [text(req.body?.alert_notes, 500) || "Asked for help during a Safe Walk", lat, lng, s.id],
    );
    const msg = `${await username(req.userId)} asked for help on the way to ${s.destination}. Open Safe Walk to see where they are. If they're in danger, call 911.`;
    const notified = new Set<string>();
    for (const id of await moderatorIds()) if (id !== s.user_id) { await notify(id, "emergency_safe_walk", msg, "safe-walk"); notified.add(id); }
    if (s.contact_id && !notified.has(s.contact_id)) await notify(s.contact_id, "emergency_safe_walk", msg, "safe-walk");
    res.json({ success: true });
  });

  app.put("/api/safe-walk/:id/extend", requireAuth, async (req: any, res) => {
    const s = await ownWalk(req.params.id, req.userId);
    if (!s) return res.status(404).json({ error: "Walk not found" });
    const add = Math.min(120, Math.max(1, Math.round(Number(req.body?.minutes) || 15)));
    const eta = Math.min(720, s.eta_minutes + add);
    await db.run("UPDATE safe_walk_sessions SET eta_minutes = ?, updated_at = now() WHERE id = ?", [eta, s.id]);
    res.json({ success: true, newEta: eta });
  });

  app.put("/api/safe-walk/:id/cancel", requireAuth, async (req: any, res) => {
    const s = await ownWalk(req.params.id, req.userId);
    if (!s) return res.status(404).json({ error: "Walk not found" });
    await db.run("UPDATE safe_walk_sessions SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = ?", [s.id]);
    res.json({ success: true });
  });

  // Walks this member is watching over.
  app.get("/api/safe-walk/monitoring", requireAuth, async (req: any, res) => {
    const mod = await isModerator(req.userId);
    const rows = (await db.all(
      `SELECT s.*, u.username AS user_name FROM safe_walk_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.status IN ('active', 'alert') AND s.user_id <> ?
         AND (s.contact_id = ? OR (? AND (s.contact_type = 'moderator' OR s.status = 'alert')))
       ORDER BY s.started_at DESC`,
      [req.userId, req.userId, mod],
    )) as any[];
    res.json(rows);
  });

  app.get("/api/safe-walk/history", requireAuth, async (req: any, res) => {
    res.json(await db.all("SELECT * FROM safe_walk_sessions WHERE user_id = ? AND status IN ('completed', 'arrived') ORDER BY started_at DESC LIMIT 20", [req.userId]));
  });

  app.get("/api/safe-walk/:id", requireAuth, async (req: any, res) => {
    const s = (await db.get("SELECT s.*, u.username AS user_name FROM safe_walk_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?", [req.params.id])) as any;
    if (!s || !(await canSee(s, req.userId))) return res.status(404).json({ error: "Walk not found" });
    res.json(s);
  });

  // ---------- Achievements (the member's own) ----------
  app.get("/api/users/achievements", requireAuth, async (req: any, res) => {
    const id = req.userId;
    const count = async (sql: string, params: unknown[] = [id]) => Number(((await db.get(sql, params)) as any)?.n || 0);
    const user = (await db.get("SELECT is_mentor, created_at FROM users WHERE id = ?", [id])) as any;
    const stats = {
      is_mentor: user?.is_mentor === 1,
      active_mentorships: await count("SELECT COUNT(*) AS n FROM mentorships WHERE mentor_id = ? AND status = 'active'"),
      completed_mentorships: await count("SELECT COUNT(*) AS n FROM mentorships WHERE mentor_id = ? AND status = 'completed'"),
      threads_created: await count("SELECT COUNT(*) AS n FROM threads WHERE author_id = ?"),
      replies_posted: await count("SELECT COUNT(*) AS n FROM replies WHERE author_id = ?"),
      jobs_posted: await count("SELECT COUNT(*) AS n FROM jobs WHERE posted_by = ?"),
      housing_posted: await count("SELECT COUNT(*) AS n FROM housing WHERE posted_by = ?"),
      resources_found: 0,
      safe_walks_completed: await count("SELECT COUNT(*) AS n FROM safe_walk_sessions WHERE user_id = ? AND status = 'arrived'"),
      safe_walks_monitored: await count("SELECT COUNT(*) AS n FROM safe_walk_sessions WHERE contact_id = ?"),
      documents_vaulted: await count("SELECT COUNT(*) AS n FROM documents WHERE user_id = ?"),
      cases_tracked: await count("SELECT COUNT(*) AS n FROM legal_cases WHERE user_id = ?"),
      checkins: await count("SELECT COUNT(*) AS n FROM daily_checkins WHERE user_id = ?"),
      total_badges_unlocked: 0,
      total_badges_available: 0,
    };
    stats.resources_found = stats.jobs_posted + stats.housing_posted;
    const badge = (b: { id: string; category: string; categoryLabel: string; name: string; description: string; icon: string; tier: string; progress: number; target: number }) => ({
      ...b,
      unlocked: b.progress >= b.target,
      progress: Math.min(b.progress, b.target),
      unlocked_at: null,
    });
    const badges = [
      badge({ id: "mentor_on", category: "mentor", categoryLabel: "Mentorship", name: "Yard Mentor", description: "Turned on mentor status to support peers in reentry.", icon: "Shield", tier: "silver", progress: stats.is_mentor ? 1 : 0, target: 1 }),
      badge({ id: "guiding_light", category: "mentor", categoryLabel: "Mentorship", name: "Guiding Light", description: "Mentoring at least one mentee right now.", icon: "Compass", tier: "gold", progress: stats.active_mentorships, target: 1 }),
      badge({ id: "reentry_champion", category: "mentor", categoryLabel: "Mentorship", name: "Reentry Champion", description: "Saw three mentorships through to the end.", icon: "Award", tier: "platinum", progress: stats.completed_mentorships, target: 3 }),
      badge({ id: "first_voice", category: "forum", categoryLabel: "Community", name: "First Voice", description: "Started your first forum discussion.", icon: "MessageSquare", tier: "bronze", progress: stats.threads_created, target: 1 }),
      badge({ id: "pillar", category: "forum", categoryLabel: "Community", name: "Community Pillar", description: "Posted 25 replies that help others.", icon: "Users", tier: "gold", progress: stats.replies_posted, target: 25 }),
      badge({ id: "opportunity_scout", category: "resource", categoryLabel: "Resources", name: "Opportunity Scout", description: "Shared a job or housing lead.", icon: "Briefcase", tier: "silver", progress: stats.resources_found, target: 1 }),
      badge({ id: "steady_steps", category: "resource", categoryLabel: "Resources", name: "Steady Steps", description: "Logged seven daily check-ins.", icon: "TrendingUp", tier: "silver", progress: stats.checkins, target: 7 }),
      badge({ id: "safe_arrival", category: "safety", categoryLabel: "Safety", name: "Safe Arrival", description: "Finished a Safe Walk.", icon: "MapPin", tier: "bronze", progress: stats.safe_walks_completed, target: 1 }),
      badge({ id: "watchful_eye", category: "safety", categoryLabel: "Safety", name: "Watchful Eye", description: "Watched over a member's Safe Walk.", icon: "Eye", tier: "silver", progress: stats.safe_walks_monitored, target: 1 }),
      badge({ id: "organized", category: "safety", categoryLabel: "Safety", name: "Paperwork in Order", description: "Saved a document in The Vault and tracked a case.", icon: "Archive", tier: "bronze", progress: Math.min(stats.documents_vaulted, stats.cases_tracked), target: 1 }),
    ];
    stats.total_badges_available = badges.length;
    stats.total_badges_unlocked = badges.filter((b) => b.unlocked).length;
    res.json({ stats, badges });
  });
}
