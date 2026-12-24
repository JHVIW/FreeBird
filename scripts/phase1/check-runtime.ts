import { verifyRuntime, closeRuntime } from "../../src/db/runtime";
try {
  await verifyRuntime();
} finally {
  await closeRuntime();
}
