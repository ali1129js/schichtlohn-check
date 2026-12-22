import type { MessageKey } from "@/i18n";

export interface ShortcutEntry {
  keys: string;
  labelKey: MessageKey;
}

export const SHORTCUTS: readonly ShortcutEntry[] = [
  { keys: "[", labelKey: "shortcuts.prevMonth" },
  { keys: "]", labelKey: "shortcuts.nextMonth" },
  { keys: "?", labelKey: "shortcuts.help" },
  { keys: "Esc", labelKey: "shortcuts.escape" },
];

export type ShortcutAction = "prev-month" | "next-month" | "open-help" | "close-help" | null;

export interface KeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
}

/** True when the event target is an editable form control or contentEditable region. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable === true) return true;
  if (typeof el.getAttribute === "function") {
    const ce = el.getAttribute("contenteditable");
    if (ce === "" || ce === "true") return true;
  }
  return false;
}

/** Pure shortcut resolver for global keyboard navigation and help dialog. */
export function resolveShortcut(event: KeyEventLike, helpOpen: boolean): ShortcutAction {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (event.key === "Escape") {
    return helpOpen ? "close-help" : null;
  }
  if (isTypingTarget(event.target)) {
    return null;
  }
  if (event.key === "?") {
    return helpOpen ? "close-help" : "open-help";
  }
  if (helpOpen) {
    return null;
  }
  if (event.key === "[") return "prev-month";
  if (event.key === "]") return "next-month";
  return null;
}
