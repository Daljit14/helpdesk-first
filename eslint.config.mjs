import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import eslintConfigPrettier from "eslint-config-prettier";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".amplify/**",
    ".next-v2/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Tooling outputs:
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "tests-examples/**",
    "agent/dist/**",
    "agent/release/**",
  ]),
  eslintConfigPrettier,
]);

export default eslintConfig;
