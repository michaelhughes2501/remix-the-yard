import 'dotenv/config';
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { createDb, isUniqueViolation } from "./src/db.ts";
import { neonAuthConfig, createTokenVerifier, baseUsername, type NeonAuthClaims } from "./src/neon-auth.ts";
import { createStorage, splitDataUrl } from "./src/storage.ts";
import { emailConfig, sendPasswordResetEmail } from "./src/email.ts";
import { registerReentryTools } from "./src/reentry-tools.ts";
import { registerFelonappFeatures } from "./src/felonapp-features.ts";
import { fcmConfigFromEnv, kitePushNotice, sendPushToTokens } from "./src/push-send.ts";
import crypto from "crypto";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";

// Gemini runs only on the server so GEMINI_API_KEY never ships in the browser bundle
// (same pattern The Yard adopted upstream).
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err: any = new Error("GEMINI_API_KEY is not configured.");
    err.status = 503;
    err.notConfigured = true;
    throw err;
  }
  // @google/genai 3 defaults the Gemini Developer API to "v1"; keep "v1beta", which the
  // app was built against (preview models and the googleSearch tool).
  return new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
}
// Upper bound for one Gemini call, so a slow provider can't hold a request open.
const GEMINI_TIMEOUT_MS = 20_000;
function geminiErrorStatus(err: any): { status: number; message: string } {
  if (err?.notConfigured) return { status: 503, message: "AI features are not set up on this server yet." };
  if (err?.name === "AbortError" || err?.name === "TimeoutError") {
    return { status: 504, message: "The AI service took too long to answer. Please try again." };
  }
  const status = Number(err?.status || err?.code) || 500;
  if (status === 503) return { status: 503, message: "The AI service is busy right now. Please try again in a moment." };
  if (status === 429) return { status: 429, message: "AI request limit reached. Please wait a moment and try again." };
  return { status: 502, message: "The AI service could not answer right now. Please try again." };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_PASSWORD_BYTES = 1024;

function hashPassword(password: string): string {
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) throw new Error('Password too long');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return false;
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hash] = parts;
  if (hash.length !== 128) return false; // must be 64 bytes as hex
  const storedBuf = Buffer.from(hash, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (storedBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(storedBuf, derived);
}

// Initialize Database: Neon Postgres through DATABASE_URL. The tables come from
// migrations/001_init.sql (`npm run migrate`). See src/db.ts for local runs.
const db = await createDb(process.env, process.env.NODE_ENV === "production");

// Sign-in: Neon Auth when NEON_AUTH_BASE_URL is set (see src/neon-auth.ts).
// Without it, the older username and password sign-in below still works, for
// local runs and tests.
const neonAuth = neonAuthConfig(process.env);
const verifyNeonToken = neonAuth ? createTokenVerifier(neonAuth) : null;

// Uploaded files: Neon Object Storage when its settings are present (see src/storage.ts).
const storage = createStorage(process.env);

/** The member's row for a Neon Auth sign-in, created the first time they sign in. */
async function memberForNeonUser(claims: NeonAuthClaims): Promise<{ id: string; is_suspended: number } | null> {
  const existing = (await db.get("SELECT id, is_suspended FROM users WHERE id = ?", [claims.id])) as any;
  if (existing) return existing;
  const base = baseUsername(claims);
  // Another account may already hold this email (for example, one imported from
  // the old SQLite data); the new row then starts without an email.
  const emailTaken = claims.email ? await db.get("SELECT 1 FROM users WHERE email = ?", [claims.email]) : null;
  const email = emailTaken ? null : claims.email;
  for (let attempt = 0; attempt < 6; attempt++) {
    const username = attempt === 0 ? base : `${base.slice(0, 15)}_${crypto.randomInt(1000, 99999)}`;
    try {
      await db.run("INSERT INTO users (id, username, email) VALUES (?, ?, ?)", [claims.id, username, email]);
      return { id: claims.id, is_suspended: 0 };
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const raced = (await db.get("SELECT id, is_suspended FROM users WHERE id = ?", [claims.id])) as any;
      if (raced) return raced;
    }
  }
  return null;
}

/** Removes a member's stored files from object storage. Best effort: the rows go either way. */
async function removeStoredFiles(where: string, params: unknown[]) {
  if (!storage) return;
  const rows = (await db.all(`SELECT storage_key FROM documents WHERE storage_key IS NOT NULL AND ${where}`, params)) as any[];
  for (const row of rows) {
    await storage.remove(row.storage_key).catch((err) => console.error("Could not remove stored file:", err));
  }
}

/** A document's file as the browser sent it (a data URL), from object storage or the database. */
async function documentFileData(doc: { storage_key?: string | null; file_data?: string | null }): Promise<string | null> {
  if (doc.storage_key && storage) {
    const bytes = await storage.get(doc.storage_key);
    return `${doc.file_data || ""}${bytes.toString("base64")}`;
  }
  return doc.file_data || null;
}

/**
 * Configures and starts the Express server, including middleware, API routes, and environment-specific frontend serving.
 */
async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '1mb' }));
  const largeBodyParser = express.json({ limit: '50mb' });
  app.set("trust proxy", 1);
  // The browser talks to Neon Auth directly to sign in.
  const neonAuthOrigin = neonAuth ? [new URL(neonAuth.baseUrl).origin] : [];
  // The Nearby Services map loads Google's Maps JavaScript API; its origins are
  // allowed only when a Maps key is configured for the build.
  const mapsOn = Boolean((process.env.GOOGLE_MAPS_PLATFORM_KEY || process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY || "").trim());
  const mapsScript = mapsOn ? ["https://maps.googleapis.com"] : [];
  const mapsImg = mapsOn ? ["https://maps.gstatic.com", "https://*.googleapis.com", "https://*.ggpht.com"] : [];
  const mapsConnect = mapsOn ? ["https://maps.gstatic.com"] : [];
  const devCspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-eval'", "'unsafe-inline'", "https://va.vercel-scripts.com", ...mapsScript],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    imgSrc: ["'self'", "data:", "blob:", ...mapsImg],
    connectSrc: ["'self'", "https://*.googleapis.com", "ws:", "wss:", ...neonAuthOrigin, ...mapsConnect],
    workerSrc: ["'self'", "blob:"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    objectSrc: ["'none'"],
    frameSrc: ["'none'"],
  };
  const prodCspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", ...mapsScript],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    imgSrc: ["'self'", "data:", "blob:", ...mapsImg],
    connectSrc: ["'self'", "https://*.googleapis.com", ...neonAuthOrigin, ...mapsConnect],
    workerSrc: ["'self'", "blob:"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    objectSrc: ["'none'"],
    frameSrc: ["'none'"],
  };
  app.use(helmet({
    contentSecurityPolicy: {
      directives: process.env.NODE_ENV === "production" ? prodCspDirectives : devCspDirectives,
    },
  }));

  if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
  }

  // The Android app runs the site from https://localhost and calls this API with a
  // bearer token (no cookies), so only those origins get CORS headers.
  const APP_ORIGINS = new Set(["https://localhost", "capacitor://localhost"]);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && APP_ORIGINS.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
      if (req.method === "OPTIONS") return void res.status(204).end();
    }
    next();
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts, please try again later." },
  });

  const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
    // Video calls poll for signals about once a second, so they have their own limit below.
    skip: (req) => req.originalUrl.startsWith("/api/auth/") || req.originalUrl.startsWith("/api/video-"),
  });

  const videoLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
  });
  app.use(["/api/video-calls", "/api/video-signals"], videoLimiter);

  app.use("/api/auth/login", authLimiter);
  app.use("/api/auth/register", authLimiter);
  app.use("/api/auth/forgot-password", authLimiter);
  app.use("/api/auth/reset-password", authLimiter);
  app.use("/api/", generalLimiter);

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
  });

  const mediaLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, please try again later." },
  });

  // Auth Middleware
  const requireAuth = async (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ error: "No token" });
    const [scheme, token] = authHeader.split(" ");
    if (scheme !== "Bearer" || !token) return res.status(401).json({ error: "Invalid token format" });
    if (verifyNeonToken) {
      let claims: NeonAuthClaims;
      try {
        claims = await verifyNeonToken(token);
      } catch {
        return res.status(401).json({ error: "Invalid or expired sign-in. Please sign in again." });
      }
      const member = await memberForNeonUser(claims);
      if (!member) return res.status(409).json({ error: "Could not set up your account. Please try again." });
      if (member.is_suspended === 1) return res.status(403).json({ error: "Account suspended" });
      req.userId = member.id;
      return next();
    }
    const session = (await db.get("SELECT user_id, expires_at FROM sessions WHERE token = ?", [token])) as any;
    if (!session) return res.status(401).json({ error: "Invalid token" });
    if (session.expires_at && Date.parse(session.expires_at) < Date.now()) {
      (await db.run("DELETE FROM sessions WHERE token = ?", [token]));
      return res.status(401).json({ error: "Session expired" });
    }
    
    const user = (await db.get("SELECT is_suspended FROM users WHERE id = ?", [session.user_id])) as any;
    if (user && user.is_suspended === 1) {
      return res.status(403).json({ error: "Account suspended" });
    }
    
    req.userId = session.user_id;
    next();
  };

  // ---- Member safety (Google Play): 18+ and terms, blocking, reports, account deletion ----
  // Contact and posting routes need both agreements on record.
  const requireAgreements = async (req: any, res: any, next: any) => {
    const u = (await db.get("SELECT adult_confirmed_at, terms_accepted_at FROM users WHERE id = ?", [req.userId])) as any;
    if (!u?.adult_confirmed_at || !u?.terms_accepted_at) {
      return res.status(403).json({ error: "Please confirm you are 18 or older and accept the terms first.", code: "agreements_required" });
    }
    next();
  };

  // Everyone this member blocked or was blocked by. Each side stops seeing the other.
  async function blockedIds(userId: string): Promise<Set<string>> {
    const rows = (await db.all(
      "SELECT blocked_id AS id FROM blocks WHERE blocker_id = ? UNION SELECT blocker_id AS id FROM blocks WHERE blocked_id = ?",
      [userId, userId],
    )) as { id: string }[];
    return new Set(rows.map((r) => r.id));
  }

  async function isBlockedBetween(a: string, b: string): Promise<boolean> {
    return !!(await db.get(
      "SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)",
      [a, b, b, a],
    ));
  }

  async function blockMember(blockerId: string, blockedId: string) {
    await db.run("INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?) ON CONFLICT (blocker_id, blocked_id) DO NOTHING", [blockerId, blockedId]);
    // A block also ends what tied the two together.
    await db.run("DELETE FROM connections WHERE (requester_id = ? AND receiver_id = ?) OR (requester_id = ? AND receiver_id = ?)", [blockerId, blockedId, blockedId, blockerId]);
    await db.run(
      "UPDATE video_calls SET status = 'completed', updated_at = now() WHERE status IN ('ringing', 'connected') AND ((caller_id = ? AND receiver_id = ?) OR (caller_id = ? AND receiver_id = ?))",
      [blockerId, blockedId, blockedId, blockerId],
    );
  }

  // Removes a member and everything tied to them. Used by self-service deletion and by admins.
  async function deleteMember(userId: string) {
    await db.run("DELETE FROM replies WHERE author_id = ?", [userId]);
    await db.run("DELETE FROM replies WHERE thread_id IN (SELECT id FROM threads WHERE author_id = ?)", [userId]);
    await db.run("DELETE FROM threads WHERE author_id = ?", [userId]);
    await removeStoredFiles("user_id = ?", [userId]);
    await db.run("DELETE FROM documents WHERE user_id = ?", [userId]);
    await db.run("DELETE FROM sessions WHERE user_id = ?", [userId]);
    await db.run("DELETE FROM password_resets WHERE user_id = ?", [userId]);
    await db.run("DELETE FROM parole_officers WHERE user_id = ?", [userId]);
    await db.run("DELETE FROM notifications WHERE user_id = ?", [userId]);
    await db.run("DELETE FROM kites WHERE sender_id = ? OR receiver_id = ?", [userId, userId]);
    await db.run("DELETE FROM mentorships WHERE mentor_id = ? OR mentee_id = ?", [userId, userId]);
    await db.run("DELETE FROM jobs WHERE posted_by = ?", [userId]);
    await db.run("DELETE FROM housing WHERE posted_by = ?", [userId]);
    // Reports this member filed stay for moderators, without their name on them.
    await db.run("UPDATE reports SET reporter_id = NULL WHERE reporter_id = ?", [userId]);
    // Everything else that points at the member goes with the row (ON DELETE CASCADE).
    await db.run("DELETE FROM users WHERE id = ?", [userId]);
    if (neonAuth) {
      await db.run('DELETE FROM neon_auth."user" WHERE id::text = ?', [userId]).catch((err) => console.error("Could not remove the Neon Auth account:", err));
    }
  }

  const REPORT_REASONS = ["harassment", "threats", "hate", "sexual_content", "scam", "spam", "underage", "impersonation", "self_harm", "harmful_ai_reply", "other"];
  const REPORT_TARGETS = ["member", "kite", "thread", "reply", "video_call", "story", "meetup", "ai_reply"];

  // API routes
  app.get("/api/health", async (req, res) => {
    res.json({ status: "ok" });
  });

  // Auth Routes
  // With Neon Auth on, accounts and passwords live there and these older routes are off.
  const legacyAuthOnly = (_req: any, res: any, next: any) =>
    neonAuth ? res.status(410).json({ error: "Sign-in now goes through Neon Auth." }) : next();
  app.use(["/api/auth/register", "/api/auth/login", "/api/auth/logout", "/api/auth/forgot-password", "/api/auth/reset-password"], legacyAuthOnly);

  // Fills in a member's profile after they create a Neon Auth account (or edit it later).
  app.post("/api/auth/profile", requireAuth, async (req: any, res) => {
    const { username, facility, location, bio } = req.body || {};
    if (username !== undefined && (typeof username !== "string" || !/^[A-Za-z0-9_]{3,30}$/.test(username))) {
      return res.status(400).json({ error: "Usernames are 3 to 30 letters, numbers or underscores." });
    }
    try {
      await db.run(
        "UPDATE users SET username = COALESCE(?, username), facility = COALESCE(?, facility), location = COALESCE(?, location), bio = COALESCE(?, bio) WHERE id = ?",
        [username ?? null, facility ?? null, location ?? null, bio ?? null, req.userId],
      );
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      return res.status(400).json({ error: "That username is taken." });
    }
    const user = (await db.get("SELECT id, username, email, facility, location, bio, is_admin, role, avatar_url FROM users WHERE id = ?", [req.userId])) as any;
    res.json({ user });
  });

  app.post("/api/auth/register", authLimiter, async (req, res) => {
    const { username, email, password, facility, location, bio } = req.body;
    try {
      const id = crypto.randomUUID();
      (await db.run("INSERT INTO users (id, username, email, password_hash, facility, location, bio) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, username, email, hashPassword(password), facility, location, bio]));
      const token = crypto.randomUUID();
      const sessionExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      (await db.run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", [token, id, sessionExpiry]));
      res.json({ token, user: { id, username, email, facility, location, bio } });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(400).json({ error: "Username or email taken, or invalid data" });
    }
  });

  app.post("/api/auth/login", authLimiter, async (req, res) => {
    const { username, password } = req.body;
    const user = (await db.get("SELECT * FROM users WHERE username = ?", [username])) as any;
    if (!user || !verifyPassword(password, user.password_hash)) return res.status(401).json({ error: "Invalid credentials" });
    if (user.is_suspended === 1) return res.status(403).json({ error: "Account suspended" });
    
    const token = crypto.randomUUID();
    const sessionExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    (await db.run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", [token, user.id, sessionExpiry]));
    res.json({ token, user: { id: user.id, username: user.username, email: user.email, facility: user.facility, location: user.location, bio: user.bio, role: user.role === 'user' && user.is_admin === 1 ? 'super_admin' : user.role, avatar_url: user.avatar_url } });
  });

  app.get("/api/auth/me", requireAuth, async (req: any, res) => {
    const user = (await db.get("SELECT id, username, email, facility, location, bio, is_admin, role, avatar_url, adult_confirmed_at, terms_accepted_at FROM users WHERE id = ?", [req.userId])) as any;
    if (user) {
      user.role = user.role === 'user' && user.is_admin === 1 ? 'super_admin' : user.role;
      user.agreements_needed = !user.adult_confirmed_at || !user.terms_accepted_at;
    }
    res.json({ user });
  });

  // The member confirms they are 18 or older and accepts the terms, privacy policy and community rules.
  app.post("/api/me/agreements", requireAuth, async (req: any, res) => {
    const { adult, terms } = req.body || {};
    if (adult !== true || terms !== true) {
      return res.status(400).json({ error: "You need to be 18 or older and accept the terms to use The Yard." });
    }
    await db.run(
      "UPDATE users SET adult_confirmed_at = COALESCE(adult_confirmed_at, now()), terms_accepted_at = COALESCE(terms_accepted_at, now()) WHERE id = ?",
      [req.userId],
    );
    const row = (await db.get("SELECT adult_confirmed_at, terms_accepted_at FROM users WHERE id = ?", [req.userId])) as any;
    res.json({ success: true, ...row });
  });

  // Blocking: the two members stop seeing and reaching each other.
  app.get("/api/blocks", requireAuth, async (req: any, res) => {
    const rows = await db.all(
      "SELECT b.blocked_id AS id, u.username AS name, b.created_at AS blocked_at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC",
      [req.userId],
    );
    res.json(rows);
  });

  app.post("/api/blocks", requireAuth, async (req: any, res) => {
    const { userId } = req.body || {};
    if (typeof userId !== "string" || !userId) return res.status(400).json({ error: "Missing userId" });
    if (userId === req.userId) return res.status(400).json({ error: "You cannot block yourself" });
    if (!(await db.get("SELECT 1 FROM users WHERE id = ?", [userId]))) return res.status(404).json({ error: "Member not found" });
    await blockMember(req.userId, userId);
    res.json({ success: true, blocked: true });
  });

  app.delete("/api/blocks/:userId", requireAuth, async (req: any, res) => {
    await db.run("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?", [req.userId, req.params.userId]);
    res.json({ success: true, blocked: false });
  });

  // Reports go to the moderators' queue. The member can block the person in the same step.
  app.post("/api/reports", requireAuth, async (req: any, res) => {
    const { targetType, targetId, reportedUserId, reason, details, block } = req.body || {};
    if (!REPORT_TARGETS.includes(targetType)) return res.status(400).json({ error: "Unknown report type" });
    if (!REPORT_REASONS.includes(reason)) return res.status(400).json({ error: "Please pick a reason" });
    if (details !== undefined && details !== null && typeof details !== "string") return res.status(400).json({ error: "Details must be text" });
    const text = typeof details === "string" ? details.slice(0, 2000) : null;

    // Work out who the report is about from the thing reported, never from the client alone.
    let reported: string | null = null;
    if (targetType === "member") {
      if (typeof reportedUserId !== "string" || !(await db.get("SELECT 1 FROM users WHERE id = ?", [reportedUserId]))) {
        return res.status(404).json({ error: "Member not found" });
      }
      reported = reportedUserId;
    } else if (targetType === "kite") {
      const kite = (await db.get("SELECT sender_id FROM kites WHERE id = ? AND receiver_id = ?", [targetId, req.userId])) as any;
      if (!kite) return res.status(404).json({ error: "Message not found" });
      reported = kite.sender_id;
    } else if (targetType === "thread") {
      const t = (await db.get("SELECT author_id FROM threads WHERE id = ?", [targetId])) as any;
      if (!t) return res.status(404).json({ error: "Post not found" });
      reported = t.author_id;
    } else if (targetType === "reply") {
      const r = (await db.get("SELECT author_id FROM replies WHERE id = ?", [targetId])) as any;
      if (!r) return res.status(404).json({ error: "Reply not found" });
      reported = r.author_id;
    } else if (targetType === "story") {
      const t = (await db.get("SELECT user_id FROM testimonials WHERE id = ?", [targetId])) as any;
      if (!t) return res.status(404).json({ error: "Story not found" });
      reported = t.user_id;
    } else if (targetType === "meetup") {
      const m = (await db.get("SELECT creator_id FROM yard_meetups WHERE id = ?", [targetId])) as any;
      if (!m) return res.status(404).json({ error: "Meetup not found" });
      reported = m.creator_id;
    } else if (targetType === "video_call") {
      const c = (await db.get("SELECT caller_id, receiver_id FROM video_calls WHERE id = ? AND (caller_id = ? OR receiver_id = ?)", [targetId, req.userId, req.userId])) as any;
      if (!c) return res.status(404).json({ error: "Call not found" });
      reported = c.caller_id === req.userId ? c.receiver_id : c.caller_id;
    } else if (targetType === "ai_reply") {
      if (!text) return res.status(400).json({ error: "Please include the AI reply you are reporting" });
    }
    if (reported === req.userId) return res.status(400).json({ error: "You cannot report yourself" });

    const id = crypto.randomUUID();
    await db.run(
      "INSERT INTO reports (id, reporter_id, reported_user_id, target_type, target_id, reason, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [id, req.userId, reported, targetType, typeof targetId === "string" ? targetId : null, reason, text],
    );
    if (block === true && reported) await blockMember(req.userId, reported);
    res.json({ success: true, id, blocked: block === true && !!reported });
  });

  // Self-service account deletion (required by Google Play). The body must say DELETE.
  app.delete("/api/account", requireAuth, async (req: any, res) => {
    if (req.body?.confirm !== "DELETE") return res.status(400).json({ error: 'Type DELETE to confirm.' });
    await deleteMember(req.userId);
    res.json({ success: true });
  });

  app.post("/api/auth/logout", requireAuth, async (req, res) => {
    const token = req.headers.authorization?.split(" ")[1];
    (await db.run("DELETE FROM sessions WHERE token = ?", [token]));
    res.json({ success: true });
  });

  app.post("/api/auth/forgot-password", async (req, res) => {
    const { email } = req.body;
    const user = (await db.get("SELECT id FROM users WHERE email = ?", [email])) as any;
    
    if (user) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 1); // 1 hour expiration
      
      (await db.run("INSERT INTO password_resets (token, user_id, expires_at) VALUES (?, ?, ?)", [resetToken, user.id, expiresAt.toISOString()]));
      
      // Send the reset link when an email provider is configured (src/email.ts:
      // RESEND_API_KEY + EMAIL_FROM + APP_URL). Production sign-in normally goes
      // through Neon Auth, which sends its own reset mail; this legacy route is
      // the local/fallback path. Response stays generic either way.
      const mail = emailConfig(process.env);
      if (mail) {
        await sendPasswordResetEmail(mail, email, resetToken);
      } else if (process.env.NODE_ENV !== "production") {
        // No provider configured: log the token in dev only (never prod logs).
        console.log(`[DEV] Password reset token for ${email}: ${resetToken}`);
      } else {
        console.error("[email] password reset requested but RESEND_API_KEY/EMAIL_FROM are not set");
      }
      res.json({ success: true, message: "If an account exists, a reset link has been sent." });
    } else {
      // Always return success to prevent email enumeration
      res.json({ success: true, message: "If an account exists, a reset link has been sent." });
    }
  });

  app.post("/api/auth/reset-password", async (req, res) => {
    const { token, newPassword } = req.body || {};
    if (
      typeof token !== "string" || !token ||
      typeof newPassword !== "string" || newPassword.length < 8 ||
      Buffer.byteLength(newPassword) > MAX_PASSWORD_BYTES
    ) {
      return res.status(400).json({ error: "A valid reset token and a password of at least 8 characters are required" });
    }

    const reset = (await db.get("SELECT user_id, expires_at FROM password_resets WHERE token = ?", [token])) as any;
    
    if (!reset) {
      return res.status(400).json({ error: "Invalid or expired reset token" });
    }
    
    if (new Date(reset.expires_at) < new Date()) {
      (await db.run("DELETE FROM password_resets WHERE token = ?", [token]));
      return res.status(400).json({ error: "Reset token has expired" });
    }
    
    (await db.run("UPDATE users SET password_hash = ? WHERE id = ?", [hashPassword(newPassword), reset.user_id]));
    (await db.run("DELETE FROM password_resets WHERE token = ?", [token]));
    
    // Also invalidate all existing sessions for security
    (await db.run("DELETE FROM sessions WHERE user_id = ?", [reset.user_id]));
    
    res.json({ success: true });
  });

  // Data Routes
  // Profile fields that come back as true/false and the optional ones a member can fill in.
  const PROFILE_TEXT_FIELDS = ["public_status", "interests", "gender", "pronouns", "looking_for", "relationship_status", "incarceration_details"] as const;
  const PROFILE_TEXT_LIMIT = 2000;

  app.get("/api/users", requireAuth, async (req: any, res) => {
    const users = (await db.all("SELECT id, username as name, facility as history, location, bio, is_mentor, hide_location, hide_history, is_admin, role, avatar_url, public_status, interests, looking_to_meet, age, gender, pronouns, looking_for, relationship_status, incarceration_details FROM users WHERE id != ?", [req.userId]));
    const blocked = await blockedIds(req.userId);
    // Filter out hidden fields
    const sanitizedUsers = users.filter((u: any) => !blocked.has(u.id)).map((u: any) => ({
      id: u.id,
      name: u.name,
      bio: u.bio,
      is_mentor: u.is_mentor,
      is_admin: u.is_admin,
      role: u.role === 'user' && u.is_admin === 1 ? 'super_admin' : u.role,
      history: u.hide_history ? "Hidden" : u.history,
      location: u.hide_location ? "Hidden" : u.location,
      avatar_url: u.avatar_url,
      public_status: u.public_status || "",
      interests: u.interests || "",
      looking_to_meet: u.looking_to_meet === 1,
      age: u.age,
      gender: u.gender || "",
      pronouns: u.pronouns || "",
      looking_for: u.looking_for || "",
      relationship_status: u.relationship_status || "",
      // Incarceration details follow the member's "hide my history" setting.
      incarceration_details: u.hide_history ? "" : (u.incarceration_details || "")
    }));
    res.json(sanitizedUsers);
  });

  app.get("/api/users/profile", requireAuth, async (req: any, res) => {
    const user = (await db.get("SELECT id, username as name, facility as history, location, bio, is_mentor, hide_location, hide_history, is_admin, role, avatar_url, public_status, interests, looking_to_meet, wellness_reminders, wellness_reminder_time, age, gender, pronouns, looking_for, relationship_status, incarceration_details FROM users WHERE id = ?", [req.userId]));
    if (user) {
      (user as any).role = (user as any).role === 'user' && (user as any).is_admin === 1 ? 'super_admin' : (user as any).role;
      (user as any).looking_to_meet = (user as any).looking_to_meet === 1;
      (user as any).wellness_reminders = (user as any).wellness_reminders === 1;
    }
    res.json(user);
  });

  app.put("/api/users/profile", requireAuth, async (req: any, res) => {
    const body = req.body || {};
    const { history, location, bio, hide_location, hide_history, avatar_url, looking_to_meet, wellness_reminders, wellness_reminder_time, age } = body;
    for (const f of ["history", "location", "bio", "avatar_url", ...PROFILE_TEXT_FIELDS]) {
      const v = body[f];
      if (v !== undefined && v !== null && (typeof v !== "string" || v.length > PROFILE_TEXT_LIMIT)) {
        return res.status(400).json({ error: `${f} must be text of at most ${PROFILE_TEXT_LIMIT} characters.` });
      }
    }
    if (age !== undefined && age !== null && age !== "" && !(Number.isInteger(Number(age)) && Number(age) >= 16 && Number(age) <= 120)) {
      return res.status(400).json({ error: "Age must be a whole number from 16 to 120." });
    }
    if (wellness_reminder_time !== undefined && wellness_reminder_time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(wellness_reminder_time))) {
      return res.status(400).json({ error: "Reminder time must look like 09:00." });
    }
    // Read the row first so optional fields the request leaves out keep their values.
    const existing = (await db.get("SELECT facility, location, bio, avatar_url, hide_location, hide_history, public_status, interests, looking_to_meet, wellness_reminders, wellness_reminder_time, age, gender, pronouns, looking_for, relationship_status, incarceration_details FROM users WHERE id = ?", [req.userId])) as any;
    if (!existing) return res.status(404).json({ error: "Profile not found" });
    const keep = (v: any, old: any) => (v !== undefined ? v : old);
    const flag = (v: any, old: any) => (v !== undefined ? (v ? 1 : 0) : (old ?? 0));
    const text: Record<string, any> = {};
    for (const f of PROFILE_TEXT_FIELDS) text[f] = keep(body[f], existing[f]);
    const finalAge = age === undefined ? existing.age : (age === null || age === "" ? null : Number(age));
    (await db.run(
      "UPDATE users SET facility = ?, location = ?, bio = ?, hide_location = ?, hide_history = ?, avatar_url = ?, public_status = ?, interests = ?, looking_to_meet = ?, wellness_reminders = ?, wellness_reminder_time = ?, age = ?, gender = ?, pronouns = ?, looking_for = ?, relationship_status = ?, incarceration_details = ? WHERE id = ?",
      [keep(history, existing.facility), keep(location, existing.location), keep(bio, existing.bio), flag(hide_location, existing.hide_location), flag(hide_history, existing.hide_history),
       keep(avatar_url, existing.avatar_url), text.public_status, text.interests, flag(looking_to_meet, existing.looking_to_meet), flag(wellness_reminders, existing.wellness_reminders),
       keep(wellness_reminder_time, existing.wellness_reminder_time), finalAge, text.gender, text.pronouns, text.looking_for, text.relationship_status, text.incarceration_details, req.userId],
    ));
    res.json({ success: true });
  });

  // Connections routes
  app.get("/api/connections", requireAuth, async (req: any, res) => {
    try {
      const connections = (await db.all("SELECT receiver_id FROM connections WHERE requester_id = ?", [req.userId])) as { receiver_id: string }[];
      res.json(connections.map(c => c.receiver_id));
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  app.post("/api/connections", requireAuth, requireAgreements, async (req: any, res) => {
    const { receiverId } = req.body;
    if (!receiverId) {
      return res.status(400).json({ error: "receiverId is required" });
    }
    if (receiverId === req.userId) {
      return res.status(400).json({ error: "Cannot connect to yourself" });
    }
    if (await isBlockedBetween(req.userId, receiverId)) {
      return res.status(403).json({ error: "You can't connect with this member." });
    }
    try {
      const id = crypto.randomUUID();
      (await db.run("INSERT INTO connections (id, requester_id, receiver_id) VALUES (?, ?, ?) ON CONFLICT (requester_id, receiver_id) DO NOTHING", [id, req.userId, receiverId]));
      
      // Send notification to receiver
      const sender = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as { username: string } | undefined;
      const notificationId = crypto.randomUUID();
      (await db.run(`
        INSERT INTO notifications (id, user_id, type, content, link, is_read)
        VALUES (?, ?, ?, ?, ?, 0)
      `, [notificationId,
        receiverId,
        'connection',
        `${sender?.username || 'Someone'} connected with you in The Yard.`,
        'yard']));

      res.json({ success: true, connected: true });
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  app.delete("/api/connections/:receiverId", requireAuth, async (req: any, res) => {
    const { receiverId } = req.params;
    try {
      (await db.run("DELETE FROM connections WHERE requester_id = ? AND receiver_id = ?", [req.userId, receiverId]));
      res.json({ success: true, connected: false });
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  // Jobs Routes
  app.get("/api/jobs", requireAuth, async (req: any, res) => {
    const jobs = (await db.all("SELECT * FROM jobs ORDER BY created_at DESC"));
    res.json(jobs);
  });

  app.get("/api/job-applications", requireAuth, async (req: any, res) => {
    const apps = (await db.all("SELECT * FROM job_applications WHERE user_id = ? ORDER BY created_at DESC", [req.userId]));
    res.json(apps);
  });

  app.post("/api/job-applications", requireAuth, async (req: any, res) => {
    const { company, position, date_applied, status, notes } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO job_applications (id, user_id, company, position, date_applied, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, req.userId, company, position, date_applied, status || 'applied', notes]));
    res.json({ success: true, id });
  });

  app.put("/api/job-applications/:id", requireAuth, async (req: any, res) => {
    const { company, position, date_applied, status, notes } = req.body;
    (await db.run("UPDATE job_applications SET company = ?, position = ?, date_applied = ?, status = ?, notes = ? WHERE id = ? AND user_id = ?", [company, position, date_applied, status, notes, req.params.id, req.userId]));
    res.json({ success: true });
  });

  app.delete("/api/job-applications/:id", requireAuth, async (req: any, res) => {
    (await db.run("DELETE FROM job_applications WHERE id = ? AND user_id = ?", [req.params.id, req.userId]));
    res.json({ success: true });
  });

  app.get("/api/legal-cases", requireAuth, async (req: any, res) => {
    const cases = (await db.all("SELECT * FROM legal_cases WHERE user_id = ? ORDER BY created_at DESC", [req.userId]));
    res.json(cases);
  });

  app.post("/api/legal-cases", requireAuth, async (req: any, res) => {
    const { case_number, court, status, next_hearing_date, notes } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO legal_cases (id, user_id, case_number, court, status, next_hearing_date, notes) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, req.userId, case_number, court, status, next_hearing_date, notes]));
    res.json({ success: true, id });
  });

  app.put("/api/legal-cases/:id", requireAuth, async (req: any, res) => {
    const { case_number, court, status, next_hearing_date, notes } = req.body;
    (await db.run("UPDATE legal_cases SET case_number = ?, court = ?, status = ?, next_hearing_date = ?, notes = ? WHERE id = ? AND user_id = ?", [case_number, court, status, next_hearing_date, notes, req.params.id, req.userId]));
    res.json({ success: true });
  });

  app.delete("/api/legal-cases/:id", requireAuth, async (req: any, res) => {
    (await db.run("DELETE FROM legal_cases WHERE id = ? AND user_id = ?", [req.params.id, req.userId]));
    res.json({ success: true });
  });

  app.post("/api/jobs", requireAuth, async (req: any, res) => {
    const { title, company, location, description, is_felony_friendly } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO jobs (id, title, company, location, description, is_felony_friendly, posted_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, title, company, location, description, is_felony_friendly ? 1 : 0, req.userId]));
    res.json({ success: true, id });
  });

  // Housing Routes
  app.get("/api/housing", requireAuth, async (req: any, res) => {
    const housing = (await db.all("SELECT * FROM housing ORDER BY created_at DESC"));
    res.json(housing);
  });

  app.post("/api/housing", requireAuth, async (req: any, res) => {
    const { name, type, location, contact_info, description } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO housing (id, name, type, location, contact_info, description, posted_by) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, name, type, location, contact_info, description, req.userId]));
    res.json({ success: true, id });
  });

  // Documents Routes
  app.get("/api/documents", requireAuth, async (req: any, res) => {
    // file_size is the stored size, or (for older rows kept in the database) the length of file_data.
    const docs = (await db.all("SELECT id, title, category, file_name, file_type, created_at, COALESCE(file_size, LENGTH(file_data)) as file_size FROM documents WHERE user_id = ? ORDER BY created_at DESC", [req.userId]));
    res.json(docs);
  });

  app.post("/api/documents", requireAuth, largeBodyParser, async (req: any, res) => {
    const { title, category, file_name, file_type, file_data } = req.body;
    if (!title || !file_name || !file_data) {
      return res.status(400).json({ error: "Missing required fields" });
    }
    const id = crypto.randomUUID();
    if (storage) {
      // The file goes to object storage; the row keeps its data URL header so it comes back as sent.
      const { header, bytes } = splitDataUrl(String(file_data));
      const key = `documents/${req.userId}/${id}`;
      await storage.put(key, bytes, file_type);
      (await db.run("INSERT INTO documents (id, user_id, title, category, file_name, file_type, file_data, storage_key, file_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, req.userId, title, category, file_name, file_type, header, key, String(file_data).length]));
    } else {
      (await db.run("INSERT INTO documents (id, user_id, title, category, file_name, file_type, file_data, file_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, req.userId, title, category, file_name, file_type, file_data, String(file_data).length]));
    }
    res.json({ success: true, id });
  });

  app.get("/api/documents/:id/download", requireAuth, async (req: any, res) => {
    const doc = (await db.get("SELECT file_name, file_type, file_data, storage_key FROM documents WHERE id = ? AND user_id = ?", [req.params.id, req.userId])) as any;
    if (!doc) return res.status(404).json({ error: "Document not found" });
    res.json({ file_data: await documentFileData(doc), file_name: doc.file_name, file_type: doc.file_type });
  });

  app.delete("/api/documents/:id", requireAuth, async (req: any, res) => {
    await removeStoredFiles("id = ? AND user_id = ?", [req.params.id, req.userId]);
    (await db.run("DELETE FROM documents WHERE id = ? AND user_id = ?", [req.params.id, req.userId]));
    res.json({ success: true });
  });

  // Rename or re-file a document (only the owner's own).
  app.put("/api/documents/:id", requireAuth, async (req: any, res) => {
    const { title, category } = req.body || {};
    for (const [name, v] of [["title", title], ["category", category]] as const) {
      if (v !== undefined && v !== null && (typeof v !== "string" || !v.trim() || v.length > 200)) {
        return res.status(400).json({ error: `${name} must be 1 to 200 characters.` });
      }
    }
    const r = await db.run("UPDATE documents SET title = COALESCE(?, title), category = COALESCE(?, category) WHERE id = ? AND user_id = ?", [title ?? null, category ?? null, req.params.id, req.userId]);
    if (r.changes === 0) return res.status(404).json({ error: "Document not found" });
    res.json({ success: true });
  });

  app.get("/api/avatar/:docId", requireAuth, mediaLimiter, async (req: any, res) => {
    try {
      const doc = (await db.get("SELECT file_type, file_data, storage_key FROM documents WHERE id = ?", [req.params.docId])) as any;
      if (!doc || (!doc.file_data && !doc.storage_key)) {
        return res.status(404).send("Avatar not found");
      }
      if (!doc.file_type || !doc.file_type.startsWith("image/") || doc.file_type === "image/svg+xml") {
        return res.status(404).send("Avatar not found");
      }
      // Allow access only if the requester owns the document or it is
      // publicly referenced as another user's avatar.
      const avatarPath = `/api/avatar/${req.params.docId}`;
      const authorized = (await db.get(`SELECT 1 FROM documents d WHERE d.id = ?
         AND (d.user_id = ? OR EXISTS (
           SELECT 1 FROM users u WHERE u.id = d.user_id AND (u.avatar_url = ? OR u.avatar_url = ?)
         ))`, [req.params.docId, req.userId, req.params.docId, avatarPath]));
      if (!authorized) {
        return res.status(404).send("Avatar not found");
      }
      let base64Data = (await documentFileData(doc)) || "";
      if (base64Data.includes(";base64,")) {
        base64Data = base64Data.split(";base64,")[1];
      }
      const buffer = Buffer.from(base64Data, "base64");
      res.setHeader("Content-Type", doc.file_type || "image/jpeg");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.send(buffer);
    } catch (err) {
      console.error("Error serving avatar:", err);
      res.status(500).send("Error rendering image");
    }
  });

  app.put("/api/users/mentor-status", requireAuth, async (req: any, res) => {
    const { is_mentor } = req.body;
    (await db.run("UPDATE users SET is_mentor = ? WHERE id = ?", [is_mentor ? 1 : 0, req.userId]));
    res.json({ success: true });
  });

  // Mentorship Routes
  app.get("/api/mentors", requireAuth, async (req: any, res) => {
    const mentors = (await db.all(`
      SELECT id, username as name, facility as history, location, bio 
      FROM users 
      WHERE is_mentor = 1 AND id != ?
    `, [req.userId]));
    const blocked = await blockedIds(req.userId);
    res.json(mentors.filter((m: any) => !blocked.has(m.id)));
  });

  // The six-step shared milestone track every new mentorship starts with.
  const defaultMentorshipMilestones = (completedCount = 0) => [
    { id: "ms-1", title: "Initial Orientation & 90-Day Re-Entry Roadmap", category: "reentry", due_week: 1 },
    { id: "ms-2", title: "Parole Check-In & RMOMS Compliance Schedule Review", category: "legal", due_week: 2 },
    { id: "ms-3", title: "Fair-Chance Resume & Conviction Disclosure Prep", category: "career", due_week: 4 },
    { id: "ms-4", title: "Mock Interview or Vocational Trade Assessment", category: "career", due_week: 6 },
    { id: "ms-5", title: "Independent Housing, Banking & Credit Checkpoint", category: "reentry", due_week: 8 },
    { id: "ms-6", title: "90-Day Milestone Graduation & Peer Leadership Check", category: "wellness", due_week: 12 },
  ].map((m, i) => ({ ...m, completed: i < completedCount, completed_at: i < completedCount ? new Date().toISOString() : null }));

  const MENTORSHIP_SELECT = `
      SELECT m.*,
             u1.username as mentor_name,
             CASE WHEN m.is_anonymous = 1 AND m.mentor_id = ? THEN 'Anonymous Mentee' ELSE u2.username END as mentee_name
      FROM mentorships m
      JOIN users u1 ON m.mentor_id = u1.id
      JOIN users u2 ON m.mentee_id = u2.id`;

  app.get("/api/mentorships", requireAuth, async (req: any, res) => {
    const rows = (await db.all(`${MENTORSHIP_SELECT}
      WHERE m.mentor_id = ? OR m.mentee_id = ?
      ORDER BY m.updated_at DESC
    `, [req.userId, req.userId, req.userId])) as any[];
    const mentorships = [];
    for (const row of rows) {
      let milestones: any[] | null = null;
      if (row.milestones_json) {
        try { milestones = JSON.parse(row.milestones_json); } catch { milestones = null; }
      }
      if (!Array.isArray(milestones)) {
        // Mentorships from before the milestone track get the default one.
        milestones = defaultMentorshipMilestones(row.status === 'completed' ? 6 : 0);
        await db.run("UPDATE mentorships SET milestones_json = ? WHERE id = ?", [JSON.stringify(milestones), row.id]);
      }
      const { milestones_json, ...rest } = row;
      // An anonymous mentee's id stays hidden from the mentor.
      if (row.is_anonymous === 1 && row.mentor_id === req.userId) rest.mentee_id = null;
      mentorships.push({ ...rest, milestones });
    }
    res.json(mentorships);
  });

  app.post("/api/mentorships/request", requireAuth, requireAgreements, async (req: any, res) => {
    const { mentorId, message, isAnonymous } = req.body || {};
    if (typeof mentorId !== "string" || !mentorId) return res.status(400).json({ error: "mentorId is required" });
    if (mentorId === req.userId) return res.status(400).json({ error: "You cannot mentor yourself" });
    if (message !== undefined && message !== null && (typeof message !== "string" || message.length > 4000)) {
      return res.status(400).json({ error: "Message is too long" });
    }
    const mentor = (await db.get("SELECT id FROM users WHERE id = ? AND (is_suspended = 0 OR is_suspended IS NULL)", [mentorId])) as any;
    if (!mentor) return res.status(404).json({ error: "Member not found" });
    if (await isBlockedBetween(req.userId, mentorId)) return res.status(403).json({ error: "You can't message this member." });
    const isAnonVal = isAnonymous ? 1 : 0;

    // Check if already requested
    const existing = (await db.get("SELECT id FROM mentorships WHERE mentor_id = ? AND mentee_id = ? AND status IN ('pending', 'active')", [mentorId, req.userId]));
    if (existing) {
      return res.status(400).json({ error: "Mentorship already requested or active" });
    }

    // A request always waits for the mentor to accept it (the older app let the
    // mentee switch it straight to active, without the mentor's say).
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO mentorships (id, mentor_id, mentee_id, status, is_anonymous, milestones_json) VALUES (?, ?, ?, 'pending', ?, ?)", [id, mentorId, req.userId, isAnonVal, JSON.stringify(defaultMentorshipMilestones(0))]));

    const mentee = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    const notifId = crypto.randomUUID();
    const notifContent = isAnonVal ? "An anonymous member has requested you as a mentor." : `${mentee.username} has requested you as a mentor.`;
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, mentorId, 'mentorship_request', notifContent, 'mentorship']));

    if (message && message.trim()) {
      const kiteId = crypto.randomUUID();
      (await db.run("INSERT INTO kites (id, sender_id, receiver_id, content, is_anonymous) VALUES (?, ?, ?, ?, ?)", [kiteId, req.userId, mentorId, message.trim(), isAnonVal]));

      const kiteNotifId = crypto.randomUUID();
      const kiteNotifContent = isAnonVal ? "New anonymous guidance kite received." : `New kite from ${mentee.username}`;
      (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [kiteNotifId, mentorId, 'kite', kiteNotifContent, 'kites']));
    }

    res.json({ success: true, id });
  });

  // Saves the shared milestone checklist; either side of the mentorship may tick items.
  app.put("/api/mentorships/:id/milestones", requireAuth, async (req: any, res) => {
    const { milestones, toggledMilestoneTitle } = req.body || {};
    const mentorship = (await db.get("SELECT * FROM mentorships WHERE id = ?", [req.params.id])) as any;
    if (!mentorship) return res.status(404).json({ error: "Mentorship not found" });
    if (mentorship.mentor_id !== req.userId && mentorship.mentee_id !== req.userId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    if (!Array.isArray(milestones) || milestones.length > 50) {
      return res.status(400).json({ error: "milestones must be a list of at most 50 items" });
    }
    const clean = [];
    for (const m of milestones) {
      if (!m || typeof m !== "object" || typeof m.title !== "string" || !m.title.trim() || m.title.length > 200) {
        return res.status(400).json({ error: "Each milestone needs a title of at most 200 characters" });
      }
      clean.push({
        id: typeof m.id === "string" ? m.id.slice(0, 64) : crypto.randomUUID(),
        title: m.title.trim(),
        category: typeof m.category === "string" ? m.category.slice(0, 40) : "reentry",
        completed: !!m.completed,
        completed_by: typeof m.completed_by === "string" ? m.completed_by.slice(0, 80) : undefined,
        completed_at: typeof m.completed_at === "string" ? m.completed_at.slice(0, 40) : null,
        due_week: Number.isInteger(m.due_week) ? m.due_week : undefined,
      });
    }

    (await db.run("UPDATE mentorships SET milestones_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [JSON.stringify(clean), req.params.id]));

    if (typeof toggledMilestoneTitle === "string" && toggledMilestoneTitle.trim()) {
      const otherUserId = req.userId === mentorship.mentor_id ? mentorship.mentee_id : mentorship.mentor_id;
      const actor = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
      const actorName = (mentorship.is_anonymous === 1 && req.userId === mentorship.mentee_id)
        ? "Your anonymous mentee"
        : (actor?.username || "Your mentorship partner");
      (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), otherUserId, "mentorship_milestone", `${actorName} updated shared milestone: "${toggledMilestoneTitle.trim().slice(0, 200)}"`, "mentorship"]));
    }

    res.json({ success: true, milestones: clean });
  });

  app.put("/api/mentorships/:id/status", requireAuth, async (req: any, res) => {
    const { status } = req.body || {}; // active, completed, declined
    if (!['active', 'completed', 'declined'].includes(status)) return res.status(400).json({ error: "Invalid status" });
    const mentorship = (await db.get("SELECT * FROM mentorships WHERE id = ?", [req.params.id])) as any;

    if (!mentorship) return res.status(404).json({ error: "Not found" });
    if (mentorship.mentor_id !== req.userId && mentorship.mentee_id !== req.userId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    // Only mentor can accept/decline. Both can complete.
    if (status === 'active' || status === 'declined') {
      if (mentorship.mentor_id !== req.userId) return res.status(403).json({ error: "Unauthorized" });
    }

    (await db.run("UPDATE mentorships SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [status, req.params.id]));

    // Notify the other party
    const otherUserId = req.userId === mentorship.mentor_id ? mentorship.mentee_id : mentorship.mentor_id;
    const actor = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    const notifId = crypto.randomUUID();

    let actionText = '';
    if (status === 'active') actionText = 'accepted your mentorship request';
    else if (status === 'declined') actionText = 'declined your mentorship request';
    else if (status === 'completed') actionText = 'marked your mentorship as completed';

    const actorName = (mentorship.is_anonymous === 1 && req.userId === mentorship.mentee_id) ? "Your anonymous mentee" : actor.username;
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, otherUserId, 'mentorship_update', `${actorName} ${actionText}.`, 'mentorship']));

    res.json({ success: true });
  });

  // --- Mentorship matching questionnaire, matches and reviews ---
  const parseList = (value: any): string[] => {
    if (!value) return [];
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return String(value).split(',').map((s) => s.trim()).filter(Boolean);
    }
  };
  const cleanList = (value: any, max = 20) =>
    Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.trim()).map((v: string) => v.trim().slice(0, 120)).slice(0, max) : [];
  const SURVEY_CHOICES: Record<string, string[] | null> = {
    role_preference: ['mentor', 'mentee', 'both', 'peer'],
    cadence: null, communication_style: null, experience_level: null, availability_status: null,
  };

  app.get("/api/mentorship/survey", requireAuth, async (req: any, res) => {
    const row = (await db.get("SELECT * FROM mentorship_surveys WHERE user_id = ?", [req.userId])) as any;
    if (!row) return res.json({ survey: null });
    res.json({
      survey: {
        id: row.id,
        user_id: row.user_id,
        role_preference: row.role_preference,
        interests: parseList(row.interests),
        life_goals: parseList(row.life_goals),
        cadence: row.cadence || 'weekly',
        communication_style: row.communication_style || 'all',
        experience_level: row.experience_level || 'early_reentry',
        personal_statement: row.personal_statement || '',
        availability_status: row.availability_status || 'actively_seeking',
        updated_at: row.updated_at
      }
    });
  });

  app.put("/api/mentorship/survey", requireAuth, async (req: any, res) => {
    const body = req.body || {};
    const values: Record<string, string> = {
      role_preference: body.role_preference ?? 'both',
      cadence: body.cadence ?? 'weekly',
      communication_style: body.communication_style ?? 'all',
      experience_level: body.experience_level ?? 'early_reentry',
      availability_status: body.availability_status ?? 'actively_seeking',
    };
    for (const [key, allowed] of Object.entries(SURVEY_CHOICES)) {
      const v = values[key];
      if (typeof v !== "string" || v.length > 60 || (allowed && !allowed.includes(v))) {
        return res.status(400).json({ error: `Invalid ${key}` });
      }
    }
    const personal_statement = body.personal_statement ?? '';
    if (typeof personal_statement !== "string" || personal_statement.length > 2000) {
      return res.status(400).json({ error: "Personal statement must be at most 2000 characters" });
    }
    const interests = cleanList(body.interests);
    const life_goals = cleanList(body.life_goals);

    const existing = (await db.get("SELECT id FROM mentorship_surveys WHERE user_id = ?", [req.userId])) as any;
    const id = existing ? existing.id : crypto.randomUUID();
    await db.run(`
      INSERT INTO mentorship_surveys (id, user_id, role_preference, interests, life_goals, cadence, communication_style, experience_level, personal_statement, availability_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET
        role_preference = EXCLUDED.role_preference, interests = EXCLUDED.interests, life_goals = EXCLUDED.life_goals,
        cadence = EXCLUDED.cadence, communication_style = EXCLUDED.communication_style, experience_level = EXCLUDED.experience_level,
        personal_statement = EXCLUDED.personal_statement, availability_status = EXCLUDED.availability_status, updated_at = now()
    `, [id, req.userId, values.role_preference, JSON.stringify(interests), JSON.stringify(life_goals), values.cadence, values.communication_style, values.experience_level, personal_statement, values.availability_status]);

    // Offering to mentor lists the member as a mentor; their interests fill in their profile.
    const isMentorVal = (values.role_preference === 'mentor' || values.role_preference === 'both') ? 1 : 0;
    if (interests.length > 0) {
      await db.run("UPDATE users SET is_mentor = ?, interests = ? WHERE id = ?", [isMentorVal, interests.join(', '), req.userId]);
    } else {
      await db.run("UPDATE users SET is_mentor = ? WHERE id = ?", [isMentorVal, req.userId]);
    }

    res.json({ success: true, survey: { id, user_id: req.userId, ...values, interests, life_goals, personal_statement } });
  });

  app.get("/api/mentorship/matches", requireAuth, async (req: any, res) => {
    const currentUser = (await db.get("SELECT facility, location, interests FROM users WHERE id = ?", [req.userId])) as any;
    const mySurvey = (await db.get("SELECT * FROM mentorship_surveys WHERE user_id = ?", [req.userId])) as any;
    const userRolePref = mySurvey?.role_preference || 'both';
    let userInterests = parseList(mySurvey?.interests);
    const userLifeGoals = parseList(mySurvey?.life_goals);
    if (userInterests.length === 0 && currentUser?.interests) userInterests = parseList(currentUser.interests);

    const candidates = (await db.all(`
      SELECT u.id, u.username as name, u.facility, u.location, u.hide_history, u.hide_location, u.bio,
             u.is_mentor, u.avatar_url, u.public_status, u.interests as user_interests, u.looking_to_meet,
             s.role_preference as survey_role, s.interests as survey_interests,
             s.life_goals as survey_life_goals, s.cadence, s.communication_style,
             s.experience_level, s.personal_statement, s.availability_status
      FROM users u
      LEFT JOIN mentorship_surveys s ON u.id = s.user_id
      WHERE u.id != ? AND (u.is_suspended = 0 OR u.is_suspended IS NULL)
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
    `, [req.userId, req.userId, req.userId])) as any[];

    const normalize = (str: string) => (str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const overlap = (mine: string[], theirs: string[]) => {
      const shared: string[] = [];
      for (const m of mine) {
        const mNorm = normalize(m);
        if (!mNorm) continue;
        if (theirs.some((t) => { const tNorm = normalize(t); return tNorm && (tNorm.includes(mNorm) || mNorm.includes(tNorm)); }) && !shared.includes(m)) shared.push(m);
      }
      return shared;
    };
    const KNOWN_FACILITIES = ['quentin', 'rikers', 'sing sing', 'attica', 'chino', 'folsom', 'bastrop', 'alcatraz', 'penitentiary', 'correctional'];

    const matches = candidates.map((c) => {
      // Members who hide their facility or location are matched without it.
      const history = c.hide_history ? "Hidden" : c.facility;
      const location = c.hide_location ? "Hidden" : c.location;
      let candInterests = parseList(c.survey_interests);
      const candGoals = parseList(c.survey_life_goals);
      if (candInterests.length === 0 && c.user_interests) candInterests = parseList(c.user_interests);

      let matchRole: 'mentor' | 'mentee' | 'peer' = 'mentee';
      if (c.survey_role === 'mentor') matchRole = 'mentor';
      else if (c.survey_role === 'mentee') matchRole = 'mentee';
      else if (c.is_mentor === 1) matchRole = 'mentor';

      const sharedInterests = overlap(userInterests, candInterests);
      if (sharedInterests.length === 0 && c.bio) {
        const bioLower = c.bio.toLowerCase();
        for (const i of userInterests) if (bioLower.includes(i.toLowerCase()) && !sharedInterests.includes(i)) sharedInterests.push(i);
      }
      const sharedLifeGoals = overlap(userLifeGoals, candGoals);

      const myHist = (currentUser?.facility || '').toLowerCase();
      const candHist = (history || '').toLowerCase();
      let facilityMatch = false;
      let matchedFacilityName = '';
      if (myHist && candHist && candHist !== 'hidden') {
        const f = KNOWN_FACILITIES.find((name) => myHist.includes(name) && candHist.includes(name));
        if (f) { facilityMatch = true; matchedFacilityName = f.charAt(0).toUpperCase() + f.slice(1); }
      }

      const myLoc = (currentUser?.location || '').toLowerCase();
      const candLoc = (location || '').toLowerCase();
      let locationMatch = false;
      if (myLoc && candLoc && candLoc !== 'hidden') {
        const candParts = candLoc.split(',').map((p: string) => p.trim());
        locationMatch = myLoc.split(',').map((p: string) => p.trim()).some((p: string) => p.length > 2 && candParts.includes(p));
      }

      let score = 42; // baseline community connection
      score += Math.min(sharedInterests.length * 14, 30);
      score += Math.min(sharedLifeGoals.length * 16, 32);
      if (facilityMatch) score += 12;
      if (locationMatch) score += 8;
      if (userRolePref === 'mentee' && matchRole === 'mentor') score += 10;
      else if (userRolePref === 'mentor' && matchRole === 'mentee') score += 10;
      else if (userRolePref === 'both') score += 6;
      if (c.looking_to_meet) score += 4;
      score = Math.min(Math.max(score, 45), 98);

      const matchReasons: string[] = [];
      if (sharedLifeGoals.length > 0) matchReasons.push(`Shared life goal: "${sharedLifeGoals[0]}"`);
      if (sharedInterests.length > 0) matchReasons.push(`Common interests: ${sharedInterests.slice(0, 3).join(', ')}`);
      if (facilityMatch) matchReasons.push(`Shared facility experience at ${matchedFacilityName}`);
      if (locationMatch) matchReasons.push(`Local peer alignment in ${location}`);
      if (c.cadence && mySurvey?.cadence && c.cadence === mySurvey.cadence) matchReasons.push(`Compatible check-in pace (${c.cadence})`);
      if (matchReasons.length === 0) matchReasons.push('Alumni network support & transitional peer guidance');

      return {
        user: {
          id: c.id, name: c.name, history, location, bio: c.bio, is_mentor: c.is_mentor, avatar_url: c.avatar_url,
          public_status: c.public_status, interests: c.user_interests, looking_to_meet: !!c.looking_to_meet
        },
        survey: c.survey_role ? {
          role_preference: c.survey_role, interests: candInterests, life_goals: candGoals, cadence: c.cadence,
          communication_style: c.communication_style, experience_level: c.experience_level,
          personal_statement: c.personal_statement, availability_status: c.availability_status
        } : null,
        matchScore: score,
        matchRole,
        sharedInterests,
        sharedLifeGoals,
        matchReasons,
        facilityMatch,
        locationMatch
      };
    });
    matches.sort((a, b) => b.matchScore - a.matchScore);
    res.json(matches);
  });

  /** Ratings summary for one mentor; anonymous reviewers stay anonymous to everyone but themselves. */
  async function mentorReviewSummary(mentorId: string, currentUserId: string) {
    const rows = (await db.all("SELECT * FROM mentorship_reviews WHERE mentor_id = ? ORDER BY updated_at DESC", [mentorId])) as any[];
    const mapped = rows.map((r) => {
      const isAnon = r.is_anonymous === 1;
      const mine = r.reviewer_id === currentUserId;
      return {
        id: r.id,
        mentor_id: r.mentor_id,
        reviewer_id: isAnon && !mine ? null : r.reviewer_id,
        reviewer_name: isAnon && !mine ? "Anonymous Mentee" : r.reviewer_name,
        rating: Number(r.rating),
        communication_rating: Number(r.communication_rating || 5),
        reentry_helpfulness: Number(r.reentry_helpfulness || 5),
        would_recommend: r.would_recommend === 1,
        highlights: parseList(r.highlights),
        review_text: r.review_text,
        is_anonymous: isAnon,
        is_mine: mine,
        updated_at: r.updated_at
      };
    });
    const avg = (vals: number[]) => (vals.length > 0 ? Math.round((vals.reduce((x, y) => x + y, 0) / vals.length) * 10) / 10 : 0);
    const total = mapped.length;
    return {
      mentor_id: mentorId,
      average_rating: avg(mapped.map((r) => r.rating)),
      total_reviews: total,
      recommend_percent: total > 0 ? Math.round((mapped.filter((r) => r.would_recommend).length / total) * 100) : 0,
      avg_communication: avg(mapped.map((r) => r.communication_rating)),
      avg_reentry_helpfulness: avg(mapped.map((r) => r.reentry_helpfulness)),
      user_review: mapped.find((r) => r.is_mine) || null,
      reviews: mapped
    };
  }

  app.get("/api/mentorship/reviews", requireAuth, async (req: any, res) => {
    const mentors = (await db.all("SELECT DISTINCT mentor_id FROM mentorship_reviews")) as any[];
    const map: Record<string, any> = {};
    for (const row of mentors) map[row.mentor_id] = await mentorReviewSummary(row.mentor_id, req.userId);
    res.json(map);
  });

  app.post("/api/mentorship/reviews", requireAuth, async (req: any, res) => {
    const body = req.body || {};
    const mentorId = String(body.mentor_id || "").trim();
    const rating = Number(body.rating);
    const clamp = (v: any) => Math.min(5, Math.max(1, Math.round(Number(v || rating)) || rating));
    const reviewText = String(body.review_text || "").trim().slice(0, 1000);
    const highlights = cleanList(body.highlights, 6);
    const isAnonymous = body.is_anonymous ? 1 : 0;
    const wouldRecommend = body.would_recommend === false ? 0 : 1;

    if (!mentorId) return res.status(400).json({ error: "Mentor ID is required." });
    if (mentorId === req.userId) return res.status(400).json({ error: "You cannot review yourself." });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: "Rating must be between 1 and 5 stars." });
    if (!reviewText) return res.status(400).json({ error: "Please share a short review note." });
    const mentor = await db.get("SELECT id FROM users WHERE id = ?", [mentorId]);
    if (!mentor) return res.status(404).json({ error: "Mentor not found." });
    // Only someone who has had (or has) a mentorship with this mentor may review them.
    const worked = await db.get("SELECT 1 FROM mentorships WHERE mentor_id = ? AND mentee_id = ? AND status IN ('active', 'completed')", [mentorId, req.userId]);
    if (!worked) return res.status(403).json({ error: "You can review a mentor once they have accepted your mentorship." });

    const reviewer = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    const reviewerName = reviewer?.username || "Community Member";
    const existing = (await db.get("SELECT id FROM mentorship_reviews WHERE mentor_id = ? AND reviewer_id = ?", [mentorId, req.userId])) as any;
    if (existing) {
      await db.run(`
        UPDATE mentorship_reviews
        SET rating = ?, communication_rating = ?, reentry_helpfulness = ?, would_recommend = ?,
            highlights = ?, review_text = ?, is_anonymous = ?, reviewer_name = ?, updated_at = now()
        WHERE id = ?
      `, [rating, clamp(body.communication_rating), clamp(body.reentry_helpfulness), wouldRecommend, JSON.stringify(highlights), reviewText, isAnonymous, reviewerName, existing.id]);
    } else {
      await db.run(`
        INSERT INTO mentorship_reviews
        (id, mentor_id, reviewer_id, reviewer_name, rating, communication_rating, reentry_helpfulness, would_recommend, highlights, review_text, is_anonymous)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [crypto.randomUUID(), mentorId, req.userId, reviewerName, rating, clamp(body.communication_rating), clamp(body.reentry_helpfulness), wouldRecommend, JSON.stringify(highlights), reviewText, isAnonymous]);
      const displayReviewer = isAnonymous ? "An anonymous mentee" : reviewerName;
      await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, 'mentorship_review', ?, 'mentorship')", [crypto.randomUUID(), mentorId, `${displayReviewer} left you a ${rating}-star mentorship review.`]);
    }
    res.json({ success: true, summary: await mentorReviewSummary(mentorId, req.userId) });
  });

  app.delete("/api/mentorship/reviews/:reviewId", requireAuth, async (req: any, res) => {
    const review = (await db.get("SELECT id, mentor_id, reviewer_id FROM mentorship_reviews WHERE id = ?", [req.params.reviewId])) as any;
    if (!review) return res.status(404).json({ error: "Review not found" });
    if (review.reviewer_id !== req.userId) return res.status(403).json({ error: "You can only delete your own review" });
    await db.run("DELETE FROM mentorship_reviews WHERE id = ? AND reviewer_id = ?", [review.id, req.userId]);
    res.json({ success: true, mentor_id: review.mentor_id, summary: await mentorReviewSummary(review.mentor_id, req.userId) });
  });

  // --- Peer-to-peer video calls. WebRTC signals travel through /api/video-signals, read by polling. ---
  const CALL_STATUSES = ['connected', 'completed', 'declined', 'missed'];
  const SIGNAL_TYPES = ['offer', 'answer', 'ice-candidate', 'hangup'];

  app.post("/api/video-calls", requireAuth, requireAgreements, async (req: any, res) => {
    const { receiverId } = req.body || {};
    if (typeof receiverId !== "string" || !receiverId) return res.status(400).json({ error: "Missing receiverId" });
    if (receiverId === req.userId) return res.status(400).json({ error: "You cannot call yourself" });
    if (await isBlockedBetween(req.userId, receiverId)) return res.status(403).json({ error: "You can't call this member." });
    const receiver = await db.get("SELECT id FROM users WHERE id = ? AND (is_suspended = 0 OR is_suspended IS NULL)", [receiverId]);
    if (!receiver) return res.status(404).json({ error: "Member not found" });

    // Any call this member was still on ends when they start a new one.
    await db.run("UPDATE video_calls SET status = 'completed', updated_at = now() WHERE (caller_id = ? OR receiver_id = ?) AND status IN ('ringing', 'connected')", [req.userId, req.userId]);
    const id = crypto.randomUUID();
    await db.run("INSERT INTO video_calls (id, caller_id, receiver_id, status) VALUES (?, ?, ?, 'ringing')", [id, req.userId, receiverId]);

    const caller = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, 'video_call', ?, 'mentorship')", [crypto.randomUUID(), receiverId, `${caller?.username || 'A member'} is inviting you to a live peer-to-peer video call.`]);
    res.json({ success: true, callId: id });
  });

  // The call ringing for this member, or else the call they are on.
  app.get("/api/video-calls/active", requireAuth, async (req: any, res) => {
    const ringing = await db.get(`
      SELECT vc.*, u.username as caller_name
      FROM video_calls vc JOIN users u ON vc.caller_id = u.id
      WHERE vc.receiver_id = ? AND vc.status = 'ringing'
      ORDER BY vc.created_at DESC LIMIT 1
    `, [req.userId]);
    if (ringing) return res.json({ call: ringing });
    const connected = await db.get(`
      SELECT vc.*, u1.username as caller_name, u2.username as receiver_name
      FROM video_calls vc JOIN users u1 ON vc.caller_id = u1.id JOIN users u2 ON vc.receiver_id = u2.id
      WHERE (vc.caller_id = ? OR vc.receiver_id = ?) AND vc.status = 'connected'
      ORDER BY vc.created_at DESC LIMIT 1
    `, [req.userId, req.userId]);
    res.json({ call: connected || null });
  });

  app.put("/api/video-calls/:id/status", requireAuth, async (req: any, res) => {
    const { status } = req.body || {};
    if (!CALL_STATUSES.includes(status)) return res.status(400).json({ error: "Invalid status" });
    const call = (await db.get("SELECT * FROM video_calls WHERE id = ?", [req.params.id])) as any;
    if (!call) return res.status(404).json({ error: "Call not found" });
    if (call.caller_id !== req.userId && call.receiver_id !== req.userId) return res.status(403).json({ error: "Unauthorized" });
    // Only the member being called can pick up or turn the call down.
    if ((status === 'connected' || status === 'declined') && call.receiver_id !== req.userId) {
      return res.status(403).json({ error: "Only the member being called can answer or decline" });
    }
    await db.run("UPDATE video_calls SET status = ?, updated_at = now() WHERE id = ?", [status, req.params.id]);
    if (status !== 'connected') await db.run("DELETE FROM video_signals WHERE call_id = ?", [req.params.id]);
    res.json({ success: true });
  });

  app.get("/api/video-calls/:id", requireAuth, async (req: any, res) => {
    const call = await db.get(`
      SELECT vc.*, u1.username as caller_name, u2.username as receiver_name
      FROM video_calls vc JOIN users u1 ON vc.caller_id = u1.id JOIN users u2 ON vc.receiver_id = u2.id
      WHERE vc.id = ? AND (vc.caller_id = ? OR vc.receiver_id = ?)
    `, [req.params.id, req.userId, req.userId]);
    if (!call) return res.status(404).json({ error: "Call not found" });
    res.json(call);
  });

  app.post("/api/video-signals", requireAuth, async (req: any, res) => {
    const { callId, receiverId, type, payload } = req.body || {};
    if (!callId || !receiverId || !type || !payload) return res.status(400).json({ error: "Missing required signal fields" });
    if (!SIGNAL_TYPES.includes(type)) return res.status(400).json({ error: "Invalid signal type" });
    const text = typeof payload === "string" ? payload : JSON.stringify(payload);
    if (text.length > 20000) return res.status(400).json({ error: "Signal is too large" });
    const call = (await db.get("SELECT caller_id, receiver_id, status FROM video_calls WHERE id = ?", [callId])) as any;
    if (!call || (call.caller_id !== req.userId && call.receiver_id !== req.userId)) return res.status(404).json({ error: "Call not found" });
    // Signals go only to the other member on the call, and only while it is live.
    const other = call.caller_id === req.userId ? call.receiver_id : call.caller_id;
    if (receiverId !== other) return res.status(403).json({ error: "Signals can only go to the other member on the call" });
    if (!['ringing', 'connected'].includes(call.status)) return res.status(409).json({ error: "This call has ended" });
    await db.run("INSERT INTO video_signals (id, call_id, sender_id, receiver_id, type, payload) VALUES (?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), callId, req.userId, other, type, text]);
    res.json({ success: true });
  });

  // Unread signals for this member on this call; reading them marks them read.
  app.get("/api/video-signals/:callId", requireAuth, async (req: any, res) => {
    const signals = await db.all("SELECT * FROM video_signals WHERE call_id = ? AND receiver_id = ? AND is_read = 0 ORDER BY created_at ASC", [req.params.callId, req.userId]);
    if (signals.length > 0) {
      await db.run(`UPDATE video_signals SET is_read = 1 WHERE id IN (${signals.map(() => "?").join(", ")})`, signals.map((s: any) => s.id));
    }
    res.json(signals);
  });

  /** Members who asked this mentor for an anonymous mentorship. */
  async function anonymousMenteeIds(mentorId: string): Promise<Set<string>> {
    const rows = (await db.all("SELECT mentee_id FROM mentorships WHERE mentor_id = ? AND is_anonymous = 1", [mentorId])) as any[];
    return new Set(rows.map((r) => r.mentee_id));
  }

  app.get("/api/kites/conversations", requireAuth, async (req: any, res) => {
    // Latest kite per conversation partner (Postgres DISTINCT ON replaces
    // SQLite's bare-column MAX() trick).
    const conversations = (await db.all(`
      SELECT 
        u.id as other_user_id,
        u.username as other_user_name,
        k.content as last_message,
        k.timestamp as last_message_time,
        k.sender_id,
        (SELECT COUNT(*) FROM kites WHERE sender_id = u.id AND receiver_id = ? AND is_read = 0) as unread_count
      FROM (
        SELECT DISTINCT ON (other_id) *
        FROM (
          SELECT kites.*, CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS other_id
          FROM kites WHERE sender_id = ? OR receiver_id = ?
        ) mine
        ORDER BY other_id, timestamp DESC
      ) k
      JOIN users u ON u.id = k.other_id
      ORDER BY k.timestamp DESC
    `, [req.userId, req.userId, req.userId, req.userId]));
    // A mentee who asked for an anonymous mentorship shows as "Anonymous Mentee" to that mentor.
    const anon = await anonymousMenteeIds(req.userId);
    const blocked = await blockedIds(req.userId);
    res.json(conversations
      .filter((c: any) => !blocked.has(c.other_user_id))
      .map((c: any) => (anon.has(c.other_user_id) ? { ...c, other_user_name: "Anonymous Mentee" } : c)));
  });

  app.get("/api/kites/thread/:otherUserId", requireAuth, async (req: any, res) => {
    if (await isBlockedBetween(req.userId, req.params.otherUserId)) return res.json([]);
    const messages = (await db.all(`
      SELECT k.*, u.username as sender_name
      FROM kites k
      JOIN users u ON k.sender_id = u.id
      WHERE (k.sender_id = ? AND k.receiver_id = ?)
         OR (k.sender_id = ? AND k.receiver_id = ?)
      ORDER BY k.timestamp ASC
    `, [req.userId, req.params.otherUserId, req.params.otherUserId, req.userId]));
    const anon = await anonymousMenteeIds(req.userId);
    res.json(messages.map((m: any) => (anon.has(m.sender_id) ? { ...m, sender_name: "Anonymous Mentee" } : m)));
  });

  app.post("/api/kites/read/:otherUserId", requireAuth, async (req: any, res) => {
    (await db.run(`
      UPDATE kites 
      SET is_read = 1, read_at = CURRENT_TIMESTAMP 
      WHERE sender_id = ? AND receiver_id = ? AND is_read = 0
    `, [req.params.otherUserId, req.userId]));
    res.json({ success: true });
  });

  app.get("/api/kites", requireAuth, async (req: any, res) => {
    const kites = (await db.all(`
      SELECT k.id, k.content, k.timestamp as time, u.username as "from", k.sender_id
      FROM kites k
      JOIN users u ON k.sender_id = u.id
      WHERE k.receiver_id = ?
      ORDER BY k.timestamp DESC
    `, [req.userId]));
    const anon = await anonymousMenteeIds(req.userId);
    const blocked = await blockedIds(req.userId);
    res.json(kites
      .filter((k: any) => !blocked.has(k.sender_id))
      .map((k: any) => (anon.has(k.sender_id) ? { ...k, from: "Anonymous Mentee" } : k)));
  });

  app.post("/api/kites", requireAuth, requireAgreements, async (req: any, res) => {
    const { receiverId, content } = req.body || {};
    if (typeof receiverId !== "string" || !receiverId) return res.status(400).json({ error: "Missing receiverId" });
    if (receiverId === req.userId) return res.status(400).json({ error: "You can't send a kite to yourself." });
    if (typeof content !== "string" || !content.trim()) return res.status(400).json({ error: "Message is empty." });
    if (content.trim().length > 4000) return res.status(400).json({ error: "Message is too long (4000 characters max)." });
    const receiver = (await db.get("SELECT id FROM users WHERE id = ? AND (is_suspended = 0 OR is_suspended IS NULL)", [receiverId])) as any;
    if (!receiver) return res.status(404).json({ error: "Member not found" });
    if (await isBlockedBetween(req.userId, receiverId)) return res.status(403).json({ error: "You can't send kites to this member." });
    // Kites from a mentee to the mentor they asked anonymously stay anonymous.
    const isAnonymous = !!(await db.get("SELECT 1 FROM mentorships WHERE mentor_id = ? AND mentee_id = ? AND is_anonymous = 1", [receiverId, req.userId]));
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO kites (id, sender_id, receiver_id, content, is_anonymous) VALUES (?, ?, ?, ?, ?)", [id, req.userId, receiverId, content.trim(), isAnonymous ? 1 : 0]));
    
    const sender = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    const notifId = crypto.randomUUID();
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, receiverId, 'kite', isAnonymous ? "New anonymous guidance kite received." : `New kite from ${sender.username}`, 'kites']));

    // Best-effort FCM push (env-gated, generic payload with no message
    // content or sender name). Dead tokens are pruned.
    void (async () => {
      const config = fcmConfigFromEnv(process.env);
      if (!config) return;
      const rows = (await db.all("SELECT token FROM push_tokens WHERE user_id = ?", [receiverId])) as any[];
      const dead = await sendPushToTokens(config, rows.map((r) => r.token), kitePushNotice());
      for (const deadToken of dead) await db.run("DELETE FROM push_tokens WHERE token = ?", [deadToken]);
    })().catch((err) => console.error("[push] kite push failed:", err?.message || err));

    res.json({ success: true });
  });

  // FCM device tokens: a member registers only their own device, and can
  // unregister it. Tokens are deleted with the account (FK cascade).
  app.post("/api/push/tokens", requireAuth, async (req: any, res) => {
    const { token, platform } = req.body || {};
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) {
      return res.status(400).json({ error: "Invalid push token" });
    }
    const safePlatform = ["android", "ios", "web"].includes(platform) ? platform : "android";
    await db.run(
      "INSERT INTO push_tokens (token, user_id, platform) VALUES (?, ?, ?) ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = now()",
      [token, req.userId, safePlatform],
    );
    res.json({ success: true });
  });

  app.delete("/api/push/tokens", requireAuth, async (req: any, res) => {
    const { token } = req.body || {};
    if (typeof token !== "string" || !token) return res.status(400).json({ error: "Missing push token" });
    await db.run("DELETE FROM push_tokens WHERE token = ? AND user_id = ?", [token, req.userId]);
    res.json({ success: true });
  });

  app.get("/api/parole-officers", requireAuth, async (req: any, res) => {
    const officers = (await db.all("SELECT * FROM parole_officers WHERE user_id = ? ORDER BY name ASC", [req.userId]));
    res.json(officers);
  });

  app.post("/api/parole-officers", requireAuth, async (req: any, res) => {
    const { name, agency, phone, district } = req.body;
    // Optional supervision details (the parole tools carried over from Google AI Connect use them).
    const opt = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const b = req.body || {};
    const id = crypto.randomUUID();
    (await db.run(
      "INSERT INTO parole_officers (id, user_id, name, agency, phone, district, email, parole_number, supervision_level, curfew_time, travel_restrictions, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, req.userId, name, agency, phone, district, opt(b.email, 200), opt(b.parole_number, 60), opt(b.supervision_level, 60), opt(b.curfew_time, 40), opt(b.travel_restrictions, 500), opt(b.notes, 2000)],
    ));
    
    const notifId = crypto.randomUUID();
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, req.userId, 'po_update', `Added new parole officer: ${name}`, 'tools']));

    res.json({ success: true, officer: await db.get("SELECT * FROM parole_officers WHERE id = ?", [id]) });
  });

  app.delete("/api/parole-officers/:id", requireAuth, async (req: any, res) => {
    (await db.run("DELETE FROM parole_officers WHERE id = ? AND user_id = ?", [req.params.id, req.userId]));
    res.json({ success: true });
  });

  // Forum Routes
  app.get("/api/threads", requireAuth, async (req: any, res) => {
    const threads = (await db.all(`
      SELECT t.*, u.username as author_name,
      (SELECT COUNT(*) FROM replies WHERE thread_id = t.id) as reply_count
      FROM threads t
      JOIN users u ON t.author_id = u.id
      ORDER BY t.timestamp DESC
    `));
    res.json(threads);
  });

  app.post("/api/threads", requireAuth, requireAgreements, async (req: any, res) => {
    const { title, content, category } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO threads (id, author_id, title, content, category) VALUES (?, ?, ?, ?, ?)", [id, req.userId, title, content, category || 'general']));
    res.json({ success: true, id });
  });

  app.get("/api/threads/:id", requireAuth, async (req: any, res) => {
    const thread = (await db.get(`
      SELECT t.*, u.username as author_name,
        CASE WHEN u.hide_history = 1 THEN 'Hidden' ELSE u.facility END as author_history,
        CASE WHEN u.hide_location = 1 THEN 'Hidden' ELSE u.location END as author_location
      FROM threads t
      JOIN users u ON t.author_id = u.id
      WHERE t.id = ?
    `, [req.params.id]));

    if (!thread) return res.status(404).json({ error: "Not found" });

    const replies = (await db.all(`
      SELECT r.*, u.username as author_name
      FROM replies r
      JOIN users u ON r.author_id = u.id
      WHERE r.thread_id = ?
      ORDER BY r.timestamp ASC
    `, [req.params.id]));

    res.json({ thread, replies });
  });

  app.post("/api/threads/:id/flag", requireAuth, async (req: any, res) => {
    (await db.run("UPDATE threads SET is_flagged = 1 WHERE id = ?", [req.params.id]));
    res.json({ success: true });
  });

  app.post("/api/threads/:id/replies", requireAuth, requireAgreements, async (req: any, res) => {
    const { content } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO replies (id, thread_id, author_id, content) VALUES (?, ?, ?, ?)", [id, req.params.id, req.userId, content]));
    
    const thread = (await db.get("SELECT author_id, title FROM threads WHERE id = ?", [req.params.id])) as any;
    if (thread && thread.author_id !== req.userId) {
      const replier = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
      const notifId = crypto.randomUUID();
      (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, thread.author_id, 'reply', `${replier.username} replied to your thread "${thread.title}"`, 'forum']));
    }

    res.json({ success: true });
  });

  // Notification Routes
  app.post("/api/replies/:id/flag", requireAuth, async (req: any, res) => {
    (await db.run("UPDATE replies SET is_flagged = 1 WHERE id = ?", [req.params.id]));
    res.json({ success: true });
  });

  app.get("/api/notifications", requireAuth, async (req: any, res) => {
    // Members who turned on wellness reminders get one nudge at most every 12 hours,
    // and only when they haven't written in their journal in the last day.
    try {
      const u = (await db.get("SELECT wellness_reminders FROM users WHERE id = ?", [req.userId])) as any;
      if (u && u.wellness_reminders === 1) {
        const recent = await db.get("SELECT id FROM notifications WHERE user_id = ? AND type = 'wellness_reminder' AND \"timestamp\" > now() - interval '12 hours'", [req.userId]);
        const journaled = recent ? null : await db.get("SELECT id FROM wellness_journals WHERE user_id = ? AND created_at > now() - interval '1 day'", [req.userId]);
        if (!recent && !journaled) {
          await db.run("INSERT INTO notifications (id, user_id, type, content, link, is_read) VALUES (?, ?, 'wellness_reminder', ?, 'mental-health', 0)", [crypto.randomUUID(), req.userId, "Daily Reflection: Take a moment for yourself. Write a journal page or run a brief breathing exercise in your Wellness Room."]);
        }
      }
    } catch (err) {
      console.error("Error generating wellness reminder:", err);
    }
    const notifications = (await db.all("SELECT * FROM notifications WHERE user_id = ? ORDER BY timestamp DESC LIMIT 50", [req.userId]));
    res.json(notifications);
  });

  app.put("/api/notifications/:id/read", requireAuth, async (req: any, res) => {
    (await db.run("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?", [req.params.id, req.userId]));
    res.json({ success: true });
  });

  app.put("/api/notifications/read-all", requireAuth, async (req: any, res) => {
    (await db.run("UPDATE notifications SET is_read = 1 WHERE user_id = ?", [req.userId]));
    res.json({ success: true });
  });

  // Global Search Route
  app.get("/api/search", requireAuth, async (req: any, res) => {
    const q = req.query.q;
    if (!q || typeof q !== 'string') return res.json({ users: [], jobs: [], housing: [], posts: [], stories: [] });
    
    const likeQ = `%${q}%`;
    const users = (await db.all("SELECT id, username as name, bio, location FROM users WHERE username ILIKE ? OR bio ILIKE ? OR location ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ]));
    const jobs = (await db.all("SELECT id, title, company, location FROM jobs WHERE title ILIKE ? OR company ILIKE ? OR description ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ]));
    const housing = (await db.all("SELECT id, name, type, location FROM housing WHERE name ILIKE ? OR description ILIKE ? OR location ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ]));
    const posts = (await db.all("SELECT id, title, content, category FROM threads WHERE title ILIKE ? OR content ILIKE ? LIMIT 10", [likeQ, likeQ]));
    const stories = (await db.all("SELECT id, title, author_name, role, content, category, tags, time_served, years_free FROM testimonials WHERE title ILIKE ? OR content ILIKE ? OR author_name ILIKE ? OR tags ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ, likeQ]));
    
    res.json({ users, jobs, housing, posts, stories });
  });

  // Admin Routes
  const requireRole = (allowedRoles: string[]) => {
    return async (req: any, res: any, next: any) => {
      const user = (await db.get("SELECT role, is_admin FROM users WHERE id = ?", [req.userId])) as any;
      if (!user) return res.status(403).json({ error: "Forbidden" });
      
      const userRole = (user.role === 'user' && user.is_admin === 1) ? 'super_admin' : user.role;
      if (!allowedRoles.includes(userRole)) {
        return res.status(403).json({ error: "Forbidden: Insufficient permissions" });
      }
      
      req.userRole = userRole;
      next();
    };
  };

  app.get("/api/admin/stats", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const userCount = (await db.get("SELECT COUNT(*) as count FROM users")) as any;
    const jobCount = (await db.get("SELECT COUNT(*) as count FROM jobs")) as any;
    const housingCount = (await db.get("SELECT COUNT(*) as count FROM housing")) as any;
    const postCount = (await db.get("SELECT COUNT(*) as count FROM threads")) as any;

    res.json({
      users: userCount.count,
      jobs: jobCount.count,
      housing: housingCount.count,
      posts: postCount.count
    });
  });

  app.get("/api/admin/users", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const users = (await db.all("SELECT id, username as name, email, created_at, is_admin, is_mentor, role, is_suspended FROM users ORDER BY created_at DESC"));
    const mappedUsers = users.map((u: any) => ({
      ...u,
      role: u.role === 'user' && u.is_admin === 1 ? 'super_admin' : u.role
    }));
    res.json(mappedUsers);
  });

  app.put("/api/admin/users/:id/suspend", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const { suspend } = req.body;
    if (req.params.id === req.userId) return res.status(400).json({ error: "Cannot suspend yourself" });
    
    const targetUser = (await db.get("SELECT role, is_admin FROM users WHERE id = ?", [req.params.id])) as any;
    if (!targetUser) return res.status(404).json({ error: "User not found" });
    
    const targetRole = targetUser.role === 'user' && targetUser.is_admin === 1 ? 'super_admin' : targetUser.role;
    
    if (req.userRole === 'moderator' && ['admin', 'super_admin'].includes(targetRole)) {
      return res.status(403).json({ error: "Moderators cannot suspend admins" });
    }
    if (req.userRole === 'admin' && targetRole === 'super_admin') {
      return res.status(403).json({ error: "Admins cannot suspend super admins" });
    }
    
    (await db.run("UPDATE users SET is_suspended = ? WHERE id = ?", [suspend ? 1 : 0, req.params.id]));
    
    // Log the action
    (await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, suspend ? 'suspend_user' : 'unsuspend_user', 'user', req.params.id]));
    
    res.json({ success: true });
  });

  app.get("/api/admin/flagged", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const threads = (await db.all("SELECT t.id, t.title, t.content, t.category, t.timestamp, u.username as author_name, 'thread' as type FROM threads t JOIN users u ON t.author_id = u.id WHERE t.is_flagged = 1 ORDER BY t.timestamp DESC"));
    const replies = (await db.all("SELECT r.id, r.content, r.timestamp, u.username as author_name, 'reply' as type, r.thread_id FROM replies r JOIN users u ON r.author_id = u.id WHERE r.is_flagged = 1 ORDER BY r.timestamp DESC"));
    res.json({ threads, replies });
  });

  app.post("/api/admin/flagged/:type/:id/dismiss", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    if (!['thread', 'reply'].includes(req.params.type)) return res.status(400).json({ error: "Invalid type" });
    if (req.params.type === 'thread') {
      (await db.run("UPDATE threads SET is_flagged = 0 WHERE id = ?", [req.params.id]));
    } else {
      (await db.run("UPDATE replies SET is_flagged = 0 WHERE id = ?", [req.params.id]));
    }
    
    // Log the action
    (await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, 'dismiss_flag', req.params.type, req.params.id]));
    
    res.json({ success: true });
  });

  app.delete("/api/admin/flagged/:type/:id", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    if (!['thread', 'reply'].includes(req.params.type)) return res.status(400).json({ error: "Invalid type" });
    if (req.params.type === 'thread') {
      (await db.run(`DELETE FROM replies WHERE thread_id = ?`, [req.params.id]));
      (await db.run("DELETE FROM threads WHERE id = ?", [req.params.id]));
    } else {
      (await db.run("DELETE FROM replies WHERE id = ?", [req.params.id]));
    }
    
    // Log the action
    (await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, 'delete_content', req.params.type, req.params.id]));
    
    res.json({ success: true });
  });

  app.get("/api/admin/logs", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const logs = (await db.all(`
      SELECT l.*, u.username as moderator_name 
      FROM moderation_logs l
      LEFT JOIN users u ON l.moderator_id = u.id
      ORDER BY l.timestamp DESC
      LIMIT 100
    `));
    res.json(logs);
  });

  app.put("/api/admin/users/:id/role", requireAuth, requireRole(['super_admin']), async (req: any, res) => {
    const { role } = req.body;
    if (!['user', 'moderator', 'admin', 'super_admin'].includes(role)) {
      return res.status(400).json({ error: "Invalid role" });
    }
    if (req.params.id === req.userId) {
      return res.status(400).json({ error: "Cannot change your own role" });
    }
    (await db.run("UPDATE users SET role = ? WHERE id = ?", [role, req.params.id]));
    
    // Log the action
    (await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, 'change_role', 'user', req.params.id, JSON.stringify({ new_role: role })]));
    
    res.json({ success: true });
  });

  app.delete("/api/admin/users/:id", requireAuth, requireRole(['admin', 'super_admin']), async (req: any, res) => {
    if (req.params.id === req.userId) return res.status(400).json({ error: "Cannot delete yourself" });
    const userId = req.params.id;
    await deleteMember(userId);
    // Log the action
    (await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, 'delete_user', 'user', userId]));
    res.json({ success: true });
  });

  // Member reports, newest open ones first.
  app.get("/api/admin/reports", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "open";
    const rows = await db.all(`
      SELECT r.*, ru.username AS reporter_name, tu.username AS reported_name
      FROM reports r
      LEFT JOIN users ru ON ru.id = r.reporter_id
      LEFT JOIN users tu ON tu.id = r.reported_user_id
      WHERE r.status = ?
      ORDER BY r.created_at DESC
      LIMIT 200`, [status]);
    res.json(rows);
  });

  app.put("/api/admin/reports/:id", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    const { status } = req.body || {};
    if (!["open", "reviewing", "actioned", "dismissed"].includes(status)) return res.status(400).json({ error: "Unknown status" });
    const r = await db.run("UPDATE reports SET status = ? WHERE id = ?", [status, req.params.id]);
    if (!r.changes) return res.status(404).json({ error: "Report not found" });
    await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, `report_${status}`, 'report', req.params.id]);
    res.json({ success: true });
  });

  app.delete("/api/admin/jobs/:id", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    (await db.run("DELETE FROM jobs WHERE id = ?", [req.params.id]));
    res.json({ success: true });
  });

  app.delete("/api/admin/housing/:id", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    (await db.run("DELETE FROM housing WHERE id = ?", [req.params.id]));
    res.json({ success: true });
  });

  app.delete("/api/admin/posts/:id", requireAuth, requireRole(['moderator', 'admin', 'super_admin']), async (req: any, res) => {
    (await db.run("DELETE FROM replies WHERE thread_id = ?", [req.params.id]));
    (await db.run("DELETE FROM threads WHERE id = ?", [req.params.id]));
    res.json({ success: true });
  });

  // --- Success stories (visible to every signed-in member) ---
  const STORY_LIMITS: Record<string, number> = { author_name: 60, title: 200, role: 120, category: 40, advice: 2000, time_served: 60, years_free: 60, tags: 300 };
  const isModerator = async (userId: string) => {
    const u = (await db.get("SELECT role, is_admin FROM users WHERE id = ?", [userId])) as any;
    return !!u && (u.is_admin === 1 || ['moderator', 'admin', 'super_admin'].includes(u.role));
  };

  // Daily check-ins, parole check-ins, test logs, meetups, Safe Walk and achievements
  // (carried over from Google AI Connect).
  registerReentryTools(app, { db, requireAuth, requireAgreements, isModerator, isBlockedBetween, blockedIds });
  // Court dates and cellies, folded in from felonapp.
  registerFelonappFeatures(app, { db, requireAuth, blockedIds });

  app.get("/api/testimonials", requireAuth, async (req: any, res) => {
    const stories = (await db.all(`
      SELECT t.*, EXISTS (SELECT 1 FROM testimonial_likes l WHERE l.testimonial_id = t.id AND l.user_id = ?) AS liked_by_me
      FROM testimonials t ORDER BY t.created_at DESC LIMIT 200
    `, [req.userId])) as any[];
    const comments = stories.length
      ? ((await db.all(`SELECT * FROM testimonial_comments WHERE testimonial_id IN (${stories.map(() => "?").join(", ")}) ORDER BY created_at ASC`, stories.map((t) => t.id))) as any[])
      : [];
    res.json(stories.map((t) => ({ ...t, comments: comments.filter((c) => c.testimonial_id === t.id) })));
  });

  app.post("/api/testimonials", requireAuth, requireAgreements, async (req: any, res) => {
    const body = req.body || {};
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!content) return res.status(400).json({ error: "Story narrative content is required" });
    if (content.length > 10000) return res.status(400).json({ error: "Stories can be at most 10,000 characters" });
    const fields: Record<string, string | null> = {};
    for (const [key, max] of Object.entries(STORY_LIMITS)) {
      const v = body[key];
      if (v !== undefined && v !== null && typeof v !== "string") return res.status(400).json({ error: `${key} must be text` });
      fields[key] = typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
    }
    const member = (await db.get("SELECT username, avatar_url FROM users WHERE id = ?", [req.userId])) as any;
    const id = crypto.randomUUID();
    await db.run(
      "INSERT INTO testimonials (id, user_id, author_name, title, content, role, category, advice, time_served, years_free, tags, avatar_url, likes_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
      [id, req.userId, fields.author_name || member?.username || "Anonymous Member", fields.title || "My Journey Forward", content, fields.role || "Re-entry Alumnus",
       fields.category || "general", fields.advice, fields.time_served, fields.years_free, fields.tags, member?.avatar_url || null],
    );
    res.json({ success: true, id });
  });

  // The author, or a moderator, can take a story down.
  app.delete("/api/testimonials/:id", requireAuth, async (req: any, res) => {
    const story = (await db.get("SELECT id, user_id FROM testimonials WHERE id = ?", [req.params.id])) as any;
    if (!story) return res.status(404).json({ error: "Story not found" });
    if (story.user_id !== req.userId && !(await isModerator(req.userId))) {
      return res.status(403).json({ error: "Not authorized to delete this story" });
    }
    await db.run("DELETE FROM testimonials WHERE id = ?", [story.id]);
    if (story.user_id !== req.userId) {
      await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, 'delete_content', 'testimonial', story.id]);
    }
    res.json({ success: true });
  });

  // One like per member: liking again leaves the count as it is.
  app.post("/api/testimonials/:id/like", requireAuth, async (req: any, res) => {
    const story = await db.get("SELECT id FROM testimonials WHERE id = ?", [req.params.id]);
    if (!story) return res.status(404).json({ error: "Success story not found" });
    const added = await db.run("INSERT INTO testimonial_likes (testimonial_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", [req.params.id, req.userId]);
    if (added.changes > 0) await db.run("UPDATE testimonials SET likes_count = COALESCE(likes_count, 0) + 1 WHERE id = ?", [req.params.id]);
    const row = (await db.get("SELECT COALESCE(likes_count, 0) as likes_count FROM testimonials WHERE id = ?", [req.params.id])) as any;
    res.json({ success: true, likes_count: row.likes_count, liked: true });
  });

  app.post("/api/testimonials/:id/comments", requireAuth, requireAgreements, async (req: any, res) => {
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) return res.status(400).json({ error: "Comment content is required" });
    if (content.length > 2000) return res.status(400).json({ error: "Comments can be at most 2,000 characters" });
    const story = await db.get("SELECT id FROM testimonials WHERE id = ?", [req.params.id]);
    if (!story) return res.status(404).json({ error: "Success story not found" });
    // Comments carry the member's own name, so nobody can comment as someone else.
    const member = (await db.get("SELECT username, avatar_url FROM users WHERE id = ?", [req.userId])) as any;
    await db.run("INSERT INTO testimonial_comments (id, testimonial_id, user_id, author_name, content, avatar_url) VALUES (?, ?, ?, ?, ?, ?)", [crypto.randomUUID(), req.params.id, req.userId, member?.username || "Member", content, member?.avatar_url || null]);
    const comments = await db.all("SELECT * FROM testimonial_comments WHERE testimonial_id = ? ORDER BY created_at ASC", [req.params.id]);
    res.json({ success: true, comments });
  });

  // --- Wellness journal (private to each member) ---
  app.get("/api/wellness/journals", requireAuth, async (req: any, res) => {
    res.json(await db.all("SELECT * FROM wellness_journals WHERE user_id = ? ORDER BY created_at DESC", [req.userId]));
  });

  app.post("/api/wellness/journals", requireAuth, async (req: any, res) => {
    const { title, content, prompt, stress_level } = req.body || {};
    if (typeof content !== "string" || !content.trim()) return res.status(400).json({ error: "Journal entry is required" });
    if (content.length > 20000) return res.status(400).json({ error: "Journal entries can be at most 20,000 characters" });
    for (const [name, v, max] of [["title", title, 200], ["prompt", prompt, 1000]] as const) {
      if (v !== undefined && v !== null && (typeof v !== "string" || v.length > max)) return res.status(400).json({ error: `${name} is too long` });
    }
    const stress = stress_level === undefined || stress_level === null ? 3 : Number(stress_level);
    if (!Number.isInteger(stress) || stress < 1 || stress > 5) return res.status(400).json({ error: "Stress level must be 1 to 5" });
    const id = crypto.randomUUID();
    await db.run("INSERT INTO wellness_journals (id, user_id, title, content, prompt, stress_level) VALUES (?, ?, ?, ?, ?, ?)", [id, req.userId, title || "Daily Reflection", content, prompt || "", stress]);
    res.json({ success: true, id });
  });

  // --- Resource bookmarks (private) and community ratings (shared) ---
  const RESOURCE_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

  async function resourceRatingSummaries(currentUserId: string, resourceId?: string) {
    const rows = (await db.all(
      `SELECT id, resource_id, user_id, user_name, rating, verified_reliable, review_note, updated_at FROM resource_ratings ${resourceId ? "WHERE resource_id = ?" : ""} ORDER BY updated_at DESC`,
      resourceId ? [resourceId] : [],
    )) as any[];
    const map: Record<string, any> = {};
    for (const r of rows) {
      const m = (map[r.resource_id] ||= { resource_id: r.resource_id, sum: 0, average_rating: 0, total_ratings: 0, verified_count: 0, user_rating: null, user_verified: true, user_note: "", reviews: [] });
      m.sum += Number(r.rating);
      m.total_ratings += 1;
      if (r.verified_reliable === 1) m.verified_count += 1;
      if (r.user_id === currentUserId) {
        m.user_rating = Number(r.rating);
        m.user_verified = r.verified_reliable === 1;
        m.user_note = r.review_note || "";
      }
      if (m.reviews.length < 8) {
        m.reviews.push({ id: r.id, resource_id: r.resource_id, user_name: r.user_name, rating: Number(r.rating), verified_reliable: r.verified_reliable === 1, review_note: r.review_note || "", updated_at: r.updated_at, is_mine: r.user_id === currentUserId });
      }
    }
    for (const m of Object.values(map)) {
      m.average_rating = Math.round((m.sum / m.total_ratings) * 10) / 10;
      delete m.sum;
    }
    return map;
  }

  app.get("/api/resources/ratings", requireAuth, async (req: any, res) => {
    res.json(await resourceRatingSummaries(req.userId));
  });

  app.post("/api/resources/:resourceId/rate", requireAuth, async (req: any, res) => {
    const resourceId = String(req.params.resourceId || "").trim();
    const rating = Number(req.body?.rating);
    if (!RESOURCE_ID.test(resourceId)) return res.status(400).json({ error: "Missing or invalid resource ID" });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: "Rating must be an integer between 1 and 5" });
    const verified = req.body?.verified_reliable === false ? 0 : 1;
    const note = typeof req.body?.review_note === "string" ? req.body.review_note.trim().slice(0, 400) : "";
    const member = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    await db.run(`
      INSERT INTO resource_ratings (id, resource_id, user_id, user_name, rating, verified_reliable, review_note) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (resource_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, verified_reliable = EXCLUDED.verified_reliable,
        review_note = EXCLUDED.review_note, user_name = EXCLUDED.user_name, updated_at = now()
    `, [crypto.randomUUID(), resourceId, req.userId, member?.username || "Community Member", rating, verified, note]);
    const summaries = await resourceRatingSummaries(req.userId, resourceId);
    res.json({ success: true, summary: summaries[resourceId] });
  });

  const listBookmarks = (userId: string) =>
    db.all("SELECT id, resource_id, resource_type, resource_title, created_at FROM resource_bookmarks WHERE user_id = ? ORDER BY created_at DESC", [userId]);

  app.get("/api/resources/bookmarks", requireAuth, async (req: any, res) => {
    res.json(await listBookmarks(req.userId));
  });

  app.post("/api/resources/bookmarks/toggle", requireAuth, async (req: any, res) => {
    const resourceId = String(req.body?.resource_id || "").trim();
    if (!RESOURCE_ID.test(resourceId)) return res.status(400).json({ error: "Missing or invalid resource_id" });
    const type = String(req.body?.resource_type || "Resource").trim().slice(0, 60) || "Resource";
    const title = String(req.body?.resource_title || "Saved Resource").trim().slice(0, 200) || "Saved Resource";
    const removed = await db.run("DELETE FROM resource_bookmarks WHERE user_id = ? AND resource_id = ?", [req.userId, resourceId]);
    if (removed.changes === 0) {
      await db.run("INSERT INTO resource_bookmarks (id, user_id, resource_id, resource_type, resource_title) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, resource_id) DO NOTHING", [crypto.randomUUID(), req.userId, resourceId, type, title]);
    }
    res.json({ success: true, bookmarked: removed.changes === 0, bookmarks: await listBookmarks(req.userId) });
  });

  // --- Case Tracker ---
  app.get("/api/cases", requireAuth, async (req: any, res) => {
    const events = (await db.all("SELECT * FROM case_events WHERE user_id = ? ORDER BY event_date DESC, created_at DESC", [req.userId]));
    res.json(events);
  });

  app.post("/api/cases", requireAuth, async (req: any, res) => {
    const { title, description, event_date, category } = req.body;
    if (!title) return res.status(400).json({ error: "Missing fields" });
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO case_events (id, user_id, title, description, event_date, category) VALUES (?, ?, ?, ?, ?, ?)", [id, req.userId, title, description, event_date, category || "General"]));
    const event = (await db.get("SELECT * FROM case_events WHERE id = ?", [id]));
    res.status(201).json(event);
  });

  app.delete("/api/cases/:id", requireAuth, async (req: any, res) => {
    (await db.run("DELETE FROM case_events WHERE id = ? AND user_id = ?", [req.params.id, req.userId]));
    res.json({ success: true });
  });

  // --- AI Assistant ---
  app.post("/api/assistant", requireAuth, aiLimiter, async (req: any, res) => {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: "No message provided" });
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.json({ reply: "I'm here to help with reentry resources, housing, jobs, legal aid, and community support. What do you need?" });
    }
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `You are a supportive assistant for The Yard — a community platform for formerly incarcerated people. Help with reentry: housing, jobs, legal aid, mental health, peer connection. Be warm and practical. Keep responses under 3 sentences.\n\nUser: ${message}` }] }]
        })
      });
      const data = await response.json() as any;
      const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || "I'm here to help — ask me about housing, jobs, legal resources, or community support.";
      res.json({ reply });
    } catch {
      res.json({ reply: "I'm here to help with reentry resources. Check the Resources tab for housing, jobs, and legal aid." });
    }
  });

  // AI chat endpoint (alias for /api/assistant — integrations guide)
  app.post("/api/chat", aiLimiter, async (req: any, res) => {
    const { message, context } = req.body;
    if (!message) return res.status(400).json({ error: "No message provided" });
    try {
      const reply = await (async () => {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) return "I'm here to help with reentry resources, housing, jobs, legal aid, and community support.";
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        // Same model setting as the other AI routes; the key goes in a header so it never lands in URL logs.
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: `You are a supportive assistant for The Yard. Context: ${context || 'general'}. Help with reentry. Be brief.\n\nUser: ${message}` }] }] }),
          signal: controller.signal
        });
        clearTimeout(timeout);
        if (!response.ok) throw new Error(`Gemini API error: ${response.status}`);
        const data = await response.json() as any;
        return data?.candidates?.[0]?.content?.parts?.[0]?.text || "I'm here to help — ask me about housing, jobs, legal resources, or community support.";
      })();
      res.json({ reply });
    } catch {
      res.json({ reply: "I'm here to help with reentry resources. Check the Resources tab for housing, jobs, and legal aid." });
    }
  });

  // --- Gemini tools (server-side; the client calls these instead of holding a key) ---
  app.post("/api/ai/docket-search", requireAuth, aiLimiter, async (req: any, res) => {
    const { state, query } = req.body || {};
    if (typeof state !== "string" || !state.trim() || state.length > 60) return res.status(400).json({ error: "State is required." });
    const q = typeof query === "string" ? query.slice(0, 500) : "";
    try {
      const response = await getGeminiClient().models.generateContent({
        model: GEMINI_MODEL,
        contents: `Find the official court docket or case search website for ${state}. Also search for cases related to: ${q || "criminal court dockets"}`,
        config: { tools: [{ googleSearch: {} }], abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) },
      });
      res.json({ text: response.text || "", candidates: response.candidates || [] });
    } catch (err: any) {
      console.error("AI docket search error:", err?.message);
      const e = geminiErrorStatus(err);
      res.status(e.status).json({ error: e.message });
    }
  });

  app.post("/api/ai/estimate-sentence", requireAuth, aiLimiter, async (req: any, res) => {
    const { crimeDetails } = req.body || {};
    if (typeof crimeDetails !== "string" || !crimeDetails.trim() || crimeDetails.length > 4000) return res.status(400).json({ error: "Offense details are required." });
    try {
      const response = await getGeminiClient().models.generateContent({
        model: GEMINI_MODEL,
        contents: `Act as a legal information assistant. Based on the following crime details, provide a rough estimate of potential sentencing ranges based on common state and federal guidelines. Include a strong disclaimer that this is NOT legal advice. Details: ${crimeDetails}`,
        config: { abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) },
      });
      res.json({ text: response.text || "" });
    } catch (err: any) {
      console.error("AI sentence estimate error:", err?.message);
      const e = geminiErrorStatus(err);
      res.status(e.status).json({ error: e.message });
    }
  });

  app.post("/api/ai/self-help", requireAuth, aiLimiter, async (req: any, res) => {
    const { topic } = req.body || {};
    if (typeof topic !== "string" || !topic.trim() || topic.length > 500) return res.status(400).json({ error: "Topic is required." });
    try {
      const response = await getGeminiClient().models.generateContent({
        model: GEMINI_MODEL,
        contents: `Provide a supportive, motivational, and practical self-help guide for someone recently released from prison focusing on: ${topic}. Include actionable steps and mental health resources.`,
        config: { abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) },
      });
      res.json({ text: response.text || "" });
    } catch (err: any) {
      console.error("AI self-help error:", err?.message);
      const e = geminiErrorStatus(err);
      res.status(e.status).json({ error: e.message });
    }
  });

  // AI Guide: the in-app assistant that knows the site's tabs and can suggest where to go.
  // Takes the recent conversation ({ role, text } turns) and answers { text, suggestedTabs }.
  const GUIDE_TABS = ['yard', 'mentorship', 'kites', 'resources', 'forum', 'opportunities', 'tools', 'mental-health', 'studio', 'workspace', 'cases', 'progress', 'calendar', 'vault', 'help', 'profile', 'expedition', 'ai-guide'];
  const GUIDE_INSTRUCTION = `You are "Yard Guide AI", a friendly assistant built into The Yard, a community platform for people coming home from incarceration.

Your roles:
1. Website guide: explain how each section works and where to click.
2. Tips and shortcuts: share practical tips, privacy controls and best practices for each feature.
3. General knowledge: answer everyday questions (re-entry advice, resumes, budgeting, study help and so on) clearly and briefly.

Site map (tab ids in backticks):
- \`yard\` The Yard: member directory, meet-up status, kites, mentorship profile survey.
- \`mentorship\` Mentorship: matching questionnaire, match scores, anonymous or direct requests, mentor reviews, shared milestones, video calls.
- \`kites\` Kites: private messages between members.
- \`resources\` Resources: mental health and self-help, court dockets, sentence estimator, parole contacts and UA check-in guide, bookmarks, community ratings, nearby services map.
- \`forum\` Forum: discussions, community guidelines and Success Stories.
- \`opportunities\` Opportunities: felony-friendly jobs, housing, job application tracker.
- \`tools\` Legal Tools: court docket lookup and sentence reference.
- \`mental-health\` Wellness: check-ins, journal, breathing tools, reminders.
- \`cases\` Case Tracker; \`progress\` Progress Tracker; \`calendar\` Calendar; \`vault\` The Vault (documents); \`workspace\` Google Workspace; \`help\` Help Center; \`profile\` Profile; \`studio\` Studio Settings; \`expedition\` Expedition profile.

When you recommend pages, end your answer with up to 3 markers in this exact form: [NAV:tab_id|Button Label]
For Success Stories use [NAV:forum:stories|Open Success Stories].

Be warm, clear and well structured. Never invent personal details about the member. For legal or medical topics give general information and suggest a licensed attorney or healthcare professional.`;

  app.post("/api/ai/chat", requireAuth, aiLimiter, async (req: any, res) => {
    const { messages, activeTab } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Please provide at least one message." });
    }
    const contents = messages.slice(-16).map((m: any) => ({
      role: m?.role === "model" ? "model" : "user",
      parts: [{ text: String(m?.text ?? "").slice(0, 4000) }],
    }));
    if (contents.every((c: any) => !c.parts[0].text.trim())) return res.status(400).json({ error: "Please type a message." });
    const tabNote = typeof activeTab === "string" && GUIDE_TABS.includes(activeTab) ? `\n\nThe member is currently on the "${activeTab}" tab.` : "";
    try {
      const response = await getGeminiClient().models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: { systemInstruction: GUIDE_INSTRUCTION + tabNote, abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) },
      });
      const raw = (response.text || "").trim();
      const navRegex = /\[NAV:([a-z0-9-]+)(?::([a-z0-9-]+))?\|([^\]]{1,60})\]/gi;
      const suggestedTabs: { tab: string; subTab?: string; label: string }[] = [];
      let match: RegExpExecArray | null;
      while ((match = navRegex.exec(raw)) !== null) {
        const tab = match[1].toLowerCase();
        const subTab = match[2] ? match[2].toLowerCase() : undefined;
        // Only tabs the app really has become buttons.
        if (GUIDE_TABS.includes(tab) && suggestedTabs.length < 3 && !suggestedTabs.some((t) => t.tab === tab && t.subTab === subTab)) {
          suggestedTabs.push({ tab, subTab, label: match[3].trim() });
        }
      }
      res.json({ text: raw.replace(navRegex, "").trim(), suggestedTabs });
    } catch (err: any) {
      console.error("AI chat error:", err?.message);
      const e = geminiErrorStatus(err);
      res.status(e.status).json({ error: e.message });
    }
  });

  // Any database or server error in an API route answers with JSON, not an HTML page.
  app.use("/api", (err: any, _req: any, res: any, next: any) => {
    if (res.headersSent) return next(err);
    console.error(err);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  });

  // Vite middleware for development
  const httpServer = http.createServer(app);
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      // HMR's WebSocket shares the app's HTTP server and port instead of Vite's fixed 24678,
      // so two dev servers on one machine don't collide.
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Production static serving
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("/{*splat}", async (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
