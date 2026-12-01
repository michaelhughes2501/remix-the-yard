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
