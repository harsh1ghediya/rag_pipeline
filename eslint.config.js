import js from "@eslint/js";
import globals from "globals";

export default [
    { ignores: ["client/", "coverage/"] },
    js.configs.recommended,
    { languageOptions: { globals: globals.node } },
];
