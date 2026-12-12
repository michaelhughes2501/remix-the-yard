# The Yard  Yardsite App

A social and utility platform for the formerly incarcerated to connect, find resources, navigate life after prison, and track legal cases. This application features a unified full-stack architecture built with **React**, **TypeScript**, **Tailwind CSS**, and **Express** with a **Postgres** database on Neon.

---

## 🚀 Speed-Run: Running in VS Code

Follow these 4 simple steps to run the application locally on your computer inside VS Code:

### 1. Prerequisite
Ensure you have Node.js (version 18 or above) installed on your system.

### 2. Install Dependencies
Open your VS Code terminal (`Ctrl + ~` or `Cmd + ~`) and install the project's npm packages:
```bash
npm install
```

### 3. Setup Environment Variables
Duplicate the `.env.example` file and save it as `.env`:
```bash
cp .env.example .env
```
Inside your new `.env` file, configure your variables (e.g., your generic or live `GEMINI_API_KEY`).

### 4. Direct Debugging or Starting
You have two easy options to start the application:

* **Option A: Simple Dev Server (No Debugger)**
  Run the dev server in the terminal:
  ```bash
  npm run dev
  ```

* **Option B: One-Click Debugging (With VS Code Debugger)**
  1. Go to the **Run and Debug** view in your VS Code sidebar (`Ctrl+Shift+D` or `Cmd+Shift+D`).
  2. Choose **"Debug Unified App (tsx)"** from the dropdown menu at the top.
  3. Press the green **Start Debugging** icon (or hit **F5**).
  4. Set breakpoints inside `server.ts` or any backend routers!

Once started, open your web browser to **`http://localhost:3000`** to interact with the application.

---

## ✨ Features

- **The Yard**: member directory, connections, "open to meet" status, mentorship profile survey and match scores.
- **Mentorship**: matching questionnaire, mentor matches, anonymous or named requests (a request always waits for the mentor to accept), mentor reviews (only from members the mentor accepted), a shared 6-step milestone tracker, and peer-to-peer video calls.
- **Kites**: private messages; kites inside an anonymous mentorship show the mentee as "Anonymous Mentee".
- **Forum**: discussions, community guidelines, and **Success Stories** (post a story, one like per member, comments).
- **Resources**: mental health and self-help, 50-state court dockets, sentence estimator, parole contacts and UA check-ins, private bookmarks, community 1-to-5 ratings, and a Nearby Services map.
- **Wellness**: private journal, breathing pacer, and optional daily reminders.
- **Opportunities**, **Legal Tools**, **Case Tracker**, **Progress Tracker**, **Calendar**, **The Vault** (documents, rename and re-file), **Workspace** (Google), **Help Center**, **Profile**.
- **AI Guide**: a floating assistant (and a full-page view) that answers questions and suggests which tab to open. All AI runs on the server; the Gemini key never reaches the browser.
- **Installable app**: a web manifest and a service worker that caches the app shell only (API data is never cached).

### Optional settings for these features
- `GEMINI_API_KEY` (and optional `GEMINI_MODEL`): AI Guide, docket search, sentence estimator and self-help guides. Without it those answer "not set up yet".
- `GOOGLE_MAPS_PLATFORM_KEY`: the Nearby Services map. It is a browser key built into the page, so restrict it to the site's address in Google Cloud Console. Set it for the build and on the server (the server then allows Google's Maps origins in its content security policy).
- Video calls use the browser's WebRTC with Google's public STUN servers; members on strict networks may need a TURN server, which is not set up.

### Schema for these features
`migrations/003_older_yard_features.sql` adds the success story, wellness, bookmark, rating, mentorship survey and review, and video call tables, plus the extra profile fields. It is additive and safe to run again: `DATABASE_URL_UNPOOLED=... npm run migrate`. `npm run import:sqlite` also copies these tables from an old `app.db`, skipping the old app's sample rows that point at no real member.

---

## 📁 Project Architecture & Structure

The codebase is simple and organized:

