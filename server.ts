import 'dotenv/config';
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import { createDb, isUniqueViolation } from "./src/db.ts";
import { neonAuthConfig, createTokenVerifier, baseUsername, type NeonAuthClaims } from "./src/neon-auth.ts";
import { createStorage, splitDataUrl } from "./src/storage.ts";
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
  return new GoogleGenAI({ apiKey });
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
  const devCspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-eval'", "'unsafe-inline'", "https://va.vercel-scripts.com"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    imgSrc: ["'self'", "data:", "blob:"],
    connectSrc: ["'self'", "https://*.googleapis.com", "ws:", "wss:", ...neonAuthOrigin],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    objectSrc: ["'none'"],
    frameSrc: ["'none'"],
  };
  const prodCspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    imgSrc: ["'self'", "data:", "blob:"],
    connectSrc: ["'self'", "https://*.googleapis.com", ...neonAuthOrigin],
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
    skip: (req) => req.originalUrl.startsWith("/api/auth/"),
  });

  app.use("/api/auth/login", authLimiter);
  app.use("/api/auth/register", authLimiter);
  app.use("/api/auth/forgot-password", authLimiter);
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
    const user = (await db.get("SELECT id, username, email, facility, location, bio, is_admin, role, avatar_url FROM users WHERE id = ?", [req.userId])) as any;
    if (user) {
      user.role = user.role === 'user' && user.is_admin === 1 ? 'super_admin' : user.role;
    }
    res.json({ user });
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
      
      // Wire up an email provider here before going to production.
      // Log reset token in dev only (never in prod logs). Wire up an email provider before production.
      if (process.env.NODE_ENV !== "production") {
        console.log(`[DEV] Password reset token for ${email}: ${resetToken}`);
      }
      res.json({ success: true, message: "If an account exists, a reset link has been sent." });
    } else {
      // Always return success to prevent email enumeration
      res.json({ success: true, message: "If an account exists, a reset link has been sent." });
    }
  });

  app.post("/api/auth/reset-password", async (req, res) => {
    const { token, newPassword } = req.body;
    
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
  app.get("/api/users", requireAuth, async (req: any, res) => {
    const users = (await db.all("SELECT id, username as name, facility as history, location, bio, is_mentor, hide_location, hide_history, is_admin, role, avatar_url FROM users WHERE id != ?", [req.userId]));
    // Filter out hidden fields
    const sanitizedUsers = users.map((u: any) => ({
      id: u.id,
      name: u.name,
      bio: u.bio,
      is_mentor: u.is_mentor,
      is_admin: u.is_admin,
      role: u.role === 'user' && u.is_admin === 1 ? 'super_admin' : u.role,
      history: u.hide_history ? "Hidden" : u.history,
      location: u.hide_location ? "Hidden" : u.location,
      avatar_url: u.avatar_url
    }));
    res.json(sanitizedUsers);
  });

  app.get("/api/users/profile", requireAuth, async (req: any, res) => {
    const user = (await db.get("SELECT id, username as name, facility as history, location, bio, is_mentor, hide_location, hide_history, is_admin, role, avatar_url FROM users WHERE id = ?", [req.userId]));
    if (user) {
      (user as any).role = (user as any).role === 'user' && (user as any).is_admin === 1 ? 'super_admin' : (user as any).role;
    }
    res.json(user);
  });

  app.put("/api/users/profile", requireAuth, async (req: any, res) => {
    const { history, location, bio, hide_location, hide_history, avatar_url } = req.body;
    if (avatar_url !== undefined) {
      (await db.run("UPDATE users SET facility = ?, location = ?, bio = ?, hide_location = ?, hide_history = ?, avatar_url = ? WHERE id = ?", [history, location, bio, hide_location ? 1 : 0, hide_history ? 1 : 0, avatar_url, req.userId]));
    } else {
      (await db.run("UPDATE users SET facility = ?, location = ?, bio = ?, hide_location = ?, hide_history = ? WHERE id = ?", [history, location, bio, hide_location ? 1 : 0, hide_history ? 1 : 0, req.userId]));
    }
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

  app.post("/api/connections", requireAuth, async (req: any, res) => {
    const { receiverId } = req.body;
    if (!receiverId) {
      return res.status(400).json({ error: "receiverId is required" });
    }
    if (receiverId === req.userId) {
      return res.status(400).json({ error: "Cannot connect to yourself" });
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
    const docs = (await db.all("SELECT id, title, category, file_name, file_type, created_at FROM documents WHERE user_id = ? ORDER BY created_at DESC", [req.userId]));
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
      (await db.run("INSERT INTO documents (id, user_id, title, category, file_name, file_type, file_data, storage_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, req.userId, title, category, file_name, file_type, header, key]));
    } else {
      (await db.run("INSERT INTO documents (id, user_id, title, category, file_name, file_type, file_data) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, req.userId, title, category, file_name, file_type, file_data]));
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
    res.json(mentors);
  });

  app.get("/api/mentorships", requireAuth, async (req: any, res) => {
    const mentorships = (await db.all(`
      SELECT m.*, 
             u1.username as mentor_name, 
             u2.username as mentee_name
      FROM mentorships m
      JOIN users u1 ON m.mentor_id = u1.id
      JOIN users u2 ON m.mentee_id = u2.id
      WHERE m.mentor_id = ? OR m.mentee_id = ?
      ORDER BY m.updated_at DESC
    `, [req.userId, req.userId]));
    res.json(mentorships);
  });

  app.post("/api/mentorships/request", requireAuth, async (req: any, res) => {
    const { mentorId, message } = req.body;
    
    // Check if already requested
    const existing = (await db.get("SELECT id FROM mentorships WHERE mentor_id = ? AND mentee_id = ? AND status IN ('pending', 'active')", [mentorId, req.userId]));
    if (existing) {
      return res.status(400).json({ error: "Mentorship already requested or active" });
    }

    const id = crypto.randomUUID();
    (await db.run("INSERT INTO mentorships (id, mentor_id, mentee_id, status) VALUES (?, ?, ?, 'pending')", [id, mentorId, req.userId]));
    
    const mentee = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    const notifId = crypto.randomUUID();
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, mentorId, 'mentorship_request', `${mentee.username} has requested you as a mentor.`, 'mentorship']));

    if (message && message.trim()) {
      const kiteId = crypto.randomUUID();
      (await db.run("INSERT INTO kites (id, sender_id, receiver_id, content) VALUES (?, ?, ?, ?)", [kiteId, req.userId, mentorId, message.trim()]));
      
      const kiteNotifId = crypto.randomUUID();
      (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [kiteNotifId, mentorId, 'kite', `New kite from ${mentee.username}`, 'kites']));
    }

    res.json({ success: true });
  });

  app.put("/api/mentorships/:id/status", requireAuth, async (req: any, res) => {
    const { status } = req.body; // active, completed, declined
    const mentorship = (await db.get("SELECT * FROM mentorships WHERE id = ?", [req.params.id])) as any;
    
    if (!mentorship) return res.status(404).json({ error: "Not found" });
    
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

    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, otherUserId, 'mentorship_update', `${actor.username} ${actionText}.`, 'mentorship']));

    res.json({ success: true });
  });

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
    res.json(conversations);
  });

  app.get("/api/kites/thread/:otherUserId", requireAuth, async (req: any, res) => {
    const messages = (await db.all(`
      SELECT k.*, u.username as sender_name
      FROM kites k
      JOIN users u ON k.sender_id = u.id
      WHERE (k.sender_id = ? AND k.receiver_id = ?)
         OR (k.sender_id = ? AND k.receiver_id = ?)
      ORDER BY k.timestamp ASC
    `, [req.userId, req.params.otherUserId, req.params.otherUserId, req.userId]));
    res.json(messages);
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
    res.json(kites);
  });

  app.post("/api/kites", requireAuth, async (req: any, res) => {
    const { receiverId, content } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO kites (id, sender_id, receiver_id, content) VALUES (?, ?, ?, ?)", [id, req.userId, receiverId, content]));
    
    const sender = (await db.get("SELECT username FROM users WHERE id = ?", [req.userId])) as any;
    const notifId = crypto.randomUUID();
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, receiverId, 'kite', `New kite from ${sender.username}`, 'kites']));

    res.json({ success: true });
  });

  app.get("/api/parole-officers", requireAuth, async (req: any, res) => {
    const officers = (await db.all("SELECT * FROM parole_officers WHERE user_id = ? ORDER BY name ASC", [req.userId]));
    res.json(officers);
  });

  app.post("/api/parole-officers", requireAuth, async (req: any, res) => {
    const { name, agency, phone, district } = req.body;
    const id = crypto.randomUUID();
    (await db.run("INSERT INTO parole_officers (id, user_id, name, agency, phone, district) VALUES (?, ?, ?, ?, ?, ?)", [id, req.userId, name, agency, phone, district]));
    
    const notifId = crypto.randomUUID();
    (await db.run("INSERT INTO notifications (id, user_id, type, content, link) VALUES (?, ?, ?, ?, ?)", [notifId, req.userId, 'po_update', `Added new parole officer: ${name}`, 'tools']));

    res.json({ success: true, officer: { id, user_id: req.userId, name, agency, phone, district } });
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

  app.post("/api/threads", requireAuth, async (req: any, res) => {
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

  app.post("/api/threads/:id/replies", requireAuth, async (req: any, res) => {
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
    if (!q || typeof q !== 'string') return res.json({ users: [], jobs: [], housing: [], posts: [] });
    
    const likeQ = `%${q}%`;
    const users = (await db.all("SELECT id, username as name, bio, location FROM users WHERE username ILIKE ? OR bio ILIKE ? OR location ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ]));
    const jobs = (await db.all("SELECT id, title, company, location FROM jobs WHERE title ILIKE ? OR company ILIKE ? OR description ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ]));
    const housing = (await db.all("SELECT id, name, type, location FROM housing WHERE name ILIKE ? OR description ILIKE ? OR location ILIKE ? LIMIT 10", [likeQ, likeQ, likeQ]));
    const posts = (await db.all("SELECT id, title, content, category FROM threads WHERE title ILIKE ? OR content ILIKE ? LIMIT 10", [likeQ, likeQ]));
    
    res.json({ users, jobs, housing, posts });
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
    
    // Delete user's replies
    (await db.run("DELETE FROM replies WHERE author_id = ?", [userId]));
    
    // Delete replies to user's threads
    (await db.run("DELETE FROM replies WHERE thread_id IN (SELECT id FROM threads WHERE author_id = ?)", [userId]));
    
    // Delete user's threads
    (await db.run("DELETE FROM threads WHERE author_id = ?", [userId]));
    
    // Delete user's documents, and their files in object storage
    await removeStoredFiles("user_id = ?", [userId]);
    (await db.run("DELETE FROM documents WHERE user_id = ?", [userId]));
    
    // Delete user's sessions
    (await db.run("DELETE FROM sessions WHERE user_id = ?", [userId]));
    
    // Delete user's password resets
    (await db.run("DELETE FROM password_resets WHERE user_id = ?", [userId]));
    
    // Delete user's parole officers
    (await db.run("DELETE FROM parole_officers WHERE user_id = ?", [userId]));
    
    // Delete user's notifications
    (await db.run("DELETE FROM notifications WHERE user_id = ?", [userId]));
    
    // Delete user's kites (messages)
    (await db.run("DELETE FROM kites WHERE sender_id = ? OR receiver_id = ?", [userId, userId]));
    
    // Delete user's mentorships
    (await db.run("DELETE FROM mentorships WHERE mentor_id = ? OR mentee_id = ?", [userId, userId]));
    
    // Delete user's jobs
    (await db.run("DELETE FROM jobs WHERE posted_by = ?", [userId]));
    
    // Delete user's housing
    (await db.run("DELETE FROM housing WHERE posted_by = ?", [userId]));
    
    // Finally, delete the user, and their Neon Auth account when sign-in runs there
    (await db.run("DELETE FROM users WHERE id = ?", [userId]));
    if (neonAuth) {
      await db.run('DELETE FROM neon_auth."user" WHERE id::text = ?', [userId]).catch((err) => console.error("Could not remove the Neon Auth account:", err));
    }
    
    // Log the action
    (await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES (?, ?, ?, ?, ?)", [crypto.randomUUID(), req.userId, 'delete_user', 'user', userId]));
    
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
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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

  // Any database or server error in an API route answers with JSON, not an HTML page.
  app.use("/api", (err: any, _req: any, res: any, next: any) => {
    if (res.headersSent) return next(err);
    console.error(err);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
