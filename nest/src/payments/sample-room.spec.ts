import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SAMPLE_ROOM_SCENE, isSampleRoomGeometry } from "./scene-geometry";

describe("free sample room", () => {
    it("is the planner's sample room byte for byte", () => {
        // The browser opens its own copy and the server compares saved
        // drawings with this one, so the two files must never drift apart.
        const client = readFileSync(
            resolve(
                __dirname,
                "../../../next/src/shared/pages/DrawRoom/sample-room.json",
            ),
        );
        const server = readFileSync(resolve(__dirname, "sample-room.json"));

        expect(server.equals(client)).toBe(true);
    });

    it("loads as a drawing with walls, a door, a window and a radiator", () => {
        const scene = SAMPLE_ROOM_SCENE as Record<string, unknown[]>;

        expect(scene.segments).toHaveLength(4);
        expect(scene.doors).toHaveLength(1);
        expect(scene.windows).toHaveLength(1);
        expect(scene.radiators).toHaveLength(1);
        expect(isSampleRoomGeometry(SAMPLE_ROOM_SCENE)).toBe(true);
    });
});
