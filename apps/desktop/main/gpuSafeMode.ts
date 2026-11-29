import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type GpuCrashRecord = {
  crashes: number;
  lastCrashAt: number;
};

export const gpuCrashWindowMs = 10 * 60_000;
export const gpuCrashThreshold = 2;

/** Two GPU crashes inside the window are a crash loop, not a one-off driver hiccup. */
export function shouldEnterSafeMode(
  record: GpuCrashRecord | undefined,
  now: number,
): boolean {
  if (!record) return false;
  return (
    record.crashes >= gpuCrashThreshold &&
    now - record.lastCrashAt <= gpuCrashWindowMs
  );
}

function pathFor(userDataDirectory: string): string {
  return join(userDataDirectory, "gpu-crashes.json");
}

export async function readGpuCrashRecord(
  userDataDirectory: string,
): Promise<GpuCrashRecord | undefined> {
  try {
    const parsed = JSON.parse(await readFile(pathFor(userDataDirectory), "utf8")) as {
      crashes?: unknown;
      lastCrashAt?: unknown;
    };
    if (
      typeof parsed.crashes !== "number" ||
      typeof parsed.lastCrashAt !== "number"
    ) {
      return undefined;
    }
    return { crashes: parsed.crashes, lastCrashAt: parsed.lastCrashAt };
  } catch {
    return undefined;
  }
}

export async function recordGpuCrash(
  userDataDirectory: string,
  now = Date.now(),
): Promise<GpuCrashRecord> {
  const previous = await readGpuCrashRecord(userDataDirectory);
  const record: GpuCrashRecord = {
    crashes:
      previous && now - previous.lastCrashAt <= gpuCrashWindowMs
        ? previous.crashes + 1
        : 1,
    lastCrashAt: now,
  };
  try {
    await writeFile(pathFor(userDataDirectory), `${JSON.stringify(record)}\n`);
  } catch {
    // A read-only profile still starts; safe mode just will not persist.
  }
  return record;
}

export async function clearGpuCrashRecord(
  userDataDirectory: string,
): Promise<void> {
  try {
    await unlink(pathFor(userDataDirectory));
  } catch {
    // Nothing to clear.
  }
}
