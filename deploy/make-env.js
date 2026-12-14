// Usage: node deploy/make-env.js <domain>
// Creates deploy/.env for the server: reuses the app password and Gemini
// settings from the local .env, and generates new secrets for everything else.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "dotenv";

const REQUIRED = ["APP_PASSWORD_HASH", "GOOGLE_API_KEY", "GEMINI_MODEL"];
const OPTIONAL = [
    "GEMINI_EMBEDDING_MODEL", "JWT_EXPIRES_IN", "MAX_UPLOAD_SIZE_MB",
    "MAX_PDF_PAGES", "MAX_EXTRACTED_TEXT_CHARS", "RETRIEVAL_COUNT",
];

const domain = process.argv[2];
if (!/^[a-z0-9.-]+$/i.test(domain ?? "")) {
    console.error("Usage: node deploy/make-env.js <domain>   (without https://)");
    process.exit(1);
}

const local = parse(readFileSync(new URL("../.env", import.meta.url)));
const missing = REQUIRED.filter((name) => !local[name]);
if (missing.length > 0) {
    console.error(`Set these in .env first: ${missing.join(", ")}`);
    process.exit(1);
}

const values = {
    DOMAIN: domain,
    DB_PASSWORD: randomBytes(24).toString("hex"),
    JWT_SECRET: randomBytes(48).toString("base64url"),
    ...Object.fromEntries([...REQUIRED, ...OPTIONAL].filter((name) => local[name]).map((name) => [name, local[name]])),
};
// Single quotes: Docker Compose would otherwise expand the "$" in the hash.
const content = Object.entries(values).map(([name, value]) => `${name}='${value}'\n`).join("");

// "wx" never overwrites: losing DB_PASSWORD would lock the app out of its database.
writeFileSync(new URL(".env", import.meta.url), content, { mode: 0o600, flag: "wx" });
console.log(`Created deploy/.env for ${domain}`);
