import {
    getDoorFurnitureObstacles,
    getPartitionObstacleRects,
    getRadiatorBody,
    getRadiatorServiceObstacle,
    getWindowCurtainObstacle,
    rectsIntersect,
} from "./geometry";
import {
    getRoomBoundarySegments,
    getSegmentSpanRect,
    rectInsideRoomGeometry,
} from "./room-geometry";
import type { Rect, Room, Wall } from "./types";

/** The kitchen of a kitchen-living room: a run of units and the space to work at it. */
export interface KitchenZone {
    segmentId: string;
    wall: Wall;
    /** The units: 600 mm deep along the wall. */
    run: Rect;
    /** Kept clear in front of the units. */
    passage: Rect;
}

export const KITCHEN_RUN_DEPTH_MM = 600;
export const KITCHEN_PASSAGE_DEPTH_MM = 1200;
export const KITCHEN_RUN_MIN_MM = 1800;
export const KITCHEN_RUN_MAX_MM = 3000;
/**
 * Where a straight kitchen run can stand: along a wall, clear of doors,
 * windows, radiators and partitions, with its working space inside the room.
 * Corners come first, then walls without a window.
 */
export const kitchenZoneCandidates = (room: Room, runLength?: number): KitchenZone[] => {
    if (
        runLength !== undefined &&
        (!Number.isFinite(runLength) ||
            runLength < KITCHEN_RUN_MIN_MM ||
            runLength > KITCHEN_RUN_MAX_MM)
    )
        return [];
    const obstacles = [
        ...room.doors.flatMap((door) => getDoorFurnitureObstacles(door, room)),
        ...room.windows.map((window) => getWindowCurtainObstacle(window, room)),
        ...(room.radiators ?? []).flatMap((radiator) => [
            getRadiatorBody(radiator, room),
            getRadiatorServiceObstacle(radiator, room),
        ]),
        ...getPartitionObstacleRects(room),
        ...(room.fixedFurniture?.bodies ?? []),
    ];
    const zones: { zone: KitchenZone; corner: boolean; length: number }[] = [];
    for (const segment of getRoomBoundarySegments(room)) {
        if (segment.length < KITCHEN_RUN_MIN_MM) continue;
        const length = runLength ?? Math.min(KITCHEN_RUN_MAX_MM, segment.length);
        if (length > segment.length) continue;
        const offsets = Array.from(
            new Set([
                0,
                segment.length - length,
                ...(runLength
                    ? Array.from(
                          { length: Math.floor((segment.length - length) / 100) + 1 },
                          (_, i) => i * 100,
                      )
                    : []),
                ...[1, 2, 3].map(
                    (part) => Math.round(((segment.length - length) * part) / 4 / 50) * 50,
                ),
            ]),
        );
        for (const offset of offsets) {
            const run = getSegmentSpanRect(segment, offset, length, 0, KITCHEN_RUN_DEPTH_MM);
            const passage = getSegmentSpanRect(
                segment,
                offset,
                length,
                KITCHEN_RUN_DEPTH_MM,
                KITCHEN_PASSAGE_DEPTH_MM,
            );
            if (!rectInsideRoomGeometry(run, room) || !rectInsideRoomGeometry(passage, room))
                continue;
            if (
                obstacles.some(
                    (obstacle) =>
                        rectsIntersect(obstacle, run) || rectsIntersect(obstacle, passage),
                )
            )
                continue;
            if (room.fixedFurniture?.passages.some((passage) => rectsIntersect(passage, run)))
                continue;
            zones.push({
                zone: { segmentId: segment.id, wall: segment.wall, run, passage },
                corner: offset === 0 || offset === segment.length - length,
                length: segment.length,
            });
        }
    }
    // Corners keep the rest of the room in one piece; a short wall leaves the
    // long ones for the sofa and the TV.
    return zones
        .sort(
            (first, second) =>
                Number(second.corner) - Number(first.corner) || first.length - second.length,
        )
        .map(({ zone }) => zone);
};

/** The room with its kitchen held in place: the living part is furnished around it. */
export const withKitchenZone = (room: Room, zone: KitchenZone): Room => ({
    ...room,
    fixedFurniture: {
        bodies: [...(room.fixedFurniture?.bodies ?? []), zone.run],
        passages: [...(room.fixedFurniture?.passages ?? []), zone.passage],
    },
});
