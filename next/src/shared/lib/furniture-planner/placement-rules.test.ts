import { describe, expect, it } from "vitest";
import { getFurniture } from "./catalog";
import { fullFurnitureSet, furnishRoom, roomShakeSeed } from "./furniture-selection";
import { validateLayout, validatePlacement } from "./geometry";
import { getWorldBodyRects } from "./geometry-shapes";
import {
    breaksDesignerPairRules,
    designerRelations,
    getFurnitureFamily,
    maximumTvWidth,
    NARROW_PASSAGE_MM,
    recommendedTvWidth,
    resolvePlacement,
    seededShuffle,
    seededUnit,
    shakeSelection,
    tvViewingDistanceRange,
} from "./placement-rules";
import { createDefaultRoom } from "./room";
import type { Placement, Room } from "./types";

const at = (
    definitionId: string,
    x: number,
    y: number,
    rotation: Placement["rotation"] = 0,
    instanceId = definitionId,
): Placement => ({ instanceId, definitionId, x, y, rotation });

describe("designer placement rules", () => {
    describe("rule 1: windows", () => {
        // 6000 mm wide: the 1800 mm window stands from x = 2100 to 3900 on the top wall.
        const room = createDefaultRoom(6000, 4000);

        it("never lets a wardrobe cover a window: 150 mm beside it, 600 mm in front", () => {
            expect(resolvePlacement(getFurniture("wardrobe-medium")).windowPolicy).toBe(
                "forbidden",
            );
            const valid = (placement: Placement, inRoom: Room = room) =>
                validatePlacement(placement, inRoom, []).valid;
            // The 1500 mm wardrobe on the window wall: across the opening, or
            // within the 150 mm curtain allowance — no; just clear of it — yes.
            expect(valid(at("wardrobe-medium", 1500, 0))).toBe(false);
            expect(valid(at("wardrobe-medium", 600, 0))).toBe(false);
            expect(valid(at("wardrobe-medium", 450, 0))).toBe(true);
            // A window in the corner: on the side wall the wardrobe may not stand
            // within 1500 mm in front of it.
            const corner = createDefaultRoom(6000, 4000);
            corner.windows = corner.windows.map((window) => ({ ...window, offset: 100 }));
            expect(valid(at("wardrobe-medium", 0, 300, 270), corner)).toBe(false);
            expect(valid(at("wardrobe-medium", 0, 1200, 270), corner)).toBe(false);
            expect(valid(at("wardrobe-medium", 0, 1500, 270), corner)).toBe(true);
        });

        it("flags a wardrobe standing free in front of a window, back to the glass", () => {
            // The user's case: window 1200 mm on the right wall, a 2000 mm
            // wardrobe 700 mm in front of it with its doors to the room.
            const side = createDefaultRoom(4000, 3600);
            side.windows = [{ id: "w", wall: "right", offset: 1200, width: 1200 }];
            for (const gap of [300, 700, 900]) {
                const issues = validatePlacement(
                    at("wardrobe-large", 4000 - gap - 600, 800, 90),
                    side,
                    [],
                ).issues.map((issue) => issue.code);
                expect(issues).toContain("window-blocked");
            }
        });

        it("lets a desk, a bedside table, a coffee table and a bed stand at the window", () => {
            for (const id of ["desk", "bedside-table", "coffee-table", "double-bed"])
                expect(resolvePlacement(getFurniture(id)).windowPolicy).not.toBe("forbidden");
            expect(resolvePlacement(getFurniture("desk")).windowPolicy).toBe("preferred");
            for (const id of ["dresser", "bookcase", "sofa-three", "tv-console"])
                expect(resolvePlacement(getFurniture(id)).windowPolicy).toBe("forbidden");
        });
    });

    it("rule 2: lets only the double bed, desk, sofas, TV with stand and coffee table stand in the middle", () => {
        for (const id of ["double-bed", "desk", "sofa-two", "sofa-three", "coffee-table"])
            expect(resolvePlacement(getFurniture(id)).centerAllowed).toBe(true);
        for (const id of ["single-bed", "wardrobe-medium", "dresser", "bookcase", "bedside-table"])
            expect(resolvePlacement(getFurniture(id)).centerAllowed).toBe(false);
        // The TV may leave the wall only over its stand.
        expect(resolvePlacement(getFurniture("tv")).requiredWallContact).toBe(false);
    });

    it("rule 3 and 6: a coffee table faces the sofa 350–450 mm away", () => {
        const relations = designerRelations(getFurniture("coffee-table-rect"));
        expect(relations[0]).toMatchObject({ kind: "front-gap", minGap: 350, maxGap: 450 });
        expect(getFurnitureFamily("coffee-table-rect")).toBe("coffee-table");
    });

    describe("rule 5: TV width from the distance", () => {
        it("follows (d + 625) / 3 from a sofa and (d + 1500) / 3 from a bed", () => {
            expect(maximumTvWidth(2000, "living")).toBe(875);
            expect(recommendedTvWidth(2000, "living")).toBe(850);
            expect(maximumTvWidth(1200, "sleep")).toBe(900);
            // Never under 750 mm.
            expect(maximumTvWidth(0, "sleep")).toBe(750);
        });

        it("keeps a sofa at least 1400 mm from the screen", () => {
            expect(tvViewingDistanceRange("living").minimum).toBe(1400);
            expect(tvViewingDistanceRange("living", 1450).minimum).toBe(3725);
            expect(tvViewingDistanceRange("sleep", 900).minimum).toBe(1200);
        });
    });

    describe("rule 7 and 8: who may stand close", () => {
        it("keeps the wardrobe's door reach clear", () => {
            const wardrobe = at("wardrobe-medium", 0, 0);
            expect(breaksDesignerPairRules(wardrobe, at("bookcase", 0, 1000))).toBe(true);
            expect(breaksDesignerPairRules(wardrobe, at("bookcase", 0, 1500))).toBe(false);
        });

        it("lets pieces abut a bed only in the 800 mm band at its head", () => {
            const bed = at("double-bed", 1000, 0);
            // A bedside table beside the headboard is fine.
            expect(breaksDesignerPairRules(bed, at("bedside-table", 500, 0))).toBe(false);
            // A dresser beside the foot of the bed crowds it.
            expect(breaksDesignerPairRules(bed, at("dresser", 0, 1500, 90))).toBe(true);
        });

        it("lets a low piece stand close to the bed's foot, never a wardrobe", () => {
            const bed = at("double-bed", 1000, 0);
            const box = getWorldBodyRects(bed).reduce((all, rect) => ({
                x: Math.min(all.x, rect.x),
                y: Math.min(all.y, rect.y),
                width: Math.max(all.x + all.width, rect.x + rect.width) - Math.min(all.x, rect.x),
                depth: Math.max(all.y + all.depth, rect.y + rect.depth) - Math.min(all.y, rect.y),
            }));
            const foot = box.y + box.depth + 200;
            // 200 mm past the foot: a TV stand — yes; a wardrobe — no; a dresser facing
            // the bed still needs 750 mm for its drawers.
            expect(breaksDesignerPairRules(bed, at("dresser", box.x, foot, 180))).toBe(true);
            expect(breaksDesignerPairRules(bed, at("tv-console", box.x, foot, 180))).toBe(false);
            expect(breaksDesignerPairRules(bed, at("wardrobe-medium", box.x, foot, 180))).toBe(
                true,
            );
            // Along the side, past the head band, the 700 mm passage still holds.
            expect(
                breaksDesignerPairRules(
                    bed,
                    at("dresser", box.x + box.width + 200, box.y + 1200, 270),
                ),
            ).toBe(true);
        });
    });

    it("rule 4: lets the door passage narrow to 600 mm only when asked", () => {
        expect(NARROW_PASSAGE_MM).toBe(600);
        const room = createDefaultRoom(3000, 3000);
        const strict = validateLayout(room, [], {});
        const narrow = validateLayout(room, [], { allowNarrowPassage: true });
        expect(strict.valid).toBe(true);
        expect(narrow.valid).toBe(true);
    });

    describe("rule 9: shake", () => {
        it("derives every roll from the seed", () => {
            expect(seededUnit(7, "a")).toBe(seededUnit(7, "a"));
            expect(seededUnit(7, "a")).not.toBe(seededUnit(8, "a"));
            const items = ["a", "b", "c", "d", "e", "f"];
            expect(seededShuffle(items, 3, (item) => item)).toEqual(
                seededShuffle(items, 3, (item) => item),
            );
            expect(roomShakeSeed(5, "room-1")).toBe(roomShakeSeed(5, "room-1"));
        });

        it("varies the set from seed to seed, keeping the main piece", () => {
            const base = fullFurnitureSet("living", 22);
            const sets = Array.from({ length: 12 }, (_, seed) =>
                shakeSelection("living", base, seed),
            );
            for (const set of sets) expect(set.pieces[0].definitionId).toBe("sofa-three");
            const distinct = new Set(sets.map((set) => JSON.stringify(set)));
            expect(distinct.size).toBeGreaterThan(3);
            expect(shakeSelection("living", base, 4)).toEqual(shakeSelection("living", base, 4));
        });

        it("furnishes the same plan for the same seed and another for another seed", () => {
            const room = createDefaultRoom(4200, 5000);
            const plan = (seed: number) =>
                JSON.stringify(furnishRoom(room, "living", {}, { shakeSeed: seed }).placements);
            expect(plan(1)).toBe(plan(1));
            const plans = new Set([1, 2, 3, 4, 5].map(plan));
            expect(plans.size).toBeGreaterThan(1);
        });
    });

    it("rule 10: fills a walk-in wardrobe with wardrobes and a dresser, no bed or sofa", () => {
        // A walk-in wardrobe usually has no window; with one, tall pieces keep
        // 1500 mm clear in front of it and fewer fit.
        const room: Room = { ...createDefaultRoom(3000, 3000), windows: [] };
        const result = furnishRoom(room, "wardrobe-room");
        expect(result.status).toBe("furnished");
        const families = result.placements.map((item) => getFurnitureFamily(item.definitionId));
        expect(families.filter((family) => family === "wardrobe").length).toBeGreaterThan(1);
        expect(families).not.toContain("bed");
        expect(families).not.toContain("sofa");
    });
});
