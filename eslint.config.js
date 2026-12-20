import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules", "tmp", "tools/slicing", "**/*.py"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    // The app asks its own questions: useAsk() and <Dialog> in web/src/components/dialog.tsx.
    files: ["web/src/**"],
    rules: {
      "no-restricted-globals": ["error", ...["confirm", "alert", "prompt"].map((name) => ({ name, message: "Use useAsk() or a toast (web/src/components/dialog.tsx)." }))],
      "no-restricted-properties": ["error", ...["confirm", "alert", "prompt"].map((property) => ({ object: "window", property, message: "Use useAsk() or a toast." }))],
    },
  },
);
