import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, test } from "node:test";
import { fakeVector, geminiError } from "../helpers/fakeModels.js";
import { buildPdf } from "../helpers/fixtures.js";
import { countRows, models, pool, shutdownTests, startTestApp } from "../helpers/testApp.js";

describe("chat", () => {
    let app;
    let client;
    beforeEach(async () => {
        app = await startTestApp();
        client = app.client();
        await client.login();
    });
    afterEach(() => app.close());
    after(shutdownTests);

    test("is refused without a completed document", async () => {
        const none = await client.ask("Anything?");
        assert.equal(none.status, 409);
        assert.equal(none.body.code, "NO_ACTIVE_DOCUMENT");

        await client.uploadAndWait("some text", "a.txt");
        for (const status of ["processing", "failed"]) {
            await pool.query("UPDATE documents SET status = $1", [status]);
            const response = await client.ask("Anything?");
            assert.equal(response.status, 409, status);
            assert.equal(response.body.code, "DOCUMENT_NOT_READY");
        }
        assert.equal(models.chat.calls.length, 0);
    });

    test("invalid questions are rejected", async () => {
        for (const question of [undefined, "", "   ", 42, ["x"], "x".repeat(2001)]) {
            assert.equal((await client.ask(question)).status, 400);
        }
    });

    test("answers from the best chunks and cites their pages", async () => {
        await client.uploadAndWait(
            buildPdf(["Parking is free", "Opening hours are nine to five", "Pets are welcome", "Cash only"]), "info.pdf"
        );
        const { status, body } = await client.ask("What are the opening hours?");
        assert.equal(status, 200);
        assert.deepEqual(Object.keys(body.data), ["question", "answer", "sources"]);
        assert.equal(body.data.answer, "A grounded answer.");
        assert.equal(body.data.sources.length, 3);
        assert.deepEqual(body.data.sources[0], { content: "Opening hours are nine to five", page: 2 });

        const [system, human] = models.chat.calls[0];
        assert.match(system, /ONLY the document excerpts/);
        assert.doesNotMatch(system, /clinic|Raj|medical/i);
        assert.match(human, /page 2\]\nOpening hours are nine to five/);
        assert.match(human, /What are the opening hours\?/);
    });

    test("page is null for formats without pages, and braces are not template syntax", async () => {
        await client.uploadAndWait("Use {question} and {{context}} literally", "a.txt");
        const { body } = await client.ask("What is {this}?");
        assert.equal(body.data.sources[0].page, null);
        assert.match(models.chat.calls[0][1], /Use \{question\} and \{\{context\}\} literally/);
        assert.match(models.chat.calls[0][1], /What is \{this\}\?/);
    });

    test("only the active document's chunks are ever retrieved", async () => {
        // The unique index makes a second document impossible, so lift it in a
        // scratch state to prove that the query itself filters by document.
        const document = await client.uploadAndWait("The active document talks about apples", "a.txt");
        const otherId = "11111111-1111-4111-8111-111111111111";
        const { askQuestion } = await import("../../src/services/ask.js");
        await pool.query("DROP INDEX documents_single_active");
        try {
            await pool.query(
                `INSERT INTO documents (id, filename, stored_filename, file_type, file_size, status)
                 VALUES ($1, 'b.txt', 'b.txt', 'txt', 1, 'completed')`, [otherId]
            );
            await pool.query(
                `INSERT INTO document_chunks (document_id, chunk_index, content, embedding)
                 VALUES ($1, 0, 'SECRET of another document', $2::vector)`,
                [otherId, JSON.stringify(fakeVector("secret of another document"))]
            );
            const { sources } = await askQuestion(document.id, "secret of another document");
            assert.deepEqual(sources.map((source) => source.content), ["The active document talks about apples"]);
        } finally {
            await pool.query("DELETE FROM documents WHERE id = $1", [otherId]);
            await pool.query("CREATE UNIQUE INDEX documents_single_active ON documents ((true))");
        }
    });

    test("no retrieved chunks gives a safe answer without calling the model", async () => {
        await client.uploadAndWait("text", "a.txt");
        await pool.query("DELETE FROM document_chunks");
        const { status, body } = await client.ask("Anything?");
        assert.equal(status, 200);
        assert.deepEqual(body.data.sources, []);
        assert.match(body.data.answer, /couldn't find/);
        assert.equal(models.chat.calls.length, 0);
    });

    test("history survives a reload and contains sources", async () => {
        assert.deepEqual((await client.get("/api/chat/history")).body.data.messages, []);
        await client.uploadAndWait("text", "a.txt");
        await client.ask("One?");
        await client.ask("Two?");
        const { messages } = (await client.get("/api/chat/history")).body.data;
        assert.deepEqual(messages.map((m) => [m.role, m.content]), [
            ["user", "One?"], ["assistant", "A grounded answer."],
            ["user", "Two?"], ["assistant", "A grounded answer."],
        ]);
        assert.deepEqual(messages[1].sources, [{ content: "text", page: null }]);
    });

    test("AI failures are reported safely and are not saved", async () => {
        await client.uploadAndWait("text", "a.txt");
        const cases = [[429, 503, "AI_RATE_LIMITED"], [500, 502, "AI_UNAVAILABLE"]];
        for (const [upstream, expected, code] of cases) {
            models.chat.invoke = async () => { throw geminiError(upstream); };
            const response = await client.ask("Why?");
            assert.equal(response.status, expected);
            assert.equal(response.body.code, code);
            assert.doesNotMatch(JSON.stringify(response.body), /Gemini said|stack/);
        }
        assert.equal(await countRows("chat_messages"), 0);
    });

    test("clearing the document while an answer is being generated is a clean conflict", async () => {
        await client.uploadAndWait("text", "a.txt");
        models.chat.invoke = async () => {
            await client.delete("/api/documents/active");
            return { text: "late answer" };
        };
        const response = await client.ask("Why?");
        assert.equal(response.status, 409);
        assert.equal(response.body.code, "DOCUMENT_CLEARED");
        assert.equal(await countRows("chat_messages"), 0);
    });

    test("questions are rate limited", async () => {
        for (let i = 0; i < 20; i += 1) {
            await client.ask("");
        }
        assert.equal((await client.ask("One more?")).status, 429);
    });
});
