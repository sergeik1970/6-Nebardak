import { describe, expect, it } from "vitest";
import {
    chainPieceEdit,
    contourSideResize,
    dimensionEditLabel,
    dimensionEditorPlacement,
    dimensionMeasureNames,
    dimensionWallSide,
    freeRunEnd,
    furnitureMovedToWallGap,
    furnitureSizeField,
    offsetShiftOnSegment,
    parseDimensionInput,
    resizedRunPoint,
    shownDimensionValue,
    type DimensionMeasure,
} from "./dimension-edit";

describe("typed dimensions", () => {
    it("reads millimetres the way people type them", () => {
        expect(parseDimensionInput("3600")).toBe(3600);
        expect(parseDimensionInput(" 3 600 ")).toBe(3600);
        expect(parseDimensionInput("1200,6")).toBe(1201);
        expect(parseDimensionInput("0")).toBeNull();
        // A gap to a wall may close: the piece then stands flush.
        expect(parseDimensionInput("0", 0)).toBe(0);
        expect(parseDimensionInput("-50")).toBeNull();
        expect(parseDimensionInput("3,6 м")).toBeNull();
        expect(parseDimensionInput("")).toBeNull();
    });

    it("names the label and reads its value", () => {
        expect(dimensionEditLabel(3600, "длину стены")).toBe("Изменить длину стены: 3600 мм");
        expect(dimensionEditLabel(450, "расстояние до стены слева")).toBe(
            "Изменить расстояние до стены слева: 450 мм",
        );
        expect(shownDimensionValue("4200")).toBe(4200);
        expect(shownDimensionValue("")).toBeNull();
    });
});

describe("dimension names", () => {
    const name = (measure: DimensionMeasure, value: number) =>
        dimensionEditLabel(value, dimensionMeasureNames(measure).action);

    it("says what each label measures", () => {
        expect(name({ type: "wall" }, 3600)).toBe("Изменить длину стены: 3600 мм");
        expect(name({ type: "opening-width", opening: "window" }, 1800)).toBe(
            "Изменить ширину окна: 1800 мм",
        );
        expect(name({ type: "opening-gap", from: "corner", to: "door" }, 600)).toBe(
            "Изменить расстояние от угла до двери: 600 мм",
        );
        expect(name({ type: "opening-gap", from: "window", to: "corner" }, 1100)).toBe(
            "Изменить расстояние от окна до угла: 1100 мм",
        );
        expect(name({ type: "opening-gap", from: "door", to: "door" }, 400)).toBe(
            "Изменить расстояние между дверями: 400 мм",
        );
        expect(name({ type: "inner-wall" }, 2000)).toBe("Изменить длину внутренней стены: 2000 мм");
        expect(name({ type: "furniture-size", field: "depth" }, 900)).toBe(
            "Изменить глубину предмета: 900 мм",
        );
    });

    it("tells equal values on different walls and faces apart", () => {
        // A 6 × 4,6 m room shows 4600 on both side walls inside and in a door chain.
        const names = [
            name({ type: "wall", side: "right", face: "inner" }, 4600),
            name({ type: "wall", side: "left", face: "inner" }, 4600),
            name(
                { type: "opening-gap", from: "door", to: "corner", side: "bottom", face: "inner" },
                4600,
            ),
        ];
        expect(names).toEqual([
            "Изменить длину правой стены внутри: 4600 мм",
            "Изменить длину левой стены внутри: 4600 мм",
            "Изменить расстояние от двери до угла на нижней стене внутри: 4600 мм",
        ]);
        expect(new Set(names).size).toBe(3);
        expect(name({ type: "opening-width", opening: "window", side: "top" }, 1800)).not.toBe(
            name({ type: "opening-width", opening: "window", side: "left" }, 1800),
        );
    });

    it("heads the field with the same words", () => {
        expect(dimensionMeasureNames({ type: "wall", side: "top", face: "outer" }).field).toBe(
            "Длина верхней стены снаружи, мм",
        );
        expect(
            dimensionMeasureNames({ type: "opening-gap", from: "corner", to: "window" }).field,
        ).toBe("Расстояние от угла до окна, мм");
    });

    it("reads the wall's side from where the dimension line stands off its face", () => {
        const face = { x: 1000, y: 2000 };
        // Outside: the line stands away from the room, above the top wall.
        expect(
            dimensionWallSide({
                kind: "outer",
                extensionStart: face,
                dimensionStart: { x: 1000, y: 1700 },
            }),
        ).toBe("top");
        // Inside: the line stands into the room, below the top wall's face.
        expect(
            dimensionWallSide({
                kind: "inner",
                extensionStart: face,
                dimensionStart: { x: 1000, y: 2080 },
            }),
        ).toBe("top");
        expect(
            dimensionWallSide({
                kind: "inner",
                extensionStart: face,
                dimensionStart: { x: 920, y: 2000 },
            }),
        ).toBe("right");
        expect(
            dimensionWallSide({
                kind: "outer",
                extensionStart: face,
                dimensionStart: { x: 700, y: 2000 },
            }),
        ).toBe("left");
        expect(
            dimensionWallSide({ kind: "outer", extensionStart: face, dimensionStart: face }),
        ).toBeNull();
    });
});

