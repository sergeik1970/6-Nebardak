import { describe, expect, it } from "vitest";
import type { Room } from "@/shared/lib/furniture-planner";
import { deriveDrawWallGraphRoom } from "@/shared/lib/furniture-planner/draw-room-wall-graph";
import {
    getRadiatorSpanUnderWindow,
    isRadiatorUnderWindow,
    RADIATOR_DEFAULT_DEPTH_MM,
    RADIATOR_DEFAULT_WIDTH_MM,
    validateRoomGeometry,
} from "@/shared/lib/furniture-planner/geometry";
import {
    createLRoomGeometry,
    getRoomBoundarySegments,
} from "@/shared/lib/furniture-planner/room-geometry";
import { parseDrawingProject, serializeDrawingProject } from "./project-file";
import { createRectTemplateRoom, roomToDrawingScene } from "./room-template";

const door = {
    id: "door-main",
    wall: "bottom" as const,
    offset: 500,
    width: 900,
    clearanceDepth: 900,
    hinge: "start" as const,
};

describe("room template", () => {
    it.each([undefined, 50, 100] as const)(
        "builds four walls that derive the requested clear room (wall %p)",
        (wallThickness) => {
            const scene = roomToDrawingScene(createRectTemplateRoom(3600, 4200, wallThickness));
            expect(scene?.segments).toHaveLength(4);
            // The starter entrance door and window come along.
            expect(scene?.doors.map((door) => door.id)).toEqual(["door-main"]);
            expect(scene?.windows.map((window) => window.id)).toEqual(["window-main"]);
            const derived = deriveDrawWallGraphRoom(scene!.segments, scene!.wallThickness ?? 50);
            expect(derived?.room).toMatchObject({
                width: 3600,
                depth: 4200,
                geometry: { kind: "rect" },
            });
            // The editor accepts it as a regular drawing file.
            expect(parseDrawingProject(serializeDrawingProject(scene!)).segments).toHaveLength(4);
        },
    );

    it.each([
        [2400, 3000, 50],
        [3600, 4200, 50],
        [10_000, 6000, 10],
    ] as const)(
        "puts a radiator under the starter window as the «Окно» tool would (%p × %p mm)",
        (width, depth, snapMm) => {
            const room = createRectTemplateRoom(width, depth, undefined, snapMm);
            const [window] = room.windows;
            expect(room.radiators).toHaveLength(1);
            const [radiator] = room.radiators!;
            // The same helper as every other window's radiator, so the same span.
            expect(radiator).toMatchObject({
                wall: window.wall,
                ...getRadiatorSpanUnderWindow(window, RADIATOR_DEFAULT_WIDTH_MM, snapMm),
                depth: RADIATOR_DEFAULT_DEPTH_MM,
            });
            expect(radiator.offset % snapMm).toBe(0);
            expect(isRadiatorUnderWindow(radiator, window)).toBe(true);
            expect(validateRoomGeometry(room)).toBeNull();
            // It reaches the drawing under its window.
            const scene = roomToDrawingScene(room)!;
            expect(scene.radiators).toHaveLength(1);
            expect(isRadiatorUnderWindow(scene.radiators![0], scene.windows[0])).toBe(true);
        },
    );

    it("keeps a rectangular room's openings where they were", () => {
        const room: Room = {
            width: 6000,
            depth: 4500,
            wallThickness: 100,
            doors: [{ ...door, drawingHostId: "old-wall" }],
            windows: [{ id: "window-1", wall: "top", offset: 1200, width: 1500 } as never],
            radiators: [],
        };
        const scene = roomToDrawingScene(room)!;
        expect(scene.wallThickness).toBe(100);
        expect(scene.doors).toEqual([door]);
        expect(scene.windows).toHaveLength(1);
    });

    it("re-links an L-shaped room's openings to the editor's segments", () => {
        const geometry = createLRoomGeometry(5000, 4000, "left");
        const room: Room = {
            width: 5000,
            depth: 4000,
            geometry,
            doors: [],
            windows: [],
            radiators: [],
        };
        const source = getRoomBoundarySegments(room).find(
            (segment) => segment.orientation === "horizontal" && segment.start.y === 4000,
        )!;
        const withDoor: Room = {
            ...room,
            doors: [{ ...door, wall: source.wall, segmentId: source.id }],
        };

        const scene = roomToDrawingScene(withDoor)!;
        const derived = deriveDrawWallGraphRoom(scene.segments, 50)!;
        expect(derived.room.geometry).toMatchObject({ kind: "orthogonal" });
        expect(derived.room.width).toBe(5000);

        const [moved] = scene.doors;
        const target = getRoomBoundarySegments(derived.room).find(
            (segment) => segment.id === moved.segmentId,
        )!;
        expect(target).toBeDefined();
        // The same physical stretch of wall, measured from whichever end it starts.
        const startOnSource =
            source.start.x + Math.sign(source.end.x - source.start.x) * door.offset;
        const startOnTarget =
            target.start.x + Math.sign(target.end.x - target.start.x) * moved.offset;
        const span = (start: number, sign: number) =>
            [start, start + sign * door.width].sort((a, b) => a - b);
        expect(span(startOnTarget, Math.sign(target.end.x - target.start.x))).toEqual(
            span(startOnSource, Math.sign(source.end.x - source.start.x)),
        );
    });
});

describe("an older project's room on the drawing", () => {
    it("carries the saved layout's pieces and the radiators onto the walls", () => {
        const room: Room = {
            ...createRectTemplateRoom(4000, 3600, undefined),
            radiators: [
                {
                    id: "radiator-1",
                    wall: "top",
                    offset: 1000,
                    width: 800,
                    depth: 100,
                    clearanceDepth: 300,
                },
            ],
        };
        const scene = roomToDrawingScene(room, [
            { instanceId: "bed-1", definitionId: "double-bed", x: 200, y: 300, rotation: 0 },
        ]);
        expect(scene?.radiators).toHaveLength(1);
        expect(scene?.furniture).toHaveLength(1);
        const derived = deriveDrawWallGraphRoom(scene!.segments, scene!.wallThickness ?? 50);
        // The piece keeps its place inside the room's clear corner.
        expect(scene!.furniture![0].x - derived!.origin.x).toBe(200);
        expect(scene!.furniture![0].y - derived!.origin.y).toBe(300);
    });
});
