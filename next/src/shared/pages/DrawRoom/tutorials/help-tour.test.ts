import { describe, expect, it } from "vitest";
import {
    ARROW_GAP_PX,
    HELP_TOUR_ITEMS,
    isPointable,
    tourArrow,
    tourCardPosition,
} from "./help-tour";

const viewport = { width: 1280, height: 800 };

describe("help tour", () => {
    it("points every line at a «?» the planner renders", () => {
        expect(HELP_TOUR_ITEMS.map((item) => item.id)).toEqual([
            "this-tab",
            "other-tabs",
            "planner-help",
        ]);
        for (const item of HELP_TOUR_ITEMS) {
            expect(item.selector).toMatch(/data-(tutorial-button|planner-help)/);
            expect(item.text.length).toBeGreaterThan(20);
        }
    });

    it("skips buttons that have no size or are scrolled out of view", () => {
        expect(isPointable({ left: 10, top: 10, width: 20, height: 20 }, viewport)).toBe(true);
        expect(isPointable({ left: 10, top: 10, width: 0, height: 0 }, viewport)).toBe(false);
        expect(isPointable({ left: -40, top: 10, width: 20, height: 20 }, viewport)).toBe(false);
        expect(isPointable({ left: 1300, top: 10, width: 20, height: 20 }, viewport)).toBe(false);
    });

    it("draws an arrow from the card's top edge up to a button in the header", () => {
        const card = { left: 400, top: 200, width: 360, height: 220 };
        const target = { left: 700, top: 50, width: 24, height: 24 };
        const arrow = tourArrow(card, target);
        expect(arrow.from).toEqual({ x: 712, y: 200 });
        expect(arrow.to).toEqual({ x: 712, y: 74 + ARROW_GAP_PX });
        expect(arrow.path.startsWith("M 712 200 C")).toBe(true);
        expect(arrow.path.endsWith(`712 ${74 + ARROW_GAP_PX}`)).toBe(true);
    });

    it("leaves from inside the card's edge when the button is off to one side", () => {
        const card = { left: 400, top: 200, width: 360, height: 220 };
        const arrow = tourArrow(card, { left: 1100, top: 40, width: 24, height: 24 });
        expect(arrow.from.x).toBe(400 + 360 - 24);
        expect(arrow.to.x).toBe(1112);
    });

    it("points down from the bottom edge at a button below the card", () => {
        const card = { left: 0, top: 100, width: 360, height: 200 };
        const arrow = tourArrow(card, { left: 100, top: 500, width: 20, height: 20 });
        expect(arrow.from.y).toBe(300);
        expect(arrow.to.y).toBe(500 - ARROW_GAP_PX);
    });

    it("stands the card under the buttons, centred on them and inside the viewport", () => {
        const targets = [
            { left: 500, top: 40, width: 24, height: 24 },
            { left: 900, top: 40, width: 24, height: 24 },
        ];
        const position = tourCardPosition(targets, { width: 360, height: 240 }, viewport);
        expect(position.left).toBe((500 + 924) / 2 - 180);
        expect(position.top).toBe(64 + 72);

        const atEdge = tourCardPosition(
            [{ left: 1250, top: 40, width: 24, height: 24 }],
            { width: 360, height: 240 },
            viewport,
        );
        expect(atEdge.left).toBe(1280 - 360 - 16);
    });

    it("fits a narrow phone screen and stands near the top without targets", () => {
        const phone = { width: 360, height: 700 };
        expect(tourCardPosition([], { width: 360, height: 240 }, phone)).toEqual({
            left: 16,
            top: 96,
        });
    });
});
