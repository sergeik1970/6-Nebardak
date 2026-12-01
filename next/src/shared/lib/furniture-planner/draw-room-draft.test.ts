import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { activateProjectScope, type KeyValueStorage } from "@/shared/lib/project-scope/storage";

import {
    readDrawRoomDraft,
    saveDrawRoomDraft,
    STYLEFINDER_DRAW_ROOM_DRAFT_STORAGE_KEY,
} from "./draw-room-draft";
import type { Room } from "./types";

class MemoryStorage implements KeyValueStorage {
    readonly values = new Map<string, string>();
    getItem(key: string) {
        return this.values.get(key) ?? null;
    }
    setItem(key: string, value: string) {
        this.values.set(key, value);
    }
    removeItem(key: string) {
        this.values.delete(key);
    }
}

const room = (patch: Partial<Room> = {}): Room => ({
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
    windows: [],
    radiators: [],
    ...patch,
});

let storage: MemoryStorage;
beforeEach(() => {
    storage = new MemoryStorage();
    activateProjectScope("draw-room-draft-test", storage);
});
afterEach(() => activateProjectScope(null));

describe("draw room hand-off draft", () => {
    it.each([50, 75, 100, 150, 380, 600])(
        "carries any wall thickness the wall card offers: %i mm",
        (wallThickness) => {
            const saved = saveDrawRoomDraft(room({ wallThickness }));
            expect(saved.status).toBe("success");
            const read = readDrawRoomDraft();
            expect(read.status).toBe("success");
            if (read.status === "success") expect(read.value.wallThickness).toBe(wallThickness);
        },
    );

    it("reads a thickness outside the card's range as a legacy wall", () => {
        storage.setItem(
            STYLEFINDER_DRAW_ROOM_DRAFT_STORAGE_KEY,
            JSON.stringify(room({ wallThickness: 900 })),
        );
        const read = readDrawRoomDraft();
        expect(read.status).toBe("success");
        if (read.status === "success") expect(read.value).not.toHaveProperty("wallThickness");
    });

    it("keeps which outer walls do not bear load", () => {
        saveDrawRoomDraft(room({ nonBearingWalls: ["rect-left"] }));
        const read = readDrawRoomDraft();
        expect(read.status).toBe("success");
        if (read.status === "success") expect(read.value.nonBearingWalls).toEqual(["rect-left"]);
    });
});
