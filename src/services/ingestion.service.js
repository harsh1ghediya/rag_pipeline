import path from "node:path";
import { config } from "../config/index.js";
import { splitIntoChunks } from "../utils/textSplitter.js";
import { AppError, logError } from "../utils/errors.js";
import { completeDocument, failDocument, updateProgress } from "./document.service.js";
import { embedChunks } from "./embedding.service.js";
import { extractDocument } from "./extraction.service.js";

// Background ingestion, run inside this process. That is enough for a
// single-instance deployment, but a job does not survive a restart:
// recoverAfterRestart() (cleanup.service.js) marks such documents as failed so
// the user can retry them.

const jobs = new Map(); // document id -> { controller, promise }

async function ingest(document, signal) {
    const filePath = path.join(config.uploads.dir, document.stored_filename);

    // 1. Extract text, with page numbers where the format has them
    const pages = await extractDocument(filePath, document.file_type, signal);

    // 2. Split into chunks
    const chunks = await splitIntoChunks(pages);
    await updateProgress(document, 0, chunks.length);

    // 3. Generate embeddings
    const vectors = await embedChunks(
        chunks.map((chunk) => chunk.pageContent),
        { signal, onProgress: (done) => updateProgress(document, done, chunks.length) }
    );

    // 4. Store everything and mark the document completed, atomically
    signal.throwIfAborted();
    if (await completeDocument(document, chunks, vectors)) {
        console.log(`[ingestion] document ${document.id} completed: ${chunks.length} chunks`);
    }
}

async function run(document, signal) {
    try {
        await ingest(document, signal);
    } catch (error) {
        if (signal.aborted) {
            return; // Cleared by the user, or the server is shutting down.
        }
        logError(`ingestion ${document.id}`, error);
        const reason = error instanceof AppError
            ? error
            : { code: "PROCESSING_FAILED", message: "Processing failed unexpectedly. Please try again." };
        // If even this fails (database down), the document stays "processing"
        // until it is cleared or the server restarts. It never turns completed.
        await failDocument(document, reason).catch((dbError) => logError("ingestion", dbError));
    }
}

export function startIngestion(document) {
    const controller = new AbortController();
    const job = { controller };
    job.promise = run(document, controller.signal).finally(() => {
        if (jobs.get(document.id) === job) {
            jobs.delete(document.id);
        }
    });
    jobs.set(document.id, job);
}

export function cancelIngestion(documentId) {
    jobs.get(documentId)?.controller.abort();
}

export async function stopAllIngestion() {
    const running = [...jobs.values()];
    running.forEach((job) => job.controller.abort());
    await Promise.all(running.map((job) => job.promise));
}
