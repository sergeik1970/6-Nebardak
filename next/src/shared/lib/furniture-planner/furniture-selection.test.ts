import { describe, expect, it } from "vitest";
import {
    KITCHEN_RUN_MIN_MM,
    fullFurnitureSet,
    furnishRoom,
    kitchenZoneCandidates,
    selectionInstances,
    selectionLadder,
    selectionLadderFrom,
    withKitchenZone,
} from "./furniture-selection";
import {
    MIN_CONNECTED_PASSAGE_WIDTH,
    analyzeConnectedAccess,
    getDoorFurnitureObstacles,
    getWorldBodyRects,
    getRadiatorBody,
    getWindowCurtainObstacle,
    rectsIntersect,
    validateLayout,
} from "./geometry";
import { allocateApartmentBrief, wardrobesFor } from "./apartment-brief";
import { getRoomArea, rectInsideRoomGeometry } from "./room-geometry";
import { areLayoutsNoticeablyDifferent, areLayoutsStructurallyDifferent } from "./layout-identity";
import { createDefaultRoom } from "./room";
import type { Room } from "./types";
import { ROOM_LAB_GENERATED_CASES } from "./room-lab";

const generatedRoom = (id: string) => {
    const roomCase = ROOM_LAB_GENERATED_CASES.find((candidate) => candidate.id === id);
    if (!roomCase) throw new Error(`Unknown generated room: ${id}`);
    return roomCase.room;
};

