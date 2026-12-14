// Usage: npm run migrate
import "dotenv/config";
import { Client } from "pg";
import { parseDatabaseEnv } from "../src/config/env.js";
import { runMigrations } from "../src/db/migrate.js";

let client;
try {
    client = new Client(parseDatabaseEnv(process.env));
    await client.connect();
    const applied = await runMigrations(client);
    console.log(applied.length > 0 ? `Applied: ${applied.join(", ")}` : "Database is already up to date.");
} catch (error) {
    console.error(error.message || error.code);
    if (error.cause?.code === "42501") {
        console.error(
            "The database user lacks a required privilege. If it is the vector extension, " +
            "run CREATE EXTENSION vector; in this database once as a superuser, then retry."
        );
    }
    process.exitCode = 1;
} finally {
    await client?.end().catch(() => {});
}
