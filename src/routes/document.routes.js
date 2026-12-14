import { Router } from "express";
import { clearActive, getActive, retry, upload } from "../controllers/document.controller.js";
import { requireAuth } from "../middleware/auth.js";

export function documentRoutes(limiters) {
    const router = Router();
    router.use(requireAuth);
    router.post("/upload", limiters.upload, upload);
    router.post("/retry", limiters.upload, retry);
    router.get("/active", getActive);
    router.get("/status", getActive); // Same payload, for clients that prefer this name.
    router.delete("/active", clearActive);
    return router;
}
