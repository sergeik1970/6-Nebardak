import type { DoorKind, DoorOpening } from "@/shared/lib/furniture-planner";

type Point = { x: number; y: number };

/** One hinged leaf as drawn in plan: the open leaf and the arc its free edge sweeps. */
export interface DoorLeafGeometry {
    /** The hinge, on a jamb. */
    pivot: Point;
    /** Where the free edge of the open leaf stands: the hinge pushed `reach` along the normal. */
    tip: Point;
    /** Where the free edge rests when the leaf is closed. */
    free: Point;
    /** The arc's radius along the opening: the leaf's width. */
    radiusAlong: number;
    /** The arc's radius along the leaf: how far the open leaf reaches. */
    reach: number;
    /** SVG sweep flag from `tip` to `free` around `pivot`. */
    sweep: 0 | 1;
}

/**
 * The leaves of a hinged door between two jambs, `start` and `end`, opening to
 * `normal` (a unit vector). A single leaf hangs on its hinge side and reaches
 * `depth` (at least the opening, more for an old draft's saved clearance).
 *
 * A double door is the standard symbol: a leaf of half the opening on each
 * jamb, both opening to the same side, each sweeping a quarter circle whose
 * radius is the leaf's width, the two arcs meeting in the middle of the
 * opening. A saved clearance never stretches its leaves: they are half the
 * opening wide, so they open half the opening deep.
 */
export const doorLeafGeometry = ({
    start,
    end,
    normal,
    depth,
    doorKind,
    hinge,
}: {
    start: Point;
    end: Point;
    normal: Point;
    depth: number;
    doorKind: DoorKind;
    hinge?: DoorOpening["hinge"];
}): DoorLeafGeometry[] => {
    const width = Math.hypot(end.x - start.x, end.y - start.y);
    if (!width) return [];
    const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const leaves =
        doorKind === "swing-double"
            ? [
                  { pivot: start, free: middle, reach: width / 2 },
                  { pivot: end, free: middle, reach: width / 2 },
              ]
            : [
                  hinge === "end"
                      ? { pivot: end, free: start, reach: Math.max(depth, width) }
                      : { pivot: start, free: end, reach: Math.max(depth, width) },
              ];
    return leaves.map(({ pivot, free, reach }) => {
        const tip = { x: pivot.x + normal.x * reach, y: pivot.y + normal.y * reach };
        const cross =
            (tip.x - pivot.x) * (free.y - pivot.y) - (tip.y - pivot.y) * (free.x - pivot.x);
        return {
            pivot,
            tip,
            free,
            radiusAlong: Math.hypot(free.x - pivot.x, free.y - pivot.y),
            reach,
            sweep: cross > 0 ? 1 : 0,
        };
    });
};

/**
 * How deep a hinged door's swing reaches into the room on the plan: half the
 * opening for a double door, the larger of width and saved clearance otherwise.
 */
export const doorSwingReach = (door: Pick<DoorOpening, "width" | "clearanceDepth" | "doorKind">) =>
    door.doorKind === "swing-double" ? door.width / 2 : Math.max(door.width, door.clearanceDepth);
