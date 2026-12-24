import {
    DRAW_ROOM_CONSTRUCTION_SNAP_MM,
    DRAW_ROOM_CONSTRUCTION_WALL_THICKNESS_MM,
} from "@/shared/lib/furniture-planner/draw-room-grid";
import { deriveDrawWallGraphRoom } from "@/shared/lib/furniture-planner/draw-room-wall-graph";
import { materializeRoomRegionsState } from "@/shared/lib/furniture-planner/room-regions";
import type { DrawingProjectScene } from "./project-file";
import { createRectTemplateRoom, roomToDrawingScene } from "./room-template";
import sampleRoomJson from "./sample-room.json";

/** Clear inside size of the free sample room, in millimetres. */
export const SAMPLE_ROOM_SIZE = { width: 4200, depth: 3600 } as const;

/**
 * Builds the free sample room: a living room with the template's entrance
 * door, window and radiator, drawn with constructive 100 mm walls. The result
 * is committed as sample-room.json (here and, byte for byte, in
 * nest/src/payments) so the server can recognise it; regenerate both with
 * `SAMPLE_ROOM=update npx vitest run src/shared/pages/DrawRoom/sample-room.test.ts`.
 */
export const buildSampleRoomScene = (): DrawingProjectScene => {
    const scene = roomToDrawingScene(
        createRectTemplateRoom(
            SAMPLE_ROOM_SIZE.width,
            SAMPLE_ROOM_SIZE.depth,
            DRAW_ROOM_CONSTRUCTION_WALL_THICKNESS_MM,
            DRAW_ROOM_CONSTRUCTION_SNAP_MM,
        ),
    );
    if (!scene) throw new Error("The sample room template no longer builds.");
    const thickness = scene.wallThickness ?? DRAW_ROOM_CONSTRUCTION_WALL_THICKNESS_MM;
    const derived = deriveDrawWallGraphRoom(scene.segments, thickness);
    if (!derived) throw new Error("The sample room walls no longer close.");
    // Stored as the editor keeps an opened drawing: openings bound to the
    // building's first wall and region names prefixed with it, so opening the
    // sample changes nothing and the saved copy still matches this file.
    const building = scene.segments[0].id;
    const bind = <T extends object>(item: T): T => ({ ...item, drawingHostId: building });
    // The single region is named as a living room, so «Обставить» knows what
    // furniture it needs without asking.
    const { items } = materializeRoomRegionsState({
        ...derived.room,
        partitions: [],
        doors: scene.doors,
        windows: scene.windows,
    });
    return {
        ...scene,
        doors: scene.doors.map(bind),
        windows: scene.windows.map(bind),
        radiators: (scene.radiators ?? []).map(bind),
        wallThickness: thickness,
        regions: {
            version: 1,
            items: items.map((item) => ({
                signature: `building:${building}:${item.signature}`,
                name: "Гостиная",
                kind: "living" as const,
            })),
        },
    };
};

/** The committed sample room scene, as DrawRoom keeps a scene in its editor session. */
export const SAMPLE_ROOM_SCENE = sampleRoomJson as unknown as DrawingProjectScene;
