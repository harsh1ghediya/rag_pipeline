import { Pool } from "pg";
import { config } from "./index.js";

// One shared pool for the whole process.
export const pool = new Pool({
    ...config.database,
    connectionTimeoutMillis: 10_000,
});

// Idle clients can emit errors (e.g. database restart). Without a listener
// that would crash the process.
pool.on("error", (error) => {
    console.error("PostgreSQL idle client error:", error.code ?? error.message);
});

export async function withTransaction(work) {
    const client = await pool.connect();
    let connectionError;
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError) => {
            connectionError = rollbackError;
        });
        throw error;
    } finally {
        // Discard the connection instead of reusing it if ROLLBACK failed.
        client.release(connectionError);
    }
}
