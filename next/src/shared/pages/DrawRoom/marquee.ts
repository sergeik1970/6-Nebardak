/**
 * Rectangle (marquee) selection on the plan: which objects a dragged frame
 * takes, and the group it builds. Pure, so the hit rules can be tested apart
 * from the canvas. Everything is in world millimetres, y pointing down.
 */

export interface MarqueeRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

type Point = { x: number; y: number };

/** The frame between where the drag began and where the pointer is now. */
export const marqueeFromPoints = (start: Point, end: Point): MarqueeRect => ({
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
});

const contains = (frame: MarqueeRect, x: number, y: number) =>
    x >= frame.x - 0.5 &&
    x <= frame.x + frame.width + 0.5 &&
    y >= frame.y - 0.5 &&
    y <= frame.y + frame.height + 0.5;

/** A box lies wholly inside the frame; touching its border counts as inside. */
export const boxInside = (
    frame: MarqueeRect,
    box: { x: number; y: number; width: number; height: number },
) => contains(frame, box.x, box.y) && contains(frame, box.x + box.width, box.y + box.height);

/** What the group holds, by kind; ids as the plan stores them. */
export interface PlanSelection {
    furniture: string[];
    doors: string[];
    windows: string[];
    radiators: string[];
    /** Wall graph segments. */
    segments: string[];
}

export const EMPTY_PLAN_SELECTION: PlanSelection = {
    furniture: [],
    doors: [],
    windows: [],
    radiators: [],
    segments: [],
};

export const planSelectionSize = (selection: PlanSelection) =>
    selection.furniture.length +
    selection.doors.length +
    selection.windows.length +
    selection.radiators.length +
    selection.segments.length;

/** Shift adds a new frame's catch to what was chosen before. */
export const mergePlanSelections = (first: PlanSelection, second: PlanSelection): PlanSelection => {
    const merge = (a: string[], b: string[]) => Array.from(new Set([...a, ...b]));
    return {
        furniture: merge(first.furniture, second.furniture),
        doors: merge(first.doors, second.doors),
        windows: merge(first.windows, second.windows),
        radiators: merge(first.radiators, second.radiators),
        segments: merge(first.segments, second.segments),
    };
};

/**
 * What «Вырезать» takes from a group: only what Ctrl+V can put back, the
 * furniture and the radiators. Walls and openings are not copied, so cutting
 * them would only delete them.
 */
export const cuttablePart = (selection: PlanSelection): PlanSelection => ({
    ...EMPTY_PLAN_SELECTION,
    furniture: selection.furniture,
    radiators: selection.radiators,
});

/** What a cut leaves of the group: its walls, doors and windows, still chosen. */
export const structurePart = (selection: PlanSelection): PlanSelection => ({
    ...EMPTY_PLAN_SELECTION,
    doors: selection.doors,
    windows: selection.windows,
    segments: selection.segments,
});

/** What the canvas shows, in world coordinates, for the frame to test. */
export interface MarqueeCandidates {
    /** A piece's bounding box as it stands, turned. */
    furniture: readonly { id: string; x: number; y: number; width: number; height: number }[];
    /** The opening's line along its wall, from jamb to jamb. */
    openings: readonly { kind: "door" | "window"; id: string; start: Point; end: Point }[];
    /** The radiator's body. */
    radiators: readonly { id: string; x: number; y: number; width: number; height: number }[];
    /** A wall's centre line and its thickness: the whole strip must be inside. */
    segments: readonly { id: string; start: Point; end: Point; thickness: number }[];
}

/** Everything wholly inside the frame, as a group. */
export const collectMarqueeSelection = (
    frame: MarqueeRect,
    candidates: MarqueeCandidates,
): PlanSelection => ({
    furniture: candidates.furniture.filter((item) => boxInside(frame, item)).map(({ id }) => id),
    doors: candidates.openings
        .filter(
            (opening) =>
                opening.kind === "door" &&
                contains(frame, opening.start.x, opening.start.y) &&
                contains(frame, opening.end.x, opening.end.y),
        )
        .map(({ id }) => id),
    windows: candidates.openings
        .filter(
            (opening) =>
                opening.kind === "window" &&
                contains(frame, opening.start.x, opening.start.y) &&
                contains(frame, opening.end.x, opening.end.y),
        )
        .map(({ id }) => id),
    radiators: candidates.radiators.filter((item) => boxInside(frame, item)).map(({ id }) => id),
    segments: candidates.segments
        .filter((segment) => {
            const half = segment.thickness / 2;
            return boxInside(frame, {
                x: Math.min(segment.start.x, segment.end.x) - half,
                y: Math.min(segment.start.y, segment.end.y) - half,
                width: Math.abs(segment.end.x - segment.start.x) + half * 2,
                height: Math.abs(segment.end.y - segment.start.y) + half * 2,
            });
        })
        .map(({ id }) => id),
});

/** The frame around a group of boxes, for the floating action bar and pasting. */
export const boundsOfBoxes = (
    boxes: readonly { x: number; y: number; width: number; height: number }[],
): MarqueeRect | null => {
    if (!boxes.length) return null;
    const left = Math.min(...boxes.map((box) => box.x));
    const top = Math.min(...boxes.map((box) => box.y));
    const right = Math.max(...boxes.map((box) => box.x + box.width));
    const bottom = Math.max(...boxes.map((box) => box.y + box.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
};

/** A count in Russian with the right noun form: 1 объект, 2 объекта, 5 объектов. */
export const russianCount = (count: number, forms: [string, string, string]) => {
    const tens = count % 100;
    const ones = count % 10;
    const form =
        tens >= 11 && tens <= 14
            ? forms[2]
            : ones === 1
              ? forms[0]
              : ones >= 2 && ones <= 4
                ? forms[1]
                : forms[2];
    return `${count} ${form}`;
};
