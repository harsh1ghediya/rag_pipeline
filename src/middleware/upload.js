import multer from "multer";
import { config } from "../config/index.js";
import { AppError } from "../utils/errors.js";
import { typeFromFilename } from "../utils/fileValidation.js";

const { dir, maxSizeMb } = config.uploads;

const receiveSingleFile = multer({
    storage: multer.diskStorage({
        destination: dir,
        // Generated name; the user's filename never becomes part of a path.
        filename: (req, file, done) => {
            done(null, `${req.documentId}.${typeFromFilename(file.originalname)}`);
        },
    }),
    fileFilter: (_req, file, done) => {
        if (typeFromFilename(file.originalname)) {
            done(null, true);
        } else {
            done(new AppError(
                415, "UNSUPPORTED_FILE_TYPE",
                "Unsupported file type. Upload a PDF, DOCX or TXT file."
            ));
        }
    },
    limits: { fileSize: maxSizeMb * 1024 * 1024, files: 1, fields: 0 },
    defParamCharset: "utf8",
}).single("file");

// Promise wrapper, so the controller can clean up in one try/catch. Expects
// req.documentId to be set.
export function receiveFile(req, res) {
    return new Promise((resolve, reject) => {
        receiveSingleFile(req, res, (error) => {
            if (!error && req.file) {
                resolve(req.file);
            } else if (!error) {
                reject(new AppError(400, "FILE_REQUIRED", 'Choose a file to upload (form field "file").'));
            } else if (error.code === "LIMIT_FILE_SIZE") {
                reject(new AppError(413, "FILE_TOO_LARGE", `The file is too large. The limit is ${maxSizeMb} MB.`));
            } else if (error instanceof AppError || error.syscall) {
                reject(error); // Already user-facing, or a real disk problem (500).
            } else {
                reject(new AppError(400, "INVALID_UPLOAD", "The upload was incomplete or malformed.", { cause: error }));
            }
        });
    });
}
