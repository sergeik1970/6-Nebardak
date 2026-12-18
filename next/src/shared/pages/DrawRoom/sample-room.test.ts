import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveDrawWallGraphRoom } from "@/shared/lib/furniture-planner/draw-room-wall-graph";
import { getDrawRoomRegions } from "@/shared/lib/furniture-planner/room-regions";
import { isRadiatorUnderWindow } from "@/shared/lib/furniture-planner/geometry";
import { parseDrawingProject, serializeDrawingProject } from "./project-file";
import { buildSampleRoomScene, SAMPLE_ROOM_SCENE, SAMPLE_ROOM_SIZE } from "./sample-room";
import { sameGeometry } from "./scene-geometry";

const CLIENT_COPY = resolve(__dirname, "sample-room.json");
// The server refuses own walls without a subscription by comparing a saved
// drawing with its copy of the sample, so both copies must stay identical.
const SERVER_COPY = resolve(__dirname, "../../../../../nest/src/payments/sample-room.json");

describe("free sample room", () => {
    if (process.env.SAMPLE_ROOM === "update") {
        it("regenerates both committed copies", () => {
            const text = `${JSON.stringify(buildSampleRoomScene(), null, 4)}\n`;
            writeFileSync(CLIENT_COPY, text);
            writeFileSync(SERVER_COPY, text);
        });
        return;
    }

    it("is exactly what the room template builds today", () => {
        expect(SAMPLE_ROOM_SCENE).toEqual(buildSampleRoomScene());
    });

    it("opens as a regular drawing and keeps its geometry", () => {
        const parsed = parseDrawingProject(serializeDrawingProject(SAMPLE_ROOM_SCENE));
        expect(parsed.segments).toHaveLength(4);
        expect(sameGeometry(parsed, SAMPLE_ROOM_SCENE)).toBe(true);
    });

    it("is a 4.2 × 3.6 m living room with a door, a window and its radiator", () => {
        const scene = SAMPLE_ROOM_SCENE;
        const derived = deriveDrawWallGraphRoom(scene.segments, scene.wallThickness);
        expect(derived?.room).toMatchObject({
            width: SAMPLE_ROOM_SIZE.width,
            depth: SAMPLE_ROOM_SIZE.depth,
        });
        expect(scene.doors).toHaveLength(1);
        expect(scene.windows).toHaveLength(1);
        expect(scene.radiators).toHaveLength(1);
        expect(isRadiatorUnderWindow(scene.radiators![0], scene.windows[0])).toBe(true);
        expect(scene.furniture ?? []).toEqual([]);

        // The one region carries a room kind, so furnishing needs no question,
        // and its signature is the one the editor derives for these walls.
        const [region] = getDrawRoomRegions({ ...derived!.room, partitions: [] });
        expect(scene.regions?.items).toEqual([
            {
                signature: `building:${scene.segments[0].id}:${region.signature}`,
                name: "Гостиная",
                kind: "living",
            },
        ]);
    });

    it("is committed byte for byte to the server as well", () => {
        expect(readFileSync(SERVER_COPY).equals(readFileSync(CLIENT_COPY))).toBe(true);
    });
});
