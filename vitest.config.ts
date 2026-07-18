import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: [
        "src/**/*.ts",
        "clients/web/src/latestPredictionCoordinator.ts",
        "clients/web/src/timeInputs.ts",
        "clients/web/src/trajectorySampling.ts"
      ],
      exclude: ["src/index.ts"],
      reporter: ["text", "json-summary"],
      thresholds: {
        statements: 80,
        branches: 75,
        functions: 85,
        lines: 80
      }
    }
  }
});
