import { session } from "electron";

/**
 * The renderer only ever needs the microphone. Everything else - camera,
 * geolocation, notifications - is denied by default, including requests from
 * a compromised renderer.
 */
export function installPermissionHandler(): void {
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const mediaTypes =
        permission === "media" &&
        details != null &&
        "mediaTypes" in details
          ? details.mediaTypes
          : undefined;
      // Microphone only. A mixed audio+video request must not smuggle the
      // camera in just because audio is present.
      callback(
        Array.isArray(mediaTypes) &&
          mediaTypes.length > 0 &&
          mediaTypes.every((type) => type === "audio"),
      );
    },
  );
  // Permission checks (for example `navigator.permissions.query`) must answer
  // with the same policy; the request handler alone does not cover them.
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission, _requestingOrigin, details) =>
      permission === "media" && details.mediaType === "audio",
  );
}
