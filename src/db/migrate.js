import { readdir, readFile } from "node:fs/promises";

const MIGRATIONS_DIR = new URL("./migrations/", import.meta.url);

// Arbitrary constant: makes concurrent migration runs wait for each other.
const ADVISORY_LOCK_ID = 727_100_001;

async function listMigrations() {
    const files = await readdir(MIGRATIONS_DIR);
    return files.filter((file) => file.endsWith(".sql")).sort();
}

async function listApplied(db) {
    const { rows } = await db.query("SELECT to_regclass('schema_migrations') AS name");
    if (!rows[0].name) {
        return new Set();
    }
    const applied = await db.query("SELECT name FROM schema_migrations");
    return new Set(applied.rows.map((row) => row.name));
}

export async function pendingMigrations(db) {
    const applied = await listApplied(db);
    return (await listMigrations()).filter((name) => !applied.has(name));
}

// Applies each pending migration in its own transaction. `client` must be a
// single connection, not a pool.
export async function runMigrations(client) {
    await client.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK_ID]);
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                name       TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
        `);

        const pending = await pendingMigrations(client);
        for (const name of pending) {
            const sql = await readFile(new URL(name, MIGRATIONS_DIR), "utf8");
            try {
                await client.query("BEGIN");
                await client.query(sql);
                await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw new Error(`Migration ${name} failed: ${error.message}`, { cause: error });
            }
        }
        return pending;
    } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_ID]);
    }
}
