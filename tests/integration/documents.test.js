import assert from "node:assert/strict";
import http from "node:http";
import { after, afterEach, beforeEach, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fakeVector, geminiError } from "../helpers/fakeModels.js";
import { buildDocx, buildPdf, buildZip, encryptedPdf } from "../helpers/fixtures.js";
import {
    ORIGIN, PAGE_LIMIT, TEXT_LIMIT, countRows, models, pool, shutdownTests, startTestApp, storedFiles,
} from "../helpers/testApp.js";

describe("documents", () => {
    let app;
    let client;
    beforeEach(async () => {
        app = await startTestApp();
        client = app.client();
        await client.login();
    });
    afterEach(() => app.close());
    after(shutdownTests);

    const assertSlotIsFree = async () => {
        assert.equal((await client.get("/api/documents/active")).body.data.document, null);
        assert.deepEqual(await storedFiles(), []);
    };

    describe("upload", () => {
        test("starts empty and reports the configured limits", async () => {
            const { body } = await client.get("/api/documents/active");
            assert.equal(body.data.document, null);
            assert.deepEqual(body.data.limits, {
                fileTypes: ["pdf", "docx", "txt"],
                maxUploadSizeMb: 1,
                maxPdfPages: PAGE_LIMIT,
                maxExtractedTextChars: TEXT_LIMIT,
            });
        });

        test("a PDF is processed and keeps its page numbers", async () => {
            const response = await client.upload(buildPdf(["First page text", "", "Third page text"]), "Report.pdf");
            assert.equal(response.status, 202);
            assert.equal(response.body.data.document.status, "processing");

            const document = await client.waitUntilProcessed();
            assert.equal(document.status, "completed");
            assert.equal(document.filename, "Report.pdf");
            assert.equal(document.totalChunks, 2);
            const { rows } = await pool.query("SELECT document_id, content, metadata FROM document_chunks ORDER BY chunk_index");
            assert.deepEqual(rows.map((row) => row.metadata.loc.pageNumber), [1, 3]);
            assert.ok(rows.every((row) => row.document_id === document.id));
        });

        test("a DOCX and a TXT are processed", async () => {
            const docx = await client.uploadAndWait(buildDocx(["Quarterly results", "Revenue grew"]), "q.docx");
            assert.equal(docx.status, "completed");
            await client.delete("/api/documents/active");

            const txt = await client.uploadAndWait("\uFEFFPlain text – with ünïcode", "nötes.txt");
            assert.equal(txt.status, "completed");
            assert.equal(txt.filename, "nötes.txt");
            const { rows } = await pool.query("SELECT content FROM document_chunks");
            assert.equal(rows[0].content, "Plain text – with ünïcode");
        });

        test("a document larger than one embedding batch is stored completely and in order", async () => {
            const text = Array.from({ length: 5000 }, (_v, i) => `word${i}`).join(" ");
            const document = await client.uploadAndWait(text, "long.txt");
            assert.equal(document.status, "completed");
            assert.ok(document.totalChunks > 100);
            assert.equal(document.processedChunks, document.totalChunks);
            assert.equal(await countRows("document_chunks"), document.totalChunks);
            const { rows } = await pool.query("SELECT content FROM document_chunks ORDER BY chunk_index");
            assert.ok(rows[0].content.startsWith("word0 "));
            assert.ok(rows.at(-1).content.endsWith("word4999"));
        });

        test("unsupported, disguised and empty files are rejected and free the slot", async () => {
            const cases = [
                ["program.exe", "MZ", 415, "UNSUPPORTED_FILE_TYPE"],
                ["page.html", "<p>hi</p>", 415, "UNSUPPORTED_FILE_TYPE"],
                ["archive.zip", buildZip({ a: "b" }), 415, "UNSUPPORTED_FILE_TYPE"],
                ["fake.pdf", "just text", 415, "FILE_CONTENT_MISMATCH"],
                ["fake.docx", buildZip({ a: "b" }), 415, "FILE_CONTENT_MISMATCH"],
                ["binary.txt", Buffer.from([0, 1, 2, 255]), 415, "FILE_CONTENT_MISMATCH"],
                ["empty.txt", "", 400, "EMPTY_DOCUMENT"],
            ];
            for (const [name, content, status, code] of cases) {
                // A lying MIME type must make no difference.
                const response = await client.upload(content, name, "application/pdf");
                assert.equal(response.status, status, name);
                assert.equal(response.body.code, code, name);
                await assertSlotIsFree();
            }
        });

        test("the size limit is enforced", async () => {
            const limit = 1024 * 1024;
            const response = await client.upload("a".repeat(limit + 1), "big.txt");
            assert.equal(response.status, 413);
            assert.equal(response.body.code, "FILE_TOO_LARGE");
            await assertSlotIsFree();
        });

        test("a request without a file is rejected", async () => {
            const form = new FormData();
            form.append("other", new Blob(["x"]), "x.txt");
            assert.equal((await client.request("POST", "/api/documents/upload", { form })).status, 400);
            assert.equal((await client.post("/api/documents/upload", {})).status, 400);
            await assertSlotIsFree();
        });

        test("a connection dropped mid-upload frees the slot", async () => {
            const request = http.request(`${app.baseUrl}/api/documents/upload`, {
                method: "POST",
                headers: {
                    origin: ORIGIN, cookie: client.cookie,
                    "content-type": "multipart/form-data; boundary=x", "content-length": 100_000,
                },
            });
            request.on("error", () => {});
            request.write('--x\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\npartial');
            while (await countRows("documents") === 0) {
                await delay(5);
            }
            request.destroy();
            for (let i = 0; i < 200 && await countRows("documents") > 0; i += 1) {
                await delay(10);
            }
            await assertSlotIsFree();
        });
    });

    describe("rejection during processing", () => {
        const cases = {
            "corrupt PDF": ["bad.pdf", Buffer.from("%PDF-1.4\ngarbage"), "UNREADABLE_DOCUMENT"],
            "corrupt DOCX": ["bad.docx", buildZip({ "[Content_Types].xml": "x", "word/document.xml": "<oops" }), "UNREADABLE_DOCUMENT"],
            "encrypted PDF": ["locked.pdf", encryptedPdf, "ENCRYPTED_PDF"],
            "PDF over the page limit": ["long.pdf", buildPdf(Array(PAGE_LIMIT + 1).fill("Text")), "TOO_MANY_PAGES"],
            "PDF without text": ["scan.pdf", buildPdf(["", ""]), "EMPTY_DOCUMENT"],
            "TXT with only punctuation": ["dots.txt", " ... \n --- ", "EMPTY_DOCUMENT"],
            "too much text": ["huge.txt", "a".repeat(TEXT_LIMIT + 1), "TOO_MUCH_TEXT"],
        };
        for (const [name, [filename, content, code]] of Object.entries(cases)) {
            test(`${name} fails with ${code} and stores nothing`, async () => {
                const document = await client.uploadAndWait(content, filename);
                assert.equal(document.status, "failed");
                assert.equal(document.error.code, code);
                assert.equal(document.error.retryable, false);
                assert.equal(await countRows("document_chunks"), 0);
                assert.equal((await client.post("/api/documents/retry")).status, 409);
            });
        }

        test("a PDF exactly at the page limit is accepted", async () => {
            const document = await client.uploadAndWait(buildPdf(Array(PAGE_LIMIT).fill("Text")), "ok.pdf");
            assert.equal(document.status, "completed");
        });
    });

    describe("single active document", () => {
        test("a second upload is refused while one is active, in any state", async () => {
            await client.uploadAndWait("first document", "first.txt");
            const response = await client.upload("second document", "second.txt");
            assert.equal(response.status, 409);
            assert.equal(response.body.code, "DOCUMENT_ALREADY_ACTIVE");

            const { document } = (await client.get("/api/documents/active")).body.data;
            assert.equal(document.filename, "first.txt");
            assert.equal((await storedFiles()).length, 1);

            await pool.query("UPDATE documents SET status = 'failed'");
            assert.equal((await client.upload("third", "third.txt")).status, 409);
        });

        test("only one of many simultaneous uploads wins", async () => {
            const responses = await Promise.all(
                Array.from({ length: 8 }, (_v, i) => client.upload(`document ${i}`, `${i}.txt`))
            );
            const statuses = responses.map((response) => response.status).sort();
            assert.deepEqual(statuses, [202, ...Array(7).fill(409)]);
            assert.equal((await client.waitUntilProcessed()).status, "completed");
            assert.equal(await countRows("documents"), 1);
            assert.equal((await storedFiles()).length, 1);
        });
    });

    describe("embedding failures", () => {
        test("empty vectors (how LangChain reports a failed batch) never count as success", async () => {
            models.documentEmbeddings.embedDocuments = async (texts) => texts.map(() => []);
            models.queryEmbeddings.embedQuery = async () => { throw geminiError(429); };

            const document = await client.uploadAndWait("some text", "a.txt");
            assert.equal(document.status, "failed");
            assert.equal(document.error.code, "AI_RATE_LIMITED");
            assert.equal(document.error.retryable, true);
            assert.equal(await countRows("document_chunks"), 0);
        });

        test("failing on a later batch leaves no partial chunks", async () => {
            let calls = 0;
            models.documentEmbeddings.embedDocuments = async (texts) => {
                calls += 1;
                if (calls > 1) {
                    throw geminiError(503);
                }
                return texts.map(fakeVector);
            };
            const text = Array.from({ length: 5000 }, (_v, i) => `word${i}`).join(" ");
            const document = await client.uploadAndWait(text, "long.txt");
            assert.equal(document.status, "failed");
            assert.equal(await countRows("document_chunks"), 0);
            assert.doesNotMatch(JSON.stringify(document), /Gemini said/);
        });

        test("a temporary error is retried, a permanent one is not", async () => {
            let calls = 0;
            models.documentEmbeddings.embedDocuments = async (texts) => {
                calls += 1;
                if (calls === 1) {
                    throw geminiError(429);
                }
                return texts.map(fakeVector);
            };
            assert.equal((await client.uploadAndWait("text", "a.txt")).status, "completed");
            assert.equal(calls, 2);

            await client.delete("/api/documents/active");
            calls = 0;
            models.documentEmbeddings.embedDocuments = async () => {
                calls += 1;
                throw geminiError(400);
            };
            assert.equal((await client.uploadAndWait("text", "a.txt")).status, "failed");
            assert.equal(calls, 1);
        });

        test("vectors of the wrong size are refused", async () => {
            models.documentEmbeddings.embedDocuments = async (texts) => texts.map(() => [1, 2, 3]);
            const document = await client.uploadAndWait("text", "a.txt");
            assert.equal(document.error.code, "EMBEDDING_MISMATCH");
        });

        test("a failed document can be retried without uploading again", async () => {
            const working = models.documentEmbeddings.embedDocuments;
            models.documentEmbeddings.embedDocuments = async () => { throw geminiError(500); };
            assert.equal((await client.uploadAndWait("text", "a.txt")).status, "failed");

            models.documentEmbeddings.embedDocuments = working;
            assert.equal((await client.post("/api/documents/retry")).status, 202);
            const document = await client.waitUntilProcessed();
            assert.equal(document.status, "completed");
            assert.equal(document.error, null);
        });
    });
});
