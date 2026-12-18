import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import {
    buildRectRoom,
    furnishLogo,
    furnishWithOrdinaryFamily,
    furnitureManual,
    openFurnitureEditor,
    waitForVariants,
} from "./project-flow";

// These tests measure the drawing canvas in screen pixels; the project steps
// above it are covered in project-path.spec.ts, so they keep the old canvas.
// The first-visit tutorial hint takes a row of its own on a phone and would
// move the canvas too: it is closed here and tested in planner-tutorials.spec.ts.
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        const style = document.createElement("style");
        style.textContent = "[data-project-bar] { display: none !important; }";
        document.addEventListener("DOMContentLoaded", () => document.head.append(style));
        try {
            localStorage.setItem("stylefinder:tutorial-hint-dismissed:v1", "1");
            // The help tour on «Итог» takes focus; it is tested in planner-tutorials.spec.ts.
            localStorage.setItem("stylefinder:help-tour-seen:v1", "1");
        } catch {
            // about:blank before the first navigation has no storage.
        }
    });
});

const BOARD_WIDTH_MM = 16_000;
const BOARD_HEIGHT_MM = 10_000;
// Vector geometry remains checked at 0.5 px below. The raster checks allow a
// single antialiased paint pixel around a non-scaling wall outline.
const PAINTED_EDGE_TOLERANCE_PX = 1;

const getBoardScreenPoint = async (page: Page, x: number, y: number) =>
    page.locator("[data-draw-room-board='true']").evaluate(
        (board, point) => {
            const svg = board as SVGSVGElement;
            const matrix = svg.getScreenCTM();
            if (!matrix) throw new Error("Drawing board transform is unavailable");
            const svgPoint = svg.createSVGPoint();
            svgPoint.x = point.x;
            svgPoint.y = point.y;
            const screen = svgPoint.matrixTransform(matrix);
            return { x: screen.x, y: screen.y };
        },
        { x, y },
    );

const getRenderedBoardBounds = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const svg = board as SVGSVGElement;
        const matrix = svg.getScreenCTM();
        if (!matrix) throw new Error("Drawing board transform is unavailable");
        const view = svg.viewBox.baseVal;
        const point = (x: number, y: number) => {
            const svgPoint = svg.createSVGPoint();
            svgPoint.x = x;
            svgPoint.y = y;
            return svgPoint.matrixTransform(matrix);
        };
        const start = point(view.x, view.y);
        const end = point(view.x + view.width, view.y + view.height);
        return {
            x: Math.min(start.x, end.x),
            y: Math.min(start.y, end.y),
            width: Math.abs(end.x - start.x),
            height: Math.abs(end.y - start.y),
        };
    });

const pointOnBoard = async (page: Page, x: number, y: number) => {
    const point = await getBoardScreenPoint(page, BOARD_WIDTH_MM * x, BOARD_HEIGHT_MM * y);
    await page.mouse.click(point.x, point.y);
};

const dragOnBoard = async (
    page: Page,
    start: { x: number; y: number },
    end: { x: number; y: number },
) => {
    const startPoint = await getBoardScreenPoint(
        page,
        BOARD_WIDTH_MM * start.x,
        BOARD_HEIGHT_MM * start.y,
    );
    const endPoint = await getBoardScreenPoint(
        page,
        BOARD_WIDTH_MM * end.x,
        BOARD_HEIGHT_MM * end.y,
    );
    await page.mouse.move(startPoint.x, startPoint.y);
    await page.mouse.down();
    await page.mouse.move(endPoint.x, endPoint.y, { steps: 16 });
    await page.mouse.up();
};

const dragOnBoardWorld = async (
    page: Page,
    start: { x: number; y: number },
    end: { x: number; y: number },
) => {
    const startPoint = await getBoardScreenPoint(page, start.x, start.y);
    const endPoint = await getBoardScreenPoint(page, end.x, end.y);
    await page.mouse.move(startPoint.x, startPoint.y);
    await page.mouse.down();
    await page.mouse.move(endPoint.x, endPoint.y, { steps: 16 });
    await page.mouse.up();
};

/**
 * Drags the field. A left drag over empty canvas in «Выбрать» draws a
 * selection frame, so the field moves with the middle button by default;
 * pass "left" while Space is held.
 */
const panOnBoard = async (
    page: Page,
    start: { x: number; y: number },
    end: { x: number; y: number },
    button: "left" | "middle" = "middle",
) => {
    const box = await getRenderedBoardBounds(page);
    await page.mouse.move(box.x + box.width * start.x, box.y + box.height * start.y);
    await page.mouse.down({ button });
    await page.mouse.move(box.x + box.width * end.x, box.y + box.height * end.y, { steps: 12 });
    await page.mouse.up({ button });
};

const getScalePercent = async (page: Page): Promise<number> => {
    const statusLine = page.getByText(/Масштаб:\s*\d+%/);
    await expect(statusLine).toBeVisible();
    const raw = (await statusLine.textContent()) ?? "";
    const match = /Масштаб:\s*(\d+)%/.exec(raw);
    if (!match) throw new Error("Scale value not found");
    return Number(match[1]);
};

const getViewBox = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const view = (board as SVGSVGElement).viewBox.baseVal;
        return { x: view.x, y: view.y, width: view.width, height: view.height };
    });

const getBoardCoordinateAt = async (page: Page, x: number, y: number) =>
    page.locator("[data-draw-room-board='true']").evaluate(
        (board, pointer) => {
            const svg = board as SVGSVGElement;
            const matrix = svg.getScreenCTM();
            if (!matrix) throw new Error("Drawing board transform is unavailable");
            const point = svg.createSVGPoint();
            point.x = pointer.x;
            point.y = pointer.y;
            const coordinate = point.matrixTransform(matrix.inverse());
            return { x: coordinate.x, y: coordinate.y };
        },
        { x, y },
    );

/**
 * Selects a line from the grid that is already visible on screen.  The result
 * comes from the SVG pattern phase and screen CTM before a wall exists; it is
 * intentionally not derived from a wall's model coordinates after the drag.
 */
const getVisibleGridLine = async (
    page: Page,
    axis: "horizontal" | "vertical",
    position: number,
    major = false,
) =>
    page.locator("[data-draw-room-board='true']").evaluate(
        (board, request) => {
            const svg = board as SVGSVGElement;
            const pattern = svg.querySelector<SVGPatternElement>(
                request.major ? "#major-grid" : "#minor-grid",
            );
            const matrix = svg.getScreenCTM();
            if (!pattern || !matrix) throw new Error("Rendered grid transform is unavailable");

            const step = Number(
                pattern.getAttribute(request.axis === "horizontal" ? "height" : "width"),
            );
            const origin = Number(
                pattern.getAttribute(request.axis === "horizontal" ? "y" : "x") ?? 0,
            );
            const view = svg.viewBox.baseVal;
            const target =
                request.axis === "horizontal"
                    ? view.y + view.height * request.position
                    : view.x + view.width * request.position;
            const coordinate = origin + Math.round((target - origin) / step) * step;
            const crossStart =
                request.axis === "horizontal"
                    ? view.x + view.width * 0.28
                    : view.y + view.height * 0.28;
            const crossEnd =
                request.axis === "horizontal"
                    ? view.x + view.width * 0.72
                    : view.y + view.height * 0.72;
            const point = (x: number, y: number) => {
                const value = svg.createSVGPoint();
                value.x = x;
                value.y = y;
                const screen = value.matrixTransform(matrix);
                return { x: screen.x, y: screen.y };
            };
            const start =
                request.axis === "horizontal"
                    ? point(crossStart, coordinate)
                    : point(coordinate, crossStart);
            const end =
                request.axis === "horizontal"
                    ? point(crossEnd, coordinate)
                    : point(coordinate, crossEnd);
            const boardBounds = svg.getBoundingClientRect();
            const coordinateOnScreen = request.axis === "horizontal" ? start.y : start.x;
            const visible =
                request.axis === "horizontal"
                    ? coordinateOnScreen >= boardBounds.top &&
                      coordinateOnScreen <= boardBounds.bottom
                    : coordinateOnScreen >= boardBounds.left &&
                      coordinateOnScreen <= boardBounds.right;
            if (!visible) throw new Error("Selected pattern line is outside the rendered SVG area");
            return {
                start,
                end,
                screenCoordinate: coordinateOnScreen,
                worldCoordinate: coordinate,
            };
        },
        { axis, position, major },
    );

const drawAlongVisibleGridLine = async (
    page: Page,
    axis: "horizontal" | "vertical",
    position: number,
    major = false,
) => {
    const line = await getVisibleGridLine(page, axis, position, major);
    await page.mouse.move(line.start.x, line.start.y);
    await page.mouse.down();
    await page.mouse.move(line.end.x, line.end.y, { steps: 16 });
    await page.mouse.up();
    return line;
};

const getCommittedWallCentreScreenCoordinate = async (
    page: Page,
    axis: "horizontal" | "vertical",
) =>
    page.locator("[data-draw-room-wall-segment]").evaluateAll((segments, wantedAxis) => {
        const segment = segments.find(
            (element) => element.getAttribute("data-draw-room-wall-orientation") === wantedAxis,
        );
        if (!segment) throw new Error(`No committed ${wantedAxis} wall material found`);
        const svg = (segment as SVGElement).ownerSVGElement;
        const matrix = svg?.getScreenCTM();
        if (!svg || !matrix) throw new Error("Committed wall transform is unavailable");
        const centre = svg.createSVGPoint();
        centre.x = Number(segment.getAttribute("data-draw-room-wall-start-x"));
        centre.y = Number(segment.getAttribute("data-draw-room-wall-start-y"));
        const screen = centre.matrixTransform(matrix);
        return wantedAxis === "horizontal" ? screen.y : screen.x;
    }, axis);

const expectWallToFollowGridLine = async (
    page: Page,
    axis: "horizontal" | "vertical",
    gridCoordinate: number,
) => {
    // Every displayed grid line lies on the 10 mm construction lattice, so a
    // drag along one snaps the wall's centre line onto it; the 10 cm material
    // then sits symmetrically on both sides of the line the pointer followed.
    const centre = await getCommittedWallCentreScreenCoordinate(page, axis);
    expect(Math.abs(centre - gridCoordinate)).toBeLessThanOrEqual(0.5);
};

const getScreenMillimeterScale = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const svg = board as SVGSVGElement;
        const matrix = svg.getScreenCTM();
        if (!matrix) throw new Error("Drawing board transform is unavailable");
        const transform = (x: number, y: number) => {
            const point = svg.createSVGPoint();
            point.x = x;
            point.y = y;
            return point.matrixTransform(matrix);
        };
        const origin = transform(4_000, 4_000);
        const horizontal = transform(4_500, 4_000);
        const vertical = transform(4_000, 4_500);
        return {
            horizontal: Math.hypot(horizontal.x - origin.x, horizontal.y - origin.y),
            vertical: Math.hypot(vertical.x - origin.x, vertical.y - origin.y),
        };
    });

/**
 * Checks the two actual material edges against the `userSpaceOnUse` grid, not
 * a CSS box. A wall centred on the snap lattice has both exterior edges on grid
 * lines, and the graph's logical centre is never painted over the hatch.
 */
const getOpenWallGridAlignment = async (page: Page) =>
    page.locator("[data-draw-room-open-component='true']").evaluateAll((components) => {
        const board = document.querySelector<SVGSVGElement>("[data-draw-room-board='true']");
        const grid = document.querySelector<SVGPatternElement>("#minor-grid");
        if (!board || !grid) throw new Error("Drawing grid transform is unavailable");
        const matrix = board.getScreenCTM();
        if (!matrix) throw new Error("Drawing board transform is unavailable");

        // Presentation lines can be culled at distant zoom, but wall material
        // always stays on the canonical construction snap lattice.
        const gridSize = Number(board.getAttribute("data-grid-snap-mm") ?? 50);
        const gridOrigin = {
            x: Number(grid.getAttribute("x") ?? 0),
            y: Number(grid.getAttribute("y") ?? 0),
        };
        const screen = (x: number, y: number) => {
            const point = board.createSVGPoint();
            point.x = x;
            point.y = y;
            const transformed = point.matrixTransform(matrix);
            return { x: transformed.x, y: transformed.y };
        };
        const nearestGridCoordinate = (value: number, origin: number) =>
            origin + Math.round((value - origin) / gridSize) * gridSize;

        return components.flatMap((component) => {
            const material = component.querySelector<SVGPathElement>(
                "[data-draw-room-wall-open-union='true']",
            );
            // A component with a T/L join has one union bounding box for several
            // lines. The regression deliberately draws independent H and V walls
            // so this comparison measures one material strip at a time.
            if (
                !material ||
                component.querySelectorAll("[data-draw-room-wall-segment]").length !== 1
            )
                return [];

            const box = material.getBBox();
            const horizontal = box.width > box.height;
            const leading = horizontal
                ? { x: box.x + box.width / 2, y: box.y }
                : { x: box.x, y: box.y + box.height / 2 };
            const trailing = horizontal
                ? { x: box.x + box.width / 2, y: box.y + box.height }
                : { x: box.x + box.width, y: box.y + box.height / 2 };
            const screenLeading = screen(leading.x, leading.y);
            const screenTrailing = screen(trailing.x, trailing.y);
            const gridLeading = screen(
                horizontal ? leading.x : nearestGridCoordinate(leading.x, gridOrigin.x),
                horizontal ? nearestGridCoordinate(leading.y, gridOrigin.y) : leading.y,
            );
            const gridTrailing = screen(
                horizontal ? trailing.x : nearestGridCoordinate(trailing.x, gridOrigin.x),
                horizontal ? nearestGridCoordinate(trailing.y, gridOrigin.y) : trailing.y,
            );

            return [
                {
                    orientation: horizontal ? "horizontal" : "vertical",
                    leadingEdgeDistance: Math.hypot(
                        screenLeading.x - gridLeading.x,
                        screenLeading.y - gridLeading.y,
                    ),
                    trailingEdgeDistance: Math.hypot(
                        screenTrailing.x - gridTrailing.x,
                        screenTrailing.y - gridTrailing.y,
                    ),
                    laneWidthMm: horizontal ? box.height : box.width,
                },
            ];
        });
    });

const expectSquareGrid = async (page: Page) => {
    const scale = await getScreenMillimeterScale(page);
    expect(scale.horizontal).toBeGreaterThan(0);
    expect(scale.horizontal).toBeCloseTo(scale.vertical, 3);
};

const expectCadSurfaceAlignment = async (page: Page) => {
    const metrics = await page.evaluate(() => {
        const board = document.querySelector<SVGSVGElement>("[data-draw-room-board='true']");
        const grid = document.querySelector<SVGGraphicsElement>("[data-draw-room-grid='true']");
        const boardBox = board?.getBoundingClientRect();
        const gridBox = grid?.getBoundingClientRect();
        return {
            gridWidthRatio: (gridBox?.width ?? 0) / (boardBox?.width ?? 1),
            gridHeightRatio: (gridBox?.height ?? 0) / (boardBox?.height ?? 1),
            // Sizes read from the dimension chains; the board has no rulers.
            hasRuler: Boolean(document.querySelector("[data-draw-room-ruler]")),
        };
    });
    expect(metrics.gridWidthRatio).toBeGreaterThan(0.98);
    expect(metrics.gridHeightRatio).toBeGreaterThan(0.98);
    expect(metrics.hasRuler).toBe(false);
};

const drawSimpleRect = async (page: Page) => {
    await dragOnBoard(page, { x: 0.2, y: 0.23 }, { x: 0.8, y: 0.23 });
    await dragOnBoard(page, { x: 0.8, y: 0.23 }, { x: 0.8, y: 0.69 });
    await dragOnBoard(page, { x: 0.8, y: 0.69 }, { x: 0.2, y: 0.69 });
    await dragOnBoard(page, { x: 0.2, y: 0.69 }, { x: 0.2, y: 0.23 });
};

const drawLRoom = async (page: Page) => {
    const points = [
        { x: 0.24, y: 0.26 },
        { x: 0.76, y: 0.26 },
        { x: 0.76, y: 0.7 },
        { x: 0.48, y: 0.7 },
        { x: 0.48, y: 0.52 },
        { x: 0.24, y: 0.52 },
        { x: 0.24, y: 0.26 },
    ];
    for (let index = 0; index < points.length - 1; index += 1) {
        await dragOnBoard(page, points[index], points[index + 1]);
    }
};

const drawCompactLRoom = async (page: Page) => {
    const points = [
        { x: 4500, y: 3000 },
        { x: 6700, y: 3000 },
        { x: 6700, y: 4200 },
        { x: 5750, y: 4200 },
        { x: 5750, y: 3500 },
        { x: 4500, y: 3500 },
        { x: 4500, y: 3000 },
    ];
    for (let index = 0; index < points.length - 1; index += 1) {
        await dragOnBoardWorld(page, points[index], points[index + 1]);
    }
};

/** Draws an exact architectural outer-face rectangle with real pointer drags. */
/**
 * Tools live in collapsible groups. A selected wall's card and, on a phone,
 * the rooms card can cover the rail, so step back to the tools like a person.
 */
/** Opens the catalogue section that holds a piece, then picks the piece. */
const chooseFurniture = async (page: Page, id: string) => {
    const piece = page.locator(`[data-add-furniture='${id}']`);
    if (!(await piece.isVisible()))
        await page.locator(`[data-furniture-section-items~='${id}']`).click();
    await piece.click();
};

const openToolGroup = async (page: Page, group: "walls" | "opening") => {
    const clearWall = page.getByRole("button", { name: "Снять выделение стены" });
    if (await clearWall.isVisible()) await clearWall.click();
    const backToTools = page.getByRole("button", { name: "К инструментам" });
    if (await backToTools.isVisible()) await backToTools.click();
    // On narrow screens the group button toggles its sheet; only open it.
    const groupButton = page.locator(`[aria-controls='draw-room-${group}-tools']`);
    if ((await groupButton.getAttribute("aria-expanded")) !== "true") await groupButton.click();
};

/**
 * A phone's initial whole-board view is ~43 mm per pixel, too coarse to place
 * a 2 m room precisely. Zoom in around the drawing area first, as a person would.
 */
const zoomPhoneOntoDrawing = async (page: Page, viewportWidth: number) => {
    if (viewportWidth > 480) return;
    const focus = await getBoardScreenPoint(page, 6_000, 3_800);
    await page.mouse.move(focus.x, focus.y);
    const board = page.locator("[data-draw-room-board='true']");
    const viewWidth = () => board.evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
    const initialWidth = await viewWidth();
    await page.mouse.wheel(0, -500);
    // The phone status bar omits the scale; the camera itself must zoom in.
    await expect.poll(viewWidth, { timeout: 3_000 }).toBeLessThan(initialWidth / 2);
};

const drawMeasuredRectangle = async (
    page: Page,
    origin: { x: number; y: number },
    width: number,
    depth: number,
) => {
    const points = [
        origin,
        { x: origin.x + width, y: origin.y },
        { x: origin.x + width, y: origin.y + depth },
        { x: origin.x, y: origin.y + depth },
        origin,
    ];
    for (let index = 0; index < points.length - 1; index += 1) {
        await dragOnBoardWorld(page, points[index], points[index + 1]);
    }
};

const getClosedWallMaterialMetrics = async (page: Page) =>
    page.locator("[data-draw-room-wall-union='true']").evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            d: element.getAttribute("d") ?? "",
            fill: style.fill,
            stroke: style.stroke,
            strokeWidth: Number.parseFloat(style.strokeWidth),
        };
    });

const getDimensionLabelBoxes = async (page: Page) =>
    page.locator("[data-draw-room-wall-dimension]").evaluateAll((labels) =>
        labels.map((label) => {
            const box = label.getBoundingClientRect();
            return {
                lane: label.getAttribute("data-draw-room-wall-dimension"),
                left: box.left,
                right: box.right,
                top: box.top,
                bottom: box.bottom,
                width: box.width,
                height: box.height,
            };
        }),
    );

/** Checks the actual rendered SVG, not only the dimension model. */
const getPersistentDimensionSafety = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const svg = board as SVGSVGElement;
        const matrix = svg.getScreenCTM();
        if (!matrix) throw new Error("Persistent dimension matrix is unavailable");
        const material = Array.from(
            board.querySelectorAll<SVGGeometryElement>(
                "[data-draw-room-wall-open-union='true'], [data-draw-room-wall-union='true']",
            ),
        );
        const labels = Array.from(
            board.querySelectorAll<SVGGraphicsElement>(
                "[data-draw-room-wall-dimension='persistent']",
            ),
        ).map((label) => label.getBoundingClientRect());
        const axes = Array.from(
            board.querySelectorAll<SVGLineElement>(
                "[data-draw-room-persistent-dimension-line='true']",
            ),
        ).map((axis) => ({
            x1: Number(axis.getAttribute("x1")),
            y1: Number(axis.getAttribute("y1")),
            x2: Number(axis.getAttribute("x2")),
            y2: Number(axis.getAttribute("y2")),
        }));
        const hitMaterial = (clientX: number, clientY: number) => {
            const point = svg.createSVGPoint();
            point.x = clientX;
            point.y = clientY;
            const world = point.matrixTransform(matrix.inverse());
            return material.some((wall) => wall.isPointInFill(world));
        };
        const labelHitsMaterial = labels.some((label) =>
            [0.12, 0.5, 0.88].some((xRatio) =>
                [0.12, 0.5, 0.88].some((yRatio) =>
                    hitMaterial(
                        label.left + label.width * xRatio,
                        label.top + label.height * yRatio,
                    ),
                ),
            ),
        );
        const axisHitsMaterial = axes.some((axis) => {
            const { x1, y1, x2, y2 } = axis;
            return [0.08, 0.28, 0.5, 0.72, 0.92].some((ratio) => {
                const point = svg.createSVGPoint();
                point.x = x1 + (x2 - x1) * ratio;
                point.y = y1 + (y2 - y1) * ratio;
                const screen = point.matrixTransform(matrix);
                return hitMaterial(screen.x, screen.y);
            });
        });
        const labelsOverlap = labels.some((label, index) =>
            labels.slice(index + 1).some((next) => {
                const horizontal =
                    Math.min(label.right, next.right) - Math.max(label.left, next.left);
                const vertical =
                    Math.min(label.bottom, next.bottom) - Math.max(label.top, next.top);
                return horizontal > 1 && vertical > 1;
            }),
        );
        const axisIntersects = (first: (typeof axes)[number], second: (typeof axes)[number]) => {
            const firstHorizontal = first.y1 === first.y2;
            const secondHorizontal = second.y1 === second.y2;
            if (firstHorizontal === secondHorizontal) {
                if (firstHorizontal && first.y1 !== second.y1) return false;
                if (!firstHorizontal && first.x1 !== second.x1) return false;
                const firstStart = firstHorizontal
                    ? Math.min(first.x1, first.x2)
                    : Math.min(first.y1, first.y2);
                const firstEnd = firstHorizontal
                    ? Math.max(first.x1, first.x2)
                    : Math.max(first.y1, first.y2);
                const secondStart = secondHorizontal
                    ? Math.min(second.x1, second.x2)
                    : Math.min(second.y1, second.y2);
                const secondEnd = secondHorizontal
                    ? Math.max(second.x1, second.x2)
                    : Math.max(second.y1, second.y2);
                return Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart) > 0.001;
            }
            const horizontal = firstHorizontal ? first : second;
            const vertical = firstHorizontal ? second : first;
            return (
                horizontal.x1 < vertical.x1 &&
                horizontal.x2 > vertical.x1 &&
                vertical.y1 < horizontal.y1 &&
                vertical.y2 > horizontal.y1
            );
        };
        const axesOverlap = axes.some((axis, index) =>
            axes.slice(index + 1).some((next) => axisIntersects(axis, next)),
        );
        return { labelHitsMaterial, axisHitsMaterial, labelsOverlap, axesOverlap };
    });

type PersistentDimensionRolesBySegment = {
    segmentId: string;
    roles: string[];
    values: string[];
};

const getPersistentDimensionRolesBySegment = async (
    page: Page,
): Promise<PersistentDimensionRolesBySegment[]> => {
    const result = await page.locator("[data-draw-room-persistent-wall]").evaluateAll((groups) => {
        const dimensions = new Map<string, { roles: string[]; values: string[] }>();
        groups.forEach((group) => {
            const segmentId = group.getAttribute("data-draw-room-persistent-wall");
            const role = group.getAttribute("data-draw-room-persistent-dimension");
            if (!segmentId || !role) return;
            const current = dimensions.get(segmentId) ?? { roles: [], values: [] };
            current.roles.push(role);
            const value = group.querySelector("text")?.textContent?.trim();
            if (value) current.values.push(value);
            dimensions.set(segmentId, current);
        });
        return Array.from(dimensions.entries())
            .map(([segmentId, dimension]) => ({ segmentId, ...dimension }))
            .sort((first, second) => first.segmentId.localeCompare(second.segmentId));
    });
    return result as PersistentDimensionRolesBySegment[];
};

type ClientBox = { left: number; right: number; top: number; bottom: number };

const clientBoxesOverlap = (first: ClientBox, second: ClientBox, padding = 1) =>
    Math.min(first.right, second.right) - Math.max(first.left, second.left) > padding &&
    Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > padding;

const getLiveDimensionCollisionBoxes = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const toBox = (element: Element): ClientBox => {
            const box = element.getBoundingClientRect();
            return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        };
        const live = Array.from(
            board.querySelectorAll(
                "[data-draw-room-live-length='true'], [data-draw-room-live-thickness='true']",
            ),
            toBox,
        );
        const persisted = Array.from(
            board.querySelectorAll("[data-draw-room-wall-dimension='persistent']"),
            toBox,
        );
        const marker = board.querySelector("[data-draw-room-active-anchor='true'] circle");
        const liveWall = board.querySelector("[data-draw-room-wall-live-preview='true']");
        const geometry = Array.from(
            board.querySelectorAll(
                "[data-draw-room-live-dimension-extension], [data-draw-room-live-dimension-line], [class*='liveDimensionTick']",
            ),
            toBox,
        );
        const tracks = Array.from(
            board.querySelectorAll("[data-draw-room-live-dimension-line]"),
            toBox,
        );
        return {
            board: toBox(board),
            live,
            persisted,
            marker: marker ? toBox(marker) : null,
            liveWall: liveWall ? toBox(liveWall) : null,
            geometry,
            tracks,
        };
    });

const isClientBoxInside = (inner: ClientBox, outer: ClientBox, inset = 3) =>
    inner.left >= outer.left + inset &&
    inner.right <= outer.right - inset &&
    inner.top >= outer.top + inset &&
    inner.bottom <= outer.bottom - inset;

const clientBoxDistance = (first: ClientBox, second: ClientBox) => {
    const horizontal = Math.max(first.left - second.right, second.left - first.right, 0);
    const vertical = Math.max(first.top - second.bottom, second.top - first.bottom, 0);
    return Math.hypot(horizontal, vertical);
};

const expectLiveDimensionsToStayVisibleAndLocal = async (page: Page, expectedCount = 4) => {
    const boxes = await getLiveDimensionCollisionBoxes(page);
    expect(boxes.live).toHaveLength(expectedCount);
    expect(boxes.liveWall).not.toBeNull();
    for (const label of boxes.live) expect(isClientBoxInside(label, boxes.board)).toBe(true);
    for (const line of boxes.geometry) expect(isClientBoxInside(line, boxes.board, 1)).toBe(true);
    for (const track of boxes.tracks) {
        // The viewport-aware solver's hard bound is 86px. One pixel covers
        // the non-scaling stroke rasterisation at odd device scales.
        expect(clientBoxDistance(track, boxes.liveWall!)).toBeLessThanOrEqual(87);
    }
};

/**
 * Attached wall previews have both a committed annotation layer and the live
 * material-envelope annotations in the same area. Keep this assertion shared
 * so endpoint, side, zoom and mobile cases all guard the same CAD contract.
 */
const expectAttachedDimensionsToBeClear = async (
    page: Page,
    options: { expectCommitted?: boolean } = {},
) => {
    const boxes = await getLiveDimensionCollisionBoxes(page);
    // An attached end is occupied by the wall it snaps to. When that corner
    // is crowded the solver may drop the attached-end thickness and a
    // duplicate length, but one length and the free-end thickness remain.
    expect(boxes.live.length).toBeGreaterThanOrEqual(2);
    await expect(page.locator("[data-draw-room-live-length='true']")).not.toHaveCount(0);
    await expect(page.locator("[data-draw-room-live-thickness='true']")).not.toHaveCount(0);
    await expectLiveDimensionsToStayVisibleAndLocal(page, boxes.live.length);
    if (options.expectCommitted ?? true) expect(boxes.persisted.length).toBeGreaterThan(0);
    expect(boxes.marker).not.toBeNull();
    for (let index = 0; index < boxes.live.length; index += 1) {
        for (let next = index + 1; next < boxes.live.length; next += 1) {
            expect(clientBoxesOverlap(boxes.live[index], boxes.live[next])).toBe(false);
        }
        for (const committed of boxes.persisted) {
            expect(clientBoxesOverlap(boxes.live[index], committed)).toBe(false);
        }
        expect(clientBoxesOverlap(boxes.live[index], boxes.marker!)).toBe(false);
    }
};

const getArchitecturalDimensionGeometry = async (page: Page) =>
    page.locator("[data-draw-room-dimension-chain]").evaluateAll((dimensions) =>
        dimensions.map((dimension) => {
            const lines = dimension.querySelectorAll<SVGLineElement>("line");
            const axis = Array.from(lines).find(
                (line) => line.getAttribute("data-draw-room-dimension-line") === "architectural",
            );
            if (!axis) throw new Error("Architectural dimension axis is missing");
            const x1 = Number(axis.getAttribute("x1"));
            const y1 = Number(axis.getAttribute("y1"));
            const x2 = Number(axis.getAttribute("x2"));
            const y2 = Number(axis.getAttribute("y2"));
            return {
                id: dimension.getAttribute("data-draw-room-dimension-id"),
                kind: dimension.getAttribute("data-draw-room-dimension-chain"),
                label: dimension.querySelector("text")?.textContent ?? "",
                horizontal: y1 === y2,
                length: Math.abs(x2 - x1) + Math.abs(y2 - y1),
                extensionStart: {
                    x: Number(lines[0]?.getAttribute("x1")),
                    y: Number(lines[0]?.getAttribute("y1")),
                },
                extensionEnd: {
                    x: Number(lines[1]?.getAttribute("x1")),
                    y: Number(lines[1]?.getAttribute("y1")),
                },
            };
        }),
    );

const getClosedAnnotationCollisions = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const overlaps = (first: DOMRect, second: DOMRect, padding = 1) =>
            first.left - padding < second.right &&
            first.right + padding > second.left &&
            first.top - padding < second.bottom &&
            first.bottom + padding > second.top;
        const labels = Array.from(
            board.querySelectorAll<SVGGraphicsElement>(
                "[data-draw-room-wall-dimension='outer'], [data-draw-room-wall-dimension='inner']",
            ),
        ).map((label) => label.getBoundingClientRect());
        const summary = board.querySelector<SVGRectElement>("[data-draw-room-summary='true'] rect");
        const summaryBox = summary?.getBoundingClientRect() ?? null;
        const summaryTextBoxes = Array.from(
            board.querySelectorAll<SVGGraphicsElement>(
                "[data-draw-room-summary-height='true'], [data-draw-room-summary-area='true']",
            ),
        ).map((text) => text.getBoundingClientRect());
        const calloutBoxes = summaryBox ? [summaryBox, ...summaryTextBoxes] : [];
        const summaryTextContained =
            Boolean(summaryBox) &&
            summaryTextBoxes.length === 2 &&
            summaryTextBoxes.every(
                (text) =>
                    text.left >= summaryBox!.left - 1 &&
                    text.right <= summaryBox!.right + 1 &&
                    text.top >= summaryBox!.top - 1 &&
                    text.bottom <= summaryBox!.bottom + 1,
            );
        const primaryChainLines = Array.from(
            board.querySelectorAll<SVGGraphicsElement>(
                "[data-draw-room-dimension-chain='outer'] line, [data-draw-room-dimension-chain='inner'] line",
            ),
        ).map((line) => line.getBoundingClientRect());
        const primaryChainElements = Array.from(
            board.querySelectorAll<SVGGraphicsElement>(
                "[data-draw-room-dimension-chain='outer'] text, [data-draw-room-dimension-chain='inner'] text, [data-draw-room-dimension-chain='outer'] line, [data-draw-room-dimension-chain='inner'] line",
            ),
        );
        const summaryPrimaryChainCollisions = calloutBoxes.length
            ? primaryChainElements
                  .map((element) => ({
                      kind: element.tagName.toLowerCase(),
                      dimension: element
                          .closest("[data-draw-room-dimension-chain]")
                          ?.getAttribute("data-draw-room-dimension-id"),
                      box: element.getBoundingClientRect(),
                  }))
                  .filter(({ box }) => calloutBoxes.some((callout) => overlaps(callout, box, 1)))
                  .map(({ kind, dimension }) => `${dimension ?? "unknown"}:${kind}`)
            : [];
        const material = Array.from(
            board.querySelectorAll<SVGGeometryElement>(
                "[data-draw-room-wall-union='true'], [data-draw-room-wall-open-union='true']",
            ),
        );
        const svg = board as SVGSVGElement;
        const matrix = svg.getScreenCTM();
        const summaryHitsMaterial = (() => {
            if (!summaryBox || !matrix) return false;
            return [
                [0.15, 0.15],
                [0.85, 0.15],
                [0.5, 0.5],
                [0.15, 0.85],
                [0.85, 0.85],
            ].some(([xRatio, yRatio]) => {
                const point = svg.createSVGPoint();
                point.x = summaryBox.left + summaryBox.width * xRatio;
                point.y = summaryBox.top + summaryBox.height * yRatio;
                const world = point.matrixTransform(matrix.inverse());
                return material.some((item) => item.isPointInFill(world));
            });
        })();
        return {
            labelOverlaps: labels.some((label, index) =>
                labels.slice(index + 1).some((next) => overlaps(label, next)),
            ),
            summaryOverlapsLabel: summaryBox
                ? labels.some((label) =>
                      calloutBoxes.some((callout) => overlaps(callout, label, 1)),
                  )
                : false,
            summaryOverlapsLine: summaryBox
                ? primaryChainLines.some((line) =>
                      calloutBoxes.some((callout) => overlaps(callout, line, 1)),
                  )
                : false,
            summaryPrimaryChainCollisions,
            summaryTextContained,
            summaryHitsMaterial,
        };
    });

