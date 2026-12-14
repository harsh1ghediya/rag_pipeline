import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, parseEnv } from "../../src/config/env.js";

const valid = {
    FRONTEND_ORIGIN: "http://localhost:5173/",
    APP_PASSWORD_HASH: `$2b$12$${"a".repeat(53)}`,
    JWT_SECRET: "x".repeat(32),
    GOOGLE_API_KEY: "key",
    GEMINI_MODEL: "model",
    DB_HOST: "localhost",
    DB_NAME: "db",
    DB_USER: "user",
};

test("applies documented defaults and normalises the origin", () => {
    const config = parseEnv(valid);
    assert.equal(config.frontendOrigin, "http://localhost:5173");
    assert.equal(config.uploads.maxSizeMb, 10);
    assert.equal(config.uploads.maxPdfPages, 100);
    assert.equal(config.uploads.maxTextChars, 500_000);
    assert.equal(config.retrievalCount, 3);
    assert.equal(config.auth.sessionSeconds, 8 * 3600);
    assert.equal(config.auth.cookieSecure, false);
    assert.equal(parseEnv({ ...valid, NODE_ENV: "production" }).auth.cookieSecure, true);
});

test("reports every problem at once, without echoing values", () => {
    const bad = {
        ...valid,
        GOOGLE_API_KEY: "",
        APP_PASSWORD_HASH: "my-plaintext-password",
        JWT_SECRET: "short-secret",
        JWT_EXPIRES_IN: "soon",
        MAX_PDF_PAGES: "-1",
        FRONTEND_ORIGIN: "*",
    };
    assert.throws(() => parseEnv(bad), (error) => {
        assert.ok(error instanceof ConfigError);
        for (const name of [
            "GOOGLE_API_KEY", "APP_PASSWORD_HASH", "JWT_SECRET",
            "JWT_EXPIRES_IN", "MAX_PDF_PAGES", "FRONTEND_ORIGIN",
        ]) {
            assert.match(error.message, new RegExp(name));
        }
        assert.doesNotMatch(error.message, /my-plaintext-password|short-secret/);
        return true;
    });
});
