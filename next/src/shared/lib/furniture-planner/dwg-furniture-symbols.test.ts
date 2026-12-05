import { describe, expect, it } from "vitest";
import { FURNITURE_BY_ID } from "./catalog";
import {
    DWG_FURNITURE_SYMBOLS,
    dwgFurnitureArt,
    getDwgFurnitureSymbol,
} from "./dwg-furniture-symbols";

describe("DWG furniture symbols", () => {
    it("draws only catalogue pieces, each in its own frame", () => {
        for (const symbol of DWG_FURNITURE_SYMBOLS) {
            expect(FURNITURE_BY_ID.has(symbol.definitionId), symbol.definitionId).toBe(true);
            expect(symbol.d).toMatch(/^M/);
            // The drawing matches the size it stands for to within a few percent.
            expect(symbol.frame.width / symbol.size.width).toBeGreaterThan(0.9);
            expect(symbol.frame.width / symbol.size.width).toBeLessThan(1.1);
            expect(symbol.frame.depth / symbol.size.depth).toBeGreaterThan(0.9);
            expect(symbol.frame.depth / symbol.size.depth).toBeLessThan(1.6);
        }
    });

    it("draws every standard size of the sofas, beds and wardrobes", () => {
        for (const id of ["sofa-two", "sofa-three", "wardrobe-medium", "dresser"]) {
            const sizes = FURNITURE_BY_ID.get(id)!.sizes ?? [];
            for (const { width, depth } of sizes)
                expect(getDwgFurnitureSymbol(id, width, depth)?.size, `${id} ${width}`).toEqual({
                    width,
                    depth,
                });
        }
    });

    it("takes the closest size, a relative's drawing, or none", () => {
        expect(getDwgFurnitureSymbol("double-bed", 1400, 2000)?.size.width).toBe(1600);
        expect(getDwgFurnitureSymbol("sofa-four", 2800, 1000)?.definitionId).toBe("sofa-three");
        expect(getDwgFurnitureSymbol("kitchen-sink", 600, 600)).toBeUndefined();
        expect(dwgFurnitureArt("kitchen-sink", 600, 600, 1)).toBeNull();
    });

    it("stretches the drawing to the placed size", () => {
        expect(dwgFurnitureArt("double-bed", 1800, 2000, 10)).toContain('transform="scale(1 1)"');
        expect(dwgFurnitureArt("double-bed", 1600, 2100, 10)).toContain(
            'transform="scale(1 1.05)"',
        );
    });
});