const getSvgRoomRegionLabelMetrics = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const svg = board as SVGSVGElement;
        const matrix = svg.getScreenCTM();
        const material = board.querySelector<SVGGeometryElement>(
            "[data-draw-room-wall-union='true']",
        );
        if (!matrix || !material) throw new Error("Region label geometry is unavailable");
        const toWorld = (clientX: number, clientY: number) => {
            const point = svg.createSVGPoint();
            point.x = clientX;
            point.y = clientY;
            return point.matrixTransform(matrix.inverse());
        };
        const inside = (inner: DOMRect, outer: DOMRect, padding = 0.5) =>
            inner.left >= outer.left - padding &&
            inner.right <= outer.right + padding &&
            inner.top >= outer.top - padding &&
            inner.bottom <= outer.bottom + padding;
        const labels = Array.from(
            board.querySelectorAll<SVGGElement>("[data-draw-room-region]"),
        ).map((region) => {
            const backing = region.querySelector<SVGRectElement>(
                "[data-draw-room-region-backing='true']",
            );
            const height = region.querySelector<SVGTextElement>(
                "[data-draw-room-region-height='true']",
            );
            const area = region.querySelector<SVGTextElement>(
                "[data-draw-room-region-area='true']",
            );
            if (!backing || !height || !area)
                throw new Error("SVG room metric label is incomplete");
            const backingBox = backing.getBoundingClientRect();
            const heightBox = height.getBoundingClientRect();
            const areaBox = area.getBoundingClientRect();
            const points = [
                [0.15, 0.15],
                [0.85, 0.15],
                [0.5, 0.5],
                [0.15, 0.85],
                [0.85, 0.85],
            ].map(([x, y]) =>
                toWorld(
                    backingBox.left + backingBox.width * x,
                    backingBox.top + backingBox.height * y,
                ),
            );
            const clearBounds = {
                left: Number(region.getAttribute("data-draw-room-region-clear-left")),
                right: Number(region.getAttribute("data-draw-room-region-clear-right")),
                top: Number(region.getAttribute("data-draw-room-region-clear-top")),
                bottom: Number(region.getAttribute("data-draw-room-region-clear-bottom")),
            };
            const worldBacking = {
                left: Number(backing.getAttribute("x")),
                top: Number(backing.getAttribute("y")),
                width: Number(backing.getAttribute("width")),
                height: Number(backing.getAttribute("height")),
            };
            return {
                backingBox,
                heightBox,
                areaBox,
                heightText: height.textContent ?? "",
                areaText: area.textContent ?? "",
                textInsideBacking: inside(heightBox, backingBox) && inside(areaBox, backingBox),
                backingInsideClear:
                    worldBacking.left >= clearBounds.left &&
                    worldBacking.left + worldBacking.width <= clearBounds.right &&
                    worldBacking.top >= clearBounds.top &&
                    worldBacking.top + worldBacking.height <= clearBounds.bottom,
                hitsMaterial: points.some((point) => material.isPointInFill(point)),
            };
        });
        const labelsOverlap = labels.some((label, index) =>
            labels.slice(index + 1).some((next) => {
                const first = label.backingBox;
                const second = next.backingBox;
                return (
                    first.left < second.right &&
                    first.right > second.left &&
                    first.top < second.bottom &&
                    first.bottom > second.top
                );
            }),
        );
        const expandedScreenBox = (element: Element, padding = 1) => {
            const box = element.getBoundingClientRect();
            return {
                left: box.left - padding,
                right: box.right + padding,
                top: box.top - padding,
                bottom: box.bottom + padding,
            };
        };
        const intersects = (
            first: { left: number; right: number; top: number; bottom: number },
            second: { left: number; right: number; top: number; bottom: number },
        ) =>
            first.left < second.right &&
            first.right > second.left &&
            first.top < second.bottom &&
            first.bottom > second.top;
        const dimensionGeometry = Array.from(
            board.querySelectorAll(
                "[data-draw-room-wall-dimension], [data-draw-room-branch-dimension-label='true'], [data-draw-room-dimension-chain] line, [data-draw-room-branch-dimension] line",
            ),
        ).map((element) => ({
            kind:
                element.getAttribute("data-draw-room-wall-dimension") ??
                element.getAttribute("data-draw-room-branch-dimension-label") ??
                element.getAttribute("data-draw-room-dimension-line") ??
                "chain-line",
            text: element.textContent ?? "",
            bounds: expandedScreenBox(element),
        }));
        const dimensionCollisions = labels.flatMap((label, labelIndex) => {
            const backing = {
                left: label.backingBox.left,
                right: label.backingBox.right,
                top: label.backingBox.top,
                bottom: label.backingBox.bottom,
            };
            return dimensionGeometry
                .filter((dimension) => intersects(backing, dimension.bounds))
                .map((dimension) => ({ labelIndex, ...dimension }));
        });
        const dividerIsMaterial = material.isPointInFill({ x: 2830, y: 4440 });
        return {
            labels,
            labelsOverlap,
            foreignObjects: board.querySelectorAll("foreignObject").length,
            wallStripCount: board.querySelectorAll("[data-draw-room-wall-strip='true']").length,
            dividerIsMaterial,
            dimensionCollisions,
        };
    });

const getOpeningInspectorCadBounds = async (page: Page) =>
    page.locator("[data-draw-room-board='true']").evaluate((board) => {
        const inspector = document.querySelector<HTMLElement>("[data-draw-room-opening-inspector]");
        if (!inspector) throw new Error("Selected opening inspector is unavailable");
        const paddedBox = (element: Element, padding = 1) => {
            const box = element.getBoundingClientRect();
            return {
                left: box.left - padding,
                right: box.right + padding,
                top: box.top - padding,
                bottom: box.bottom + padding,
            };
        };
        const intersects = (
            first: { left: number; right: number; top: number; bottom: number },
            second: { left: number; right: number; top: number; bottom: number },
        ) =>
            first.left < second.right &&
            first.right > second.left &&
            first.top < second.bottom &&
            first.bottom > second.top;
        const inspectorBox = paddedBox(inspector, 0);
        const cad = [
            ...Array.from(
                board.querySelectorAll("[data-draw-room-wall-union='true']"),
                (element) => ({ kind: "wall-union", element }),
            ),
            ...Array.from(
                board.querySelectorAll(
                    "[data-draw-room-region-backing='true'], [data-draw-room-region-height='true'], [data-draw-room-region-area='true']",
                ),
                (element) => ({ kind: "region-label", element }),
            ),
            ...Array.from(
                board.querySelectorAll(
                    "[data-draw-room-wall-dimension], [data-draw-room-branch-dimension-label='true'], [data-draw-room-dimension-chain] line, [data-draw-room-branch-dimension] line, [data-draw-room-opening-dimensions] line, [data-draw-room-opening-dimensions] text, [data-draw-room-door-width-label]",
                ),
                (element) => ({ kind: "dimension", element }),
            ),
        ];
        return {
            board: paddedBox(board, 0),
            inspector: inspectorBox,
            regionMetricCount: cad.filter((item) => item.kind === "region-label").length,
            dimensionCount: cad.filter((item) => item.kind === "dimension").length,
            overlaps: cad
                .filter((item) => intersects(paddedBox(item.element), inspectorBox))
                .map((item) => item.kind),
        };
    });

const getWallCursorGridCell = async (page: Page) =>
    page.locator("[data-draw-room-wall-cursor='true'] rect").evaluate((cursor) => {
        const x = Number(cursor.getAttribute("x"));
        const y = Number(cursor.getAttribute("y"));
        const width = Number(cursor.getAttribute("width"));
        const height = Number(cursor.getAttribute("height"));
        return { x, y, width, height };
    });

const getWallCursorScreenMetrics = async (page: Page) =>
    page.locator("[data-draw-room-wall-cursor='true'] rect").evaluate((cursor) => {
        const svg = (cursor as SVGRectElement).ownerSVGElement;
        const matrix = svg?.getScreenCTM();
        if (!svg || !matrix) throw new Error("Wall cursor transform is unavailable");
        const x = Number(cursor.getAttribute("x"));
        const y = Number(cursor.getAttribute("y"));
        const width = Number(cursor.getAttribute("width"));
        const height = Number(cursor.getAttribute("height"));
        const point = (worldX: number, worldY: number) => {
            const svgPoint = svg.createSVGPoint();
            svgPoint.x = worldX;
            svgPoint.y = worldY;
            const screenPoint = svgPoint.matrixTransform(matrix);
            return { x: screenPoint.x, y: screenPoint.y };
        };
        const topLeft = point(x, y);
        const topRight = point(x + width, y);
        const bottomLeft = point(x, y + height);
        // The cursor is one wall-thickness cell of the construction grid.
        const gridX = point(x + width, y);
        const gridY = point(x, y + height);
        const bounds = cursor.getBoundingClientRect();
        return {
            x,
            y,
            width,
            height,
            screenWidth: Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y),
            screenHeight: Math.hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y),
            gridCellWidth: Math.hypot(gridX.x - topLeft.x, gridX.y - topLeft.y),
            gridCellHeight: Math.hypot(gridY.x - topLeft.x, gridY.y - topLeft.y),
            boundingWidth: bounds.width,
            boundingHeight: bounds.height,
            topLeft,
            topRight,
            bottomLeft,
        };
    });

const getPaintedCursorBounds = async (
    page: Page,
    cursor: Awaited<ReturnType<typeof getWallCursorScreenMetrics>>,
) => {
    const gridLeft = Math.min(cursor.topLeft.x, cursor.topRight.x, cursor.bottomLeft.x);
    const gridTop = Math.min(cursor.topLeft.y, cursor.topRight.y, cursor.bottomLeft.y);
    const gridRight = gridLeft + cursor.gridCellWidth;
    const gridBottom = gridTop + cursor.gridCellHeight;
    const padding = 4;
    const clip = {
        x: Math.floor(gridLeft) - padding,
        y: Math.floor(gridTop) - padding,
        width: Math.ceil(gridRight) - Math.floor(gridLeft) + padding * 2,
        height: Math.ceil(gridBottom) - Math.floor(gridTop) + padding * 2,
    };
    const screenshot = await page.screenshot({ clip });
    const { data, info } = await sharp(screenshot).ensureAlpha().raw().toBuffer({
        resolveWithObject: true,
    });
    const scaleX = info.width / clip.width;
    const scaleY = info.height / clip.height;
    const painted = [] as Array<{ x: number; y: number }>;

    for (let y = 0; y < info.height; y += 1) {
        for (let x = 0; x < info.width; x += 1) {
            const offset = (y * info.width + x) * info.channels;
            const red = data[offset];
            const green = data[offset + 1];
            const blue = data[offset + 2];
            // The graphite cursor remains visibly darker than the blue-grey grid,
            // even where one physical cell is antialiased into a single pixel.
            if (red < 205 && green < 210 && blue < 215) {
                painted.push({
                    x: clip.x + (x + 0.5) / scaleX,
                    y: clip.y + (y + 0.5) / scaleY,
                });
            }
        }
    }

    if (painted.length === 0) throw new Error("Cursor paint was not visible in the screenshot");
    return {
        left: Math.min(...painted.map((point) => point.x)),
        top: Math.min(...painted.map((point) => point.y)),
        right: Math.max(...painted.map((point) => point.x)),
        bottom: Math.max(...painted.map((point) => point.y)),
        count: painted.length,
        gridLeft,
        gridTop,
        gridRight,
        gridBottom,
    };
};

/**
 * Reads rendered raster pixels around a single wall bar. Unlike SVG getBBox,
 * this catches a non-scaling outline painted outside its geometric envelope.
 */
const getPaintedWallBounds = async (
    page: Page,
    selector:
        | "[data-draw-room-wall-open-union='true']"
        | "[data-draw-room-wall-live-preview='true']",
    index = 0,
) => {
    const geometry = await page
        .locator(selector)
        .nth(index)
        .evaluate((element) => {
            const wall = element as SVGGraphicsElement;
            const svg = wall.ownerSVGElement;
            const matrix = svg?.getScreenCTM();
            if (!svg || !matrix) throw new Error("Wall transform is unavailable");
            const box = wall.getBBox();
            const point = (x: number, y: number) => {
                const value = svg.createSVGPoint();
                value.x = x;
                value.y = y;
                const screen = value.matrixTransform(matrix);
                return { x: screen.x, y: screen.y };
            };
            const topLeft = point(box.x, box.y);
            const bottomRight = point(box.x + box.width, box.y + box.height);
            return {
                horizontal: box.width > box.height,
                left: Math.min(topLeft.x, bottomRight.x),
                top: Math.min(topLeft.y, bottomRight.y),
                right: Math.max(topLeft.x, bottomRight.x),
                bottom: Math.max(topLeft.y, bottomRight.y),
            };
        });
    const padding = 5;
    const clip = {
        x: Math.floor(geometry.left) - padding,
        y: Math.floor(geometry.top) - padding,
        width: Math.ceil(geometry.right) - Math.floor(geometry.left) + padding * 2,
        height: Math.ceil(geometry.bottom) - Math.floor(geometry.top) + padding * 2,
    };
    // Extension lines start on the wall faces and would read as wall paint;
    // this probe measures material only, so annotations sit out the capture.
    const hideAnnotations = await page.addStyleTag({
        content:
            "[data-draw-room-persistent-dimensions], [data-draw-room-live-dimensions] { visibility: hidden !important; }",
    });
    const screenshot = await page.screenshot({ clip });
    await hideAnnotations.evaluate((style) => (style as Element).remove());
    const { data, info } = await sharp(screenshot).ensureAlpha().raw().toBuffer({
        resolveWithObject: true,
    });
    const scaleX = info.width / clip.width;
    const scaleY = info.height / clip.height;
    const painted = [] as Array<{ x: number; y: number }>;
    for (let y = 0; y < info.height; y += 1) {
        for (let x = 0; x < info.width; x += 1) {
            const offset = (y * info.width + x) * info.channels;
            const red = data[offset];
            const green = data[offset + 1];
            const blue = data[offset + 2];
            // Wall outline/hatch is graphite, whereas the blue-grey grid and
            // paper remain substantially lighter. This ignores grid pixels.
            if (red < 120 && green < 130 && blue < 140) {
                painted.push({
                    x: clip.x + (x + 0.5) / scaleX,
                    y: clip.y + (y + 0.5) / scaleY,
                });
            }
        }
    }
    if (!painted.length) throw new Error("Wall paint was not visible in screenshot");
    return {
        geometry,
        left: Math.min(...painted.map((point) => point.x)),
        top: Math.min(...painted.map((point) => point.y)),
        right: Math.max(...painted.map((point) => point.x)),
        bottom: Math.max(...painted.map((point) => point.y)),
        sampleRadiusX: 0.5 / scaleX,
        sampleRadiusY: 0.5 / scaleY,
    };
};

/**
 * Samples a fixed world-space patch after the SVG viewBox changes. This makes
 * a mask regression observable: `getBBox()` still returns geometry when a
 * mask has clipped every painted pixel, whereas this reads the raster result.
 */
const getMaskedWallPaintEvidence = async (
    page: Page,
    region: { x: number; y: number; width: number; height: number },
) => {
    const screen = await page.locator("[data-draw-room-board='true']").evaluate((board, region) => {
        const svg = board as SVGSVGElement;
        const matrix = svg.getScreenCTM();
        if (!matrix) throw new Error("Masked wall transform is unavailable");
        const point = (x: number, y: number) => {
            const value = svg.createSVGPoint();
            value.x = x;
            value.y = y;
            return value.matrixTransform(matrix);
        };
        const corners = [
            point(region.x, region.y),
            point(region.x + region.width, region.y),
            point(region.x, region.y + region.height),
            point(region.x + region.width, region.y + region.height),
        ];
        const boardBox = svg.getBoundingClientRect();
        return {
            left: Math.min(...corners.map((corner) => corner.x)),
            top: Math.min(...corners.map((corner) => corner.y)),
            right: Math.max(...corners.map((corner) => corner.x)),
            bottom: Math.max(...corners.map((corner) => corner.y)),
            boardLeft: boardBox.left,
            boardTop: boardBox.top,
            boardRight: boardBox.right,
            boardBottom: boardBox.bottom,
        };
    }, region);
    const padding = 2;
    expect(screen.left).toBeGreaterThanOrEqual(screen.boardLeft + padding);
    expect(screen.top).toBeGreaterThanOrEqual(screen.boardTop + padding);
    expect(screen.right).toBeLessThanOrEqual(screen.boardRight - padding);
    expect(screen.bottom).toBeLessThanOrEqual(screen.boardBottom - padding);
    const clip = {
        x: Math.floor(screen.left) - padding,
        y: Math.floor(screen.top) - padding,
        width: Math.ceil(screen.right) - Math.floor(screen.left) + padding * 2,
        height: Math.ceil(screen.bottom) - Math.floor(screen.top) + padding * 2,
    };
    const screenshot = await page.screenshot({ clip });
    const { data, info } = await sharp(screenshot).ensureAlpha().raw().toBuffer({
        resolveWithObject: true,
    });
    let graphitePixels = 0;
    for (let y = 0; y < info.height; y += 1) {
        for (let x = 0; x < info.width; x += 1) {
            const offset = (y * info.width + x) * info.channels;
            const red = data[offset];
            const green = data[offset + 1];
            const blue = data[offset + 2];
            // The hatch/outline is graphite. The window symbol is blue and
            // intentionally excluded, so a cutout cannot pass as wall paint.
            if (red < 120 && green < 130 && blue < 140) graphitePixels += 1;
        }
    }
    return {
        graphitePixels,
        graphiteRatio: graphitePixels / (info.width * info.height),
    };
};

const getOpeningMaskWorldBounds = async (page: Page) =>
    page.locator("#wall-opening-mask polygon").evaluate((polygon) => {
        const box = (polygon as SVGGraphicsElement).getBBox();
        return {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            points: polygon.getAttribute("points") ?? "",
            fill: polygon.getAttribute("fill") ?? "",
        };
    });

// Raster coordinates identify pixel centres. Convert a centre offset back to
// the nearest painted pixel edge before comparing to the <=0.5px contract.
const paintedEdgeDistance = (painted: number, geometry: number, sampleRadius: number) =>
    Math.max(0, Math.abs(painted - geometry) - sampleRadius);

const labelBoxesOverlap = (
    first: Awaited<ReturnType<typeof getDimensionLabelBoxes>>[number],
    second: Awaited<ReturnType<typeof getDimensionLabelBoxes>>[number],
) =>
    Math.min(first.right, second.right) - Math.max(first.left, second.left) > 1 &&
    Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > 1;

test("a closed contour renders every wall as a substantial hatched construction strip", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop wall material is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);

    const material = await getClosedWallMaterialMetrics(page);
    const wallSegments = page.locator("[data-draw-room-wall-segment]");
    await expect(wallSegments).toHaveCount(4);
    await expect(page.locator("[data-draw-room-wall-strip='true']")).toHaveCount(1);
    await expect(wallSegments.locator("[data-draw-room-wall-strip='true']")).toHaveCount(0);
    expect(
        await wallSegments.evaluateAll((segments) =>
            segments.map((segment) => segment.getAttribute("data-draw-room-wall-segment")).sort(),
        ),
    ).toEqual(["rect-bottom", "rect-left", "rect-right", "rect-top"]);

    // One even-odd path contains both mitred envelopes. This prevents the four
    // independently stroked rectangles that previously doubled every corner seam.
    expect(material.d.match(/M /g)).toHaveLength(2);
    expect(material.fill).toContain("wall-hatch");
    expect(material.stroke).toBe("rgb(17, 23, 25)");
    expect(material.strokeWidth).toBe(1.15);

    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 768, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        await drawSimpleRect(page);
        // A phone's initial whole-board view hides unreadable chains.
        await page.getByRole("button", { name: "Вместить" }).click();
        const labels = await getDimensionLabelBoxes(page);
        // A closed rectangle hands open-segment labels over to the
        // architectural chains: exterior and clear-face spans on both sides,
        // including the short vertical values on a phone.
        expect(labels.filter((label) => label.lane === "outer")).toHaveLength(4);
        expect(labels.filter((label) => label.lane === "inner")).toHaveLength(4);
        await expect(page.locator("[data-draw-room-dimension-fallback='true']")).toHaveCount(0);
        for (const label of labels) {
            expect(label.width).toBeGreaterThan(8);
            expect(label.height).toBeGreaterThan(8);
        }
        for (let index = 0; index < labels.length; index += 1) {
            for (let nextIndex = index + 1; nextIndex < labels.length; nextIndex += 1) {
                expect(labelBoxesOverlap(labels[index], labels[nextIndex])).toBe(false);
            }
        }
    }
});

test("wall preview is visible only during a live drag and the top ruler is absent", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop pointer handling is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await expect(page.locator("[data-draw-room-ruler]")).toHaveCount(0);
    const start = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.2, BOARD_HEIGHT_MM * 0.3);
    const end = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.7, BOARD_HEIGHT_MM * 0.3);
    await page.mouse.move(start.x, start.y);
    const wallCursor = page.locator("[data-draw-room-wall-cursor='true']");
    await expect(wallCursor).toHaveCount(1);
    await expect(page.locator("[data-draw-room-construction-guides='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-board='true']")).toHaveCSS("cursor", "none");
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    const liveWall = page.locator("[data-draw-room-wall-live-preview='true']");
    await expect(liveWall).toHaveCount(1);
    await expect(liveWall).toHaveAttribute("points", /,/);
    await expect(wallCursor).toHaveCount(1);
    await expect(wallCursor).toHaveAttribute("data-grid-cell-mm", "100");
    await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(1);
    await expectLiveDimensionsToStayVisibleAndLocal(page);
    const liveLayout = await page
        .locator("[data-draw-room-live-dimensions='true']")
        .evaluate((dimensions) => {
            const material = document.querySelector<SVGPolygonElement>(
                "[data-draw-room-wall-live-preview='true']",
            );
            if (!material) throw new Error("Live wall geometry is unavailable");
            const points = material.points;
            const materialCorners = Array.from(points, ({ x, y }) => ({ x, y }));
            const read = (selector: string) =>
                Array.from(dimensions.querySelectorAll<SVGLineElement>(selector)).map((line) => ({
                    x1: Number(line.getAttribute("x1")),
                    y1: Number(line.getAttribute("y1")),
                    x2: Number(line.getAttribute("x2")),
                    y2: Number(line.getAttribute("y2")),
                }));
            return {
                materialCorners,
                lengthLabels: Array.from(
                    dimensions.querySelectorAll("[data-draw-room-live-length='true']"),
                    (label) => label.textContent,
                ),
                thicknessLabels: Array.from(
                    dimensions.querySelectorAll("[data-draw-room-live-thickness='true']"),
                    (label) => label.textContent,
                ),
                extensionLines: read("[data-draw-room-live-dimension-extension]"),
                dimensionLines: read("[data-draw-room-live-dimension-line]"),
            };
        });
    // The graph span is 8 000 mm; an open contour reads the clear length it
    // will have between corners, one wall thickness less, while both end-face
    // measurements read the actual 100 mm material thickness.
    expect(liveLayout.lengthLabels).toEqual(["7900", "7900"]);
    expect(liveLayout.thicknessLabels).toEqual(["100", "100"]);
    expect(liveLayout.dimensionLines).toHaveLength(4);
    expect(liveLayout.extensionLines).toHaveLength(8);
    expect(liveLayout.materialCorners).toHaveLength(4);
    const [topLeft, topRight, bottomRight, bottomLeft] = liveLayout.materialCorners;
    expect(liveLayout.extensionLines).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ x1: topLeft.x, y1: topLeft.y }),
            expect.objectContaining({ x1: topRight.x, y1: topRight.y }),
            expect.objectContaining({ x1: bottomRight.x, y1: bottomRight.y }),
            expect.objectContaining({ x1: bottomLeft.x, y1: bottomLeft.y }),
        ]),
    );
    await expect(page.locator("[data-draw-room-active-anchor='true']")).toHaveCount(0);
    const liveWallMaterial = await liveWall.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            fill: style.fill,
            stroke: style.stroke,
            strokeLinejoin: style.strokeLinejoin,
            strokeWidth: style.strokeWidth,
            vectorEffect: style.getPropertyValue("vector-effect"),
        };
    });
    await page.mouse.up();
    await expect(page.locator("[data-draw-room-open-contour='true']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-wall-live-preview='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(1);
    // A lone committed wall keeps its length and its end-face thickness.
    await expect(page.locator("[data-draw-room-persistent-dimension-line='true']")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-wall-dimension='persistent']")).toHaveText([
        "7900",
        "100",
    ]);
    await expect(page.locator("[data-draw-room-active-anchor='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-construction-guides='true']")).toHaveCount(0);
    await expect(wallCursor).toHaveCount(0);
    const committedWallMaterial = await page
        .locator("[data-draw-room-wall-strip='true']")
        .evaluate((element) => {
            const style = getComputedStyle(element);
            return {
                fill: style.fill,
                stroke: style.stroke,
                strokeLinejoin: style.strokeLinejoin,
                strokeWidth: style.strokeWidth,
                vectorEffect: style.getPropertyValue("vector-effect"),
            };
        });
    expect(committedWallMaterial).toEqual(liveWallMaterial);

    await page.mouse.move(end.x, end.y + 120);
    await expect(wallCursor).toHaveCount(1);
    await expect(page.locator("[data-draw-room-wall-live-preview='true']")).toHaveCount(0);
});

test("vertical live wall dimensions use the true painted end faces", async ({ page }, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop live envelope geometry is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    const start = await getBoardScreenPoint(page, 7_000, 3_500);
    const end = await getBoardScreenPoint(page, 7_000, 6_000);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 });

    await expectLiveDimensionsToStayVisibleAndLocal(page);

    const liveLayout = await page
        .locator("[data-draw-room-live-dimensions='true']")
        .evaluate((dimensions) => {
            const material = document.querySelector<SVGPolygonElement>(
                "[data-draw-room-wall-live-preview='true']",
            );
            if (!material) throw new Error("Live wall geometry is unavailable");
            return {
                corners: Array.from(material.points, ({ x, y }) => ({ x, y })),
                lengths: Array.from(
                    dimensions.querySelectorAll("[data-draw-room-live-length='true']"),
                    (label) => label.textContent,
                ),
                thicknesses: Array.from(
                    dimensions.querySelectorAll("[data-draw-room-live-thickness='true']"),
                    (label) => label.textContent,
                ),
                extensions: Array.from(
                    dimensions.querySelectorAll<SVGLineElement>(
                        "[data-draw-room-live-dimension-extension]",
                    ),
                    (line) => ({
                        x1: Number(line.getAttribute("x1")),
                        y1: Number(line.getAttribute("y1")),
                    }),
                ),
            };
        });

    expect(liveLayout.lengths).toEqual(["2400", "2400"]);
    expect(liveLayout.thicknesses).toEqual(["100", "100"]);
    const [topLeft, topRight, bottomRight, bottomLeft] = liveLayout.corners;
    expect(liveLayout.extensions).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ x1: topLeft.x, y1: topLeft.y }),
            expect.objectContaining({ x1: topRight.x, y1: topRight.y }),
            expect.objectContaining({ x1: bottomRight.x, y1: bottomRight.y }),
            expect.objectContaining({ x1: bottomLeft.x, y1: bottomLeft.y }),
        ]),
    );
    await page.mouse.up();
    await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(0);
    // A 2.6 m wall is too small at the initial whole-board view for chains.
    await page.getByRole("button", { name: "Вместить" }).click();
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-persistent-dimension-line='true']")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-wall-dimension='persistent']")).toHaveText([
        "2400",
        "100",
    ]);
});

test("live 10 cm wall paint stays inside its grid-aligned material lane", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop raster paint is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    const board = await getRenderedBoardBounds(page);
    await page.mouse.move(board.x + board.width * 0.5, board.y + board.height * 0.5);
    await page.mouse.wheel(0, -500);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(300);

    const start = await getBoardScreenPoint(page, 7_000, 4_000);
    const end = await getBoardScreenPoint(page, 9_000, 4_000);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    await expect(page.locator("[data-draw-room-wall-live-preview='true']")).toBeVisible();
    const paint = await getPaintedWallBounds(page, "[data-draw-room-wall-live-preview='true']");
    expect(
        paintedEdgeDistance(paint.top, paint.geometry.top, paint.sampleRadiusY),
    ).toBeLessThanOrEqual(5);
    expect(
        paintedEdgeDistance(paint.bottom, paint.geometry.bottom, paint.sampleRadiusY),
    ).toBeLessThanOrEqual(5);
    await expect(page.locator("[data-draw-room-wall-axis='true']")).toHaveCount(0);
    await page.mouse.up();
});

test("free wall drawing snaps to existing walls without forcing the next cursor position", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop graph interaction is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await dragOnBoard(page, { x: 0.2, y: 0.3 }, { x: 0.7, y: 0.3 });
    const freePoint = await getBoardScreenPoint(
        page,
        BOARD_WIDTH_MM * 0.88,
        BOARD_HEIGHT_MM * 0.68,
    );
    await page.mouse.move(freePoint.x, freePoint.y);
    const freeCursor = await getWallCursorGridCell(page);
    // The 10 cm material cell is centred on the 10 mm construction point
    // (14 080, 6 800), so its top-left sits half a wall away from it.
    expect(freeCursor.x).toBe(14_030);
    expect(freeCursor.y).toBe(6_750);
    expect(freeCursor.width).toBe(100);
    expect(freeCursor.height).toBe(100);

    // The second wall starts at the middle of the first. The graph reconciles
    // that contact into a real T node, so the original strip becomes two parts.
    await dragOnBoard(page, { x: 0.45, y: 0.3 }, { x: 0.45, y: 0.65 });
    const openContour = page.locator("[data-draw-room-open-contour='true']");
    await expect(openContour.locator("[data-draw-room-wall-strip='true']")).toHaveCount(1);
    await expect(openContour.locator("[data-draw-room-wall-open-union='true']")).toHaveCount(1);
    await expect(openContour.locator("[data-draw-room-wall-segment]")).toHaveCount(3);
    await expect(openContour.locator("polygon")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-preview='true']")).toHaveCount(0);

    // Independent, reordered segments still yield a room as soon as a valid
    // orthogonal cycle exists.
    await dragOnBoard(page, { x: 0.2, y: 0.7 }, { x: 0.7, y: 0.7 });
    await dragOnBoard(page, { x: 0.7, y: 0.7 }, { x: 0.7, y: 0.3 });
    await dragOnBoard(page, { x: 0.2, y: 0.7 }, { x: 0.2, y: 0.3 });
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await expect(page.getByRole("button", { name: "К итогу" })).toBeEnabled();
});

test("wall guides identify endpoint and wall-side attachments during a real drag", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop CAD attachment feedback is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await dragOnBoard(page, { x: 0.25, y: 0.32 }, { x: 0.7, y: 0.32 });

    const endpoint = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.7, BOARD_HEIGHT_MM * 0.32);
    const endpointEnd = await getBoardScreenPoint(
        page,
        BOARD_WIDTH_MM * 0.7,
        BOARD_HEIGHT_MM * 0.58,
    );
    // The cell keeps moving quietly around existing walls; the green
    // attachment UI must not appear until the press actually begins.
    await page.mouse.move(endpoint.x - 12, endpoint.y + 9);
    const guides = page.locator("[data-draw-room-construction-guides='true']");
    await expect(guides).toHaveCount(0);
    await page.mouse.down();
    await expect(guides).toHaveAttribute("data-draw-room-anchor-kind", "endpoint");
    await page.mouse.move(endpointEnd.x, endpointEnd.y, { steps: 10 });
    await expect(page.locator("[data-draw-room-active-anchor='true']")).toHaveAttribute(
        "data-draw-room-anchor-kind",
        "endpoint",
    );
    await expectAttachedDimensionsToBeClear(page);
    await page.mouse.up();

    const side = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.46, BOARD_HEIGHT_MM * 0.32);
    const sideEnd = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.46, BOARD_HEIGHT_MM * 0.58);
    await page.mouse.move(side.x, side.y + 9);
    await expect(guides).toHaveCount(0);
    await page.mouse.down();
    await expect(guides).toHaveAttribute("data-draw-room-anchor-kind", "side");
    await page.mouse.move(sideEnd.x, sideEnd.y, { steps: 10 });
    await expect(page.locator("[data-draw-room-active-anchor='true']")).toHaveAttribute(
        "data-draw-room-anchor-kind",
        "side",
    );
    await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(1);
    await expectAttachedDimensionsToBeClear(page);
    await page.mouse.up();

    await expect(page.locator("[data-draw-room-wall-live-preview='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-open-contour='true']")).toBeVisible();
});

test("attached live dimensions remain collision-free at 25, 100 and 300 percent", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop zoom tracks are covered once");

    // Every zoom case starts from a clean board, not the previous draft.
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    for (const zoom of [25, 100, 300] as const) {
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        const board = await getRenderedBoardBounds(page);
        await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
        if (zoom === 25) await page.mouse.wheel(0, 2_000);
        if (zoom === 300) await page.mouse.wheel(0, -500);
        await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(zoom);

        // These coordinates sit around the initial zoom focus and stay inside
        // the working view at each tested scale. Starting on the known end
        // forces a real magnetic continuation rather than a free-wall layout.
        const freeStart = await getBoardScreenPoint(page, 6_500, 4_500);
        const freeEnd = await getBoardScreenPoint(page, 9_000, 4_500);
        await page.mouse.move(freeStart.x, freeStart.y);
        await page.mouse.down();
        await page.mouse.move(freeEnd.x, freeEnd.y, { steps: 10 });
        await expectLiveDimensionsToStayVisibleAndLocal(page);
        await page.mouse.up();
        const start = await getBoardScreenPoint(page, 9_000, 4_500);
        const end = await getBoardScreenPoint(page, 9_000, 6_000);
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await expect(page.locator("[data-draw-room-construction-guides='true']")).toHaveAttribute(
            "data-draw-room-anchor-kind",
            "endpoint",
        );
        await page.mouse.move(end.x, end.y, { steps: 10 });
        // Until the 2.5 m wall is large on screen its committed labels are
        // deliberately culled; the live labels still must avoid one another
        // and the active magnet.
        await expectAttachedDimensionsToBeClear(page, { expectCommitted: zoom === 300 });
        await page.mouse.up();
    }
});

test("mobile endpoint and side magnets keep all live dimensions clear", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "mobile-chromium",
        "Mobile attachment layout is covered once",
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await dragOnBoard(page, { x: 0.25, y: 0.35 }, { x: 0.7, y: 0.35 });
    const endpoint = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.7, BOARD_HEIGHT_MM * 0.35);
    const endpointEnd = await getBoardScreenPoint(
        page,
        BOARD_WIDTH_MM * 0.7,
        BOARD_HEIGHT_MM * 0.62,
    );
    await page.mouse.move(endpoint.x - 6, endpoint.y + 6);
    await page.mouse.down();
    await page.mouse.move(endpointEnd.x, endpointEnd.y, { steps: 10 });
    await expectAttachedDimensionsToBeClear(page);
    await page.mouse.up();

    const side = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.48, BOARD_HEIGHT_MM * 0.35);
    const sideEnd = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.48, BOARD_HEIGHT_MM * 0.62);
    await page.mouse.move(side.x, side.y + 6);
    await page.mouse.down();
    await page.mouse.move(sideEnd.x, sideEnd.y, { steps: 10 });
    await expectAttachedDimensionsToBeClear(page);
    await page.mouse.up();
});

