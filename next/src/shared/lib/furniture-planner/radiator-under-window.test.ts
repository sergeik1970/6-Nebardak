import { describe, expect, it } from "vitest";

import {
    followWindowRadiators,
    getRadiatorSpanUnderWindow,
    isRadiatorUnderWindow,
    planRadiatorUnderWindow,
    RADIATOR_DEFAULT_DEPTH_MM,
    RADIATOR_MIN_WIDTH_MM,
    validateRoomGeometry,
} from "./geometry";
import type { RadiatorObstacle, Room, WindowOpening } from "./types";

const window: WindowOpening = {
    id: "window-1",
    wall: "top",
    segmentId: "rect-top",
    offset: 1000,
    width: 1200,
};
const radiator = (patch: Partial<RadiatorObstacle> = {}): RadiatorObstacle => ({
    id: "radiator-1",
    wall: "top",
    segmentId: "rect-top",
    offset: 1175,
    width: 850,
    depth: 80,
    clearanceDepth: 300,
    ...patch,
});

describe("radiator under a window", () => {
    it("centres the standard 850 mm radiator under a wide window", () => {
        expect(getRadiatorSpanUnderWindow(window, 850)).toEqual({ offset: 1175, width: 850 });
    });

    it("keeps a snapped radiator inside the aperture", () => {
        const span = getRadiatorSpanUnderWindow({ offset: 1000, width: 1210 }, 850, 10);
        expect(span).toEqual({ offset: 1180, width: 850 });
        expect(span!.offset + span!.width).toBeLessThanOrEqual(2210);
    });

    it("takes the window's width under a narrow window and none under a too narrow one", () => {
        expect(getRadiatorSpanUnderWindow({ offset: 500, width: 600 }, 850)).toEqual({
            offset: 500,
            width: 600,
        });
        expect(
            getRadiatorSpanUnderWindow({ offset: 500, width: RADIATOR_MIN_WIDTH_MM - 10 }, 850),
        ).toBeNull();
    });

    it("counts only a radiator wholly under the aperture on the same wall", () => {
        expect(isRadiatorUnderWindow(radiator(), window)).toBe(true);
        expect(isRadiatorUnderWindow(radiator({ offset: 900 }), window)).toBe(false);
        expect(isRadiatorUnderWindow(radiator({ offset: 1400 }), window)).toBe(false);
        expect(
            isRadiatorUnderWindow(radiator({ wall: "bottom", segmentId: "rect-bottom" }), window),
        ).toBe(false);
    });

    it("reads a starter window that names only its wall as standing on that wall's segment", () => {
        // The rectangle template's window says «top»; a radiator put by the
        // «Радиатор» tool says `rect-top`. They are on one wall.
        const starter: WindowOpening = {
            id: "window-main",
            wall: "top",
            offset: 1000,
            width: 1200,
        };
        expect(isRadiatorUnderWindow(radiator(), starter)).toBe(true);
        expect(isRadiatorUnderWindow(radiator({ segmentId: undefined }), window)).toBe(true);
        const room: Room = { width: 4000, depth: 3000, doors: [], windows: [starter] };
        expect(validateRoomGeometry({ ...room, radiators: [radiator()] })).toBeNull();
        // Beside the aperture it is the window's own buffer rule that refuses
        // it, not the rule for a neighbouring wall's corner.
        expect(validateRoomGeometry({ ...room, radiators: [radiator({ offset: 700 })] })).toMatch(
            /под самим окном/,
        );
        expect(followWindowRadiators([radiator()], starter, { ...starter, offset: 1500 })).toEqual([
            expect.objectContaining({ offset: 1675 }),
        ]);
    });

    it("ignores which wall of the room a radiator and its window name as host", () => {
        // Two drawn rectangles joined into one room: the window keeps the host
        // of the building it was put in, a radiator added later gets the
        // joined room's first wall.
        const hosted: WindowOpening = { ...window, drawingHostId: "wall-5" };
        const added = radiator({ drawingHostId: "wall-1" });
        expect(isRadiatorUnderWindow(added, hosted)).toBe(true);
        const room: Room = { width: 4000, depth: 3000, doors: [], windows: [hosted] };
        expect(validateRoomGeometry({ ...room, radiators: [added] })).toBeNull();

        // Across a drawing's scene the buildings are told apart by the walls
        // they are made of, not by the wall each item names.
        const buildingOf = (host: string | undefined) =>
            host && ["wall-1", "wall-5"].includes(host) ? "joined" : host;
        expect(isRadiatorUnderWindow(added, hosted, buildingOf)).toBe(true);
        const elsewhere = radiator({ id: "radiator-2", drawingHostId: "wall-9" });
        expect(isRadiatorUnderWindow(elsewhere, hosted, buildingOf)).toBe(false);
        const moved = followWindowRadiators(
            [added, elsewhere],
            hosted,
            { ...hosted, offset: 1500 },
            buildingOf,
        );
        expect(moved[0].offset).toBe(1675);
        expect(moved[1]).toBe(elsewhere);
    });

    it("lets the standard radiator stand under a window in a valid room", () => {
        const room: Room = {
            width: 4000,
            depth: 3000,
            doors: [
                {
                    id: "door-1",
                    wall: "bottom",
                    offset: 500,
                    width: 900,
                    clearanceDepth: 900,
                    hinge: "start",
                },
            ],
            windows: [window],
            radiators: [radiator()],
        };
        expect(validateRoomGeometry(room)).toBeNull();
        expect(validateRoomGeometry({ ...room, radiators: [radiator({ offset: 700 })] })).toMatch(
            /под самим окном/,
        );
    });
});

