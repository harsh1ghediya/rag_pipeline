import { createApp } from "./app.js";
import { config } from "./config/index.js";
import { pool } from "./config/database.js";
import { pendingMigrations } from "./db/migrate.js";
import { recoverAfterRestart } from "./services/cleanup.service.js";
import { stopAllIngestion } from "./services/ingestion.service.js";
import { logError } from "./utils/errors.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

export async function startServer() {
    const pending = await pendingMigrations(pool);
    if (pending.length > 0) {
        throw new Error(`Database schema is not up to date (${pending.join(", ")}). Run: npm run migrate`);
    }
    await recoverAfterRestart();

    const server = createApp().listen(config.port, (error) => {
        if (error) {
            console.error(`Could not listen on port ${config.port}: ${error.message}`);
            process.exit(1);
        }
        console.log(`Server running on port ${config.port}`);
    });

    let stopping = false;
    const shutdown = async (signal) => {
        if (stopping) {
            return;
        }
        stopping = true;
        console.log(`${signal} received, shutting down`);
        setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
        try {
            // A document that is still processing is picked up by
            // recoverAfterRestart() on the next start.
            await Promise.all([
                new Promise((resolve) => server.close(resolve)),
                stopAllIngestion(),
            ]);
            await pool.end();
        } catch (error) {
            logError("shutdown", error);
            process.exitCode = 1;
        }
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}
