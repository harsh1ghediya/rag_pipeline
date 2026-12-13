
import "dotenv/config";

import { Pool } from "pg";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

// 1. Connect to PostgreSQL
const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
});

// 2. Load PDF
const loader = new PDFLoader("./data/clinic.pdf");
const documents = await loader.load();

// 3. Split PDF into chunks
const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 500,
    chunkOverlap: 100,
});

const chunks = await splitter.splitDocuments(documents);

// 4. Initialize embedding model
const embeddings = new GoogleGenerativeAIEmbeddings({
    apiKey: process.env.GOOGLE_API_KEY,
    model: "gemini-embedding-001",
});

// 5. Generate embeddings
const vectors = await embeddings.embedDocuments(
    chunks.map(chunk => chunk.pageContent)
);

// 6. Store chunks and vectors in PostgreSQL
try {
    // Clear previous demo records to avoid duplicates.
    await pool.query("TRUNCATE TABLE clinic_documents RESTART IDENTITY");

    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const vector = vectors[i];

        await pool.query(
            `INSERT INTO clinic_documents
             (content, embedding, metadata)
             VALUES ($1, $2::vector, $3::jsonb)`,
            [
                chunk.pageContent,
                `[${vector.join(",")}]`,
                JSON.stringify(chunk.metadata),
            ]
        );
    }

    // 7. Verify inserted records
    const result = await pool.query(
        "SELECT COUNT(*) FROM clinic_documents"
    );

    console.log("Total chunks:", chunks.length);
    console.log("Total vectors:", vectors.length);
    console.log("Records stored:", result.rows[0].count);

} catch (error) {
    console.error("Error storing embeddings:", error);
} finally {
    await pool.end();
}
