import { pool } from "../config/database.js";
import { AppError } from "../utils/errors.js";

const FOREIGN_KEY_VIOLATION = "23503";

// Saves the question and its answer together, so history never contains a
// question without a reply.
export async function saveExchange(documentId, { question, answer, sources }) {
    try {
        await pool.query(
            `INSERT INTO chat_messages (document_id, role, content, sources)
             VALUES ($1, 'user', $2, '[]'::jsonb), ($1, 'assistant', $3, $4::jsonb)`,
            [documentId, question, answer, JSON.stringify(sources)]
        );
    } catch (error) {
        if (error.code === FOREIGN_KEY_VIOLATION) {
            throw new AppError(409, "DOCUMENT_CLEARED", "The document was cleared while answering.");
        }
        throw error;
    }
}

export async function getHistory(documentId) {
    const { rows } = await pool.query(
        `SELECT id, role, content, sources, created_at
         FROM chat_messages
         WHERE document_id = $1
         ORDER BY id`,
        [documentId]
    );
    return rows.map((row) => ({
        id: row.id,
        role: row.role,
        content: row.content,
        sources: row.sources,
        createdAt: row.created_at,
    }));
}
