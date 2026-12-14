-- Single-document RAG schema.
--
-- This only adds tables. The legacy clinic_documents table, if present, is
-- deliberately left untouched.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
    id               UUID PRIMARY KEY,
    -- filename, file_type, file_size and stored_filename are only unknown
    -- while the upload is still being received.
    filename         TEXT,
    stored_filename  TEXT,
    file_type        TEXT CHECK (file_type IN ('pdf', 'docx', 'txt')),
    file_size        BIGINT,
    status           TEXT NOT NULL
                     CHECK (status IN ('uploading', 'processing', 'completed', 'failed')),
    -- Incremented on every (re)try. A job may only finish the attempt it
    -- started, so a stale job can never overwrite a newer one.
    attempt          INTEGER NOT NULL DEFAULT 1,
    total_chunks     INTEGER NOT NULL DEFAULT 0,
    processed_chunks INTEGER NOT NULL DEFAULT 0,
    error_code       TEXT,
    error_message    TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        status = 'uploading'
        OR (filename IS NOT NULL AND stored_filename IS NOT NULL
            AND file_type IS NOT NULL AND file_size IS NOT NULL)
    )
);

-- The single-active-document rule. Every row in "documents" occupies the one
-- slot, whatever its status, until it is cleared (deleted). The index is on a
-- constant, so PostgreSQL itself rejects a second row - including when two
-- uploads race each other.
CREATE UNIQUE INDEX documents_single_active ON documents ((true));

CREATE TABLE document_chunks (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id  UUID NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    chunk_index  INTEGER NOT NULL,
    content      TEXT NOT NULL,
    embedding    VECTOR(3072) NOT NULL,   -- gemini-embedding-001
    metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Also serves as the index for "WHERE document_id = ...".
    --
    -- There is intentionally no HNSW/IVFFlat index: pgvector limits those to
    -- 2000 dimensions for the VECTOR type, and an exact scan over a single
    -- document (around a thousand chunks) is both fast and fully accurate.
    UNIQUE (document_id, chunk_index)
);

CREATE TABLE chat_messages (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id  UUID NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    role         TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content      TEXT NOT NULL,
    sources      JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX chat_messages_document ON chat_messages (document_id, id);

-- Session ids that were logged out before their token expired.
CREATE TABLE revoked_sessions (
    session_id  UUID PRIMARY KEY,
    expires_at  TIMESTAMPTZ NOT NULL
);
