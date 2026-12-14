import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { config } from "../config/index.js";
import { pool } from "../config/database.js";
import { logError } from "../utils/errors.js";
import { cancelIngestion } from "./ingestion.service.js";

const UPLOAD_DIR = config.uploads.dir;

// Files are named "<document id>.<type>" by the server. Nothing that does not
// look like that is ever deleted, and no user-supplied name reaches this code.
const STORED_FILENAME = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(?:pdf|docx|txt)$/;

export async function removeStoredFile(storedFilename) {
    if (!STORED_FILENAME.test(storedFilename)) {
        throw new Error("Refusing to delete a file with an unexpected name");
    }
    await rm(path.join(UPLOAD_DIR, storedFilename), { force: true });
}

// Removes uploaded files whose document no longer exists.
export async function removeOrphanFiles() {
    // List files before ids: a file is only created after its row exists, so a
    // listed file without a row is certainly an orphan.
    const files = (await readdir(UPLOAD_DIR)).filter((file) => STORED_FILENAME.test(file));
    if (files.length === 0) {
        return;
    }
    const { rows } = await pool.query("SELECT id FROM documents");
    const liveIds = new Set(rows.map((row) => row.id));
    const orphans = files.filter((file) => !liveIds.has(STORED_FILENAME.exec(file)[1]));
    await Promise.all(orphans.map(removeStoredFile));
}

// Returns true if there was a document to clear.
export async function clearActiveDocument() {
    // Chunks and chat messages go with it through ON DELETE CASCADE, in the
    // same atomic statement. This also frees the slot.
    const { rows } = await pool.query("DELETE FROM documents RETURNING id");
    rows.forEach((row) => cancelIngestion(row.id));

    try {
        await removeOrphanFiles();
    } catch (error) {
        // The document is gone from the database, so report success. The file
        // is retried on the next clear and on the next server start.
        logError("cleanup: could not delete uploaded file", error);
    }
    return rows.length > 0;
}

// Called once at startup, before accepting requests. No job can be running yet,
// so anything still in progress was interrupted.
export async function recoverAfterRestart() {
    await mkdir(UPLOAD_DIR, { recursive: true, mode: 0o700 });
    await pool.query("DELETE FROM documents WHERE status = 'uploading'");
    await pool.query(
        `UPDATE documents
         SET status = 'failed', error_code = 'INTERRUPTED',
             error_message = 'Processing was interrupted by a server restart. Please try again.',
             updated_at = now()
         WHERE status = 'processing'`
    );
    await pool.query("DELETE FROM revoked_sessions WHERE expires_at < now()");
    await removeOrphanFiles();
}
