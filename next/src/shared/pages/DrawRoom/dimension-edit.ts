/**
 * Click-to-edit dimensions: the maths that turns a typed value into a change
 * of the plan. A label shows some face of a wall, a gap in a door chain or a
 * piece's size; every edit here works on the difference between the typed
 * value and the shown one, so the drawing's centre lines never have to be
 * converted to faces and back.
 */

type Point = { x: number; y: number };

/** What the shared inline field asks the planner to do with a typed value. */
export interface DimensionEditRequest {
    /** Names the label, so focus can return to it after the edit. */
    key: string;
    /** The value shown on the label, in millimetres. */
    value: number;
    /** Says what is measured, e.g. «Длина стены» (read out with the field). */
    label: string;
    /** The label's centre in world millimetres; the field opens over it. */
    at: Point;
    /** Applies the value: null once it is on the plan, or why it was refused. */
    apply: (value: number) => string | null;
    /** The smallest value the field takes: 0 for a gap that may close, else 1. */
    minimum?: number;
}

/**
 * Accessible name of an editable label, e.g. «Изменить длину стены: 3600 мм».
 * `what` says what the number measures, in the accusative: a plan shows the
 * same value on several labels, and a bare «размер» told them apart by nothing.
 */
export const dimensionEditLabel = (value: number, what: string) =>
    `Изменить ${what}: ${Math.round(value)} мм`;

/** The side of a room a wall faces, as the plan is drawn (north up). */
export type WallSide = "top" | "right" | "bottom" | "left";

const SIDE_ADJECTIVE: Record<WallSide, string> = {
    top: "верхней",
    right: "правой",
    bottom: "нижней",
    left: "левой",
};

const OPENING_GENITIVE = { door: "двери", window: "окна", corner: "угла" } as const;
const OPENING_PLURAL = { door: "дверями", window: "окнами" } as const;

/** What a click-to-edit dimension measures, so that its label can say it. */
export type DimensionMeasure =
    /** A wall's length; `face` for a closed room's side measured outside or inside. */
    | { type: "wall"; side?: WallSide | null; face?: "outer" | "inner" }
    /** A wall standing inside a room, joined to its walls at one end. */
    | { type: "inner-wall" }
    | { type: "opening-width"; opening: "door" | "window"; side?: WallSide | null }
    /** A gap in a door and window chain, from its low end to its high end. */
    | {
          type: "opening-gap";
          from: "door" | "window" | "corner";
          to: "door" | "window" | "corner";
          side?: WallSide | null;
          face?: "outer" | "inner";
      }
    | { type: "furniture-size"; field: "width" | "depth" };

const faceWord = (face?: "outer" | "inner") =>
    face === "outer" ? " снаружи" : face === "inner" ? " внутри" : "";

const onSide = (side?: WallSide | null) => (side ? ` на ${SIDE_ADJECTIVE[side]} стене` : "");

const gapEnds = (from: "door" | "window" | "corner", to: "door" | "window" | "corner"): string =>
    from === to && from !== "corner"
        ? `между ${OPENING_PLURAL[from]}`
        : `от ${OPENING_GENITIVE[from]} до ${OPENING_GENITIVE[to]}`;

/**
 * The measure named twice: `action` follows «Изменить» on the label
 * («длину верхней стены снаружи»), `field` heads the inline input
 * («Длина верхней стены снаружи, мм»).
 */
export const dimensionMeasureNames = (
    measure: DimensionMeasure,
): { action: string; field: string } => {
    const both = (accusative: string, nominative: string) => ({
        action: accusative,
        field: `${nominative}, мм`,
    });
    switch (measure.type) {
        case "wall": {
            const wall = measure.side ? `${SIDE_ADJECTIVE[measure.side]} стены` : "стены";
            const rest = `${wall}${faceWord(measure.face)}`;
            return both(`длину ${rest}`, `Длина ${rest}`);
        }
        case "inner-wall":
            return both("длину внутренней стены", "Длина внутренней стены");
        case "opening-width": {
            const rest = `${OPENING_GENITIVE[measure.opening]}${onSide(measure.side)}`;
            return both(`ширину ${rest}`, `Ширина ${rest}`);
        }
        case "opening-gap": {
            const rest = `${gapEnds(measure.from, measure.to)}${onSide(measure.side)}${faceWord(measure.face)}`;
            return both(`расстояние ${rest}`, `Расстояние ${rest}`);
        }
        case "furniture-size":
            return measure.field === "width"
                ? both("ширину предмета", "Ширина предмета")
                : both("глубину предмета", "Глубина предмета");
    }
};

