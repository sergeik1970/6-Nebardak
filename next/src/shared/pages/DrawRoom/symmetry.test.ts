import { describe, expect, it } from "vitest";
import type { Rotation } from "@/shared/lib/furniture-planner";
import { furnitureGeometry, type DrawFurniture, type FurnitureRoom } from "./furniture";
import {
    mirrorPiece,
    roomSymmetryAxis,
    sideOfAxis,
    symmetrizeRoom,
    symmetryAxisLine,
    symmetryNotice,
    type SymmetryAxis,
} from "./symmetry";

const room: FurnitureRoom = {
    name: "Гостиная",
    kind: "living",
    rects: [{ left: 0, top: 0, right: 4000, bottom: 3000 }],
};

const sofa = (overrides: Partial<DrawFurniture> = {}): DrawFurniture => ({
    id: "sofa",
    definitionId: "sofa-four-left",
    x: 200,
    y: 300,
    width: 2200,
    depth: 1500,
    rotation: 0,
    ...overrides,
});

/** The piece's body in plan coordinates, as sorted rectangles. */
const bodyRects = (item: DrawFurniture) =>
    furnitureGeometry(item)
        .bodyRects.map((rect) => ({
            left: Math.round(rect.x + item.x),
            top: Math.round(rect.y + item.y),
            right: Math.round(rect.x + item.x + rect.width),
            bottom: Math.round(rect.y + item.y + rect.depth),
        }))
        .sort((a, b) => a.left - b.left || a.top - b.top);

const reflect = (item: DrawFurniture, axis: SymmetryAxis) =>
    bodyRects(item)
        .map((rect) =>
            axis.orientation === "vertical"
                ? { ...rect, left: 2 * axis.at - rect.right, right: 2 * axis.at - rect.left }
                : { ...rect, top: 2 * axis.at - rect.bottom, bottom: 2 * axis.at - rect.top },
        )
        .sort((a, b) => a.left - b.left || a.top - b.top);

describe("mirrorPiece", () => {
    const rotations: Rotation[] = [0, 90, 180, 270];
    it.each(
        rotations.flatMap((rotation) =>
            [false, true].flatMap((mirrored) =>
                (["vertical", "horizontal"] as const).map((orientation) => ({
                    rotation,
                    mirrored,
                    orientation,
                })),
            ),
        ),
    )(
        "reflects an L-shaped sofa exactly: rotation $rotation, mirrored $mirrored, $orientation axis",
        ({ rotation, mirrored, orientation }) => {
            const axis: SymmetryAxis = {
                orientation,
                at: orientation === "vertical" ? 2000 : 1500,
            };
            const original = sofa({ rotation, mirrored });
            const copy = mirrorPiece(original, axis, "copy");
            expect(bodyRects(copy)).toEqual(reflect(original, axis));
            expect(copy.mirrored).toBe(!mirrored);
            expect(copy.id).toBe("copy");
        },
    );

    it("turns pieces the way a mirror does", () => {
        const vertical: SymmetryAxis = { orientation: "vertical", at: 2000 };
        const horizontal: SymmetryAxis = { orientation: "horizontal", at: 1500 };
        expect(mirrorPiece(sofa({ rotation: 90 }), vertical, "a").rotation).toBe(270);
        expect(mirrorPiece(sofa({ rotation: 0 }), vertical, "a").rotation).toBe(0);
        expect(mirrorPiece(sofa({ rotation: 0 }), horizontal, "a").rotation).toBe(180);
        expect(mirrorPiece(sofa({ rotation: 90 }), horizontal, "a").rotation).toBe(90);
    });

    it("never copies a pin", () => {
        const copy = mirrorPiece(
            sofa({ locked: true }),
            { orientation: "vertical", at: 2000 },
            "a",
        );
        expect(copy.locked).toBe(false);
    });
});

describe("room axes", () => {
    it("runs through the middle of the room's clear cells", () => {
        expect(roomSymmetryAxis(room, "vertical")).toEqual({ orientation: "vertical", at: 2000 });
        expect(roomSymmetryAxis(room, "horizontal")).toEqual({
            orientation: "horizontal",
            at: 1500,
        });
        expect(roomSymmetryAxis({ ...room, rects: [] }, "vertical")).toBeNull();
        expect(symmetryAxisLine(room, { orientation: "vertical", at: 2000 })).toEqual({
            x1: 2000,
            y1: 0,
            x2: 2000,
            y2: 3000,
        });
    });

    it("tells which side a piece stands on, by its centre", () => {
        const axis: SymmetryAxis = { orientation: "vertical", at: 2000 };
        const chair = (x: number): DrawFurniture => ({
            id: `chair-${x}`,
            definitionId: "armchair",
            x,
            y: 0,
            width: 800,
            depth: 800,
            rotation: 0,
        });
        expect(sideOfAxis(chair(100), axis)).toBe("start");
        expect(sideOfAxis(chair(3000), axis)).toBe("end");
        expect(sideOfAxis(chair(1600), axis)).toBe("on-axis");
    });
});

