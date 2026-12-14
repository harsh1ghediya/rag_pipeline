import { randomUUID } from "node:crypto";
import { config } from "../config/index.js";
import { pool, withTransaction } from "../config/database.js";
import { AppError } from "../utils/errors.js";
import { FILE_TYPES } from "../utils/fileValidation.js";
import { toVectorLiteral } from "./embedding.service.js";
import { PERMANENT_FAILURES } from "./extraction.service.js";

// Document lifecycle
// ------------------
//   (no row) --claimSlot--> uploading --beginProcessing--> processing
//   processing --completeDocument--> completed
//   processing --failDocument--> failed --retryFailedDocument--> processing
//   any state --clearActiveDocument (cleanup.service.js)--> (no row)
//
// A row in "documents" IS the claim on the single slot, enforced by the unique
// index documents_single_active. State changes are conditional UPDATEs, so a
// late or concurrent operation simply matches no row. No transaction is held
// open while waiting for Gemini.

const UNIQUE_VIOLATION = "23505";
const INSERT_BATCH_SIZE = 100;

const { maxSizeMb, maxPdfPages, maxTextChars } = config.uploads;

export const uploadLimits = {
    fileTypes: FILE_TYPES,
    maxUploadSizeMb: maxSizeMb,
    maxPdfPages,
    maxExtractedTextChars: maxTextChars,
};

export function toPublicDocument(row) {
    if (!row) {
        return null;
    }
    return {
        id: row.id,
        filename: row.filename,
        fileType: row.file_type,
        fileSize: row.file_size === null ? null : Number(row.file_size),
        status: row.status,
        totalChunks: row.total_chunks,
        processedChunks: row.processed_chunks,
        error: row.status === "failed"
            ? {
                code: row.error_code,
                message: row.error_message,
                retryable: !PERMANENT_FAILURES.includes(row.error_code),
            }
            : null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

export async function getActiveDocument() {
    const { rows } = await pool.query("SELECT * FROM documents");
    return rows[0] ?? null;
}

export async function claimSlot() {
    const id = randomUUID();
    try {
        await pool.query("INSERT INTO documents (id, status) VALUES ($1, 'uploading')", [id]);
    } catch (error) {
        if (error.code === UNIQUE_VIOLATION) {
            throw new AppError(
                409, "DOCUMENT_ALREADY_ACTIVE",
                "A document is already active. Clear it before uploading another one."
            );
        }
        throw error;
    }
    return id;
}

// Gives the slot back after a rejected upload.
export async function releaseSlot(id) {
    await pool.query("DELETE FROM documents WHERE id = $1 AND status = 'uploading'", [id]);
}

export async function beginProcessing(id, { filename, storedFilename, fileType, fileSize }) {
    const { rows } = await pool.query(
        `UPDATE documents
         SET filename = $2, stored_filename = $3, file_type = $4, file_size = $5,
             status = 'processing', updated_at = now()
         WHERE id = $1 AND status = 'uploading'
         RETURNING *`,
        [id, filename, storedFilename, fileType, fileSize]
    );
    if (rows.length === 0) {
        throw new AppError(409, "UPLOAD_CANCELLED", "The upload was cancelled.");
    }
    return rows[0];
}

export async function retryFailedDocument() {
    const { rows } = await pool.query(
        `UPDATE documents
         SET status = 'processing', attempt = attempt + 1, total_chunks = 0, processed_chunks = 0,
             error_code = NULL, error_message = NULL, updated_at = now()
         WHERE status = 'failed' AND error_code <> ALL ($1)
         RETURNING *`,
        [PERMANENT_FAILURES]
    );
    if (rows.length === 0) {
        throw new AppError(409, "NOT_RETRYABLE", "There is no failed document that can be retried.");
    }
    return rows[0];
}

export async function updateProgress({ id, attempt }, processed, total) {
    await pool.query(
        `UPDATE documents
         SET processed_chunks = $3, total_chunks = $4, updated_at = now()
         WHERE id = $1 AND attempt = $2 AND status = 'processing'`,
        [id, attempt, processed, total]
    );
}

export async function failDocument({ id, attempt }, { code, message }) {
    await pool.query(
        `UPDATE documents
         SET status = 'failed', error_code = $3, error_message = $4, updated_at = now()
         WHERE id = $1 AND attempt = $2 AND status = 'processing'`,
        [id, attempt, code, message]
    );
}

// Stores every chunk and marks the document completed in one transaction, so
// partial chunks are never visible and "completed" always means "all stored".
// Returns false if the document was cleared or superseded in the meantime.
export async function completeDocument({ id, attempt }, chunks, vectors) {
    return withTransaction(async (client) => {
        // Doing this first locks the row: a concurrent clear waits for the
        // commit and then removes everything.
        const { rowCount } = await client.query(
            `UPDATE documents
             SET status = 'completed', total_chunks = $3, processed_chunks = $3, updated_at = now()
             WHERE id = $1 AND attempt = $2 AND status = 'processing'`,
            [id, attempt, chunks.length]
        );
        if (rowCount === 0) {
            return false;
        }

        for (let start = 0; start < chunks.length; start += INSERT_BATCH_SIZE) {
            const batch = chunks.slice(start, start + INSERT_BATCH_SIZE);
            await client.query(
                `INSERT INTO document_chunks (document_id, chunk_index, content, embedding, metadata)
                 SELECT $1, chunk_index, content, embedding::vector, metadata::jsonb
                 FROM unnest($2::int[], $3::text[], $4::text[], $5::text[])
                      AS chunk (chunk_index, content, embedding, metadata)`,
                [
                    id,
                    batch.map((_chunk, i) => start + i),
                    batch.map((chunk) => chunk.pageContent),
                    batch.map((_chunk, i) => toVectorLiteral(vectors[start + i])),
                    batch.map((chunk) => JSON.stringify(chunk.metadata)),
                ]
            );
        }
        return true;
    });
}
