/**
 * Dates are shown in the operating system's locale and time zone. The app is
 * English-only by decision, but a timestamp must still match the candidate's
 * clock rather than the build machine's.
 */
export function formatDateTime(
  timestampMs: number,
  options: { locale?: string; timeZone?: string } = {},
): string {
  const date = new Date(timestampMs);
  if (!Number.isFinite(date.getTime())) return "unknown";
  try {
    return new Intl.DateTimeFormat(options.locale, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