```text
├── .vscode/                 # VS Code Debugger Configurations
│   └── launch.json          # Preconfigured debug configurations (F5 runner)
├── src/                     # Client-Side Code (React SPA)
│   ├── components/          # React views: Kites, Forum, Case Tracker, Vault, etc.
│   ├── services/            # Firebase, Gemini API integration layers
│   ├── App.tsx              # Main React entrance and layout manager
│   ├── main.tsx             # DOM mounting entry point
│   └── types.ts             # Global TypeScript interface agreements
├── data/                    # Generated at local runtime
├── server.ts                # Full-Stack entry point (Express, APIs, Vite middleware)
├── vite.config.ts           # Bundler config (integrates tailwind, environment overrides)
├── firestore.rules          # Security rules for optional Firebase integration
├── package.json             # App manifest (scripts, dependencies)
└── README.md                # This instructions document
```

---

## 🛠️ Modifying the Application

### Adding Backend API endpoints
API endpoints are defined under `server.ts`. Any path starting with `/api` will be handled by Node/Express backend handlers. Other paths or frontend requests will automatically fall back to being served by custom **Vite middleware/assets** during development.

### Client-Side Hot-Reloads
The Express server loads the Vite configuration on dynamic boots. Modifying file contents inside `src/` automatically tells the browser to refresh or update changed modules safely.

### Local Database Checks
The data lives in Postgres on Neon, in the **The_yard** project. The schema is every file in `migrations/` (applied in name order), and `src/db.ts` holds the connection.

- **Production:** set `DATABASE_URL` (Neon's pooled connection string). The server refuses to start without it.
- **Create the tables:** `DATABASE_URL_UNPOOLED=... npm run migrate` (safe to run again).
- **Move old data:** `npm i --no-save better-sqlite3`, then `DATABASE_URL_UNPOOLED=... npm run import:sqlite -- data/app.db`. Run it on a Neon branch first.
- **Sign-in (Neon Auth):** set `NEON_AUTH_BASE_URL` on the server and `VITE_NEON_AUTH_URL` for the browser build (both the project's Neon Auth URL). Members sign up and sign in with their email; the server checks each request's Neon Auth token (`src/neon-auth.ts`) and creates the member's row on their first visit. Add the site's address under Neon Auth's trusted domains before going live; `localhost` is allowed already. Without these settings, the older username and password sign-in still works for local runs.
- **Files (Neon Object Storage):** set `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` and `STORAGE_BUCKET` (`uploads`). Uploaded documents and profile photos then go to the bucket (`src/storage.ts`) instead of the database. Get the values from Neon Console > Connect > Storage.
- **Local runs and tests:** without `DATABASE_URL`, the server uses PGlite, a Postgres that lives in memory, so nothing needs installing. Data is lost on restart. `npm test` runs every API module against it.

## Release readiness

| Check | Status |
|---|---|
| Shared authentication and permissions | ✅ Live: signed out and forged tokens 401, wrong password 401, member on admin routes 403, AI tool routes require sign-in. |
| Database migrations applied and tested | ✅ `npm run migrate` builds 27 tables on a fresh Postgres 16 and re-runs with no changes; each `migrations/*.sql` re-applies cleanly. |
| AI gateway and provider fallback | ✅ Without `GEMINI_API_KEY`: `/api/chat` answers with its built-in reply, `/api/ai/*` return 503 "not set up". `/api/chat` used a retired model name (`gemini-1.5-flash`) and put the key in the URL; it now uses `GEMINI_MODEL` and sends the key in a header. |
| Agent tool permissions | ✅ The Gemini tools are server-side only, behind `requireAuth` and the AI rate limiter. |
| Project-specific workflows | ✅ `npm test`: 17/17 (PGlite). |
| Required CI checks | ✅ locally — `ci.yml` now runs typecheck, tests, build, migrations twice and the Compose stack. GitHub Actions can't start while the account is billing-locked. |
| Security and dependency scans | ✅ `npm audit`: 0 vulnerabilities. |
| Docker images build | ✅ The image used to serve only `vite preview` (no API). It now runs `server.ts` with the built SPA; `docker compose up` (Postgres + migrate + app) returns 200 on `/` and registers a member. |
| Backups and restoration | ➖ Neon point-in-time restore / branches; not exercised from here. |
| Production deployment health checks | ➖ Not checked from this sandbox. |
| No unresolved critical/high defects | ✅ None open after the fixes above. |
| Documentation | ✅ README, CLAUDE.md (Docker, migrations). |
