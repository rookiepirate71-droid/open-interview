/**
 * Keyboard shortcuts are resolved as data so the same table drives the help
 * dialog, the handler, and the tests. A shortcut never fires while the user is
 * typing in a field, and a modifier combination is left to the operating
 * system or the browser.
 */
export type ShortcutAction = "toggle-mute" | "repeat-question" | "help";

export type Shortcut = {
  key: string;
  action: ShortcutAction;
  description: string;
};

export const interviewShortcuts: Shortcut[] = [
  { key: "M", action: "toggle-mute", description: "Mute or unmute the microphone" },
  {
    key: "R",
    action: "repeat-question",
    description: "Repeat the last interviewer question",
  },
  { key: "?", action: "help", description: "Show this shortcut list" },
];

const byKey = new Map(
  interviewShortcuts.map((shortcut) => [shortcut.key.toLowerCase(), shortcut]),
);

type KeyEventLike = {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
};

/** True when the event target is a field where a letter must stay a letter. */
export function isTypingTarget(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false;
  const element = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
  };
  if (element.isContentEditable === true) return true;
  if (typeof element.tagName !== "string") return false;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName.toUpperCase());
}

export function resolveShortcut(
  event: KeyEventLike,
  target: unknown,
): ShortcutAction | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey) return undefined;
  if (isTypingTarget(target)) return undefined;
  return byKey.get(event.key.toLowerCase())?.action;
}
