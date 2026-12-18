import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FURNITURE_CATALOG, getRotatedGeometry, type Rect } from "@/shared/lib/furniture-planner";
import FurnitureSymbol from "./FurnitureSymbol";

interface Piece {
    id: string;
    rects: Rect[];
    width: number;
    depth: number;
}

const fromCatalog = (definitionId: string): Piece | null => {
    const definition = FURNITURE_CATALOG.find((item) => item.id === definitionId);
    if (!definition) return null;
    const geometry = getRotatedGeometry(definition, 0);
    return {
        id: definitionId,
        rects: geometry.bodyRects,
        width: geometry.width,
        depth: geometry.depth,
    };
};

/**
 * Pieces being added to the catalogue alongside this change. They are drawn
 * by id, so their symbols are checked here whether or not catalog.ts lists
 * them yet; once it does, the catalogue's own geometry is used.
 */
const NEW_PIECES: Piece[] = [
    { id: "baby-cot", width: 1250, depth: 650 },
    { id: "sofa-four", width: 2800, depth: 1000 },
].map(
    ({ id, width, depth }) =>
        fromCatalog(id) ?? { id, width, depth, rects: [{ x: 0, y: 0, width, depth }] },
);

const markup = (piece: Piece, variant?: "plan" | "drawing") =>
    renderToStaticMarkup(
        <svg>
            <FurnitureSymbol
                definitionId={piece.id}
                rects={piece.rects}
                width={piece.width}
                depth={piece.depth}
                variant={variant}
            />
        </svg>,
    );

const count = (svg: string, tags = "rect|path|circle|ellipse|polygon|image") =>
    (svg.match(new RegExp(`<(${tags})\\b`, "g")) ?? []).length;

const catalogue = FURNITURE_CATALOG.map((definition) => fromCatalog(definition.id)!);

describe("furniture plan symbols", () => {
    // A plain dining table is the one piece drawn as its outline alone.
    it.each(catalogue.filter((piece) => piece.id !== "dining-table"))(
        "draws $id as an image or in lines, not as a bare block",
        (piece) => {
            expect(count(markup(piece))).toBeGreaterThan(1);
        },
    );

    it.each(
        [...catalogue, ...NEW_PIECES.filter((piece) => !fromCatalog(piece.id))].filter(
            (piece) => piece.id !== "dining-table",
        ),
    )("draws $id for a drawing sheet in lines of its own", (piece) => {
        const svg = markup(piece, "drawing");
        expect(svg).not.toContain("<image");
        expect(count(svg, "rect|path|circle|ellipse|polygon")).toBeGreaterThan(1);
        // Not the plain fallback an unknown id gets: one rounded box per body rectangle.
        const fallback = markup({ ...piece, id: "unknown-piece" }, "drawing");
        const shapesOnly = (value: string) => value.replace(/data-furniture-symbol="[^"]*"/, "");
        expect(shapesOnly(svg)).not.toBe(shapesOnly(fallback));
    });

    it("keeps the designer image on the canvas", () => {
        const bed = catalogue.find((piece) => piece.id === "double-bed")!;
        expect(markup(bed)).toContain("<image");
        expect(markup(bed, "drawing")).not.toContain("<image");
    });

    it("turns each run of a walk-in wardrobe to face the passage", () => {
        const walkIn = catalogue.find((piece) => piece.id === "walk-in-u")!;
        const svg = markup(walkIn, "drawing");
        // The back run faces down as drawn; the side runs face each other.
        expect(svg).toContain("rotate(-90)");
        expect(svg).toContain("rotate(90)");
    });

    it("draws a four-seat sofa with four seat cushions and a cot with bars", () => {
        const [cot, sofa] = NEW_PIECES;
        // Outline, two arms, then a back and a seat cushion per place.
        expect(count(markup(sofa, "drawing"), "rect")).toBe(3 + 4 * 2);
        expect(count(markup(cot, "drawing"), "path")).toBeGreaterThan(8);
    });
});