describe("the inline field over the canvas", () => {
    // How far the note reaches either side of the canvas: 8 px margins.
    const noteSpan = (
        anchor: { x: number; y: number },
        canvas: { width: number; height: number },
    ) => {
        const placed = dimensionEditorPlacement(anchor, canvas);
        const centre = placed.left + placed.noteShift;
        return {
            ...placed,
            from: centre - placed.noteWidth / 2,
            to: centre + placed.noteWidth / 2,
        };
    };

    it("keeps the note inside a phone's canvas at either edge", () => {
        const phone = { width: 390, height: 600 };
        for (const x of [-64, 0, 20, 195, 370, 454]) {
            const span = noteSpan({ x, y: 300 }, phone);
            expect(span.from).toBeGreaterThanOrEqual(8);
            expect(span.to).toBeLessThanOrEqual(phone.width - 8);
            expect(span.noteWidth).toBe(280);
        }
        // The field itself stays where it was: only the note slides.
        expect(dimensionEditorPlacement({ x: -64, y: 300 }, phone).left).toBe(70);
    });

    it("narrows the note on a canvas narrower than the note", () => {
        const span = noteSpan({ x: 10, y: 100 }, { width: 240, height: 400 });
        expect(span.noteWidth).toBe(224);
        expect(span.from).toBe(8);
        expect(span.to).toBe(232);
    });

    it("leaves a note in the middle of a wide canvas centred under the field", () => {
        const placed = dimensionEditorPlacement({ x: 700, y: 300 }, { width: 1400, height: 800 });
        expect(placed).toMatchObject({ left: 700, top: 300, noteShift: 0, noteAbove: false });
    });

    it("puts the note above a field near the bottom", () => {
        expect(
            dimensionEditorPlacement({ x: 300, y: 580 }, { width: 800, height: 600 }).noteAbove,
        ).toBe(true);
        expect(
            dimensionEditorPlacement({ x: 300, y: 300 }, { width: 800, height: 600 }).noteAbove,
        ).toBe(false);
    });
});

describe("wall runs", () => {
    const run = { start: { x: 1000, y: 2000 }, end: { x: 5000, y: 2000 } };

    it("moves a free end, the high one first", () => {
        expect(freeRunEnd(run, [])).toBe("end");
        expect(freeRunEnd(run, [{ x: 5000, y: 2000 }])).toBe("start");
        expect(
            freeRunEnd(run, [
                { x: 5000, y: 2000 },
                { x: 1000, y: 2000 },
            ]),
        ).toBe("end");
    });

    it("changes the run by the difference to the shown face length", () => {
        // An outer length of 4100 (4000 on the axis plus the wall) typed as 4600.
        expect(resizedRunPoint(run, "end", 4100, 4600)).toEqual({ x: 5500, y: 2000 });
        expect(resizedRunPoint(run, "start", 4100, 4600)).toEqual({ x: 500, y: 2000 });
        const vertical = { start: { x: 0, y: 0 }, end: { x: 0, y: 3000 } };
        expect(resizedRunPoint(vertical, "end", 2900, 2500)).toEqual({ x: 0, y: 2600 });
    });
});

