import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";

const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 500,
    chunkOverlap: 100,
});

export async function splitIntoChunks(documents) {
    const chunks = await splitter.splitDocuments(documents);
    return chunks.filter((chunk) => chunk.pageContent.trim());
}
