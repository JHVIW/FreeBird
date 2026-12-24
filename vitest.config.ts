import { defineConfig } from "vitest/config";
import { tmpdir } from "node:os";
import path from "node:path";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    fileParallelism: false,
    // Schemaherstel met alle tabellen en beleidsregels kan op Windows langer dan 10 s duren.
    hookTimeout: 60_000,
    testTimeout: 30_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://freebird@localhost:5432/freebird_test",
      FREEBIRD_LEGACY_CODE: "",
      SESSION_SECRET: "alleen-voor-tests-van-persoonlijke-sessies",
      APP_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      DATA_DIR: path.join(tmpdir(), "freebird-test-data"),
    },
  },
});
