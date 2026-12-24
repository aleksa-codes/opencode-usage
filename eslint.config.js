import js from "@eslint/js"
import prettier from "eslint-config-prettier/flat"
import solid from "eslint-plugin-solid/configs/recommended"
import { defineConfig, globalIgnores } from "eslint/config"
import globals from "globals"
import tseslint from "typescript-eslint"

export default defineConfig([
  globalIgnores(["dist/**", "node_modules/**"]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    languageOptions: {
      globals: { ...globals.node, ...globals.bunBuiltin },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { ...solid.plugins },
    languageOptions: {
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: { ...solid.settings },
    rules: { ...solid.rules },
  },
  prettier,
])
