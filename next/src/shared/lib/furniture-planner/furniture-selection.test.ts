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
    type FurnishOptions,
    type SelectedPiece,
} from "./furniture-selection";
import {
    MIN_CONNECTED_PASSAGE_WIDTH,
    analyzeConnectedAccess,
    connectedPassageWidth,
    getDoorFurnitureObstacles,
    getRotatedGeometry,
    getWorldBodyRects,
    getRadiatorBody,
    getWindowCurtainObstacle,
    hasFurnishingAccess,
    rectsIntersect,
    validateLayout,
} from "./geometry";
import { searchFullSet } from "./full-set-search";
import { solveRoomFromMainPiece } from "./solver";
import { allocateApartmentBrief, wardrobesFor, type ApartmentBrief } from "./apartment-brief";
import { getRoomArea, rectInsideRoomGeometry } from "./room-geometry";
import { areLayoutsNoticeablyDifferent, areLayoutsStructurallyDifferent } from "./layout-identity";
import { getFurniture } from "./catalog";
import { createDefaultRoom } from "./room";
import type { LayoutPreferences, Placement, Room } from "./types";
import { ROOM_LAB_GENERATED_CASES } from "./room-lab";
import { getDrawRoomRegions } from "./room-regions";
import { buildRegionSolverRoom } from "@/shared/pages/DrawRoom/auto-layout";
import { createRectTemplateRoom } from "@/shared/pages/DrawRoom/room-template";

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

    it("makes wardrobes smaller before the desk and the dressing table go", () => {
        const pieces = allocateApartmentBrief(
            [{ signature: "r", kind: "bedroom" as const, areaM2: 15 }],
            { version: 1, adults: 2, desks: 1, dressingTable: true },
        ).pieces.get("r")!;
        const holds = (step: { pieces: { definitionId: string }[] }, id: string) =>
            step.pieces.some((item) => item.definitionId === id);
        const wardrobe = (step: ReturnType<typeof selectionLadderFrom>[number]) => {
            const item = step.pieces.find(({ definitionId }) =>
                definitionId.startsWith("wardrobe-"),
            );
            return item && (item.size?.width ?? 2000);
        };
        const ladder = selectionLadderFrom("bedroom", pieces);
        const both = ladder.filter((step) => holds(step, "desk"));
        const oneTable = ladder.filter(
            (step) => !holds(step, "desk") && holds(step, "dressing-table"),
        );
        const none = ladder.filter((step) => !holds(step, "dressing-table"));

        expect([...both, ...oneTable, ...none]).toEqual(ladder);
        // The dresser nobody asked for goes first, then the wardrobe shrinks, down to 900 mm.
        for (const phase of [both, oneTable]) {
            expect(phase.at(-1)!.pieces.map((item) => item.definitionId)).not.toContain("dresser");
            expect(wardrobe(phase[0])).toBe(2000);
            expect(wardrobe(phase.at(-1)!)).toBe(900);
            // A couple's bed is not cut to 1400 mm for a table.
            for (const step of phase) expect(step.pieces[0].size?.width ?? 1800).not.toBe(1400);
        }
        // Tables that cannot stand anyway cost the wardrobe nothing: it starts over in full.
        expect(none[0].changes.map((change) => change.definitionId)).toEqual([
            "double-bed",
            "desk",
            "dressing-table",
        ]);
        expect(wardrobe(none[0])).toBe(2000);
        expect(holds(none[0], "dresser")).toBe(true);
    });

    it("keeps the tables when the person pins the bed and asks again", () => {
        const room: Room = {
            width: 3600,
            depth: 4500,
            doors: [
                {
                    id: "door",
                    wall: "bottom",
                    offset: 400,
                    width: 800,
                    clearanceDepth: 800,
                    hinge: "start",
                },
            ],
            windows: [{ id: "window", wall: "top", offset: 1100, width: 1400 }],
            radiators: [],
        };
        const pieces = allocateApartmentBrief(
            [{ signature: "r", kind: "bedroom" as const, areaM2: 16.2 }],
            { version: 1, adults: 1, tv: "none", desks: 1, dressingTable: true, storage: {} },
        ).pieces.get("r")!;
        const options = { pieces, alternatives: true, allowNarrowPassage: true };
        const first = furnishRoom(room, "bedroom", {}, options);
        const bed = first.placements.find((item) => item.definitionId === "double-bed")!;
        const pinned = furnishRoom(room, "bedroom", {}, { ...options, mainAt: bed });

        for (const result of [first, pinned]) {
            expect(result.rung).toBeGreaterThan(0);
            expect(result.placements.map((item) => item.definitionId)).toEqual(
                expect.arrayContaining(["desk", "dressing-table"]),
            );
        }
        // The same rung again is the same set, so «Сгенерировать ещё» stays true to the plan shown.
        const more = furnishRoom(
            room,
            "bedroom",
            {},
            { ...options, excludedLayouts: [first.placements], rung: first.rung },
        );
        expect(more.step).toEqual(first.step);
    }, 60_000);

    /** A room from the rectangle template, cut out as the planner cuts it, and its set by the brief. */
    const templateRoom = (
        width: number,
        depth: number,
        brief: Omit<ApartmentBrief, "version">,
        kind: "bedroom" | "kitchen-living" = "bedroom",
    ) => {
        const building = createRectTemplateRoom(width, depth, 100, 10);
        const [region] = getDrawRoomRegions(building);
        const cut = buildRegionSolverRoom(building, region);
        if (cut.status !== "ready") throw new Error(cut.message);
        const pieces = allocateApartmentBrief(
            [
                {
                    signature: "r",
                    kind,
                    areaM2: region.areaSquareMillimeters / 1_000_000,
                },
            ],
            { version: 1, tv: "none", ...brief },
        ).pieces.get("r")!;
        const run = (options: FurnishOptions = {}) =>
            furnishRoom(cut.room, kind, {}, { pieces, alternatives: true, ...options });
        return { room: cut.room, pieces, run };
    };
    const ids = (placements: { definitionId: string }[]) =>
        placements.map((item) => item.definitionId);
    const wardrobes = (placements: Placement[]) =>
        placements
            .filter((item) => item.definitionId.startsWith("wardrobe-"))
            .map((item) => item.width ?? getFurniture(item.definitionId).body.rects[0].width);

    it("starts from the bed, and from the wardrobe when that finds no plan", () => {
        // No bedside tables: nothing stands beside the bed, so a wardrobe is packed first.
        const couple = templateRoom(3200, 4100, {
            adults: 2,
            desks: 1,
            dressingTable: true,
            bedsideTables: "none",
        }).run();
        expect(ids(couple.placements)).toEqual(expect.arrayContaining(["desk", "dressing-table"]));

        const alone = templateRoom(3600, 3600, { adults: 1, desks: 1, bedsideTables: "none" });
        const plan = alone.run();
        expect(ids(plan.placements)).toContain("desk");
        expect(wardrobes(plan.placements)).toEqual([1500]);
        expect(plan.variants[0].profile.label).toMatch(/^Кровать 2-местная /);

        // From the wardrobe alone this room holds only one of 900 mm.
        const byTheBed = templateRoom(3400, 3800, {
            adults: 1,
            desks: 1,
            bedsideTables: "none",
        }).run();
        expect(byTheBed.rung).toBe(0);
        expect(ids(byTheBed.placements)).toEqual(
            expect.arrayContaining(["desk", "wardrobe-medium"]),
        );
    }, 60_000);

    it.each([
        ["a couple's desk", 3400, 4400, { adults: 2, desks: 1 }, ["desk"]],
        [
            "a couple's desk and dressing table beside wardrobes by belongings",
            3400,
            4400,
            { adults: 2, desks: 1, dressingTable: true, storage: {} },
            ["desk", "dressing-table"],
        ],
        ["one adult's desk", 3200, 4100, { adults: 1, desks: 1 }, ["desk"]],
    ] as const)(
        "looks wider before a table goes: %s",
        (_, width, depth, brief, tables) => {
            const { room, run } = templateRoom(width, depth, brief);
            const result = run();

            expect(ids(result.placements)).toEqual(expect.arrayContaining([...tables]));
            expect(validateLayout(room, result.placements, {}).valid).toBe(true);
            expect(result.variants[0].profile.label).toMatch(/^Кровать 2-местная /);
        },
        60_000,
    );

    it.each([
        ["1500", 3400, 4400, { adults: 1, desks: 1, storage: {} }, [1500, 1500]],
        ["1350", 3200, 4100, { adults: 1, dressingTable: true, storage: {} }, [1350, 1350]],
        // The largest are tried by themselves, not only a size or two above the smallest.
        ["2200", 3400, 4800, { adults: 1, desks: 1, storage: {} }, [2200, 2200]],
        // Both tables find no place here: that long search must leave steps for one of them.
        ["900", 3000, 4600, { adults: 2, desks: 1, dressingTable: true, storage: {} }, [900, 900]],
    ] as const)(
        "keeps wardrobes as large as the table beside them allows: %s mm",
        (_, width, depth, brief, expected) => {
            const { placements } = templateRoom(width, depth, brief).run();

            expect(
                placements.some((item) => /^(desk|dressing-table)$/.test(item.definitionId)),
            ).toBe(true);
            expect(wardrobes(placements)).toEqual(expected);
        },
        60_000,
    );

    it("leaves no gap too narrow to use behind a wardrobe in the wider search's plan", () => {
        // The search itself leaves 100 mm behind the wardrobe here.
        const { room, run } = templateRoom(3600, 4000, { adults: 2, desks: 1 });
        const { placements } = run();
        const gapBehind = (item: Placement) => {
            const { width, depth } = getRotatedGeometry(
                getFurniture(item.definitionId),
                item.rotation,
                item,
            );
            return {
                0: item.y,
                90: room.width - item.x - width,
                180: room.depth - item.y - depth,
                270: item.x,
            }[item.rotation];
        };

        expect(ids(placements)).toContain("desk");
        expect(wardrobes(placements)).toHaveLength(1);
        expect(validateLayout(room, placements, {}).valid).toBe(true);
        for (const item of placements.filter((one) => one.definitionId.startsWith("wardrobe-"))) {
            const gap = gapBehind(item);
            expect(gap === 0 || gap > 400).toBe(true);
        }
    }, 60_000);

    const plansOf = ({ variants, alternatives = [] }: ReturnType<typeof furnishRoom>) =>
        [...variants, ...alternatives.map(({ variant }) => variant)].map(
            (variant) => variant.placements,
        );
    const narrow = { allowNarrowPassage: true };

    it("shakes the plan of the wider search too", () => {
        // The second seed finds no place for the desk: the plan without a shake stays.
        const { run } = templateRoom(3000, 3700, { adults: 1, desks: 1 });
        const [first, second] = [1, 2].map((shakeSeed) => run({ preferences: { shakeSeed } }));

        for (const { placements } of [first, second]) expect(ids(placements)).toContain("desk");
        expect(second.placements).not.toEqual(first.placements);
    }, 60_000);

    it("keeps, however shaken, the table the room keeps without a shake", () => {
        const { run } = templateRoom(4200, 3100, {
            adults: 2,
            desks: 1,
            dressingTable: true,
            storage: {},
        });

        for (const preferences of [{}, { shakeSeed: 1 }, { shakeSeed: 2 }])
            expect(ids(run({ preferences }).placements)).toContain("dressing-table");
    }, 60_000);

    it("offers no plan with a blocked way, on later rungs either", () => {
        const { room, run } = templateRoom(3600, 3600, { adults: 2 });
        const plans = plansOf(run({ allowNarrowPassage: true }));

        expect(plans).toHaveLength(3);
        for (const plan of plans)
            expect(hasFurnishingAccess(room, plan, connectedPassageWidth(narrow))).toBe(true);
    });

    it("searches 600 mm passages as far as 700 mm ones", () => {
        const { run } = templateRoom(4400, 3400, { adults: 2 });

        expect(plansOf(run({ allowNarrowPassage: true }))).toHaveLength(3);
    });

    it("puts a plan with 700 mm passages before one that needs 600 mm", () => {
        const { room, run } = templateRoom(3000, 3400, { adults: 1 });
        const usual = run();
        const result = run({ allowNarrowPassage: true });

        expect(result.rung).toBe(usual.rung);
        expect(validateLayout(room, result.placements, {}).valid).toBe(true);
        expect(hasFurnishingAccess(room, result.placements)).toBe(true);
    });

    it("moves the kitchen to a wall that keeps 700 mm passages before it narrows them", () => {
        const { room, run } = templateRoom(4200, 4600, { adults: 2 }, "kitchen-living");
        const { kitchenZone, placements, rung } = run({ allowNarrowPassage: true });
        const around = withKitchenZone(room, kitchenZone!);

        expect(rung).toBe(0);
        expect(validateLayout(around, placements, {}).valid).toBe(true);
        expect(hasFurnishingAccess(around, placements)).toBe(true);
    }, 60_000);

    it("keeps the armchair that only a 600 mm passage leaves room for, and says what each plan holds", () => {
        const room: Room = {
            width: 5500,
            depth: 4800,
            doors: [
                {
                    id: "door",
                    wall: "bottom",
                    offset: 300,
                    width: 900,
                    clearanceDepth: 900,
                    hinge: "start",
                },
            ],
            windows: [{ id: "window", wall: "top", offset: 2000, width: 1500 }],
            radiators: [],
        };
        const { pieces } = templateRoom(5500, 4800, { adults: 2, tv: "large" }, "kitchen-living");
        const result = furnishRoom(
            room,
            "kitchen-living",
            {},
            { pieces, alternatives: true, allowNarrowPassage: true },
        );
        const armchairs = (list: { definitionId: string; count?: number }[]) =>
            list
                .filter((item) => item.definitionId === "armchair")
                .reduce((sum, item) => sum + (item.count ?? 1), 0);

        expect(armchairs(pieces)).toBe(1);
        expect(armchairs(result.placements)).toBe(1);
        for (const { step, variant } of [
            ...result.variants.map((one) => ({ step: result.step, variant: one })),
            ...(result.alternatives ?? []),
        ])
            expect(armchairs(variant.placements)).toBe(armchairs(step.pieces));
    }, 60_000);

    it("offers a couple no single bed while their own fits elsewhere", () => {
        const plans = plansOf(templateRoom(3200, 3200, { adults: 2 }).run());

        expect(plans).toHaveLength(3);
        for (const plan of plans) {
            expect(ids(plan)).toContain("double-bed");
            expect(wardrobes(plan)).toHaveLength(1);
        }
    });

    it("shows every place of the bed before a barer room when asked for more", () => {
        const { run } = templateRoom(2800, 3400, { adults: 2 });
        const shown: Placement[][] = [];
        let from: number | undefined;
        for (let round = 0; round < 3; round += 1) {
            const result = run({ rung: from, excludedLayouts: shown });
            shown.push(...plansOf(result));
            from = result.alternatives?.at(-1)?.rung ?? result.rung;
        }

        expect(shown.length).toBeGreaterThan(3);
        for (const plan of shown) {
            expect(ids(plan)).toContain("double-bed");
            expect(wardrobes(plan)).toHaveLength(1);
        }
    });

    it("looks for 700 mm and 600 mm passages in one search within its budget", () => {
        const { room, pieces } = templateRoom(2800, 4200, { adults: 1, desks: 1 });
        const instances = selectionInstances(pieces);
        const search = (preferences: LayoutPreferences, budget?: { left: number }) =>
            searchFullSet(room, instances, preferences, [], "standard", {
                wideFirst: true,
                budget,
            });
        const wide = search({})!;
        const tooFew = () => ({ left: wide.exploredNodes - 1 });

        // A plan with 600 mm turns up earlier here, and is taken only when nothing better does.
        expect(search(narrow)!.placements).toEqual(wide.placements);
        expect(search(narrow, tooFew())!.placements).not.toEqual(wide.placements);
        // The budget is what several searches share: the next one gets the rest.
        expect(search({}, tooFew())).toBeNull();
        const shared = { left: 2 * wide.exploredNodes - 1 };
        expect(search({}, shared)).not.toBeNull();
        expect(search({}, shared)).toBeNull();
    });

    it("remembers the bed's places only for the same bed, its set and wishes", () => {
        // The places are kept with the room: a set tried before must not change the next one's.
        const { room, pieces } = templateRoom(3400, 4200, { adults: 2 });
        const couple = selectionInstances(pieces);
        for (const [instances, preferences] of [
            [couple.filter((item) => item.definitionId !== "bedside-table"), {}],
            [couple, {}],
            [couple, { shakeSeed: 3 }],
            [
                couple.map((item) =>
                    item.definitionId === "double-bed"
                        ? { ...item, width: 1400, depth: 2000 }
                        : item,
                ),
                {},
            ],
        ] as const)
            expect(solveRoomFromMainPiece(room, instances, preferences)).toEqual(
                solveRoomFromMainPiece(structuredClone(room), instances, preferences),
            );
    });

    it("stops trying wardrobe after wardrobe when none of them moves the bed", () => {
        const { pieces } = templateRoom(4050, 4700, { adults: 2, desks: 1, tv: "compact" });
        const room: Room = {
            width: 4050,
            depth: 4700,
            geometry: {
                version: 1,
                kind: "orthogonal",
                vertices: [
                    [1450, 0],
                    [4050, 0],
                    [4050, 4700],
                    [0, 4700],
                    [0, 1400],
                    [1450, 1400],
                ].map(([x, y], index) => ({ id: `v${index + 1}`, x, y })),
            },
            doors: [
                {
                    id: "door-1",
                    segmentId: "segment-v4",
                    wall: "left",
                    offset: 490,
                    width: 800,
                    clearanceDepth: 800,
                    hinge: "end",
                },
                {
                    id: "door-2",
                    segmentId: "segment-v2",
                    wall: "right",
                    offset: 3150,
                    width: 800,
                    clearanceDepth: 800,
                    hinge: "end",
                },
            ],
            windows: [
                {
                    id: "window-1",
                    segmentId: "segment-v3",
                    wall: "bottom",
                    offset: 2150,
                    width: 1500,
                },
            ],
            radiators: [
                {
                    id: "radiator-1",
                    segmentId: "segment-v3",
                    wall: "bottom",
                    offset: 2480,
                    width: 850,
                    depth: 80,
                    clearanceDepth: 300,
                },
            ],
        };
        const { placements, rung, alternatives } = furnishRoom(
            room,
            "bedroom",
            {},
            { pieces, alternatives: true },
        );
        const steps = alternatives!.map((alternative) => alternative.rung);

        expect(ids(placements)).toContain("desk");
        // Four steps without the desk leave the bed where it was; then only the last is tried,
        // not the eight between: each takes about a second here.
        expect(steps).toHaveLength(2);
        expect(steps[1]).toBe(steps[0]);
        expect(steps[0]).toBeGreaterThan(rung + 8);
    }, 60_000);

    it("offers three plans although rungs for the tables stand between them", () => {
        const { run } = templateRoom(4200, 3600, { adults: 2, dressingTable: true, storage: {} });
        const first = run();
        const plans = [
            ...first.variants,
            ...(first.alternatives ?? []).map(({ variant }) => variant),
        ];

        expect(ids(first.placements)).toContain("dressing-table");
        expect(plans).toHaveLength(3);
        // «Сгенерировать ещё» finds more than nothing.
        const more = run({
            rung: first.rung,
            excludedLayouts: plans.map((plan) => plan.placements),
        });
        expect(more.variants.length + (more.alternatives?.length ?? 0)).toBeGreaterThan(0);
    }, 60_000);

    it("gives way around a pinned bed of the catalogue's size", () => {
        const room: Room = {
            width: 3600,
            depth: 4500,
            doors: [
                {
                    id: "door",
                    wall: "bottom",
                    offset: 400,
                    width: 800,
                    clearanceDepth: 800,
                    hinge: "start",
                },
            ],
            windows: [{ id: "window", wall: "top", offset: 1100, width: 1400 }],
            radiators: [],
        };
        const pieces = allocateApartmentBrief(
            [{ signature: "r", kind: "bedroom" as const, areaM2: 16.2 }],
            { version: 1, adults: 1, tv: "none", desks: 1, dressingTable: true },
        ).pieces.get("r")!;
        const bed: Placement = {
            instanceId: "pinned-main",
            definitionId: "double-bed",
            x: 0,
            y: 150,
            rotation: 0,
            width: 1800,
            depth: 2000,
        };
        const result = furnishRoom(
            room,
            "bedroom",
            {},
            {
                pieces: [{ ...pieces[0], size: { width: 1800, depth: 2000 } }, ...pieces.slice(1)],
                alternatives: true,
                mainAt: bed,
            },
        );

        expect(result.status).toBe("furnished");
        // The bed stays as pinned; the rest gives way.
        expect(result.placements).toContainEqual({ ...bed, instanceId: expect.any(String) });
        expect(result.step.changes.length).toBeGreaterThan(0);
        expect(result.step.changes.map((change) => change.definitionId)).not.toContain(
            "double-bed",
        );
    }, 60_000);

    it.each([
        ["one adult's desk", 3000, 3700, { adults: 1, desks: 1 }],
        ["a couple's desk", 3200, 4100, { adults: 2, desks: 1 }],
        [
            "a couple's desk and dressing table",
            3400,
            4400,
            { adults: 2, desks: 1, dressingTable: true, storage: {} },
        ],
    ] as const)(
        "never loses a table because 600 mm passages are allowed: %s",
        (_, width, depth, brief) => {
            const { run } = templateRoom(width, depth, brief);
            const tables = (options?: FurnishOptions) =>
                ids(run(options).placements).filter((id) => /^(desk|dressing-table)$/.test(id));

            expect(tables({ preferences: { allowNarrowPassage: true } }).length).toBe(
                tables().length,
            );
        },
        60_000,
    );

    it("never loses a plan with 700 mm passages because 600 mm ones are allowed", () => {
        const { run } = templateRoom(3600, 3600, { adults: 1, storage: {} });
        const usual = run();
        const narrow = run({ allowNarrowPassage: true });

        expect(wardrobes(usual.placements)).toEqual([1500, 1500]);
        expect(wardrobes(narrow.placements)).toEqual([1500, 1500]);
        expect(narrow.rung).toBeLessThanOrEqual(usual.rung);

        // Here the search of the whole set finds the plan, not the one from the bed.
        const couple = templateRoom(3300, 3900, { adults: 2 });
        expect(couple.run().rung).toBe(0);
        expect(couple.run({ allowNarrowPassage: true }).rung).toBe(0);
    }, 60_000);

    it("gives up a studio's sofa nobody asked for before the tables", () => {
        const studio = (brief: Omit<ApartmentBrief, "version">) =>
            allocateApartmentBrief(
                [{ signature: "r", kind: "bedroom" as const, areaM2: 22, studio: true }],
                { version: 1, adults: 1, desks: 1, dressingTable: true, ...brief },
            ).pieces.get("r")!;
        const lost = (pieces: SelectedPiece[]) =>
            selectionLadderFrom("bedroom", pieces).map((step) => ({
                tables: step.pieces.filter(({ definitionId }) =>
                    ["desk", "dressing-table"].includes(definitionId),
                ).length,
                sofa: step.pieces.some(({ definitionId }) => definitionId.startsWith("sofa-")),
                coffee: step.pieces.some(({ definitionId }) => definitionId === "coffee-table"),
            }));

        // Nobody asked for the sofa: both tables are tried without it before one of them goes.
        const unasked = lost(studio({}));
        const beforeTable = unasked.slice(
            0,
            unasked.findIndex((step) => step.tables < 2),
        );
        expect(beforeTable.at(-1)).toEqual({ tables: 2, sofa: false, coffee: false });

        // The person chose a sofa: a table goes first, and both come back once the sofa has gone.
        const asked = lost(studio({ sofaSeats: 2 }));
        const firstLoss = asked.findIndex((step) => step.tables < 2);
        expect(asked[firstLoss - 1]).toEqual({ tables: 2, sofa: true, coffee: true });
        const sofaGone = asked.findIndex((step) => !step.sofa);
        expect(asked[sofaGone - 1].tables).toBe(0);
        expect(asked[sofaGone].tables).toBe(2);
    });

    it("leaves the order to the person who ranked it", () => {
        const pieces = allocateApartmentBrief(
            [{ signature: "r", kind: "bedroom" as const, areaM2: 15 }],
            { version: 1, desks: 1, dressingTable: true },
        ).pieces.get("r")!;
        const ladder = selectionLadderFrom("bedroom", pieces, [
            "bed",
            "storage",
            "living",
            "work",
            "tv",
            "dressing",
        ]);

        // Ranked last, the dressing table goes first and the wardrobe keeps its size.
        expect(ladder[1].changes).toEqual([
            expect.objectContaining({ kind: "left-out", definitionId: "dressing-table" }),
        ]);
        expect(ladder[2].changes.at(-1)).toMatchObject({ definitionId: "desk" });
        ladder.forEach((step, index) => expect(step.changes).toHaveLength(index));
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

    it("names a plan by the bed even when nothing stands beside it", () => {
        const room = generatedRoom("GEN-bedroom-3300x3900-side-door");
        const result = furnishRoom(
            room,
            "bedroom",
            {},
            {
                // No bedside table and no dresser: the wardrobe is not what the room is for.
                pieces: [
                    { definitionId: "double-bed", count: 1, size: { width: 1400, depth: 2000 } },
                    { definitionId: "wardrobe-medium", count: 1 },
                    { definitionId: "bookcase", count: 1 },
                ],
                alternatives: true,
            },
        );
        const labels = [
            ...result.variants,
            ...(result.alternatives ?? []).map(({ variant }) => variant),
        ].map((variant) => variant.profile.label);

        expect(labels.length).toBeGreaterThan(1);
        for (const label of labels) expect(label).toMatch(/^Кровать 2-местная /);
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

    it("never offers a shown plan again when the whole set is searched anew", () => {
        const { room, run } = templateRoom(3300, 3900, { adults: 2 });
        const first = run();
        const shown = plansOf(first);
        for (let round = 0; round < 2; round += 1) {
            const more = plansOf(run({ rung: first.rung, excludedLayouts: shown }));
            for (const plan of more)
                for (const layout of shown)
                    expect(
                        areLayoutsNoticeablyDifferent(layout, plan) &&
                            areLayoutsStructurallyDifferent(room, layout, plan),
                    ).toBe(true);
            shown.push(...more);
        }
    }, 60_000);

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
