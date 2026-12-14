import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, afterEach, beforeEach, describe, test } from "node:test";
import { fakeVector } from "../helpers/fakeModels.js";
import {
    countRows, models, pool, shutdownTests, startTestApp, storedFiles, uploadDir,
} from "../helpers/testApp.js";

const { recoverAfterRestart, removeStoredFile } = await import("../../src/services/cleanup.service.js");

describe("cleanup", () => {
    let app;
    let client;
    beforeEach(async () => {
        app = await startTestApp();
        client = app.client();
        await client.login();
    });
    afterEach(() => app.close());
    after(shutdownTests);

    test("removes the document, chunks, chat and file, and nothing else", async () => {
        await pool.query("CREATE TABLE IF NOT EXISTS clinic_documents (id SERIAL, content TEXT)");
        await pool.query("INSERT INTO clinic_documents (content) VALUES ('legacy')");
        await writeFile(path.join(uploadDir, "unrelated.txt"), "keep me");
        try {
            await client.uploadAndWait("text", "a.txt");
            await client.ask("Why?");
            assert.equal((await storedFiles()).length, 2);

            const response = await client.delete("/api/documents/active");
            assert.equal(response.status, 200);
            assert.deepEqual(response.body, { success: true, data: { cleared: true } });

            for (const table of ["documents", "document_chunks", "chat_messages"]) {
                assert.equal(await countRows(table), 0, table);
            }
            assert.deepEqual(await storedFiles(), ["unrelated.txt"]);
            assert.equal(await countRows("clinic_documents"), 1);
        } finally {
            await pool.query("DROP TABLE clinic_documents");
        }
    });

    test("is idempotent", async () => {
        for (let i = 0; i < 2; i += 1) {
            const response = await client.delete("/api/documents/active");
            assert.equal(response.status, 200);
            assert.deepEqual(response.body.data, { cleared: false });
        }
    });

    test("a new document can follow, with no trace of the old one", async () => {
        await client.uploadAndWait("The launch code is alpha", "old.txt");
        await client.ask("What is the launch code?");
        await client.delete("/api/documents/active");

        await client.uploadAndWait("Bananas are yellow", "new.txt");
        assert.deepEqual((await client.get("/api/chat/history")).body.data.messages, []);
        const { body } = await client.ask("What is the launch code?");
        assert.deepEqual(body.data.sources, [{ content: "Bananas are yellow", page: null }]);
        assert.doesNotMatch(models.chat.calls.at(-1).join(), /alpha/);
    });

    test("clearing while processing cancels the job for good", async () => {
        let finishEmbedding;
        const embedding = new Promise((resolve) => { finishEmbedding = resolve; });
        const started = new Promise((resolve) => {
            models.documentEmbeddings.embedDocuments = async (texts) => {
                resolve();
                await embedding;
                return texts.map(fakeVector);
            };
        });
        await client.upload("old text", "old.txt");
        await started;
        assert.deepEqual((await client.delete("/api/documents/active")).body.data, { cleared: true });

        models.documentEmbeddings.embedDocuments = async (texts) => texts.map(fakeVector);
        const document = await client.uploadAndWait("new text", "new.txt");
        finishEmbedding();
        await new Promise((resolve) => { setTimeout(resolve, 100); });

        const { rows } = await pool.query("SELECT document_id, content FROM document_chunks");
        assert.deepEqual(rows, [{ document_id: document.id, content: "new text" }]);
    });

    test("a restart turns interrupted work into a retryable failure", async () => {
        await client.uploadAndWait("text", "a.txt");
        await pool.query("DELETE FROM document_chunks");
        await pool.query("UPDATE documents SET status = 'processing'");
        await recoverAfterRestart();

        const { document } = (await client.get("/api/documents/active")).body.data;
        assert.equal(document.status, "failed");
        assert.equal(document.error.code, "INTERRUPTED");
        assert.equal(document.error.retryable, true);

        await client.post("/api/documents/retry");
        assert.equal((await client.waitUntilProcessed()).status, "completed");
    });

    test("a restart frees half-finished uploads and sweeps orphan files", async () => {
        const id = "22222222-2222-4222-8222-222222222222";
        await pool.query("INSERT INTO documents (id, status) VALUES ($1, 'uploading')", [id]);
        await writeFile(path.join(uploadDir, `${id}.pdf`), "partial");
        await recoverAfterRestart();
        assert.equal(await countRows("documents"), 0);
        assert.deepEqual(await storedFiles(), []);
    });

    test("never deletes a path it did not generate", async () => {
        for (const name of ["../../etc/passwd", "/etc/passwd", "notes.txt", ""]) {
            await assert.rejects(removeStoredFile(name));
        }
    });
});
