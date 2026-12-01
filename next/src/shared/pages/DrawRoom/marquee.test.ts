import { describe, expect, it } from "vitest";
import {
    EMPTY_PLAN_SELECTION,
    boundsOfBoxes,
    boxInside,
    collectMarqueeSelection,
    cuttablePart,
    marqueeFromPoints,
    mergePlanSelections,
    planSelectionSize,
    russianCount,
    structurePart,
} from "./marquee";

describe("the selection frame", () => {
    it("spans the drag in either direction", () => {
        expect(marqueeFromPoints({ x: 500, y: 900 }, { x: 100, y: 300 })).toEqual({
            x: 100,
            y: 300,
            width: 400,
            height: 600,
        });
    });

    it("takes only what lies wholly inside", () => {
        const frame = { x: 0, y: 0, width: 1000, height: 1000 };
        expect(boxInside(frame, { x: 0, y: 0, width: 1000, height: 1000 })).toBe(true);
        expect(boxInside(frame, { x: 600, y: 600, width: 401, height: 100 })).toBe(false);
    });

    it("collects pieces, openings, radiators and walls wholly inside", () => {
        const frame = { x: 1000, y: 1000, width: 3000, height: 2000 };
        const selection = collectMarqueeSelection(frame, {
            furniture: [
                { id: "bed", x: 1100, y: 1100, width: 900, height: 1800 },
                { id: "wardrobe", x: 1100, y: 1100, width: 600, height: 2000 },
                { id: "chair", x: 1500, y: 1500, width: 450, height: 450 },
                { id: "sofa", x: 3800, y: 1500, width: 900, height: 900 },
            ],
            openings: [
                {
                    kind: "door",
                    id: "door-1",
                    start: { x: 1200, y: 1000 },
                    end: { x: 2100, y: 1000 },
                },
                {
                    kind: "window",
                    id: "window-1",
                    start: { x: 3500, y: 1000 },
                    end: { x: 4700, y: 1000 },
                },
            ],
            radiators: [{ id: "radiator-1", x: 2000, y: 2900, width: 850, height: 80 }],
            segments: [
                {
                    id: "inside",
                    start: { x: 1200, y: 2000 },
                    end: { x: 3000, y: 2000 },
                    thickness: 100,
                },
                {
                    id: "edge",
                    start: { x: 1000, y: 1500 },
                    end: { x: 1000, y: 2500 },
                    thickness: 100,
                },
            ],
        });
        expect(selection).toEqual({
            furniture: ["bed", "chair"],
            doors: ["door-1"],
            windows: [],
            radiators: ["radiator-1"],
            // A wall on the frame's border sticks out by half its thickness.
            segments: ["inside"],
        });
        expect(planSelectionSize(selection)).toBe(5);
    });

    it("adds a Shift frame to the group without repeats", () => {
        const first = { ...EMPTY_PLAN_SELECTION, furniture: ["bed"], radiators: ["radiator-1"] };
        const second = { ...EMPTY_PLAN_SELECTION, furniture: ["bed", "chair"] };
        expect(mergePlanSelections(first, second)).toEqual({
            ...EMPTY_PLAN_SELECTION,
            furniture: ["bed", "chair"],
            radiators: ["radiator-1"],
        });
    });

    it("cuts only what can be pasted back and leaves the walls and openings chosen", () => {
        const group = {
            furniture: ["bed"],
            doors: ["door-1"],
            windows: ["window-1"],
            radiators: ["radiator-1"],
            segments: ["wall-1", "wall-2"],
        };
        expect(cuttablePart(group)).toEqual({
            ...EMPTY_PLAN_SELECTION,
            furniture: ["bed"],
            radiators: ["radiator-1"],
        });
        expect(structurePart(group)).toEqual({
            ...EMPTY_PLAN_SELECTION,
            doors: ["door-1"],
            windows: ["window-1"],
            segments: ["wall-1", "wall-2"],
        });
        // The two parts are the whole group, with nothing in both.
        expect(mergePlanSelections(cuttablePart(group), structurePart(group))).toEqual(group);
        expect(planSelectionSize(structurePart(cuttablePart(group)))).toBe(0);
    });

    it("frames a group and counts it in Russian", () => {
        expect(
            boundsOfBoxes([
                { x: 0, y: 100, width: 50, height: 50 },
                { x: 200, y: 0, width: 100, height: 20 },
            ]),
        ).toEqual({ x: 0, y: 0, width: 300, height: 150 });
        expect(boundsOfBoxes([])).toBeNull();
        const forms: [string, string, string] = ["объект", "объекта", "объектов"];
        expect(russianCount(1, forms)).toBe("1 объект");
        expect(russianCount(3, forms)).toBe("3 объекта");
        expect(russianCount(12, forms)).toBe("12 объектов");
        expect(russianCount(21, forms)).toBe("21 объект");
    });
});
