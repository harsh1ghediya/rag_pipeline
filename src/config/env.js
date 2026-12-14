// Parses and validates environment variables. These functions are pure (no
// side effects on import) so scripts such as the migration runner can validate
// only the subset they need, and tests can call them directly.

export class ConfigError extends Error {
    constructor(problems) {
        super(
            `Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}\n` +
            "See .env.example and the README for how to set these values."
        );
        this.name = "ConfigError";
    }
}

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const DURATION = /^(\d+)\s*([smhd])$/;
const SECONDS_PER_UNIT = { s: 1, m: 60, h: 3600, d: 86400 };

function createReader(env) {
    const problems = [];

    const required = (name) => {
        const value = env[name]?.trim();
        if (!value) {
            problems.push(`${name} is required`);
        }
        return value ?? "";
    };

    const integer = (name, fallback, { min, max }) => {
        const raw = env[name]?.trim();
        if (!raw) {
            if (fallback === undefined) {
                problems.push(`${name} is required`);
            }
            return fallback;
        }
        const value = Number(raw);
        if (!Number.isInteger(value) || value < min || value > max) {
            problems.push(`${name} must be a whole number between ${min} and ${max}`);
        }
        return value;
    };

    const boolean = (name, fallback) => {
        const raw = env[name]?.trim().toLowerCase();
        if (!raw) {
            return fallback;
        }
        if (raw !== "true" && raw !== "false") {
            problems.push(`${name} must be "true" or "false"`);
        }
        return raw === "true";
    };

    return { problems, required, integer, boolean };
}

function readDatabase({ required, integer }, env) {
    return {
        host: required("DB_HOST"),
        port: integer("DB_PORT", 5432, { min: 1, max: 65535 }),
        database: required("DB_NAME"),
        user: required("DB_USER"),
        // May legitimately be empty (e.g. trust/peer authentication).
        password: env.DB_PASSWORD ?? "",
    };
}

export function parseDatabaseEnv(env) {
    const reader = createReader(env);
    const database = readDatabase(reader, env);

    if (reader.problems.length > 0) {
        throw new ConfigError(reader.problems);
    }
    return database;
}

export function parseEnv(env) {
    const reader = createReader(env);
    const { problems, required, integer, boolean } = reader;

    const isProduction = env.NODE_ENV === "production";
    const database = readDatabase(reader, env);

    const passwordHash = required("APP_PASSWORD_HASH");
    if (passwordHash && !BCRYPT_HASH.test(passwordHash)) {
        problems.push("APP_PASSWORD_HASH must be a bcrypt hash (run: npm run hash-password)");
    }

    const jwtSecret = required("JWT_SECRET");
    if (jwtSecret && jwtSecret.length < 32) {
        problems.push("JWT_SECRET must be at least 32 characters (run: openssl rand -base64 48)");
    }

    const expiresIn = env.JWT_EXPIRES_IN?.trim() || "8h";
    const duration = DURATION.exec(expiresIn);
    const sessionSeconds = duration ? Number(duration[1]) * SECONDS_PER_UNIT[duration[2]] : 0;
    if (sessionSeconds <= 0) {
        problems.push('JWT_EXPIRES_IN must be a duration such as "30m", "8h" or "7d"');
    }

    let frontendOrigin = required("FRONTEND_ORIGIN");
    if (frontendOrigin) {
        // Normalise to a bare origin, so a trailing slash does not break the
        // exact comparison made by the CORS and CSRF checks.
        const url = URL.canParse(frontendOrigin) ? new URL(frontendOrigin) : null;
        if (url?.protocol === "http:" || url?.protocol === "https:") {
            frontendOrigin = url.origin;
        } else {
            problems.push("FRONTEND_ORIGIN must be a URL such as http://localhost:5173");
        }
    }

    const config = {
        isProduction,
        port: integer("PORT", 3000, { min: 1, max: 65535 }),
        frontendOrigin,
        // Number of reverse proxies in front of the app. Needed for correct
        // client IPs in rate limiting; 0 means "not behind a proxy".
        trustProxy: integer("TRUST_PROXY", 0, { min: 0, max: 10 }),
        database,
        auth: {
            passwordHash,
            jwtSecret,
            sessionSeconds,
            cookieSecure: boolean("COOKIE_SECURE", isProduction),
        },
        gemini: {
            apiKey: required("GOOGLE_API_KEY"),
            chatModel: required("GEMINI_MODEL"),
            embeddingModel: env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001",
        },
        uploads: {
            dir: env.UPLOAD_DIR?.trim() || "./uploads",
            maxSizeMb: integer("MAX_UPLOAD_SIZE_MB", 10, { min: 1, max: 100 }),
            maxPdfPages: integer("MAX_PDF_PAGES", 100, { min: 1, max: 5000 }),
            maxTextChars: integer("MAX_EXTRACTED_TEXT_CHARS", 500_000, { min: 1, max: 10_000_000 }),
        },
        retrievalCount: integer("RETRIEVAL_COUNT", 3, { min: 1, max: 20 }),
    };

    if (problems.length > 0) {
        throw new ConfigError(problems);
    }
    return config;
}
