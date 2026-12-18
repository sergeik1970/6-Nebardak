import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    SNAP_STORAGE_KEY,
    alignWallEnd,
    magnetsFor,
    readSnapPreference,
    snapOpeningOffset,
    snapRadiatorUnderWindow,
    writeSnapPreference,
} from "./snapping";

describe("the «Привязки» preference", () => {
    beforeEach(() => {
        const values = new Map<string, string>();
        vi.stubGlobal("localStorage", {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => void values.set(key, value),
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("is on in a browser that keeps no storage", () => {
        vi.stubGlobal("localStorage", {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            },
        });
        expect(readSnapPreference()).toBe(true);
        expect(() => writeSnapPreference(false)).not.toThrow();
    });

    it("is on until switched off, and remembers the choice in this browser", () => {
        expect(readSnapPreference()).toBe(true);
        writeSnapPreference(false);
        expect(localStorage.getItem(SNAP_STORAGE_KEY)).toBe("off");
        expect(readSnapPreference()).toBe(false);
        writeSnapPreference(true);
        expect(readSnapPreference()).toBe(true);
    });

    it("lets Alt flip the magnets for one gesture either way", () => {
        expect(magnetsFor(true, false)).toBe(true);
        expect(magnetsFor(true, true)).toBe(false);
        expect(magnetsFor(false, false)).toBe(false);
        expect(magnetsFor(false, true)).toBe(true);
    });
});

describe("opening magnets", () => {
    const wall = { width: 1200, length: 4000, clearance: 50, radius: 80, neighbours: [] };

    it("centres a window let go near the middle of its wall", () => {
        expect(snapOpeningOffset({ ...wall, offset: 1440 })).toEqual({
            offset: 1400,
            guide: { kind: "centre", along: 2000 },
        });
    });

    it("keeps the clearance from a wall end", () => {
        expect(snapOpeningOffset({ ...wall, offset: 100 })).toEqual({
            offset: 50,
            guide: { kind: "end", along: 0 },
        });
        expect(snapOpeningOffset({ ...wall, offset: 2700 })).toEqual({
            offset: 2750,
            guide: { kind: "end", along: 4000 },
        });
    });

    it("lines up beside a neighbour, a clearance from its edge", () => {
        const neighbours = [{ offset: 200, width: 900 }];
        expect(snapOpeningOffset({ ...wall, neighbours, width: 900, offset: 1190 })).toEqual({
            offset: 1150,
            guide: { kind: "neighbour", along: 1100 },
        });
    });

    it("leaves an opening out of every magnet's reach to the grid", () => {
        expect(snapOpeningOffset({ ...wall, offset: 900 })).toBeNull();
    });

    it("never snaps to a place the clearance forbids", () => {
        // On a 1300 mm wall the centre is the only legal spot for a 1200 mm window.
        expect(snapOpeningOffset({ ...wall, length: 1300, offset: 20 })).toEqual({
            offset: 50,
            guide: { kind: "centre", along: 650 },
        });
    });
});

describe("radiator and wall magnets", () => {
    it("centres a radiator under the nearest window within reach", () => {
        const windows = [
            { offset: 500, width: 1200 },
            { offset: 2500, width: 1000 },
        ];
        expect(snapRadiatorUnderWindow(1150, windows, 200)).toBe(windows[0]);
        expect(snapRadiatorUnderWindow(2900, windows, 200)).toBe(windows[1]);
        expect(snapRadiatorUnderWindow(2400, windows, 200)).toBeNull();
    });

    it("aligns a wall's free end with a corner across the room", () => {
        const corners = [
            { x: 0, y: 0 },
            { x: 4000, y: 3000 },
        ];
        expect(alignWallEnd(3960, corners, "x", 60)).toEqual({
            value: 4000,
            corner: { x: 4000, y: 3000 },
        });
        expect(alignWallEnd(3900, corners, "x", 60)).toBeNull();
        // Already aligned: nothing to show.
        expect(alignWallEnd(4000, corners, "x", 60)).toBeNull();
    });
});
