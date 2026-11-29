import { beforeEach, describe, expect, it, vi } from "vitest";

type PermissionDetails = { mediaTypes?: Array<"audio" | "video"> };
type PermissionCheckDetails = { mediaType?: "audio" | "video" | "unknown" };
type PermissionCallback = (granted: boolean) => void;
type RequestHandler = (
  webContents: unknown,
  permission: string,
  callback: PermissionCallback,
  details: PermissionDetails | undefined,
) => void;
type CheckHandler = (
  webContents: unknown,
  permission: string,
  requestingOrigin: string,
  details: PermissionCheckDetails,
) => boolean;

const registered = vi.hoisted(() => ({
  handler: undefined as RequestHandler | undefined,
  checkHandler: undefined as CheckHandler | undefined,
}));

vi.mock("electron", () => ({
  session: {
    defaultSession: {
      setPermissionRequestHandler: (handler: RequestHandler) => {
        registered.handler = handler;
      },
      setPermissionCheckHandler: (handler: CheckHandler) => {
        registered.checkHandler = handler;
      },
    },
  },
}));

const { installPermissionHandler } = await import("./permissions");

function decide(
  permission: string,
  details: PermissionDetails | undefined,
): boolean {
  if (!registered.handler) {
    throw new Error("The permission handler was not installed");
  }
  let granted: boolean | undefined;
  registered.handler({}, permission, (value) => {
    granted = value;
  }, details);
  if (granted === undefined) {
    throw new Error("The permission handler did not answer");
  }
  return granted;
}

function check(permission: string, details: PermissionCheckDetails): boolean {
  if (!registered.checkHandler) {
    throw new Error("The permission check handler was not installed");
  }
  return registered.checkHandler({}, permission, "app://bundle", details);
}

describe("installPermissionHandler", () => {
  beforeEach(() => {
    registered.handler = undefined;
    registered.checkHandler = undefined;
    installPermissionHandler();
  });

  it("grants a microphone-only media request", () => {
    expect(decide("media", { mediaTypes: ["audio"] })).toBe(true);
  });

  it("denies camera-only and mixed camera-microphone requests", () => {
    expect(decide("media", { mediaTypes: ["video"] })).toBe(false);
    expect(decide("media", { mediaTypes: ["audio", "video"] })).toBe(false);
  });

  it("denies media requests that do not name a media type", () => {
    expect(decide("media", {})).toBe(false);
    expect(decide("media", { mediaTypes: [] })).toBe(false);
    expect(decide("media", undefined)).toBe(false);
  });

  it("denies every non-media permission", () => {
    for (const permission of [
      "geolocation",
      "notifications",
      "clipboard-read",
      "openExternal",
      "pointerLock",
    ]) {
      expect(decide(permission, {})).toBe(false);
    }
  });

  it("answers permission checks with the same microphone-only policy", () => {
    expect(check("media", { mediaType: "audio" })).toBe(true);
    expect(check("media", { mediaType: "video" })).toBe(false);
    expect(check("media", { mediaType: "unknown" })).toBe(false);
    expect(check("media", {})).toBe(false);
    expect(check("geolocation", {})).toBe(false);
  });
});