describe("symmetrizeRoom", () => {
    const axis: SymmetryAxis = { orientation: "vertical", at: 2000 };
    const chair = (id: string, x: number, y = 100, locked = false): DrawFurniture => ({
        id,
        definitionId: "armchair",
        x,
        y,
        width: 800,
        depth: 800,
        rotation: 0,
        ...(locked ? { locked } : {}),
    });
    const overlaps = (a: DrawFurniture, b: DrawFurniture) =>
        bodyRects(a).some((first) =>
            bodyRects(b).some(
                (second) =>
                    first.left < second.right &&
                    first.right > second.left &&
                    first.top < second.bottom &&
                    first.bottom > second.top,
            ),
        );
    const fitsAmongOthers = (piece: DrawFurniture, all: DrawFurniture[]) =>
        all.every((other) => other.id === piece.id || !overlaps(piece, other));

    it("copies the left half onto the right, replacing what stood there", () => {
        const result = symmetrizeRoom({
            furniture: [chair("left", 100), chair("right", 2600, 1500)],
            room,
            axis,
            source: "start",
            fits: fitsAmongOthers,
            makeId: (original) => `${original.id}-mirror`,
        });
        expect(result.mirrored).toBe(1);
        expect(result.skipped).toBe(0);
        expect(result.removed).toBe(1);
        expect(result.furniture.map((item) => item.id)).toEqual(["left", "left-mirror"]);
        expect(result.furniture[1]).toMatchObject({ x: 3100, y: 100 });
    });

    it("keeps pinned pieces on the other side and skips the copies they block", () => {
        const result = symmetrizeRoom({
            furniture: [chair("left", 100), chair("pinned", 3100, 100, true)],
            room,
            axis,
            source: "start",
            fits: fitsAmongOthers,
            makeId: (original) => `${original.id}-mirror`,
        });
        expect(result.mirrored).toBe(0);
        expect(result.skipped).toBe(1);
        expect(result.removed).toBe(0);
        expect(result.furniture.map((item) => item.id)).toEqual(["left", "pinned"]);
    });

    it.each([false, true])(
        "keeps the existing half when no copy lands (has source: %s)",
        (hasSource) => {
            const furniture = [chair("right", 2600)];
            if (hasSource) furniture.push(chair("left", 100));
            const result = symmetrizeRoom({
                furniture,
                room,
                axis,
                source: "start",
                fits: () => false,
                makeId: (original) => `${original.id}-mirror`,
            });
            expect(result).toEqual({
                furniture,
                mirrored: 0,
                skipped: Number(hasSource),
                removed: 0,
            });
        },
    );

    it("leaves pieces on the axis and in other rooms alone", () => {
        const elsewhere = chair("kitchen", 6000);
        const result = symmetrizeRoom({
            furniture: [chair("centre", 1600), elsewhere],
            room,
            axis,
            source: "end",
            fits: () => true,
            makeId: (original) => `${original.id}-mirror`,
        });
        expect(result).toMatchObject({ mirrored: 0, skipped: 0, removed: 0 });
        expect(result.furniture).toEqual([chair("centre", 1600), elsewhere]);
    });

    it("skips a copy that would leave an L-shaped room", () => {
        // The lower right corner is not part of the room.
        const lShaped: FurnitureRoom = {
            ...room,
            rects: [
                { left: 0, top: 0, right: 4000, bottom: 1500 },
                { left: 0, top: 1500, right: 2000, bottom: 3000 },
            ],
        };
        const result = symmetrizeRoom({
            furniture: [chair("low", 200, 2000)],
            room: lShaped,
            axis,
            source: "start",
            fits: () => true,
            makeId: (original) => `${original.id}-mirror`,
        });
        expect(result).toMatchObject({ mirrored: 0, skipped: 1 });
    });

    it("says what happened, and how many were skipped", () => {
        expect(symmetryNotice({ furniture: [], mirrored: 3, skipped: 1, removed: 2 })).toBe(
            "Отражено предметов: 3. Убрано с другой стороны: 2. Пропущено: 1 — они задели бы стену, дверь, радиатор, другую мебель или вышли бы за комнату. Вернуть как было — кнопкой «Отменить».",
        );
        expect(symmetryNotice({ furniture: [], mirrored: 0, skipped: 0, removed: 0 })).toMatch(
            /нечего/,
        );
    });
});
