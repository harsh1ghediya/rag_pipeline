import { AppError, logError } from "../utils/errors.js";

export function notFound(_req, _res, next) {
    next(new AppError(404, "NOT_FOUND", "Not found."));
}

function toAppError(error) {
    if (error instanceof AppError) {
        return error;
    }
    if (error.type === "entity.too.large") {
        return new AppError(413, "REQUEST_TOO_LARGE", "The request is too large.");
    }
    // Other errors raised by the body parser, e.g. malformed JSON.
    if (error.type && error.status >= 400 && error.status < 500) {
        return new AppError(400, "INVALID_REQUEST", "The request body is not valid JSON.");
    }
    return new AppError(500, "INTERNAL_ERROR", "Something went wrong. Please try again.", { cause: error });
}

// Express recognises error handlers by their four parameters.
// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, _next) {
    const appError = toAppError(error);
    if (appError.status >= 500) {
        // The original error, so unexpected failures are logged with a stack.
        logError(`${req.method} ${req.path}`, error);
    }
    if (res.headersSent) {
        res.destroy();
        return;
    }
    res.status(appError.status).json({
        success: false,
        message: appError.message,
        code: appError.code,
    });
}