test("mobile live wall feedback keeps controls and status inside the viewport", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Mobile CAD feedback is covered once");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const start = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.25, BOARD_HEIGHT_MM * 0.35);
    const end = await getBoardScreenPoint(page, BOARD_WIDTH_MM * 0.7, BOARD_HEIGHT_MM * 0.35);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 });

    await expect(page.locator("[data-draw-room-wall-live-preview='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-wall-cursor='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-live-length='true']")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-live-thickness='true']")).toHaveCount(2);
    await expectLiveDimensionsToStayVisibleAndLocal(page);
    await expect(page.locator("[data-draw-room-notice='true']")).toHaveText("Тяните стену");
    const containment = await page.evaluate(() => {
        const primary = document.querySelector<HTMLElement>("button[class*='primary']");
        const status = document.querySelector<HTMLElement>("footer");
        return {
            pageWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
            primaryRight: primary?.getBoundingClientRect().right ?? 0,
            statusHeight: status?.getBoundingClientRect().height ?? 0,
        };
    });
    expect(containment.pageWidth).toBeLessThanOrEqual(containment.viewportWidth);
    expect(containment.primaryRight).toBeLessThanOrEqual(containment.viewportWidth);
    expect(containment.statusHeight).toBeLessThanOrEqual(48);
    await page.mouse.up();
});

test("separate room drawing route makes the gridded field primary and creates a room with openings", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop layout is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const editor = page.locator("[data-draw-room-editor='true']");
    const board = page.locator("[data-draw-room-board='true']");
    const rail = page.getByRole("complementary", { name: "Инструменты чертежа" });

    await expect(editor).toBeVisible();
    await expect(board).toBeVisible();
    await expect(rail).toBeVisible();
    await expect(page).toHaveTitle("Планировщик квартиры · StilFanya");
    const brand = page.getByRole("link", { name: "StilFanya — на главную" });
    await expect(brand).toHaveAttribute("href", "/");
    await expect(brand.locator("svg")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Зажмите левую кнопку",
    );
    const wallTool = page.locator("[data-draw-room-tool='wall']");
    await expect(wallTool).toHaveAttribute("aria-pressed", "true");
    await openToolGroup(page, "opening");
    const doorTool = page.locator("[data-draw-room-door-kind='room']");
    await expect(doorTool).toBeEnabled();
    await expect(page.locator("[data-draw-room-tool='window']")).toBeEnabled();
    await doorTool.click();
    await expect(doorTool).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#draw-room-openings-hint")).toContainText(
        "Завершите внешний контур",
    );
    await openToolGroup(page, "walls");
    await wallTool.click();

    const geometry = await page.evaluate(() => {
        const board = document.querySelector<HTMLElement>('[data-draw-room-board="true"]');
        const editor = document.querySelector<HTMLElement>('[data-draw-room-editor="true"]');
        const boardBox = board?.getBoundingClientRect();
        const editorBox = editor?.getBoundingClientRect();
        return {
            boardArea: (boardBox?.width ?? 0) * (boardBox?.height ?? 0),
            editorArea: (editorBox?.width ?? 0) * (editorBox?.height ?? 0),
            documentHeight: document.documentElement.scrollHeight,
            viewportHeight: window.innerHeight,
        };
    });
    // The project/view row and the notice row sit above the board, so it
    // fills about two thirds of the editor at 1280 × 720.
    expect(geometry.boardArea / geometry.editorArea).toBeGreaterThan(0.65);
    await expectSquareGrid(page);
    await expectCadSurfaceAlignment(page);
    expect(geometry.documentHeight).toBeLessThanOrEqual(geometry.viewportHeight);
    await expect(page.getByText("Поставьте первый угол", { exact: true })).toHaveCount(0);

    await drawSimpleRect(page);

    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-wall-strip='true']")).toHaveCount(1);
    // Each exterior and clear-face span is dimensioned on both of its sides.
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);
    await expect(page.locator("[data-draw-room-dimension-chain='inner']")).toHaveCount(4);
    const rectangleDimensions = await getArchitecturalDimensionGeometry(page);
    const rectangleOuter = rectangleDimensions.filter((dimension) => dimension.kind === "outer");
    const rectangleInner = rectangleDimensions.filter((dimension) => dimension.kind === "inner");
    const unique = <T>(values: T[]) => Array.from(new Set(values));
    expect(unique(rectangleOuter.map((dimension) => dimension.label)).sort()).toEqual([
        "4700",
        "9700",
    ]);
    expect(unique(rectangleInner.map((dimension) => dimension.label)).sort()).toEqual([
        "4500",
        "9500",
    ]);
    // The clear faces lie a real 100 mm material lane inside each matching
    // outer face: a full span differs by exactly 2 × 100 mm.
    expect(
        unique(rectangleOuter.map((dimension) => dimension.length)).sort(
            (first, second) => first - second,
        ),
    ).toEqual([4700, 9700]);
    expect(
        unique(rectangleInner.map((dimension) => dimension.length)).sort(
            (first, second) => first - second,
        ),
    ).toEqual([4500, 9500]);
    // Extension lines begin on the two actual top wall faces, not on the
    // logical construction centre line at y=2300.
    expect(rectangleOuter.find((dimension) => dimension.id === "outer-0")?.extensionStart).toEqual({
        x: 3150,
        y: 2250,
    });
    await expect(page.locator("[data-draw-room-summary='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-preview='true'] circle")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "К итогу" })).toBeEnabled();
    await openToolGroup(page, "opening");
    await expect(page.locator("[data-draw-room-door-kind='room']")).toBeEnabled();
    await expect(page.locator("[data-draw-room-tool='window']")).toBeEnabled();

    await page.locator("[data-draw-room-door-kind='room']").click();
    await pointOnBoard(page, 0.5, 0.69);
    const door = page.locator("[data-draw-room-opening='door']");
    await expect(door).toBeVisible();
    await expect(door.locator("line")).toHaveCount(2);
    await expect(door.locator("path")).toBeVisible();

    await page.locator("[data-draw-room-tool='window']").click();
    await pointOnBoard(page, 0.5, 0.23);
    const windowOpening = page.locator("[data-draw-room-opening='window']");
    await expect(windowOpening).toHaveCount(1);
    await expect(windowOpening).toHaveCSS("stroke", "rgb(62, 137, 173)");
});

test("selection grips move a complete wall and keep its opening attached", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop pointer editing is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "domcontentloaded" });
    await drawSimpleRect(page);
    await expect(page.locator("[data-draw-room-tool='select']")).toHaveAttribute(
        "aria-pressed",
        "true",
    );

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    await pointOnBoard(page, 0.5, 0.69);

    const editor = page.locator("[data-draw-room-wall-editor='true']");
    await expect(editor).toBeVisible();
    await expect(editor.locator("[data-draw-room-wall-edit-edge]")).toHaveCount(4);
    await expect(page.locator("[data-draw-room-wall-grips='true']")).toHaveCount(0);
    const readEdges = () =>
        page.locator("[data-draw-room-wall-edit-edge]").evaluateAll((edges) =>
            edges.map((edge) => {
                const line = edge.querySelector("line");
                return {
                    x1: Number(line?.getAttribute("x1")),
                    y1: Number(line?.getAttribute("y1")),
                    x2: Number(line?.getAttribute("x2")),
                    y2: Number(line?.getAttribute("y2")),
                };
            }),
        );
    const initialEdges = await readEdges();
    const initialDoorY = await page
        .locator("[data-draw-room-opening='door'] > line")
        .first()
        .getAttribute("y1");

    // A wall is selected first. Only then are its three exact grips exposed.
    const selectBottomWall = await getBoardScreenPoint(page, 5000, 6900);
    await page.mouse.click(selectBottomWall.x, selectBottomWall.y);
    await expect(
        page.locator(
            "[data-draw-room-wall-edit-edge='2'][data-draw-room-wall-edit-selected='true']",
        ),
    ).toHaveCount(1);
    await expect(
        page.locator("[data-draw-room-wall-grips='true'] [data-draw-room-wall-edit-grab]"),
    ).toHaveCount(3);

    // Dragging the middle of the bottom wall translates the complete wall.
    // Its doorway must follow instead of being detached or silently removed.
    // The movement grip avoids doorways so selecting a door remains possible.
    const grip = page.locator("[data-draw-room-wall-edit-grab='middle']");
    const gripX = Number(await grip.getAttribute("cx"));
    const gripY = Number(await grip.getAttribute("cy"));
    const start = await getBoardScreenPoint(page, gripX, gripY);
    const end = await getBoardScreenPoint(page, gripX, gripY - 500);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 });
    await page.mouse.up();

    const movedEdges = await readEdges();
    expect(movedEdges[2].y1).toBe(initialEdges[2].y1 - 500);
    expect(movedEdges[2].y2).toBe(initialEdges[2].y2 - 500);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(1);
    expect(
        Number(
            await page.locator("[data-draw-room-opening='door'] > line").first().getAttribute("y1"),
        ),
    ).toBe(Number(initialDoorY) - 500);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Проёмы и стыки сохранены",
    );
});

test("an endpoint grip keeps the opposite wall joint fixed", async ({ page }, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop pointer editing is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "domcontentloaded" });
    await drawSimpleRect(page);
    await expect(page.locator("[data-draw-room-tool='select']")).toHaveAttribute(
        "aria-pressed",
        "true",
    );

    const readEdges = () =>
        page.locator("[data-draw-room-wall-edit-edge]").evaluateAll((edges) =>
            edges.map((edge) => {
                const line = edge.querySelector("line");
                return {
                    x1: Number(line?.getAttribute("x1")),
                    y1: Number(line?.getAttribute("y1")),
                    x2: Number(line?.getAttribute("x2")),
                    y2: Number(line?.getAttribute("y2")),
                };
            }),
        );
    const initial = await readEdges();

    // Edge 1 is the right wall. Selecting it exposes grips only for this wall,
    // so its upper handle can be unambiguous even at a shared corner.
    const selectRightWall = await getBoardScreenPoint(page, 12800, 4600);
    await page.mouse.click(selectRightWall.x, selectRightWall.y);
    await expect(
        page.locator(
            "[data-draw-room-wall-edit-edge='1'][data-draw-room-wall-edit-selected='true']",
        ),
    ).toHaveCount(1);
    await expect(
        page.locator("[data-draw-room-wall-grips='true'] [data-draw-room-wall-edit-grab]"),
    ).toHaveCount(3);

    // The upper handle changes the adjacent top wall; the lower right joint
    // stays at the old point.
    const upperRightGrip = page.locator(
        "[data-draw-room-wall-grips='true'] [data-draw-room-wall-edit-grab='start']",
    );
    const gripX = Number(await upperRightGrip.getAttribute("cx"));
    const gripY = Number(await upperRightGrip.getAttribute("cy"));
    const start = await getBoardScreenPoint(page, gripX, gripY);
    const end = await getBoardScreenPoint(page, gripX, 2800);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 });
    await page.mouse.up();

    const moved = await readEdges();
    expect(moved[1].x1).toBe(initial[1].x1);
    expect(moved[1].x2).toBe(initial[1].x2);
    expect(moved[1].y1).toBe(initial[1].y1 + 500);
    expect(moved[1].y2).toBe(initial[1].y2);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "противоположный стык остался закреплённым",
    );
});

test("selection grips also move an interior wall and keep its door attached", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop pointer editing is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "domcontentloaded" });
    await drawSimpleRect(page);
    await page.locator("[data-draw-room-tool='wall']").click();
    await dragOnBoardWorld(page, { x: 8000, y: 2300 }, { x: 8000, y: 6900 });

    const branch = page.locator("[data-draw-room-wall-branch='true']").first();
    await expect(branch).toHaveCount(1);
    const branchId = await branch.getAttribute("data-draw-room-wall-segment");
    expect(branchId).toBeTruthy();

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    const doorPoint = await getBoardScreenPoint(page, 8000, 4600);
    await page.mouse.click(doorPoint.x, doorPoint.y);
    const door = page.locator("[data-draw-room-opening='door']");
    await expect(door).toBeVisible();
    const beforeDoorX = Number(await door.locator("line").first().getAttribute("x1"));

    const branchPoint = await getBoardScreenPoint(page, 8000, 3300);
    await page.mouse.click(branchPoint.x, branchPoint.y);
    const selectedBranch = page.locator(
        `[data-draw-room-wall-edit-segment='${branchId}'][data-draw-room-wall-edit-selected='true']`,
    );
    await expect(selectedBranch).toHaveCount(1);
    await expect(
        page.locator("[data-draw-room-wall-grips='true'] [data-draw-room-wall-edit-grab]"),
    ).toHaveCount(3);

    const grip = page.locator("[data-draw-room-wall-edit-grab='middle']");
    const gripX = Number(await grip.getAttribute("cx"));
    const gripY = Number(await grip.getAttribute("cy"));
    await dragOnBoardWorld(page, { x: gripX, y: gripY }, { x: gripX + 500, y: gripY });
    expect(Number(await selectedBranch.locator("line").first().getAttribute("x1"))).toBe(8500);
    expect(Number(await door.locator("line").first().getAttribute("x1"))).toBe(beforeDoorX + 500);

    // The top grip moves its attached exterior wall, while the lower joint of
    // the selected interior wall remains fixed.
    await dragOnBoardWorld(page, { x: 8500, y: 2300 }, { x: 8500, y: 2800 });
    expect(Number(await selectedBranch.locator("line").first().getAttribute("y1"))).toBe(2800);
    expect(Number(await selectedBranch.locator("line").first().getAttribute("y2"))).toBe(6900);
});

test("openings are cut from wall material and expose an accessible inspector", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop opening behavior is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    const doorPreviewPoint = await getBoardScreenPoint(
        page,
        BOARD_WIDTH_MM * 0.5,
        BOARD_HEIGHT_MM * 0.23,
    );
    await page.mouse.move(doorPreviewPoint.x, doorPreviewPoint.y);
    const doorPreview = page.locator("[data-draw-room-opening-preview='door']");
    await expect(doorPreview).toBeVisible();
    await expect(doorPreview.locator("circle")).toHaveCount(1);
    await expect(doorPreview.locator("path")).toHaveCount(1);
    // The door being placed already splits the wall's chain at the cursor.
    await expect(
        page.locator("[data-draw-room-dimension-id$='-cut-1'] [data-draw-room-wall-dimension]"),
    ).toContainText(["90", "90"]);
    await pointOnBoard(page, 0.5, 0.69);
    const door = page.locator("[data-draw-room-opening='door']");
    await expect(door).toHaveCount(1);
    await expect(page.locator("#wall-opening-mask polygon")).toHaveCount(1);
    const inspector = page.getByLabel("Параметры: дверь");
    await expect(inspector).toBeVisible();
    const width = inspector.getByLabel("Ширина, мм");
    await width.fill("1000");
    await expect(width).toHaveValue("1000");
    await expect(door).toHaveAttribute("data-door-width-mm", "1000");
    await expect(door).toHaveAttribute("data-door-sweep-mm", "1000");
    // The wall chains carry the opening: wall | door | wall, in centimetres.
    await expect(page.locator("[data-draw-room-door-width-label]")).toHaveCount(0);
    await expect(
        page.locator("[data-draw-room-dimension-id$='-cut-1'] [data-draw-room-wall-dimension]"),
    ).toContainText(["100", "100"]);
    await expect
        .poll(async () =>
            page.evaluate(() => {
                const saved = localStorage.getItem("stylefinder:draw-room-editor:v1");
                return saved ? JSON.parse(saved).doors[0] : null;
            }),
        )
        .toMatchObject({ width: 1000, clearanceDepth: 1000 });
    await width.fill("1250");
    await expect(width).toHaveValue("1000");
    await expect(door).toHaveAttribute("data-door-width-mm", "1000");
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText("Размер не изменён");
    await expect(inspector.getByText("От начала стены, мм", { exact: true })).toBeVisible();
    await inspector.getByRole("button", { name: "Справа" }).click();
    await expect(inspector.getByRole("button", { name: "Справа" })).toHaveAttribute(
        "aria-pressed",
        "true",
    );
    const doorLine = door.locator("line").first();
    const beforeDrag = await doorLine.boundingBox();
    expect(beforeDrag).not.toBeNull();
    await page.mouse.move(
        (beforeDrag?.x ?? 0) + (beforeDrag?.width ?? 0) / 2,
        (beforeDrag?.y ?? 0) + (beforeDrag?.height ?? 0) / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
        (beforeDrag?.x ?? 0) + (beforeDrag?.width ?? 0) / 2 + 100,
        (beforeDrag?.y ?? 0) + (beforeDrag?.height ?? 0) / 2,
    );
    await page.mouse.up();
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText("Проём перемещён");

    await inspector.getByRole("button", { name: "Закрыть параметры проёма" }).click();
    await expect(
        page.locator("[data-draw-room-dimension-id$='-cut-1'] [data-draw-room-wall-dimension]"),
    ).toContainText(["100", "100"]);

    await page.locator("[data-draw-room-tool='window']").click();
    await pointOnBoard(page, 0.5, 0.23);
    await expect(page.locator("[data-draw-room-opening='window']")).toHaveCount(1);
    await expect(page.locator("#wall-opening-mask polygon")).toHaveCount(2);
});

test("a window faces the street and brings a radiator that one undo takes back with it", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Window drawing is covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    // Wall centre lines; the top wall's room face is y = 2050, its street face y = 1950.
    await drawMeasuredRectangle(page, { x: 3000, y: 2000 }, 6000, 4000);
    await page.getByRole("button", { name: "Вместить" }).click();
    const saved = () =>
        page.evaluate(() =>
            JSON.parse(localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}"),
        );

    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-tool='window']").click();
    const topWall = await getBoardScreenPoint(page, 6000, 2000);
    await page.mouse.move(topWall.x, topWall.y);
    // The ghost already shows the radiator the window will bring.
    await expect(page.locator("[data-draw-room-radiator-preview='true']")).toHaveCount(1);
    await page.mouse.click(topWall.x, topWall.y);

    const window = page.locator("[data-draw-room-opening='window']");
    await expect(window).toHaveCount(1);
    await expect(window).toHaveCSS("stroke", "rgb(62, 137, 173)");
    // The blue band lies on the street face of the wall, not in the room.
    await expect(window.locator("line")).toHaveAttribute("y1", "1950");
    await expect(window.locator("line")).toHaveAttribute("y2", "1950");
    const radiator = page.locator("[data-draw-room-radiator]");
    await expect(radiator).toHaveCount(1);
    await expect
        .poll(async () => (await saved()).radiators?.[0])
        .toMatchObject({ wall: "top", width: 850, depth: 80, offset: 2530 });
    const card = page.locator("[data-draw-room-opening-inspector='window']");
    await expect(card.locator("[data-draw-room-window-radiator]")).toContainText("850 × 80 мм");

    // Window and radiator came in one step, so one undo removes both.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(window).toHaveCount(0);
    await expect(radiator).toHaveCount(0);
    await page.getByRole("button", { name: "Вернуть", exact: true }).click();
    await expect(window).toHaveCount(1);
    await expect(radiator).toHaveCount(1);

    // The card adds a radiator back after it was removed, and deleting the
    // window takes its radiator along.
    await window.focus();
    await page.keyboard.press("Enter");
    await card.getByRole("button", { name: "Изменить радиатор" }).click();
    await page
        .locator("[data-draw-room-radiator-inspector='true']")
        .getByRole("button", { name: "Удалить радиатор" })
        .click();
    await expect(radiator).toHaveCount(0);
    await window.focus();
    await page.keyboard.press("Enter");
    await expect(card.locator("[data-draw-room-window-radiator]")).toContainText("Нет");
    await card.getByRole("button", { name: "Добавить радиатор" }).click();
    await expect(radiator).toHaveCount(1);
    await card.getByRole("button", { name: "Удалить окно" }).last().click();
    await expect(window).toHaveCount(0);
    await expect(radiator).toHaveCount(0);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "вместе с радиатором",
    );
});

test("a double door hangs two half leaves on both jambs, placed or edited", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Door drawing is covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 3000, y: 2000 }, 6000, 4000);
    await page.getByRole("button", { name: "Вместить" }).click();

    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-door-kind='swing-double']").click();
    const bottomWall = await getBoardScreenPoint(page, 6000, 6000);
    await page.mouse.move(bottomWall.x, bottomWall.y);
    const ghost = page.locator("[data-draw-room-opening-preview='door']");
    await expect(ghost.locator("circle")).toHaveCount(2);
    await expect(ghost.locator("path")).toHaveCount(2);
    await page.mouse.click(bottomWall.x, bottomWall.y);

    const door = page.locator("[data-draw-room-opening='door']");
    // Each leaf is half the opening wide and its arc ends at the middle.
    const expectHalfLeaves = async () => {
        const shape = await door.evaluate((group) => {
            const lines = Array.from(group.querySelectorAll("line")).map((line) =>
                ["x1", "y1", "x2", "y2"].map((name) => Number(line.getAttribute(name))),
            );
            const ends = Array.from(group.querySelectorAll("path")).map((path) =>
                (path.getAttribute("d") ?? "").trim().split(/\s+/).slice(-2).map(Number),
            );
            return { lines, ends, width: Number(group.getAttribute("data-door-width-mm")) };
        });
        const [threshold, ...leaves] = shape.lines;
        const middle = [(threshold[0] + threshold[2]) / 2, (threshold[1] + threshold[3]) / 2];
        expect(leaves).toHaveLength(2);
        for (const [x1, y1, x2, y2] of leaves) {
            expect(Math.hypot(x2 - x1, y2 - y1)).toBeCloseTo(shape.width / 2, 3);
        }
        expect(new Set(leaves.map(([x1, y1]) => `${x1},${y1}`)).size).toBe(2);
        for (const end of shape.ends) expect(end).toEqual(middle);
    };
    await expect(door).toHaveCount(1);
    await expectHalfLeaves();

    // The card offers no hinge side for a double door, and a hinge chosen
    // while it was single leaves no trace once it is double again.
    const card = page.locator("[data-draw-room-opening-inspector='door']");
    await expect(card.getByRole("button", { name: "Справа", exact: true })).toHaveCount(0);
    await card.getByRole("button", { name: "Распашная", exact: true }).click();
    await card.getByRole("button", { name: "Справа", exact: true }).click();
    await card.getByRole("button", { name: "Двустворчатая", exact: true }).click();
    await expect(door).toHaveAttribute("data-door-kind", "swing-double");
    await expectHalfLeaves();
});

test("partition door width rejects a leaf sweep into other wall material", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Partition resize geometry is covered once in Chromium",
    );
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 3000, y: 3000 }, 4000, 4000);
    await page.locator("[data-draw-room-tool='wall']").click();
    await dragOnBoardWorld(page, { x: 3000, y: 4200 }, { x: 7000, y: 4200 });
    await expect(page.locator("[data-draw-room-wall-branch='true']")).toHaveCount(1);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    const partitionDoor = await getBoardScreenPoint(page, 5000, 4200);
    await page.mouse.click(partitionDoor.x, partitionDoor.y);
    const inspector = page.getByLabel("Параметры: дверь");
    const width = inspector.getByLabel("Ширина, мм");
    await expect(inspector).toContainText("Привязано к перегородке");
    await expect(width).toHaveValue("900");

    // The 900 mm swing just clears the exterior material above the divider.
    // At 1200 mm it reaches that material, so the original door must remain.
    await inspector.getByRole("button", { name: "Справа от линии" }).click();
    await expect(inspector.getByRole("button", { name: "Справа от линии" })).toHaveAttribute(
        "aria-pressed",
        "true",
    );
    await width.fill("1200");
    await expect(width).toHaveValue("900");
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveAttribute(
        "data-door-width-mm",
        "900",
    );
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );
});

test("one wall workflow derives a partition and blocks a door swing through other material", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "One Chromium run covers unified walls and physical door clearance",
    );

    const addWallByCoordinates = async (values: [number, number, number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        await expect(inputs).toHaveCount(4);
        for (let index = 0; index < values.length; index += 1) {
            await inputs.nth(index).fill(String(values[index]));
        }
        await panel.getByRole("button", { name: "Добавить стену" }).click();
        await expect(panel).toBeHidden();
    };
    const addDoorByCoordinates = async (point: [number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        await expect(inputs).toHaveCount(2);
        await inputs.nth(0).fill(String(point[0]));
        await inputs.nth(1).fill(String(point[1]));
        await panel.getByRole("button", { name: "Добавить дверь" }).click();
        await expect(panel).toBeHidden();
    };

    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await expect(page.locator("[data-draw-room-tool='partition']")).toHaveCount(0);
    await expect(page.getByText("Перегородки", { exact: true })).toHaveCount(0);

    await addWallByCoordinates([3000, 3000, 7000, 3000]);
    await addWallByCoordinates([7000, 3000, 7000, 7000]);
    await addWallByCoordinates([7000, 7000, 3000, 7000]);
    await addWallByCoordinates([3000, 7000, 3000, 3000]);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();

    const restoreTools = page.getByRole("button", { name: "Инструменты", exact: true });
    if (await restoreTools.isVisible()) await restoreTools.click();
    await page.locator("[data-draw-room-tool='wall']").click();
    await page.getByRole("button", { name: /Координаты/ }).click();
    await expect(
        page.locator("[data-draw-room-keyboard-entry='true'] option[value='partition']"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Закрыть ввод по координатам" }).click();
    await addWallByCoordinates([5000, 3000, 5000, 7000]);
    await expect(page.locator("[data-draw-room-wall-branch='true']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-region]")).toHaveCount(2);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    const partitionDoorPoint = await getBoardScreenPoint(page, 5000, 4500);
    await page.mouse.click(partitionDoorPoint.x, partitionDoorPoint.y);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(1);
    await expect(page.getByLabel("Параметры: дверь")).toContainText("Привязано к перегородке");

    // A bottom-wall door at this x-coordinate swings into the divider. It is
    // rose in preview and cannot be committed by either pointer or keyboard.
    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    const blockedPoint = await getBoardScreenPoint(page, 4600, 7000);
    await page.mouse.move(blockedPoint.x, blockedPoint.y);
    const blockedPreview = page.locator("[data-draw-room-opening-preview='door']");
    await expect(blockedPreview).toHaveClass(/openingInvalid/);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );
    await page.mouse.click(blockedPoint.x, blockedPoint.y);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(1);
    await addDoorByCoordinates([4600, 7000]);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );

    const validExteriorPoint = await getBoardScreenPoint(page, 3600, 7000);
    await page.mouse.click(validExteriorPoint.x, validExteriorPoint.y);
    const doors = page.locator("[data-draw-room-opening='door']");
    await expect(doors).toHaveCount(2);
    const exteriorLine = doors.nth(1).locator("line").first();
    const lineBox = await exteriorLine.boundingBox();
    expect(lineBox).not.toBeNull();
    await page.mouse.move(
        (lineBox?.x ?? 0) + (lineBox?.width ?? 0) / 2,
        (lineBox?.y ?? 0) + (lineBox?.height ?? 0) / 2,
    );
    await page.mouse.down();
    const blockedDragTarget = await getBoardScreenPoint(page, 4600, 7000);
    await page.mouse.move(blockedDragTarget.x, blockedDragTarget.y, { steps: 12 });
    await expect(doors.nth(1)).toHaveClass(/openingInvalid/);
    await page.mouse.up();
    await expect(doors).toHaveCount(2);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );
});

test("near-perimeter partition doors cannot sweep through exterior wall material", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "One Chromium run covers every pre-commit route for the exterior wall collision",
    );

    const addWallByCoordinates = async (values: [number, number, number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        for (let index = 0; index < values.length; index += 1) {
            await inputs.nth(index).fill(String(values[index]));
        }
        await panel.getByRole("button", { name: "Добавить стену" }).click();
        await expect(panel).toBeHidden();
    };
    const addDoorByCoordinates = async (point: [number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        await inputs.nth(0).fill(String(point[0]));
        await inputs.nth(1).fill(String(point[1]));
        await panel.getByRole("button", { name: "Добавить дверь" }).click();
        await expect(panel).toBeHidden();
    };
    const buildNearTopPartition = async (divider: [number, number, number, number]) => {
        await addWallByCoordinates([3000, 3000, 7000, 3000]);
        await addWallByCoordinates([7000, 3000, 7000, 7000]);
        await addWallByCoordinates([7000, 7000, 3000, 7000]);
        await addWallByCoordinates([3000, 7000, 3000, 3000]);
        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await page.locator("[data-draw-room-tool='wall']").click();
        await addWallByCoordinates(divider);
        await expect(page.locator("[data-draw-room-wall-branch='true']")).toHaveCount(1);
        await openToolGroup(page, "opening");
        await page.locator("[data-draw-room-door-kind='room']").click();
    };

    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    // Reversing this physical wall makes the standard inward door point into
    // the 500 mm upper bay. Both pointer and keyboard candidates must be rose
    // and leave the draft unchanged before a door exists.
    await buildNearTopPartition([7000, 3500, 3000, 3500]);
    const blockedPoint = await getBoardScreenPoint(page, 4500, 3500);
    await page.mouse.move(blockedPoint.x, blockedPoint.y);
    await expect(page.locator("[data-draw-room-opening-preview='door']")).toHaveClass(
        /openingInvalid/,
    );
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );
    await page.mouse.click(blockedPoint.x, blockedPoint.y);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(0);
    await addDoorByCoordinates([4500, 3500]);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );

    // The opposite direction is a valid partition opening. Changing its side
    // in the inspector must go through the same material helper and keep the
    // persisted door on its safe side. The preceding unified-wall scenario
    // covers the corresponding blocked drag along a physical host wall.
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await buildNearTopPartition([3000, 3500, 7000, 3500]);
    const validPoint = await getBoardScreenPoint(page, 4500, 3500);
    await page.mouse.click(validPoint.x, validPoint.y);
    const doors = page.locator("[data-draw-room-opening='door']");
    await expect(doors).toHaveCount(1);
    const inspector = page.getByLabel("Параметры: дверь");
    await expect(inspector).toContainText("Привязано к перегородке");
    await inspector.getByRole("button", { name: "Справа от линии" }).click();
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "пересекает другую стену",
    );
    await expect(doors).toHaveCount(1);
    await expect(inspector.getByRole("button", { name: "Слева от линии" })).toHaveAttribute(
        "aria-pressed",
        "true",
    );
});

test("tablet selected partition door reserves a real CAD canvas beside its inspector", async ({
    page,
    context,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The 820 px inspector/canvas composition is measured once in Chromium",
    );
    await page.setViewportSize({ width: 820, height: 900 });
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const addWallByCoordinates = async (values: [number, number, number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        const inputs = panel.locator("input");
        for (let index = 0; index < values.length; index += 1) {
            await inputs.nth(index).fill(String(values[index]));
        }
        await panel.getByRole("button", { name: "Добавить стену" }).click();
        await expect(panel).toBeHidden();
    };

    await addWallByCoordinates([3000, 3000, 7000, 3000]);
    await addWallByCoordinates([7000, 3000, 7000, 7000]);
    await addWallByCoordinates([7000, 7000, 3000, 7000]);
    await addWallByCoordinates([3000, 7000, 3000, 3000]);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    // Below 900 px the tool sheet starts folded so it does not cover the canvas.
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();
    await addWallByCoordinates([5000, 3000, 5000, 7000]);
    await page.getByRole("button", { name: "Вместить" }).click();
    await expect(page.locator("[data-draw-room-region]")).toHaveCount(2);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    const partitionDoor = await getBoardScreenPoint(page, 5000, 4500);
    await page.mouse.click(partitionDoor.x, partitionDoor.y);
    const inspector = page.getByLabel("Параметры: дверь");
    await expect(inspector).toBeVisible();
    await expect(inspector.getByLabel("Ширина, мм")).toBeVisible();

    await expect
        .poll(async () => getOpeningInspectorCadBounds(page), { timeout: 3_000 })
        .toMatchObject({
            regionMetricCount: 6,
            dimensionCount: expect.any(Number),
            overlaps: [],
        });
    const bounds = await getOpeningInspectorCadBounds(page);
    expect(bounds.dimensionCount).toBeGreaterThan(0);
    expect(bounds.board.right).toBeLessThanOrEqual(bounds.inspector.left - 8);

    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.getByRole("button", { name: "Вместить" }).click();
        await expect
            .poll(async () => getOpeningInspectorCadBounds(page), { timeout: 3_000 })
            .toMatchObject({
                regionMetricCount: 6,
                overlaps: [],
            });
        if (viewport.width === 375) {
            const widthControl = inspector.getByLabel("Ширина, мм");
            const widthBox = await widthControl.boundingBox();
            expect(widthBox?.height).toBeGreaterThanOrEqual(44);
        }
    }

    // A legacy graph deliberately has no `wallThickness`. Start it in a new
    // tab so the current React instance cannot race its autosave while the
    // pre-hydration fixture is restored.
    const legacyDraft = await page.evaluate(() => {
        const key = "stylefinder:draw-room-editor:v1";
        const saved = localStorage.getItem(key);
        if (!saved) throw new Error("Expected a persisted DrawRoom draft");
        const draft = JSON.parse(saved) as { wallThickness?: number };
        delete draft.wallThickness;
        return JSON.stringify(draft);
    });
    await page.close();
    const legacyPage = await context.newPage();
    await legacyPage.setViewportSize({ width: 820, height: 900 });
    await legacyPage.addInitScript((serialized) => {
        localStorage.setItem("stylefinder:draw-room-editor:v1", serialized);
    }, legacyDraft);
    await legacyPage.goto("/planner/draw", { waitUntil: "networkidle" });
    await expect(legacyPage.locator("[data-draw-room-board='true']")).toHaveAttribute(
        "data-grid-snap-mm",
        "50",
    );
    await legacyPage.getByRole("button", { name: "Вместить" }).click();
    const restoredDoor = legacyPage.locator("[data-draw-room-opening='door']");
    await expect(restoredDoor).toHaveCount(1);
    await openToolGroup(legacyPage, "walls");
    await legacyPage.locator("[data-draw-room-tool='select']").click();
    const restoredDoorPoint = await getBoardScreenPoint(legacyPage, 5000, 4500);
    await legacyPage.mouse.click(restoredDoorPoint.x, restoredDoorPoint.y);
    await expect(legacyPage.getByLabel("Параметры: дверь")).toBeVisible();
    await expect
        .poll(async () => getOpeningInspectorCadBounds(legacyPage), { timeout: 3_000 })
        .toMatchObject({
            regionMetricCount: 6,
            overlaps: [],
        });
    await legacyPage.screenshot({
        path: testInfo.outputPath("tablet-opening-inspector-canvas.png"),
    });
});

