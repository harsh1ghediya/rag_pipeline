// Usage: npm run hash-password
// Prompts for a password without echoing it, and prints the line for .env.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import bcrypt from "bcryptjs";

const MIN_LENGTH = 12;

async function readPassword() {
    // Discard readline's output so the typed password is never displayed.
    const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
    const reader = createInterface({
        input: process.stdin,
        output: silent,
        terminal: process.stdin.isTTY,
    });
    if (process.stdin.isTTY) {
        process.stderr.write("New application password (hidden): ");
    }
    for await (const line of reader) {
        reader.close();
        process.stderr.write("\n");
        return line;
    }
    return "";
}

const password = await readPassword();

if (password.length < MIN_LENGTH) {
    console.error(`Use a password of at least ${MIN_LENGTH} characters.`);
    process.exitCode = 1;
} else if (bcrypt.truncates(password)) {
    console.error("Password is too long: bcrypt only uses the first 72 bytes.");
    process.exitCode = 1;
} else {
    // Single quotes keep the "$" characters literal.
    console.log(`APP_PASSWORD_HASH='${await bcrypt.hash(password, 12)}'`);
}
