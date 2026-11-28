import { describe, expect, it } from "vitest";
import {
    furnishRoom,
    getDrawRoomRegions,
    getDoorFurnitureObstacles,
    type FurnishableRoomKind,
    type FurnishOptions,
    type Room,
    type RoomKind,
} from "@/shared/lib/furniture-planner";
import {
    furnishApartment,
    suggestApartmentRoomKinds,
    type ApartmentRoom,
} from "./furnish-apartment";
import { ROOM_LAB_GENERATED_CASES } from "@/shared/lib/furniture-planner/room-lab/cases/generated";
import { furnitureBelongsToRoom, furnitureError, type DrawFurniture } from "./furniture";

// Two rooms side by side, 3,0 and 2,9 by 4,5 m, a door in the partition and a window each.
const building: Room = {
    width: 6000,
    depth: 4500,
    partitions: [
        { id: "partition", start: { x: 3050, y: 0 }, end: { x: 3050, y: 4500 }, thickness: 100 },
    ],
    doors: [
        {
            id: "door",
            wall: "left",
            partitionId: "partition",
            offset: 3500,
            width: 800,
            clearanceDepth: 800,
            hinge: "start",
        },
    ],
    windows: [
        { id: "left-window", wall: "top", offset: 900, width: 1200 },
        { id: "right-window", wall: "top", offset: 4000, width: 1200 },
    ],
    radiators: [],
};

const regions = getDrawRoomRegions(building);

const apartment = (kinds: (RoomKind | undefined)[]): ApartmentRoom[] =>
    regions.map((region, index) => ({
        signature: region.signature,
        name: `Комната ${index + 1}`,
        kind: kinds[index],
        areaSquareMillimeters: region.areaSquareMillimeters,
        region,
        building,
        origin: { x: 0, y: 0 },
        furnitureRoom: { name: `Комната ${index + 1}`, rects: region.clearRects },
    }));

const furnish = async (room: Room, kind: FurnishableRoomKind, options: FurnishOptions) =>
    furnishRoom(room, kind, {}, options);
const fits = () => true;

const piece = (id: string, definitionId: string, x: number, y: number, locked = false) =>
    ({ id, definitionId, x, y, width: 400, depth: 350, rotation: 0, locked }) as DrawFurniture;

