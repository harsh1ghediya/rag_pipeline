
import "dotenv/config";

import express from "express";
import { askQuestion } from "./services/ask.js";

const app = express();

app.use(express.json());

// Ask API
app.post("/api/ask", async (req, res) => {
    try {
        const { question } = req.body;

        if (!question || typeof question !== "string" || !question.trim()) {
            return res.status(400).json({
                success: false,
                message: "Question is required",
            });
        }

        const result = await askQuestion(question);

        return res.status(200).json({
            success: true,
            data: result,
        });

    } catch (error) {
        console.error("Ask API Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to generate answer",
        });
    }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