/**
 * Which wall of a closed room a dimension measures. Its line stands off the
 * face it measures: away from the room for an outer value, into the room for
 * an inner one, so the offset points to the wall's side or away from it.
 */
export const dimensionWallSide = (dimension: {
    kind: "outer" | "inner";
    extensionStart: Point;
    dimensionStart: Point;
}): WallSide | null => {
    const sign = dimension.kind === "outer" ? 1 : -1;
    const x = (dimension.dimensionStart.x - dimension.extensionStart.x) * sign;
    const y = (dimension.dimensionStart.y - dimension.extensionStart.y) * sign;
    if (!x && !y) return null;
    if (Math.abs(x) > Math.abs(y)) return x < 0 ? "left" : "right";
    return y < 0 ? "top" : "bottom";
};

/** Widest the refusal under the inline field gets, in CSS pixels. */
export const DIMENSION_NOTE_MAX_WIDTH = 280;
/** The least the field and its note keep from the canvas edges, in CSS pixels. */
const CANVAS_EDGE = 8;
/** Half the field: the clamp that keeps the field itself on the canvas. */
const FIELD_HALF_WIDTH = 70;
const FIELD_HALF_HEIGHT = 24;
/** Room the note needs under the field before it goes above instead. */
const NOTE_ROOM_BELOW = 96;

/**
 * Where the inline field and its refusal stand over a canvas of `canvas`
 * CSS pixels. The field centres on its label and stays on the canvas. The
 * note under it is up to 280 px wide: it slides sideways so the canvas edge
 * never cuts it, narrows on a phone, and goes above the field when the
 * label sits near the bottom. Positions are the field's centre.
 */
export const dimensionEditorPlacement = (
    anchor: Point,
    canvas: { width: number; height: number },
) => {
    const left = Math.min(
        Math.max(anchor.x, FIELD_HALF_WIDTH),
        Math.max(FIELD_HALF_WIDTH, canvas.width - FIELD_HALF_WIDTH),
    );
    const top = Math.min(
        Math.max(anchor.y, FIELD_HALF_HEIGHT),
        Math.max(FIELD_HALF_HEIGHT, canvas.height - FIELD_HALF_HEIGHT),
    );
    const noteWidth = Math.max(
        0,
        Math.min(DIMENSION_NOTE_MAX_WIDTH, canvas.width - CANVAS_EDGE * 2),
    );
    const half = noteWidth / 2;
    const noteCentre = Math.min(
        Math.max(left, CANVAS_EDGE + half),
        Math.max(CANVAS_EDGE + half, canvas.width - CANVAS_EDGE - half),
    );
    const below = canvas.height - top - FIELD_HALF_HEIGHT;
    const above = top - FIELD_HALF_HEIGHT;
    return {
        left,
        top,
        /** Sideways from the field's centre to the note's, in px. */
        noteShift: noteCentre - left,
        noteWidth,
        noteAbove: below < NOTE_ROOM_BELOW && above > below,
    };
};

/**
 * A typed size in whole millimetres. Spaces between thousands («3 600») and
 * a decimal comma are accepted; anything else, or less than `minimum`, is no size.
 */
export const parseDimensionInput = (text: string, minimum = 1): number | null => {
    const cleaned = text.replace(/[\s ]/g, "").replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
    const value = Math.round(Number(cleaned));
    return Number.isFinite(value) && value >= minimum ? value : null;
};

/** The number a label shows, e.g. "3600"; null for an empty label. */
export const shownDimensionValue = (labelValue: string): number | null => {
    const digits = labelValue.replace(/[^\d]/g, "");
    return digits ? Number(digits) : null;
};

/**
 * A straight wall run, from its low end to its high end along its axis, as
 * the wall graph reports it. Which end moves: a free end, so a wall joined
 * to the run is never dragged off square. The high (right or lower) end goes
 * first, as in the wall length card; a run joined at both ends moves its
 * high end and lets the graph refuse what it cannot do.
 */
