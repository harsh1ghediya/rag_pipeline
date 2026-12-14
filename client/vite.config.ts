import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
    // Reads only PORT from the backend's .env, so the proxy always points at
    // the right place. Nothing from that file is exposed to the browser code.
    const { PORT = "3000" } = loadEnv(mode, projectRoot, "PORT");

    return {
        plugins: [react(), tailwindcss()],
        server: {
            port: 5173,
            strictPort: true, // Must match FRONTEND_ORIGIN.
            proxy: { "/api": `http://localhost:${PORT}` },
        },
    };
});
