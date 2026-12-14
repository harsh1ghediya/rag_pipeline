import { AppError } from "../utils/errors.js";

const TIMEOUT_MS = 60_000;

// LangChain's embedding client has no timeout or cancellation of its own.
export async function withTimeout(promise, timeoutMs = TIMEOUT_MS) {
    let timer;
    const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(
            () => reject(new AppError(504, "AI_TIMEOUT", "The AI service took too long to respond. Please try again.")),
            timeoutMs
        );
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

// Converts a Gemini/LangChain error into one that is safe to show. The original
// is kept as `cause` for the server log.
export function toAiError(error) {
    if (error instanceof AppError) {
        return error;
    }
    const status = error?.status ?? error?.response?.status ?? error?.code;
    if (status === 429) {
        return new AppError(
            503, "AI_RATE_LIMITED",
            "The AI service is busy or its quota is used up. Please wait a moment and try again.",
            { cause: error }
        );
    }
    return new AppError(
        502, "AI_UNAVAILABLE",
        "The AI service is currently unavailable. Please try again later.",
        { cause: error }
    );
}

// Client errors (bad key, unknown model, ...) will not fix themselves.
export function isPermanentAiError(error) {
    const status = error?.cause?.status;
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
}
