import { rateLimit } from "express-rate-limit";

const MINUTE = 60_000;

const createLimiter = (options) => rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => {
        res.status(429).json({
            success: false,
            message: "Too many requests. Please wait a while and try again.",
            code: "RATE_LIMITED",
        });
    },
    ...options,
});

// Counters are in memory, per process. Created per app so that tests do not
// share state.
export const createRateLimiters = () => ({
    // Only failed logins count, so normal use is never locked out.
    login: createLimiter({ windowMs: 15 * MINUTE, limit: 10, skipSuccessfulRequests: true }),
    upload: createLimiter({ windowMs: 15 * MINUTE, limit: 30 }),
    chat: createLimiter({ windowMs: MINUTE, limit: 20 }),
});