describe("furnish the whole apartment", () => {
    it.each([
        ["2800x3600-side-door", 2, 4, ["Прикроватная тумба", "60 × 45 см"]],
        ["2800x3600-l-shape", 1, 1, []],
        ["3000x4200-l-shape", 2, 2, []],
        ["3300x3900-l-shape", 2, 5, ["Прикроватная тумба (2 шт.)", "70 × 50 см"]],
    ] as const)(
        "reports actual places and retained furniture for two adults in %s",
        async (id, beds, pieceCount, retained) => {
            const building = ROOM_LAB_GENERATED_CASES.find(
                (sample) => sample.id === "GEN-bedroom-" + id,
            )!.room;
            const region = getDrawRoomRegions(building)[0];
            const room: ApartmentRoom = {
                signature: region.signature,
                name: "Спальня",
                kind: "bedroom",
                region,
                building,
                areaSquareMillimeters: region.areaSquareMillimeters,
                origin: { x: 0, y: 0 },
                furnitureRoom: { name: "Спальня", rects: region.clearRects },
            };
            const doors = building.doors.flatMap((door) =>
                getDoorFurnitureObstacles(door, building),
            );
            const result = await furnishApartment({
                rooms: [room],
                furniture: [],
                keepFurnishedRooms: false,
                brief: { version: 1, adults: 2 },
                furnish,
                fits: (p, all, target) => !furnitureError(p, all, [], 100, doors, target),
            });
            const [outcome] = result.rooms;
            expect(result.furniture.filter((p) => p.definitionId === "single-bed")).toHaveLength(
                beds,
            );
            expect(result.furniture).toHaveLength(pieceCount);
            if (beds === 1) {
                expect(outcome.status).toBe("partial");
                expect(outcome.message).toContain("Нашлось 1 спальное место из 2");
                expect(
                    outcome.choices?.some((c) => c.label === "Две отдельные кровати"),
                ).toBeFalsy();
            } else {
                const first = outcome.choices![0];
                expect(first.label).toBe("Две отдельные кровати");
                expect(first.pieces).toEqual(result.furniture);
                expect(first.inventory).toContain("90 × 200 см (2 шт.)");
                for (const item of retained) expect(first.inventory).toContain(item);
                expect(outcome.choices!.slice(1).every((c) => c.status === "partial")).toBe(true);
            }
        },
    );

    it("furnishes every room in one result", async () => {
        const rooms = apartment(["bedroom", "office"]);

        const result = await furnishApartment({
            rooms,
            furniture: [],
            keepFurnishedRooms: false,
            furnish,
            fits,
            idPrefix: "test",
        });

        expect(result.cancelled).toBe(false);
        expect(result.rooms.map((room) => room.status)).toEqual(["furnished", "furnished"]);
        for (const room of rooms) {
            const own = result.furniture.filter((item) =>
                furnitureBelongsToRoom(item, room.furnitureRoom),
            );
            expect(own.length).toBeGreaterThan(0);
        }
        expect(result.furniture.map((item) => item.definitionId)).toEqual(
            expect.arrayContaining(["double-bed", "desk"]),
        );
        expect(new Set(result.furniture.map((item) => item.id)).size).toBe(result.furniture.length);
    });

    it("counts a pinned single bed toward the two places", async () => {
        const pinned = {
            ...piece("existing-bed", "single-bed", 0, 0, true),
            width: 900,
            depth: 2000,
        };
        let calls = 0;
        const result = await furnishApartment({
            rooms: apartment(["bedroom"]).slice(0, 1),
            brief: { version: 1, adults: 2 },
            furniture: [pinned],
            keepFurnishedRooms: false,
            fits,
            furnish: async (room, kind, options) => {
                calls++;
                expect(options.pieces?.filter((p) => p.definitionId.endsWith("-bed"))).toEqual([
                    { definitionId: "single-bed", count: 1 },
                ]);
                return furnish(room, kind, options);
            },
        });
        expect(calls).toBe(1);
        expect(result.furniture).toContainEqual(pinned);
        expect(result.furniture.filter((p) => p.definitionId === "single-bed")).toHaveLength(2);
        expect(result.rooms[0].message).toContain("два спальных места");
    });

    it("keeps pinned pieces and replaces the rest", async () => {
        const pinned = piece("pinned", "bedside-table", 100, 100, true);
        const loose = piece("loose", "bedside-table", 600, 100);

        const result = await furnishApartment({
            rooms: apartment(["bedroom", "office"]),
            furniture: [pinned, loose],
            keepFurnishedRooms: false,
            furnish,
            fits,
        });

        expect(result.furniture).toContainEqual(pinned);
        expect(result.furniture.map((item) => item.id)).not.toContain("loose");
    });

    it("counts a pinned dining group toward the kitchen-living room set", async () => {
        const pinned = {
            ...piece("family-table", "dining-rect-four", 100, 100, true),
            width: 1600,
            depth: 1800,
        };
        const result = await furnishApartment({
            rooms: apartment(["kitchen-living", "bathroom"]),
            furniture: [pinned],
            keepFurnishedRooms: false,
            furnish: async (room, kind, options) => {
                const ids = options.pieces?.map((item) => item.definitionId);
                expect(ids).toContain("sofa-two");
                expect(ids).not.toContain("dining-rect-four");
                return furnish(room, kind, options);
            },
            fits,
        });
        expect(result.furniture.filter((item) => item.definitionId.startsWith("dining-"))).toEqual([
            pinned,
        ]);
    });

    it("leaves furnished rooms alone when asked", async () => {
        const loose = piece("loose", "bedside-table", 600, 100);

        const result = await furnishApartment({
            rooms: apartment(["bedroom", "office"]),
            furniture: [loose],
            keepFurnishedRooms: true,
            furnish,
            fits,
        });

        expect(result.rooms[0]).toMatchObject({ status: "skipped" });
        expect(result.rooms[0].message).toMatch(/Уже обставлена/);
        expect(result.furniture).toContainEqual(loose);
        expect(result.rooms[1].status).toBe("furnished");
    });

    it("says why a room is skipped", async () => {
        const result = await furnishApartment({
            rooms: apartment(["bathroom", "office"]),
            furniture: [],
            keepFurnishedRooms: false,
            furnish,
            fits,
        });

        expect(result.rooms[0]).toMatchObject({
            status: "skipped",
            message: "Санузел: обставляется вручную.",
        });
    });

    it("tries the next complete layout when the first one conflicts with the apartment", async () => {
        const rooms = apartment(["bedroom"]).slice(0, 1);
        let rejectedX: number | undefined;
        const result = await furnishApartment({
            rooms,
            furniture: [],
            brief: { version: 1, adults: 1 },
            keepFurnishedRooms: false,
            furnish: async (room, kind, options) => {
                const solved = await furnish(room, kind, options);
                const first = solved.variants[0];
                expect(first).toBeDefined();
                // Simulate an obstruction seen only by the apartment-wide check.
                rejectedX = first.placements[0].x - 50;
                const blocked = {
                    ...first,
                    placements: first.placements.map((p, i) => (i ? p : { ...p, x: rejectedX! })),
                };
                return { ...solved, variants: [blocked, first], placements: blocked.placements };
            },
            fits: (p) => p.x !== rejectedX,
        });
        expect(result.rooms[0].status).toBe("furnished");
        expect(result.furniture.length).toBeGreaterThan(0);
        expect(result.rooms[0].choices).toBeUndefined();
    });

    it("keeps a room as it was when its plan fails the apartment check", async () => {
        const loose = piece("loose", "bedside-table", 600, 100);

        const result = await furnishApartment({
            rooms: apartment(["bedroom", "office"]),
            furniture: [loose],
            keepFurnishedRooms: false,
            furnish,
            fits: () => false,
        });

        expect(result.rooms.map((room) => room.status)).toEqual(["skipped", "skipped"]);
        expect(result.furniture).toEqual([loose]);
    });

    it("keeps a suggested purpose out of the solver until the room is assigned", async () => {
        const rooms = apartment([undefined, "office"]);
        expect(suggestApartmentRoomKinds(rooms).has(rooms[0].signature)).toBe(true);
        const result = await furnishApartment({
            rooms,
            furniture: [],
            keepFurnishedRooms: false,
            furnish,
            fits,
        });

        expect(result.rooms[0]).toMatchObject({ status: "skipped", kind: undefined });
        expect(result.rooms[1]).toMatchObject({ status: "furnished", kind: "office" });
    });

    it("stops and changes nothing when cancelled", async () => {
        const controller = new AbortController();
        const loose = piece("loose", "bedside-table", 600, 100);

        const result = await furnishApartment({
            rooms: apartment(["bedroom", "office"]),
            furniture: [loose],
            keepFurnishedRooms: false,
            furnish: async (room, kind, options) => {
                controller.abort();
                return furnishRoom(room, kind, {}, options);
            },
            fits,
            signal: controller.signal,
        });

        expect(result.cancelled).toBe(true);
        expect(result.furniture).toEqual([loose]);
    });

    it("reports progress room by room", async () => {
        const seen: [number, number, string][] = [];

        await furnishApartment({
            rooms: apartment(["bedroom", "office"]),
            furniture: [],
            keepFurnishedRooms: false,
            furnish,
            fits,
            onProgress: (done, total, name) => seen.push([done, total, name]),
        });

        expect(seen).toEqual([
            [0, 2, "Комната 1"],
            [1, 2, "Комната 2"],
            [2, 2, ""],
        ]);
    });

    it("follows the family's brief and says what found no room", async () => {
        const result = await furnishApartment({
            rooms: apartment(["bedroom", "children"]),
            furniture: [],
            keepFurnishedRooms: false,
            brief: { version: 1, adults: 4, children: 1, tv: "none" },
            furnish,
            fits,
        });

        const ids = result.furniture.map((item) => item.definitionId);
        expect(ids).toEqual(expect.arrayContaining(["double-bed", "single-bed"]));
        expect(result.notes).toEqual(["Не хватило спален: 2 взрослым нужна ещё спальня."]);
    });

    it("moves what the hallway cannot hold to the main bedroom's wardrobe", async () => {
        const result = await furnishApartment({
            rooms: apartment(["hallway", "bedroom"]),
            furniture: [],
            keepFurnishedRooms: false,
            brief: {
                version: 1,
                storage: { longHangers: "40+", shoePairs: "30+", bulkyItems: "6+" },
            },
            furnish,
            fits,
        });

        expect(result.rooms[0].status).not.toBe("skipped");
        expect(result.notes.some((note) => note.startsWith("В прихожей поместилось"))).toBe(true);
        const bedroomWardrobes = result.furniture.filter(
            (item) => item.definitionId.startsWith("wardrobe-") && item.x > 3000,
        );
        expect(bedroomWardrobes.length).toBeGreaterThan(0);
    });
});
