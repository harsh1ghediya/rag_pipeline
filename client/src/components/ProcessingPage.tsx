import { useState } from "react";
import { api, errorMessage } from "../api";
import type { ActiveDocument } from "../types";
import { Alert, ProgressBar } from "./common";

interface Props {
    document: ActiveDocument;
    onChanged: () => Promise<void>;
}

export function ProcessingPage({ document, onChanged }: Props) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const run = async (action: () => Promise<unknown>) => {
        setBusy(true);
        setError("");
        try {
            await action();
            await onChanged();
        } catch (actionError) {
            setError(errorMessage(actionError));
        } finally {
            setBusy(false);
        }
    };

    const failed = document.status === "failed";
    const { processedChunks, totalChunks } = document;

    return (
        <section className="card space-y-5">
            <div>
                <h2 className="text-lg font-semibold">
                    {failed ? "This document could not be processed" : "Processing your document"}
                </h2>
                {document.filename && <p className="mt-1 text-sm wrap-anywhere text-slate-600">{document.filename}</p>}
            </div>

            {error && <Alert>{error}</Alert>}

            {failed ? (
                <>
                    <Alert>{document.error?.message}</Alert>
                    <div className="flex flex-wrap gap-3">
                        {document.error?.retryable && (
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => void run(api.retryDocument)}>
                                Try again
                            </button>
                        )}
                        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run(api.clearDocument)}>
                            Choose a different file
                        </button>
                    </div>
                </>
            ) : (
                <>
                    {totalChunks > 0
                        ? <ProgressBar label="Indexing the text" value={processedChunks / totalChunks} />
                        : <ProgressBar label={document.status === "uploading" ? "Receiving the file" : "Reading the text"} />}
                    <p className="text-sm text-slate-600">
                        Long documents can take a few minutes. You can reload or come back to this page.
                    </p>
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run(api.clearDocument)}>
                        Cancel
                    </button>
                </>
            )}
        </section>
    );
}
