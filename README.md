# Document Q&A (clinic-rag)

A private, password-protected web app for asking questions about a document. Upload one PDF, DOCX or TXT file, wait for it to be processed, and chat about it. Answers come only from the document and show the passages and page numbers they are based on.

Built with Node.js, Express 5, PostgreSQL + [pgvector](https://github.com/pgvector/pgvector), LangChain, Google Gemini, React, Vite and Tailwind CSS.

## Setup

You need:

- Node.js 22.13 or newer
- PostgreSQL 13 or newer with the pgvector extension available
- A [Gemini API key](https://aistudio.google.com/apikey)

### 1. Install

```bash
npm install
npm --prefix client install
```

### 2. Configure

```bash
cp .env.example .env      # skip if you already have a .env; add the new variables to it
npm run hash-password     # asks for a password, prints the APP_PASSWORD_HASH line
openssl rand -base64 48   # a value for JWT_SECRET
```

Put the results in `.env`. Keep the single quotes around the password hash, because it contains `$` characters. The server refuses to start, and lists what is wrong, if a required value is missing or invalid.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PORT` | | `3000` | Backend port. Avoid ports that browsers block, such as `6000`, if you open the backend directly |
| `FRONTEND_ORIGIN` | yes | | Exact origin shown in the browser, e.g. `http://localhost:5173` |
| `TRUST_PROXY` | | `0` | Number of reverse proxies in front of the app, so rate limits see real client IPs |
| `APP_PASSWORD_HASH` | yes | | bcrypt hash of the application password |
| `JWT_SECRET` | yes | | Signs session tokens; at least 32 characters |
| `JWT_EXPIRES_IN` | | `8h` | Session length: a number followed by `s`, `m`, `h` or `d` |
| `COOKIE_SECURE` | | `true` if `NODE_ENV=production`, otherwise `false` | Send the session cookie over HTTPS only |
| `GOOGLE_API_KEY` | yes | | Gemini API key |
| `GEMINI_MODEL` | yes | | Chat model |
| `GEMINI_EMBEDDING_MODEL` | | `gemini-embedding-001` | Must produce 3072-dimensional vectors |
| `DB_HOST`, `DB_NAME`, `DB_USER` | yes | | PostgreSQL connection |
| `DB_PORT` | | `5432` | |
| `DB_PASSWORD` | | empty | |
| `UPLOAD_DIR` | | `./uploads` | Where the active document's file is kept |
| `MAX_UPLOAD_SIZE_MB` | | `10` | |
| `MAX_PDF_PAGES` | | `100` | |
| `MAX_EXTRACTED_TEXT_CHARS` | | `500000` | About 100 dense pages, or 1,250 chunks. Limits embedding cost and time |
| `RETRIEVAL_COUNT` | | `3` | Passages sent to the model per question. Try `5` if answers miss details |

### 3. Create the database

```sql
CREATE DATABASE clinic_rag;
\c clinic_rag
CREATE EXTENSION IF NOT EXISTS vector;   -- needs a superuser
```

```bash
npm run migrate
```

Migrations live in `src/db/migrations/`, run once each, and are safe to re-run. They only add tables. If you used an earlier version, its `clinic_documents` table is left as it is and no longer used; drop it yourself when you no longer need it.

### 4. Run

Development, in two terminals:

```bash
npm run dev                    # backend
npm --prefix client run dev    # frontend on http://localhost:5173
```

The Vite dev server forwards `/api` to the backend, using `PORT` from `.env`.

Production:

```bash
npm run build
NODE_ENV=production npm start
```

Express then serves the built frontend itself, so there is one origin. Put it behind an HTTPS reverse proxy and set `FRONTEND_ORIGIN` to the public URL, `COOKIE_SECURE=true` and `TRUST_PROXY=1`.

To host it on Google Cloud, follow [deploy/README.md](deploy/README.md). It sets all of this up for you.

## Checks and tests

```bash
npm run lint && npm --prefix client run lint
npm run build         # also type-checks the frontend
npm run test:unit     # no database needed
```

The full suite runs the real app against a real PostgreSQL + pgvector database. Gemini is faked, so it costs nothing. The tests **delete data**, so they only accept a database whose name ends in `_test`:

```bash
docker run -d --name rag-test-db -p 55432:5432 \
  -e POSTGRES_PASSWORD=test -e POSTGRES_DB=clinic_rag_test pgvector/pgvector:pg16

TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/clinic_rag_test npm test
```

## How it works

1. **Upload.** The backend claims the single document slot, streams the file to disk under a generated name, and checks its size, extension and actual content. It answers `202` and continues in the background.
2. **Extract.** A worker thread reads the text and page numbers. It has a time and memory limit, so a malicious or broken file cannot block the server.
3. **Embed.** The text is split into 500-character chunks with 100 characters of overlap. They are embedded in batches of 50, one batch at a time, with retries when Gemini is busy.
4. **Store.** All chunks are saved and the document is marked `completed` in one transaction. A failure at any point leaves no chunks behind.
5. **Ask.** The question is embedded, the closest chunks *of the active document* are found by cosine distance, and Gemini answers from those alone.

### One document at a time

A row in `documents` is the claim on the single slot, whatever its status, until it is cleared. The unique index `documents_single_active` is on a constant, so PostgreSQL itself rejects a second row, even when uploads race each other.

```
(none) → uploading → processing → completed
                         ↓ ↑ retry
                       failed            any state → clear → (none)
```

No transaction stays open while waiting for Gemini. Each job may only finish the attempt it started, so a job whose document was cleared or retried cannot write anything.

There is deliberately no HNSW or IVFFlat index: pgvector supports those only up to 2,000 dimensions for the `VECTOR` type, and an exact scan of one document is fast and fully accurate.

## API

Responses are `{ "success": true, "data": … }` or `{ "success": false, "message": "…", "code": "…" }`.

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | no | `200` if the app and database work, otherwise `503` |
| `POST` | `/api/auth/login` | no | `{ "password" }` → sets the session cookie |
| `GET` | `/api/auth/verify` | yes | Check the session |
| `POST` | `/api/auth/logout` | yes | End the session |
| `POST` | `/api/documents/upload` | yes | Multipart form with a `file` field → `202` |
| `GET` | `/api/documents/active` | yes | `{ document, limits }`; `document` is `null` if there is none |
| `GET` | `/api/documents/status` | yes | Same as `/active` |
| `POST` | `/api/documents/retry` | yes | Process a failed document again, if the failure was temporary |
| `DELETE` | `/api/documents/active` | yes | Delete the document, its chunks, chat and file. `{ cleared: false }` if there was none |
| `POST` | `/api/chat/ask` | yes | `{ "question" }` → `{ question, answer, sources: [{ content, page }] }` |
| `GET` | `/api/chat/history` | yes | `{ messages }` for the active document |

`page` is `null` for DOCX and TXT, which have no fixed pages. The earlier unauthenticated `POST /api/ask` was replaced by `POST /api/chat/ask`.

| Status | Meaning |
| --- | --- |
| `400` | Invalid request, question or file |
| `401` | Not logged in, or wrong password |
| `403` | Request came from another origin |
| `409` | Another document is active, or the document is not ready |
| `413`, `415` | File too large; unsupported type or mismatched content |
| `429` | Rate limit: 10 failed logins or 30 uploads per 15 minutes, 20 questions per minute |
| `502`, `503`, `504` | Gemini failed, is busy or over quota, or timed out |

Problems found while processing (encrypted, corrupt, too long or without text) appear as `status: "failed"` with an `error` of `{ code, message, retryable }`.

Requests that change something need an `Origin` header, which browsers add by themselves:

```bash
curl -c cookies.txt -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' \
  -d '{"password":"…"}' http://localhost:3000/api/auth/login
curl -b cookies.txt -H 'Origin: http://localhost:5173' \
  -F file=@data/clinic.pdf http://localhost:3000/api/documents/upload
```

## Security

- Every document and chat endpoint checks the session on the server.
- The session is a signed, expiring token in an `HttpOnly`, `SameSite=Strict` cookie. Logging out also revokes the token itself.
- CSRF: on top of the `SameSite` cookie, requests that change state must come from `FRONTEND_ORIGIN`. CORS allows only that origin.
- Uploads are stored under generated names. Only files matching that pattern are ever deleted.
- Text inside documents is passed to the model as untrusted content. This reduces the risk of prompt injection but cannot rule it out.
- Logs contain no passwords, tokens, document text or questions.
- **Document text and questions are sent to Google Gemini.** Check that this is acceptable before uploading confidential or patient data.
- Changing `JWT_SECRET` ends all sessions. Changing only the password does not.

## Limitations

- **Single instance.** Processing runs inside the server process and rate limits are kept in memory. If the server restarts during processing, the document is marked as failed and can be retried.
- **No OCR.** Scanned PDFs without selectable text are rejected.
- TXT files must be UTF-8.
- **Each question is answered on its own.** Earlier messages are not sent to the model, so write "What are the Sunday opening hours?" rather than "And on Sunday?".
- Gemini's free tier limits embeddings per minute, so long documents can take several minutes.

## Troubleshooting

- **`Database schema is not up to date`**: run `npm run migrate`.
- **`permission denied to create extension "vector"`**: run `CREATE EXTENSION vector;` once as a superuser, then migrate again.
- **`This request did not come from the application`**: `FRONTEND_ORIGIN` does not match the address in the browser. `localhost` and `127.0.0.1` are different origins.
- **Login works but you are logged out straight away**: `COOKIE_SECURE=true` without HTTPS.
- **`The AI service is currently unavailable`**: check `GOOGLE_API_KEY` and `GEMINI_MODEL`; the server log has the reason.

## License

ISC
