import { config } from "../config/index.js";
import { SESSION_COOKIE, cookieOptions } from "../middleware/auth.js";
import { createSessionToken, revokeSession, verifyPassword } from "../services/auth.service.js";
import { AppError } from "../utils/errors.js";

const MAX_PASSWORD_LENGTH = 200;

export async function login(req, res) {
    const password = req.body?.password;
    if (typeof password !== "string" || !password || password.length > MAX_PASSWORD_LENGTH) {
        throw new AppError(400, "PASSWORD_REQUIRED", "Enter the application password.");
    }
    if (!await verifyPassword(password)) {
        throw new AppError(401, "INVALID_PASSWORD", "Incorrect password.");
    }
    res.cookie(SESSION_COOKIE, createSessionToken(), {
        ...cookieOptions,
        maxAge: config.auth.sessionSeconds * 1000,
    });
    res.json({ success: true, data: { authenticated: true } });
}

export function verify(req, res) {
    res.json({ success: true, data: { authenticated: true, expiresAt: req.session.expiresAt } });
}

export async function logout(req, res) {
    await revokeSession(req.session);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.json({ success: true, data: { authenticated: false } });
}
