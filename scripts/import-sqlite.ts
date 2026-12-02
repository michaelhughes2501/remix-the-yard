// Copies every row from an old The Yard SQLite file (SQLite) into Postgres in one
// transaction. Run it on a Neon branch first, then on the real database:
//   npm i --no-save better-sqlite3
//   DATABASE_URL_UNPOOLED=postgres://... npm run import:sqlite -- data/app.db
// Rows whose primary key already exists are skipped, so re-running is safe.
// Columns that older app.db files never got (added by the old startup
// ALTER TABLEs) fall back to the Postgres column default.
import pg from "pg";

// Parent tables before the tables that point at them.
export const TABLE_ORDER = [
  "users", "password_resets", "sessions", "mentorships", "documents", "jobs", "housing",
  "kites", "parole_officers", "threads", "replies", "notifications", "job_applications",
  "legal_cases", "moderation_logs", "connections", "case_events",
  "testimonials", "testimonial_comments", "wellness_journals", "resource_bookmarks", "resource_ratings",
  "mentorship_surveys", "mentorship_reviews", "video_calls", "video_signals",
];
// The older app seeded sample ratings and reviews under made-up member ids
// ("seed-1", "seed-rev-1-0", ...). Those rows point at no real member, so they
// are skipped instead of failing the whole import.
const FOREIGN_KEY_VIOLATION = "23503";
const TIMESTAMP_COLUMNS = new Set(["created_at", "updated_at", "expires_at", "read_at", "timestamp"]);

// SQLite CURRENT_TIMESTAMP is UTC text with no zone: "2025-01-02 03:04:05".
export function toPg(column: string, value: unknown) {
  if (value === null || value === undefined) return null;
  if (TIMESTAMP_COLUMNS.has(column) && typeof value === "string" && !/[zZ]$|[+-]\d\d:?\d\d$/.test(value)) {
    return `${value.replace(" ", "T")}Z`;
  }
  return value;
}

async function main() {
  const file = process.argv[2];
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!file || !url) {
    console.error("Usage: DATABASE_URL_UNPOOLED=... npm run import:sqlite -- path/to/app.db");
    process.exit(1);
  }
  const { default: Database } = await import("better-sqlite3" as string);
  const sqlite = new Database(file, { readonly: true });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const table of TABLE_ORDER) {
      const exists = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) { console.log(`${table}: not in this SQLite file, skipped`); continue; }
      const { rows: pgCols } = await client.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
        [table],
      );
      const wanted = new Set(pgCols.map((c: any) => c.column_name));
      const sqliteCols = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => c.name).filter((c) => wanted.has(c));
      const rows = sqlite.prepare(`SELECT ${sqliteCols.map((c) => `"${c}"`).join(", ")} FROM ${table}`).all() as any[];
      const cols = sqliteCols.map((c) => `"${c}"`).join(", ");
      const placeholders = sqliteCols.map((_, i) => `$${i + 1}`).join(", ");
      let copied = 0;
      let orphaned = 0;
      for (const row of rows) {
        await client.query("SAVEPOINT row_copy");
        try {
          const r = await client.query(
            `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
            sqliteCols.map((c) => toPg(c, row[c])),
          );
          copied += r.rowCount ?? 0;
          await client.query("RELEASE SAVEPOINT row_copy");
        } catch (err: any) {
          if (err?.code !== FOREIGN_KEY_VIOLATION) throw err;
          await client.query("ROLLBACK TO SAVEPOINT row_copy");
          orphaned += 1;
        }
      }
      console.log(`${table}: ${rows.length} in SQLite, ${copied} copied${orphaned ? `, ${orphaned} skipped (no matching member)` : ""}`);
    }
    await client.query("COMMIT");
  } catch (err: any) {
    await client.query("ROLLBACK");
    console.error("Import failed, nothing was saved:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
    sqlite.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
