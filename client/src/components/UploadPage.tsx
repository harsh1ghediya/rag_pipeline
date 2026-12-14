import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { ApiError, api, errorMessage } from "../api";
import { formatBytes } from "../format";
import type { DocumentState, UploadLimits } from "../types";
import { Alert, ProgressBar } from "./common";

interface Props {
    limits: UploadLimits;
    onUploaded: (state: DocumentState) => void;
    onConflict: () => Promise<void>;
}

// For quick feedback only; the backend checks everything again.
function validate(file: File, limits: UploadLimits) {
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (!limits.fileTypes.some((type) => type === extension)) {
        return `"${file.name}" is not supported. Choose a PDF, DOCX or TXT file.`;
    }
    if (file.size === 0) {
        return `"${file.name}" is empty.`;
    }
    if (file.size > limits.maxUploadSizeMb * 1024 * 1024) {
        return `"${file.name}" is ${formatBytes(file.size)}. The limit is ${limits.maxUploadSizeMb} MB.`;
    }
    return "";
}

export function UploadPage({ limits, onUploaded, onConflict }: Props) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<File | null>(null);
    const [progress, setProgress] = useState<number | null>(null); // null = not uploading
    const [dragging, setDragging] = useState(false);
    const [error, setError] = useState("");

    const uploading = progress !== null;

    const select = (selected: File | undefined) => {
        if (!selected || uploading) {
            return;
        }
        const problem = validate(selected, limits);
        setError(problem);
        setFile(problem ? null : selected);
    };

    const drop = (event: DragEvent) => {
        event.preventDefault();
        setDragging(false);
        if (event.dataTransfer.files.length > 1) {
            setError("Only one document can be uploaded at a time.");
            return;
        }
        select(event.dataTransfer.files[0]);
    };

    const upload = async () => {
        if (!file || uploading) {
            return;
        }
        setError("");
        setProgress(0);
        try {
            onUploaded(await api.upload(file, setProgress));
        } catch (uploadError) {
            setProgress(null);
            setError(errorMessage(uploadError));
            // Another tab got there first: show what is actually active.
            if (uploadError instanceof ApiError && uploadError.code === "DOCUMENT_ALREADY_ACTIVE") {
                await onConflict();
            }
        }
    };

    return (
        <section className="card space-y-5">
            <div>
                <h2 className="text-lg font-semibold">Upload a document</h2>
                <p className="mt-1 text-sm text-slate-600">Then ask questions about what it says.</p>
            </div>

            {error && <Alert>{error}</Alert>}

            <div
                onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={drop}
                className={`rounded-xl border-2 border-dashed px-4 py-10 text-center ${dragging ? "border-teal-700 bg-teal-50" : "border-slate-300"}`}
            >
                {file ? (
                    <>
                        <p className="font-medium wrap-anywhere">{file.name}</p>
                        <p className="mt-1 text-sm text-slate-600">{formatBytes(file.size)}</p>
                    </>
                ) : (
                    <p className="text-slate-600">Drag and drop a file here, or</p>
                )}
                {!uploading && (
                    <div className="mt-4 flex justify-center gap-3">
                        <button type="button" className="btn-secondary" onClick={() => inputRef.current?.click()}>
                            {file ? "Change file" : "Browse files"}
                        </button>
                        {file && (
                            <button type="button" className="btn-secondary" onClick={() => setFile(null)}>
                                Remove
                            </button>
                        )}
                    </div>
                )}
                <input
                    ref={inputRef}
                    type="file"
                    hidden
                    aria-label="Choose a document"
                    accept={limits.fileTypes.map((type) => `.${type}`).join(",")}
                    onChange={(event) => {
                        select(event.target.files?.[0]);
                        event.target.value = ""; // Allows choosing the same file again.
                    }}
                />
            </div>

            <p className="text-sm text-slate-600">
                PDF, DOCX or TXT, up to {limits.maxUploadSizeMb} MB. PDFs up to {limits.maxPdfPages} pages.
                Scanned documents without selectable text are not supported.
            </p>

            {uploading ? (
                <ProgressBar
                    label={progress < 1 ? "Uploading" : "Checking the file"}
                    value={progress < 1 ? progress : undefined}
                />
            ) : (
                <button type="button" className="btn-primary w-full" disabled={!file} onClick={() => void upload()}>
                    Upload document
                </button>
            )}
        </section>
    );
}
