import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { ChatGoogle } from "@langchain/google";
import { config } from "./index.js";

const createEmbeddings = (taskType) => new GoogleGenerativeAIEmbeddings({
    apiKey: config.gemini.apiKey,
    model: config.gemini.embeddingModel,
    taskType,
    maxRetries: 2,
});

// Model clients are created once and shared. They live on a plain object so
// the automated tests can swap in fakes and never call the paid API.
//
// Questions and passages are embedded with different task types. Without them,
// short questions rank the right passage noticeably lower.
export const models = {
    documentEmbeddings: createEmbeddings("RETRIEVAL_DOCUMENT"),
    queryEmbeddings: createEmbeddings("RETRIEVAL_QUERY"),
    chat: new ChatGoogle({
        apiKey: config.gemini.apiKey,
        model: config.gemini.chatModel,
        maxRetries: 2,
    }),
};
