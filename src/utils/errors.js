// An error whose message is safe to show to the user. Anything that is not an
// AppError is reported to the client as a generic 500.
export class AppError extends Error {
    constructor(status, code, message, options) {
        super(message, options);
        this.name = "AppError";
        this.status = status;
        this.code = code;
    }
}

// Logs enough to diagnose a problem without dumping whole error objects, which
// can carry request bodies, document text or query parameters.
export function logError(context, error) {
    const root = error?.cause ?? error;
    const details = [root?.name, root?.code, root?.status].filter(Boolean).join(" ");
    const message = String(root?.message ?? root).split("\n")[0].slice(0, 300);
    console.error(`[${context}] ${details}: ${message}`);

    if (!(error instanceof AppError) && root?.stack) {
        console.error(root.stack.split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 8).join("\n"));
    }
}