describe("the radiator a window gets", () => {
    const room: Room = { width: 4000, depth: 3000, doors: [], windows: [window], radiators: [] };

    it("is 850 × 80 mm, centred and on the window's wall and building", () => {
        const hosted: WindowOpening = { ...window, drawingHostId: "wall-5" };
        const planned = planRadiatorUnderWindow(hosted, { ...room, windows: [hosted] }, [], 50);
        expect(planned).toEqual({
            radiator: {
                id: "radiator-1",
                drawingHostId: "wall-5",
                wall: "top",
                segmentId: "rect-top",
                offset: 1200,
                width: 850,
                depth: RADIATOR_DEFAULT_DEPTH_MM,
                clearanceDepth: 300,
            },
        });
    });

    it("narrows to a window narrower than the panel instead of sticking out", () => {
        // The «Привязки» magnet goes through here too: a 700 mm window gets a
        // 700 mm radiator, which the room accepts.
        const narrow: WindowOpening = { ...window, offset: 2650, width: 700 };
        const planned = planRadiatorUnderWindow(narrow, { ...room, windows: [narrow] }, [], 50);
        expect(planned).toMatchObject({ radiator: { offset: 2650, width: 700 } });
        const tooNarrow: WindowOpening = { ...window, width: RADIATOR_MIN_WIDTH_MM - 50 };
        expect(
            planRadiatorUnderWindow(tooNarrow, { ...room, windows: [tooNarrow] }, [], 50),
        ).toEqual({ problem: expect.stringContaining("300 мм") });
    });

    it("is refused where a radiator already stands and numbered after the scene's", () => {
        const standing = radiator({ id: "radiator-4" });
        expect(
            planRadiatorUnderWindow(window, { ...room, radiators: [standing] }, [standing], 50),
        ).toEqual({ problem: expect.stringContaining("Радиаторы") });
        const planned = planRadiatorUnderWindow(window, room, [standing], 50);
        expect(planned).toMatchObject({ radiator: { id: "radiator-5" } });
    });
});

describe("radiators follow their window", () => {
    it("slides along with the window", () => {
        const moved = followWindowRadiators([radiator()], window, { ...window, offset: 1500 });
        expect(moved[0]).toMatchObject({ offset: 1675, width: 850 });
    });

    it("narrows with a window that gets narrower than it and stays centred", () => {
        const moved = followWindowRadiators([radiator()], window, { ...window, width: 600 });
        expect(moved[0]).toMatchObject({ offset: 1000, width: 600 });
        const wider = followWindowRadiators([radiator()], window, { ...window, width: 1600 });
        expect(wider[0]).toMatchObject({ offset: 1375, width: 850 });
    });

    it("leaves every other radiator where it stands", () => {
        const elsewhere = radiator({ id: "radiator-2", offset: 2600 });
        const result = followWindowRadiators([radiator(), elsewhere], window, {
            ...window,
            offset: 1200,
        });
        expect(result[1]).toBe(elsewhere);
        expect(result[0].offset).toBe(1375);
    });
});