test("explicit world-space opening mask keeps hatched walls visible through zoom and pan", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop raster mask regression is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);

    const mask = page.locator("#wall-opening-mask");
    await expect(mask).toHaveAttribute("maskUnits", "userSpaceOnUse");
    await expect(mask).toHaveAttribute("maskContentUnits", "userSpaceOnUse");
    // The new scene has 100 mm walls: cover the visible CAD plane plus one
    // physical band on all sides. The plane has no hard 16 × 10 m edge, so
    // this envelope follows the viewBox while zooming and panning.
    const maskView = await getViewBox(page);
    const maskBounds = await mask.evaluate((element) => ({
        x: Number(element.getAttribute("x")),
        y: Number(element.getAttribute("y")),
        width: Number(element.getAttribute("width")),
        height: Number(element.getAttribute("height")),
    }));
    expect(maskBounds.x).toBeCloseTo(maskView.x - 100, 2);
    expect(maskBounds.y).toBeCloseTo(maskView.y - 100, 2);
    expect(maskBounds.width).toBeCloseTo(maskView.width + 200, 2);
    expect(maskBounds.height).toBeCloseTo(maskView.height + 200, 2);
    await expect(page.locator("[data-draw-room-wall-union='true']")).toHaveAttribute(
        "mask",
        "url(#wall-opening-mask)",
    );
    await expect(mask.locator("polygon")).toHaveCount(0);
    const unopenedWall = await getMaskedWallPaintEvidence(page, {
        x: 6_400,
        y: 2_250,
        width: 320,
        height: 100,
    });
    expect(unopenedWall.graphitePixels).toBeGreaterThan(18);
    expect(unopenedWall.graphiteRatio).toBeGreaterThan(0.035);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-tool='window']").click();
    await pointOnBoard(page, 0.5, 0.69);
    await expect(page.locator("[data-draw-room-opening='window']")).toHaveCount(1);

    const opening = await getOpeningMaskWorldBounds(page);
    expect(opening.fill).toBe("#000");
    expect(opening.width).toBeGreaterThanOrEqual(1200);
    const materialPatch = {
        x: opening.x - 420,
        y: opening.y,
        width: 320,
        height: opening.height,
    };
    const assertPaintAndCutout = async () => {
        const material = await getMaskedWallPaintEvidence(page, materialPatch);
        const cutout = await getMaskedWallPaintEvidence(page, opening);
        // The adjacent wall still has a substantial graphite hatch/outline;
        // the blue window marker cannot substitute for that material inside
        // the black mask cutout.
        expect(material.graphitePixels).toBeGreaterThan(18);
        expect(material.graphiteRatio).toBeGreaterThan(0.035);
        expect(cutout.graphiteRatio).toBeLessThan(material.graphiteRatio * 0.3);
    };

    await page.getByLabel("Закрыть параметры проёма").click();
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='select']").click();
    for (const delta of [-180, -180, -180]) {
        const focus = await getBoardScreenPoint(
            page,
            opening.x + opening.width / 2,
            opening.y + opening.height / 2,
        );
        const before = await getScalePercent(page);
        await page.mouse.move(focus.x, focus.y);
        await page.mouse.wheel(0, delta);
        await expect
            .poll(async () => getScalePercent(page), { timeout: 3_000 })
            .toBeGreaterThan(before);
        await assertPaintAndCutout();
        expect((await getOpeningMaskWorldBounds(page)).points).toBe(opening.points);
    }

    const beforePan = await getViewBox(page);
    const panStart = await getBoardScreenPoint(
        page,
        opening.x + opening.width / 2,
        opening.y - 500,
    );
    // A left drag over empty canvas in «Выбрать» draws a selection frame;
    // the middle button moves the field.
    await page.mouse.move(panStart.x, panStart.y);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(panStart.x + 72, panStart.y, { steps: 8 });
    await page.mouse.up({ button: "middle" });
    const afterPan = await getViewBox(page);
    expect(Math.abs(afterPan.x - beforePan.x)).toBeGreaterThan(5);
    await assertPaintAndCutout();
    expect((await getOpeningMaskWorldBounds(page)).points).toBe(opening.points);
    await page.screenshot({ path: testInfo.outputPath("wall-opening-mask-zoom-pan.png") });
});

test("mobile opening inspector stays as a bottom sheet below the selected opening", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Mobile opening layout is covered once");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);
    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    await pointOnBoard(page, 0.5, 0.23);

    const inspector = page.getByLabel("Параметры: дверь");
    const door = page.locator("[data-draw-room-opening='door']");
    await expect(inspector).toBeVisible();
    const [inspectorBox, doorBox] = await Promise.all([
        inspector.boundingBox(),
        door.boundingBox(),
    ]);
    expect(inspectorBox).not.toBeNull();
    expect(doorBox).not.toBeNull();
    expect(inspectorBox?.y ?? 0).toBeGreaterThan((doorBox?.y ?? 0) + (doorBox?.height ?? 0));
    expect((inspectorBox?.y ?? 0) + (inspectorBox?.height ?? 0)).toBeLessThanOrEqual(812);
    await expect(inspector.getByText("От начала стены, мм", { exact: true })).toBeVisible();
    const deleteDoor = inspector.getByRole("button", { name: "Удалить дверь", exact: true });
    await expect(deleteDoor).toBeVisible();
    const deleteDoorBox = await deleteDoor.boundingBox();
    expect(deleteDoorBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await deleteDoor.focus();
    await expect(deleteDoor).toBeFocused();
    await deleteDoor.click();
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    // A phone has one «Отменить» in reach: on the wall steps, the tool dock's.
    const undo = page.getByRole("button", { name: "Отменить", exact: true });
    await expect(undo).toHaveCount(1);
    await undo.click();
    const restoredDoor = page.locator("[data-draw-room-opening='door']");
    await expect(restoredDoor).toHaveCount(1);
    // A finger lands on the door's wide transparent threshold hit area in the
    // wall where the door was placed.
    await pointOnBoard(page, 0.5, 0.23);
    await expect(
        page
            .getByLabel("Параметры: дверь")
            .getByRole("button", { name: "Удалить дверь", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Закрыть параметры проёма" }).click();

    await openToolGroup(page, "opening");
    const windowTool = page.locator("[data-draw-room-tool='window']");
    await windowTool.click();
    // Picking a tool folds the phone's opening sheet away, so the lower wall
    // it used to cover can be tapped directly.
    await expect(windowTool).toHaveCount(0);
    await expect(page.locator("[aria-controls='draw-room-opening-tools']")).toHaveAttribute(
        "aria-expanded",
        "false",
    );
    await pointOnBoard(page, 0.5, 0.69);
    const deleteWindow = page
        .getByLabel("Параметры: окно")
        .getByRole("button", { name: "Удалить окно", exact: true });
    await expect(deleteWindow).toBeVisible();
    const deleteWindowBox = await deleteWindow.boundingBox();
    expect(deleteWindowBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await deleteWindow.click();
    await expect(page.locator("[data-draw-room-opening='window']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
});

test("return to original cancels safely and then restores a clean drawing workspace", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop reset flow is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await drawSimpleRect(page);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    const board = await getRenderedBoardBounds(page);
    await page.mouse.move(board.x + board.width * 0.52, board.y + board.height * 0.5);
    await page.mouse.wheel(0, -220);
    await expect.poll(async () => getScalePercent(page)).toBeGreaterThan(100);

    const resetButton = page.getByRole("button", { name: "Вернуться к исходнику" });
    await resetButton.click();
    const dialog = page.locator("[data-draw-room-reset-dialog='true']");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Удалить стены, проёмы, мебель и историю действий?");
    await expect(dialog.getByRole("button", { name: "Отмена" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();

    await resetButton.click();
    await dialog.getByRole("button", { name: "Удалить всё" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("[data-draw-room-preview='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-open-contour='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-opening]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Отменить", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Вернуть", exact: true })).toBeDisabled();
    await expect(page.locator("[data-draw-room-tool='wall']")).toHaveAttribute(
        "aria-pressed",
        "true",
    );
    await expect.poll(async () => getScalePercent(page)).toBeLessThanOrEqual(105);

    // With no drawing content left the same action does not show a redundant dialog.
    await resetButton.click();
    await expect(dialog).toHaveCount(0);
});

test("a real 200 by 125 cm closed contour uses canonical face dimensions", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The three desktop viewport classes are covered in one real-pointer flow",
    );
    // Each viewport is a new scene, not a restored draft of the previous one.
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));

    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 768, height: 1024 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        // These are graph centre lines. Their 100 mm wall lane produces the
        // requested 200 × 125 cm exterior material envelope.
        await drawMeasuredRectangle(page, { x: 5000, y: 3200 }, 1900, 1150);
        // A 2 m room is too small for chains at the initial whole-board view.
        await page.getByRole("button", { name: "Вместить" }).click();

        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await expect(page.locator("[data-draw-room-status='contour']")).toContainText(
            "Контур готов",
        );
        await expect(page.locator("[data-draw-room-status='contour']")).toContainText("S=1,89 м²");
        await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(0);
        await expect(page.locator("[data-draw-room-persistent-dimension-label]")).toHaveCount(0);
        await expect(page.locator("[data-draw-room-dimension-chain='outer']")).not.toHaveCount(0);
        await expect(page.locator("[data-draw-room-dimension-chain='inner']")).not.toHaveCount(0);

        const dimensions = await getArchitecturalDimensionGeometry(page);
        const outer = dimensions.filter((dimension) => dimension.kind === "outer");
        const inner = dimensions.filter((dimension) => dimension.kind === "inner");
        const spans = (items: typeof dimensions) =>
            Array.from(new Set(items.map((dimension) => dimension.label))).sort();
        expect(spans(outer)).toEqual(["1250", "2000"]);
        expect(spans(inner)).toEqual(["1050", "1800"]);
        // The phone must retain the vertical face span too. A short projected
        // dimension is still architectural data, not a decorative duplicate.
        expect(spans(outer.filter((dimension) => !dimension.horizontal))).toEqual(["1250"]);
        expect(spans(inner.filter((dimension) => !dimension.horizontal))).toEqual(["1050"]);
        expect(outer.find((dimension) => dimension.id === "outer-0")?.extensionStart).toEqual({
            x: 4950,
            y: 3150,
        });
        const innerHorizontal = inner.find(
            (dimension) => dimension.horizontal && dimension.label === "1800",
        );
        expect(innerHorizontal).toBeTruthy();
        expect(
            Math.abs(
                (innerHorizontal?.extensionEnd.x ?? 0) - (innerHorizontal?.extensionStart.x ?? 0),
            ),
        ).toBe(1800);
        await page.screenshot({
            path: testInfo.outputPath(
                `canonical-face-dimensions-${viewport.width}x${viewport.height}.png`,
            ),
        });
    }
});

test("a T wall remains visible and dimensioned after a closed room is recognised", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop and phone viewport classes are covered in one real-pointer flow",
    );
    // Each viewport is a new scene, not a restored draft of the previous one.
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));

    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        await zoomPhoneOntoDrawing(page, viewport.width);
        await drawMeasuredRectangle(page, { x: 5000, y: 3200 }, 1900, 1150);
        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();

        // Start from the middle of the existing top wall. The graph splits
        // that perimeter edge, but the new exterior branch must survive the
        // closed-room material renderer and not revive open-wall labels.
        // Closing the room switches to selection (and, on a phone, swaps the
        // tool rail for the rooms card); continue with the wall tool.
        await openToolGroup(page, "walls");
        await page.locator("[data-draw-room-tool='wall']").click();
        await dragOnBoardWorld(page, { x: 5950, y: 3200 }, { x: 5950, y: 2700 });
        await page.getByRole("button", { name: "Вместить" }).click();
        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await expect(page.locator("[data-draw-room-status='contour']")).toContainText(
            "Контур готов",
        );
        await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(0);
        await expect(page.locator("[data-draw-room-dimension-chain='outer']")).not.toHaveCount(0);
        await expect(page.locator("[data-draw-room-dimension-chain='inner']")).not.toHaveCount(0);

        const branch = page.locator("[data-draw-room-wall-branch='true']");
        await expect(branch).toHaveCount(1);
        const branchId = await branch.getAttribute("data-draw-room-wall-segment");
        expect(branchId).toBeTruthy();
        await expect(branch).toHaveAttribute("data-draw-room-wall-start-x", "5950");
        await expect(branch).toHaveAttribute("data-draw-room-wall-start-y", "3200");
        await expect(branch).toHaveAttribute("data-draw-room-wall-end-x", "5950");
        await expect(branch).toHaveAttribute("data-draw-room-wall-end-y", "2700");
        await expect(page.locator(`[data-draw-room-branch-dimension='${branchId}']`)).toHaveCount(
            1,
        );
        await expect(page.locator("[data-draw-room-branch-dimension-label='true']")).toHaveText(
            "500",
        );

        const materialBounds = await page
            .locator("[data-draw-room-wall-union='true']")
            .evaluate((material) => {
                const box = (material as SVGGraphicsElement).getBBox();
                return { x: box.x, y: box.y, width: box.width, height: box.height };
            });
        // The branch reaches 50 mm beyond its graph endpoint, proving the
        // hatched material union contains it rather than merely a marker node.
        expect(materialBounds.y).toBeLessThanOrEqual(2650);
        expect(materialBounds.height).toBeGreaterThanOrEqual(1750);
        await page.screenshot({
            path: testInfo.outputPath(
                `closed-room-t-branch-${viewport.width}x${viewport.height}.png`,
            ),
        });
    }
});

test("an unfinished exterior cannot turn into a small room when drawing a divider", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The exterior-before-partition guard is covered once with real pointer drags",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    // Three sides of a future 200 × 125 cm room. A vertical stroke between
    // the top and bottom would create a smaller left-side loop if accepted as
    // a partition before the exterior is actually closed.
    await dragOnBoardWorld(page, { x: 5000, y: 3200 }, { x: 6950, y: 3200 });
    await dragOnBoardWorld(page, { x: 5000, y: 3200 }, { x: 5000, y: 4400 });
    await dragOnBoardWorld(page, { x: 5000, y: 4400 }, { x: 6950, y: 4400 });
    await expect(page.locator("[data-draw-room-preview='true']")).toHaveCount(0);

    await dragOnBoardWorld(page, { x: 5950, y: 3200 }, { x: 5950, y: 4400 });
    await expect(page.locator("[data-draw-room-preview='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Сначала замкните внешний контур",
    );
    await expect(page.locator("[data-draw-room-wall-segment]")).toHaveCount(3);

    await dragOnBoardWorld(page, { x: 6950, y: 3200 }, { x: 6950, y: 4400 });
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
});

test("the plan is worked through steps and furniture is placed on the drawing", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop and phone steps are covered in one real-pointer flow",
    );
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));

    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        const step = (name: string) => page.locator(`[data-draw-room-step='${name}']`);

        // Rooms and furniture need a closed contour first.
        await expect(step("walls")).toHaveAttribute("aria-current", "step");
        await expect(step("rooms")).toBeDisabled();
        await expect(furnishLogo(page)).toBeDisabled();
        await expect(furnitureManual(page)).toBeDisabled();

        await zoomPhoneOntoDrawing(page, viewport.width);
        await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3000);
        await openToolGroup(page, "walls");
        await page.locator("[data-draw-room-tool='wall']").click();
        await dragOnBoardWorld(page, { x: 4000, y: 3500 }, { x: 8000, y: 3500 });
        await page.getByRole("button", { name: "Вместить" }).click();
        await expect(page.locator("[data-draw-room-region]")).toHaveCount(2);

        // The rooms list belongs to its own step, not on top of the tools.
        await expect(page.locator("[data-draw-room-room-inspector='true']")).toHaveCount(0);
        await step("rooms").click();
        await expect(page.locator("[data-draw-room-room-inspector='true']")).toBeVisible();
        await expect(page.locator("[aria-label='Инструменты чертежа']")).toHaveCount(0);

        await furnitureManual(page).click();
        await expect(furnitureManual(page)).toHaveAttribute("aria-current", "step");
        await expect(page.locator("[data-draw-room-room-inspector='true']")).toHaveCount(0);
        await chooseFurniture(page, "single-bed");
        // Turned along the 3,9 m wall, the 2 m bed fits the 1,4 m deep room.
        await page.keyboard.press("r");
        const bedCentre = await getBoardScreenPoint(page, 6000, 2750);
        await page.mouse.move(bedCentre.x, bedCentre.y);
        await page.mouse.click(bedCentre.x, bedCentre.y);
        const bed = page.locator("[data-draw-furniture^='furniture-']");
        await expect(bed).toHaveCount(1);
        await expect(bed).toHaveAttribute("data-invalid", "false");

        // Other steps keep the furniture as a quiet layer.
        await step("walls").click();
        await expect(step("walls")).toHaveAttribute("aria-current", "step");
        await expect(bed).toHaveCSS("opacity", "0.45");
        await page.screenshot({
            path: testInfo.outputPath(`plan-steps-${viewport.width}x${viewport.height}.png`),
        });
        await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    }
});

test("a room is picked on the plan and given a kind that survives a reload", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop and phone rooms are covered in one real-pointer flow",
    );
    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
        await page.reload({ waitUntil: "networkidle" });
        await zoomPhoneOntoDrawing(page, viewport.width);
        await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3000);
        await openToolGroup(page, "walls");
        await page.locator("[data-draw-room-tool='wall']").click();
        await dragOnBoardWorld(page, { x: 4000, y: 3500 }, { x: 8000, y: 3500 });
        await page.getByRole("button", { name: "Вместить" }).click();

        await page.locator("[data-draw-room-step='rooms']").click();
        const lowerRoom = await getBoardScreenPoint(page, 5000, 4300);
        await page.mouse.click(lowerRoom.x, lowerRoom.y);
        const selected = page.locator("[data-draw-room-region-item][data-selected='true']");
        await expect(selected).toHaveCount(1);
        await expect(page.locator("[data-draw-room-region-fill='selected']")).toHaveCount(1);
        await expect(selected.locator("input")).toHaveValue("Помещение 2");

        // A kind names a room that still has its numbered name.
        await selected.locator("select").selectOption("bedroom");
        await expect(selected.locator("input")).toHaveValue("Спальня");
        await expect(page.locator("[data-draw-room-region-title='true']")).toHaveText(["Спальня"]);

        // A name the person typed is kept when the kind changes.
        await selected.locator("input").fill("Комната сына");
        await selected.locator("select").selectOption("children");
        await expect(selected.locator("input")).toHaveValue("Комната сына");

        // Clicking outside the rooms clears the selection.
        const outside = await getBoardScreenPoint(page, 2500, 1500);
        await page.mouse.click(outside.x, outside.y);
        await expect(page.locator("[data-draw-room-region-fill='selected']")).toHaveCount(0);

        await page.reload({ waitUntil: "networkidle" });
        await page.locator("[data-draw-room-step='rooms']").click();
        const items = page.locator("[data-draw-room-region-item]");
        await expect(items.nth(1).locator("input")).toHaveValue("Комната сына");
        await expect(items.nth(1).locator("select")).toHaveValue("children");
        await expect(items.nth(0).locator("select")).toHaveValue("");
    }
});

test("furniture goes into the selected room, against its walls", async ({ page }, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Room-scoped furniture is covered once with real pointer input",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3000);
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();
    await dragOnBoardWorld(page, { x: 4000, y: 3500 }, { x: 8000, y: 3500 });
    await page.getByRole("button", { name: "Вместить" }).click();

    await page.locator("[data-draw-room-step='rooms']").click();
    const lowerRoom = await getBoardScreenPoint(page, 5000, 4300);
    await page.mouse.click(lowerRoom.x, lowerRoom.y);
    await page
        .locator("[data-draw-room-region-item][data-selected='true'] select")
        .selectOption("bedroom");

    await openFurnitureEditor(page);
    const panel = page.locator("[aria-label='Мебель на чертеже']");
    await expect(panel.locator("[data-furniture-room]")).toHaveText("Спальня");
    // A bedroom lists the living and bedroom section first.
    await expect(panel.locator("[data-furniture-section]").first()).toContainText(
        "Гостиная и спальня",
    );
    // Only the other room is greyed out.
    await expect(page.locator("[data-draw-room-region-fill]")).toHaveCount(1);

    // Dropped 10 cm short of the bottom wall, the bed is pulled flush to it.
    await chooseFurniture(page, "single-bed");
    await page.keyboard.press("r");
    const nearWall = await getBoardScreenPoint(page, 5200, 4400);
    await page.mouse.move(nearWall.x, nearWall.y);
    await page.mouse.click(nearWall.x, nearWall.y);
    const pieces = page.locator("[data-draw-furniture^='furniture-']");
    await expect(pieces).toHaveCount(1);
    await expect(pieces).toHaveAttribute("transform", "translate(4200 4050)");
    await expect(pieces.locator("[data-furniture-size='width']")).toHaveText("2000");
    await expect(pieces.locator("[data-furniture-size='depth']")).toHaveText("900");
    await expect(page.getByLabel("До стены снизу, мм")).toHaveValue("0");

    // The other room does not take this room's furniture.
    await panel.getByRole("button", { name: "К каталогу", exact: true }).click();
    await chooseFurniture(page, "single-bed");
    const upperRoom = await getBoardScreenPoint(page, 6000, 2700);
    await page.mouse.move(upperRoom.x, upperRoom.y);
    await page.mouse.click(upperRoom.x, upperRoom.y);
    await expect(pieces).toHaveCount(1);
    await expect(panel.getByRole("status")).toContainText("за пределы комнаты «Спальня»");
    await page.keyboard.press("Escape");

    // Clicking the other room moves the work there; the bedroom's bed stays quiet.
    await page.mouse.click(upperRoom.x, upperRoom.y);
    await expect(panel.locator("[data-furniture-room]")).toHaveText("Помещение 1");
    await expect(pieces).toHaveCSS("opacity", "0.45");
    await expect(pieces.locator("[data-furniture-size]")).toHaveCount(0);

    // Shift keeps the piece in hand for several spots.
    await chooseFurniture(page, "pouf");
    const first = await getBoardScreenPoint(page, 5000, 2750);
    const second = await getBoardScreenPoint(page, 7000, 2750);
    await page.mouse.move(first.x, first.y);
    await page.keyboard.down("Shift");
    await page.mouse.click(first.x, first.y);
    await page.mouse.move(second.x, second.y);
    await page.mouse.click(second.x, second.y);
    await page.keyboard.up("Shift");
    await expect(pieces).toHaveCount(3);
});

test("the furniture catalogue opens by sections like Remplanner", async ({ page }, testInfo) => {
    if (testInfo.project.name === "desktop-chromium")
        await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3500);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("bedroom");
    await openFurnitureEditor(page);

    const panel = page.locator("[aria-label='Мебель на чертеже']");
    const sections = panel.locator("[data-furniture-section]");
    await expect(sections.first()).toContainText("Гостиная и спальня");
    // A bedroom keeps its beds at hand in the rail; nothing else is offered before a section opens.
    const featured = panel.getByRole("region", { name: "Кровати" });
    await expect(featured.locator("[data-add-furniture]")).toHaveCount(2);
    await expect(featured.locator("[data-add-furniture]").nth(0)).toHaveAttribute(
        "data-add-furniture",
        "single-bed",
    );
    await expect(featured.locator("[data-add-furniture]").nth(1)).toHaveAttribute(
        "data-add-furniture",
        "double-bed",
    );
    await expect(panel.locator("[data-add-furniture]")).toHaveCount(2);

    // A section opens its groups; Esc puts it away.
    await sections.first().click();
    const flyout = panel.locator("[data-furniture-flyout='living-bedroom']");
    await expect(flyout.locator("h3")).toHaveText([
        "Кровати",
        "Диваны",
        "Кресла и пуфы",
        "Столики",
        "Комоды и тумбы",
    ]);
    await expect(sections.first()).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(flyout).toHaveCount(0);

    // Choosing a piece closes the menu and starts placing it.
    await sections.first().click();
    await flyout.locator("[data-add-furniture='double-bed']").click();
    await expect(flyout).toHaveCount(0);
    // A phone has no cursor or keyboard: its hint speaks of a finger.
    await expect(panel.getByRole("status")).toContainText(
        testInfo.project.name === "mobile-chromium"
            ? "Коснитесь свободного места"
            : "Щёлкните по свободному месту",
    );
    await page.keyboard.press("Escape");

    // Search looks through every section at once.
    await panel.getByLabel("Поиск мебели").fill("холодильник");
    const results = panel.locator("[data-furniture-search]");
    await expect(results.locator("[data-add-furniture]")).toHaveCount(2);
    await results.getByRole("button", { name: "Закрыть поиск" }).click();
    await expect(results).toHaveCount(0);
    await expect(panel.getByLabel("Поиск мебели")).toHaveValue("");
});

test("a piece takes a standard size from the designer's drawings", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Size presets are covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3500);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("living");
    await openFurnitureEditor(page);

    const panel = page.locator("[aria-label='Мебель на чертеже']");
    await chooseFurniture(page, "sofa-bed");
    const centre = await getBoardScreenPoint(page, 6000, 3750);
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.click(centre.x, centre.y);
    const piece = page.locator("[data-draw-furniture^='furniture-']");
    await expect(piece).toHaveCount(1);

    const presets = panel.getByRole("group", { name: "Типовые размеры" });
    await expect(presets.getByRole("button")).toHaveText(["1400 × 1000", "2000 × 1000"]);
    await expect(presets.getByRole("button", { name: "2000 × 1000" })).toHaveAttribute(
        "aria-pressed",
        "true",
    );
    await presets.getByRole("button", { name: "1400 × 1000" }).click();
    await expect(piece.locator("[data-furniture-size='width']")).toHaveText("1400");
    await expect(panel.getByLabel("Ширина, мм")).toHaveValue("1400");
    await expect(presets.getByRole("button", { name: "1400 × 1000" })).toHaveAttribute(
        "aria-pressed",
        "true",
    );
});

test("a kitchen is fitted with base and upper units", async ({ page }, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Kitchen tiers are covered once with real pointer input",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 3000, 2500);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("kitchen");
    await openFurnitureEditor(page);

    const panel = page.locator("[aria-label='Мебель на чертеже']");
    await expect(panel.locator("[data-furniture-section]").first()).toContainText(
        "Кухня и столовая",
    );
    const status = panel.getByRole("status");
    const put = async (id: string, x: number, y: number) => {
        const catalogue = panel.getByRole("button", { name: "К каталогу", exact: true });
        if (await catalogue.isVisible()) await catalogue.click();
        await chooseFurniture(page, id);
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
    };
    const pieces = page.locator("[data-draw-furniture^='furniture-']");

    // A worktop run along the top wall; each unit is pulled flush to it.
    await put("kitchen-base-600", 5000, 2400);
    await put("kitchen-sink", 5700, 2400);
    await expect(pieces).toHaveCount(2);
    // An upper unit hangs over the base unit below it.
    await put("kitchen-upper-600", 5000, 2250);
    await expect(pieces).toHaveCount(3);
    await expect(page.locator("[data-mounting='upper']")).toHaveCount(1);
    // A second upper unit cannot share that spot.
    await put("kitchen-upper-600", 5100, 2250);
    await expect(pieces).toHaveCount(3);
    await expect(status).toContainText("занято другой мебелью");
    await page.keyboard.press("Escape");

    // Pieces stand above the room fill, so they read at full strength.
    const layered = await page.evaluate(() => {
        const room = document.querySelector("[data-draw-room-preview='true']");
        const furniture = document.querySelector("[data-draw-furniture-layer='true']");
        return Boolean(
            room &&
                furniture &&
                room.compareDocumentPosition(furniture) & Node.DOCUMENT_POSITION_FOLLOWING,
        );
    });
    expect(layered).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("kitchen-units.png") });
});

test("a radiator is placed on the drawing, keeps furniture away and stays after a reload", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Radiators are covered once with real pointer input",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3000);
    await page.getByRole("button", { name: "Вместить" }).click();

    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-tool='radiator']").click();
    // A click on the bottom wall centres an 850 × 80 mm radiator there.
    const bottomWall = await getBoardScreenPoint(page, 6000, 5000);
    await page.mouse.click(bottomWall.x, bottomWall.y);
    const radiator = page.locator("[data-draw-room-radiator]");
    await expect(radiator).toHaveCount(1);
    const card = page.locator("[data-draw-room-radiator-inspector='true']");
    await expect(card).toBeVisible();
    await expect(card.getByLabel("Ширина радиатора, мм")).toHaveValue("850");
    await expect(card.getByLabel("Глубина радиатора, мм")).toHaveValue("80");
    await card.getByLabel("Ширина радиатора, мм").fill("1000");
    await expect(card.getByLabel("Ширина радиатора, мм")).toHaveValue("1000");
    await card.getByLabel("Глубина радиатора, мм").fill("120");
    await expect(card.getByLabel("Глубина радиатора, мм")).toHaveValue("120");

    // Moving the wall takes its radiator along.
    const radiatorBody = radiator.locator("rect").nth(1);
    const initialY = Number(await radiatorBody.getAttribute("y"));
    const wallAway = await getBoardScreenPoint(page, 4600, 5000);
    await page.mouse.click(wallAway.x, wallAway.y);
    const grip = page.locator("[data-draw-room-wall-edit-grab='middle']");
    await expect(grip).toHaveCount(1);
    const gripX = Number(await grip.getAttribute("cx"));
    const gripY = Number(await grip.getAttribute("cy"));
    const from = await getBoardScreenPoint(page, gripX, gripY);
    const to = await getBoardScreenPoint(page, gripX, gripY - 500);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
    await expect(radiator).toHaveCount(1);
    expect(Number(await radiatorBody.getAttribute("y"))).toBe(initialY - 500);

    // A radiator wants no furniture in front of it.
    await openFurnitureEditor(page);
    await chooseFurniture(page, "single-bed");
    await page.keyboard.press("r");
    const inFront = await getBoardScreenPoint(page, 6000, 3950);
    await page.mouse.move(inFront.x, inFront.y);
    await page.mouse.click(inFront.x, inFront.y);
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(0);
    await expect(
        page.locator("[aria-label='Мебель на чертеже']").getByRole("status"),
    ).toContainText("закрывает радиатор");
    await page.keyboard.press("Escape");

    // The radiator stays in the drawing after a reload.
    await page.reload({ waitUntil: "networkidle" });
    await expect(radiator).toHaveCount(1);
});

test("the result step lists each room's furniture, saves a PDF and prints the plan", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The result step is covered once in Chromium",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3000);
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();
    await dragOnBoardWorld(page, { x: 4000, y: 3500 }, { x: 8000, y: 3500 });
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    const kinds = page.locator("[data-draw-room-region-item] select");
    await kinds.nth(0).selectOption("kitchen-living");
    await kinds.nth(1).selectOption("bedroom");

    await openFurnitureEditor(page);
    await chooseFurniture(page, "pouf");
    const spot = await getBoardScreenPoint(page, 5000, 2400);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.click(spot.x, spot.y);
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(1);

    await page.locator("[data-draw-room-step='result']").click();
    const result = page.locator("[data-draw-room-result='true']");
    await expect(result.locator("[data-draw-room-result-room]")).toHaveCount(2);
    await expect(result.locator("[data-draw-room-result-room]").first()).toContainText("Пуф");
    await expect(result.locator("[data-draw-room-result-room]").nth(1)).toContainText(
        "Мебели пока нет",
    );

    const download = page.waitForEvent("download");
    await result.getByRole("button", { name: "Скачать PDF", exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.pdf$/);
    const bytes = await (await file.createReadStream()).toArray();
    const pdf = Buffer.concat(bytes);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // Two plans, the door and window schedule, the furniture schedule.
    expect(pdf.toString("latin1")).toContain("/Count 4");
    await expect(result.getByRole("status")).toHaveText("PDF сохранён.");

    // Printing waits for the sheet image, then only that sheet is on paper.
    await page.evaluate(() => {
        (window as unknown as { printed: number }).printed = 0;
        window.print = () => {
            (window as unknown as { printed: number }).printed += 1;
        };
    });
    await result.getByRole("button", { name: "Печать" }).click();
    // Rendering the 1600 px sheet is the slow part on a loaded machine.
    await expect
        .poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed), {
            timeout: 20_000,
        })
        .toBe(1);
    await page.emulateMedia({ media: "print" });
    const visibility = await page.evaluate(() => ({
        sheet: getComputedStyle(document.querySelector("[data-draw-room-print-sheet='true'] img")!)
            .visibility,
        editor: getComputedStyle(document.querySelector("[data-draw-room-board='true']")!)
            .visibility,
    }));
    expect(visibility).toEqual({ sheet: "visible", editor: "hidden" });
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(page.locator("[data-draw-room-print-sheet='true']")).toHaveCount(0);
});

test("auto layout rearranges the pieces placed in the room and can be undone", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The solver worker is covered once in Chromium",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    // A 3,4 × 3,9 m bedroom and a second room behind a partition with a door.
    await drawMeasuredRectangle(page, { x: 3000, y: 2000 }, 7000, 4000);
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();
    await dragOnBoardWorld(page, { x: 6500, y: 2000 }, { x: 6500, y: 6000 });
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-door-kind='room']").click();
    const doorway = await getBoardScreenPoint(page, 6500, 5400);
    await page.mouse.click(doorway.x, doorway.y);
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("bedroom");

    // Without accounts there is no review queue: nothing is sent for review.
    const observationRequests: string[] = [];
    page.on("request", (request) => {
        if (request.url().includes("/planner-observations"))
            observationRequests.push(request.url());
    });

    await openFurnitureEditor(page);
    // An empty room has nothing to arrange yet.
    await page.locator("[data-furniture-auto-layout]").click();
    const auto = page.locator("[data-draw-room-auto-layout='true']");
    await expect(auto.getByRole("status")).toContainText("Поставьте в комнату мебель");
    await page.keyboard.press("Escape");

    // The person puts the pieces in by hand, anywhere in the bedroom.
    const pieces = page.locator("[data-draw-furniture^='furniture-']");
    const place = async (id: string, x: number, y: number) => {
        const catalogue = page.getByRole("button", { name: "К каталогу", exact: true });
        if (await catalogue.isVisible()) await catalogue.click();
        await chooseFurniture(page, id);
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
    };
    await place("double-bed", 4700, 3400);
    await place("bedside-table", 3500, 5500);
    await place("bedside-table", 3400, 2700);
    await place("wardrobe-medium", 4700, 5600);
    await expect(pieces).toHaveCount(4);
    const handPlaced = await page.evaluate(
        () => localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "",
    );

    // «Авторасстановка», the rail's last row, rearranges exactly those pieces.
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-furniture-section]").last()).toContainText("Для питомцев");
    await page.locator("[data-furniture-auto-layout]").click();
    await expect(auto.locator("[data-auto-layout-item]")).toHaveCount(3);
    await expect(auto.locator("[data-auto-layout-item='bedside-table']")).toContainText("× 2");
    await auto.getByRole("button", { name: "Подобрать", exact: true }).click();
    const variant = auto.locator("[data-auto-layout-variant='0']");
    await expect(variant).toBeVisible({ timeout: 30_000 });
    await variant.click();

    await expect(pieces).toHaveCount(4);
    await expect(
        page.locator("[data-draw-furniture^='furniture-'][data-invalid='true']"),
    ).toHaveCount(0);
    // Every solved piece stands in the bedroom, left of the partition's face.
    const rights = await page.evaluate(() => {
        const scene = JSON.parse(
            localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}",
        ) as {
            furniture?: { x: number; width: number; depth: number; rotation: number }[];
        };
        return (scene.furniture ?? []).map(
            (item) => item.x + (item.rotation % 180 ? item.depth : item.width),
        );
    });
    expect(rights).toHaveLength(4);
    rights.forEach((right) => expect(right).toBeLessThanOrEqual(6450));

    await expect(auto.locator("[data-auto-layout-review]")).toHaveCount(0);
    expect(observationRequests).toEqual([]);
    await expect(variant).toHaveAttribute("aria-pressed", "true");

    // Undo brings back the hand-placed arrangement, and «Вариант 1» no longer
    // claims to be what stands in the room.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(pieces).toHaveCount(4);
    await expect(variant).toHaveAttribute("aria-pressed", "false");
    await expect
        .poll(() =>
            page.evaluate(() => localStorage.getItem("stylefinder:draw-room-editor:v1") ?? ""),
        )
        .toBe(handPlaced);
});

