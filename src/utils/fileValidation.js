import path from "node:path";
import { listZipEntries } from "./zip.js";

export const FILE_TYPES = ["pdf", "docx", "txt"];

const MAX_FILENAME_LENGTH = 200;

// C0/C1 control characters plus bidirectional overrides, which can be used to
// disguise a file's real extension.
// eslint-disable-next-line no-control-regex
const UNSAFE_FILENAME_CHARS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

// Control characters that never occur in ordinary text files (tab, newline,
// carriage return and form feed are fine).
// eslint-disable-next-line no-control-regex
const BINARY_CHARS = /[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/;

// For display only. Files are always stored under a generated name.
export function sanitizeFilename(original) {
    const base = path.posix.basename(String(original).replaceAll("\\", "/"));
    const clean = base.replace(UNSAFE_FILENAME_CHARS, "").trim();
    if (clean.length <= MAX_FILENAME_LENGTH) {
        return clean || "document";
    }
    const extension = path.extname(clean).slice(0, 10);
    return clean.slice(0, MAX_FILENAME_LENGTH - extension.length) + extension;
}

export function typeFromFilename(filename) {
    const extension = path.extname(filename).slice(1).toLowerCase();
    return FILE_TYPES.includes(extension) ? extension : null;
}

// Strict UTF-8 decoding; returns null for anything that is not plain text.
export function decodeText(buffer) {
    try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
        return BINARY_CHARS.test(text) ? null : text;
    } catch {
        return null;
    }
}

function isDocx(buffer) {
    if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) {
        return false;
    }
    const names = new Set(listZipEntries(buffer)?.map((entry) => entry.name));
    return names.has("[Content_Types].xml") && names.has("word/document.xml");
}

// Checks the actual bytes; neither the extension nor the browser-supplied MIME
// type is trusted on its own.
export function contentMatchesType(buffer, type) {
    switch (type) {
        case "pdf":
            // Readers accept a few leading bytes before the header.
            return buffer.subarray(0, 1024).includes("%PDF-");
        case "docx":
            return isDocx(buffer);
        case "txt":
            return decodeText(buffer) !== null;
        default:
            return false;
    }
}
