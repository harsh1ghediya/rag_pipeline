import { askQuestion } from "../services/ask.js";
import { getHistory, saveExchange } from "../services/chat.service.js";
import { getActiveDocument } from "../services/document.service.js";
import { AppError } from "../utils/errors.js";

const MAX_QUESTION_LENGTH = 2000;

function parseQuestion(body) {
    const question = typeof body?.question === "string"
        ? body.question.replaceAll("\0", "").trim()
        : "";
    if (!question) {
        throw new AppError(400, "QUESTION_REQUIRED", "Question is required");
    }
    if (question.length > MAX_QUESTION_LENGTH) {
        throw new AppError(
            400, "QUESTION_TOO_LONG",
            `The question is too long. The limit is ${MAX_QUESTION_LENGTH} characters.`
        );
    }
    return question;
}

export async function ask(req, res) {
    const question = parseQuestion(req.body);

    const document = await getActiveDocument();
    if (!document) {
        throw new AppError(409, "NO_ACTIVE_DOCUMENT", "Upload a document before asking questions.");
    }
    if (document.status !== "completed") {
        throw new AppError(409, "DOCUMENT_NOT_READY", "The document has not been processed successfully yet.");
    }

    const result = await askQuestion(document.id, question);
    await saveExchange(document.id, result);
    res.json({ success: true, data: result });
}

export async function history(_req, res) {
    const document = await getActiveDocument();
    res.json({
        success: true,
        data: { messages: document ? await getHistory(document.id) : [] },
    });
}
