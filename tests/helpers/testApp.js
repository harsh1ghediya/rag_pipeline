// Runs the real Express app against a real PostgreSQL + pgvector test database.
// Only the Gemini models are replaced. Requires TEST_DATABASE_URL.
import { mkdtempSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import bcrypt from "bcryptjs";

export const PASSWORD = "correct horse battery staple";
export const ORIGIN = "http://localhost:5173";
export const PAGE_LIMIT = 5;
export const TEXT_LIMIT = 60_000;

if (!process.env.TEST_DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL is not set. See \"Tests\" in the README.");
}
const url = new URL(process.env.TEST_DATABASE_URL);
const databaseName = url.pathname.slice(1);
if (!databaseName.endsWith("_test")) {
    // The tests delete data, so make it impossible to aim them at a real one.
    throw new Error('The test database name must end in "_test".');
}

const uploadDir = mkdtempSync(path.join(tmpdir(), "document-rag-test-"));

// Set before the app is imported. dotenv never overrides existing variables,
// so a developer's .env cannot leak into the tests.
Object.assign(process.env, {
    NODE_ENV: "test",
    FRONTEND_ORIGIN: ORIGIN,
    TRUST_PROXY: "0",
    APP_PASSWORD_HASH: bcrypt.hashSync(PASSWORD, 4),
    JWT_SECRET: "test-secret-test-secret-test-secret-1234",
    JWT_EXPIRES_IN: "1h",
    COOKIE_SECURE: "false",
    GOOGLE_API_KEY: "not-a-real-key",
    GEMINI_MODEL: "fake-model",
    GEMINI_EMBEDDING_MODEL: "gemini-embedding-001",
    DB_HOST: url.hostname,
    DB_PORT: url.port || "5432",
    DB_NAME: databaseName,
    DB_USER: decodeURIComponent(url.username),
    DB_PASSWORD: decodeURIComponent(url.password),
    UPLOAD_DIR: uploadDir,
    MAX_UPLOAD_SIZE_MB: "1",
    MAX_PDF_PAGES: String(PAGE_LIMIT),
    MAX_EXTRACTED_TEXT_CHARS: String(TEXT_LIMIT),
    RETRIEVAL_COUNT: "3",
});

const { createApp } = await import("../../src/app.js");
const { withTransaction, pool } = await import("../../src/config/database.js");
const { models } = await import("../../src/config/models.js");
const { runMigrations } = await import("../../src/db/migrate.js");
const { stopAllIngestion } = await import("../../src/services/ingestion.service.js");
const { retryPolicy } = await import("../../src/services/embedding.service.js");
const { createFakeChat, createFakeEmbeddings } = await import("./fakeModels.js");

export { models, pool, uploadDir, withTransaction };

const migrationClient = await pool.connect();
await runMigrations(migrationClient);
migrationClient.release();

Object.assign(retryPolicy, { attempts: 3, baseDelayMs: 1, maxDelayMs: 1 });

// Resets all state and starts a fresh app (with fresh rate limit counters).
export async function startTestApp() {
    await stopAllIngestion();
    await pool.query("DELETE FROM documents");
    await pool.query("DELETE FROM revoked_sessions");
    await Promise.all((await storedFiles()).map((file) => rm(path.join(uploadDir, file))));
    models.documentEmbeddings = createFakeEmbeddings();
    models.queryEmbeddings = createFakeEmbeddings();
    models.chat = createFakeChat();

    const server = createApp().listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    return {
        baseUrl,
        client: () => createClient(baseUrl),
        close: () => new Promise((resolve) => {
            server.closeAllConnections();
            server.close(resolve);
        }),
    };
}

export async function shutdownTests() {
    await stopAllIngestion();
    await pool.end();
    await rm(uploadDir, { recursive: true, force: true });
}

export const storedFiles = () => readdir(uploadDir);

export async function countRows(table) {
    const { rows } = await pool.query(`SELECT count(*)::int AS count FROM ${table}`);
    return rows[0].count;
}

// A tiny browser stand-in: keeps the session cookie and sends Origin.
function createClient(baseUrl) {
    const client = {
        cookie: "",
        async request(method, route, { json, form, headers = {} } = {}) {
            const response = await fetch(baseUrl + route, {
                method,
                headers: {
                    origin: ORIGIN,
                    ...(client.cookie && { cookie: client.cookie }),
                    ...(json !== undefined && { "content-type": "application/json" }),
                    ...headers,
                },
                body: json !== undefined ? JSON.stringify(json) : form,
            });
            const setCookie = response.headers.getSetCookie()[0];
            if (setCookie) {
                client.cookie = setCookie.split(";")[0];
            }
            return { status: response.status, headers: response.headers, setCookie, body: await response.json() };
        },
        get: (route) => client.request("GET", route),
        post: (route, json) => client.request("POST", route, { json }),
        delete: (route) => client.request("DELETE", route),
        login: (password = PASSWORD) => client.post("/api/auth/login", { password }),
        upload(content, filename, type = "application/octet-stream") {
            const form = new FormData();
            form.append("file", new Blob([content], { type }), filename);
            return client.request("POST", "/api/documents/upload", { form });
        },
        // Polls like the frontend does, until processing has ended.
        async waitUntilProcessed() {
            for (let i = 0; i < 600; i += 1) {
                const { document } = (await client.get("/api/documents/active")).body.data;
                if (document?.status !== "processing") {
                    return document;
                }
                await delay(25);
            }
            throw new Error("Document was still processing after 15 seconds");
        },
        async uploadAndWait(content, filename) {
            const response = await client.upload(content, filename);
            if (response.status !== 202) {
                throw new Error(`Upload failed: ${JSON.stringify(response.body)}`);
            }
            return client.waitUntilProcessed();
        },
        ask: (question) => client.post("/api/chat/ask", { question }),
    };
    return client;
}
