import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { ApiError, api, errorMessage } from "../api";
import type { ActiveDocument, ChatMessage, Source } from "../types";
import { Alert, Spinner } from "./common";
import { ConfirmDialog } from "./ConfirmDialog";

const MAX_QUESTION_LENGTH = 2000;

interface Props {
    document: ActiveDocument;
    notice: string;
    onCleared: () => Promise<void>;
    onStale: () => Promise<void>; // The document changed on the server.
    onLogout: () => void;
}

export function ChatPage({ document, notice, onCleared, onStale, onLogout }: Props) {
    const [messages, setMessages] = useState<ChatMessage[] | null>(null); // null = not loaded
    const [historyError, setHistoryError] = useState("");
    const [draft, setDraft] = useState("");
    // The question being answered, or the one that just failed.
    const [pending, setPending] = useState<{ question: string; error: string } | null>(null);
    const [dialog, setDialog] = useState<"closed" | "open" | "clearing">("closed");
    const [clearError, setClearError] = useState("");

    const bottomRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    const sending = pending !== null && !pending.error;

    const loadHistory = useCallback(async () => {
        try {
            setMessages((await api.getHistory()).messages);
            setHistoryError("");
        } catch (error) {
            setHistoryError(errorMessage(error));
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void loadHistory();
    }, [loadHistory]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ block: "end" });
    }, [messages, pending]);

    const send = async (text: string) => {
        const question = text.trim();
        if (!question || sending || messages === null) {
            return;
        }
        setDraft("");
        setPending({ question, error: "" });
        try {
            const { answer, sources } = await api.ask(question);
            setMessages((current) => [
                ...(current ?? []),
                { id: crypto.randomUUID(), role: "user", content: question, sources: [] },
                { id: crypto.randomUUID(), role: "assistant", content: answer, sources },
            ]);
            setPending(null);
            inputRef.current?.focus();
        } catch (error) {
            setPending({ question, error: errorMessage(error) });
            if (error instanceof ApiError && error.status === 409) {
                await onStale();
            }
        }
    };

    const submit = (event: FormEvent) => {
        event.preventDefault();
        void send(draft);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
        // isComposing: Enter is confirming an input-method suggestion.
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send(draft);
        }
    };

    const clear = async () => {
        setDialog("clearing");
        setClearError("");
        try {
            await api.clearDocument();
            await onCleared();
        } catch (error) {
            setClearError(errorMessage(error));
        }
        // Still mounted only if something failed.
        setDialog("open");
    };

    return (
        <div className="flex h-dvh flex-col">
            <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
                <div className="min-w-0 flex-1 basis-48">
                    <h1 className="font-semibold">Document Q&amp;A</h1>
                    <p className="flex items-center gap-2 text-sm text-slate-600">
                        <span className="truncate" title={document.filename ?? undefined}>{document.filename}</span>
                        <span className="shrink-0 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">Ready</span>
                    </p>
                </div>
                <div className="flex gap-2">
                    <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => {
                            setClearError("");
                            setDialog("open");
                        }}
                    >
                        Clear Document
                    </button>
                    <button type="button" className="btn-secondary" onClick={onLogout}>Log out</button>
                </div>
            </header>

            <main className="flex-1 overflow-y-auto px-4 py-6">
                <div className="mx-auto max-w-3xl space-y-4" role="log" aria-label="Conversation">
                    {notice && <Alert>{notice}</Alert>}
                    {historyError ? (
                        <Alert>
                            <p>{historyError}</p>
                            <button type="button" className="mt-2 font-medium underline" onClick={() => void loadHistory()}>
                                Reload conversation
                            </button>
                        </Alert>
                    ) : messages === null && <Spinner label="Loading conversation…" />}

                    {messages?.length === 0 && !pending && (
                        <p className="py-16 text-center text-slate-600">
                            Ask a question about this document, such as “What is this document about?”
                        </p>
                    )}
                    {messages?.map((message) => <Message key={message.id} {...message} />)}

                    {pending && (
                        <>
                            <Message role="user" content={pending.question} sources={[]} />
                            {pending.error ? (
                                <Alert>
                                    <p>{pending.error}</p>
                                    <button
                                        type="button"
                                        className="mt-2 font-medium underline"
                                        onClick={() => void send(pending.question)}
                                    >
                                        Try again
                                    </button>
                                </Alert>
                            ) : <div className="flex"><Spinner label="Searching the document…" /></div>}
                        </>
                    )}
                    <div ref={bottomRef} />
                </div>
            </main>

            <form onSubmit={submit} className="border-t border-slate-200 bg-white px-4 py-3">
                <div className="mx-auto flex max-w-3xl items-end gap-3">
                    <label htmlFor="question" className="sr-only">Your question</label>
                    <textarea
                        id="question"
                        ref={inputRef}
                        rows={2}
                        autoFocus
                        maxLength={MAX_QUESTION_LENGTH}
                        placeholder="Ask about this document"
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={handleKeyDown}
                        className="min-w-0 flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2"
                    />
                    <button type="submit" className="btn-primary" disabled={sending || messages === null || !draft.trim()}>
                        Send
                    </button>
                </div>
            </form>

            {dialog !== "closed" && (
                <ConfirmDialog
                    title="Clear this document?"
                    confirmLabel="Clear document"
                    busyLabel="Clearing…"
                    busy={dialog === "clearing"}
                    error={clearError}
                    onConfirm={() => void clear()}
                    onCancel={() => setDialog("closed")}
                >
                    “{document.filename}” and this conversation will be permanently deleted.
                    You can then upload another document.
                </ConfirmDialog>
            )}
        </div>
    );
}

function Message({ role, content, sources }: Pick<ChatMessage, "role" | "content" | "sources">) {
    const isUser = role === "user";
    return (
        <article
            aria-label={isUser ? "You" : "Assistant"}
            className={`w-fit max-w-[90%] rounded-xl px-4 py-3 ${isUser ? "ml-auto bg-teal-700 text-white" : "border border-slate-200 bg-white"}`}
        >
            {/* Plain text: React escapes it, so markup in an answer stays inert. */}
            <p className="whitespace-pre-wrap wrap-anywhere">{content}</p>
            {sources.length > 0 && <Sources sources={sources} />}
        </article>
    );
}

function Sources({ sources }: { sources: Source[] }) {
    const pages = [...new Set(sources.map((source) => source.page).filter((page) => page !== null))].sort((a, b) => a - b);
    return (
        <details className="mt-3 border-t border-slate-200 pt-2 text-sm">
            <summary className="cursor-pointer text-slate-600">
                Sources{pages.length > 0 && ` (${pages.length === 1 ? "page" : "pages"} ${pages.join(", ")})`}
            </summary>
            <ol className="mt-2 space-y-2">
                {sources.map((source, index) => (
                    <li key={index} className="rounded-lg bg-slate-50 p-3">
                        {source.page !== null && <p className="mb-1 font-medium">Page {source.page}</p>}
                        <p className="whitespace-pre-wrap wrap-anywhere text-slate-600">{source.content}</p>
                    </li>
                ))}
            </ol>
        </details>
    );
}
