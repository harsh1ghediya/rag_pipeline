import { config } from "../config/index.js";
import { verifySessionToken } from "../services/auth.service.js";
import { AppError } from "../utils/errors.js";

export const SESSION_COOKIE = "session";

export const cookieOptions = {
    httpOnly: true,
    secure: config.auth.cookieSecure,
    sameSite: "strict",
    path: "/api",
};

export async function requireAuth(req, res, next) {
    const token = req.cookies?.[SESSION_COOKIE];
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
        throw new AppError(401, "UNAUTHENTICATED", "Please log in to continue.");
    }
    req.session = session;
    res.set("Cache-Control", "no-store");
    next();
}
