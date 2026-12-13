# Clinic RAG

A Retrieval-Augmented Generation (RAG) API that answers questions about a clinic using its own documents. It reads a PDF, stores text chunks with vector embeddings in PostgreSQL (pgvector), and uses Google Gemini to answer questions from the most relevant chunks.

## How it works

1. **Ingest** (`src/store-embeddings.js`)
   - Loads `data/clinic.pdf`
   - Splits it into chunks of 500 characters with 100 characters of overlap
   - Creates an embedding for each chunk with `gemini-embedding-001`
   - Stores the chunks, vectors and metadata in the `clinic_documents` table
2. **Ask** (`src/index.js` → `src/services/ask.js`)
   - Embeds the incoming question
   - Finds the 3 closest chunks by cosine distance (`<=>`)
   - Sends them as context to the Gemini chat model
   - Returns the answer along with the source chunks and page numbers

## Tech stack

- Node.js (ES modules) + Express 5
- LangChain (`@langchain/community`, `@langchain/core`, `@langchain/google`, `@langchain/google-genai`, `@langchain/textsplitters`)
- Google Gemini (chat + embeddings)
- PostgreSQL + [pgvector](https://github.com/pgvector/pgvector)
- `pdf-parse` for PDF loading

## Project structure

```
clinic-rag/
├── data/
│   └── clinic.pdf            # Source document to ingest
├── src/
│   ├── index.js              # Express server and /api/ask route
│   ├── store-embeddings.js   # One-off ingestion script
│   └── services/
│       └── ask.js            # Retrieval + answer generation
├── .env.example              # Template for environment variables
├── package.json
└── README.md
```

## Prerequisites

- Node.js 18 or newer (developed on Node 22)
- PostgreSQL 13 or newer with the `pgvector` extension installed
- A Google Gemini API key ([get one here](https://aistudio.google.com/apikey))

## Setup

### 1. Clone and install

```bash
git clone <your-repo-url> clinic-rag
cd clinic-rag
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Then edit `.env` and fill in your values:

| Variable                 | Description                                  | Example                  |
| ------------------------ | -------------------------------------------- | ------------------------ |
| `PORT`                   | Port the API listens on (defaults to `3000`) | `3000`                   |
| `GOOGLE_API_KEY`         | Google Gemini API key                        | —                        |
| `GEMINI_MODEL`           | Gemini chat model used to answer questions   | `gemini-3.5-flash-lite`  |
| `GEMINI_EMBEDDING_MODEL` | Embedding model name                         | `gemini-embedding-001`   |
| `DB_HOST`                | PostgreSQL host                              | `localhost`              |
| `DB_PORT`                | PostgreSQL port                              | `5432`                   |
| `DB_NAME`                | Database name                                | `clinic_rag`             |
| `DB_USER`                | Database user                                | `postgres`               |
| `DB_PASSWORD`            | Database password                            | —                        |

> **Note:** the code currently uses `gemini-embedding-001` directly; `GEMINI_EMBEDDING_MODEL` is kept for reference. If you change the embedding model, you must re-run ingestion and make sure the vector size in the table matches.

### 3. Create the database and table

Connect to PostgreSQL and run:

```sql
CREATE DATABASE clinic_rag;
\c clinic_rag

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS clinic_documents (
    id        BIGSERIAL PRIMARY KEY,
    content   TEXT NOT NULL,
    embedding VECTOR(3072) NOT NULL,  -- gemini-embedding-001 returns 3072 dimensions
    metadata  JSONB
);
```

### 4. Ingest the PDF

Put your clinic document at `data/clinic.pdf`, then run:

```bash
node src/store-embeddings.js
```

This **clears** the `clinic_documents` table and reloads it. Run it again whenever the PDF changes.

Expected output:

```
Total chunks: <n>
Total vectors: <n>
Records stored: <n>
```

### 5. Start the API

```bash
node src/index.js
```

```
Server running on port 3000
```

## API

### `POST /api/ask`

Ask a question about the clinic.

**Request**

```bash
curl -X POST http://localhost:3000/api/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "What are the clinic opening hours?"}'
```

**Success response — `200 OK`**

```json
{
  "success": true,
  "data": {
    "question": "What are the clinic opening hours?",
    "answer": "We're open Monday to Saturday, 9 AM to 7 PM.",
    "sources": [
      { "content": "…matching text from the PDF…", "page": 1 }
    ]
  }
}
```

**Error responses**

| Status | When                                  | Body                                                           |
| ------ | ------------------------------------- | -------------------------------------------------------------- |
| `400`  | `question` is missing or empty        | `{ "success": false, "message": "Question is required" }`      |
| `500`  | Embedding, database or model failure  | `{ "success": false, "message": "Failed to generate answer" }` |

## Assistant behaviour

The system prompt in `src/services/ask.js` tells the model to:

- Answer only from the retrieved context and never invent clinic information
- Say it doesn't have the information when the answer isn't in the context
- Never give a medical diagnosis or prescribe medicine
- Keep answers short, simple and conversational

Edit the prompt there to change the assistant's tone or rules.

## Troubleshooting

- **`type "vector" does not exist`** — the pgvector extension isn't enabled. Run `CREATE EXTENSION vector;` in your database.
- **`expected N dimensions, not 3072`** — the `embedding` column size doesn't match the embedding model. Recreate the table with `VECTOR(3072)`.
- **`relation "clinic_documents" does not exist`** — create the table (step 3) before running ingestion.
- **Answers say "I don't have that information" for everything** — ingestion hasn't been run, or the table is empty. Run `node src/store-embeddings.js`.
- **API key errors** — check that `GOOGLE_API_KEY` is set in `.env`.

## Security

- Never commit `.env`; it is listed in `.gitignore`. Commit `.env.example` instead.
- If the clinic PDF contains private or patient information, don't commit `data/clinic.pdf` either — add it to `.gitignore`.

## License

ISC
