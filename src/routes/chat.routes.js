import { Router } from "express";
import { ask, history } from "../controllers/chat.controller.js";
import { requireAuth } from "../middleware/auth.js";

export function chatRoutes(limiters) {
    const router = Router();
    router.use(requireAuth);
    router.post("/ask", limiters.chat, ask);
    router.get("/history", history);
    return router;
}