test("a divider keeps the completed exterior and dimensions each room on its own", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop and phone partition dimensions are covered in one real-pointer flow",
    );
    // Each viewport is a new scene, not a restored draft of the previous one.
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));

    for (const { reversed, ...viewport } of [
        { width: 1440, height: 900, reversed: false },
        { width: 375, height: 812, reversed: false },
        // Drawn bottom-up, the same divider must still replace the clear total.
        { width: 1440, height: 900, reversed: true },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        await zoomPhoneOntoDrawing(page, viewport.width);
        await drawMeasuredRectangle(page, { x: 5000, y: 3200 }, 1900, 1150);

        // Closing the room switches to selection (and, on a phone, swaps the
        // tool rail for the rooms card); continue with the wall tool.
        await openToolGroup(page, "walls");
        await page.locator("[data-draw-room-tool='wall']").click();
        const dividerTop = { x: 5950, y: 3200 };
        const dividerBottom = { x: 5950, y: 4350 };
        if (reversed) await dragOnBoardWorld(page, dividerBottom, dividerTop);
        else await dragOnBoardWorld(page, dividerTop, dividerBottom);
        await page.getByRole("button", { name: "Вместить" }).click();

        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await expect(page.locator("[data-draw-room-status='contour']")).toContainText(
            "1,8 м × 1,05 м",
        );
        await expect(page.locator("[data-draw-room-wall-branch='true']")).toHaveCount(1);
        // Each room carries its own clear faces; nothing runs across both.
        await expect(page.locator("[data-draw-room-branch-dimension]")).toHaveCount(0);
        await expect(page.locator("[data-draw-room-dimension-chain='outer']")).not.toHaveCount(0);
        await expect(page.locator("[data-draw-room-dimension-chain='inner']")).not.toHaveCount(0);
        const chainLabels = await page.locator("[data-draw-room-wall-dimension]").allTextContents();
        // The centred 10 cm divider leaves two 85 × 105 cm rooms. The undivided
        // 180 cm clear span would only overlap their values.
        expect(chainLabels).not.toContain("1800");
        expect(chainLabels).toEqual(expect.arrayContaining(["2000", "1250"]));
        if (viewport.width > 480) {
            const innerLabels = await page
                .locator("[data-draw-room-wall-dimension='inner']")
                .allTextContents();
            expect(innerLabels.sort()).toEqual([
                "1050",
                "1050",
                "1050",
                "1050",
                "850",
                "850",
                "850",
                "850",
            ]);
        }
        await page.screenshot({
            path: testInfo.outputPath(
                `divider-clear-spans-${viewport.width}x${viewport.height}${reversed ? "-reversed" : ""}.png`,
            ),
        });
    }
});

test("partition region metrics stay SVG-native, readable and inside each clear bay", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "One Chromium run covers the three layout widths",
    );

    const addCoordinates = async (values: [number, number, number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        await expect(inputs).toHaveCount(4);
        for (let index = 0; index < values.length; index += 1) {
            await inputs.nth(index).fill(String(values[index]));
        }
        await panel.getByRole("button", { name: "Добавить стену" }).click();
        await expect(panel).toBeHidden();
    };

    // The production editor persists drafts. Each viewport below is an
    // independent new-scene check, so clear that one draft key before the app
    // reads it on every navigation rather than racing a restored scene and a
    // subsequent reload.
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));

    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 820, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });

        // New DrawRoom drafts use 10 mm coordinates and 100 mm material. The
        // divider creates the reference's 1730 × 780 and 1070 × 780 mm bays.
        await addCoordinates([1000, 4000, 4000, 4000]);
        await addCoordinates([4000, 4000, 4000, 4880]);
        await addCoordinates([4000, 4880, 1000, 4880]);
        await addCoordinates([1000, 4880, 1000, 4000]);
        await addCoordinates([2830, 4000, 2830, 4880]);
        await page.getByRole("button", { name: "Вместить" }).click();
        await expect(page.locator("[data-draw-room-region]")).toHaveCount(2);

        const metrics = await getSvgRoomRegionLabelMetrics(page);
        expect(metrics.foreignObjects).toBe(0);
        expect(metrics.wallStripCount).toBe(1);
        expect(metrics.dividerIsMaterial).toBe(true);
        expect(metrics.labels).toHaveLength(2);
        expect(metrics.labelsOverlap).toBe(false);
        expect(metrics.dimensionCollisions).toEqual([]);
        for (const label of metrics.labels) {
            expect(label.heightText).toBe("H=2700");
            expect(["S=1,35 м²", "S=0,83 м²"]).toContain(label.areaText);
            expect(label.heightBox.height).toBeGreaterThanOrEqual(14);
            expect(label.areaBox.height).toBeGreaterThanOrEqual(14);
            expect(label.textInsideBacking).toBe(true);
            expect(label.backingInsideClear).toBe(true);
            expect(label.hitsMaterial).toBe(false);
        }
        await page.screenshot({
            path: testInfo.outputPath(`svg-region-labels-${viewport.width}x${viewport.height}.png`),
        });
    }
});

test("a compact closed L contour remains a room with its face chains", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop closure state is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await drawCompactLRoom(page);
    // A 2.3 m room is too small for chains at the initial whole-board view.
    await page.getByRole("button", { name: "Вместить" }).click();

    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-wall-union='true']")).toBeVisible();
    // Compact architectural drafts retain an outer and a clear span for each
    // of the six L walls, regardless of the later furniture-planner rule.
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(6);
    await expect(page.locator("[data-draw-room-dimension-chain='inner']")).toHaveCount(6);
    const compactDimensions = await getArchitecturalDimensionGeometry(page);
    expect(compactDimensions.filter((dimension) => dimension.kind === "outer")).toHaveLength(6);
    expect(compactDimensions.filter((dimension) => dimension.kind === "inner")).toHaveLength(6);
    await expect(page.locator("[data-draw-room-status='contour']")).toContainText(
        "Контур готов: 2,1 м × 1,1 м · S=1,44 м²",
    );
});

test("closed rectangle and L-room keep dimension chains and the area card collision-free", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "CAD annotation layout is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    for (const [width, height, draw] of [
        [1440, 900, drawSimpleRect],
        [768, 1024, drawLRoom],
        [375, 667, drawLRoom],
    ] as const) {
        await page.setViewportSize({ width, height });
        await page.getByRole("button", { name: "Вернуться к исходнику" }).click();
        const dialog = page.locator("[data-draw-room-reset-dialog='true']");
        if (await dialog.isVisible()) {
            await dialog.getByRole("button", { name: "Удалить всё" }).click();
        }
        await draw(page);
        // Chains are hidden while a drawing is tiny on screen; frame it first.
        await page.getByRole("button", { name: "Вместить" }).click();
        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await expect(
            page
                .locator(
                    width === 375
                        ? "[data-draw-room-dimension-chain='inner']"
                        : "[data-draw-room-dimension-chain='outer']",
                )
                .first(),
        ).toBeVisible();
        await expect(page.locator("[data-draw-room-dimension-fallback='true']")).toHaveCount(0);

        const collisions = await getClosedAnnotationCollisions(page);
        expect(collisions.labelOverlaps).toBe(false);
        expect(collisions.summaryOverlapsLabel).toBe(false);
        expect(collisions.summaryOverlapsLine).toBe(false);
        expect(collisions.summaryHitsMaterial).toBe(false);
        await page.screenshot({
            path: testInfo.outputPath(`cad-dimensions-${width}x${height}.png`),
        });
    }
});

test("draw editor allows pan and wheel zoom while keeping wall dimensions visible", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop pan/zoom is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await drawSimpleRect(page);
    await expect(page.locator("[data-draw-room-wall-strip='true']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);

    const preview = page.locator("[data-draw-room-preview='true']");
    await expect(preview).toBeVisible();
    await page.locator("[data-draw-room-tool='select']").click();
    const box = await getRenderedBoardBounds(page);
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
    await page.mouse.wheel(0, -180);
    await expect.poll(async () => getScalePercent(page), { timeout: 3000 }).toBeGreaterThan(100);

    // A left drag over empty canvas in «Выбрать» draws a selection frame and
    // leaves the field where it is.
    const beforePan = await getViewBox(page);
    const box0 = await getRenderedBoardBounds(page);
    await page.mouse.move(box0.x + box0.width * 0.4, box0.y + box0.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box0.x + box0.width * 0.47, box0.y + box0.height * 0.47, { steps: 8 });
    await expect(page.locator("[data-draw-room-marquee='true']")).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator("[data-draw-room-marquee='true']")).toHaveCount(0);
    const afterFrame = await getViewBox(page);
    expect(Math.abs(afterFrame.x - beforePan.x)).toBeLessThan(1);

    // The middle button moves the field in «Выбрать».
    await panOnBoard(page, { x: 0.34, y: 0.58 }, { x: 0.58, y: 0.58 });
    const afterSelectPan = await getViewBox(page);
    expect(Math.abs(afterSelectPan.x - beforePan.x)).toBeGreaterThan(5);

    // Space with the left button moves it whatever the tool.
    await page.locator("[data-draw-room-tool='wall']").click();
    await page.keyboard.down("Space");
    await panOnBoard(page, { x: 0.58, y: 0.58 }, { x: 0.34, y: 0.58 }, "left");
    await page.keyboard.up("Space");
    const afterSpacePan = await getViewBox(page);
    expect(Math.abs(afterSpacePan.x - afterSelectPan.x)).toBeGreaterThan(5);

    const scaleBefore = await getScalePercent(page);
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
    await page.mouse.wheel(0, -240);
    await expect
        .poll(async () => getScalePercent(page), { timeout: 3000 })
        .toBeGreaterThan(scaleBefore);
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);

    // "Fit" frames the 9.7 m contour, which is close to the whole-board view.
    await page.getByRole("button", { name: "Вместить" }).click();
    await expect
        .poll(async () => getScalePercent(page), { timeout: 3000 })
        .toBeLessThanOrEqual(110);
});

test("distant scale hides unreadable dimensions together with the room H/S label", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop zoom tracks are covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await drawSimpleRect(page);
    await page.getByRole("button", { name: "Вместить" }).click();
    const summary = page.locator("[data-draw-room-summary='true']");
    await expect(summary).toBeVisible();
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);

    const board = await getRenderedBoardBounds(page);
    await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
    await page.mouse.wheel(0, 2_000);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(25);

    await expect(page.locator("[data-draw-room-board='true']")).toHaveAttribute(
        "data-draw-room-dimension-lod",
        "hidden",
    );
    await expect(page.locator("[data-draw-room-dimension-chain]")).toHaveCount(0);
    await expect(summary).toHaveCount(0);
});

test("wheel zoom responds in one frame and keeps the drafting point under the cursor", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop zoom is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    const passiveWheelErrors: string[] = [];
    page.on("console", (message) => {
        if (message.text().includes("Unable to preventDefault inside passive event listener")) {
            passiveWheelErrors.push(message.text());
        }
    });

    const box = await getRenderedBoardBounds(page);

    const pointer = { x: box.x + box.width * 0.57, y: box.y + box.height * 0.46 };
    const scaleBefore = await getScalePercent(page);
    const coordinateBefore = await getBoardCoordinateAt(page, pointer.x, pointer.y);
    const scrollBefore = await page.evaluate(() => window.scrollY);

    await page.mouse.move(pointer.x, pointer.y);
    await page.mouse.wheel(0, -240);
    await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );

    const scaleAfter = await getScalePercent(page);
    const coordinateAfter = await getBoardCoordinateAt(page, pointer.x, pointer.y);
    expect(scaleAfter).toBeGreaterThanOrEqual(Math.round(scaleBefore * 1.6));
    // Less than one screen pixel at the initial fit scale: no perceptible cursor drift.
    expect(Math.abs(coordinateAfter.x - coordinateBefore.x)).toBeLessThan(10);
    expect(Math.abs(coordinateAfter.y - coordinateBefore.y)).toBeLessThan(10);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollBefore);

    await page.mouse.wheel(0, -900);
    await expect.poll(async () => getScalePercent(page)).toBe(500);
    await page.mouse.wheel(0, 900);
    await page.mouse.wheel(0, 900);
    await expect.poll(async () => getScalePercent(page)).toBe(25);
    expect(passiveWheelErrors).toEqual([]);
});

test("idle wall cursor remains exactly one aligned wall-thickness cell at every zoom", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop cursor scale is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const board = page.locator("[data-draw-room-board='true']");
    const placeCursor = async () => {
        const point = await getBoardScreenPoint(page, 8_100, 4_050);
        await page.mouse.move(point.x, point.y);
        await expect(page.locator("[data-draw-room-wall-cursor='true']")).toBeVisible();
    };
    const expectCursorToMatchGrid = async () => {
        const cursor = await getWallCursorScreenMetrics(page);
        expect(cursor.width).toBe(100);
        expect(cursor.height).toBe(100);
        // A 100 mm wall is centred on the 10 mm pointer lattice, while the
        // cursor itself occupies the material cell around that centre point.
        expect((cursor.x + 50) % 10).toBe(0);
        expect((cursor.y + 50) % 10).toBe(0);
        expect(cursor.screenWidth / cursor.gridCellWidth).toBeCloseTo(1, 3);
        expect(cursor.screenHeight / cursor.gridCellHeight).toBeCloseTo(1, 3);
        expect(cursor.boundingWidth / cursor.gridCellWidth).toBeCloseTo(1, 3);
        expect(cursor.boundingHeight / cursor.gridCellHeight).toBeCloseTo(1, 3);
        expect(cursor.topRight.x - cursor.topLeft.x).toBeCloseTo(cursor.gridCellWidth, 3);
        expect(cursor.bottomLeft.y - cursor.topLeft.y).toBeCloseTo(cursor.gridCellHeight, 3);
    };

    await placeCursor();
    await expectCursorToMatchGrid();

    const bounds = await getRenderedBoardBounds(page);
    await page.mouse.move(bounds.x + bounds.width * 0.52, bounds.y + bounds.height * 0.48);
    await page.mouse.wheel(0, 2_000);
    await expect.poll(async () => getScalePercent(page)).toBe(25);
    await placeCursor();
    await expectCursorToMatchGrid();
    await expect(page.locator("[data-draw-room-wall-cursor-paint='true']")).toHaveAttribute(
        "clip-path",
        "url(#wall-cursor-cell-clip)",
    );
    const paintedAtMinimumZoom = await getPaintedCursorBounds(
        page,
        await getWallCursorScreenMetrics(page),
    );
    // At the 25% limit the semantic cell is sub-pixel wide. The cursor paint
    // is clipped to it; this raster probe also sees the nearby darker major
    // grid line, so it allows the 3px screen-space outline envelope plus one
    // raster sample at the capture boundary.
    const cursorPaintTolerance = 4;
    expect(paintedAtMinimumZoom.left).toBeGreaterThanOrEqual(
        paintedAtMinimumZoom.gridLeft - cursorPaintTolerance,
    );
    expect(paintedAtMinimumZoom.top).toBeGreaterThanOrEqual(
        paintedAtMinimumZoom.gridTop - cursorPaintTolerance,
    );
    expect(paintedAtMinimumZoom.right).toBeLessThanOrEqual(
        paintedAtMinimumZoom.gridRight + cursorPaintTolerance,
    );
    expect(paintedAtMinimumZoom.bottom).toBeLessThanOrEqual(
        paintedAtMinimumZoom.gridBottom + cursorPaintTolerance,
    );

    await page.getByRole("button", { name: "Вместить" }).click();
    await expect.poll(async () => getScalePercent(page)).toBeLessThanOrEqual(105);
    await placeCursor();
    await expectCursorToMatchGrid();

    await page.mouse.move(bounds.x + bounds.width * 0.52, bounds.y + bounds.height * 0.48);
    await page.mouse.wheel(0, -900);
    await expect.poll(async () => getScalePercent(page)).toBeGreaterThanOrEqual(300);
    await placeCursor();
    await expectCursorToMatchGrid();
    await expect(board).toHaveCSS("cursor", "none");
});

test("adaptive vector grid keeps 10 mm construction snap and committed dimensions", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop grid density is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    await expect(page.locator("[data-draw-room-status='grid']")).toContainText("Сетка: 10 мм");
    const readGridSteps = () =>
        page.locator("[data-draw-room-board='true']").evaluate((board) => {
            const stepFor = (id: string) => {
                const pattern = board.querySelector<SVGPatternElement>(`#${id}`);
                return Number(pattern?.getAttribute("width"));
            };
            return {
                minor: stepFor("minor-grid"),
                medium: stepFor("medium-grid"),
                major: stepFor("major-grid"),
            };
        });

    expect(await readGridSteps()).toEqual({ minor: 50, medium: 250, major: 500 });
    await dragOnBoard(page, { x: 0.32, y: 0.45 }, { x: 0.62, y: 0.45 });
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toBeVisible();
    // A lone wall states its length and its end-face thickness.
    await expect(page.locator("[data-draw-room-wall-dimension='persistent']")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-persistent-dimension-line='true']")).toHaveCount(2);
    await expect(
        page.locator("[data-draw-room-wall-dimension='persistent']").first(),
    ).toContainText(/\d+/);

    const board = await getRenderedBoardBounds(page);
    await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
    await page.mouse.wheel(0, 2_000);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(25);
    // The scale label moves with the camera; the grid density settles when
    // the wheel gesture ends.
    await expect.poll(readGridSteps).toEqual({ minor: 250, medium: 1000, major: 2000 });

    await page.mouse.wheel(0, -900);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBeGreaterThan(180);
    await page.mouse.wheel(0, -900);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(500);
    await expect.poll(readGridSteps).toEqual({ minor: 25, medium: 50, major: 250 });
    await page.screenshot({ path: testInfo.outputPath("adaptive-grid-and-dimensions.png") });
});

test("persistent dimensions remain readable for free, corner and T-wall joins at desktop and 375px", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Dimension geometry is covered once");
    const assertDimensions = async (count: number) => {
        const labels = await getDimensionLabelBoxes(page);
        const persistentLabels = labels.filter((label) => label.lane === "persistent");
        const bySegment = await getPersistentDimensionRolesBySegment(page);
        for (const segment of bySegment) {
            const lengthRoles = segment.roles.filter((role) => role.startsWith("length-"));
            const thicknessRoles = segment.roles.filter((role) => role.startsWith("thickness-"));
            expect(lengthRoles.length).toBe(1);
            expect(thicknessRoles).toHaveLength(0);
        }
        // Equal, parallel edges share the same value, so a concise layer can
        // contain fewer labels than graph segments while keeping every shown
        // value legible.
        expect(persistentLabels.length).toBeGreaterThan(0);
        expect(persistentLabels.length).toBeLessThanOrEqual(count);
        await expect(page.locator("[data-draw-room-dimension-fallback='true']")).toHaveCount(0);
        await expect(page.locator("[data-draw-room-persistent-dimension-line='true']")).toHaveCount(
            persistentLabels.length,
        );
        for (const label of labels) {
            expect(label.width).toBeGreaterThan(8);
            expect(label.height).toBeGreaterThan(8);
        }
        for (let index = 0; index < labels.length; index += 1) {
            for (let next = index + 1; next < labels.length; next += 1) {
                expect(labelBoxesOverlap(labels[index], labels[next])).toBe(false);
            }
        }
        const safety = await getPersistentDimensionSafety(page);
        expect(safety.labelsOverlap).toBe(false);
        expect(safety.labelHitsMaterial).toBe(false);
        expect(safety.axisHitsMaterial).toBe(false);
        expect(safety.axesOverlap).toBe(false);
    };
    const resetDrawing = async () => {
        await page.getByRole("button", { name: "Вернуться к исходнику" }).click();
        const dialog = page.locator("[data-draw-room-reset-dialog='true']");
        if (await dialog.isVisible()) {
            await dialog.getByRole("button", { name: "Удалить всё" }).click();
        }
    };

    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await resetDrawing();
        await dragOnBoard(page, { x: 0.3, y: 0.38 }, { x: 0.68, y: 0.38 });
        await dragOnBoard(page, { x: 0.68, y: 0.38 }, { x: 0.68, y: 0.68 });
        // Chains are hidden while a drawing is tiny on screen; frame it first.
        await page.getByRole("button", { name: "Вместить" }).click();
        // A corner states each wall's outer length and its clear inner face.
        await assertDimensions(4);

        await resetDrawing();
        await dragOnBoard(page, { x: 0.28, y: 0.48 }, { x: 0.72, y: 0.48 });
        await dragOnBoard(page, { x: 0.5, y: 0.48 }, { x: 0.5, y: 0.72 });
        await page.getByRole("button", { name: "Вместить" }).click();
        await assertDimensions(3);

        // Target the vertical T branch itself, rather than inferring its
        // coverage from the number of annotations on the two host segments.
        const verticalSegmentId = await page
            .locator("[data-draw-room-wall-segment][data-draw-room-wall-orientation='vertical']")
            .getAttribute("data-draw-room-wall-segment");
        expect(verticalSegmentId).toBeTruthy();
        const branch = (await getPersistentDimensionRolesBySegment(page)).find(
            (segment) => segment.segmentId === verticalSegmentId,
        );
        expect(branch?.roles.some((role) => role.startsWith("length-"))).toBe(true);
        expect(branch?.roles).toHaveLength(1);
    }
});

test("contiguous collinear wall segments use one total dimension", async ({ page }, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop browser geometry is covered once",
    );

    type WorldPoint = { x: number; y: number };
    const runs: Array<{
        axis: "horizontal" | "vertical";
        first: [WorldPoint, WorldPoint];
        second: [WorldPoint, WorldPoint];
    }> = [
        {
            axis: "horizontal",
            first: [
                { x: 3_000, y: 4_000 },
                { x: 3_900, y: 4_000 },
            ],
            second: [
                { x: 3_900, y: 4_000 },
                { x: 7_900, y: 4_000 },
            ],
        },
        {
            axis: "vertical",
            first: [
                { x: 4_000, y: 3_000 },
                { x: 4_000, y: 3_900 },
            ],
            second: [
                { x: 4_000, y: 3_900 },
                { x: 4_000, y: 7_900 },
            ],
        },
    ];
    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 820, height: 900 },
        { width: 375, height: 812 },
    ]) {
        for (const run of runs) {
            await page.setViewportSize(viewport);
            await page.addInitScript(() =>
                localStorage.removeItem("stylefinder:draw-room-editor:v1"),
            );
            await page.goto("/planner/draw", { waitUntil: "networkidle" });

            // Two spans laid end to end form one physical wall: the shared
            // face is no longer an endpoint, so one clear length covers both.
            await dragOnBoardWorld(page, ...run.first);
            await dragOnBoardWorld(page, ...run.second);
            // A 5 m wall is too small on a phone's initial view for chains.
            await page.getByRole("button", { name: "Вместить" }).click();

            await expect(page.locator("[data-draw-room-persistent-wall]")).toHaveCount(1);
            await expect(page.locator("[data-draw-room-wall-dimension='persistent']")).toHaveText(
                "4800",
            );
            await expect(
                page.locator("[data-draw-room-persistent-dimension-line='true']"),
            ).toHaveCount(1);
            expect(await getPersistentDimensionSafety(page)).toEqual({
                labelHitsMaterial: false,
                axisHitsMaterial: false,
                labelsOverlap: false,
                axesOverlap: false,
            });
            await page.screenshot({
                path: testInfo.outputPath(
                    `contiguous-${run.axis}-wall-dimension-${viewport.width}x${viewport.height}.png`,
                ),
            });
        }
    }
});

test("a committed wall keeps its concise length and thickness until a room closes", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The persistent construction layer is validated with real pointer release once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    // A 3.2 m wall is too small for chains at the initial whole-board view,
    // so work closer to the future room.
    const focus = await getBoardScreenPoint(page, 6_400, 4_900);
    await page.mouse.move(focus.x, focus.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBeGreaterThan(150);

    const start = await getBoardScreenPoint(page, 4_800, 3_800);
    const end = await getBoardScreenPoint(page, 8_000, 3_800);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 });
    const liveValues = await page
        .locator("[data-draw-room-live-dimensions='true'] text")
        .allTextContents();
    await expect(page.locator("[data-draw-room-live-dimension-line='true']")).toHaveCount(4);
    await page.mouse.up();

    await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(0);
    // A lone graph edge keeps one length and its own 10 cm end-face band.
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-persistent-wall]")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-persistent-dimension-line='true']")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-persistent-dimension-extension]")).toHaveCount(4);
    await expect(page.locator("[data-draw-room-persistent-dimension-tick]")).toHaveCount(4);
    expect(
        await page.locator("[data-draw-room-wall-dimension='persistent']").allTextContents(),
    ).toEqual([liveValues[0], "100"]);

    await dragOnBoardWorld(page, { x: 8_000, y: 3_800 }, { x: 8_000, y: 6_000 });
    // An open L: each wall's length plus the two clear inner-face spans.
    await expect(page.locator("[data-draw-room-persistent-wall]")).toHaveCount(4);

    await dragOnBoardWorld(page, { x: 8_000, y: 6_000 }, { x: 4_800, y: 6_000 });
    await dragOnBoardWorld(page, { x: 4_800, y: 6_000 }, { x: 4_800, y: 3_800 });
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);
    await expect(page.locator("[data-draw-room-dimension-chain='inner']")).toHaveCount(4);

    await page.getByRole("button", { name: "Отменить", exact: true }).click();
    await expect(page.locator("[data-draw-room-persistent-wall]")).not.toHaveCount(0);
    await page.getByRole("button", { name: "Вернуть", exact: true }).click();
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);

    await page.getByRole("button", { name: "Вернуться к исходнику" }).click();
    const resetDialog = page.locator("[data-draw-room-reset-dialog='true']");
    if (await resetDialog.isVisible()) {
        await resetDialog.getByRole("button", { name: "Удалить всё" }).click();
    }
    await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-dimension-chain]")).toHaveCount(0);
});

test("an 850 mm graph span keeps its 750 mm clear value after release", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Live measurement copy is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    // A sub-metre wall needs a closer view for its committed dimensions.
    const focus = await getBoardScreenPoint(page, 5_400, 4_000);
    await page.mouse.move(focus.x, focus.y);
    await page.mouse.wheel(0, -900);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(500);
    const start = await getBoardScreenPoint(page, 5_000, 4_000);
    const end = await getBoardScreenPoint(page, 5_850, 4_000);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    // 850 mm between centre points less one 100 mm wall thickness.
    await expect(page.locator("[data-draw-room-live-length='true']")).toHaveText(["750", "750"]);
    await expect(page.locator("[data-draw-room-live-status='true']")).toContainText("750 мм");
    await page.mouse.up();
    await expect(page.locator("[data-draw-room-wall-dimension='persistent']")).toHaveText([
        "750",
        "100",
    ]);
});

test("new 10 cm walls fill a single grid-aligned lane without a centre axis", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop SVG geometry is covered once");

    for (const zoom of [25, 100, 300] as const) {
        await page.goto("/planner/draw", { waitUntil: "networkidle" });
        const boardBox = await getRenderedBoardBounds(page);
        const focus = { x: boardBox.x + boardBox.width / 2, y: boardBox.y + boardBox.height / 2 };

        if (zoom === 25) {
            await page.mouse.move(focus.x, focus.y);
            await page.mouse.wheel(0, 2_000);
        } else if (zoom === 300) {
            await page.mouse.move(focus.x, focus.y);
            await page.mouse.wheel(0, -500);
        }
        await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBe(zoom);

        // Each drag starts and ends on known 10 mm world coordinates. The walls
        // are deliberately disconnected: each open union can be measured as one
        // physical horizontal or vertical construction strip.
        await dragOnBoard(page, { x: 0.475, y: 0.5 }, { x: 0.525, y: 0.5 });
        // Keep this independent strip outside the intentional 18 px magnetic
        // capture radius even at the 25% zoom case.
        await dragOnBoard(page, { x: 0.6, y: 0.4 }, { x: 0.6, y: 0.5 });
        const alignment = await getOpenWallGridAlignment(page);
        expect(alignment).toHaveLength(2);
        expect(alignment.map((wall) => wall.orientation).sort()).toEqual([
            "horizontal",
            "vertical",
        ]);
        for (const wall of alignment) {
            expect(wall.leadingEdgeDistance).toBeLessThanOrEqual(0.5);
            expect(wall.trailingEdgeDistance).toBeLessThanOrEqual(0.5);
            expect(wall.laneWidthMm).toBe(100);
        }
        await expect(page.locator("[data-draw-room-wall-axis='true']")).toHaveCount(0);

        if (zoom >= 100) {
            const horizontalPaint = await getPaintedWallBounds(
                page,
                "[data-draw-room-wall-open-union='true']",
                0,
            );
            const verticalPaint = await getPaintedWallBounds(
                page,
                "[data-draw-room-wall-open-union='true']",
                1,
            );
            expect(
                paintedEdgeDistance(
                    horizontalPaint.top,
                    horizontalPaint.geometry.top,
                    horizontalPaint.sampleRadiusY,
                ),
            ).toBeLessThanOrEqual(PAINTED_EDGE_TOLERANCE_PX);
            expect(
                paintedEdgeDistance(
                    horizontalPaint.bottom,
                    horizontalPaint.geometry.bottom,
                    horizontalPaint.sampleRadiusY,
                ),
            ).toBeLessThanOrEqual(PAINTED_EDGE_TOLERANCE_PX);
            expect(
                paintedEdgeDistance(
                    verticalPaint.left,
                    verticalPaint.geometry.left,
                    verticalPaint.sampleRadiusX,
                ),
            ).toBeLessThanOrEqual(PAINTED_EDGE_TOLERANCE_PX);
            expect(
                paintedEdgeDistance(
                    verticalPaint.right,
                    verticalPaint.geometry.right,
                    verticalPaint.sampleRadiusX,
                ),
            ).toBeLessThanOrEqual(PAINTED_EDGE_TOLERANCE_PX);
        }

        if (zoom === 300) {
            await page.locator("[data-draw-room-tool='select']").click();
            await panOnBoard(page, { x: 0.44, y: 0.58 }, { x: 0.56, y: 0.58 });
            await page.locator("[data-draw-room-tool='wall']").click();
            const afterPan = await getOpenWallGridAlignment(page);
            for (const wall of afterPan) {
                expect(wall.leadingEdgeDistance).toBeLessThanOrEqual(0.5);
                expect(wall.trailingEdgeDistance).toBeLessThanOrEqual(0.5);
                expect(wall.laneWidthMm).toBe(100);
            }

            const afterPanBox = await getRenderedBoardBounds(page);
            await page.mouse.move(
                afterPanBox.x + afterPanBox.width * 0.53,
                afterPanBox.y + afterPanBox.height * 0.47,
            );
            await page.mouse.wheel(0, -150);
            await expect
                .poll(async () => getScalePercent(page), { timeout: 3_000 })
                .toBeGreaterThan(300);
            const afterPointerZoom = await getOpenWallGridAlignment(page);
            for (const wall of afterPointerZoom) {
                expect(wall.leadingEdgeDistance).toBeLessThanOrEqual(0.5);
                expect(wall.trailingEdgeDistance).toBeLessThanOrEqual(0.5);
                expect(wall.laneWidthMm).toBe(100);
            }
        }
    }
});

test("a physical pointer drag on a rendered desktop grid line centres the wall on that line", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop pointer mapping is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const field = await getRenderedBoardBounds(page);
    await page.mouse.move(field.x + field.width * 0.54, field.y + field.height * 0.44);
    await page.mouse.wheel(0, -260);
    await expect.poll(async () => getScalePercent(page), { timeout: 3_000 }).toBeGreaterThan(100);

    await page.locator("[data-draw-room-tool='select']").click();
    await panOnBoard(page, { x: 0.44, y: 0.58 }, { x: 0.57, y: 0.58 });
    await page.locator("[data-draw-room-tool='wall']").click();

    const horizontal = await drawAlongVisibleGridLine(page, "horizontal", 0.42, true);
    await expect(page.locator("[data-draw-room-wall-strip='true']")).toHaveCount(1);
    await expectWallToFollowGridLine(page, "horizontal", horizontal.screenCoordinate);

    const vertical = await drawAlongVisibleGridLine(page, "vertical", 0.68, false);
    await expectWallToFollowGridLine(page, "vertical", vertical.screenCoordinate);

    await page.screenshot({ path: testInfo.outputPath("desktop-pointer-grid-alignment.png") });
});

test("a physical pointer drag starts the same grid lane after narrow viewport pan", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "mobile-chromium",
        "Narrow pointer mapping is covered once",
    );
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    // The phone's tool sheet starts folded under its dock button.
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='select']").click();
    await panOnBoard(page, { x: 0.58, y: 0.5 }, { x: 0.44, y: 0.5 });
    // Picking a tool folded the phone's sheet away; reopen it for the wall.
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();

    const horizontal = await drawAlongVisibleGridLine(page, "horizontal", 0.48, false);
    await expectWallToFollowGridLine(page, "horizontal", horizontal.screenCoordinate);

    const vertical = await drawAlongVisibleGridLine(page, "vertical", 0.61, true);
    await expectWallToFollowGridLine(page, "vertical", vertical.screenCoordinate);

    await page.screenshot({ path: testInfo.outputPath("mobile-pointer-grid-alignment.png") });
});

test("every visible grid point remains drawable outside the former 16 by 10 m artboard", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "mobile-chromium",
        "The responsive vertical gutter exists on the narrow canvas",
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    // The phone's tool sheet starts folded under its dock button.
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();

    const view = await getViewBox(page);
    const y = Math.round((view.y + view.height * 0.12) / 10) * 10;
    const start = {
        x: Math.round((view.x + view.width * 0.35) / 10) * 10,
        y,
    };
    const end = {
        x: Math.round((view.x + view.width * 0.65) / 10) * 10,
        y,
    };

    // A narrow responsive canvas visibly includes this negative-coordinate
    // gutter. Previously the pointer mapper stored the wall at Y 0 instead.
    expect(y).toBeLessThan(0);
    await dragOnBoardWorld(page, start, end);
    await expect
        .poll(async () =>
            page.evaluate(() => {
                const saved = JSON.parse(
                    localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "null",
                ) as { segments?: Array<{ start: { y: number } }> } | null;
                return saved?.segments?.at(-1)?.start.y ?? null;
            }),
        )
        .toBe(y);
});

test("tablet drawing editor has no document overflow and keeps an explicit planner back action", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Tablet layout is covered once");
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const containment = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        documentHeight: document.documentElement.scrollHeight,
        viewportHeight: window.innerHeight,
    }));
    expect(containment.documentWidth).toBeLessThanOrEqual(containment.viewportWidth);
    expect(containment.documentHeight).toBeLessThanOrEqual(containment.viewportHeight);
    await expectSquareGrid(page);
    await expectCadSurfaceAlignment(page);
    await expect(page.getByRole("link", { name: "Назад к проектам" })).toBeVisible();
    await expect(page.getByText("Поставьте первый угол", { exact: true })).toHaveCount(0);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Зажмите левую кнопку",
    );
});

