import type { Answer, ChatMessage, DocumentState } from "./types";

export class ApiError extends Error {
    readonly status: number; // 0 = the server could not be reached
    readonly code: string;

    constructor(status: number, code: string, message: string) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
    }
}

const networkError = () =>
    new ApiError(0, "NETWORK_ERROR", "Could not reach the server. Check your connection and try again.");

export const errorMessage = (error: unknown) =>
    error instanceof ApiError ? error.message : "Something went wrong. Please try again.";

// Called whenever the session turns out to be missing or expired, so every
// request handles that the same way.
let onSessionExpired = () => {};
export function setSessionExpiredHandler(handler: () => void) {
    onSessionExpired = handler;
}

function parseResponse<T>(status: number, text: string): T {
    let body: { success?: boolean; data?: T; message?: string; code?: string } | null = null;
    try {
        body = JSON.parse(text);
    } catch {
        // Not from our API, e.g. an HTML error page from a proxy.
    }
    if (body?.success) {
        return body.data as T;
    }
    if (body?.code === "UNAUTHENTICATED") {
        onSessionExpired();
    }
    throw new ApiError(
        status,
        body?.code ?? "SERVER_ERROR",
        body?.message ?? "The server is not available right now. Please try again."
    );
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    let text: string;
    try {
        response = await fetch(`/api${path}`, {
            method,
            credentials: "include",
            headers: body === undefined ? undefined : { "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        text = await response.text();
    } catch {
        throw networkError();
    }
    return parseResponse<T>(response.status, text);
}

export const api = {
    login: (password: string) => request("POST", "/auth/login", { password }),
    logout: () => request("POST", "/auth/logout"),
    getDocument: () => request<DocumentState>("GET", "/documents/active"),
    retryDocument: () => request<DocumentState>("POST", "/documents/retry"),
    clearDocument: () => request("DELETE", "/documents/active"),
    getHistory: () => request<{ messages: ChatMessage[] }>("GET", "/chat/history"),
    ask: (question: string) => request<Answer>("POST", "/chat/ask", { question }),

    // Uses XMLHttpRequest because fetch() cannot report upload progress.
    upload: (file: File, onProgress: (fraction: number) => void) =>
        new Promise<DocumentState>((resolve, reject) => {
            const form = new FormData();
            form.append("file", file);

            const xhr = new XMLHttpRequest();
            xhr.open("POST", "/api/documents/upload");
            xhr.withCredentials = true;
            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable) {
                    onProgress(event.loaded / event.total);
                }
            };
            xhr.onload = () => {
                try {
                    resolve(parseResponse<DocumentState>(xhr.status, xhr.responseText));
                } catch (error) {
                    reject(error);
                }
            };
            xhr.onerror = () => reject(networkError());
            xhr.send(form);
        }),
};
