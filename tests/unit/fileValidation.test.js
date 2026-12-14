import assert from "node:assert/strict";
import { test } from "node:test";
import { contentMatchesType, sanitizeFilename, typeFromFilename } from "../../src/utils/fileValidation.js";
import { inflatesWithin, listZipEntries } from "../../src/utils/zip.js";
import { buildDocx, buildPdf, buildZip } from "../helpers/fixtures.js";

test("recognises types by extension, ignoring case", () => {
    assert.equal(typeFromFilename("Report.PDF"), "pdf");
    assert.equal(typeFromFilename("notes.txt"), "txt");
    for (const name of ["run.exe", "page.html", "old.doc", "a.pdf.zip", "pdf", ""]) {
        assert.equal(typeFromFilename(name), null, name);
    }
});

test("checks the content, not just the name", () => {
    assert.ok(contentMatchesType(buildPdf(["Hi"]), "pdf"));
    assert.ok(contentMatchesType(buildDocx(["Hi"]), "docx"));
    assert.ok(contentMatchesType(Buffer.from("Olá, 世界\r\n\tok"), "txt"));

    assert.ok(!contentMatchesType(Buffer.from("MZ\x90\x00 executable"), "pdf"));
    assert.ok(!contentMatchesType(buildZip({ "xl/workbook.xml": "<a/>" }), "docx"));
    assert.ok(!contentMatchesType(buildDocx(["Hi"]).subarray(0, 200), "docx"));
    assert.ok(!contentMatchesType(Buffer.from([0x80, 0x81, 0xff]), "txt"));
    assert.ok(!contentMatchesType(Buffer.from("text\0with nul"), "txt"));
});

test("filenames are reduced to a safe display name", () => {
    assert.equal(sanitizeFilename("../../etc/passwd.txt"), "passwd.txt");
    assert.equal(sanitizeFilename("C:\\Users\\me\\résumé.pdf"), "résumé.pdf");
    assert.equal(sanitizeFilename("a\u0000b\u202egpj.txt"), "abgpj.txt");
    const long = sanitizeFilename(`${"x".repeat(500)}.pdf`);
    assert.equal(long.length, 200);
    assert.ok(long.endsWith(".pdf"));
});

test("zip inspection survives garbage and stops zip bombs", () => {
    assert.equal(listZipEntries(Buffer.alloc(0)), null);
    assert.equal(listZipEntries(Buffer.alloc(100)), null);

    const bomb = buildZip({ "word/document.xml": Buffer.alloc(5_000_000) });
    assert.ok(bomb.length < 10_000);
    assert.equal(inflatesWithin(bomb, 1_000_000), false);
    assert.equal(inflatesWithin(bomb, 6_000_000), true);
});
