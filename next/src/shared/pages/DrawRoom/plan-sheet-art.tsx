import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PlanSpecificationItem } from "@/shared/lib/furniture-planner";
import { furnitureGeometry } from "./furniture";
import FurnitureSymbol from "./FurnitureSymbol";

/**
 * The plan symbols as SVG text for the drawing sheets. Sheets take the line
 * drawings, never the designer pictures: a photo on a plan reads as a
 * picture, not as a drawing. Loaded on demand: the server renderer is not
 * needed until then.
 */

// The drafting face rides along: whoever builds the sheets loads both at once.
export { loadSheetFont } from "@/shared/lib/furniture-planner/sheet-font";

const symbolMarkup = (item: PlanSpecificationItem) => {
    const turned = item.rotation === 90 || item.rotation === 270;
    const geometry = furnitureGeometry({
        id: item.instanceId,
        definitionId: item.definitionId,
        x: 0,
        y: 0,
        width: turned ? item.depth : item.width,
        depth: turned ? item.width : item.depth,
        rotation: 0,
    });
    return renderToStaticMarkup(
        <FurnitureSymbol
            definitionId={item.definitionId}
            rects={geometry.bodyRects}
            width={geometry.width}
            depth={geometry.depth}
            variant="drawing"
        />,
    ).replace(/data-symbol-hit=""/g, 'stroke="none"'); // Editor hit areas, invisible on the page.
};

/** Async for its callers' sake: sheets once had pictures to fetch first. */
export const buildFurnitureArt = async (items: PlanSpecificationItem[]) => {
    const markup = new Map(items.map((item) => [item.instanceId, symbolMarkup(item)]));
    return (item: PlanSpecificationItem) => markup.get(item.instanceId) ?? null;
};
