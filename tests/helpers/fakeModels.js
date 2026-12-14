// Not imported from src/: that would load the app's configuration before
// testApp.js has set up the test environment.
const EMBEDDING_DIMENSIONS = 3072;

// Deterministic bag-of-words embedding: texts that share words are close, so
// retrieval behaves sensibly without calling Gemini.
export function fakeVector(text) {
    const vector = new Array(EMBEDDING_DIMENSIONS).fill(0);
    vector[0] = 0.01; // Never a zero vector: cosine distance would be NaN.
    for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        let hash = 7;
        for (const char of word) {
            hash = (hash * 31 + char.charCodeAt(0)) % (EMBEDDING_DIMENSIONS - 1);
        }
        vector[hash + 1] += 1;
    }
    return vector;
}

export const createFakeEmbeddings = () => ({
    embedQuery: async (text) => fakeVector(text),
    embedDocuments: async (texts) => texts.map(fakeVector),
});

// Records the messages it receives and answers with a fixed text.
export function createFakeChat(answer = "A grounded answer.") {
    const chat = {
        calls: [],
        invoke: async (messages) => {
            chat.calls.push(messages.map((message) => message.text));
            return { text: answer };
        },
    };
    return chat;
}

export function geminiError(status) {
    return Object.assign(new Error(`Gemini said ${status}`), { status });
}
