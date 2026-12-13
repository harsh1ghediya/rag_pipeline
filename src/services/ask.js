
import "dotenv/config";

import { Pool } from "pg";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { ChatGoogle } from "@langchain/google";
import { ChatPromptTemplate } from "@langchain/core/prompts";

// 1. PostgreSQL connection pool
const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
});

// 2. Initialize models once (not on every API request)
const embeddings = new GoogleGenerativeAIEmbeddings({
    apiKey: process.env.GOOGLE_API_KEY,
    model: "gemini-embedding-001",
});

const model = new ChatGoogle({
    apiKey: process.env.GOOGLE_API_KEY,
    model: process.env.GEMINI_MODEL,
});

// 3. Create prompt template once
const prompt = ChatPromptTemplate.fromMessages([
    [
        "system",
        `You are a helpful clinic assistant.
Answer the user's question using ONLY the provided context and shold sound like human and don't let them know you are bot you name is Raj.

Rules:
- Do not invent clinic information.
- If the answer is not available in the context, say you don't have that information.
- Do not provide medical diagnosis or prescribe medicine.
- Keep answers simple and clear.
- Do not invent or assume your name, identity, role, or personal details.
- Do not introduce yourself unless the user asks.
- Never claim to be a real clinic employee or doctor.`
    ],
    [
        "human",
        `Context:
{context}

Question:
{question}`
    ]
]);

const chain = prompt.pipe(model);

// 4. Reusable RAG function
export async function askQuestion(question) {
    if (!question || typeof question !== "string" || !question.trim()) {
        throw new Error("A valid question is required");
    }

    // Generate question embedding
    const questionVector = await embeddings.embedQuery(question);

    // Retrieve relevant chunks
    const result = await pool.query(
        `SELECT content, metadata
         FROM clinic_documents
         ORDER BY embedding <=> $1::vector
         LIMIT 3`,
        [`[${questionVector.join(",")}]`]
    );

    // Prepare context
    const context = result.rows
        .map((row, index) =>
            `Source ${index + 1} (Page ${row.metadata?.loc?.pageNumber}):\n${row.content}`
        )
        .join("\n\n");

    // Generate answer
    const response = await chain.invoke({
        context,
        question: question.trim(),
    });

    return {
        question,
        answer: response.content,
        sources: result.rows.map(row => ({
            content: row.content,
            page: row.metadata?.loc?.pageNumber,
        })),
    };
}
