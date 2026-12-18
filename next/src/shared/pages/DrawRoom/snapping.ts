/**
 * «Привязки»: the planner's magnets, switched on and off as one. Walls,
 * doors and windows, radiators and furniture each keep their own rule; this
 * module holds the preference and the pure maths the canvas shares.
 */

/** A per-browser preference, never part of the plan or its history. */
export const SNAP_STORAGE_KEY = "stylefinder:snap-enabled";

/** On unless the person switched it off in this browser. */
export const readSnapPreference = (): boolean => {
    try {
        return localStorage.getItem(SNAP_STORAGE_KEY) !== "off";
    } catch {
        return true;
    }
};

export const writeSnapPreference = (enabled: boolean) => {
    try {
        localStorage.setItem(SNAP_STORAGE_KEY, enabled ? "on" : "off");
    } catch {
        // A private window keeps the choice for this visit only.
    }
};

/**
 * Alt (⌥) held through a gesture flips the magnets for that gesture alone,
 * as in drawing programs: off when they are on, on when they are off.
 */
export const magnetsFor = (enabled: boolean, altKey: boolean): boolean => enabled !== altKey;

/** Where an opening's magnet caught it, for the guide drawn across the wall. */
export interface OpeningSnapGuide {
    kind: "centre" | "neighbour" | "end";
    /** Distance along the wall from its start, where the guide crosses it. */
    along: number;
}

export interface OpeningSnapInput {
    /** The opening's start along the wall, before any rounding. */
    offset: number;
    width: number;
    /** The wall's length along which the offset is measured. */
    length: number;
    /** Other openings on the same wall. */
    neighbours: readonly { offset: number; width: number }[];
    /** The gap every opening keeps from a wall end and from another opening. */
    clearance: number;
    /** How far, in mm, a magnet reaches. */
    radius: number;
}

/**
 * The nearest magnet for an opening dragged along its wall: centred on the
 * wall, a clearance away from a neighbour's edge, or a clearance from either
 * wall end. Null when none is within reach; the caller then rounds to the grid.
 */
export const snapOpeningOffset = ({
    offset,
    width,
    length,
    neighbours,
    clearance,
    radius,
}: OpeningSnapInput): { offset: number; guide: OpeningSnapGuide } | null => {
    const candidates: { offset: number; guide: OpeningSnapGuide }[] = [
        { offset: (length - width) / 2, guide: { kind: "centre", along: length / 2 } },
        { offset: clearance, guide: { kind: "end", along: 0 } },
        { offset: length - width - clearance, guide: { kind: "end", along: length } },
        ...neighbours.flatMap((other) => [
            {
                offset: other.offset + other.width + clearance,
                guide: { kind: "neighbour" as const, along: other.offset + other.width },
            },
            {
                offset: other.offset - clearance - width,
                guide: { kind: "neighbour" as const, along: other.offset },
            },
        ]),
    ];
    const best = candidates
        .filter(
            (candidate) =>
                candidate.offset >= clearance - 0.5 &&
                candidate.offset <= length - width - clearance + 0.5,
        )
        .map((candidate) => ({ ...candidate, distance: Math.abs(candidate.offset - offset) }))
        .filter((candidate) => candidate.distance <= radius)
        .sort((first, second) => first.distance - second.distance)[0];
    if (!best) return null;
    // Whole millimetres: a centred 1200 mm window on a 4001 mm wall sits at 1400.5.
    return { offset: Math.round(best.offset), guide: best.guide };
};

/**
 * A radiator placed near a window on the same wall goes under it, centred
 * the way it is mounted. Returns the window whose centre is nearest the
 * radiator's, or null when none is within reach. The radiator's own span
 * under it is the window's to decide (`getRadiatorSpanUnderWindow`): under a
 * window narrower than the panel it narrows rather than sticking out.
 */
export const snapRadiatorUnderWindow = <Window extends { offset: number; width: number }>(
    centre: number,
    windows: readonly Window[],
    radius: number,
): Window | null =>
    windows
        .map((window) => ({
            window,
            distance: Math.abs(window.offset + window.width / 2 - centre),
        }))
        .filter((candidate) => candidate.distance <= radius)
        .sort((first, second) => first.distance - second.distance)[0]?.window ?? null;

/**
 * Alignment for the free end of a wall being drawn: a coordinate within
 * reach of another wall's corner along the drawing direction lines up with
 * it, so a new wall ends flush with the far side of the room. Returns the
 * aligned value and the corner it lines up with, or null.
 */
export const alignWallEnd = (
    value: number,
    corners: readonly { x: number; y: number }[],
    axis: "x" | "y",
    radius: number,
): { value: number; corner: { x: number; y: number } } | null => {
    const best = corners
        .map((corner) => ({ corner, distance: Math.abs(corner[axis] - value) }))
        .filter((candidate) => candidate.distance > 0 && candidate.distance <= radius)
        .sort((first, second) => first.distance - second.distance)[0];
    return best ? { value: best.corner[axis], corner: best.corner } : null;
};
