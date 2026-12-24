import { describe, expect, it } from "vitest";
import {
    LOCKED_START_STEP,
    PAYWALL_TEXT,
    canChooseInitialScene,
    createSampleRoomScene,
    isEditAllowedWhileLocked,
    isOwnRoom,
    isPlannerLocked,
    isSampleRoom,
    isStepLocked,
    keepsStoredRoom,
} from "./paywall";
import { SAMPLE_ROOM_SCENE } from "./sample-room";

const ownRoom = () => {
    const room = createSampleRoomScene();
    room.segments = room.segments.map((segment, index) =>
        index === 0 ? { ...segment, end: { ...segment.end, x: segment.end.x + 500 } } : segment,
    );
    return room;
};

describe("planner paywall", () => {
    it("locks only with payments on and no running subscription", () => {
        expect(isPlannerLocked(false, { active: false })).toBe(false);
        expect(isPlannerLocked(false, { active: true })).toBe(false);
        expect(isPlannerLocked(true, { active: false })).toBe(true);
        expect(isPlannerLocked(true, { active: true })).toBe(false);
    });

    it("chooses the opening scene at once when payments are off, else after the session", () => {
        expect(canChooseInitialScene(false, { loading: true })).toBe(true);
        expect(canChooseInitialScene(true, { loading: true })).toBe(false);
        expect(canChooseInitialScene(true, { loading: false })).toBe(true);
    });

    it("closes the walls and openings steps, not rooms, furniture or the result", () => {
        expect(isStepLocked(true, "walls")).toBe(true);
        expect(isStepLocked(true, "openings")).toBe(true);
        for (const step of ["rooms", "furniture", "result"]) {
            expect(isStepLocked(true, step)).toBe(false);
        }
        expect(isStepLocked(false, "walls")).toBe(false);
        expect(isStepLocked(true, LOCKED_START_STEP)).toBe(false);
    });

    it("hands out a fresh copy of the sample room", () => {
        const copy = createSampleRoomScene();
        expect(copy).toEqual(SAMPLE_ROOM_SCENE);
        expect(copy).not.toBe(SAMPLE_ROOM_SCENE);
        copy.segments.pop();
        expect(SAMPLE_ROOM_SCENE.segments).toHaveLength(4);
        expect(isSampleRoom(createSampleRoomScene())).toBe(true);
    });

    it("tells the sample from a room of one's own", () => {
        expect(isOwnRoom(createSampleRoomScene())).toBe(false);
        expect(isOwnRoom(ownRoom())).toBe(true);
        expect(isOwnRoom({ segments: [], doors: [], windows: [] })).toBe(false);
        expect(isOwnRoom(null)).toBe(false);
    });

    it("keeps a stored room with walls and replaces a blank or missing one", () => {
        expect(keepsStoredRoom(ownRoom())).toBe(true);
        expect(keepsStoredRoom(createSampleRoomScene())).toBe(true);
        expect(keepsStoredRoom({ segments: [], doors: [], windows: [] })).toBe(false);
        expect(keepsStoredRoom(null)).toBe(false);
    });

    describe("edits while locked", () => {
        const sample = createSampleRoomScene();

        it("allows furniture, rooms and the brief", () => {
            const furnished = {
                ...sample,
                furniture: [{ id: "sofa-1" }] as never,
                regions: { version: 1 as const, items: [] },
            };
            expect(isEditAllowedWhileLocked(furnished, sample)).toBe(true);
        });

        it("refuses moved walls, new or moved openings, radiators and wall thickness", () => {
            expect(isEditAllowedWhileLocked(ownRoom(), sample)).toBe(false);
            const movedDoor = {
                ...sample,
                doors: sample.doors.map((door) => ({ ...door, offset: door.offset + 100 })),
            };
            expect(isEditAllowedWhileLocked(movedDoor, sample)).toBe(false);
            const extraWindow = {
                ...sample,
                windows: [...sample.windows, { ...sample.windows[0], id: "window-2" }],
            };
            expect(isEditAllowedWhileLocked(extraWindow, sample)).toBe(false);
            expect(isEditAllowedWhileLocked({ ...sample, radiators: [] }, sample)).toBe(false);
            expect(isEditAllowedWhileLocked({ ...sample, wallThickness: 250 }, sample)).toBe(false);
        });

        it("lets «Отменить» bring back the own room the planner opened with", () => {
            const kept = ownRoom();
            // After «Вернуть комнату-образец» the sample is current.
            expect(isEditAllowedWhileLocked(kept, sample)).toBe(false);
            expect(isEditAllowedWhileLocked(kept, sample, kept)).toBe(true);
            expect(isEditAllowedWhileLocked({ ...kept, wallThickness: 250 }, sample, kept)).toBe(
                false,
            );
        });

        it("ignores the editor's own binding of openings to their building", () => {
            const unbound = {
                ...sample,
                doors: sample.doors.map(({ drawingHostId: _host, ...door }) => door),
            };
            expect(isEditAllowedWhileLocked(unbound, sample)).toBe(true);
        });

        it("keeps a room of one's own as it is but lets the sample come back", () => {
            const own = ownRoom();
            const furnished = { ...own, furniture: [{ id: "bed-1" }] as never };
            expect(isEditAllowedWhileLocked(furnished, own)).toBe(true);
            expect(isEditAllowedWhileLocked({ ...own, segments: [] }, own)).toBe(false);
            expect(isEditAllowedWhileLocked(createSampleRoomScene(), own)).toBe(true);
        });
    });

    it("says the offer and the professional's refinement with their prices", () => {
        expect(PAYWALL_TEXT.offer).toBe("Хотите обставим вашу комнату? Подписка 500 ₽ в месяц");
        expect(PAYWALL_TEXT.subscribe).toBe("Оформить подписку");
        expect(PAYWALL_TEXT.designer).toBe("Доработка плана профессионалом — 3000 ₽");
    });
});
