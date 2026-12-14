export type FileType = "pdf" | "docx" | "txt";

export interface ActiveDocument {
    id: string;
    filename: string | null; // Unknown while the upload is being received.
    fileType: FileType | null;
    fileSize: number | null;
    status: "uploading" | "processing" | "completed" | "failed";
    totalChunks: number;
    processedChunks: number;
    error: { code: string; message: string; retryable: boolean } | null;
}

export interface UploadLimits {
    fileTypes: FileType[];
    maxUploadSizeMb: number;
    maxPdfPages: number;
    maxExtractedTextChars: number;
}

export interface DocumentState {
    document: ActiveDocument | null;
    limits: UploadLimits;
}

export interface Source {
    content: string;
    page: number | null;
}

export interface ChatMessage {
    id: string;
    role: "user" | "assistant";
    content: string;
    sources: Source[];
}

export interface Answer {
    question: string;
    answer: string;
    sources: Source[];
}
