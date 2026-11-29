import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "site/**/*.test.ts"],
    // File-store tests do real I/O; 5s is tight when the suite runs in parallel
    // with Electron E2E and packaging on the same machine.
    testTimeout: 15_000,
    // The default worker count is the logical CPU count. On this 7.7 GB
    // machine that is 12, and the largest WAV fixture intermittently died with
    // a lost-stack worker crash when every file was collected at once. Four
    // workers keeps the suite deterministic without making it serial.
    maxWorkers: Math.max(1, Math.min(4, availableParallelism() - 1)),
  },
});
