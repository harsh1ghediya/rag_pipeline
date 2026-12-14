import { Router } from "express";
import { login, logout, verify } from "../controllers/auth.controller.js";
import { requireAuth } from "../middleware/auth.js";

export function authRoutes(limiters) {
    const router = Router();
    router.post("/login", limiters.login, login);
    router.get("/verify", requireAuth, verify);
    router.post("/logout", requireAuth, logout);
    return router;
}
