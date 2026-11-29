/**
 * Who is allowed to call an IPC handler.
 *
 * The renderer is the only legitimate caller, so every handler checks the
 * frame that sent the message before doing any work. Dev builds load the
 * renderer from Vite over loopback HTTP; packaged builds load the shipped
 * document over `app://`. Both are accepted, nothing else is.
 */

export type SenderFrameLike = {
  url: string;
  parent: unknown;
};

export type SenderPolicy = {
  /** Origins accepted in dev, e.g. `http://127.0.0.1:5173`. */
  allowedOrigins: readonly string[];
  /** Exact document accepted in a packaged build, e.g. `app://bundle/index.html`. */
  allowedDocumentUrl?: string;
};

export class UntrustedSenderError extends Error {
  constructor(channel: string) {
    super(`Refused ${channel}: the sender is not the app's renderer`);
    this.name = "UntrustedSenderError";
  }
}

/**
 * A trusted frame is the top frame of the app window and its document is the
 * renderer we shipped or the Vite dev page. Subframes are always rejected:
 * an embedded iframe has no business driving the interview.
 */
export function isTrustedSenderFrame(
  frame: SenderFrameLike | null | undefined,
  policy: SenderPolicy,
): boolean {
  if (!frame || frame.parent !== null) {
    return false;
  }
  if (policy.allowedDocumentUrl) {
    const documentUrl = policy.allowedDocumentUrl;
    if (frame.url === documentUrl || frame.url.startsWith(`${documentUrl}#`)) {
      return true;
    }
  }
  if (policy.allowedOrigins.length === 0) {
    return false;
  }
  try {
    return policy.allowedOrigins.includes(new URL(frame.url).origin);
  } catch {
    return false;
  }
}

export function assertTrustedSender(
  event: { senderFrame?: SenderFrameLike | null },
  policy: SenderPolicy,
  channel: string,
): void {
  let frame: SenderFrameLike | null | undefined;
  try {
    frame = event.senderFrame;
  } catch {
    // A disposed frame throws on access; treat it as untrusted.
    throw new UntrustedSenderError(channel);
  }
  if (!isTrustedSenderFrame(frame, policy)) {
    throw new UntrustedSenderError(channel);
  }
}
