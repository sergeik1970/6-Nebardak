import type { Rotation } from "@/shared/lib/furniture-planner";
import {
    furnitureBelongsToRoom,
    furnitureGeometry,
    type DrawFurniture,
    type FurnitureRoom,
} from "./furniture";

/**
 * «Симметрия»: the room's furniture on one side of an axis, mirrored onto the
 * other. The axis runs through the room's centre, upright («vertical», the
 * left half mirrored to the right or back) or across («horizontal»).
 */
export type SymmetryOrientation = "vertical" | "horizontal";
/** The side that is copied: left or top is "start", right or bottom is "end". */
export type SymmetrySource = "start" | "end";

export interface SymmetryAxis {
    orientation: SymmetryOrientation;
    /** x of an upright axis, y of an axis across, in plan millimetres. */
    at: number;
}

/** A piece whose centre is this close to the axis stands on it: it is not copied. */
export const ON_AXIS_TOLERANCE_MM = 1;

/** The upright and the cross axis through the middle of a room's clear cells. */
export const roomSymmetryAxis = (
    room: FurnitureRoom,
    orientation: SymmetryOrientation,
): SymmetryAxis | null => {
    if (!room.rects.length) return null;
    const left = Math.min(...room.rects.map((rect) => rect.left));
    const right = Math.max(...room.rects.map((rect) => rect.right));
    const top = Math.min(...room.rects.map((rect) => rect.top));
    const bottom = Math.max(...room.rects.map((rect) => rect.bottom));
    return orientation === "vertical"
        ? { orientation, at: (left + right) / 2 }
        : { orientation, at: (top + bottom) / 2 };
};

/** The axis as a line across the room, for drawing it on the plan. */
export const symmetryAxisLine = (room: FurnitureRoom, axis: SymmetryAxis) => {
    const left = Math.min(...room.rects.map((rect) => rect.left));
    const right = Math.max(...room.rects.map((rect) => rect.right));
    const top = Math.min(...room.rects.map((rect) => rect.top));
    const bottom = Math.max(...room.rects.map((rect) => rect.bottom));
    return axis.orientation === "vertical"
        ? { x1: axis.at, y1: top, x2: axis.at, y2: bottom }
        : { x1: left, y1: axis.at, x2: right, y2: axis.at };
};

const normalise = (angle: number): Rotation => (((angle % 360) + 360) % 360) as Rotation;

/**
 * A piece's mirror image across the axis. A reflection is a turn plus a flip:
 * across an upright axis the piece turns by −θ, across a horizontal one by
 * 180° − θ, and either way it is flipped left to right, so a left-hand corner
 * sofa comes out right-hand. Its bounding box is the old box reflected.
 */
export const mirrorPiece = (item: DrawFurniture, axis: SymmetryAxis, id: string): DrawFurniture => {
    const { width, depth } = furnitureGeometry(item);
    const vertical = axis.orientation === "vertical";
    return {
        ...item,
        id,
        locked: false,
        x: vertical ? 2 * axis.at - item.x - width : item.x,
        y: vertical ? item.y : 2 * axis.at - item.y - depth,
        rotation: normalise(vertical ? -item.rotation : 180 - item.rotation),
        mirrored: !item.mirrored,
    };
};

/** Where a piece's centre stands against the axis. */
export const sideOfAxis = (item: DrawFurniture, axis: SymmetryAxis): SymmetrySource | "on-axis" => {
    const { width, depth } = furnitureGeometry(item);
    const centre = axis.orientation === "vertical" ? item.x + width / 2 : item.y + depth / 2;
    if (Math.abs(centre - axis.at) <= ON_AXIS_TOLERANCE_MM) return "on-axis";
    return centre < axis.at ? "start" : "end";
};

export interface SymmetryResult {
    furniture: DrawFurniture[];
    /** Copies that now stand on the other side. */
    mirrored: number;
    /** Copies left out: they would leave the room or hit a wall, a door or other furniture. */
    skipped: number;
    /** Unpinned pieces taken away from the other side to make room for the copies. */
    removed: number;
}

/**
 * Makes a room symmetric: every piece of `room` on the `source` side is
 * copied mirrored onto the other side, where the unpinned furniture is taken
 * away first; pinned pieces stay and may block a copy. Pieces on the axis
 * stay as they are. `fits` is the planner's own check for one piece against
 * the plan (walls, doors, radiators, the room's edges and other furniture);
 * a copy that fails it is left out and counted.
 */
export const symmetrizeRoom = ({
    furniture,
    room,
    axis,
    source,
    fits,
    makeId,
}: {
    furniture: readonly DrawFurniture[];
    room: FurnitureRoom;
    axis: SymmetryAxis;
    source: SymmetrySource;
    fits: (piece: DrawFurniture, all: DrawFurniture[]) => boolean;
    makeId: (original: DrawFurniture, index: number) => string;
}): SymmetryResult => {
    const target: SymmetrySource = source === "start" ? "end" : "start";
    const inRoom = (item: DrawFurniture) => furnitureBelongsToRoom(item, room);
    const removable = (item: DrawFurniture) =>
        inRoom(item) && !item.locked && sideOfAxis(item, axis) === target;
    const kept = furniture.filter((item) => !removable(item));
    const sources = kept.filter((item) => inRoom(item) && sideOfAxis(item, axis) === source);
    const result = [...kept];
    let mirrored = 0;
    let skipped = 0;
    sources.forEach((item, index) => {
        const copy = mirrorPiece(item, axis, makeId(item, index));
        // The copy must land on the other side and in this room, and fit there.
        if (sideOfAxis(copy, axis) !== target || !inRoom(copy) || !fits(copy, [...result, copy])) {
            skipped += 1;
            return;
        }
        result.push(copy);
        mirrored += 1;
    });
    if (!mirrored) return { furniture: [...furniture], mirrored, skipped, removed: 0 };
    return { furniture: result, mirrored, skipped, removed: furniture.length - kept.length };
};

/** «Отражено предметов: 3, пропущено: 1 — …», for the planner's notice. */
export const symmetryNotice = ({ mirrored, skipped, removed }: SymmetryResult): string => {
    if (!mirrored && !skipped)
        return "На выбранной стороне нет мебели — отражать нечего. Выберите другую сторону.";
    const parts = [
        mirrored ? `Отражено предметов: ${mirrored}.` : "Ни один предмет не поместился зеркально.",
        removed ? `Убрано с другой стороны: ${removed}.` : "",
        skipped
            ? `Пропущено: ${skipped} — они задели бы стену, дверь, радиатор, другую мебель или вышли бы за комнату.`
            : "",
        "Вернуть как было — кнопкой «Отменить».",
    ];
    return parts.filter(Boolean).join(" ");
};
