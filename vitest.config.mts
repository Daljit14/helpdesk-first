import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [tsconfigPaths()],
  resolve: {
    alias: {
      "server-only": fileURLToPath(
        new URL(
          "./node_modules/next/dist/compiled/server-only/empty.js",
          import.meta.url
        )
      ),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    exclude: [
      "scripts/model-check.test.ts",
      "tests/e2e/**",
      "node_modules/**",
      ".next/**",
      "dist/**",
    ],
    include: ["**/*.{test,spec}.{ts,tsx}", "agent/**/*.test.ts"],
  },
});
