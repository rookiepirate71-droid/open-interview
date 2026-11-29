import type { MicrophoneAccess } from "../../../packages/shared/src/desktopApi";

/**
 * Plain-language guidance for an OS microphone decision. `undefined` means
 * there is nothing the candidate needs to do.
 */
export function microphoneAccessGuidance(
  access: MicrophoneAccess,
): string | undefined {
  switch (access) {
    case "denied":
    case "restricted":
      return "Windows is blocking microphone access for desktop apps. Open Settings → Privacy & security → Microphone, turn on microphone access and \"Let desktop apps access your microphone\", then start the interview again.";
    case "not-determined":
      return "Windows has not decided on microphone access yet. Start the interview and choose Allow when Windows asks.";
    default:
      return undefined;
  }
}