test("mobile drawing editor keeps the field and tool dock inside the viewport width", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Mobile layout is covered once");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const containment = await page.evaluate(() => {
        const board = document.querySelector<HTMLElement>("[data-draw-room-board='true']");
        const grid = document.querySelector<SVGGraphicsElement>("[data-draw-room-grid='true']");
        const dock = document.querySelector<HTMLElement>("[aria-label='Инструменты чертежа']");
        const boardBox = board?.getBoundingClientRect();
        const gridBox = grid?.getBoundingClientRect();
        return {
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
            documentHeight: document.documentElement.scrollHeight,
            viewportHeight: window.innerHeight,
            boardHeight: boardBox?.height ?? 0,
            boardWidth: boardBox?.width ?? 0,
            gridHeight: gridBox?.height ?? 0,
            gridWidth: gridBox?.width ?? 0,
            dockHeight: dock?.getBoundingClientRect().height ?? 0,
        };
    });
    expect(containment.documentWidth).toBeLessThanOrEqual(containment.viewportWidth);
    expect(containment.documentHeight).toBeLessThanOrEqual(containment.viewportHeight);
    await expect(page.getByText("Поставьте первый угол", { exact: true })).toHaveCount(0);
    expect(containment.boardHeight).toBeGreaterThan(300);
    await expectSquareGrid(page);
    await expectCadSurfaceAlignment(page);
    expect(containment.dockHeight).toBeGreaterThanOrEqual(44);
    const notice = page.locator("[data-draw-room-notice='true']");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("Ведите пальцем по сетке");

    await dragOnBoard(page, { x: 0.4, y: 0.4 }, { x: 0.405, y: 0.4 });
    await expect(notice).toContainText(/Нужно потянуть стену дальше|Каждая стена должна быть/);

    await dragOnBoard(page, { x: 0.2, y: 0.22 }, { x: 0.8, y: 0.22 });
    const firstSegment = await page.locator("[data-draw-room-open-contour='true']").boundingBox();
    expect(firstSegment).not.toBeNull();
    expect(firstSegment?.width ?? 0).toBeGreaterThan(50);
    const hatchSpacing = await page.locator("#wall-hatch").evaluate((pattern) => {
        const matrix = (pattern as SVGElement).ownerSVGElement?.getScreenCTM();
        return Number(pattern.getAttribute("width")) * Math.abs(matrix?.a ?? 0);
    });
    // The rotated tile's width is the perpendicular gap between hatch lines.
    expect(hatchSpacing).toBeGreaterThanOrEqual(6 / Math.SQRT2);
    expect(hatchSpacing).toBeLessThanOrEqual(10 / Math.SQRT2);
});

test("constructive 10 mm drawing keeps exact face chains, regions and responsive canvas space", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "One browser covers all target widths");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });

    const addCoordinates = async (values: [number, number, number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        await expect(inputs).toHaveCount(4);
        for (let index = 0; index < values.length; index += 1) {
            await inputs.nth(index).fill(String(values[index]));
        }
        await panel.getByRole("button", { name: "Добавить стену" }).click();
        await expect(panel).toBeHidden();
    };

    await expect(page.locator("[data-draw-room-board='true']")).toHaveAttribute(
        "data-grid-snap-mm",
        "10",
    );
    await addCoordinates([1000, 4000, 4000, 4000]);
    await expect(page.locator("[data-draw-room-wall-dimension='persistent']")).toHaveText([
        "2900",
        "100",
    ]);

    await addCoordinates([4000, 4000, 4000, 4880]);
    expect(
        await page.locator("[data-draw-room-wall-dimension='persistent']").allTextContents(),
    ).toEqual(expect.arrayContaining(["2900", "780"]));

    await addCoordinates([4000, 4880, 1000, 4880]);
    await addCoordinates([1000, 4880, 1000, 4000]);
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);
    await expect(page.locator("[data-draw-room-dimension-chain='inner']")).toHaveCount(4);
    await expect(page.locator("[data-draw-room-summary='true']")).toContainText("H=2700");
    await expect(page.locator("[data-draw-room-summary='true']")).toContainText("S=2,26 м²");

    await page.setViewportSize({ width: 820, height: 900 });
    await page.getByRole("button", { name: "Вместить" }).click();
    // This is the evaluator's small constructive contour: fit must reveal
    // real H/S markup rather than relying on the desktop inspector.
    await expect(page.locator("[data-draw-room-summary='true']")).toContainText("H=2700");
    await expect(page.locator("[data-draw-room-summary='true']")).toContainText("S=2,26 м²");

    await addCoordinates([2830, 4000, 2830, 4880]);
    // The divider hands the clear values to the two rooms it creates.
    await expect(page.locator("[data-draw-room-branch-dimension-label='true']")).toHaveCount(0);
    const roomValues = await page
        .locator("[data-draw-room-wall-dimension='inner']")
        .allTextContents();
    // At this zoom the 78 cm deep rooms keep their H/S labels and hide the
    // values that would crowd them; every value shown belongs to one room.
    expect(roomValues.length).toBeGreaterThan(0);
    roomValues.forEach((value) => expect(["1730", "1070", "780"]).toContain(value));
    await expect(page.locator("[data-draw-room-region]")).toHaveCount(2);
    await expect(page.locator("[data-draw-room-region]").first()).toContainText("H=2700");
    await expect(page.locator("[data-draw-room-region]").first()).toContainText("S=1,35 м²");
    await openToolGroup(page, "opening");
    // The tablet sheet starts folded; framing with it open keeps the room clear of it.
    await page.getByRole("button", { name: "Вместить" }).click();
    const tablet = await page.evaluate(() => {
        const panel = document.querySelector<HTMLElement>("#draw-room-opening-tools");
        const canvas = document.querySelector<HTMLElement>("[data-draw-room-board='true']");
        const contour = document.querySelector<SVGGraphicsElement>(
            "[data-draw-room-wall-union='true']",
        );
        const panelBox = panel?.getBoundingClientRect();
        const canvasBox = canvas?.getBoundingClientRect();
        const contourBox = contour?.getBoundingClientRect();
        const overlaps =
            Boolean(panelBox && contourBox) &&
            panelBox!.left < contourBox!.right &&
            panelBox!.right > contourBox!.left &&
            panelBox!.top < contourBox!.bottom &&
            panelBox!.bottom > contourBox!.top;
        return {
            panelWidth: panelBox?.width ?? 0,
            canvasWidth: canvasBox?.width ?? 0,
            overlaps,
        };
    });
    expect(tablet.panelWidth).toBeLessThanOrEqual(260);
    expect(tablet.canvasWidth).toBeGreaterThan(600);
    expect(tablet.overlaps).toBe(false);

    await page.setViewportSize({ width: 375, height: 812 });
    // The rooms list is its own step; on a phone it takes the dock's place.
    await page.locator("[data-draw-room-step='rooms']").click();
    const mobile = await page.evaluate(() => {
        const dock = document.querySelector<HTMLElement>("[aria-label='Инструменты чертежа']");
        const inspector = document.querySelector<HTMLElement>(
            "[data-draw-room-room-inspector='true']",
        );
        const canvas = document.querySelector<HTMLElement>("[data-draw-room-board='true']");
        const inspectorBox = inspector?.getBoundingClientRect();
        const canvasBox = canvas?.getBoundingClientRect();
        return {
            dockShown: Boolean(dock),
            inspectorTop: inspectorBox?.top ?? 0,
            canvasBottom: canvasBox?.bottom ?? 0,
        };
    });
    expect(mobile.dockShown).toBe(false);
    expect(mobile.canvasBottom).toBeLessThanOrEqual(mobile.inspectorTop);

    // The compact region sheet is reversible: a user can return to the dock,
    // choose a real opening and drag it without the sheet covering the board.
    // This 78 cm clear bay cannot contain a 90 cm door swing without entering
    // the opposite exterior material, so the valid compact proof uses a real
    // window aperture rather than asserting an impossible door.
    await page.getByRole("button", { name: "К инструментам" }).click();
    await expect(page.locator("[aria-label='Инструменты чертежа']")).toBeVisible();
    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-tool='window']").click();
    const windowPoint = await getBoardScreenPoint(page, 1800, 4000);
    await page.mouse.click(windowPoint.x, windowPoint.y);
    const mobileWindow = page.locator("[data-draw-room-opening='window']");
    await expect(mobileWindow).toHaveCount(1);
    const mobileWindowLine = mobileWindow.locator("line").first();
    const mobileWindowBox = await mobileWindowLine.boundingBox();
    expect(mobileWindowBox).not.toBeNull();
    await page.mouse.move(
        (mobileWindowBox?.x ?? 0) + (mobileWindowBox?.width ?? 0) / 2,
        (mobileWindowBox?.y ?? 0) + (mobileWindowBox?.height ?? 0) / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
        (mobileWindowBox?.x ?? 0) + (mobileWindowBox?.width ?? 0) / 2 + 22,
        (mobileWindowBox?.y ?? 0) + (mobileWindowBox?.height ?? 0) / 2,
    );
    await page.mouse.up();
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText("Проём перемещён");

    await page.evaluate(() => {
        localStorage.setItem(
            "stylefinder:draw-room-editor:v1",
            JSON.stringify({
                segments: [
                    { id: "legacy-wall", start: { x: 1000, y: 1000 }, end: { x: 1500, y: 1000 } },
                ],
                doors: [],
                windows: [],
            }),
        );
    });
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("[data-draw-room-board='true']")).toHaveAttribute(
        "data-grid-snap-mm",
        "50",
    );
    await expect(page.locator("[data-draw-room-status='thickness']")).toContainText("50 мм");
});

test("a detached second open contour keeps its CAD dimensions after the first room closes", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "One Chromium run covers the desktop and narrow detached-contour workflow",
    );

    const addCoordinates = async (values: [number, number, number, number]) => {
        await page.getByRole("button", { name: /Координаты/ }).click();
        const panel = page.locator("[data-draw-room-keyboard-entry='true']");
        await expect(panel).toBeVisible();
        const inputs = panel.locator("input");
        await expect(inputs).toHaveCount(4);
        for (let index = 0; index < values.length; index += 1) {
            await inputs.nth(index).fill(String(values[index]));
        }
        await panel.getByRole("button", { name: "Добавить стену" }).click();
        await expect(panel).toBeHidden();
    };

    const expectDetachedDimensionsOnly = async (expectedValues: string[]) => {
        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);
        await expect(page.locator("[data-draw-room-dimension-chain='inner']")).toHaveCount(4);
        await expect(
            page.locator("[data-draw-room-detached-persistent-dimensions='true']"),
        ).toHaveCount(1);
        const values = await page
            .locator("[data-draw-room-wall-dimension='persistent']")
            .allTextContents();
        expect(values).toEqual(expect.arrayContaining(expectedValues));

        const ids = await page.locator("[data-draw-room-board='true']").evaluate((board) => {
            const persistent = new Set(
                Array.from(board.querySelectorAll("[data-draw-room-persistent-wall]"), (item) =>
                    item.getAttribute("data-draw-room-persistent-wall"),
                ).filter((id): id is string => Boolean(id)),
            );
            const perimeter = new Set(
                Array.from(
                    board.querySelectorAll(
                        "[data-draw-room-preview='true'] [data-draw-room-wall-segment]:not([data-draw-room-wall-branch])",
                    ),
                    (item) => item.getAttribute("data-draw-room-wall-segment"),
                ).filter((id): id is string => Boolean(id)),
            );
            return {
                persistent: Array.from(persistent),
                sharedWithPerimeter: Array.from(persistent).filter((id) => perimeter.has(id)),
            };
        });
        expect(ids.persistent.length).toBeGreaterThan(0);
        expect(ids.sharedWithPerimeter).toEqual([]);
    };
    const expectPrimarySummaryToClearItsChains = async () => {
        await expect(page.locator("[data-draw-room-summary='true']")).toBeVisible();
        const collisions = await getClosedAnnotationCollisions(page);
        expect(collisions.summaryOverlapsLabel).toBe(false);
        expect(collisions.summaryOverlapsLine).toBe(false);
        expect(collisions.summaryPrimaryChainCollisions).toEqual([]);
        expect(collisions.summaryTextContained).toBe(true);
        expect(collisions.summaryHitsMaterial).toBe(false);
    };

    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 375, height: 812 },
    ]) {
        await page.setViewportSize(viewport);
        await page.goto("/planner/draw", { waitUntil: "networkidle" });

        // The initial room is the established exact 10 mm case: the 3 000 ×
        // 880 mm graph contour creates 310 × 98 outer and 290 × 78 clear faces.
        await addCoordinates([1000, 4000, 4000, 4000]);
        await addCoordinates([4000, 4000, 4000, 4880]);
        await addCoordinates([4000, 4880, 1000, 4880]);
        await addCoordinates([1000, 4880, 1000, 4000]);
        await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
        await expect(page.locator("[data-draw-room-persistent-dimensions='true']")).toHaveCount(0);

        // On narrow screens the closed-room inspector can replace the dock.
        // Return through the explicit control before continuing the independent
        // drawing, so this is the same keyboard-plus-canvas route users take.
        if (viewport.width <= 480) {
            const returnToTools = page.getByRole("button", { name: "К инструментам" });
            if (await returnToTools.isVisible()) await returnToTools.click();
        }

        // This H/L is intentionally detached from every primary-contour face.
        // It must retain only its own committed dimensions, while the closed
        // room keeps its architectural chains without a duplicate branch chain.
        await addCoordinates([6500, 2500, 8500, 2500]);
        await expectDetachedDimensionsOnly(["2100", "100"]);
        await expect(page.locator("[data-draw-room-branch-dimension-label='true']")).toHaveCount(0);
        await expectPrimarySummaryToClearItsChains();

        await addCoordinates([8500, 2500, 8500, 3900]);
        await expectDetachedDimensionsOnly(["2100", "1500"]);
        expect(
            await page.locator("[data-draw-room-wall-dimension='persistent']").allTextContents(),
        ).not.toEqual(expect.arrayContaining(["2000"]));
        expect(await getPersistentDimensionSafety(page)).toEqual({
            labelHitsMaterial: false,
            axisHitsMaterial: false,
            labelsOverlap: false,
            axesOverlap: false,
        });
        await expectPrimarySummaryToClearItsChains();

        await page.screenshot({
            path: testInfo.outputPath(
                `detached-open-contour-dimensions-${viewport.width}x${viewport.height}.png`,
            ),
        });

        const material = await page.locator("[data-draw-room-board='true']").evaluate((board) => {
            const union = board.querySelector<SVGGeometryElement>(
                "[data-draw-room-wall-union='true']",
            );
            if (!union) throw new Error("Closed-room wall union is unavailable");
            return {
                horizontal: union.isPointInFill({ x: 7500, y: 2500 }),
                vertical: union.isPointInFill({ x: 8500, y: 3200 }),
            };
        });
        expect(material).toEqual({ horizontal: true, vertical: true });

        const start = await getBoardScreenPoint(page, 8500, 3900);
        const end = await getBoardScreenPoint(page, 6900, 3900);
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 10 });
        await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(1);
        await expect(page.locator("[data-draw-room-live-length='true']")).toHaveCount(2);
        await page.mouse.up();
        await expect(page.locator("[data-draw-room-live-dimensions='true']")).toHaveCount(0);
        await expectDetachedDimensionsOnly(["2100", "1500"]);

        // The default expanded view is asserted above, before the screenshot.
        // Keep the same full-callout contract through the explicit Fit and
        // pan routes as well: these transforms must never reintroduce a
        // primary-chain collision or let the SVG glyphs leave their backing.
        await page.getByRole("button", { name: "Вместить" }).click();
        await expectPrimarySummaryToClearItsChains();

        // On a phone the tool sheet is folded under its dock button.
        await openToolGroup(page, "walls");
        await page.getByRole("button", { name: /^Выбрать/ }).click();
        await panOnBoard(page, { x: 0.46, y: 0.64 }, { x: 0.56, y: 0.64 });
        await expectPrimarySummaryToClearItsChains();
    }
});

test("a phone frames a freshly closed room and the tool dock reaches past an opening card", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Phone framing is covered once");
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    const viewWidth = () =>
        page
            .locator("[data-draw-room-board='true']")
            .evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
    const sheetWidth = await viewWidth();

    await drawSimpleRect(page);
    // The whole 16 m sheet keeps a room small on a phone, often too small for
    // its dimensions; closing the contour frames it so its chains stay readable.
    await expect.poll(viewWidth).toBeLessThan(sheetWidth);
    await expect(page.locator("[data-draw-room-dimension-chain='outer']")).toHaveCount(4);
    // The H/S badge stays readable on the phone instead of shrinking with the walls.
    const areaText = page.locator("[data-draw-room-summary-area]");
    await expect(areaText).toBeVisible();
    expect((await areaText.boundingBox())!.height).toBeGreaterThanOrEqual(10);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    await pointOnBoard(page, 0.5, 0.23);
    await expect(page.locator("[data-draw-room-opening='door']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-notice='true']")).not.toContainText("справа");

    // The door card replaces the sheet; the group button must bring the tools back.
    const openingGroup = page.locator("[aria-controls='draw-room-opening-tools']");
    await expect(openingGroup).toHaveAttribute("aria-expanded", "false");
    await openingGroup.click();
    await expect(page.locator("[data-draw-room-tool='window']")).toBeVisible();
    await expect(openingGroup).toHaveAttribute("aria-expanded", "true");
});

test("two fingers zoom and pan a phone's plan instead of drawing", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Touch gestures are covered once");
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();

    const board = page.locator("[data-draw-room-board='true']");
    const viewWidth = () => board.evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
    const startWidth = await viewWidth();
    const box = (await board.boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height * 0.3 };
    const cdp = await page.context().newCDPSession(page);
    const touch = (
        type: "touchStart" | "touchMove" | "touchEnd",
        points: { x: number; y: number }[],
    ) =>
        cdp.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: points.map((point, id) => ({ ...point, id })),
        });
    const fingers = (spread: number, shiftY = 0) => [
        { x: centre.x - spread, y: centre.y + shiftY },
        { x: centre.x + spread, y: centre.y + shiftY },
    ];

    // The first finger starts a wall before the second one lands.
    await touch("touchStart", [fingers(20)[0]]);
    await touch("touchMove", [{ x: centre.x - 40, y: centre.y }]);
    await touch("touchStart", fingers(20));
    for (let spread = 30; spread <= 120; spread += 15) await touch("touchMove", fingers(spread));
    await touch("touchEnd", []);

    await expect.poll(viewWidth).toBeLessThan(startWidth / 3);
    await expect(page.locator("[data-draw-room-wall-segment]")).toHaveCount(0);

    // Pinching in zooms back out; moving both fingers pans.
    const zoomedWidth = await viewWidth();
    const viewY = () => board.evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.y);
    await touch("touchStart", [fingers(120)[0]]);
    await touch("touchStart", fingers(120));
    for (let spread = 105; spread >= 60; spread -= 15) await touch("touchMove", fingers(spread));
    await expect.poll(viewWidth).toBeGreaterThan(zoomedWidth * 1.5);
    const yBeforePan = await viewY();
    for (let shift = 10; shift <= 60; shift += 10) await touch("touchMove", fingers(60, shift));
    await touch("touchEnd", []);
    await expect.poll(viewY).toBeLessThan(yBeforePan);
    await expect(page.locator("[data-draw-room-wall-segment]")).toHaveCount(0);
});

test("a phone frames the room above the furniture sheet and moves the sheet aside for a drag", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Phone furniture sheet is covered once");
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);

    await openFurnitureEditor(page);
    const sheet = page.locator("[data-draw-room-bottom-sheet]");
    await expect(sheet).toBeVisible();
    // The catalogue covers the canvas's lower half; the whole room sits above it.
    const sheetTop = async () => (await sheet.boundingBox())!.y;
    const roomBottom = async () =>
        (await getBoardScreenPoint(page, 8000, BOARD_HEIGHT_MM * 0.69)).y;
    await expect.poll(async () => (await roomBottom()) < (await sheetTop())).toBe(true);
    const boardTop = (await page.locator("[data-draw-room-board='true']").boundingBox())!.y;
    expect((await getBoardScreenPoint(page, 8000, BOARD_HEIGHT_MM * 0.23)).y).toBeGreaterThan(
        boardTop,
    );

    await chooseFurniture(page, "single-bed");
    const spot = await getBoardScreenPoint(page, 6000, 3500);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.click(spot.x, spot.y);
    const piece = page.locator("[data-draw-furniture^='furniture-']");
    await expect(piece).toHaveCount(1);

    // The sheet steps aside while the piece is dragged and returns on release.
    const box = (await piece.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20, { steps: 5 });
    await expect(sheet).toHaveAttribute("data-moving", "true");
    await expect(sheet).toHaveCSS("opacity", "0");
    await page.mouse.up();
    await expect(sheet).toHaveAttribute("data-moving", "false");
    await expect(sheet).toHaveCSS("opacity", "1");
});

test("a phone shows a long notice in two lines and opens it in full on a tap", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "Phone notice is covered once");
    await page.addInitScript(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);

    const notice = page.locator("[data-draw-room-notice='true']");
    await expect(notice).toContainText("Контур замкнут");
    await expect(notice).toHaveAttribute("data-truncated", "true");
    await expect(notice).toHaveAttribute("aria-expanded", "false");
    const canvas = page.locator("[data-draw-room-board='true']");
    const canvasTop = (await canvas.boundingBox())!.y;

    // The whole text opens over the canvas; the plan below stays where it was.
    await notice.tap();
    await expect(notice).toHaveAttribute("aria-expanded", "true");
    await expect(notice).toContainText("три точки перемещения");
    expect((await notice.boundingBox())!.height).toBeGreaterThan(40);
    expect((await canvas.boundingBox())!.y).toBe(canvasTop);

    await notice.tap();
    await expect(notice).toHaveAttribute("aria-expanded", "false");
});

test("the wall tool resting on a wall measures from the cursor to each corner", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop hover is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);
    const chainPieces = page.locator(
        "[data-draw-room-dimension-id*='-cut-'] [data-draw-room-wall-dimension]",
    );
    await expect(chainPieces).toHaveCount(0);
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();

    // The top wall runs from x = 3200 to 12800 on its centre line, 100 mm thick.
    const onTopWall = await getBoardScreenPoint(page, 5600, BOARD_HEIGHT_MM * 0.23);
    await page.mouse.move(onTopWall.x, onTopWall.y);
    await expect(
        page.locator("[data-draw-room-dimension-id$='-cut-0'] [data-draw-room-wall-dimension]"),
    ).toContainText(["245", "235"]);
    await expect(
        page.locator("[data-draw-room-dimension-id$='-cut-1'] [data-draw-room-wall-dimension]"),
    ).toContainText(["725", "715"]);

    // Inside the room, away from every wall, the chains are whole again.
    const inside = await getBoardScreenPoint(page, 8000, 4600);
    await page.mouse.move(inside.x, inside.y);
    await expect(chainPieces).toHaveCount(0);
});

test("doors and windows carry their heights on the drawing and in the card", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop opening card is covered once");
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await drawSimpleRect(page);

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-door-kind='room']").click();
    await pointOnBoard(page, 0.5, 0.69);
    const door = page.locator("[data-draw-room-opening='door']");
    const doorId = await door.getAttribute("data-draw-room-opening-id");
    const doorTag = page.locator(`[data-draw-room-opening-height='${doorId}']`);
    await expect(doorTag).toHaveText("H=2100");

    const doorCard = page.getByLabel("Параметры: дверь");
    const doorHeight = doorCard.getByLabel("Высота, мм");
    await expect(doorHeight).toHaveValue("2100");
    await doorHeight.fill("2000");
    await doorHeight.press("Enter");
    await expect(doorTag).toHaveText("H=2000");
    await doorHeight.fill("3000");
    await doorHeight.press("Enter");
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText("Высота двери");
    await expect(doorHeight).toHaveValue("2000");
    await doorCard.getByRole("button", { name: "Закрыть параметры проёма" }).click();

    await openToolGroup(page, "opening");
    await page.locator("[data-draw-room-tool='window']").click();
    await pointOnBoard(page, 0.5, 0.23);
    const window = page.locator("[data-draw-room-opening='window']");
    const windowId = await window.getAttribute("data-draw-room-opening-id");
    const windowTag = page.locator(`[data-draw-room-opening-height='${windowId}']`);
    await expect(windowTag).toHaveText(/H=1500\s*Н под\.=850/);

    const windowCard = page.getByLabel("Параметры: окно");
    const sill = windowCard.getByLabel("Высота подоконника, мм");
    await sill.fill("900");
    await sill.blur();
    await expect(windowTag).toHaveText(/H=1500\s*Н под\.=900/);
    await sill.fill("1300");
    await sill.press("Enter");
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText("не выше потолка");
    await expect(sill).toHaveValue("900");

    // The reveal is measured, so it starts empty and is explained on the spot.
    const reveal = windowCard.getByLabel("Глубина откоса, мм");
    await expect(reveal).toHaveValue("");
    await expect(windowCard).toContainText("от плоскости стены до окна");
    await reveal.fill("180");
    await reveal.blur();
    await expect
        .poll(async () =>
            page.evaluate(() => {
                const saved = localStorage.getItem("stylefinder:draw-room-editor:v1");
                return saved ? JSON.parse(saved).windows[0].revealDepth : null;
            }),
        )
        .toBe(180);

    await windowCard.getByRole("button", { name: "Панорамное" }).click();
    await expect(windowTag).toHaveText("H=2400");
    await expect(windowCard.getByLabel("Высота подоконника, мм")).toHaveCount(0);

    await expect
        .poll(async () =>
            page.evaluate(() => {
                const saved = localStorage.getItem("stylefinder:draw-room-editor:v1");
                return saved ? JSON.parse(saved).doors[0].height : null;
            }),
        )
        .toBe(2000);
});

test("a piece put in a bed's passage is flagged, not refused", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Passages are covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3500);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("bedroom");
    await openFurnitureEditor(page);
    const panel = page.locator("[aria-label='Мебель на чертеже']");
    const place = async (id: string, x: number, y: number) => {
        const catalogue = panel.getByRole("button", { name: "К каталогу", exact: true });
        if (await catalogue.isVisible()) await catalogue.click();
        await chooseFurniture(page, id);
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
    };

    // A bed along the right wall: one passage, on the open side, shown dashed.
    await place("single-bed", 7500, 3100);
    const bedPassage = page.locator("[data-furniture-passage^='furniture-']");
    await expect(bedPassage).toHaveCount(1);
    await expect(bedPassage).toHaveAttribute("data-passage-blocked", "false");

    // A dresser 10 cm from the bed still goes in, but the passage turns red.
    await place("dresser", 6650, 3300);
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(2);
    await expect(page.locator("[data-passage-blocked='true']")).toHaveCount(1);
    await expect(page.locator("text[data-furniture-passage-free]")).toHaveText("100 из 700 мм");
    await expect(
        page.getByRole("img", { name: /^Проход 1\..*Свободно 100 мм из 700\.$/ }),
    ).toHaveCount(1);
    await expect(panel.locator("[data-furniture-passage-warning]")).toContainText(
        "Левый проход у «Односпальная кровать»: свободно 100 мм из 700.",
    );
});

test("auto layout works around a pinned bed and loses nothing", async ({ page }, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The solver worker is covered once in Chromium",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 4000, 3500);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("bedroom");
    await openFurnitureEditor(page);
    const panel = page.locator("[aria-label='Мебель на чертеже']");
    const place = async (id: string, x: number, y: number) => {
        const close = panel.getByRole("button", { name: "К каталогу", exact: true });
        if (await close.isVisible()) await close.click();
        await chooseFurniture(page, id);
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
    };
    const saved = () =>
        page.evaluate(
            () =>
                (
                    JSON.parse(localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}") as {
                        furniture?: {
                            definitionId: string;
                            x: number;
                            y: number;
                            locked?: boolean;
                        }[];
                    }
                ).furniture ?? [],
        );

    // The bed goes where the person wants it and is pinned there.
    await place("double-bed", 6000, 3200);
    await panel.getByRole("button", { name: "Закрепить" }).click();
    await place("dresser", 4600, 5000);
    await place("armchair", 7300, 5000);
    await expect.poll(async () => (await saved()).length).toBe(3);
    const bedBefore = (await saved()).find((item) => item.definitionId === "double-bed")!;
    expect(bedBefore.locked).toBe(true);

    await panel.getByRole("button", { name: "К каталогу", exact: true }).click();
    await page.locator("[data-furniture-auto-layout]").click();
    const auto = page.locator("[data-draw-room-auto-layout='true']");
    await expect(auto.locator("[data-auto-layout-pinned]")).toContainText("Двуспальная кровать");
    await expect(auto.locator("[data-auto-layout-item]")).toHaveCount(2);
    await auto.getByRole("button", { name: "Подобрать", exact: true }).click();
    const variant = auto.locator("[data-auto-layout-variant='0']");
    await expect(variant).toBeVisible({ timeout: 30_000 });
    await variant.click();

    // Nothing is lost, the pinned bed has not moved and no piece is refused.
    const after = await saved();
    expect(after.map((item) => item.definitionId).sort()).toEqual([
        "armchair",
        "double-bed",
        "dresser",
    ]);
    expect(after.find((item) => item.definitionId === "double-bed")).toMatchObject({
        x: bedBefore.x,
        y: bedBefore.y,
        locked: true,
    });
    await expect(
        page.locator("[data-draw-furniture^='furniture-'][data-invalid='true']"),
    ).toHaveCount(0);
});

test("a piece auto layout cannot fit stays on the plan for the next try", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The solver worker is covered once in Chromium",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    // A small bedroom: placed by hand, the four pieces do not all fit the solver's rules.
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 3600, 2700);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("bedroom");
    await openFurnitureEditor(page);
    const panel = page.locator("[aria-label='Мебель на чертеже']");
    const place = async (id: string, x: number, y: number) => {
        const close = panel.getByRole("button", { name: "К каталогу", exact: true });
        if (await close.isVisible()) await close.click();
        await chooseFurniture(page, id);
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
    };
    await place("double-bed", 5000, 3100);
    await place("wardrobe-medium", 6750, 2350);
    await place("dresser", 7200, 4400);
    await place("armchair", 6450, 3650);
    const pieces = page.locator("[data-draw-furniture^='furniture-']");
    await expect(pieces).toHaveCount(4);

    await page.keyboard.press("Escape");
    await page.locator("[data-furniture-auto-layout]").click();
    const auto = page.locator("[data-draw-room-auto-layout='true']");
    await auto.getByRole("button", { name: "Подобрать", exact: true }).click();
    const variant = auto.locator("[data-auto-layout-variant='0']");
    await expect(variant).toContainText("Не поместилось: Кресло", { timeout: 30_000 });
    await variant.click();

    // The armchair is still there, and the column says why it found no spot.
    await expect(pieces).toHaveCount(4);
    // The designer's rules also keep 750 mm in front of the dresser, so it may stay too.
    const status = auto.getByRole("status");
    await expect(status).toContainText(
        "Кресло, схема 900 × 900 мм: нет подходящего места (нужно 700 мм спереди, не у окна)",
    );
    await expect(status).toContainText("оставлено на прежнем месте, передвиньте вручную.");
    // The next try counts it again.
    await expect(auto.locator("[data-auto-layout-item='armchair']")).toBeVisible();
});

test("a carried piece turns to the wall and meets its neighbour, as in Remplanner", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Pointer placing is covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    // Inner faces at x 4050..8950 and y 2050..5950.
    await drawMeasuredRectangle(page, { x: 4000, y: 2000 }, 5000, 4000);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("living");
    await openFurnitureEditor(page);
    const saved = () =>
        page.evaluate(
            () =>
                (
                    JSON.parse(localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}") as {
                        furniture?: {
                            definitionId: string;
                            x: number;
                            y: number;
                            rotation: number;
                            mirrored?: boolean;
                        }[];
                    }
                ).furniture ?? [],
        );
    const carryTo = async (x: number, y: number) => {
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y, { steps: 6 });
        await page.mouse.click(point.x, point.y);
    };

    // Carried up to the right wall, the sofa turns its back to it and stands flush.
    await chooseFurniture(page, "sofa-three");
    await carryTo(8500, 4400);
    await expect
        .poll(async () => (await saved())[0])
        .toMatchObject({
            definitionId: "sofa-three",
            rotation: 90,
            x: 8950 - 950,
        });

    // An armchair dropped 60 mm short of the sofa is pulled against it.
    await page.keyboard.press("Escape");
    await chooseFurniture(page, "armchair");
    // The sofa spans y 3300..5500 now; the armchair goes just above it, against the wall.
    await carryTo(8500, 3300 - 60 - 450);
    await expect
        .poll(async () => (await saved())[1])
        .toMatchObject({ definitionId: "armchair", rotation: 90, x: 8950 - 900 });
    const [sofa, armchair] = await saved();
    // Flush against the sofa: no gap between the armchair's bottom and the sofa's top.
    expect(armchair.y + 900).toBe(sofa.y);

    // Cmd+C / Cmd+V puts a copy in hand; E mirrors a corner sofa before it is placed.
    await page.keyboard.press("ControlOrMeta+c");
    await page.keyboard.press("ControlOrMeta+v");
    await carryTo(5000, 3000);
    await expect.poll(async () => (await saved()).length).toBe(3);
    await page.keyboard.press("Escape");
    await chooseFurniture(page, "sofa-four-left");
    await page.keyboard.press("e");
    await carryTo(6500, 5300);
    await expect
        .poll(async () => (await saved()).find((item) => item.definitionId === "sofa-four-left"))
        .toMatchObject({ rotation: 180, mirrored: true });

    // The list of shortcuts is one tap away in the rail heading.
    await page.keyboard.press("Escape");
    await page.locator("[data-furniture-section]").first().hover();
    await page.locator("[data-furniture-shortcuts]").click();
    await expect(page.locator("[data-furniture-flyout='shortcuts']")).toContainText("Зеркально");
});

test("auto layout lays the kitchen units as one worktop with the uppers over it", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "The solver worker is covered once in Chromium",
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    // A 3,4 × 3,6 m kitchen.
    await drawMeasuredRectangle(page, { x: 3000, y: 2000 }, 3400, 3600);
    await page.getByRole("button", { name: "Вместить" }).click();
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("kitchen");
    await openFurnitureEditor(page);

    // The person drops the units anywhere in the room.
    const pieces = page.locator("[data-draw-furniture^='furniture-']");
    const place = async (id: string, x: number, y: number) => {
        const catalogue = page.getByRole("button", { name: "К каталогу", exact: true });
        if (await catalogue.isVisible()) await catalogue.click();
        await chooseFurniture(page, id);
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y);
        await page.mouse.click(point.x, point.y);
    };
    await place("kitchen-fridge", 4000, 3200);
    await place("kitchen-sink", 5400, 3200);
    await place("kitchen-cooker", 4000, 4400);
    await place("kitchen-dishwasher", 5400, 4400);
    await place("kitchen-base-600", 4700, 5000);
    await place("kitchen-upper-600", 4700, 2600);
    await place("kitchen-hood", 4000, 5000);
    await expect(pieces).toHaveCount(7);

    // The upper units are rearranged too, so they are listed.
    await page.keyboard.press("Escape");
    await page.locator("[data-furniture-auto-layout]").click();
    const auto = page.locator("[data-draw-room-auto-layout='true']");
    await expect(auto.locator("[data-auto-layout-item]")).toHaveCount(7);
    await expect(auto.locator("[data-auto-layout-item='kitchen-hood']")).toBeVisible();
    await auto.getByRole("button", { name: "Подобрать", exact: true }).click();
    const variant = auto.locator("[data-auto-layout-variant='0']");
    await expect(variant).toBeVisible({ timeout: 30_000 });
    await expect(variant).toContainText(/кухня/i);
    await variant.click();

    await expect(pieces).toHaveCount(7);
    await expect(
        page.locator("[data-draw-furniture^='furniture-'][data-invalid='true']"),
    ).toHaveCount(0);
    // The floor units stand side by side: each one touches another.
    const touching = await page.evaluate(() => {
        const scene = JSON.parse(
            localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}",
        ) as {
            furniture?: {
                definitionId: string;
                x: number;
                y: number;
                width: number;
                depth: number;
                rotation: number;
            }[];
        };
        const floor = (scene.furniture ?? [])
            .filter(
                (item) =>
                    !item.definitionId.startsWith("kitchen-upper") &&
                    item.definitionId !== "kitchen-hood",
            )
            .map((item) => {
                const turned = item.rotation % 180 !== 0;
                const width = turned ? item.depth : item.width;
                const depth = turned ? item.width : item.depth;
                return { left: item.x, top: item.y, right: item.x + width, bottom: item.y + depth };
            });
        const meet = (a: (typeof floor)[number], b: (typeof floor)[number]) =>
            ((Math.abs(a.right - b.left) < 1 || Math.abs(b.right - a.left) < 1) &&
                a.top < b.bottom &&
                b.top < a.bottom) ||
            ((Math.abs(a.bottom - b.top) < 1 || Math.abs(b.bottom - a.top) < 1) &&
                a.left < b.right &&
                b.left < a.right);
        return floor.map((item) => floor.some((other) => other !== item && meet(item, other)));
    });
    expect(touching).toHaveLength(5);
    expect(touching.every(Boolean)).toBe(true);
});

