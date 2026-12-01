import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    isBehindModal,
    pressesFocusedControl,
    releaseFreeTextFocus,
    takesPlanHistoryKeys,
    takesText,
    trackFocusOrigin,
} from "./plan-keys";

const control = (
    tagName: string,
    { type, role, editable }: { type?: string; role?: string; editable?: boolean } = {},
) => ({
    tagName,
    type,
    isContentEditable: editable ?? false,
    getAttribute: (name: string) => (name === "role" ? role ?? null : null),
});

describe("plan keys", () => {
    it("knows which controls take typed text", () => {
        expect(takesText(control("INPUT", { type: "text" }))).toBe(true);
        expect(takesText(control("INPUT", { type: "number" }))).toBe(true);
        expect(takesText(control("INPUT", { type: "search" }))).toBe(true);
        expect(takesText(control("INPUT"))).toBe(true);
        expect(takesText(control("TEXTAREA"))).toBe(true);
        expect(takesText(control("DIV", { editable: true }))).toBe(true);
        expect(takesText(control("DIV", { role: "textbox" }))).toBe(true);
    });

    it("lets choice controls pass Ctrl+Z on to the plan", () => {
        expect(takesText(control("INPUT", { type: "checkbox" }))).toBe(false);
        expect(takesText(control("INPUT", { type: "radio" }))).toBe(false);
        expect(takesText(control("INPUT", { type: "range" }))).toBe(false);
        expect(takesText(control("SELECT"))).toBe(false);
        expect(takesText(control("BUTTON"))).toBe(false);
    });

    it("sends history keys to the plan when nothing is focused", () => {
        // Outside a browser there is no element and no modal to defer to.
        expect(takesPlanHistoryKeys(null)).toBe(true);
        expect(isBehindModal(null)).toBe(false);
    });

    describe("in a page", () => {
        // Just enough of the DOM for `closest`: a tag, attributes, a parent.
        class FakeElement {
            constructor(
                readonly tagName: string,
                private readonly attributes: Record<string, string> = {},
                readonly parent: FakeElement | null = null,
                readonly type?: string,
            ) {}
            isContentEditable = false;
            getAttribute(name: string) {
                return this.attributes[name] ?? null;
            }
            private matches(selector: string) {
                return selector.split(",").some((part) => {
                    const one = part.trim();
                    if (one.startsWith("[")) {
                        const name = /^\[([\w-]+)/.exec(one)?.[1] ?? "";
                        if (name === "role") return this.attributes.role === "textbox";
                        return name in this.attributes;
                    }
                    return one === this.tagName.toLowerCase();
                });
            }
            closest(selector: string): FakeElement | null {
                let node: FakeElement | null = this;
                while (node && !node.matches(selector)) node = node.parent;
                return node;
            }
        }
        beforeEach(() => vi.stubGlobal("Element", FakeElement));
        afterEach(() => vi.unstubAllGlobals());
        const planKeys = (element: FakeElement) =>
            takesPlanHistoryKeys(element as unknown as EventTarget);

        it("undoes the plan from a plan card's field, and the text in a draft's field", () => {
            const card = new FakeElement("ASIDE", { "data-plan-fields": "true" });
            const width = new FakeElement("INPUT", {}, card, "text");
            expect(planKeys(width)).toBe(true);
            // The coordinates entry types a wall that is not on the plan yet:
            // Ctrl+Z there is the text's, not a step of the plan.
            const entry = new FakeElement("ASIDE", { "data-draw-room-keyboard-entry": "true" });
            const endX = new FakeElement("INPUT", {}, entry, "number");
            expect(planKeys(endX)).toBe(false);
            // A choice in the same entry has no text to undo.
            const kind = new FakeElement("SELECT", {}, entry);
            expect(planKeys(kind)).toBe(true);
        });
    });

    it("leaves Space to the board when no control has the focus", () => {
        expect(pressesFocusedControl(null)).toBe(false);
        // Without a document there is nothing to let go of, and nothing to follow.
        expect(() => releaseFreeTextFocus()).not.toThrow();
        expect(trackFocusOrigin()).toBeTypeOf("function");
    });
});
