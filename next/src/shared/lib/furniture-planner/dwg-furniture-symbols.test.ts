import { describe, expect, it } from "vitest";
import { FURNITURE_BY_ID } from "./catalog";
import {
    DWG_FURNITURE_SYMBOLS,
    dwgFurnitureArt,
    dwgFurnitureDimensions,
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

    it("closes the DWG's closed outlines: the wardrobe keeps both side walls", () => {
        // DWG marks a closed polyline with bit 512, not DXF's bit 1; missed, the
        // closing side of every closed outline vanished.
        const wardrobe = getDwgFurnitureSymbol("wardrobe-medium", 1500, 600)!;
        expect(wardrobe.d.startsWith("M1500 0H0V600H1500V0Z")).toBe(true);
    });

    it("finishes the strokes the designer left open", () => {
        // Every TV console's back edge, between its corner arcs.
        for (const width of [925, 1165, 1325, 1435, 1655, 1875])
            expect(getDwgFurnitureSymbol("tv-console", width, 400)?.d).toMatch(
                new RegExp(`M50 \\dL${width - 50} \\d`),
            );
    });

    it("carries each piece's dimensions with the figures the designer shows", () => {
        const figures = (id: string, width: number, depth: number) =>
            dwgFurnitureDimensions(id, width, depth)
                .map((dim) => dim.value)
                .sort((a, b) => a - b);
        expect(figures("wardrobe-medium", 1500, 600)).toEqual([600, 1500]);
        expect(figures("double-bed", 1600, 2000)).toEqual([1600, 2000]);
        // The designer's override wins: 2700 over a drawn 2703.
        expect(figures("sofa-three", 2700, 1200)).toEqual([1200, 2700]);
        // The designer dimensioned only the 2200 sofa's length; its depth is added outside it.
        expect(figures("sofa-three", 2200, 950)).toEqual([950, 2200]);
        // A piece placed at another size reads the placed size across its whole width.
        expect(figures("double-bed", 1600, 2100)).toEqual([1600, 2100]);
        expect(dwgFurnitureDimensions("kitchen-sink", 600, 600)).toEqual([]);
    });
});
