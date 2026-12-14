import { inflateRawSync } from "node:zlib";

// Minimal ZIP reader, used only to vet DOCX files (which are ZIP archives)
// before they are handed to the DOCX parser.

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const EOCD_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;

// Returns null if the buffer is not a well-formed ZIP archive.
export function listZipEntries(buffer) {
    const lowest = Math.max(0, buffer.length - EOCD_SIZE - MAX_COMMENT_SIZE);
    let end = buffer.length - EOCD_SIZE;
    while (end >= lowest && buffer.readUInt32LE(end) !== END_OF_CENTRAL_DIRECTORY) {
        end -= 1;
    }
    if (end < lowest) {
        return null;
    }

    try {
        const count = buffer.readUInt16LE(end + 10);
        let offset = buffer.readUInt32LE(end + 16);
        const entries = [];

        for (let i = 0; i < count; i += 1) {
            if (buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) {
                return null;
            }
            const nameLength = buffer.readUInt16LE(offset + 28);
            entries.push({
                name: buffer.toString("utf8", offset + 46, offset + 46 + nameLength),
                method: buffer.readUInt16LE(offset + 10),
                compressedSize: buffer.readUInt32LE(offset + 20),
                headerOffset: buffer.readUInt32LE(offset + 42),
            });
            offset += 46 + nameLength
                + buffer.readUInt16LE(offset + 30)
                + buffer.readUInt16LE(offset + 32);
        }
        return entries;
    } catch (error) {
        if (error instanceof RangeError) {
            return null;
        }
        throw error;
    }
}

// Guards against "zip bombs". The sizes declared in the archive can lie, so
// this inflates each entry and stops as soon as the budget is exceeded.
export function inflatesWithin(buffer, maxBytes) {
    let remaining = maxBytes;

    for (const entry of listZipEntries(buffer) ?? []) {
        if (buffer.readUInt32LE(entry.headerOffset) !== LOCAL_FILE_HEADER) {
            throw new Error("Malformed ZIP entry");
        }
        const start = entry.headerOffset + 30
            + buffer.readUInt16LE(entry.headerOffset + 26)
            + buffer.readUInt16LE(entry.headerOffset + 28);
        const data = buffer.subarray(start, start + entry.compressedSize);

        if (entry.method === 0) {
            remaining -= data.length;
        } else if (entry.method === 8) {
            try {
                remaining -= inflateRawSync(data, { maxOutputLength: Math.max(remaining, 1) }).length;
            } catch (error) {
                if (error.code === "ERR_BUFFER_TOO_LARGE") {
                    return false;
                }
                throw error;
            }
        } else {
            throw new Error("Unsupported ZIP compression method");
        }

        if (remaining < 0) {
            return false;
        }
    }
    return true;
}