test("a click starts a wall and typed lengths build the room to the millimetre", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Mouse and keyboard entry only");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });

    const board = (await page.locator("[data-draw-room-board='true']").boundingBox())!;
    const at = (x: number, y: number) =>
        [board.x + board.width * x, board.y + board.height * y] as const;
    const entry = page.locator("[data-draw-room-wall-length='true']");
    const type = async (x: number, y: number, length: string) => {
        await page.mouse.move(...at(x, y), { steps: 4 });
        await page.keyboard.type(length);
        await expect(entry).toHaveText(`${length} мм`);
        await page.keyboard.press("Enter");
        // Enter takes the digits into a wall: the next ones start afresh (or
        // the closed room ends the chain).
        await expect(entry.filter({ hasText: `${length} мм` })).toHaveCount(0);
    };

    await page.mouse.move(...at(0.3, 0.3));
    await page.mouse.click(...at(0.3, 0.3));
    await expect(entry).toHaveText("Длина, мм");

    // With the cursor still on the first point a typed length has no way to
    // go: Enter keeps the digits and the notice says what is missing.
    const notice = page.locator("[data-draw-room-notice='true']");
    await page.keyboard.type("12");
    await expect(notice).toHaveText(
        "Поведите курсор туда, куда пойдёт стена: по горизонтали или вертикали.",
    );
    await page.keyboard.press("Enter");
    await expect(entry).toHaveText("12 мм");
    await expect(notice).toHaveText(
        "Поведите курсор туда, куда пойдёт стена: по горизонтали или вертикали.",
    );
    await page.keyboard.press("Escape");
    await expect(entry).toHaveText("Длина, мм");

    // Escape drops the typed digits first, the wall itself second.
    await page.mouse.move(...at(0.5, 0.3), { steps: 4 });
    await page.keyboard.type("99");
    await page.keyboard.press("Escape");
    await expect(entry).toHaveText("Длина, мм");
    await page.keyboard.press("Escape");
    await expect(entry).toHaveCount(0);

    await page.mouse.move(...at(0.3, 0.3));
    await page.mouse.click(...at(0.3, 0.3));
    // The cursor is aimed roughly, as a hand does, at fixed spots on the
    // board rather than straight from the last corner, so an aim can be off
    // the axis beyond the 5° magnet; a typed length runs along the axis it
    // leans to, and Enter is never lost.
    await type(0.5, 0.3, "4213");
    await type(0.5, 0.6, "3177");
    await type(0.3, 0.6, "4213");
    await type(0.3, 0.3, "3177");

    // The closed contour ends the chain.
    await expect(entry).toHaveCount(0);
    await expect
        .poll(() =>
            page.evaluate(() => {
                const raw = localStorage.getItem("stylefinder:draw-room-editor:v1");
                const parsed = raw ? JSON.parse(raw) : null;
                const segments: { start: { x: number }; end: { x: number } }[] =
                    parsed?.segments ?? parsed?.scene?.segments ?? [];
                const xs = segments.flatMap((wall) => [wall.start.x, wall.end.x]);
                return segments.length ? Math.max(...xs) - Math.min(...xs) : 0;
            }),
        )
        .toBe(4313);
});

test("a flat wider than ten metres, typed to the millimetre, takes a door and survives a reload", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Mouse and keyboard entry only");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });

    // Zoomed out, as a person would be for a whole flat.
    const centre = await getBoardScreenPoint(page, 8_000, 5_000);
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(300);

    const aim = async (x: number, y: number) => {
        const point = await getBoardScreenPoint(page, x, y);
        await page.mouse.move(point.x, point.y, { steps: 4 });
    };
    const type = async (x: number, y: number, length: string) => {
        await aim(x, y);
        await page.keyboard.type(length);
        await page.keyboard.press("Enter");
    };

    // An L: the corner is off the 50 mm lattice on both axes.
    await aim(1_000, 1_000);
    await page.mouse.down();
    await page.mouse.up();
    await type(3_000, 1_000, "15007");
    await type(16_107, 3_000, "4213");
    await type(13_000, 5_313, "6003");
    await type(10_104, 7_000, "2507");
    await type(5_000, 7_820, "9004");
    await type(1_000, 4_000, "6720");

    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await page.getByRole("button", { name: "Вместить" }).click();
    await expect(page.locator("[data-draw-room-wall-dimension='inner']")).toContainText(["15007"]);

    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-door-kind='room']").click();
    const wall = await page.locator("[data-draw-room-wall-union='true']").boundingBox();
    await page.mouse.click(wall!.x + wall!.width / 2, wall!.y + 2);
    await expect(page.locator("[data-draw-room-opening-kind='door']")).not.toHaveCount(0);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    await expect(page.locator("[data-draw-room-opening-kind='door']")).not.toHaveCount(0);
});

test("partition runs share their corner and meet a bearing wall at its face", async ({ page }) => {
    await page.addInitScript(() => {
        const wall = (
            id: string,
            x1: number,
            y1: number,
            x2: number,
            y2: number,
            loadBearing?: boolean,
        ) => ({ id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, loadBearing });
        localStorage.setItem(
            "stylefinder:draw-room-editor:v1",
            JSON.stringify({
                wallThickness: 100,
                segments: [
                    wall("top", 3000, 2000, 9000, 2000, false),
                    wall("right", 9000, 2000, 9000, 6000),
                    wall("bottom-r", 9000, 6000, 5000, 6000),
                    wall("bottom-l", 5000, 6000, 3000, 6000),
                    wall("left", 3000, 6000, 3000, 2000, false),
                    wall("first", 5000, 6000, 5000, 4800),
                    wall("second", 5000, 4800, 5000, 4000, false),
                    wall("third", 5000, 4000, 5000, 3000),
                    wall("turn", 5000, 3000, 6500, 3000),
                ],
                doors: [],
                windows: [],
            }),
        );
    });
    await page.goto("/planner/draw");
    const wallsOnPlan = page.locator("[data-draw-room-wall-type='non-bearing']");
    await expect(wallsOnPlan.first()).toBeVisible();
    const result = await wallsOnPlan.evaluateAll((elements) => {
        const walls = elements as SVGGeometryElement[];
        const light = (x: number, y: number) =>
            walls.some((wall) => wall.isPointInFill(new DOMPoint(x, y)));
        const seam = (x: number, y: number) =>
            walls.some((wall) => wall.isPointInStroke(new DOMPoint(x, y)));
        return {
            straightJoints: [4800, 4000].map((y) => light(5000, y) && !seam(5000, y)),
            insideCorner: light(4975, 2975) && !seam(5000, 3000),
            perimeterCorner: light(2975, 1975) && !seam(3000, 2000),
            bearingJunction: light(5000, 5925) && !light(5000, 5975),
        };
    });
    expect(result).toEqual({
        straightJoints: [true, true],
        insideCorner: true,
        perimeterCorner: true,
        bearingJunction: true,
    });
});

test("a wall carries its own parameters and a narrow door warns about furniture", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "The side card is covered once");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await page.evaluate(() => localStorage.removeItem("stylefinder:draw-room-editor:v1"));
    await page.reload({ waitUntil: "networkidle" });
    await drawMeasuredRectangle(page, { x: 3000, y: 2000 }, 6000, 4000);
    await openToolGroup(page, "walls");
    await page.locator("[data-draw-room-tool='wall']").click();
    await dragOnBoardWorld(page, { x: 6000, y: 2000 }, { x: 6000, y: 6000 });

    const saved = () =>
        page.evaluate(() =>
            JSON.parse(localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}"),
        );

    // An inner wall: nobody has said what it is, so it counts as a
    // partition and is drawn in the non-bearing style, not the hatch.
    const nonBearing = page.locator("[data-draw-room-wall-type='non-bearing']");
    await expect(nonBearing).toHaveCount(1);
    await page.locator("[data-draw-room-tool='select']").click();
    const inside = await getBoardScreenPoint(page, 6000, 3000);
    await page.mouse.click(inside.x, inside.y);
    const card = page.locator("[data-draw-room-wall-inspector='true']");
    await expect(card).toBeVisible();
    const wallType = card.getByRole("group", { name: "Тип стены" });
    await expect(wallType.getByRole("radio", { name: "Не знаю" })).toBeChecked();
    await expect(card).toContainText("Пока считаем ненесущей");

    // «Как определить?» opens the wall-material guide over the card. Delete
    // and Backspace pressed in it belong to the dialog: the selected wall
    // stays, and Escape gives the focus back to the link.
    const howToTell = card.getByRole("button", { name: "Как определить?" });
    await howToTell.click();
    const guide = page.getByRole("dialog", { name: "Как определить материал стены" });
    await expect(guide).toBeVisible();
    await expect(guide.locator("[data-tutorial-topic='wall-material']")).toBeVisible();
    await expect(page.locator("[data-draw-room-editor='true']")).toHaveAttribute(
        "data-draw-room-tutorial-topic",
        "wall-material",
    );
    await page.keyboard.press("Delete");
    await page.keyboard.press("Backspace");
    await expect(guide).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(guide).toBeHidden();
    await expect(howToTell).toBeFocused();
    await expect(page.locator("[data-draw-room-editor='true']")).not.toHaveAttribute(
        "data-draw-room-tutorial-topic",
        /.+/,
    );
    await expect(card).toBeVisible();
    await expect(nonBearing).toHaveCount(1);

    await wallType.getByRole("radio", { name: "Несущая", exact: true }).check();
    await expect(nonBearing).toHaveCount(0);
    await card.getByLabel("Толщина, мм").fill("150");
    await card.getByLabel("Толщина, мм").press("Enter");
    await expect
        .poll(
            async () =>
                (await saved()).segments.filter(
                    (wall: { loadBearing?: boolean; thickness?: number }) =>
                        wall.loadBearing && wall.thickness === 150,
                ).length,
        )
        .toBeGreaterThan(0);
    await expect((await saved()).wallThickness).toBe(100);

    // An outer wall marked as a partition takes the light style; «Не знаю»
    // clears the mark and the outer wall bears again.
    await page.getByRole("button", { name: "Снять выделение стены" }).click();
    const outer = await getBoardScreenPoint(page, 4500, 2000);
    await page.mouse.click(outer.x, outer.y);
    await expect(wallType.getByRole("radio", { name: "Не знаю" })).toBeChecked();
    await wallType.getByRole("radio", { name: "Ненесущая (перегородка)" }).check();
    await expect(nonBearing).toHaveCount(1);
    await expect
        .poll(
            async () =>
                (await saved()).segments.filter(
                    (wall: { loadBearing?: boolean }) => wall.loadBearing === false,
                ).length,
        )
        .toBeGreaterThan(0);
    await wallType.getByRole("radio", { name: "Не знаю" }).check();
    await expect(nonBearing).toHaveCount(0);
    await expect
        .poll(
            async () =>
                (await saved()).segments.filter(
                    (wall: { loadBearing?: boolean }) => wall.loadBearing === false,
                ).length,
        )
        .toBe(0);

    // A narrow opening is allowed, and warned about once.
    await page.getByRole("button", { name: "Снять выделение стены" }).click();
    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-door-kind='room']").click();
    const doorway = await getBoardScreenPoint(page, 6000, 5000);
    await page.mouse.click(doorway.x, doorway.y);
    const doorCard = page.locator("[data-draw-room-opening-inspector='door']");
    await expect(doorCard).toBeVisible();
    await doorCard
        .getByLabel(/Ширина/)
        .first()
        .fill("650");
    const warning = page.getByRole("dialog", { name: "Проём 700 мм или меньше" });
    await expect(warning).toContainText("только в разобранном виде");
    await warning.getByRole("button", { name: "Понятно" }).click();
    await expect(warning).toBeHidden();
});

/** The pieces on the plan as definition and place: tells one shown variant from another. */
const shownPlan = (page: Page) =>
    page.locator("[data-draw-furniture^='furniture-']").evaluateAll((nodes) =>
        nodes
            .map(
                (node) =>
                    `${node.getAttribute("data-definition-id")}@${node.getAttribute("transform")}`,
            )
            .sort()
            .join("|"),
    );

test("the StilFanya logo furnishes an unnamed room in three variants, saved as one undo step", async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== "desktop-chromium", "Solver flow runs once on desktop");
    await page.goto("/planner");
    await buildRectRoom(page, "3,6", "4,4");
    const pieces = page.locator("[data-draw-furniture^='furniture-']");
    await expect(furnishLogo(page)).toBeEnabled();

    const bar = await furnishWithOrdinaryFamily(page);
    const tabs = bar.getByRole("tab");
    await expect(tabs).toHaveCount(3);
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    for (const name of ["Выбрать", "Сгенерировать ещё", "Редактировать", "Отмена"])
        await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
    // A preview only: the pieces are on the plan, the saved plan has none.
    await expect(pieces).not.toHaveCount(0);
    expect((await savedPlan(page)).furniture ?? []).toEqual([]);

    // The arrow keys move between the tabs, and the plan shows the chosen one.
    const first = await shownPlan(page);
    await tabs.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(tabs.nth(1)).toBeFocused();
    await expect.poll(() => shownPlan(page)).not.toBe(first);

    // Esc leaves the plan as it was.
    await page.keyboard.press("Escape");
    await expect(bar).toBeHidden();
    await expect(pieces).toHaveCount(0);
    await expect(furnishLogo(page)).toBeFocused();

    // The answers are kept: the logo now goes straight to the variants.
    await furnishLogo(page).click();
    await expect(page.getByRole("dialog", { name: "Расскажите о семье" })).toBeHidden();
    await waitForVariants(page);

    // The toolbar's «Отменить», like Ctrl+Z, closes the variants: the plan
    // under them, the family's answers included, stays as it was.
    const answers = (await savedExtras(page)).brief;
    expect(answers).toBeTruthy();
    await historyButton(page, "Отменить").click();
    await expect(bar).toBeHidden();
    await expect(pieces).toHaveCount(0);
    await expect(page.locator("[data-draw-room-preview='true']")).toHaveCount(1);
    expect((await savedExtras(page)).brief).toEqual(answers);
    await furnishLogo(page).click();
    await expect(page.getByRole("dialog", { name: "Расскажите о семье" })).toBeHidden();
    await waitForVariants(page);
    await bar.getByRole("button", { name: "Выбрать", exact: true }).click();
    await expect(bar).toBeHidden();
    const placed = await pieces.count();
    expect(placed).toBeGreaterThan(2);
    await expect.poll(async () => (await savedPlan(page)).furniture?.length).toBe(placed);

    // The whole variant is one step: a single undo empties the room again.
    await page.getByRole("button", { name: "Отменить", exact: true }).click();
    await expect(pieces).toHaveCount(0);
    await expect.poll(async () => (await savedPlan(page)).furniture?.length ?? 0).toBe(0);
});

test("«Сгенерировать ещё» brings variants not shown before, and «Редактировать» opens the catalogue", async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== "desktop-chromium", "Solver flow runs once on desktop");
    await page.goto("/planner");
    await buildRectRoom(page, "3,6", "4,4");
    const bar = await furnishWithOrdinaryFamily(page);
    const tabs = bar.getByRole("tab");
    const plans = async () => {
        const shown: string[] = [];
        for (let index = 0; index < (await tabs.count()); index += 1) {
            await tabs.nth(index).click();
            await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
            shown.push(await shownPlan(page));
        }
        return shown;
    };
    const before = await plans();

    await bar.getByRole("button", { name: "Сгенерировать ещё", exact: true }).click();
    await expect(bar).toHaveAttribute("data-running", "false", { timeout: 60_000 });
    await expect(tabs.first()).toBeVisible();
    const after = await plans();
    expect(after.length).toBeGreaterThan(0);
    for (const plan of after) expect(before).not.toContain(plan);

    // «Редактировать» saves the variant on show and opens the catalogue on it.
    await bar.getByRole("button", { name: "Редактировать", exact: true }).click();
    await expect(bar).toBeHidden();
    const editor = page.locator("[aria-label='Мебель на чертеже']");
    await expect(editor).toBeVisible();
    await expect(editor.locator("[data-furniture-flyout]")).toBeVisible();
    await expect(editor.locator("[data-furniture-section][aria-expanded='true']")).toBeFocused();
    await expect(furnitureManual(page)).toHaveAttribute("aria-current", "step");
    await expect
        .poll(async () => (await savedPlan(page)).furniture?.length ?? 0)
        .toBeGreaterThan(0);
});

test("a pinned bed stays the room's only bed when the logo arranges the rest", async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== "desktop-chromium", "Solver flow runs once on desktop");
    await page.goto("/planner");
    await buildRectRoom(page, "3,6", "4,4");
    const bar = await furnishWithOrdinaryFamily(page);
    await bar.getByRole("button", { name: "Редактировать", exact: true }).click();
    await expect(bar).toBeHidden();

    // The person keeps the bed where it stands and asks for the rest again.
    const bed = page.locator("[data-definition-id='double-bed']");
    await expect(bed).toHaveCount(1);
    await bed.click();
    await page.getByRole("button", { name: "Закрепить", exact: true }).click();
    await expect(bed).toHaveAttribute("data-locked", "true");
    const spot = await bed.getAttribute("transform");

    await furnishLogo(page).click();
    await waitForVariants(page);
    const tabs = bar.getByRole("tab");
    for (let index = 0; index < (await tabs.count()); index += 1) {
        await tabs.nth(index).click();
        await expect(bed).toHaveCount(1);
        await expect(bed).toHaveAttribute("data-locked", "true");
        await expect(bed).toHaveAttribute("transform", spot ?? "");
    }
    await bar.getByRole("button", { name: "Выбрать", exact: true }).click();
    await expect(bar).toBeHidden();
    await expect
        .poll(async () =>
            ((await savedPlan(page)).furniture ?? [])
                .filter((piece) => piece.definitionId.endsWith("-bed"))
                .map((piece) => piece.locked),
        )
        .toEqual([true]);
});

test("one adult in an unnamed 3,6 × 4,4 m room gets a bed, and «Не всё поместилось» lets them give a piece up", async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== "desktop-chromium", "Solver flow runs once on desktop");
    await page.goto("/planner");
    await buildRectRoom(page, "3,6", "4,4");
    await furnishLogo(page).click();
    const brief = page.getByRole("dialog", { name: "Расскажите о семье" });
    await brief
        .getByRole("group", { name: /взрослых спит/ })
        .getByRole("radio", { name: "1", exact: true })
        .check();
    await brief
        .getByRole("group", { name: /Телевизор/ })
        .getByRole("radio", { name: /до 50/ })
        .check();
    await brief
        .getByRole("group", { name: /Письменные столы/ })
        .getByRole("radio", { name: "1", exact: true })
        .check();
    await brief.getByRole("checkbox", { name: /Нужен туалетный столик/ }).check();
    await brief.getByRole("button", { name: "Сохранить и обставить" }).click();

    // Not «Ни одну комнату не удалось обставить»: the room is the bedroom, with the TV.
    const shortfall = page.getByRole("dialog", { name: "Не всё поместилось" });
    await expect(shortfall).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-definition-id='double-bed']")).toHaveCount(1);
    await expect(page.locator("[data-definition-id='tv']")).toHaveCount(1);
    await expect(page.locator("[data-draw-room-notice='true']")).not.toContainText(
        "Ни одну комнату",
    );
    await expect(shortfall).toContainText("Помещение 1");
    const giveUp = shortfall.getByRole("group", { name: "Чем пренебречь" });
    // The bed is what the room is for: it is never offered.
    await expect(giveUp.getByRole("checkbox", { name: /Кровать/ })).toHaveCount(0);
    const recount = shortfall.getByRole("button", { name: "Пересчитать без отмеченного" });
    await expect(recount).toBeDisabled();
    await giveUp.getByRole("checkbox", { name: /Туалетный столик/ }).check();
    await recount.click();

    const bar = page.locator("[data-furnish-variants='true']");
    await expect(bar).toHaveAttribute("data-running", "false", { timeout: 60_000 });
    await waitForVariants(page);
    await expect(page.locator("[data-definition-id='dressing-table']")).toHaveCount(0);
    await expect(page.locator("[data-definition-id='double-bed']")).toHaveCount(1);
});

test("the family brief is asked once, saved with the plan and shapes the furniture", async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== "desktop-chromium", "Solver flow runs once on desktop");
    await page.goto("/planner");
    await buildRectRoom(page);
    await page.locator("[data-draw-room-step='rooms']").click();
    await page.locator("[data-draw-room-region-item] select").first().selectOption("bedroom");

    await furnishLogo(page).click();
    const brief = page.getByRole("dialog", { name: "Расскажите о семье" });
    await brief
        .getByRole("group", { name: /детей от 3 лет/i })
        .getByRole("radio", { name: "1", exact: true })
        .check();
    await brief
        .getByRole("group", { name: /Прикроватные тумбочки/ })
        .getByRole("radio", { name: "Не нужны" })
        .check();
    await brief
        .getByRole("group", { name: /пар обуви/ })
        .getByRole("radio", { name: "Больше 30" })
        .check();
    // «Больше мест хранения» goes to the top of the ranking.
    await brief.getByRole("button", { name: "Выше: Больше мест хранения" }).click();
    await expect(brief.locator("[data-brief-priority]").first()).toHaveAttribute(
        "data-brief-priority",
        "storage",
    );
    await brief.getByRole("button", { name: "Сохранить и обставить" }).click();
    await expect(brief).toBeHidden();

    const bar = await waitForVariants(page);
    // One bedroom for two adults: the child is named, not dropped.
    await expect(bar).toContainText("1 ребёнку");
    await expect(page.locator("[data-definition-id='double-bed']")).toHaveCount(1);
    await expect(page.locator("[data-definition-id='bedside-table']")).toHaveCount(0);
    const summary = bar.locator("[data-furnish-brief-summary]");
    await expect(summary).toContainText("2 взрослых, 1 ребёнок");
    await expect(summary).toContainText("шкафы по вещам");
    await bar.getByRole("button", { name: "Выбрать", exact: true }).click();
    await expect(bar).toBeHidden();

    // The answers are part of the saved plan: after a reload the logo asks nothing.
    await page.reload();
    await furnishLogo(page).click();
    await waitForVariants(page);
    await expect(page.getByRole("dialog", { name: "Расскажите о семье" })).toBeHidden();
    await expect(bar.locator("[data-furnish-brief-summary]")).toContainText(
        "2 взрослых, 1 ребёнок",
    );
});

test("the test page's answers wait for a room, then furnish it in the planner", async ({
    page,
}, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== "desktop-chromium", "Solver flow runs once on desktop");
    // No room yet: the planner keeps the answers and says what to do.
    await page.goto("/questionnaire");
    await page
        .getByRole("group", { name: /детей от 3 лет/i })
        .getByRole("radio", { name: "1", exact: true })
        .check();
    await page.getByRole("button", { name: "Расставить мебель" }).click();
    await expect(page).toHaveURL(/\/planner(\?|$)/);
    await expect(page).not.toHaveURL(/step=furnish/);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Нарисуйте комнату — затем нажмите логотип Стильфаня",
    );
    await expect.poll(async () => (await savedExtras(page)).brief?.children).toBe(1);

    // The room drawn from the template keeps those answers: the logo asks nothing.
    await buildRectRoom(page, "3,6", "4,4");
    await expect.poll(async () => (await savedExtras(page)).brief?.children).toBe(1);
    await furnishLogo(page).click();
    await expect(page.getByRole("dialog", { name: "Расскажите о семье" })).toBeHidden();
    const kept = await waitForVariants(page);
    await expect(kept.locator("[data-furnish-brief-summary]")).toContainText("1 ребёнок");
    await kept.getByRole("button", { name: "Отмена", exact: true }).click();
    await expect(kept).toBeHidden();

    // With a room the planner opens straight on the variants.
    await page.goto("/questionnaire");
    await page
        .getByRole("group", { name: /взрослых спит/ })
        .getByRole("radio", { name: "1", exact: true })
        .check();
    await page.getByRole("button", { name: "Расставить мебель" }).click();
    await expect(page).toHaveURL(/\/planner(\?|$)/);
    const bar = await waitForVariants(page);
    await expect(bar.getByRole("tab")).not.toHaveCount(0);
    await expect(bar.locator("[data-furnish-brief-summary]")).toContainText("1 взрослый");
    await expect(page).not.toHaveURL(/step=furnish/);

    // Taken once: a reload does not furnish again.
    await page.reload();
    await expect(page.locator("[data-draw-room-board='true']")).toBeVisible();
    await expect(bar).toHaveCount(0);
});

/** The saved plan, as the planner writes it after every change. */
const savedPlan = (page: Page) =>
    page.evaluate(
        () =>
            JSON.parse(localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}") as {
                segments: { start: { x: number; y: number }; end: { x: number; y: number } }[];
                doors: { width: number; offset: number }[];
                furniture?: {
                    x: number;
                    rotation: number;
                    definitionId: string;
                    locked?: boolean;
                }[];
            },
    );

/** The toolbar's «Отменить» and «Вернуть». */
const historyButton = (page: Page, name: "Отменить" | "Вернуть") =>
    page.locator("[aria-label='Действия чертежа']").getByRole("button", { name, exact: true });

/** Opens the starter door's card from the keyboard. */
const openStarterDoorCard = async (page: Page) => {
    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-opening='door']").first().focus();
    await page.keyboard.press("Enter");
    const card = page.locator("[data-draw-room-opening-inspector='door']");
    await expect(card).toBeVisible();
    return card;
};

/** A double bed in the middle of the room, placed on the furniture step. */
const placeBedInRoom = async (page: Page) => {
    await openFurnitureEditor(page);
    await chooseFurniture(page, "double-bed");
    const room = await page.locator("[data-draw-room-preview='true']").boundingBox();
    if (!room) throw new Error("The room is not drawn");
    await page.mouse.move(room.x + room.width / 2, room.y + room.height / 2);
    await page.mouse.click(room.x + room.width / 2, room.y + room.height / 2);
    const pieces = page.locator("[data-draw-furniture^='furniture-']");
    await expect(pieces).toHaveCount(1);
    return { room, pieces };
};

test("Ctrl+Z in the door card undoes the plan, and a typed 1200 comes back in one step", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Keyboard undo is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const card = await openStarterDoorCard(page);
    const door = page.locator("[data-draw-room-opening='door']").first();
    const width = card.getByLabel("Ширина, мм");
    await expect(width).toHaveValue("900");

    // 1, 12 and 120 are narrower than any door: they wait on screen
    // instead of springing back to 900 under the fingers.
    await width.click();
    await width.press("ControlOrMeta+a");
    await width.pressSequentially("1200", { delay: 50 });
    await expect(width).toHaveValue("1200");
    await expect(door).toHaveAttribute("data-door-width-mm", "1200");

    // The focus stays in the field; Ctrl+Z is the plan's, and one is enough.
    await expect(width).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(door).toHaveAttribute("data-door-width-mm", "900");
    await expect(width).toHaveValue("900");
    await expect(width).toBeFocused();
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Последнее действие отменено",
    );
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(door).toHaveAttribute("data-door-width-mm", "1200");
    await expect(width).toHaveValue("1200");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(width).toHaveValue("900");

    // A beginning the plan never took goes first, as text undo would.
    await width.press("ControlOrMeta+a");
    await width.pressSequentially("1", { delay: 50 });
    await expect(width).toHaveValue("1");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(width).toHaveValue("900");
    await expect(door).toHaveAttribute("data-door-width-mm", "900");

    // Spinner steps in a row are one step as well.
    for (let step = 0; step < 4; step += 1) await width.press("ArrowUp");
    await expect(door).toHaveAttribute("data-door-width-mm", "940");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(door).toHaveAttribute("data-door-width-mm", "900");
    await expect(width).toHaveValue("900");
});

test("undo reaches the plan on the openings, rooms and furniture steps", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Keyboard undo is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");

    // Openings: a typed offset commits clamped values on the way; one Ctrl+Z.
    const card = await openStarterDoorCard(page);
    const offset = card.getByLabel("От начала стены, мм");
    const startOffset = (await savedPlan(page)).doors[0].offset;
    await offset.click();
    await offset.press("ControlOrMeta+a");
    await offset.pressSequentially("1500", { delay: 50 });
    await expect.poll(async () => (await savedPlan(page)).doors[0].offset).toBe(1500);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await savedPlan(page)).doors[0].offset).toBe(startOffset);
    await expect(offset).toHaveValue(String(startOffset));
    await card.getByRole("button", { name: "Закрыть параметры проёма" }).click();

    // Rooms: a typed name is one step, and the field shows the old name again.
    await page.locator("[data-draw-room-step='rooms']").click();
    const item = page.locator("[data-draw-room-region-item]").first();
    const name = item.locator("input");
    await expect(name).toHaveValue("Помещение 1");
    await name.click();
    await name.press("ControlOrMeta+a");
    await name.pressSequentially("Спальня родителей", { delay: 20 });
    // The space between the words stays while typing.
    await expect(name).toHaveValue("Спальня родителей");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(name).toHaveValue("Помещение 1");
    await expect(name).toBeFocused();
    const kind = item.locator("select");
    await kind.selectOption("bedroom");
    await expect(kind).toHaveValue("bedroom");
    await kind.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(kind).toHaveValue("");

    // Furniture: arrow nudges in a row are one step.
    const { room, pieces } = await placeBedInRoom(page);
    const placedX = (await savedPlan(page)).furniture?.[0].x ?? 0;
    for (let step = 0; step < 5; step += 1) await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await savedPlan(page)).furniture?.[0].x).toBe(placedX + 50);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await savedPlan(page)).furniture?.[0].x).toBe(placedX);
    await expect(pieces).toHaveCount(1);

    // A piece held for placing goes back first; only the next Ctrl+Z undoes.
    await chooseFurniture(page, "armchair");
    const ghost = page.locator("[data-draw-furniture='preview']");
    await page.mouse.move(room.x + room.width * 0.25, room.y + room.height * 0.3);
    await expect(ghost).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await page.mouse.move(room.x + room.width * 0.3, room.y + room.height * 0.3);
    await expect(ghost).toHaveCount(0);
    await expect(pieces).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(pieces).toHaveCount(0);
});

test("keys pressed in a dialog never edit the plan behind it", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Keyboard isolation is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const card = await openStarterDoorCard(page);
    const door = page.locator("[data-draw-room-opening='door']");
    await card.getByLabel("Ширина, мм").fill("650");
    const warning = page.getByRole("dialog", { name: "Проём 700 мм или меньше" });
    await expect(warning).toBeVisible();
    // The door stays selected behind the warning: Delete would remove it.
    for (const key of ["Delete", "Backspace", "ControlOrMeta+z"]) await page.keyboard.press(key);
    await expect(warning).toBeVisible();
    await expect(door).toHaveCount(1);
    await expect(door).toHaveAttribute("data-door-width-mm", "650");
    await warning.getByRole("button", { name: "Понятно" }).click();
    await expect(warning).toBeHidden();
    await expect(door).toHaveCount(1);
    await expect(card).toBeVisible();

    // A chosen piece of furniture is just as safe under the family brief.
    const { pieces } = await placeBedInRoom(page);
    await expect(page.locator("[data-draw-furniture][data-selected='true']")).toHaveCount(1);
    const before = (await savedPlan(page)).furniture;
    await furnishLogo(page).click();
    const brief = page.getByRole("dialog", { name: "Расскажите о семье" });
    await expect(brief).toBeVisible();
    for (const key of ["Delete", "Backspace", "r", "e", "ArrowRight", "ControlOrMeta+z"])
        await page.keyboard.press(key);
    await expect(brief).toBeVisible();
    await expect(pieces).toHaveCount(1);
    expect((await savedPlan(page)).furniture).toEqual(before);
    await brief.getByRole("button", { name: "Отмена" }).click();
    await expect(brief).toBeHidden();
    await expect(pieces).toHaveCount(1);
});

test("a piece clicked after a search takes Delete and Ctrl+Z, and «Отменить» puts a held piece back first", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Keyboard undo is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { room, pieces } = await placeBedInRoom(page);

    // Pressing a piece starts a drag and keeps the browser from moving the
    // focus; the search box typed into before must still let go of the keys.
    const search = page.getByLabel("Поиск мебели");
    await search.fill("кровать");
    await search.fill("");
    await expect(search).toBeFocused();
    await pieces.first().click();
    await expect(search).not.toBeFocused();
    await page.keyboard.press("Delete");
    await expect(pieces).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(pieces).toHaveCount(1);

    // The toolbar button, like Ctrl+Z, puts a piece held for placing back
    // first; only the next press undoes the plan.
    await chooseFurniture(page, "armchair");
    const ghost = page.locator("[data-draw-furniture='preview']");
    await page.mouse.move(room.x + room.width * 0.25, room.y + room.height * 0.3);
    await expect(ghost).toHaveCount(1);
    await historyButton(page, "Отменить").click();
    await page.mouse.move(room.x + room.width * 0.3, room.y + room.height * 0.3);
    await expect(ghost).toHaveCount(0);
    await expect(pieces).toHaveCount(1);
    await historyButton(page, "Отменить").click();
    await expect(pieces).toHaveCount(0);
});

