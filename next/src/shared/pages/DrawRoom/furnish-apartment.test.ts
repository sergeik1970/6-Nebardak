import { describe, expect, it } from "vitest";
import {
    furnishRoom,
    getDrawRoomRegions,
    type FurnishableRoomKind,
    type FurnishOptions,
    type Room,
    type RoomKind,
} from "@/shared/lib/furniture-planner";
import {
    furnishApartment,
    giveUpOptions,
    hasShortfall,
    lessPinned,
    pinnedMain,
    shortfallLines,
    sleepersFirst,
    withoutPieces,
    type ApartmentRoom,
    type RoomOutcome,
} from "./furnish-apartment";
import {
    furnitureBelongsToRoom,
    furnitureError,
    type DrawFurniture,
    type FurnitureRoom,
} from "./furniture";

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

    it("suggests a kind for an unnamed room and says so", async () => {
        const result = await furnishApartment({
            rooms: apartment([undefined, "office"]),
            furniture: [],
            keepFurnishedRooms: false,
            furnish,
            fits,
        });

        expect(result.rooms[0]).toMatchObject({ suggested: true, status: "furnished" });
        expect(result.rooms[0].kind).toBeDefined();
        expect(result.rooms[1].suggested).toBe(false);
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

// The reported room: «Помещение 1», no kind, 3,6 × 4,4 m, one door and one window.
const lone: Room = {
    width: 3600,
    depth: 4400,
    partitions: [],
    doors: [
        {
            id: "door",
            wall: "bottom",
            offset: 500,
            width: 900,
            clearanceDepth: 900,
            hinge: "start",
        },
    ],
    windows: [{ id: "window", wall: "top", offset: 900, width: 1800 }],
    radiators: [],
};

const loneRoom = (): ApartmentRoom[] =>
    getDrawRoomRegions(lone).map((region) => ({
        signature: region.signature,
        name: "Помещение 1",
        areaSquareMillimeters: region.areaSquareMillimeters,
        region,
        building: lone,
        origin: { x: 0, y: 0 },
        furnitureRoom: { name: "Помещение 1", rects: region.clearRects },
    }));

/** «1 взрослый, ТВ до 50", 1 стол, туалетный столик». */
const reportedBrief = {
    version: 1 as const,
    adults: 1,
    tv: "compact" as const,
    desks: 1,
    dressingTable: true,
};

/** The planner's own check, without walls: room bounds and other pieces. */
const plannerFits = (piece: DrawFurniture, all: DrawFurniture[], room: FurnitureRoom) =>
    !furnitureError(piece, all, [], 100, [], room);

const layoutKey = (furniture: DrawFurniture[]) =>
    furniture
        .map((item) => `${item.definitionId}:${item.x}:${item.y}:${item.rotation}`)
        .sort()
        .join("|");

describe("a lone room with no kind", () => {
    it("is furnished as a bedroom with the TV, so the one adult gets a bed", async () => {
        const result = await furnishApartment({
            rooms: loneRoom(),
            furniture: [],
            keepFurnishedRooms: false,
            brief: reportedBrief,
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });

        expect(result.rooms).toHaveLength(1);
        expect(result.rooms[0]).toMatchObject({
            kind: "bedroom",
            suggested: true,
            studio: true,
        });
        expect(result.rooms[0].status).not.toBe("skipped");
        expect(result.notes.join(" ")).not.toMatch(/Не хватило спален/);
        expect(result.notes.join(" ")).not.toMatch(/Туалетный столик некуда поставить/);
        expect(result.notes).toContain(
            "«Помещение 1»: тип не указан — обставим как спальню с гостиной зоной, чтобы было где спать.",
        );
        const ids = result.furniture.map((item) => item.definitionId);
        expect(ids).toContain("double-bed");
        expect(ids).toEqual(expect.arrayContaining(["tv", "tv-console"]));
        // What the room asked for is there to give up, the bed itself excepted.
        expect(result.rooms[0].requested[0].definitionId).toBe("double-bed");
        expect(result.rooms[0].requested.map((item) => item.definitionId)).toEqual(
            expect.arrayContaining(["desk", "dressing-table", "tv", "tv-console"]),
        );
    });

    it("offers up to three different variants, each passing the planner's check", async () => {
        const result = await furnishApartment({
            rooms: loneRoom(),
            furniture: [],
            keepFurnishedRooms: false,
            brief: reportedBrief,
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });

        expect(result.variants.length).toBeGreaterThan(1);
        expect(result.variants.length).toBeLessThanOrEqual(3);
        expect(new Set(result.variants.map((variant) => layoutKey(variant.furniture))).size).toBe(
            result.variants.length,
        );
        expect(result.variants[0].label).toMatch(/^Кровать /);
        expect(result.furniture).toEqual(result.variants[0].furniture);
        const room = loneRoom()[0].furnitureRoom;
        for (const variant of result.variants)
            for (const piece of variant.furniture)
                expect(plannerFits(piece, variant.furniture, room)).toBe(true);
    });

    it("brings only new variants on «Сгенерировать ещё», then says nothing is left", async () => {
        const input = {
            rooms: loneRoom(),
            furniture: [],
            keepFurnishedRooms: false,
            brief: reportedBrief,
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        };
        const first = await furnishApartment(input);
        const seen = new Set(first.variants.map((variant) => layoutKey(variant.furniture)));
        let previous = first.layouts;

        // Each round shows plans none of the earlier rounds did, until none are left.
        for (let round = 0; round < 6; round += 1) {
            const more = await furnishApartment({ ...input, previous });
            if (more.nothingNew) {
                expect(more.layouts.get(input.rooms[0].signature)?.exhausted).toBe(true);
                return;
            }
            expect(more.variants.length).toBeGreaterThan(0);
            for (const variant of more.variants) {
                const key = layoutKey(variant.furniture);
                expect(seen.has(key)).toBe(false);
                seen.add(key);
            }
            previous = more.layouts;
        }
    });

    it("counts a pinned bed as the room's bed instead of adding a second one", async () => {
        // The person took a variant and pinned its bed.
        const first = await furnishApartment({
            rooms: loneRoom(),
            furniture: [],
            keepFurnishedRooms: false,
            brief: reportedBrief,
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });
        const chosen = first.variants[0].furniture.find(
            (item) => item.definitionId === "double-bed",
        );
        expect(chosen).toBeDefined();
        const bed: DrawFurniture = { ...chosen!, id: "pinned-bed", locked: true };

        const result = await furnishApartment({
            rooms: loneRoom(),
            furniture: [bed],
            keepFurnishedRooms: false,
            brief: reportedBrief,
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });

        // The set is built around the pinned bed, at its own size.
        expect(result.rooms[0].requested[0]).toEqual({
            definitionId: "double-bed",
            count: 1,
            size: { width: bed.width, depth: bed.depth },
        });
        expect(result.variants.length).toBeGreaterThan(0);
        for (const variant of result.variants) {
            expect(variant.furniture).toContainEqual(bed);
            const beds = variant.furniture.filter((item) => item.definitionId.endsWith("-bed"));
            expect(beds).toEqual([bed]);
        }
    });

    it("goes without what the person gave up", async () => {
        const signature = loneRoom()[0].signature;

        const result = await furnishApartment({
            rooms: loneRoom(),
            furniture: [],
            keepFurnishedRooms: false,
            brief: reportedBrief,
            furnish,
            fits: plannerFits,
            leaveOut: new Map([[signature, [{ definitionId: "dressing-table", count: 1 }]]]),
        });

        expect(result.rooms[0].requested.map((item) => item.definitionId)).not.toContain(
            "dressing-table",
        );
        for (const variant of result.variants)
            expect(variant.furniture.map((item) => item.definitionId)).not.toContain(
                "dressing-table",
            );
    });
});

describe("rooms for the family's beds", () => {
    it("makes unnamed rooms bedrooms first when the family needs more of them", () => {
        const kinds = sleepersFirst(
            [
                { signature: "big", suggested: "living", areaM2: 20 },
                { signature: "small", suggested: "bedroom", areaM2: 12 },
                { signature: "named", kind: "living", areaM2: 18 },
            ],
            { version: 1, adults: 4 },
        );

        expect(kinds.get("big")).toEqual({ kind: "bedroom", studio: false, converted: true });
        expect(kinds.get("small")).toMatchObject({ kind: "bedroom", converted: false });
        // The person's own choice stays, and the apartment keeps a living room.
        expect(kinds.get("named")).toMatchObject({ kind: "living", converted: false });
    });

    it("leaves the living room alone when the bedrooms are enough", () => {
        const kinds = sleepersFirst(
            [
                { signature: "big", suggested: "living", areaM2: 20 },
                { signature: "small", suggested: "bedroom", areaM2: 12 },
            ],
            { version: 1 },
        );

        expect(kinds.get("big")).toMatchObject({ kind: "living", converted: false });
    });

    it("makes the only room a studio", () => {
        const kinds = sleepersFirst([
            { signature: "one", suggested: "kitchen-living", areaM2: 16 },
        ]);

        expect(kinds.get("one")).toEqual({ kind: "bedroom", studio: true, converted: true });
    });
});

describe("«Не всё поместилось»", () => {
    const outcome = (overrides: Partial<RoomOutcome>): RoomOutcome => ({
        signature: "room",
        name: "Спальня",
        kind: "bedroom",
        suggested: false,
        status: "furnished",
        message: "",
        changes: [],
        unplaced: [],
        requested: [
            { definitionId: "double-bed", count: 1 },
            { definitionId: "bedside-table", count: 2 },
            { definitionId: "wardrobe-large", count: 2 },
            { definitionId: "desk", count: 1 },
            { definitionId: "dressing-table", count: 1 },
        ],
        ...overrides,
    });

    it("offers what did not fit first and never the bed", () => {
        const room = outcome({
            changes: [
                {
                    kind: "left-out",
                    definitionId: "dressing-table",
                    count: 1,
                    reason: "туалетному столику не хватает места",
                },
            ],
        });

        expect(hasShortfall(room)).toBe(true);
        expect(giveUpOptions(room)).toEqual([
            { definitionId: "dressing-table", label: "Туалетный столик", missing: true },
            { definitionId: "bedside-table", label: "Вторая тумба", missing: false },
            { definitionId: "wardrobe-large", label: "Второй шкаф", missing: false },
            { definitionId: "desk", label: "Письменный стол", missing: false },
        ]);
        expect(shortfallLines(room)).toEqual([
            "Без предмета «Туалетный столик»: туалетному столику не хватает места.",
        ]);
    });

    it("marks a sofa as not fitted when its smaller swap went too", () => {
        const room = outcome({
            requested: [
                { definitionId: "double-bed", count: 1 },
                { definitionId: "sofa-three", count: 1 },
                { definitionId: "tv", count: 1 },
            ],
            changes: [
                {
                    kind: "smaller",
                    definitionId: "sofa-three",
                    from: "Диван на 3 места",
                    to: "Диван на 2 места",
                    reason: "диван на 3 места не помещается",
                },
                {
                    kind: "left-out",
                    definitionId: "sofa-two",
                    count: 1,
                    reason: "дивану не хватает места рядом с кроватью",
                },
            ],
        });

        expect(giveUpOptions(room)).toEqual([
            { definitionId: "sofa-three", label: "Диван", missing: true },
            { definitionId: "tv", label: "Телевизор", missing: false },
        ]);
        // No sofa is on the plan: a «two-seater instead of a three-seater» line would contradict that.
        expect(shortfallLines(room)).toEqual([
            "Без предмета «Диван»: дивану не хватает места рядом с кроватью.",
        ]);
    });

    it("keeps the smaller line while one piece of the kind is still on the plan", () => {
        const room = outcome({
            changes: [
                {
                    kind: "smaller",
                    definitionId: "wardrobe-large",
                    from: "Шкаф большой",
                    to: "Шкаф средний",
                    reason: "большой шкаф не помещается",
                },
                {
                    kind: "left-out",
                    definitionId: "wardrobe-medium",
                    count: 1,
                    reason: "шкафу не хватает места",
                },
            ],
        });

        expect(shortfallLines(room)).toEqual([
            "Шкаф средний вместо «Шкаф большой»: большой шкаф не помещается.",
            "Без предмета «Шкаф»: шкафу не хватает места.",
        ]);
    });

    it("says two bedside tables left out one rung at a time once, with their count", () => {
        const reason = "с двух сторон тумбам тесно";
        const room = outcome({
            changes: [
                { kind: "left-out", definitionId: "bedside-table", count: 1, reason },
                { kind: "left-out", definitionId: "desk", count: 1, reason: "столу тесно" },
                { kind: "left-out", definitionId: "bedside-table", count: 1, reason },
            ],
        });

        expect(shortfallLines(room)).toEqual([
            "Без предмета «Прикроватная тумба» (2 шт.): с двух сторон тумбам тесно.",
            "Без предмета «Письменный стол»: столу тесно.",
        ]);
    });

    it("has nothing to say about a room that got all it asked for", () => {
        expect(hasShortfall(outcome({}))).toBe(false);
        expect(
            hasShortfall(
                outcome({ status: "skipped", unplaced: [{ definitionId: "desk", count: 1 }] }),
            ),
        ).toBe(false);
    });

    it("takes what pinned pieces already give the room off the set", () => {
        const requested = outcome({}).requested;
        const pinned = [
            { definitionId: "single-bed" },
            { definitionId: "wardrobe-medium" },
            { definitionId: "bedside-table" },
            { definitionId: "armchair" },
        ];
        // The bed stays first: the room is laid out around the pinned one.
        expect(lessPinned(requested, pinned)).toEqual([
            { definitionId: "double-bed", count: 1 },
            { definitionId: "bedside-table", count: 1 },
            { definitionId: "wardrobe-large", count: 1 },
            { definitionId: "desk", count: 1 },
            { definitionId: "dressing-table", count: 1 },
        ]);
        expect(pinnedMain(requested, pinned)).toBe(pinned[0]);
        expect(lessPinned(requested, [])).toEqual(requested);
        // One of two children's beds pinned: one more is still asked for.
        const twoBeds = [{ definitionId: "single-bed", count: 2 }];
        expect(lessPinned(twoBeds, [{ definitionId: "single-bed" }])).toEqual([
            { definitionId: "single-bed", count: 1 },
        ]);
        expect(pinnedMain(twoBeds, [{ definitionId: "single-bed" }])).toBeUndefined();
        // A sofa bed is the living room's sofa, not a bed.
        const sofaBed = { definitionId: "sofa-bed" };
        expect(
            pinnedMain(
                [
                    { definitionId: "sofa-three", count: 1 },
                    { definitionId: "double-bed", count: 1 },
                ],
                [sofaBed],
            ),
        ).toBe(sofaBed);
        expect(pinnedMain([{ definitionId: "double-bed", count: 1 }], [sofaBed])).toBeUndefined();
        // A cradle from a plan saved before the baby cot is the baby's cot.
        const cradle = { definitionId: "cradle" };
        expect(pinnedMain([{ definitionId: "baby-cot", count: 1 }], [cradle])).toBe(cradle);
        expect(
            lessPinned(
                [
                    { definitionId: "double-bed", count: 1 },
                    { definitionId: "baby-cot", count: 1 },
                    { definitionId: "wardrobe-medium", count: 1 },
                ],
                [cradle],
            ),
        ).toEqual([
            { definitionId: "double-bed", count: 1 },
            { definitionId: "wardrobe-medium", count: 1 },
        ]);
    });

    it("drops one of two and keeps the main piece", () => {
        expect(
            withoutPieces(outcome({}).requested, [
                { definitionId: "wardrobe-large", count: 1 },
                { definitionId: "double-bed", count: 1 },
            ]),
        ).toEqual([
            { definitionId: "double-bed", count: 1 },
            { definitionId: "bedside-table", count: 2 },
            { definitionId: "wardrobe-large", count: 1 },
            { definitionId: "desk", count: 1 },
            { definitionId: "dressing-table", count: 1 },
        ]);
    });
});

/** The wardrobe run a room holds in a variant. */
const wardrobeIn = (furniture: DrawFurniture[], room: ApartmentRoom) =>
    furniture
        .filter(
            (item) =>
                item.definitionId.startsWith("wardrobe-") &&
                furnitureBelongsToRoom(item, room.furnitureRoom),
        )
        .reduce((sum, item) => sum + item.width, 0);

describe("variants that give up more than the first one", () => {
    it("name every room that goes without something, and its outcome says so", async () => {
        const rooms = apartment(["bedroom", "living"]);
        const result = await furnishApartment({
            rooms,
            furniture: [],
            keepFurnishedRooms: false,
            brief: { version: 1, desks: 2, dressingTable: true, tv: "large", armchairs: 1 },
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });
        const hasDesk = (furniture: DrawFurniture[]) =>
            furniture.some(
                (item) =>
                    item.definitionId === "desk" &&
                    furnitureBelongsToRoom(item, rooms[1].furnitureRoom),
            );

        // The living room's desk goes in some variant: the bedroom's position alone named it before.
        expect(result.variants.some((variant) => !hasDesk(variant.furniture))).toBe(true);
        for (const variant of result.variants) {
            const living = variant.rooms[1];
            const gaveUpDesk = living.changes.some(
                (change) => change.kind === "left-out" && change.definitionId === "desk",
            );
            expect(gaveUpDesk).toBe(!hasDesk(variant.furniture));
            if (hasDesk(variant.furniture)) continue;
            expect(variant.label).toMatch(/Комната 2 \(без: письменный стол/);
            expect(hasShortfall(living)).toBe(true);
            expect(living.message).not.toBe("Обставлена полным набором.");
            expect(shortfallLines(living).join(" ")).toMatch(/Письменный стол/);
        }
        // The first variant's rooms are the run's rooms.
        expect(result.rooms).toEqual(result.variants[0].rooms);
    });

    it("keep the wardrobe the hallway's overflow note counts on", async () => {
        const rooms = apartment(["hallway", "bedroom"]);
        const result = await furnishApartment({
            rooms,
            furniture: [],
            keepFurnishedRooms: false,
            brief: {
                version: 1,
                storage: { longHangers: "20-40", shoePairs: "20-30", bulkyItems: "3-5" },
            },
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });

        expect(result.notes.some((note) => note.startsWith("В прихожей поместилось"))).toBe(true);
        expect(result.variants.length).toBeGreaterThan(1);
        const first = wardrobeIn(result.variants[0].furniture, rooms[1]);
        for (const variant of result.variants)
            expect(wardrobeIn(variant.furniture, rooms[1])).toBe(first);
    });

    it("say so when a room's wardrobe is shorter than in the first variant", async () => {
        const rooms = apartment(["bedroom", "hallway"]);
        const result = await furnishApartment({
            rooms,
            furniture: [],
            keepFurnishedRooms: false,
            brief: {
                version: 1,
                priorities: ["bed", "living", "work", "tv", "dressing", "storage"],
            },
            furnish,
            fits: plannerFits,
            idPrefix: "test",
        });
        const first = wardrobeIn(result.variants[0].furniture, rooms[0]);
        const shorter = result.variants.filter(
            (variant) => wardrobeIn(variant.furniture, rooms[0]) < first,
        );

        expect(shorter.length).toBeGreaterThan(0);
        for (const variant of shorter) {
            expect(variant.label).toMatch(/Комната 1 \([^)]*шкаф/);
            expect(hasShortfall(variant.rooms[0])).toBe(true);
            expect(
                variant.rooms[0].changes.some((change) =>
                    change.definitionId.startsWith("wardrobe-"),
                ),
            ).toBe(true);
        }
    });
});

describe("pinned pieces from an earlier variant", () => {
    for (const brief of [
        {
            version: 1 as const,
            storage: { longHangers: "up-to-10" as const, shoePairs: "up-to-10" as const },
        },
        { version: 1 as const },
    ])
        it(`keep the hallway around its pinned wardrobe (${brief.storage ? "storage answered" : "no storage answers"})`, async () => {
            const rooms = apartment(["hallway", "bedroom"]);
            const input = {
                rooms,
                furniture: [] as DrawFurniture[],
                keepFurnishedRooms: false,
                brief,
                furnish,
                fits: plannerFits,
                idPrefix: "test",
            };
            const first = await furnishApartment(input);
            // The person takes the first variant and pins the hallway's wardrobe.
            const chosen = first.variants[0].furniture.map((item) =>
                item.definitionId.startsWith("wardrobe-") &&
                furnitureBelongsToRoom(item, rooms[0].furnitureRoom)
                    ? { ...item, locked: true }
                    : item,
            );
            const pinned = chosen.filter((item) => item.locked);
            expect(pinned.length).toBeGreaterThan(0);

            const again = await furnishApartment({ ...input, furniture: chosen });

            expect(again.rooms[0].status).toBe("furnished");
            expect(again.rooms[0].message).not.toMatch(/Открепите/);
            // The pinned wardrobe is the hallway's storage: none of it moves to the bedroom again.
            expect(again.notes.join(" ")).not.toMatch(/поместилось 0 м/);
            expect(wardrobeIn(again.variants[0].furniture, rooms[1])).toBe(
                wardrobeIn(first.variants[0].furniture, rooms[1]),
            );
            for (const variant of again.variants)
                expect(variant.furniture.filter((item) => item.locked)).toEqual(pinned);
        });

    it("count a cradle pinned in an older plan as the baby's cot", async () => {
        const rooms = apartment(["bedroom", "children"]);
        const input = {
            rooms,
            furniture: [] as DrawFurniture[],
            keepFurnishedRooms: false,
            brief: { version: 1 as const, babies: 1 },
            fits: plannerFits,
            idPrefix: "test",
        };
        // Plans saved before the baby cot gave the baby a cradle.
        const older = await furnishApartment({
            ...input,
            furnish: (room, kind, options) =>
                furnish(room, kind, {
                    ...options,
                    pieces: options.pieces?.map((item) =>
                        item.definitionId === "baby-cot"
                            ? { definitionId: "cradle", count: item.count }
                            : item,
                    ),
                }),
        });
        const cradle = older.variants[0].furniture.find((item) => item.definitionId === "cradle");
        expect(cradle).toBeDefined();
        const pinned: DrawFurniture = { ...cradle!, id: "old-cradle", locked: true };

        const result = await furnishApartment({ ...input, furnish, furniture: [pinned] });

        expect(result.rooms[1].status).toBe("furnished");
        expect(result.rooms[1].requested[0].definitionId).toBe("cradle");
        expect(result.variants.length).toBeGreaterThan(0);
        for (const variant of result.variants) {
            expect(variant.furniture).toContainEqual(pinned);
            expect(variant.furniture.map((item) => item.definitionId)).not.toContain("baby-cot");
        }
    });
});
