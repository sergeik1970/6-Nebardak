import { describe, expect, it } from "vitest";
import {
    historyShortcut,
    isCoordinatesShortcut,
    isLetterKey,
    isRedoShortcut,
    isUndoShortcut,
} from "./shortcuts";

const press = (
    key: string,
    code: string,
    modifiers: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {},
) => ({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
});

describe("planner shortcuts", () => {
    it("matches a letter by the physical key when the layout types no Latin letter", () => {
        expect(isLetterKey(press("я", "KeyZ"), "z")).toBe(true);
        expect(isLetterKey(press("л", "KeyK"), "k")).toBe(true);
        expect(isLetterKey(press("z", "KeyZ"), "z")).toBe(true);
        expect(isLetterKey(press("ч", "KeyX"), "z")).toBe(false);
    });

    it("lets a typed Latin letter win over the key position", () => {
        // QWERTZ: the Z key sits where QWERTY has Y.
        expect(isLetterKey(press("z", "KeyY"), "z")).toBe(true);
        expect(isLetterKey(press("z", "KeyY"), "y")).toBe(false);
        // Dvorak: the key in the Y position types F.
        expect(isLetterKey(press("f", "KeyY"), "y")).toBe(false);
    });

    it("undoes with Ctrl+Z or ⌘Z in any layout", () => {
        expect(isUndoShortcut(press("z", "KeyZ", { ctrlKey: true }))).toBe(true);
        expect(isUndoShortcut(press("я", "KeyZ", { ctrlKey: true }))).toBe(true);
        expect(isUndoShortcut(press("Я", "KeyZ", { metaKey: true }))).toBe(true);
        expect(isUndoShortcut(press("z", "KeyY", { ctrlKey: true }))).toBe(true);
    });

    it("does not undo without the modifier, with Shift or Alt, or on another letter", () => {
        expect(isUndoShortcut(press("я", "KeyZ"))).toBe(false);
        expect(isUndoShortcut(press("Z", "KeyZ", { ctrlKey: true, shiftKey: true }))).toBe(false);
        expect(isUndoShortcut(press("z", "KeyZ", { ctrlKey: true, altKey: true }))).toBe(false);
        // German Mac: ⌘Y is the browser's history, typed on the Z position.
        expect(isUndoShortcut(press("y", "KeyZ", { metaKey: true }))).toBe(false);
    });

    it("redoes with Ctrl+Shift+Z, ⌘⇧Z and Ctrl+Y in any layout", () => {
        expect(isRedoShortcut(press("Z", "KeyZ", { ctrlKey: true, shiftKey: true }))).toBe(true);
        expect(isRedoShortcut(press("Я", "KeyZ", { metaKey: true, shiftKey: true }))).toBe(true);
        expect(isRedoShortcut(press("y", "KeyY", { ctrlKey: true }))).toBe(true);
        expect(isRedoShortcut(press("н", "KeyY", { ctrlKey: true }))).toBe(true);
        expect(isRedoShortcut(press("y", "KeyZ", { ctrlKey: true }))).toBe(true);
    });

    it("leaves ⌘Y, plain letters, QWERTZ Ctrl+Z and Dvorak Ctrl+F alone", () => {
        expect(isRedoShortcut(press("y", "KeyY", { metaKey: true }))).toBe(false);
        expect(isRedoShortcut(press("н", "KeyY"))).toBe(false);
        expect(isRedoShortcut(press("я", "KeyZ", { ctrlKey: true }))).toBe(false);
        expect(isRedoShortcut(press("z", "KeyY", { ctrlKey: true }))).toBe(false);
        expect(isRedoShortcut(press("f", "KeyY", { ctrlKey: true }))).toBe(false);
    });

    it("names the history direction of a key press for every tab's single handler", () => {
        expect(historyShortcut(press("z", "KeyZ", { ctrlKey: true }))).toBe("undo");
        expect(historyShortcut(press("я", "KeyZ", { metaKey: true }))).toBe("undo");
        // ⌘⇧Z reports a lowercase key on macOS; Caps Lock gives an uppercase one.
        expect(historyShortcut(press("z", "KeyZ", { metaKey: true, shiftKey: true }))).toBe("redo");
        expect(historyShortcut(press("Z", "KeyZ", { ctrlKey: true }))).toBe("undo");
        expect(historyShortcut(press("Я", "KeyZ", { ctrlKey: true, shiftKey: true }))).toBe("redo");
        expect(historyShortcut(press("н", "KeyY", { ctrlKey: true }))).toBe("redo");
        expect(historyShortcut(press("z", "KeyY", { ctrlKey: true }))).toBe("undo");
        expect(historyShortcut(press("z", "KeyZ"))).toBeNull();
        expect(historyShortcut(press("y", "KeyY", { metaKey: true }))).toBeNull();
        expect(historyShortcut(press("c", "KeyC", { ctrlKey: true }))).toBeNull();
    });

    it("opens coordinates with Alt+K in any layout but keeps AltGr and ⌥ letters in fields", () => {
        expect(isCoordinatesShortcut(press("k", "KeyK", { altKey: true }), false)).toBe(true);
        expect(isCoordinatesShortcut(press("л", "KeyK", { altKey: true }), false)).toBe(true);
        expect(isCoordinatesShortcut(press("˚", "KeyK", { altKey: true }), false)).toBe(true);
        expect(isCoordinatesShortcut(press("л", "KeyK", { altKey: true }), true)).toBe(true);
        expect(isCoordinatesShortcut(press("˚", "KeyK", { altKey: true }), true)).toBe(false);
        expect(
            isCoordinatesShortcut(press("ł", "KeyK", { altKey: true, ctrlKey: true }), false),
        ).toBe(false);
        expect(isCoordinatesShortcut(press("k", "KeyK"), false)).toBe(false);
    });
});
