import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { decodeText } from "../utils/fileValidation.js";
import { inflatesWithin } from "../utils/zip.js";

// Runs in a worker thread (see services/extraction.service.js). Replies with
// either { pages } or { failure }, where failure is a code that the service
// turns into a user-facing message.

const MAX_DOCX_INFLATED_BYTES = 100 * 1024 * 1024;

class ExtractionFailure extends Error {
    constructor(code) {
        super(code);
        this.code = code;
    }
}

async function extractPdf(buffer, { maxPdfPages }) {
    // Check the page count before paying for text extraction.
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
        const { total } = await parser.getInfo();
        if (total > maxPdfPages) {
            throw new ExtractionFailure("TOO_MANY_PAGES");
        }
    } catch (error) {
        if (error.name === "PasswordException") {
            throw new ExtractionFailure("ENCRYPTED_PDF");
        }
        throw error;
    } finally {
        await parser.destroy();
    }

    // Loading from a Blob (not a path) keeps the server's file path out of the
    // metadata.
    const documents = await new PDFLoader(new Blob([buffer])).load();
    return documents.map(({ pageContent, metadata }) => ({
        text: pageContent,
        pageNumber: metadata.loc.pageNumber,
    }));
}

async function extractDocx(buffer) {
    if (!inflatesWithin(buffer, MAX_DOCX_INFLATED_BYTES)) {
        throw new ExtractionFailure("TOO_MUCH_TEXT");
    }
    const { value } = await mammoth.extractRawText({ buffer });
    return [{ text: value }];
}

function extractTxt(buffer) {
    const text = decodeText(buffer);
    if (text === null) {
        throw new ExtractionFailure("UNREADABLE_DOCUMENT");
    }
    return [{ text }];
}

const extractors = { pdf: extractPdf, docx: extractDocx, txt: extractTxt };

async function extract({ filePath, type, limits }) {
    const buffer = await readFile(filePath);
    const extracted = await extractors[type](buffer, limits);

    // PostgreSQL text cannot contain NUL characters.
    const pages = extracted
        .map((page) => ({ ...page, text: page.text.replaceAll("\0", "") }))
        .filter((page) => page.text.trim());

    if (!pages.some((page) => /[\p{L}\p{N}]/u.test(page.text))) {
        throw new ExtractionFailure("EMPTY_DOCUMENT");
    }
    if (pages.reduce((sum, page) => sum + page.text.length, 0) > limits.maxTextChars) {
        throw new ExtractionFailure("TOO_MUCH_TEXT");
    }
    return pages;
}

try {
    parentPort.postMessage({ pages: await extract(workerData) });
} catch (error) {
    parentPort.postMessage({
        failure: error instanceof ExtractionFailure ? error.code : "UNREADABLE_DOCUMENT",
    });
}
