/**
 * A letter shortcut, by the letter the key types or, where the layout types no
 * Latin letter there, by the physical key. Under the Russian layout Ctrl+Z
 * arrives as `key: "я"`, `code: "KeyZ"`, so `key` alone leaves undo dead; under
 * QWERTZ it arrives as `key: "z"`, `code: "KeyY"`, so `code` alone would turn
 * Ctrl+Z into Ctrl+Y. A typed Latin letter therefore wins over the position.
 */
export const isLetterKey = (
    event: Pick<KeyboardEvent, "code" | "key">,
    letter: string,
): boolean => {
    const typed = event.key.toLowerCase();
    return /^[a-z]$/.test(typed)
        ? typed === letter.toLowerCase()
        : event.code === `Key${letter.toUpperCase()}`;
};

type ShortcutEvent = Pick<
    KeyboardEvent,
    "code" | "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

/** ⌘Z / Ctrl+Z. */
export const isUndoShortcut = (event: ShortcutEvent): boolean =>
    (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && isLetterKey(event, "z");

/** ⌘⇧Z / Ctrl+Shift+Z, and Ctrl+Y as on Windows. */
export const isRedoShortcut = (event: ShortcutEvent): boolean =>
    ((event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.shiftKey &&
        isLetterKey(event, "z")) ||
    (event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        isLetterKey(event, "y"));

/** Which way through the plan's history a key press asks to go, if any. */
export const historyShortcut = (event: ShortcutEvent): "undo" | "redo" | null =>
    isUndoShortcut(event) ? "undo" : isRedoShortcut(event) ? "redo" : null;

/**
 * Alt+K / ⌥K opens the coordinates entry. AltGr (Ctrl+Alt) types letters such
 * as «ł», and in a text field ⌥K types «˚»: there only the typed «k» or «л» counts.
 */
export const isCoordinatesShortcut = (event: ShortcutEvent, typing: boolean): boolean =>
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    (typing ? ["k", "л"].includes(event.key.toLowerCase()) : isLetterKey(event, "k"));
