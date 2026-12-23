import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "ai-factory": `${root}packages/ai-factory/src/index.ts`,
      "ai-factory-runtime": `${root}packages/ai-factory-runtime/src/index.ts`,
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    pool: "threads",
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