describe("furniture selection", () => {
    it.each([
        ["facing", 2800],
        ["side-door", 2800],
        ["corner-door", 2800],
        // The designer's TV distance and windows take 200 mm more of the run here.
        ["radiator", 2600],
        ["two-windows", 2600],
        ["long-window", 2400],
    ] as const)(
        "offers a full set without narrowing the kitchen aisle in %s",
        (opening, knownLength) => {
            const room = {
                ...generatedRoom(`GEN-kitchen-living-3800x6000-${opening}`),
                fixedFurniture: undefined,
            };
            const result = furnishRoom(room, "kitchen-living");
            const shorter = result.shorterKitchen!;
            expect(Math.max(result.kitchenZone!.run.width, result.kitchenZone!.run.depth)).toBe(
                3000,
            );
            expect(
                Math.max(shorter.kitchenZone.run.width, shorter.kitchenZone.run.depth),
            ).toBeGreaterThanOrEqual(knownLength);
            expect(
                Math.max(shorter.kitchenZone.run.width, shorter.kitchenZone.run.depth),
            ).toBeLessThan(3000);
            const expected = selectionInstances(fullFurnitureSet("kitchen-living", 17.4));
            expect(shorter.placements.map((p) => p.instanceId).sort()).toEqual(
                expected.map((p) => p.instanceId).sort(),
            );
            for (const { kitchenZone: zone, placements } of [result, shorter]) {
                const { run, passage } = zone!;
                expect(Math.min(passage.width, passage.depth)).toBe(1200);
                expect(Math.max(passage.width, passage.depth)).toBe(Math.max(run.width, run.depth));
                expect(
                    placements
                        .flatMap(getWorldBodyRects)
                        .some((body) => rectsIntersect(body, passage)),
                ).toBe(false);
                const actual = withKitchenZone(room, zone!);
                expect(
                    validateLayout(actual, placements, { tvTargetCategory: "living" }).valid,
                ).toBe(true);
                expect(
                    analyzeConnectedAccess(
                        actual,
                        placements,
                        MIN_CONNECTED_PASSAGE_WIDTH,
                        "full-width",
                    ),
                ).toMatchObject({
                    applicable: true,
                    connected: true,
                });
            }
        },
        60_000,
    );

    it.each([
        "GEN-bedroom-4200x5400-l-shape",
        "GEN-living-5000x6000-facing",
        "GEN-kitchen-living-4000x5000-side-door",
        "GEN-kitchen-living-4000x5000-two-windows",
        "GEN-kitchen-living-4500x5500-two-windows",
        "GEN-kitchen-living-4500x5500-l-shape",
        "GEN-kitchen-living-4000x7000-l-shape",
        "GEN-living-3800x5600-facing",
        "GEN-kitchen-living-5000x6000-l-shape",
    ])(
        "places the original set with connected access in %s",
        (id) => {
            const room = { ...generatedRoom(id), fixedFurniture: undefined };
            const kind = id.startsWith("GEN-kitchen")
                ? "kitchen-living"
                : id.startsWith("GEN-bedroom")
                  ? "bedroom"
                  : "living";
            const original = kind === "kitchen-living" ? kitchenZoneCandidates(room)[0] : undefined;
            const reserved = original
                ? original.run.width * original.run.depth +
                  original.passage.width * original.passage.depth
                : 0;
            const expected = selectionInstances(
                fullFurnitureSet(kind, (getRoomArea(room) - reserved) / 1_000_000),
            );
            const result = furnishRoom(room, kind);
            expect(result.rung).toBe(0);
            expect(result.step.changes).toEqual([]);
            const placed = result.placements.map(({ instanceId, definitionId, width, depth }) => ({
                instanceId,
                definitionId,
                width,
                depth,
            }));
            expect(placed).toHaveLength(expected.length);
            for (const { instanceId, definitionId, width, depth } of expected)
                expect(placed).toContainEqual({ instanceId, definitionId, width, depth });
            const zone = result.kitchenZone;
            const actual = zone ? withKitchenZone(room, zone) : room;
            if (original) {
                expect(zone).toBeTruthy();
                expect(zone!.run.width * zone!.run.depth).toBe(
                    original.run.width * original.run.depth,
                );
                expect(Math.min(zone!.passage.width, zone!.passage.depth)).toBe(1200);
            }
            for (const variant of result.variants) {
                expect(validateLayout(actual, variant.placements).valid).toBe(true);
                expect(
                    analyzeConnectedAccess(
                        actual,
                        variant.placements,
                        MIN_CONNECTED_PASSAGE_WIDTH,
                        "full-width",
                    ),
                ).toMatchObject({ applicable: true, connected: true });
            }
        },
        60_000,
    );

    it("starts from what the room is for", () => {
        expect(fullFurnitureSet("bedroom", 15)[0].definitionId).toBe("double-bed");
        expect(fullFurnitureSet("living", 18)[0].definitionId).toBe("sofa-three");
        expect(fullFurnitureSet("office", 9)[0].definitionId).toBe("desk");
    });

    it("follows the brief", () => {
        const ids = (pieces: { definitionId: string }[]) => pieces.map((item) => item.definitionId);

        expect(ids(fullFurnitureSet("living", 18, { watchesTv: false }))).not.toContain("tv");
        expect(ids(fullFurnitureSet("living", 18, { pets: ["dog"] }))).toContain("pet-bed");
        expect(ids(fullFurnitureSet("children", 12, { childrenAges: [1] }))[0]).toBe("cradle");
        expect(ids(fullFurnitureSet("children", 12, { childrenAges: [4] }))).not.toContain("desk");
        expect(fullFurnitureSet("children", 12, { childrenAges: [9, 10] })).toEqual(
            expect.arrayContaining([
                { definitionId: "single-bed", count: 1 },
                { definitionId: "child-bed", count: 1 },
            ]),
        );
    });

    it("fits a 1350 mm wardrobe beside the entrance on the original Ryazansky plan", () => {
        const room: Room = {
            width: 2850,
            depth: 5350,
            wallThickness: 100,
            geometry: {
                version: 1,
                kind: "orthogonal",
                vertices: [
                    [0, 0],
                    [2850, 0],
                    [2850, 5350],
                    [0, 5350],
                    [0, 3700],
                    [1750, 3700],
                    [1750, 950],
                    [0, 950],
                ].map(([x, y], index) => ({ id: `v${index + 1}`, x, y })),
            },
            doors: [
                {
                    id: "door-5",
                    segmentId: "segment-v3",
                    wall: "bottom",
                    offset: 1420,
                    width: 1010,
                    clearanceDepth: 900,
                    hinge: "start",
                    swingDirection: "inward",
                    doorKind: "room",
                },
            ],
            windows: [],
        };
        const result = furnishRoom(room, "hallway");
        expect(result.status).toBe("furnished");
        expect(result.placements).toHaveLength(1);
        const [wardrobe] = result.placements;
        expect(wardrobe).toMatchObject({ width: 1350, depth: 600, rotation: 180 });
        const freeInFront = { x: wardrobe.x, y: wardrobe.y - 1050, width: 1350, depth: 1050 };
        expect(rectInsideRoomGeometry(freeInFront, room)).toBe(true);
        for (const obstacle of getDoorFurnitureObstacles(room.doors[0], room))
            expect(rectsIntersect(obstacle, freeInFront)).toBe(false);
        expect(validateLayout(room, result.placements).valid).toBe(true);
        const access = analyzeConnectedAccess(room, result.placements);
        expect(access).toMatchObject({ applicable: true, connected: true });
        expect(access.reachableUsableCellCount).toBeGreaterThan(0);
    });

    it("tries catalogue and made-to-measure wardrobes in descending size, preserving their count", () => {
        const pieces = wardrobesFor(4600, [
            { lengthMm: 2500, reason: "верхняя одежда в два яруса" },
            { lengthMm: 2700, reason: "размер из анкеты" },
        ]);
        const steps = selectionLadderFrom("hallway", pieces);
        expect(steps.map(({ pieces: [item] }) => item.size?.width)).toEqual([
            2300, 2000, 1500, 1350, 1250, 900, 700, 600,
        ]);
        expect(steps.every(({ pieces: [item] }) => item.count === 2)).toBe(true);
        expect(steps[3].changes.at(-1)?.reason).toBe("размер из анкеты");
        expect(steps.at(-1)?.pieces[0]).toMatchObject({
            definitionId: "wardrobe-small",
            size: { width: 600, depth: 450 },
        });
    });

    it("gives way step by step and never drops the main piece", () => {
        const ladder = selectionLadder("bedroom", 15);

        expect(ladder[0].changes).toEqual([]);
        ladder.forEach((step, index) => {
            expect(["double-bed", "single-bed"]).toContain(step.pieces[0].definitionId);
            expect(step.changes).toHaveLength(index);
        });
        expect(ladder[1].pieces[0].size).toEqual({ width: 1600, depth: 2000 });
        expect(ladder.at(-2)?.pieces).toEqual([
            { definitionId: "double-bed", count: 1, size: { width: 1400, depth: 2000 } },
        ]);
        expect(ladder.at(-1)?.pieces).toEqual([{ definitionId: "single-bed", count: 1 }]);
    });

    it("never makes a piece larger on the way down", () => {
        const ladder = selectionLadder("children", 12);

        for (const step of ladder)
            for (const change of step.changes)
                if (change.kind === "smaller" && change.definitionId === "single-bed")
                    throw new Error(`${change.from} → ${change.to}`);
    });

    it("passes a chosen size to the solver", () => {
        const [bed] = selectionInstances([
            { definitionId: "double-bed", count: 1, size: { width: 1600, depth: 2000 } },
        ]);

        expect(bed).toMatchObject({ priority: "required", width: 1600, depth: 2000 });
    });

    it("furnishes a bedroom where the catalogue's bed cannot stand", () => {
        const room = generatedRoom("GEN-bedroom-3300x3900-side-door");

        const result = furnishRoom(room, "bedroom");

        expect(result.status).toBe("furnished");
        expect(result.rung).toBeGreaterThan(0);
        expect(result.step.changes[0]).toMatchObject({
            kind: "smaller",
            definitionId: "double-bed",
        });
        expect(validateLayout(room, result.placements).valid).toBe(true);
        const bed = result.placements.find((placement) => placement.definitionId === "double-bed");
        expect(bed?.width).toBeLessThan(1800);
    });

    it("names every piece left out when nothing can stand", () => {
        const tiny = { width: 1200, depth: 1200, doors: [], windows: [], radiators: [] };

        const result = furnishRoom(tiny, "bedroom");

        expect(result.status).toBe("partial");
        expect(result.placements).toEqual([]);
        expect(result.unplaced.map((instance) => instance.definitionId)).toEqual(["single-bed"]);
    });

    it("keeps the full set where it fits", () => {
        const room = generatedRoom("GEN-office-3600x4200-facing");

        const result = furnishRoom(room, "office");

        expect(result).toMatchObject({ status: "furnished", rung: 0 });
        expect(result.step.changes).toEqual([]);
    });

    it("looks past the plans already shown, on the rung they came from", () => {
        const room = generatedRoom("GEN-bedroom-3300x3900-side-door");
        const first = furnishRoom(room, "bedroom");
        const shown = first.variants.map((variant) => variant.placements);

        const more = furnishRoom(room, "bedroom", {}, { excludedLayouts: shown, rung: first.rung });

        expect(more.rung).toBe(first.rung);
        expect(more.step).toEqual(first.step);
        for (const variant of more.variants)
            for (const layout of shown) {
                expect(areLayoutsNoticeablyDifferent(layout, variant.placements)).toBe(true);
                expect(areLayoutsStructurallyDifferent(room, layout, variant.placements)).toBe(
                    true,
                );
            }
        // Nothing new is said plainly: no fallback plan poses as a new one.
        if (!more.variants.length) expect(more.placements).toEqual([]);
        // Asking with every plan of the rung shown leaves nothing on that rung.
        const all = [...shown, ...more.variants.map((variant) => variant.placements)];
        const after = furnishRoom(room, "bedroom", {}, { excludedLayouts: all, rung: first.rung });
        for (const variant of after.variants)
            for (const layout of all)
                expect(areLayoutsStructurallyDifferent(room, layout, variant.placements)).toBe(
                    true,
                );
    });

    it("offers plans of the next rungs when the fitting rung has fewer than three", () => {
        const room = generatedRoom("GEN-bedroom-3300x3900-side-door");
        const plain = furnishRoom(room, "bedroom");

        const result = furnishRoom(room, "bedroom", {}, { alternatives: true });

        expect(result.variants).toEqual(plain.variants);
        expect(plain.alternatives).toBeUndefined();
        const alternatives = result.alternatives ?? [];
        expect(result.variants.length + alternatives.length).toBeLessThanOrEqual(3);
        if (result.variants.length < 3) expect(alternatives.length).toBeGreaterThan(0);
        for (const alternative of alternatives) {
            expect(alternative.rung).toBeGreaterThan(result.rung);
            // Each says what more it gives up.
            expect(alternative.step.changes.length).toBeGreaterThan(result.step.changes.length);
            expect(validateLayout(room, alternative.variant.placements).valid).toBe(true);
        }
    });

    describe("kitchen-living room", () => {
        const room: Room = {
            ...createDefaultRoom(5000, 6000),
            radiators: [
                {
                    id: "radiator",
                    wall: "top",
                    offset: 2000,
                    width: 1000,
                    depth: 100,
                    clearanceDepth: 300,
                },
            ],
        };

        it.each([1200, 1250])(
            "keeps the full set and a full-length kitchen in the Ryazansky kitchen (return at %i mm)",
            (wallReturn) => {
                const room: Room = {
                    width: 6200,
                    depth: 3300,
                    geometry: {
                        version: 1,
                        kind: "orthogonal",
                        vertices: [
                            [0, 0],
                            [6200, 0],
                            [6200, 3300],
                            [wallReturn, 3300],
                            [wallReturn, 2150],
                            [0, 2150],
                        ].map(([x, y], index) => ({ id: `v${index + 1}`, x, y })),
                    },
                    doors: [],
                    windows: [
                        {
                            id: "window-2",
                            wall: "right",
                            segmentId: "segment-v2",
                            offset: 1460,
                            width: 1630,
                        },
                    ],
                };
                const pieces = allocateApartmentBrief(
                    [{ signature: "k", kind: "kitchen-living", areaM2: 19.085 }],
                    { version: 1, adults: 2, children: 2, tv: "compact" },
                ).pieces.get("k");
                const result = furnishRoom(room, "kitchen-living", {}, { pieces });
                expect(result).toMatchObject({
                    status: "furnished",
                    rung: 0,
                    step: { changes: [] },
                });
                // The designer's rules (TV at 2735 mm or more, nothing over a
                // window) leave the first wall too tight for the set, so the
                // kitchen keeps its length on another wall.
                const zone = result.kitchenZone!;
                const original = kitchenZoneCandidates(room)[0];
                expect(Math.max(zone.run.width, zone.run.depth)).toBe(
                    Math.max(original.run.width, original.run.depth),
                );
                expect(Math.min(zone.passage.width, zone.passage.depth)).toBe(1200);
                expect(result.variants.length).toBeGreaterThan(0);
                for (const variant of result.variants) {
                    const ids = variant.placements.map((p) => p.definitionId).sort();
                    expect(ids).toEqual(
                        [
                            "sofa-three",
                            "tv",
                            "tv-console",
                            "coffee-table",
                            "bookcase",
                            "dining-rect-four",
                        ].sort(),
                    );
                    expect(
                        validateLayout(withKitchenZone(room, zone), variant.placements, {
                            tvTargetCategory: "living",
                        }).valid,
                    ).toBe(true);
                }
            },
        );

        it("reserves a kitchen run clear of the door, window and radiator", () => {
            const zones = kitchenZoneCandidates(room);

            expect(zones.length).toBeGreaterThan(0);
            for (const zone of zones) {
                const obstacles = [
                    ...room.doors.flatMap((door) => getDoorFurnitureObstacles(door, room)),
                    ...room.windows.map((window) => getWindowCurtainObstacle(window, room)),
                    ...room.radiators!.map((radiator) => getRadiatorBody(radiator, room)),
                ];
                for (const obstacle of obstacles) {
                    expect(rectsIntersect(obstacle, zone.run)).toBe(false);
                    expect(rectsIntersect(obstacle, zone.passage)).toBe(false);
                }
                expect(Math.max(zone.run.width, zone.run.depth)).toBeGreaterThanOrEqual(
                    KITCHEN_RUN_MIN_MM,
                );
            }
        });

        it("furnishes the living part around the kitchen", () => {
            const result = furnishRoom(room, "kitchen-living");

            expect(result.status).toBe("furnished");
            const zone = result.kitchenZone;
            if (!zone) throw new Error("No kitchen zone");
            expect(result.placements.map((placement) => placement.definitionId)).toContain(
                "sofa-three",
            );
            const reserved = {
                ...room,
                fixedFurniture: { bodies: [zone.run], passages: [zone.passage] },
            };
            expect(
                validateLayout(reserved, result.placements, { tvTargetCategory: "living" }).valid,
            ).toBe(true);
        });

        it("says so when no wall can take a kitchen", () => {
            const narrow = createDefaultRoom(1700, 1700);

            expect(kitchenZoneCandidates(narrow)).toEqual([]);
            expect(furnishRoom(narrow, "kitchen-living").kitchenZone).toBeNull();
        });
    });
});