describe("closed room sides", () => {
    // Clockwise on screen: top, right, bottom, left.
    const contour = [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 3000 },
        { x: 0, y: 3000 },
    ];

    it("moves the wall at the far end of the side", () => {
        expect(contourSideResize(contour, 0, 3900, 4400)).toEqual({
            movingEdgeIndex: 1,
            point: { x: 4500, y: 0 },
        });
        // The bottom side runs right to left: its far end is the left wall.
        expect(contourSideResize(contour, 2, 4100, 3600)).toEqual({
            movingEdgeIndex: 3,
            point: { x: 500, y: 3000 },
        });
        // The left side runs upwards: the top wall moves.
        expect(contourSideResize(contour, 3, 2900, 3100)).toEqual({
            movingEdgeIndex: 0,
            point: { x: 0, y: -200 },
        });
    });

    it("refuses a side that is not there", () => {
        expect(contourSideResize(contour, 7, 100, 200)).toBeNull();
        expect(contourSideResize(contour.slice(0, 3), 0, 100, 200)).toBeNull();
    });
});

describe("door and window chains", () => {
    const window = { kind: "window" as const, id: "window-1" };

    it("edits the opening's own piece as its width", () => {
        expect(
            chainPieceEdit({ ...window, jamb: "low" }, { ...window, jamb: "high" }, 1200, 1500),
        ).toEqual({ type: "width", kind: "window", id: "window-1", width: 1500 });
    });

    it("moves the opening after a gap, keeping the gap's start", () => {
        expect(chainPieceEdit(null, { ...window, jamb: "low" }, 1400, 1000)).toEqual({
            type: "shift",
            kind: "window",
            id: "window-1",
            shift: -400,
        });
    });

    it("moves the opening back from the far wall for the last gap", () => {
        expect(chainPieceEdit({ ...window, jamb: "high" }, null, 1400, 1000)).toEqual({
            type: "shift",
            kind: "window",
            id: "window-1",
            shift: 400,
        });
    });

    it("moves the later opening for a gap between two", () => {
        const door = { kind: "door" as const, id: "door-1" };
        expect(
            chainPieceEdit({ ...door, jamb: "high" }, { ...window, jamb: "low" }, 600, 800),
        ).toEqual({ type: "shift", kind: "window", id: "window-1", shift: 200 });
    });

    it("names no opening for a gap between two wall faces", () => {
        expect(chainPieceEdit(null, null, 4000, 4200)).toBeNull();
    });

    it("turns a shift along the chain into an offset change on the segment", () => {
        expect(offsetShiftOnSegment({ start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }, 300)).toBe(
            300,
        );
        expect(offsetShiftOnSegment({ start: { x: 0, y: 3000 }, end: { x: 0, y: 0 } }, 300)).toBe(
            -300,
        );
    });
});

describe("furniture labels", () => {
    it("swaps width and depth for a piece turned a quarter", () => {
        expect(furnitureSizeField(0, "width")).toBe("width");
        expect(furnitureSizeField(180, "depth")).toBe("depth");
        expect(furnitureSizeField(90, "width")).toBe("depth");
        expect(furnitureSizeField(270, "depth")).toBe("width");
    });

    it("moves a piece to the typed gap from a wall", () => {
        const item = { x: 1000, y: 2000 };
        expect(
            furnitureMovedToWallGap(item, { axis: "x", direction: 1, distance: 950 }, 600),
        ).toEqual({ x: 650, y: 2000 });
        expect(
            furnitureMovedToWallGap(item, { axis: "y", direction: -1, distance: 300 }, 500),
        ).toEqual({ x: 1000, y: 1800 });
    });
});
