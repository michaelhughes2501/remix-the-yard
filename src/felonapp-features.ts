// Features folded in from felonapp (an older copy that also called itself The
// Yard), rewritten for this app's Express + Postgres stack:
//  - Court dates: every court appearance a member has coming up, optionally
//    tied to one of their own legal cases (extends the Case Tracker).
//  - Cellies: members who connected with each other both ways. felonapp's
//    "respect" was the same one-way toggle as The Yard's Connect, so respect
//    given and received are read from the connections table.
// felonapp's sentence calculator is not ported: The Yard already has a
// sentence estimator on the Resources screen.
// Table: migrations/006_felonapp_features.sql. Every route checks the member.
import crypto from "crypto";
import type { Express, RequestHandler } from "express";
import type { Db } from "./db.ts";

type Deps = {
  db: Db;
  requireAuth: RequestHandler;
  blockedIds: (userId: string) => Promise<Set<string>>;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const COURT_DATE_STATUSES = ["scheduled", "attended", "continued", "cancelled", "missed"] as const;

const text = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/** A real calendar day in YYYY-MM-DD form (rejects 2026-02-31). */
export function isCalendarDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** Whole days from `today` to `date` (both YYYY-MM-DD); negative when it has passed. */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

type CourtDateFields = {
  legal_case_id: string | null;
  title: string;
  date: string;
  time: string | null;
  court_name: string;
  case_number: string | null;
  courtroom: string | null;
  notes: string | null;
  status: string;
};

/** Validates a court date body. With `partial`, missing fields keep `current`. */
export function parseCourtDate(body: any, current?: CourtDateFields): { value: CourtDateFields } | { error: string } {
  const b = body || {};
  const has = (k: string) => current === undefined || Object.prototype.hasOwnProperty.call(b, k);
  const pick = <T>(k: keyof CourtDateFields, parsed: T): T => (has(k) ? parsed : (current![k] as unknown as T));

  const title = pick("title", text(b.title, 200));
  if (!title) return { error: "Give the court date a title (for example, Arraignment)." };
  const court_name = pick("court_name", text(b.court_name, 200));
  if (!court_name) return { error: "Name the court." };
  const date = pick("date", b.date);
  if (!isCalendarDate(date)) return { error: "Date must be a real day in YYYY-MM-DD form." };
  const rawTime = pick("time", b.time === "" ? null : b.time ?? null);
  if (rawTime !== null && (typeof rawTime !== "string" || !TIME_RE.test(rawTime))) {
    return { error: "Time must be HH:MM (24-hour)." };
  }
  const status = pick("status", b.status ?? "scheduled");
  if (!(COURT_DATE_STATUSES as readonly string[]).includes(status)) return { error: "Unknown status." };
  const caseId = pick("legal_case_id", b.legal_case_id === "" ? null : b.legal_case_id ?? null);
  if (caseId !== null && typeof caseId !== "string") return { error: "Unknown case." };

  return {
    value: {
      legal_case_id: caseId,
      title,
      date,
      time: rawTime,
      court_name,
      case_number: pick("case_number", text(b.case_number, 100)),
      courtroom: pick("courtroom", text(b.courtroom, 100)),
      notes: pick("notes", text(b.notes, 2000)),
      status,
    },
  };
}

const todayUtc = () => new Date().toISOString().slice(0, 10);

export function registerFelonappFeatures(app: Express, deps: Deps) {
  const { db, requireAuth, blockedIds } = deps;

  // ---- Court dates (owner only) ----
  const ownCase = async (userId: string, caseId: string) =>
    !!(await db.get("SELECT 1 FROM legal_cases WHERE id = ? AND user_id = ?", [caseId, userId]));

  const withCountdown = (row: any, today: string) => ({ ...row, days_until: daysUntil(row.date, today) });

  app.get("/api/court-dates", requireAuth, async (req: any, res) => {
    const caseId = typeof req.query.legal_case_id === "string" ? req.query.legal_case_id : null;
    const rows = caseId
      ? await db.all("SELECT * FROM court_dates WHERE user_id = ? AND legal_case_id = ? ORDER BY date, time NULLS FIRST, created_at", [req.userId, caseId])
      : await db.all("SELECT * FROM court_dates WHERE user_id = ? ORDER BY date, time NULLS FIRST, created_at", [req.userId]);
    const today = todayUtc();
    res.json(rows.map((r) => withCountdown(r, today)));
  });

  app.post("/api/court-dates", requireAuth, async (req: any, res) => {
    const parsed = parseCourtDate(req.body);
    if ("error" in parsed) return res.status(400).json({ error: parsed.error });
    const v = parsed.value;
    if (v.legal_case_id && !(await ownCase(req.userId, v.legal_case_id))) return res.status(404).json({ error: "Case not found." });
    const id = crypto.randomUUID();
    await db.run(
      `INSERT INTO court_dates (id, user_id, legal_case_id, title, date, time, court_name, case_number, courtroom, notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, req.userId, v.legal_case_id, v.title, v.date, v.time, v.court_name, v.case_number, v.courtroom, v.notes, v.status],
    );
    const row = await db.get("SELECT * FROM court_dates WHERE id = ?", [id]);
    res.status(201).json(withCountdown(row, todayUtc()));
  });

  app.put("/api/court-dates/:id", requireAuth, async (req: any, res) => {
    const current = (await db.get("SELECT * FROM court_dates WHERE id = ? AND user_id = ?", [req.params.id, req.userId])) as any;
    if (!current) return res.status(404).json({ error: "Court date not found." });
    const parsed = parseCourtDate(req.body, current);
    if ("error" in parsed) return res.status(400).json({ error: parsed.error });
    const v = parsed.value;
    if (v.legal_case_id && v.legal_case_id !== current.legal_case_id && !(await ownCase(req.userId, v.legal_case_id))) {
      return res.status(404).json({ error: "Case not found." });
    }
    await db.run(
      `UPDATE court_dates SET legal_case_id = ?, title = ?, date = ?, time = ?, court_name = ?, case_number = ?, courtroom = ?, notes = ?, status = ?, updated_at = now()
       WHERE id = ? AND user_id = ?`,
      [v.legal_case_id, v.title, v.date, v.time, v.court_name, v.case_number, v.courtroom, v.notes, v.status, req.params.id, req.userId],
    );
    const row = await db.get("SELECT * FROM court_dates WHERE id = ?", [req.params.id]);
    res.json(withCountdown(row, todayUtc()));
  });

  app.delete("/api/court-dates/:id", requireAuth, async (req: any, res) => {
    const r = await db.run("DELETE FROM court_dates WHERE id = ? AND user_id = ?", [req.params.id, req.userId]);
    if (!r.changes) return res.status(404).json({ error: "Court date not found." });
    res.json({ success: true });
  });

  // ---- Cellies: mutual connections, plus respect given and received ----
  app.get("/api/cellies", requireAuth, async (req: any, res) => {
    const blocked = await blockedIds(req.userId);
    const given = (await db.all("SELECT receiver_id AS id FROM connections WHERE requester_id = ?", [req.userId])) as { id: string }[];
    const received = (await db.all("SELECT requester_id AS id FROM connections WHERE receiver_id = ?", [req.userId])) as { id: string }[];
    const givenIds = new Set(given.map((r) => r.id).filter((id) => !blocked.has(id)));
    const receivedIds = received.map((r) => r.id).filter((id) => !blocked.has(id));
    const mutual = receivedIds.filter((id) => givenIds.has(id));
    let cellies: any[] = [];
    if (mutual.length) {
      const rows = (await db.all(
        `SELECT id, username AS name, avatar_url, bio, location, hide_location, is_mentor, is_suspended
           FROM users WHERE id IN (${mutual.map(() => "?").join(", ")}) ORDER BY username`,
        mutual,
      )) as any[];
      cellies = rows
        .filter((u) => u.is_suspended !== 1)
        .map((u) => ({
          id: u.id,
          name: u.name,
          avatar_url: u.avatar_url,
          bio: u.bio,
          location: u.hide_location ? "Hidden" : u.location,
          is_mentor: u.is_mentor === 1,
        }));
    }
    res.json({ cellies, respectGiven: givenIds.size, respectReceived: receivedIds.length });
  });
}
