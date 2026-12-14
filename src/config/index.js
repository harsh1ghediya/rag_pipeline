import "dotenv/config";
import { parseEnv } from "./env.js";

// Throws ConfigError (reported by src/index.js) if anything is missing.
export const config = parseEnv(process.env);