test("«Отменить» ends a wall being drawn, and Space presses a history button reached with Tab", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Keyboard undo is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const segments = async () => (await savedPlan(page)).segments.length;
    const before = await segments();
    const ys = (await savedPlan(page)).segments.flatMap((wall) => [wall.start.y, wall.end.y]);
    const xs = (await savedPlan(page)).segments.flatMap((wall) => [wall.start.x, wall.end.x]);
    // A free wall below the room, drawn click by click: the chain then
    // goes on from the end of the wall it just drew.
    const y = Math.max(...ys) + 1000;
    await page.locator("[data-draw-room-step='walls']").click();
    await page.locator("[data-draw-room-tool='wall']").click();
    const start = await getBoardScreenPoint(page, Math.min(...xs), y);
    const end = await getBoardScreenPoint(page, Math.min(...xs) + 2000, y);
    await page.mouse.click(start.x, start.y);
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.click(end.x, end.y);
    await expect.poll(segments).toBe(before + 1);
    await expect(page.locator("[data-draw-room-wall-live-preview]")).toHaveCount(1);

    // Undoing that wall leaves nothing to continue from: the chain ends.
    await historyButton(page, "Отменить").click();
    await expect.poll(segments).toBe(before);
    const further = await getBoardScreenPoint(page, Math.min(...xs) + 2000, y + 1500);
    await page.mouse.move(further.x, further.y, { steps: 6 });
    await expect(page.locator("[data-draw-room-wall-live-preview]")).toHaveCount(0);

    // A keyboard reaches «Вернуть» with Tab and presses it with Space; the
    // board does not switch to panning.
    await historyButton(page, "Отменить").focus();
    await page.keyboard.press("Tab");
    await expect(historyButton(page, "Вернуть")).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(segments).toBe(before + 1);
    await expect(page.locator("[data-draw-room-notice='true']")).not.toContainText(
        "Режим перемещения",
    );
});

test("a phone has one 44 px «Отменить» and «Вернуть» on every step", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "The phone header is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const preview = page.locator("[data-draw-room-preview='true']");
    // Only what a finger can reach counts: hidden buttons are not in the roles.
    const undo = page.getByRole("button", { name: "Отменить", exact: true });
    const redo = page.getByRole("button", { name: "Вернуть", exact: true });
    const expectTouchTargets = async () => {
        await expect(undo).toHaveCount(1);
        await expect(redo).toHaveCount(1);
        for (const button of [undo, redo]) {
            await expect(button).toBeInViewport({ ratio: 1 });
            const box = await button.boundingBox();
            expect(box?.width).toBeGreaterThanOrEqual(44);
            expect(box?.height).toBeGreaterThanOrEqual(44);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            await page.evaluate(() => window.innerWidth),
        );
    };

    // On the wall steps «Отменить» sits in the tool dock by the thumb, and the
    // header keeps only «Вернуть».
    await page.locator("[data-draw-room-step='walls']").click();
    await expect(page.locator("[data-draw-room-tool='wall']")).toBeAttached();
    await expectTouchTargets();
    await expect(page.getByLabel("Инструменты чертежа", { exact: true }).locator(undo)).toHaveCount(
        1,
    );
    await expect(historyButton(page, "Отменить")).toBeHidden();
    // Phones have no Ctrl+Z: the buttons are the way back and forth.
    await undo.tap();
    await expect(preview).toHaveCount(0);
    await redo.tap();
    await expect(preview).toHaveCount(1);

    // Without the dock the header's own «Отменить» comes back.
    await page.locator("[data-draw-room-step='rooms']").click();
    await expect(page.getByLabel("Инструменты чертежа", { exact: true })).toHaveCount(0);
    await expectTouchTargets();
    await expect(historyButton(page, "Отменить")).toBeVisible();
    await historyButton(page, "Отменить").tap();
    await expect(preview).toHaveCount(0);
    await historyButton(page, "Вернуть").tap();
    await expect(preview).toHaveCount(1);
});

/** The room's clear faces, from a saved rectangle's wall centre lines. */
const innerFaces = async (page: Page) => {
    const plan = await savedPlan(page);
    const xs = plan.segments.flatMap((wall) => [wall.start.x, wall.end.x]);
    const ys = plan.segments.flatMap((wall) => [wall.start.y, wall.end.y]);
    // The drawing's 100 mm walls: each clear face is 50 mm in from the centre line.
    return {
        left: Math.min(...xs) + 50,
        right: Math.max(...xs) - 50,
        top: Math.min(...ys) + 50,
        bottom: Math.max(...ys) - 50,
    };
};

type SavedExtras = {
    radiators?: { id: string; offset: number; width: number }[];
    windows?: { id: string; offset: number; width: number }[];
    furniture?: { id: string; x: number; y: number; width: number; depth: number }[];
    /** The family test as the plan keeps it. */
    brief?: { adults?: number; children?: number };
};
const savedExtras = (page: Page) =>
    page.evaluate(
        () =>
            JSON.parse(
                localStorage.getItem("stylefinder:draw-room-editor:v1") ?? "{}",
            ) as SavedExtras,
    );

/** Drags a selection frame between two plan points with the left button. */
const frameOnBoard = async (
    page: Page,
    from: { x: number; y: number },
    to: { x: number; y: number },
) => {
    const start = await getBoardScreenPoint(page, from.x, from.y);
    const end = await getBoardScreenPoint(page, to.x, to.y);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 10 });
    await page.mouse.up();
};

/** Two armchairs side by side in the middle of a 5 × 4 m room, on the furniture step. */
const placeTwoArmchairs = async (page: Page) => {
    const { left, top } = await innerFaces(page);
    await openFurnitureEditor(page);
    for (const x of [left + 2000, left + 3400]) {
        await chooseFurniture(page, "armchair");
        const point = await getBoardScreenPoint(page, x, top + 1800);
        await page.mouse.move(point.x, point.y, { steps: 4 });
        await page.mouse.click(point.x, point.y);
        await page.keyboard.press("Escape");
    }
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(2);
};

test("«Привязки» centre a door on its wall and stay switched off after a reload", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Pointer magnets are covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, bottom } = await innerFaces(page);
    const snap = page.getByRole("button", { name: "Привязки", exact: true });
    await expect(snap).toHaveAttribute("aria-pressed", "true");

    // A 900 mm door aimed 40 mm off the 5 m wall's middle is pulled onto it.
    await page.locator("[data-draw-room-door-kind='room']").click();
    const aim = await getBoardScreenPoint(page, left + 2500 + 40, bottom);
    await page.mouse.move(aim.x, aim.y, { steps: 3 });
    const ghost = page.locator("[data-draw-room-opening-preview='door']");
    await expect(ghost).toHaveAttribute("data-draw-room-opening-offset", "2050");
    await expect(page.locator("[data-draw-room-opening-snap='centre']")).toHaveCount(1);

    // The starter door (500–1400 mm on this wall) is a neighbour too: aimed
    // 60 mm past its edge plus the 50 mm gap, the new door keeps that gap.
    const nearNeighbour = await getBoardScreenPoint(page, left + 1450 + 60 + 450, bottom);
    await page.mouse.move(nearNeighbour.x, nearNeighbour.y, { steps: 3 });
    await expect(ghost).toHaveAttribute("data-draw-room-opening-offset", "1450");
    await expect(page.locator("[data-draw-room-opening-snap='neighbour']")).toHaveCount(1);
    await page.mouse.move(aim.x, aim.y, { steps: 3 });
    await expect(ghost).toHaveAttribute("data-draw-room-opening-offset", "2050");

    // Switched off, the same aim keeps to the plain 10 mm grid, with no guide.
    await snap.click();
    await expect(snap).toHaveAttribute("aria-pressed", "false");
    await page.mouse.move(aim.x, aim.y + 1);
    await expect(page.locator("[data-draw-room-opening-snap]")).toHaveCount(0);
    const loose = Number(await ghost.getAttribute("data-draw-room-opening-offset"));
    expect(loose).not.toBe(2050);
    expect(loose % 10).toBe(0);
    expect(Math.abs(loose - 2090)).toBeLessThanOrEqual(10);
    await page.mouse.click(aim.x, aim.y);
    await expect
        .poll(async () => (await savedPlan(page)).doors.map((door) => door.offset))
        .toContain(loose);

    // A browser preference, kept apart from the plan and its undo.
    expect(await page.evaluate(() => localStorage.getItem("stylefinder:snap-enabled"))).toBe("off");
    await page.reload();
    await expect(page.getByRole("button", { name: "Привязки", exact: true })).toHaveAttribute(
        "aria-pressed",
        "false",
    );
    await page.getByText("Вид", { exact: true }).click();
    const viewSnap = page.locator("[data-view-snap]");
    await expect(viewSnap).not.toBeChecked();
    await viewSnap.check();
    await expect(page.getByRole("button", { name: "Привязки", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
    );
});

test("a frame takes two pieces and a radiator; Delete removes them in one step, Ctrl+Z brings them back", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Frame selection is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, right, top, bottom } = await innerFaces(page);
    // A radiator by the bottom wall, clear of the door at its left end. The
    // template's window came with the other one, outside the frame below.
    await page.locator("[data-draw-room-tool='radiator']").click();
    const radiatorAt = await getBoardScreenPoint(page, left + 3500, bottom);
    await page.mouse.click(radiatorAt.x, radiatorAt.y);
    await expect.poll(async () => (await savedExtras(page)).radiators?.length ?? 0).toBe(2);
    await placeTwoArmchairs(page);

    // From inside the room down past the bottom wall: both chairs and the
    // radiator lie wholly inside; the walls and the door do not.
    await frameOnBoard(page, { x: left + 1300, y: top + 900 }, { x: right - 100, y: bottom + 900 });
    const bar = page.locator("[data-plan-selection-bar='true']");
    await expect(bar).toContainText("Выбрано: 3");
    await expect(page.locator("[data-plan-selected^='furniture:']")).toHaveCount(2);
    await expect(page.locator("[data-plan-selected^='radiator:']")).toHaveCount(1);
    // The drag drew a frame, not a page text selection across the dimension numbers.
    expect(await page.evaluate(() => String(window.getSelection() ?? ""))).toBe("");

    await page.keyboard.press("Delete");
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(0);
    // The window's radiator was not framed and stays.
    await expect.poll(async () => (await savedExtras(page)).radiators?.length ?? 0).toBe(1);
    await expect(bar).toHaveCount(0);
    expect((await savedPlan(page)).doors).toHaveLength(1);

    // One step: a single undo puts all three back.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(2);
    await expect.poll(async () => (await savedExtras(page)).radiators?.length ?? 0).toBe(2);

    // Esc while the frame is still being dragged drops it, on the furniture
    // step as on the others: the release then chooses nothing.
    const marquee = page.locator("[data-draw-room-marquee='true']");
    const dragFrom = await getBoardScreenPoint(page, left + 1300, top + 900);
    const dragTo = await getBoardScreenPoint(page, right - 100, bottom + 900);
    await page.mouse.move(dragFrom.x, dragFrom.y);
    await page.mouse.down();
    await page.mouse.move(dragTo.x, dragTo.y, { steps: 10 });
    await expect(marquee).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(marquee).toHaveCount(0);
    await page.mouse.up();
    await expect(bar).toHaveCount(0);

    // A chosen piece stays chosen under a Shift frame, which adds the other
    // chair to it.
    const leftChair = await getBoardScreenPoint(page, left + 2000, top + 1800);
    await page.mouse.click(leftChair.x, leftChair.y);
    await expect(page.locator("[data-draw-furniture][data-selected='true']")).toHaveCount(1);
    await page.keyboard.down("Shift");
    await frameOnBoard(page, { x: left + 2750, y: top + 1100 }, { x: left + 4300, y: top + 2500 });
    await page.keyboard.up("Shift");
    await expect(bar).toContainText("Выбрано: 2");
    await expect(page.locator("[data-plan-selected^='furniture:']")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);

    // The bar's «Удалить» pressed from the keyboard: the bar goes, the focus
    // stays on the plan rather than falling back to the page.
    await frameOnBoard(page, { x: left + 1300, y: top + 900 }, { x: right - 100, y: bottom + 900 });
    await expect(bar).toContainText("Выбрано: 3");
    await bar.getByRole("button", { name: "Удалить", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(0);
    await expect(page.locator("[data-draw-room-board='true']")).toBeFocused();
});

test("the room template's window brings its radiator, and a deleted wall takes both along", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Template radiators are covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, top } = await innerFaces(page);
    const window = page.locator("[data-draw-room-opening='window']");
    const radiator = page.locator("[data-draw-room-radiator]");
    const notice = page.locator("[data-draw-room-notice='true']");
    // The 1,8 m window at 1600–3400 mm of the 5 m wall gets the 850 × 80 mm
    // radiator centred under it, on the drawing's 10 mm step, as a window
    // put with «Окно» does.
    await expect(notice).toContainText("под окном — радиатор");
    await expect(radiator).toHaveCount(1);
    expect((await savedExtras(page)).radiators).toEqual([
        expect.objectContaining({ wall: "top", offset: 2080, width: 850, depth: 80 }),
    ]);
    await window.focus();
    await page.keyboard.press("Enter");
    const card = page.locator("[data-draw-room-opening-inspector='window']");
    await expect(card.locator("[data-draw-room-window-radiator]")).toContainText("850 × 80 мм");

    // Without the top wall the window goes, and its radiator with it, also
    // from the saved plan: left there, it came back alone once a room was
    // closed on that wall again.
    const topWall = await getBoardScreenPoint(page, left + 600, top - 50);
    await page.mouse.click(topWall.x, topWall.y);
    await page
        .locator("[data-draw-room-wall-inspector='true']")
        .getByRole("button", { name: "Удалить стену" })
        .click();
    await expect(window).toHaveCount(0);
    await expect(notice).toContainText("проёмами: 1 и радиаторами: 1");
    await expect.poll(async () => (await savedExtras(page)).radiators ?? []).toEqual([]);
    await historyButton(page, "Отменить").click();
    await expect(window).toHaveCount(1);
    await expect(radiator).toHaveCount(1);
});

test("the radiator tool puts a radiator under the template's window, with or without «Привязки»", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Radiator placement is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, top } = await innerFaces(page);
    const window = page.locator("[data-draw-room-opening='window']");
    const radiator = page.locator("[data-draw-room-radiator]");
    const card = page.locator("[data-draw-room-opening-inspector='window']");
    const radiatorCard = page.locator("[data-draw-room-radiator-inspector='true']");
    const removeWindowRadiator = async () => {
        await window.focus();
        await page.keyboard.press("Enter");
        // From the keyboard: the radiator's card takes the window card's
        // place and the focus with it, instead of leaving it on the page.
        await card.getByRole("button", { name: "Изменить радиатор" }).focus();
        await page.keyboard.press("Enter");
        await expect(card).toHaveCount(0);
        await expect(radiatorCard).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
            radiatorCard.getByRole("button", { name: "Снять выделение радиатора" }),
        ).toBeFocused();
        await radiatorCard.getByRole("button", { name: "Удалить радиатор" }).click();
        await expect(radiator).toHaveCount(0);
    };
    // Aimed at the middle of the window (1600–3400 mm on the top wall).
    const underWindow = await getBoardScreenPoint(page, left + 2500, top - 50);

    // «Привязки» off: the radiator stands where it is clicked, which here is
    // wholly under the window. The template's window names only its wall,
    // the radiator the room's segment of it; both are the top wall.
    await removeWindowRadiator();
    const snap = page.getByRole("button", { name: "Привязки", exact: true });
    await snap.click();
    await expect(snap).toHaveAttribute("aria-pressed", "false");
    await page.locator("[data-draw-room-tool='radiator']").click();
    await page.mouse.click(underWindow.x, underWindow.y);
    await expect(radiator).toHaveCount(1);
    const [loose] = (await savedExtras(page)).radiators ?? [];
    expect(loose).toMatchObject({ segmentId: "rect-top", width: 850 });
    expect(loose.offset).toBeGreaterThanOrEqual(1600);
    expect(loose.offset + loose.width).toBeLessThanOrEqual(3400);
    await radiatorCard.getByRole("button", { name: "Удалить радиатор" }).click();
    await expect(radiator).toHaveCount(0);

    // «Привязки» on, under a window narrower than the 850 mm panel: the
    // radiator takes the window's width instead of sticking out past it.
    await snap.click();
    await expect(snap).toHaveAttribute("aria-pressed", "true");
    await window.focus();
    await page.keyboard.press("Enter");
    await card.getByLabel("Ширина, мм").fill("700");
    await expect.poll(async () => (await savedExtras(page)).windows?.[0]?.width).toBe(700);
    const narrowed = (await savedExtras(page)).windows![0];
    await page.locator("[data-draw-room-tool='radiator']").click();
    const nearWindow = await getBoardScreenPoint(
        page,
        left + narrowed.offset + narrowed.width / 2 + 120,
        top - 50,
    );
    await page.mouse.click(nearWindow.x, nearWindow.y);
    await expect(radiator).toHaveCount(1);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Радиатор 700 × 80 мм добавлен по центру под окном",
    );
    expect((await savedExtras(page)).radiators).toEqual([
        expect.objectContaining({ offset: narrowed.offset, width: 700 }),
    ]);
});

test("a saved radiator under its window shows when the two name different walls of the room", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Saved radiators are covered once");
    // Two rectangles drawn apart and joined into one room: the window keeps
    // the wall of the building it was put in, a radiator added afterwards
    // names the joined room's first wall. Both stand in this one room.
    const scene = {
        wallThickness: 100,
        segments: [
            { id: "wall-1", start: { x: 3000, y: 2000 }, end: { x: 8100, y: 2000 } },
            { id: "wall-2", start: { x: 8100, y: 2000 }, end: { x: 8100, y: 6100 } },
            { id: "wall-3", start: { x: 8100, y: 6100 }, end: { x: 3000, y: 6100 } },
            { id: "wall-4", start: { x: 3000, y: 6100 }, end: { x: 3000, y: 2000 } },
        ],
        doors: [],
        windows: [
            {
                id: "window-1",
                drawingHostId: "wall-3",
                wall: "top",
                segmentId: "rect-top",
                offset: 1600,
                width: 1800,
            },
        ],
        radiators: [
            {
                id: "radiator-1",
                drawingHostId: "wall-1",
                wall: "top",
                segmentId: "rect-top",
                offset: 2080,
                width: 850,
                depth: 80,
                clearanceDepth: 300,
            },
        ],
    };
    await page.addInitScript((serialized) => {
        try {
            localStorage.setItem("stylefinder:draw-room-editor:v1", serialized);
        } catch {
            // about:blank before the first navigation has no storage.
        }
    }, JSON.stringify(scene));
    await page.goto("/planner/draw", { waitUntil: "networkidle" });
    await expect(page.locator("[data-draw-room-preview='true']")).toBeVisible();
    const radiator = page.locator("[data-draw-room-radiator]");
    await expect(radiator).toHaveCount(1);

    await page.locator("[data-draw-room-step='openings']").click();
    await page.locator("[data-draw-room-opening='window']").focus();
    await page.keyboard.press("Enter");
    const card = page.locator("[data-draw-room-opening-inspector='window']");
    await expect(card.locator("[data-draw-room-window-radiator]")).toContainText("850 × 80 мм");
    // It is the window's radiator: it keeps under the window as it slides.
    await card.getByLabel("От начала стены, мм").fill("1000");
    await expect.poll(async () => (await savedExtras(page)).radiators?.[0]?.offset).toBe(1480);
    await expect(radiator).toHaveCount(1);
});

test("a framed piece is copied and pasted, and two pieces are cut and pasted back", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Clipboard keys are covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, top } = await innerFaces(page);
    await placeTwoArmchairs(page);
    const pieces = page.locator("[data-draw-furniture^='furniture-']");

    // Copy: one chair in a frame, Ctrl+C, Ctrl+V, a click places the copy.
    await frameOnBoard(page, { x: left + 1300, y: top + 1100 }, { x: left + 2700, y: top + 2500 });
    await expect(page.locator("[data-plan-selection-bar='true']")).toContainText("Выбрано: 1");
    await page.keyboard.press("ControlOrMeta+c");
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText("Скопировано");
    await page.keyboard.press("ControlOrMeta+v");
    // Up by the top wall, clear of the window's radiator and the air in front of it.
    const copyAt = await getBoardScreenPoint(page, left + 1000, top + 700);
    await page.mouse.move(copyAt.x, copyAt.y, { steps: 4 });
    await expect(page.locator("[data-draw-furniture='preview']")).toHaveCount(1);
    await page.mouse.click(copyAt.x, copyAt.y);
    await expect(pieces).toHaveCount(3);
    await page.keyboard.press("Escape");

    // Cut: the two lower chairs leave in one step and follow the pointer back in.
    await frameOnBoard(page, { x: left + 1300, y: top + 1100 }, { x: left + 4300, y: top + 2500 });
    await expect(page.locator("[data-plan-selection-bar='true']")).toContainText("Выбрано: 2");
    await page.keyboard.press("ControlOrMeta+x");
    await expect(pieces).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+v");
    const pasteAt = await getBoardScreenPoint(page, left + 2700, top + 2800);
    await page.mouse.move(pasteAt.x, pasteAt.y, { steps: 4 });
    await expect(page.locator("[data-plan-paste-ghost='valid']")).toHaveCount(1);
    await page.mouse.click(pasteAt.x, pasteAt.y);
    await expect(pieces).toHaveCount(3);
    // The pasted pair stays chosen, ready to move on or to be deleted.
    await expect(page.locator("[data-plan-selection-bar='true']")).toContainText("Выбрано: 2");
    await page.keyboard.press("Escape");

    // A frame round the whole room takes its walls, door and window as well.
    // «Вырезать» takes only what Ctrl+V can put back: the walls and openings
    // stay on the plan, still chosen, instead of going for good.
    const { right, bottom } = await innerFaces(page);
    const before = await savedPlan(page);
    await frameOnBoard(page, { x: left - 600, y: top - 600 }, { x: right + 600, y: bottom + 600 });
    const bar = page.locator("[data-plan-selection-bar='true']");
    await expect(page.locator("[data-plan-selected^='furniture:']")).toHaveCount(3);
    await expect(page.locator("[data-plan-selected^='segment:']")).not.toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+x");
    await expect(pieces).toHaveCount(0);
    await expect.poll(async () => (await savedExtras(page)).radiators ?? []).toEqual([]);
    const after = await savedPlan(page);
    expect(after.segments).toEqual(before.segments);
    expect(after.doors).toEqual(before.doors);
    expect((await savedExtras(page)).windows).toHaveLength(1);
    await expect(page.locator("[data-draw-room-notice='true']")).toContainText(
        "Стены и проёмы остались на плане",
    );
    await expect(page.locator("[data-plan-selected^='furniture:']")).toHaveCount(0);
    await expect(page.locator("[data-plan-selected^='segment:']")).not.toHaveCount(0);
    await expect(bar).toBeVisible();
    // One step brings the chairs and the radiator back.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(pieces).toHaveCount(3);
});

test("a wall's length and a window's place change by clicking their dimensions", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Dimension editing is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "4", "3");
    const field = page.locator("[data-dimension-editor='true'] input");
    const depth = async () => {
        const plan = await savedPlan(page);
        const ys = plan.segments.flatMap((wall) => [wall.start.y, wall.end.y]);
        return Math.max(...ys) - Math.min(...ys);
    };
    expect(await depth()).toBe(3100);

    // Each label says what it measures: the two 3200 mm sides are the right
    // and the left wall, the window's pieces name the window and its wall.
    const targets = page.locator("[data-draw-room-dimension-targets] [role='button']");
    const names = await targets.evaluateAll((items) =>
        items.map((item) => item.getAttribute("aria-label") ?? ""),
    );
    expect(names.filter((name) => name.includes("Изменить размер"))).toEqual([]);
    for (const name of [
        "Изменить длину правой стены снаружи: 3200 мм",
        "Изменить длину левой стены снаружи: 3200 мм",
        "Изменить длину правой стены внутри: 3000 мм",
        "Изменить ширину окна на верхней стене: 1800 мм",
        "Изменить расстояние от угла до окна на верхней стене внутри: 1100 мм",
        "Изменить ширину двери на нижней стене: 900 мм",
    ])
        expect(names, name).toContain(name);
    // The sides of the room, inside and out, are never two of a kind.
    const sides = names.filter((name) => name.startsWith("Изменить длину"));
    expect(new Set(sides).size).toBe(sides.length);

    // The 3200 mm outer side: typed as 3500 the far wall moves out by 300 mm.
    const side = page.locator("[data-dimension-edit='contour'][data-dimension-edit-value='3200']");
    await side.first().click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("3200");
    await expect(field).toHaveAccessibleName(/^Длина (правой|левой) стены снаружи, мм$/);
    // Ctrl+Z first takes back what was typed, not a step of the plan.
    await field.fill("3500");
    await field.press("ControlOrMeta+z");
    await expect(field).toHaveValue("3200");
    await expect(field).toBeFocused();
    expect(await depth()).toBe(3100);
    await expect(page.locator("[data-draw-room-notice='true']")).not.toContainText(
        "Последнее действие отменено",
    );
    await field.fill("3500");
    await field.press("Enter");
    await expect(field).toHaveCount(0);
    await expect.poll(depth).toBe(3400);
    await expect(
        page.locator("[data-dimension-edit='contour'][data-dimension-edit-value='3500']"),
    ).toHaveCount(2);
    // One undo step.
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(depth).toBe(3100);

    // The window's chain on the clear face reads 1100 | 1800 | 1100. Typing
    // 800 into the first gap moves the window; its width stays.
    const gap = page.locator(
        "[data-dimension-edit-key='chain:inner-0-cut-0'][data-dimension-edit='opening-offset']",
    );
    await expect(gap).toHaveAttribute("data-dimension-edit-value", "1100");
    await gap.click();
    await field.fill("800");
    await field.press("Enter");
    await expect
        .poll(async () =>
            (await savedExtras(page)).windows?.map(({ offset, width }) => [offset, width]),
        )
        .toEqual([[800, 1800]]);
    await expect(gap).toHaveAttribute("data-dimension-edit-value", "800");

    // A width the window cannot take is refused in place; Esc leaves it as it was.
    await page
        .locator(
            "[data-dimension-edit-key='chain:inner-0-cut-1'][data-dimension-edit='opening-width']",
        )
        .click();
    await field.fill("9000");
    await field.press("Enter");
    await expect(page.locator("[data-dimension-editor='true'] [role='alert']")).toContainText(
        "недопустима",
    );
    await field.press("Escape");
    await expect(field).toHaveCount(0);
    expect((await savedExtras(page)).windows?.[0].width).toBe(1800);

    // The door's own piece is its width. Typed down to 650 mm it warns about
    // a narrow doorway; once the notice is closed the keyboard is back on
    // the label it started from.
    const doorWidth = page.locator(
        "[data-dimension-edit-key='chain:inner-2-cut-1'][data-dimension-edit='opening-width']",
    );
    await expect(doorWidth).toHaveAttribute("data-dimension-edit-value", "900");
    await doorWidth.focus();
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await field.fill("650");
    await field.press("Enter");
    const narrow = page.getByRole("dialog", { name: "Проём 700 мм или меньше" });
    await expect(narrow).toBeVisible();
    expect((await savedPlan(page)).doors.map((door) => door.width)).toEqual([650]);
    await narrow.getByRole("button", { name: "Понятно" }).click();
    await expect(narrow).toHaveCount(0);
    await expect(doorWidth).toBeFocused();
});

test("a chosen piece shows its distances to the walls, and typing one moves it", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Furniture dimensions are covered once",
    );
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, top } = await innerFaces(page);
    await openFurnitureEditor(page);
    await chooseFurniture(page, "armchair");
    const at = await getBoardScreenPoint(page, left + 2500, top + 2000);
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await page.mouse.click(at.x, at.y);
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(1);

    // The new piece is chosen: a dimension line runs to each wall around it.
    const lines = page.locator("[data-furniture-wall-distance]");
    await expect(lines).toHaveCount(4);
    await expect(page.locator("[data-furniture-wall-distance='left']")).toHaveAttribute(
        "data-furniture-wall-distance-mm",
        "2050",
    );
    const leftGap = page.locator("[data-furniture-wall-distance='left'] [role='button']");
    await expect(leftGap).toHaveAttribute(
        "aria-label",
        "Изменить расстояние до стены слева: 2050 мм",
    );
    await leftGap.click();
    const field = page.locator("[data-dimension-editor='true'] input");
    await field.fill("600");
    await field.press("Enter");
    await expect
        .poll(async () => ((await savedExtras(page)).furniture?.[0].x ?? 0) - left)
        .toBe(600);
    await expect(page.locator("[data-furniture-wall-distance='left']")).toHaveAttribute(
        "data-furniture-wall-distance-mm",
        "600",
    );

    // Its size label takes a typed size too.
    await page.locator("[data-furniture-size-edit='width']").click();
    await field.fill("1000");
    await field.press("Enter");
    await expect.poll(async () => (await savedExtras(page)).furniture?.[0].width).toBe(1000);

    // Nothing chosen, no lines; «Размеры до стен» in «Вид» shows them for every piece.
    await page.keyboard.press("Escape");
    await expect(lines).toHaveCount(0);
    await page.getByText("Вид", { exact: true }).click();
    await page.locator("[data-view-furniture-distances]").check();
    await expect(lines).toHaveCount(4);
});

test("a sofa against a wall keeps its size label on the furniture step", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Furniture dimensions are covered once",
    );
    await page.goto("/planner");
    await buildRectRoom(page, "5", "4");
    const { left, bottom } = await innerFaces(page);
    await openFurnitureEditor(page);
    // Right of the door, aimed just off the bottom wall: the magnet sets it flush.
    await chooseFurniture(page, "sofa-three");
    const at = await getBoardScreenPoint(page, left + 3000, bottom - 560);
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await page.mouse.click(at.x, at.y);
    await expect(page.locator("[data-draw-furniture^='furniture-']")).toHaveCount(1);
    await expect(page.locator("[data-furniture-wall-distance='bottom']")).toHaveCount(0);

    // Its width label sits on the wall's wide grab band; on «Мебель» the
    // label, not the wall, takes the click.
    const width = page.locator("[data-furniture-size-edit='width']");
    await expect(width).toHaveAttribute("aria-label", "Изменить ширину предмета: 2200 мм");
    await width.click();
    const field = page.locator("[data-dimension-editor='true'] input");
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleName("Ширина предмета, мм");
    await expect(furnitureManual(page)).toHaveAttribute("aria-current", "step");
    await field.fill("2000");
    await field.press("Enter");
    await expect
        .poll(async () => (await savedExtras(page)).furniture?.map((piece) => piece.width))
        .toEqual([2000]);
    // The keyboard is back on the label, which now reads the new size.
    await expect(width).toBeFocused();
    await expect(width).toHaveAttribute("aria-label", "Изменить ширину предмета: 2000 мм");
});

test("«Вернуться к исходнику» keeps the family's answers, with or without a drawing", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Desktop reset flow is covered once");
    // The test page's answers wait in the planner for a room.
    await page.goto("/questionnaire");
    await page
        .getByRole("group", { name: /детей от 3 лет/i })
        .getByRole("radio", { name: "1", exact: true })
        .check();
    await page.getByRole("button", { name: "Расставить мебель" }).click();
    await expect(page).toHaveURL(/\/planner(\?|$)/);
    await expect.poll(async () => (await savedExtras(page)).brief?.children).toBe(1);
    const resetButton = page.getByRole("button", { name: "Вернуться к исходнику" });
    const dialog = page.locator("[data-draw-room-reset-dialog='true']");
    const notice = page.locator("[data-draw-room-notice='true']");

    // Nothing drawn: no dialog, and the answers are not what a click wipes.
    await resetButton.click();
    await expect(dialog).toHaveCount(0);
    await expect(notice).toContainText("Ответы о семье сохранены");
    await expect.poll(async () => (await savedExtras(page)).brief?.children).toBe(1);

    // A room drawn: the dialog says the answers stay, and they do.
    await buildRectRoom(page, "3,6", "4,4");
    await resetButton.click();
    await expect(dialog).toContainText("Ответы о семье останутся.");
    await dialog.getByRole("button", { name: "Удалить всё" }).click();
    await expect(page.locator("[data-draw-room-preview='true']")).toHaveCount(0);
    await expect.poll(async () => (await savedPlan(page)).segments.length).toBe(0);
    expect((await savedExtras(page)).brief?.children).toBe(1);
    await page.reload();
    await expect(page.locator("[data-draw-room-board='true']")).toBeVisible();
    expect((await savedExtras(page)).brief?.children).toBe(1);
});

test("Ctrl+Z in the coordinates entry is the text's, not a step of the plan", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop-chromium", "Keyboard undo is covered once");
    await page.goto("/planner");
    await buildRectRoom(page, "6", "4,6");
    const room = page.locator("[data-draw-room-preview='true']");
    await page.locator("[data-draw-room-board='true']").focus();
    await page.keyboard.press("Alt+k");
    const panel = page.locator("[data-draw-room-keyboard-entry='true']");
    await expect(panel).toBeVisible();
    const endX = panel.getByLabel("Конец X, мм");
    await endX.fill("7000");
    await endX.press("ControlOrMeta+z");
    // The wall typed here is not on the plan yet: the room stays.
    await expect(room).toHaveCount(1);
    await expect(page.locator("[data-draw-room-notice='true']")).not.toContainText(
        "Последнее действие отменено",
    );
    expect((await savedPlan(page)).segments).toHaveLength(4);
    await panel.getByRole("button", { name: "Закрыть ввод по координатам" }).click();
    await expect(panel).toBeHidden();
});

test("a refused size's note stays inside a phone's canvas at every dimension", async ({
    page,
}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chromium", "The phone canvas is covered once");
    await page.goto("/planner");
    await buildRectRoom(page);
    const targets = page.locator("[data-draw-room-dimension-targets] [role='button']");
    await expect(targets.first()).toBeAttached();
    const keys = await targets.evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-dimension-edit-key") ?? ""),
    );
    expect(keys.length).toBeGreaterThan(4);
    const canvas = await page
        .locator("[data-draw-room-board='true']")
        .evaluate((board) => board.parentElement!.getBoundingClientRect().toJSON());
    const field = page.locator("[data-dimension-editor='true'] input");
    const note = page.locator("[data-dimension-editor='true'] [role='alert']");
    for (const key of keys) {
        await page.locator(`[data-dimension-edit-key="${key}"]`).focus();
        await page.keyboard.press("Enter");
        await expect(field).toBeFocused();
        await field.fill("x");
        await field.press("Enter");
        await expect(note).toBeVisible();
        const box = (await note.boundingBox())!;
        // The canvas clips what sticks out: every edge of the note is inside it.
        expect(box.x, key).toBeGreaterThanOrEqual(canvas.left);
        expect(box.x + box.width, key).toBeLessThanOrEqual(canvas.right);
        expect(box.y, key).toBeGreaterThanOrEqual(canvas.top);
        expect(box.y + box.height, key).toBeLessThanOrEqual(canvas.bottom);
        await field.press("Escape");
        await expect(field).toHaveCount(0);
    }
});

test("the planner's heading is not cut short on a desktop, the new header buttons included", async ({
    page,
}, testInfo) => {
    test.skip(
        testInfo.project.name !== "desktop-chromium",
        "Desktop header widths are covered once",
    );
    await page.goto("/planner");
    await buildRectRoom(page);
    const heading = page.getByRole("heading", { level: 1, name: "Планировщик квартиры" });
    // The template button and «Привязки» spelled out cut it to «Планиров…» at
    // 1440–1599 px; the crumb and the button words now give way first.
    for (const width of [1000, 1280, 1366, 1440, 1536, 1600, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await expect
            .poll(() => heading.evaluate((element) => element.scrollWidth - element.clientWidth), {
                message: `${width} px`,
            })
            .toBeLessThanOrEqual(0);
    }
});
