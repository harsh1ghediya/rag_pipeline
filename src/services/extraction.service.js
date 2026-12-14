import { Worker } from "node:worker_threads";
import { config } from "../config/index.js";
import { AppError } from "../utils/errors.js";

const WORKER_URL = new URL("../workers/extraction.worker.js", import.meta.url);
const TIMEOUT_MS = 60_000;

const { maxPdfPages, maxTextChars } = config.uploads;

const FAILURE_MESSAGES = {
    ENCRYPTED_PDF: "This PDF is password-protected. Remove the password and upload it again.",
    TOO_MANY_PAGES: `This PDF has too many pages. The limit is ${maxPdfPages} pages.`,
    EMPTY_DOCUMENT: "No readable text was found. Scanned or image-only documents are not supported.",
    TOO_MUCH_TEXT: `This document contains too much text. The limit is ${maxTextChars.toLocaleString("en-US")} characters.`,
    EXTRACTION_TIMEOUT: "Reading this document took too long. It may be corrupted or too complex.",
    UNREADABLE_DOCUMENT: "This document could not be read. It may be corrupted.",
};

// Retrying cannot help with these: the file itself is the problem.
export const PERMANENT_FAILURES = Object.keys(FAILURE_MESSAGES);

const failure = (code) => new AppError(400, code, FAILURE_MESSAGES[code]);

// Parses the file in a worker thread. Parsing is CPU-bound and the input is
// untrusted, so this keeps the server responsive and lets us kill a parser
// that hangs or exhausts its memory limit.
//
// Resolves to [{ pageContent, metadata }], the shape LangChain splitters use.
export function extractDocument(filePath, type, signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();

        const worker = new Worker(WORKER_URL, {
            workerData: { filePath, type, limits: { maxPdfPages, maxTextChars } },
            resourceLimits: { maxOldGenerationSizeMb: 512 },
            env: {}, // The parser has no business reading our secrets.
        });

        const finish = (settle, value) => {
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            settle(value);
            worker.terminate();
        };
        const onAbort = () => finish(reject, signal.reason);
        const timer = setTimeout(() => finish(reject, failure("EXTRACTION_TIMEOUT")), TIMEOUT_MS);
        signal.addEventListener("abort", onAbort, { once: true });

        worker.once("message", (result) => {
            if (result.failure) {
                finish(reject, failure(result.failure));
                return;
            }
            finish(resolve, result.pages.map(({ text, pageNumber }) => ({
                pageContent: text,
                metadata: pageNumber ? { loc: { pageNumber } } : {},
            })));
        });
        // Out of memory or an unexpected crash inside the parser.
        worker.once("error", () => finish(reject, failure("UNREADABLE_DOCUMENT")));
        worker.once("exit", () => finish(reject, failure("UNREADABLE_DOCUMENT")));
    });
}
