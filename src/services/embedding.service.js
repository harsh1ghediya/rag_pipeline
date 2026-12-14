import { setTimeout as delay } from "node:timers/promises";
import { models } from "../config/models.js";
import { AppError } from "../utils/errors.js";
import { isPermanentAiError, toAiError, withTimeout } from "./ai.js";

// Must match the VECTOR(3072) column.
export const EMBEDDING_DIMENSIONS = 3072;

// Batches are sent one at a time, so concurrency towards Gemini is bounded.
const BATCH_SIZE = 50;

// Waits add up to about 90 seconds, enough to outlast a per-minute quota.
export const retryPolicy = { attempts: 7, baseDelayMs: 2_000, maxDelayMs: 30_000 };

export const toVectorLiteral = (vector) => `[${vector.join(",")}]`;

function assertDimensions(vector) {
    if (vector.length !== EMBEDDING_DIMENSIONS) {
        throw new AppError(
            500, "EMBEDDING_MISMATCH",
            "The configured embedding model is not compatible with the database."
        );
    }
}

export async function embedQuestion(question) {
    let vector;
    try {
        vector = await withTimeout(models.queryEmbeddings.embedQuery(question));
    } catch (error) {
        throw toAiError(error);
    }
    if (!vector?.length) {
        throw new AppError(502, "AI_UNAVAILABLE", "The AI service returned no result. Please try again.");
    }
    assertDimensions(vector);
    return vector;
}

// LangChain's embedDocuments() does not throw when Gemini rejects a batch: it
// silently returns empty vectors. Check for that, and recover the real reason
// by embedding one text on its own, which does throw.
async function embedBatch(texts) {
    let vectors;
    try {
        vectors = await withTimeout(models.documentEmbeddings.embedDocuments(texts));
    } catch (error) {
        throw toAiError(error);
    }
    if (vectors.length !== texts.length || vectors.some((vector) => !vector?.length)) {
        await embedQuestion(texts[0]);
        throw new AppError(502, "AI_UNAVAILABLE", "The AI service could not process the document. Please try again.");
    }
    vectors.forEach(assertDimensions);
    return vectors;
}

async function embedBatchWithRetry(texts, signal) {
    for (let attempt = 1; ; attempt += 1) {
        signal.throwIfAborted();
        try {
            return await embedBatch(texts);
        } catch (error) {
            const permanent = isPermanentAiError(error) || error.code === "EMBEDDING_MISMATCH";
            if (permanent || attempt >= retryPolicy.attempts) {
                throw error;
            }
            const wait = Math.min(retryPolicy.baseDelayMs * 2 ** (attempt - 1), retryPolicy.maxDelayMs);
            await delay(wait, undefined, { signal });
        }
    }
}

// Returns one vector per text, or throws. `onProgress` gets the number done.
export async function embedChunks(texts, { signal, onProgress }) {
    const vectors = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        vectors.push(...await embedBatchWithRetry(texts.slice(i, i + BATCH_SIZE), signal));
        await onProgress(vectors.length);
    }
    return vectors;
}
