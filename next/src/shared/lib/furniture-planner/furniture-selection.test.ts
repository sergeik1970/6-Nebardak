import { describe, expect, it } from "vitest";
import {
    KITCHEN_RUN_MIN_MM,
    fullFurnitureSet,
    furnishRoom,
    kitchenZoneCandidates,
    selectionInstances,
    selectionLadder,
} from "./furniture-selection";
import {
    getDoorFurnitureObstacles,
    getRadiatorBody,
    getWindowCurtainObstacle,
    rectsIntersect,
    validateLayout,
} from "./geometry";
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
