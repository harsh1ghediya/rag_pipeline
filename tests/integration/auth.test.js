import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, test } from "node:test";
import jwt from "jsonwebtoken";
import { ORIGIN, shutdownTests, startTestApp } from "../helpers/testApp.js";

const PROTECTED = [
    ["GET", "/api/auth/verify"],
    ["POST", "/api/auth/logout"],
    ["POST", "/api/documents/upload"],
    ["POST", "/api/documents/retry"],
    ["GET", "/api/documents/active"],
    ["GET", "/api/documents/status"],
    ["DELETE", "/api/documents/active"],
    ["POST", "/api/chat/ask"],
    ["GET", "/api/chat/history"],
];

describe("authentication", () => {
    let app;
    beforeEach(async () => { app = await startTestApp(); });
    afterEach(() => app.close());
    after(shutdownTests);

    test("the correct password starts a session in a locked-down cookie", async () => {
        const client = app.client();
        const response = await client.login();
        assert.equal(response.status, 200);
        assert.match(response.setCookie, /HttpOnly/);
        assert.match(response.setCookie, /SameSite=Strict/);
        assert.doesNotMatch(JSON.stringify(response.body), /eyJ/, "token must not be in the body");
        assert.equal((await client.get("/api/auth/verify")).status, 200);
    });

    test("a wrong or missing password is rejected", async () => {
        const client = app.client();
        const wrong = await client.login("nope");
        assert.equal(wrong.status, 401);
        assert.deepEqual(wrong.body, { success: false, message: "Incorrect password.", code: "INVALID_PASSWORD" });
        assert.equal(wrong.setCookie, undefined);
        assert.equal((await client.post("/api/auth/login", {})).status, 400);
        assert.equal((await client.post("/api/auth/login", { password: { $ne: 1 } })).status, 400);
    });

    test("every protected endpoint rejects unauthenticated requests", async () => {
        for (const [method, route] of PROTECTED) {
            const response = await app.client().request(method, route);
            assert.equal(response.status, 401, `${method} ${route}`);
            assert.equal(response.body.code, "UNAUTHENTICATED");
        }
    });

    test("forged and expired tokens are rejected", async () => {
        const sign = (secret, options) => jwt.sign({}, secret, {
            subject: "owner", jwtid: "7d4df9ad-7a37-4bb4-8d0f-0e1a6a0f9a11", ...options,
        });
        const tokens = {
            "wrong secret": sign("another-secret-another-secret-another", { expiresIn: 60 }),
            expired: sign(process.env.JWT_SECRET, { expiresIn: -1 }),
            unsigned: sign("", { algorithm: "none", expiresIn: 60 }),
            garbage: "abc",
        };
        for (const [name, token] of Object.entries(tokens)) {
            const client = app.client();
            client.cookie = `session=${token}`;
            assert.equal((await client.get("/api/auth/verify")).status, 401, name);
        }
    });

    test("logout clears the cookie and invalidates the token itself", async () => {
        const client = app.client();
        await client.login();
        const stolen = client.cookie;

        const response = await client.post("/api/auth/logout");
        assert.equal(response.status, 200);
        assert.match(response.setCookie, /^session=;/);

        client.cookie = stolen;
        assert.equal((await client.get("/api/auth/verify")).status, 401);
    });

    test("repeated failed logins are rate limited", async () => {
        const client = app.client();
        for (let i = 0; i < 10; i += 1) {
            assert.equal((await client.login("wrong")).status, 401);
        }
        const blocked = await client.login();
        assert.equal(blocked.status, 429);
        assert.equal(blocked.body.code, "RATE_LIMITED");
    });

    test("state-changing requests from other origins are refused", async () => {
        const client = app.client();
        await client.login();
        for (const origin of ["https://evil.example", "null", `${ORIGIN}.evil.example`]) {
            const response = await client.request("DELETE", "/api/documents/active", { headers: { origin } });
            assert.equal(response.status, 403, origin);
        }
        const noOrigin = await fetch(`${app.baseUrl}/api/auth/logout`, {
            method: "POST", headers: { cookie: client.cookie },
        });
        assert.equal(noOrigin.status, 403);
    });

    test("CORS only ever allows the configured origin", async () => {
        const response = await app.client().request("GET", "/api/health", { headers: { origin: "https://evil.example" } });
        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { success: true, data: { status: "ok" } });
        assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
    });

    test("malformed JSON and unknown routes use the error format", async () => {
        const bad = await fetch(`${app.baseUrl}/api/auth/login`, {
            method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: "{oops",
        });
        assert.equal(bad.status, 400);
        assert.equal((await bad.json()).code, "INVALID_REQUEST");
        assert.equal((await app.client().get("/api/nope")).status, 404);
    });
});
