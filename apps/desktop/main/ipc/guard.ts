import {
  assertTrustedSender,
  type SenderFrameLike,
  type SenderPolicy,
} from "./sender";
import {
  validateIpcRequest,
  validateIpcResponse,
} from "../../../../packages/shared/src/ipcSchema";

export type IpcHandler = (
  event: unknown,
  ...args: unknown[]
) => unknown | Promise<unknown>;

/**
 * Wraps one handler so the sender is checked, the request is validated against
 * the shared JSON Schema, and the response is validated before it crosses the
 * boundary. The channel is carried only for the error message; the checks
 * themselves are policy and schema based, so they cannot drift from the
 * window's navigation policy or the channel manifest.
 */
export function guard(
  policy: SenderPolicy,
  channel: string,
  handler: IpcHandler,
): IpcHandler {
  return async (event, ...args) => {
    assertTrustedSender(
      event as { senderFrame?: SenderFrameLike | null },
      policy,
      channel,
    );
    const request = validateIpcRequest(channel, args);
    if (!request.ok) {
      throw new Error(`Invalid ${channel} request: ${request.errors.join("; ")}`);
    }
    const result = await handler(event, ...args);
    const response = validateIpcResponse(channel, result);
    if (!response.ok) {
      throw new Error(
        `Invalid ${channel} response: ${response.errors.join("; ")}`,
      );
    }
    return result;
  };
}
