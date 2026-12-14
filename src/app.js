import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { config } from "./config/index.js";
import { pool } from "./config/database.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";
import { requireTrustedOrigin } from "./middleware/origin.js";
import { createRateLimiters } from "./middleware/rateLimit.js";
import { authRoutes } from "./routes/auth.routes.js";
import { chatRoutes } from "./routes/chat.routes.js";
import { documentRoutes } from "./routes/document.routes.js";
import { logError } from "./utils/errors.js";

const CLIENT_BUILD = fileURLToPath(new URL("../client/dist", import.meta.url));

async function health(_req, res) {
    try {
        await pool.query("SELECT 1");
        res.json({ success: true, data: { status: "ok" } });
    } catch (error) {
        logError("health", error);
        res.status(503).json({ success: false, message: "Service unavailable", code: "UNAVAILABLE" });
    }
}

export function createApp() {
    const app = express();
    const limiters = createRateLimiters();

    app.set("trust proxy", config.trustProxy);
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                // Would break assets when running over plain HTTP locally.
                upgradeInsecureRequests: config.auth.cookieSecure ? [] : null,
            },
        },
    }));

    const api = express.Router();
    api.use(cors({ origin: config.frontendOrigin, credentials: true }));
    api.get("/health", health);
    api.use(requireTrustedOrigin);
    api.use(cookieParser());
    api.use(express.json({ limit: "20kb" }));
    api.use("/auth", authRoutes(limiters));
    api.use("/documents", documentRoutes(limiters));
    api.use("/chat", chatRoutes(limiters));
    app.use("/api", api);

    // Serves the production frontend build, if there is one.
    app.use(express.static(CLIENT_BUILD));

    app.use(notFound);
    app.use(errorHandler);
    return app;
}
