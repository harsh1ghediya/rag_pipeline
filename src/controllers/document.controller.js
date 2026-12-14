import { readFile } from "node:fs/promises";
import { receiveFile } from "../middleware/upload.js";
import { clearActiveDocument, removeStoredFile } from "../services/cleanup.service.js";
import {
    beginProcessing,
    claimSlot,
    getActiveDocument,
    releaseSlot,
    retryFailedDocument,
    toPublicDocument,
    uploadLimits,
} from "../services/document.service.js";
import { startIngestion } from "../services/ingestion.service.js";
import { AppError, logError } from "../utils/errors.js";
import { contentMatchesType, sanitizeFilename, typeFromFilename } from "../utils/fileValidation.js";

const sendDocument = (res, status, row) => {
    res.status(status).json({
        success: true,
        data: { document: toPublicDocument(row), limits: uploadLimits },
    });
};

export async function upload(req, res) {
    // Claim the slot before reading the body, so concurrent uploads are turned
    // away without writing anything to disk.
    req.documentId = await claimSlot();

    let document;
    try {
        const file = await receiveFile(req, res);
        const fileType = typeFromFilename(file.originalname);

        if (file.size === 0) {
            throw new AppError(400, "EMPTY_DOCUMENT", "The file is empty.");
        }
        if (!contentMatchesType(await readFile(file.path), fileType)) {
            throw new AppError(
                415, "FILE_CONTENT_MISMATCH",
                fileType === "txt"
                    ? "This is not a plain UTF-8 text file."
                    : `This file is not a valid ${fileType.toUpperCase()} document.`
            );
        }

        document = await beginProcessing(req.documentId, {
            filename: sanitizeFilename(file.originalname),
            storedFilename: file.filename,
            fileType,
            fileSize: file.size,
        });
    } catch (error) {
        await discardUpload(req);
        throw error;
    }

    startIngestion(document);
    sendDocument(res, 202, document);
}

async function discardUpload(req) {
    try {
        if (req.file) {
            await removeStoredFile(req.file.filename);
        }
    } catch (error) {
        logError("upload: could not delete rejected file", error); // Swept later as an orphan.
    }
    await releaseSlot(req.documentId);
}

export async function getActive(_req, res) {
    sendDocument(res, 200, await getActiveDocument());
}

export async function retry(_req, res) {
    const document = await retryFailedDocument();
    startIngestion(document);
    sendDocument(res, 202, document);
}

export async function clearActive(_req, res) {
    const cleared = await clearActiveDocument();
    res.json({ success: true, data: { cleared } });
}
