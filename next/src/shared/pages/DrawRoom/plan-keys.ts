/**
 * Which key presses may act on the plan. The planner listens on the window,
 * so it must tell a press meant for the drawing from one meant for a form
 * field, or for a modal that happens to sit over the drawing.
 */
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { isUndoShortcut } from "./shortcuts";

/**
 * `data-plan-fields="true"` marks a panel whose fields write straight into
 * the plan (the opening, radiator, wall and room cards, the wall length
 * form, the inline dimension field, the furniture card). Ctrl+Z in such a
 * field undoes the plan: the field already shows the plan, so the plan's own
 * step is the right undo. A field that keeps a typed draft until Enter (the
 * wall length, the dimension field) throws the draft away first, through
 * `revertDraftOnUndo`. The coordinates entry is not such a panel: its fields
 * are a draft of something not yet on the plan, so Ctrl+Z there is text undo.
 */
const PLAN_FIELDS_SELECTOR = "[data-plan-fields]";

const MODAL_SELECTOR = 'dialog[open], [aria-modal="true"]:not([hidden])';

const TEXT_INPUT_TYPES = new Set([
    "text",
    "search",
    "number",
    "email",
    "tel",
    "url",
    "password",
    "date",
    "datetime-local",
    "month",
    "time",
    "week",
]);

interface ControlLike {
    tagName: string;
    /** An input's type as the browser reads it ("text" when left out). */
    type?: string;
    isContentEditable?: boolean;
    getAttribute(name: string): string | null;
}

/**
 * A control that takes typed text, where Ctrl+Z belongs to the text. A
 * checkbox, a radio button or a select has no text of its own to undo.
 */
export const takesText = (control: ControlLike): boolean => {
    const tag = control.tagName.toLowerCase();
    if (tag === "textarea") return true;
    if (tag === "input") return TEXT_INPUT_TYPES.has((control.type ?? "text").toLowerCase());
    return Boolean(control.isContentEditable) || control.getAttribute("role") === "textbox";
};

const asElement = (target: EventTarget | null): Element | null =>
    typeof Element !== "undefined" && target instanceof Element ? target : null;

/**
 * A modal is open, or the key came from inside one. The plan under it is
 * inert to the pointer, and must be to the keyboard too: Delete on the
 * dialog's button must not delete the selected wall behind it.
 */
export const isBehindModal = (target: EventTarget | null): boolean =>
    Boolean(asElement(target)?.closest(MODAL_SELECTOR)) ||
    (typeof document !== "undefined" && Boolean(document.querySelector(MODAL_SELECTOR)));

/**
 * Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y from here act on the plan: anywhere but a
 * free-text field outside the plan's own cards (the furniture search, a
 * review comment), where they stay the browser's text undo.
 */
export const takesPlanHistoryKeys = (target: EventTarget | null): boolean => {
    const element = asElement(target);
    if (!element) return true;
    const control = element.closest<HTMLElement>(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
    );
    if (!control || !takesText(control)) return true;
    return Boolean(control.closest(PLAN_FIELDS_SELECTOR));
};

// How the focused element got its focus. `:focus-visible` cannot tell: the
// browser turns it on for the very key press being handled.
let lastInputWasPointer = false;
let focusCameFromPointer = false;

/**
 * Follows whether the focus came from a click or from the keyboard, for
 * `pressesFocusedControl`. Returns the clean-up for an effect.
 */
export const trackFocusOrigin = () => {
    if (typeof window === "undefined") return () => undefined;
    const pointer = (event: PointerEvent) => {
        lastInputWasPointer = true;
        // A click on the control that already had the focus counts too.
        const active = document.activeElement;
        if (active && event.target instanceof Node && active.contains(event.target))
            focusCameFromPointer = true;
    };
    const key = () => {
        lastInputWasPointer = false;
    };
    const focus = () => {
        focusCameFromPointer = lastInputWasPointer;
    };
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("focusin", focus, true);
    return () => {
        window.removeEventListener("pointerdown", pointer, true);
        window.removeEventListener("keydown", key, true);
        window.removeEventListener("focusin", focus, true);
    };
};

/**
 * Space on a button, link or plan object reached with the keyboard presses
 * it. After a click on a tool button Space stays the board's hold-to-pan,
 * as in drawing programs.
 */
export const pressesFocusedControl = (target: EventTarget | null): boolean =>
    Boolean(asElement(target)?.closest('button, a[href], summary, [role="button"]')) &&
    !focusCameFromPointer;

/**
 * Pressing a piece of furniture starts a drag, so the browser does not move
 * the focus; a search box typed into before would keep Delete, the arrows
 * and Ctrl+Z. Such a free-text field lets go. A plan card's field keeps the
 * focus: its draft is still being typed, and its Ctrl+Z reaches the plan.
 */
export const releaseFreeTextFocus = () => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && !takesPlanHistoryKeys(active)) active.blur();
};

/**
 * For a field that keeps a draft until Enter or blur (a typed wall length,
 * a furniture size): the first Ctrl+Z throws away what was typed and shows
 * the plan's value again, as text undo would; only once the field agrees
 * with the plan does Ctrl+Z reach the plan. Returns true when it did so.
 */
export const revertDraftOnUndo = (
    event: ReactKeyboardEvent<HTMLInputElement>,
    committed: string,
): boolean => {
    if (!isUndoShortcut(event.nativeEvent) || event.currentTarget.value === committed) return false;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.value = committed;
    return true;
};

const fieldName = (element: HTMLElement) =>
    element.getAttribute("aria-label") ??
    element.getAttribute("name") ??
    (element as HTMLInputElement).labels?.[0]?.textContent?.trim() ??
    null;

/**
 * Undo can rebuild the card that held the focused field (a wall length form
 * is keyed by the wall's ends). Keyboard users would then land on <body>; put
 * them back into the field of the same name once the restored plan is drawn.
 */
export const keepPlanFieldFocus = () => {
    if (typeof document === "undefined") return;
    const active = document.activeElement as HTMLElement | null;
    if (!active?.closest(PLAN_FIELDS_SELECTOR)) return;
    const name = fieldName(active);
    if (!name) return;
    requestAnimationFrame(() => {
        const now = document.activeElement;
        if (now && now !== document.body) return;
        const twin = Array.from(
            document.querySelectorAll<HTMLElement>(
                `${PLAN_FIELDS_SELECTOR} input, ${PLAN_FIELDS_SELECTOR} select`,
            ),
        ).find((candidate) => fieldName(candidate) === name);
        twin?.focus({ preventScroll: true });
    });
};
