import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../config/index.js";
import { pool } from "../config/database.js";

const { passwordHash, jwtSecret, sessionSeconds } = config.auth;
const ALGORITHM = "HS256";

export const verifyPassword = (password) => bcrypt.compare(password, passwordHash);

export function createSessionToken() {
    return jwt.sign({}, jwtSecret, {
        algorithm: ALGORITHM,
        expiresIn: sessionSeconds,
        subject: "owner",
        jwtid: randomUUID(),
    });
}

// Returns { id, expiresAt }, or null if the token is missing, invalid, expired
// or was logged out.
export async function verifySessionToken(token) {
    let claims;
    try {
        claims = jwt.verify(token, jwtSecret, { algorithms: [ALGORITHM], subject: "owner" });
    } catch {
        return null;
    }
    const { rowCount } = await pool.query(
        "SELECT 1 FROM revoked_sessions WHERE session_id = $1",
        [claims.jti]
    );
    return rowCount > 0 ? null : { id: claims.jti, expiresAt: new Date(claims.exp * 1000) };
}

// Clearing the cookie only affects this browser; recording the id also stops a
// copied token from being used until it would have expired.
export async function revokeSession({ id, expiresAt }) {
    await pool.query(
        `INSERT INTO revoked_sessions (session_id, expires_at) VALUES ($1, $2)
         ON CONFLICT (session_id) DO NOTHING`,
        [id, expiresAt]
    );
}
