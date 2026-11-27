import { describe, expect, it } from "vitest";
import { ensureUniqueOpeningIds, nextOpeningId } from "./opening-ids";

describe("opening ids", () => {
    it("never hands out an id that is still in use", () => {
        expect(nextOpeningId("window", [])).toBe("window-1");
        expect(nextOpeningId("window", [{ id: "window-1" }])).toBe("window-2");
        // Window 1 became a balcony door: one window left, still called window-2.
        expect(nextOpeningId("window", [{ id: "window-2" }])).toBe("window-3");
        // Door 1 was deleted.
        expect(nextOpeningId("door", [{ id: "door-2" }, { id: "door-3" }])).toBe("door-4");
        expect(nextOpeningId("window", [{ id: "window-1700000000000" }])).toBe("window-2");
    });

    it("renames each later repeat of an id and keeps the first", () => {
        const renamed = ensureUniqueOpeningIds(
            [
                { id: "window-2", offset: 100 },
                { id: "window-2", offset: 900 },
                { id: "window-3", offset: 1500 },
            ],
            "window",
        );
        expect(renamed.map((window) => window.id)).toEqual(["window-2", "window-4", "window-3"]);
        expect(renamed.map((window) => window.offset)).toEqual([100, 900, 1500]);
        expect(new Set(renamed.map((window) => window.id)).size).toBe(3);
    });

    it("returns the same openings when every id is unique", () => {
        const doors = [{ id: "door-1" }, { id: "door-balcony-17" }];
        const result = ensureUniqueOpeningIds(doors, "door");
        expect(result[0]).toBe(doors[0]);
        expect(result[1]).toBe(doors[1]);
    });
});
