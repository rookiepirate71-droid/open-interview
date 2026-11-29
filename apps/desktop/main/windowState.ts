import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type WindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export const minimumWindowSize = { width: 720, height: 620 } as const;

/** Keeps a restored window on a real display and above the minimum size. */
export function sanitizeWindowBounds(
  input: unknown,
  displays: Array<{ workArea: { x: number; y: number; width: number; height: number } }>,
): WindowBounds | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  const values = [record.x, record.y, record.width, record.height];
  if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return undefined;
  }
  const width = Math.max(minimumWindowSize.width, Math.round(record.width as number));
  const height = Math.max(minimumWindowSize.height, Math.round(record.height as number));
  const x = Math.round(record.x as number);
  const y = Math.round(record.y as number);
  const visible = displays.some((display) => {
    const area = display.workArea;
    return (
      x + width > area.x &&
      x < area.x + area.width &&
      y + height > area.y &&
      y < area.y + area.height
    );
  });
  if (!visible) return undefined;
  return { x, y, width, height };
}

export async function readWindowBounds(
  userDataDirectory: string,
  displays: Array<{ workArea: { x: number; y: number; width: number; height: number } }>,
): Promise<WindowBounds | undefined> {
  try {
    const raw = await readFile(join(userDataDirectory, "window-state.json"), "utf8");
    return sanitizeWindowBounds(JSON.parse(raw), displays);
  } catch {
    return undefined;
  }
}

export async function saveWindowBounds(
  userDataDirectory: string,
  bounds: WindowBounds,
): Promise<void> {
  try {
    await writeFile(
      join(userDataDirectory, "window-state.json"),
      `${JSON.stringify(bounds)}\n`,
    );
  } catch {
    // A read-only profile still runs; the next launch uses the default size.
  }
}
