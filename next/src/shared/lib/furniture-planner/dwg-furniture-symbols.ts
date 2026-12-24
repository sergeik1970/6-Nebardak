import library from "./dwg-furniture-symbols.json";

/**
 * The designer's furniture symbols from «Мебель набор.dwg», built by
 * scripts/build-dwg-furniture-symbols.mjs. Each is SVG path data in the
 * piece's own millimetre frame at 0°: wall side along the top edge (y = 0),
 * front towards +y, as `backEdge: "top"` in assets.ts. Doors, a stool or a
 * chair the designer drew in front of the body may reach past the frame.
 */
export interface DwgFurnitureSymbol {
    definitionId: string;
    /** The catalogue size the drawing stands for. */
    size: { width: number; depth: number };
    /** The body's extent in the drawing, the box `d` is drawn in. */
    frame: { width: number; depth: number };
    d: string;
    /**
     * The piece's dimensions as the designer drew them, each
     * [ax, ay, bx, by, a'x, a'y, b'x, b'y, value]: the two extension origins,
     * the dimension line's ends and the figure shown.
     */
    dims: number[][];
}

export const DWG_FURNITURE_SYMBOLS: DwgFurnitureSymbol[] = library.symbols;

type Point = { x: number; y: number };

/** One of a piece's dimensions in its own frame (before rotation), in millimetres. */
export interface DwgFurnitureDimension {
    /** Where the two extension lines start, on the piece. */
    origins: [Point, Point];
    /** The dimension line's ends. */
    line: [Point, Point];
    value: number;
}

/** Pieces the library does not draw, shown with a close relative's symbol. */
const STAND_INS: Record<string, string> = {
    "sofa-four": "sofa-three",
    "child-bed": "single-bed",
};

const sizeDistance = (symbol: DwgFurnitureSymbol, width: number, depth: number) =>
    Math.abs(Math.log(width / symbol.size.width)) + Math.abs(Math.log(depth / symbol.size.depth));

/** The library's drawing of a piece: its own size, else the closest one. */
export const getDwgFurnitureSymbol = (
    definitionId: string,
    width: number,
    depth: number,
): DwgFurnitureSymbol | undefined => {
    const id = DWG_FURNITURE_SYMBOLS.some((symbol) => symbol.definitionId === definitionId)
        ? definitionId
        : STAND_INS[definitionId];
    if (!id || !(width > 0) || !(depth > 0)) return undefined;
    return DWG_FURNITURE_SYMBOLS.filter((symbol) => symbol.definitionId === id).reduce<
        DwgFurnitureSymbol | undefined
    >(
        (best, symbol) =>
            !best || sizeDistance(symbol, width, depth) < sizeDistance(best, width, depth)
                ? symbol
                : best,
        undefined,
    );
};

const n = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * The symbol as SVG markup for a piece `width` × `depth` mm in its own frame
 * (before rotation), stretched from the drawing to the placed size; null when
 * the library has no drawing of it. `strokeWidth` is in the same millimetres.
 */
export const dwgFurnitureArt = (
    definitionId: string,
    width: number,
    depth: number,
    strokeWidth: number,
): string | null => {
    const symbol = getDwgFurnitureSymbol(definitionId, width, depth);
    if (!symbol) return null;
    const sx = width / symbol.frame.width;
    const sy = depth / symbol.frame.depth;
    // A stretch is small (sizes stay near the drawn ones), so the mean keeps the line weight.
    return `<path d="${symbol.d}" transform="scale(${n(sx)} ${n(sy)})" fill="none" stroke-width="${n(strokeWidth / Math.sqrt(sx * sy))}"/>`;
};

/**
 * The library's dimensions of a piece `width` × `depth` mm, stretched with
 * its drawing. A dimension across the whole piece reads the placed size; any
 * other keeps the designer's figure unless the drawing is stretched noticeably.
 */
export const dwgFurnitureDimensions = (
    definitionId: string,
    width: number,
    depth: number,
): DwgFurnitureDimension[] => {
    const symbol = getDwgFurnitureSymbol(definitionId, width, depth);
    if (!symbol) return [];
    const sx = width / symbol.frame.width;
    const sy = depth / symbol.frame.depth;
    const at = (x: number, y: number): Point => ({ x: x * sx, y: y * sy });
    return symbol.dims.map(([ax, ay, bx, by, lax, lay, lbx, lby, value]) => {
        const horizontal = Math.abs(lby - lay) < Math.abs(lbx - lax);
        const span = horizontal ? Math.abs(lbx - lax) : Math.abs(lby - lay);
        const extent = horizontal ? symbol.frame.width : symbol.frame.depth;
        const stretch = horizontal ? sx : sy;
        const shown =
            Math.abs(span - extent) <= 15
                ? Math.round(horizontal ? width : depth)
                : Math.abs(stretch - 1) < 0.02
                  ? value
                  : Math.round((value * stretch) / 5) * 5;
        return {
            origins: [at(ax, ay), at(bx, by)],
            line: [at(lax, lay), at(lbx, lby)],
            value: shown,
        };
    });
};
