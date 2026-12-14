import { config } from "../config/index.js";
import { AppError } from "../utils/errors.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// CSRF protection, on top of the SameSite=Strict cookie: anything that changes
// state must come from our own frontend. Browsers always send Origin on such
// requests, and other sites cannot forge it.
export function requireTrustedOrigin(req, _res, next) {
    if (SAFE_METHODS.has(req.method)) {
        return next();
    }
    const referer = req.get("referer");
    const origin = req.get("origin")
        ?? (referer && URL.canParse(referer) ? new URL(referer).origin : undefined);

    if (origin !== config.frontendOrigin) {
        throw new AppError(403, "UNTRUSTED_ORIGIN", "This request did not come from the application.");
    }
    next();
}
