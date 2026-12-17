import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // Next compiles TSX itself; under Vitest the automatic JSX runtime keeps
  // server-component sources (no React import in scope) renderable in tests.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
