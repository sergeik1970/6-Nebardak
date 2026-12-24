import { describe, expect, it } from "vitest";
import { doorLeafGeometry, doorSwingReach } from "./door-swing";

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);

describe("doorLeafGeometry", () => {
    const start = { x: 1000, y: 0 };
    const end = { x: 2600, y: 0 };
    const down = { x: 0, y: 1 };

    it("hangs a double door's two leaves on the two jambs, meeting in the middle", () => {
        const leaves = doorLeafGeometry({
            start,
            end,
            normal: down,
            depth: 1600,
            doorKind: "swing-double",
        });
        expect(leaves).toHaveLength(2);
        const [left, right] = leaves;
        expect(left.pivot).toEqual(start);
        expect(right.pivot).toEqual(end);
        // Both closed leaves end in the middle of the opening.
        expect(left.free).toEqual({ x: 1800, y: 0 });
        expect(right.free).toEqual({ x: 1800, y: 0 });
    });

    it("opens both leaves to the same side, each as wide as half the opening", () => {
        const [left, right] = doorLeafGeometry({
            start,
            end,
            normal: down,
            depth: 1600,
            doorKind: "swing-double",
        });
        expect(left.tip).toEqual({ x: 1000, y: 800 });
        expect(right.tip).toEqual({ x: 2600, y: 800 });
        for (const leaf of [left, right]) {
            // A quarter circle: the open leaf and the closed one are both a leaf wide.
            expect(leaf.reach).toBe(800);
            expect(leaf.radiusAlong).toBe(800);
            expect(distance(leaf.pivot, leaf.tip)).toBe(800);
            expect(distance(leaf.pivot, leaf.free)).toBe(800);
        }
    });

    it("never stretches a double door's leaves to an old draft's deeper clearance", () => {
        const [left, right] = doorLeafGeometry({
            start,
            end,
            normal: down,
            depth: 2400,
            doorKind: "swing-double",
        });
        expect(left.reach).toBe(800);
        expect(right.reach).toBe(800);
    });

    it("sweeps each arc the short way round its own hinge", () => {
        const [left, right] = doorLeafGeometry({
            start,
            end,
            normal: down,
            depth: 1600,
            doorKind: "swing-double",
        });
        // y grows downwards: from the open left leaf (pointing down) to the
        // middle is counter-clockwise on screen, the right leaf clockwise.
        expect(left.sweep).toBe(0);
        expect(right.sweep).toBe(1);
        // Mirrored when the door opens the other way.
        const up = doorLeafGeometry({
            start,
            end,
            normal: { x: 0, y: -1 },
            depth: 1600,
            doorKind: "swing-double",
        });
        expect(up.map((leaf) => leaf.sweep)).toEqual([1, 0]);
        expect(up[0].tip).toEqual({ x: 1000, y: -800 });
        expect(up[1].tip).toEqual({ x: 2600, y: -800 });
    });

    it("works on a vertical wall too", () => {
        const [top, bottom] = doorLeafGeometry({
            start: { x: 0, y: 0 },
            end: { x: 0, y: 1400 },
            normal: { x: 1, y: 0 },
            depth: 1400,
            doorKind: "swing-double",
        });
        expect(top.tip).toEqual({ x: 700, y: 0 });
        expect(bottom.tip).toEqual({ x: 700, y: 1400 });
        expect(top.free).toEqual({ x: 0, y: 700 });
        expect(bottom.free).toEqual({ x: 0, y: 700 });
    });

    it("keeps a single leaf on its hinge, the whole opening wide", () => {
        const [leaf] = doorLeafGeometry({
            start,
            end: { x: 1900, y: 0 },
            normal: down,
            depth: 900,
            doorKind: "room",
            hinge: "end",
        });
        expect(leaf.pivot).toEqual({ x: 1900, y: 0 });
        expect(leaf.free).toEqual(start);
        expect(leaf.tip).toEqual({ x: 1900, y: 900 });
        expect(leaf.radiusAlong).toBe(900);
    });

    it("draws nothing for an opening of no width", () => {
        expect(
            doorLeafGeometry({ start, end: start, normal: down, depth: 900, doorKind: "room" }),
        ).toEqual([]);
    });
});

describe("doorSwingReach", () => {
    it("is half the opening for a double door and the clearance for a single one", () => {
        expect(
            doorSwingReach({ doorKind: "swing-double", width: 1600, clearanceDepth: 1600 }),
        ).toBe(800);
        expect(doorSwingReach({ doorKind: "room", width: 900, clearanceDepth: 1000 })).toBe(1000);
    });
});