export const freeRunEnd = (
    run: { start: Point; end: Point },
    joints: readonly Point[],
): "start" | "end" => {
    const joined = (point: Point) =>
        joints.some((joint) => joint.x === point.x && joint.y === point.y);
    if (!joined(run.end)) return "end";
    if (!joined(run.start)) return "start";
    return "end";
};

/** Where the moving end of a run goes so that the shown length becomes `next`. */
export const resizedRunPoint = (
    run: { start: Point; end: Point },
    edge: "start" | "end",
    shown: number,
    next: number,
): Point => {
    const axis = run.start.y === run.end.y ? "x" : "y";
    const delta = next - shown;
    const point = run[edge];
    return { ...point, [axis]: point[axis] + (edge === "end" ? delta : -delta) };
};

/**
 * A closed room's side measured outside or inside: its length is set by the
 * two walls at its ends. The wall at the far end of the side (the next one
 * round the contour) moves, so the side's start stays where it is. Returns
 * that wall's contour index and a point on its new line.
 */
export const contourSideResize = (
    contour: readonly Point[],
    edgeIndex: number,
    shown: number,
    next: number,
): { movingEdgeIndex: number; point: Point } | null => {
    const count = contour.length;
    if (count < 4 || edgeIndex < 0 || edgeIndex >= count) return null;
    const start = contour[edgeIndex];
    const end = contour[(edgeIndex + 1) % count];
    const axis = start.y === end.y ? "x" : "y";
    const direction = Math.sign(end[axis] - start[axis]);
    if (!direction) return null;
    return {
        movingEdgeIndex: (edgeIndex + 1) % count,
        point: { ...end, [axis]: end[axis] + direction * (next - shown) },
    };
};

/**
 * One end of a piece in a door and window chain: an opening's jamb, named
 * by its place along the chain ("low" is the end nearer the chain's start,
 * left or top), or null for the wall's own face.
 */
export interface ChainStop {
    kind: "door" | "window";
    id: string;
    jamb: "low" | "high";
}

export type ChainPieceEdit =
    | { type: "width"; kind: "door" | "window"; id: string; width: number }
    /** Moves the opening along the chain: positive towards its high end. */
    | { type: "shift"; kind: "door" | "window"; id: string; shift: number };

/**
 * What a typed value means for a piece of the chain. The opening's own
 * piece is its width. A gap before an opening moves that opening, the gap's
 * low end staying put; the last gap, after an opening, moves the opening
 * back from the wall's far end. Null where the piece names no opening.
 */
export const chainPieceEdit = (
    low: ChainStop | null,
    high: ChainStop | null,
    shown: number,
    next: number,
): ChainPieceEdit | null => {
    if (low && high && low.kind === high.kind && low.id === high.id) {
        return low.jamb === "low" && high.jamb === "high"
            ? { type: "width", kind: low.kind, id: low.id, width: next }
            : null;
    }
    if (high?.jamb === "low") {
        return { type: "shift", kind: high.kind, id: high.id, shift: next - shown };
    }
    if (low?.jamb === "high") {
        return { type: "shift", kind: low.kind, id: low.id, shift: shown - next };
    }
    return null;
};

/**
 * A shift along the chain, as a change of the opening's offset, which runs
 * from its wall segment's start. A segment drawn right to left or bottom to
 * top counts its offset the other way.
 */
export const offsetShiftOnSegment = (
    segment: { start: Point; end: Point },
    shift: number,
): number => {
    const axis = segment.start.y === segment.end.y ? "x" : "y";
    return segment.end[axis] >= segment.start[axis] ? shift : -shift;
};

/**
 * The stored field behind a piece's plan label. The labels read across and
 * along the plan; a piece turned a quarter shows its depth across.
 */
export const furnitureSizeField = (
    rotation: number,
    label: "width" | "depth",
): "width" | "depth" =>
    ((rotation % 360) + 360) % 180 === 90 ? (label === "width" ? "depth" : "width") : label;

/** Where a piece goes so that its gap to the wall on one side becomes `next`. */
export const furnitureMovedToWallGap = (
    item: { x: number; y: number },
    gap: { axis: "x" | "y"; direction: 1 | -1; distance: number },
    next: number,
): { x: number; y: number } => ({
    ...item,
    [gap.axis]: item[gap.axis] + gap.direction * (next - gap.distance),
});
