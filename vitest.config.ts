import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "pipeline/test/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
      "config/**/*.test.ts",
      "scripts/**/*.test.ts",
    ],
    environment: "node",
  },
});
