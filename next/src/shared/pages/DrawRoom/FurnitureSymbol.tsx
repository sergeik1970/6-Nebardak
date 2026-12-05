// Shapes are built as plain lists and keyed by position when rendered.
/* eslint-disable react/jsx-key */
import React from "react";
import {
    getRotatedGeometry,
    type FurnitureDefinition,
    type Rect,
} from "@/shared/lib/furniture-planner";
import { getFurniturePlanImage } from "@/shared/lib/furniture-planner/furniture-plan-images";
import styles from "./furniture.module.scss";

/**
 * Plan symbols drawn in lines from above, after the designer's AutoCAD
 * sheets and Remplanner's catalogue: a bed shows its headboard, pillows and
 * turned-down blanket, a wardrobe its rail and hangers. Everything is drawn
 * in the piece's own frame in millimetres with the back (the wall side) at
 * the top, so a resized piece keeps arms, rails and handles at their real
 * size instead of stretching them. On the canvas, pieces with a designer
 * image show it instead; a drawing sheet always takes the lines, because a
 * photo on a plan reads as a picture, not as a drawing.
 */

type Side = "top" | "right" | "bottom" | "left";
type Shapes = React.ReactElement[];

const rect = (x: number, y: number, width: number, height: number, rx = 0): Shapes => [
    <rect x={x} y={y} width={width} height={height} rx={rx} />,
];
const box = (r: Rect, rx = 0) => rect(r.x, r.y, r.width, r.depth, rx);
const line = (d: string): Shapes => [<path d={d} />];
const circle = (cx: number, cy: number, r: number): Shapes => [<circle cx={cx} cy={cy} r={r} />];
const inset = (r: Rect, by: number): Rect => ({
    x: r.x + by,
    y: r.y + by,
    width: Math.max(0, r.width - 2 * by),
    depth: Math.max(0, r.depth - 2 * by),
});

const bed = (b: Rect, pillows: number): Shapes => {
    const head = Math.min(60, b.depth * 0.04);
    const margin = Math.min(100, b.width * 0.08);
    const gap = 60;
    const pillowWidth = (b.width - 2 * margin - (pillows - 1) * gap) / pillows;
    const pillowDepth = Math.min(420, b.depth * 0.2);
    const fold = b.y + head + pillowDepth + Math.min(180, b.depth * 0.09);
    return [
        ...box(b, 40),
        ...rect(b.x, b.y, b.width, head),
        ...Array.from({ length: pillows }, (_, i) =>
            rect(
                b.x + margin + i * (pillowWidth + gap),
                b.y + head + 50,
                pillowWidth,
                pillowDepth,
                50,
            ),
        ).flat(),
        // The blanket's top edge and its turned-down corner.
        ...line(`M ${b.x} ${fold} H ${b.x + b.width}`),
        ...line(
            `M ${b.x + b.width * 0.42} ${fold} Q ${b.x + b.width * 0.58} ${fold + b.depth * 0.22} ${b.x + b.width} ${fold + b.depth * 0.3}`,
        ),
    ];
};

/** Back cushions along the wall side, an arm at each end, one seat cushion per place. */
const sofa = (b: Rect, seats: number, arms: { left: boolean; right: boolean }): Shapes => {
    const arm = Math.min(200, b.width * 0.14);
    const back = Math.min(260, b.depth * 0.26);
    const left = arms.left ? arm : 0;
    const seatWidth = (b.width - left - (arms.right ? arm : 0)) / seats;
    return [
        ...box(b, 60),
        ...(arms.left ? rect(b.x, b.y, arm, b.depth, 60) : []),
        ...(arms.right ? rect(b.x + b.width - arm, b.y, arm, b.depth, 60) : []),
        ...Array.from({ length: seats }, (_, i) => [
            ...rect(b.x + left + i * seatWidth, b.y, seatWidth, back, 50),
            ...rect(b.x + left + i * seatWidth, b.y + back, seatWidth, b.depth - back - 40, 40),
        ]).flat(),
    ];
};

/** A chair seen from above: a seat with its back band on one side. */
const chair = (b: Rect, back: Side): Shapes => {
    const across = back === "top" || back === "bottom" ? b.depth : b.width;
    const band = across * 0.24;
    const backRect =
        back === "top"
            ? { ...b, depth: band }
            : back === "bottom"
              ? { ...b, y: b.y + b.depth - band, depth: band }
              : back === "left"
                ? { ...b, width: band }
                : { ...b, x: b.x + b.width - band, width: band };
    return [...box(b, Math.min(b.width, b.depth) * 0.25), ...box(backRect, band / 2)];
};

/**
 * Draws a front-facing symbol turned so its front (drawn at the bottom) faces
 * `front`. Rotating keeps rails and handles at their real size where a
 * stretch would not.
 */
const facing = (b: Rect, front: Side, draw: (local: Rect) => Shapes): Shapes => {
    if (front === "bottom") return draw(b);
    const turned = front === "left" || front === "right";
    const along = turned ? b.depth : b.width;
    const across = turned ? b.width : b.depth;
    const angle = front === "top" ? 180 : front === "right" ? -90 : 90;
    return [
        <g transform={`translate(${b.x + b.width / 2} ${b.y + b.depth / 2}) rotate(${angle})`}>
            {draw({ x: -along / 2, y: -across / 2, width: along, depth: across }).map(
                (shape, key) => React.cloneElement(shape, { key }),
            )}
        </g>,
    ];
};

/** Which way a storage run inside a set faces: towards the middle of the set. */
const frontOf = (r: Rect, width: number, depth: number): Side =>
    r.width >= r.depth
        ? r.y + r.depth / 2 < depth / 2
            ? "bottom"
            : "top"
        : r.x + r.width / 2 < width / 2
          ? "right"
          : "left";

const wardrobe = (b: Rect): Shapes => {
    const rail = b.y + b.depth / 2;
    const hangers = Math.max(1, Math.floor((b.width - 120) / 110));
    const step = (b.width - 120) / hangers;
    return [
        ...box(b),
        ...line(`M ${b.x + 60} ${rail} H ${b.x + b.width - 60}`),
        ...Array.from({ length: hangers }, (_, i) => {
            const x = b.x + 60 + step * (i + 0.5);
            return line(`M ${x - 30} ${b.y + b.depth * 0.18} L ${x + 30} ${b.y + b.depth * 0.82}`);
        }).flat(),
        // The door line along the front.
        ...line(`M ${b.x} ${b.y + b.depth - 25} H ${b.x + b.width}`),
    ];
};

/** The corner wardrobe, traced from the designer's drawing in its 890 × 890 mm frame. */
const cornerWardrobe = (width: number, depth: number): Shapes => [
    <g transform={`scale(${width / 890} ${depth / 890})`}>
        <path d="M 0 0 H 890 L 795 456 L 471 794 L 0 890 Z" />
        <path d="M 0 584 L 319 519 L 519 311 L 584 0" />
        <path d="M 112 269 L 84 282 L 335 779 L 363 765 Z" />
        <path d="M 181 175 L 163 201 L 628 516 L 646 490 Z" />
        <path d="M 146 226 L 128 252 L 593 567 L 611 541 Z" />
        {/* The open door and its swing. */}
        <path d="M 471 794 L 937 741 A 409 409 0 0 0 797 458" />
    </g>,
];

/** A cabinet with a handle on its front edge. */
const cabinet = (b: Rect): Shapes => {
    const handle = Math.min(140, b.width * 0.25);
    return [
        ...box(b, 15),
        ...rect(b.x + (b.width - handle) / 2, b.y + b.depth - 45, handle, 18, 9),
    ];
};

/** A desk top over a drawer pedestal at its right end, with two drawer pulls. */
const pedestalDesk = (top: Rect): Shapes => {
    const pedestal = Math.min(420, top.width * 0.35);
    const edge = top.x + top.width - pedestal;
    const pull = Math.min(120, pedestal * 0.3);
    return [
        ...box(top, 10),
        ...line(`M ${edge} ${top.y + 30} V ${top.y + top.depth}`),
        ...[0.3, 0.7].flatMap((at) =>
            rect(edge + pedestal * at - pull / 2, top.y + top.depth - 45, pull, 16, 8),
        ),
    ];
};

/** One outline for a corner desk's run and the leg below either of its ends. */
const cornerDeskTop = (run: Rect, leg: Rect): Shapes => {
    const runRight = run.x + run.width;
    const runBottom = run.y + run.depth;
    const legBottom = leg.y + leg.depth;
    const near = (a: number, b: number) => Math.abs(a - b) < 1;
    if (!near(leg.y, runBottom)) return [...box(run, 10), ...box(leg, 10)];
    const points = near(leg.x + leg.width, runRight)
        ? [
              [run.x, run.y],
              [runRight, run.y],
              [runRight, legBottom],
              [leg.x, legBottom],
              [leg.x, runBottom],
              [run.x, runBottom],
          ]
        : near(leg.x, run.x)
          ? [
                [run.x, run.y],
                [runRight, run.y],
                [runRight, runBottom],
                [leg.x + leg.width, runBottom],
                [leg.x + leg.width, legBottom],
                [run.x, legBottom],
            ]
          : null;
    if (!points) return [...box(run, 10), ...box(leg, 10)];
    return [<polygon points={points.map((point) => point.join(",")).join(" ")} />];
};

/** A cot: frame, mattress, and the bars along both long sides. */
const babyCot = (b: Rect): Shapes => {
    const rail = Math.min(45, Math.min(b.width, b.depth) * 0.08);
    const horizontal = b.width >= b.depth;
    const long = horizontal ? b.width : b.depth;
    const bars = Math.max(2, Math.floor((long - 2 * rail) / 90));
    const step = (long - 2 * rail) / bars;
    return [
        ...box(b, 30),
        ...box(inset(b, rail), 20),
        ...Array.from({ length: bars - 1 }, (_, i) => {
            const at = rail + step * (i + 1);
            return horizontal
                ? line(
                      `M ${b.x + at} ${b.y} V ${b.y + rail} M ${b.x + at} ${b.y + b.depth - rail} V ${b.y + b.depth}`,
                  )
                : line(
                      `M ${b.x} ${b.y + at} H ${b.x + rail} M ${b.x + b.width - rail} ${b.y + at} H ${b.x + b.width}`,
                  );
        }).flat(),
    ];
};

/** Dining groups are drawn on their designer sheet and scaled to the envelope. */
interface DiningLayout {
    width: number;
    depth: number;
    table: "round" | "square" | "oval" | "rect";
    tableWidth: number;
    tableDepth: number;
    /** Chair centres along the long sides, relative to the table centre. */
    sideChairs: number[];
    endChairs?: boolean;
}
const DINING: Record<string, DiningLayout> = {
    "dining-round-four": {
        width: 2260,
        depth: 2260,
        table: "round",
        tableWidth: 1000,
        tableDepth: 1000,
        sideChairs: [0],
    },
    "dining-rect-four": {
        width: 1600,
        depth: 1800,
        table: "rect",
        tableWidth: 1600,
        tableDepth: 800,
        sideChairs: [-400, 400],
        endChairs: false,
    },
    "dining-square-four": {
        width: 2340,
        depth: 2340,
        table: "square",
        tableWidth: 1000,
        tableDepth: 1000,
        sideChairs: [0],
    },
    "dining-oval-six": {
        width: 2960,
        depth: 2090,
        table: "oval",
        tableWidth: 1700,
        tableDepth: 900,
        sideChairs: [-330, 330],
    },
    "dining-rect-six": {
        width: 3000,
        depth: 2200,
        table: "rect",
        tableWidth: 1700,
        tableDepth: 900,
        sideChairs: [-400, 400],
    },
};
const diningGroup = (layout: DiningLayout): Shapes => {
    const cx = layout.width / 2;
    const cy = layout.depth / 2;
    const tw = layout.tableWidth;
    const td = layout.tableDepth;
    const seat = 450;
    const reach = 500;
    // Chairs tuck a fifth of their depth under the table edge.
    const tuck = reach * 0.2;
    return [
        ...(layout.table === "round" || layout.table === "oval"
            ? [<ellipse cx={cx} cy={cy} rx={tw / 2} ry={td / 2} />]
            : rect(cx - tw / 2, cy - td / 2, tw, td, layout.table === "rect" ? 100 : 60)),
        ...layout.sideChairs.flatMap((offset) => [
            ...chair(
                {
                    x: cx + offset - seat / 2,
                    y: cy - td / 2 - reach + tuck,
                    width: seat,
                    depth: reach,
                },
                "top",
            ),
            ...chair(
                { x: cx + offset - seat / 2, y: cy + td / 2 - tuck, width: seat, depth: reach },
                "bottom",
            ),
        ]),
        ...(layout.endChairs === false
            ? []
            : [
                  ...chair(
                      {
                          x: cx - tw / 2 - reach + tuck,
                          y: cy - seat / 2,
                          width: reach,
                          depth: seat,
                      },
                      "left",
                  ),
                  ...chair(
                      { x: cx + tw / 2 - tuck, y: cy - seat / 2, width: reach, depth: seat },
                      "right",
                  ),
              ]),
    ];
};

const symbolShapes = (
    definitionId: string,
    rects: Rect[],
    width: number,
    depth: number,
): Shapes => {
    const whole: Rect = { x: 0, y: 0, width, depth };
    // A piece drawn by id before the catalogue lists it may come without rectangles.
    const b = rects[0] ?? whole;
    const outline = () => (rects.length ? rects.flatMap((r) => box(r, 20)) : box(whole, 20));
    switch (definitionId) {
        case "single-bed":
        case "child-bed":
            return bed(b, 1);
        case "double-bed":
            return bed(b, 2);
        case "cradle":
            return [...box(b, b.width * 0.2), ...box(inset(b, 50), b.width * 0.15)];
        case "sofa-two":
        case "sofa-bed":
            return sofa(b, 2, { left: true, right: true });
        case "sofa-three":
            return sofa(b, 3, { left: true, right: true });
        case "sofa-four":
            return sofa(b, 4, { left: true, right: true });
        case "baby-cot":
            return babyCot(b);
        case "armchair":
            return sofa(b, 1, { left: true, right: true });
        case "sofa-four-left": {
            const [main, chaise] = rects;
            const arm = Math.min(200, main.width * 0.1);
            const back = Math.min(260, main.depth * 0.26);
            const right = main.x + main.width;
            const seatsFrom = chaise.x + chaise.width;
            const seatWidth = (right - arm - seatsFrom) / 2;
            return [
                <polygon
                    points={[
                        [main.x, main.y],
                        [right, main.y],
                        [right, main.y + main.depth],
                        [seatsFrom, main.y + main.depth],
                        [seatsFrom, chaise.y + chaise.depth],
                        [chaise.x, chaise.y + chaise.depth],
                    ]
                        .map((point) => point.join(","))
                        .join(" ")}
                />,
                ...rect(main.x, main.y, right - arm - main.x, back, 50),
                ...rect(right - arm, main.y, arm, main.depth, 60),
                ...rect(
                    chaise.x,
                    main.y + back,
                    chaise.width,
                    chaise.y + chaise.depth - main.y - back - 40,
                    40,
                ),
                ...rect(seatsFrom, main.y + back, seatWidth, main.depth - back - 40, 40),
                ...rect(
                    seatsFrom + seatWidth,
                    main.y + back,
                    seatWidth,
                    main.depth - back - 40,
                    40,
                ),
            ];
        }
        case "pouf":
            return [
                ...circle(width / 2, depth / 2, Math.min(width, depth) / 2),
                ...circle(width / 2, depth / 2, Math.min(width, depth) * 0.36),
            ];
        case "coffee-table":
            return [
                ...circle(width / 2, depth / 2, Math.min(width, depth) / 2),
                ...circle(width / 2, depth / 2, Math.min(width, depth) * 0.42),
            ];
        case "coffee-table-rect":
            return [...box(b, 40), ...box(inset(b, 50), 20)];
        case "wardrobe-small":
        case "wardrobe-medium":
        case "wardrobe-large":
            return wardrobe(b);
        case "bookcase": {
            const books = Math.max(1, Math.floor((b.width - 60) / 45));
            return [
                ...box(b),
                ...Array.from({ length: books }, (_, i) =>
                    line(
                        `M ${b.x + 30 + i * 45 + 22} ${b.y + 25} V ${b.y + b.depth * (i % 3 === 1 ? 0.62 : 0.75)}`,
                    ),
                ).flat(),
            ];
        }
        case "dresser":
        case "bedside-table":
            return cabinet(b);
        case "tv-console": {
            const screen = Math.min(60, b.depth * 0.14);
            return [
                ...cabinet(b),
                ...rect(
                    b.x + b.width * 0.08,
                    b.y + b.depth * 0.2,
                    b.width * 0.84,
                    screen,
                    screen / 2,
                ),
                ...rect(
                    b.x + b.width * 0.42,
                    b.y + b.depth * 0.2 + screen,
                    b.width * 0.16,
                    b.depth * 0.18,
                    10,
                ),
            ];
        }
        case "wardrobe-corner":
            return cornerWardrobe(width, depth);
        case "tv":
            return [
                ...box(b, Math.min(30, b.depth / 2)),
                ...line(`M ${b.x + 40} ${b.y + b.depth * 0.7} H ${b.x + b.width - 40}`),
            ];
        case "desk":
            return [...box(rects[0], 10), ...(rects[1] ? chair(rects[1], "bottom") : [])];
        case "desk-pedestal":
            return [...pedestalDesk(rects[0]), ...(rects[1] ? chair(rects[1], "bottom") : [])];
        case "desk-corner-narrow":
        case "desk-corner-1200":
        case "desk-corner-1600":
        case "desk-corner-1600-1400":
        case "desk-corner-1800": {
            // The chair is the set's last rectangle; it sits in the corner facing the run.
            return rects.length < 3
                ? outline()
                : [...cornerDeskTop(rects[0], rects[1]), ...chair(rects[2], "bottom")];
        }
        case "walk-in-u":
        case "walk-in-l":
        case "walk-in-rows":
        case "walk-in-wardrobes":
            // Every run is a wardrobe whose doors open onto the passage inside.
            return rects.flatMap((r) => facing(r, frontOf(r, width, depth), wardrobe));
        case "walk-in-dressers":
            return [
                ...wardrobe(rects[0]),
                ...rects.slice(1).flatMap((r) => facing(r, frontOf(r, width, depth), cabinet)),
            ];
        case "dressing-table":
            // The mirror stands along the wall.
            return [...box(b, 10), ...rect(b.x + b.width * 0.15, b.y + 30, b.width * 0.7, 40, 20)];
        case "dining-table":
            return box(b, 40);
        case "dining-chair":
            return chair(b, "top");
        case "dining-round-four":
        case "dining-rect-four":
        case "dining-square-four":
        case "dining-oval-six":
        case "dining-rect-six": {
            const layout = DINING[definitionId];
            return [
                // An invisible envelope keeps the whole group grabbable.
                <rect x={0} y={0} width={width} height={depth} data-symbol-hit="" />,
                <g transform={`scale(${width / layout.width} ${depth / layout.depth})`}>
                    {diningGroup(layout).map((shape, key) => React.cloneElement(shape, { key }))}
                </g>,
            ];
        }
        case "kitchen-sink":
            return [
                ...box(b),
                ...rect(
                    b.x + b.width * 0.15,
                    b.y + b.depth * 0.2,
                    b.width * 0.7,
                    b.depth * 0.55,
                    60,
                ),
                ...circle(
                    b.x + b.width / 2,
                    b.y + b.depth * 0.47,
                    Math.min(b.width, b.depth) * 0.04,
                ),
            ];
        case "kitchen-cooker":
            return [
                ...box(b),
                ...[0.3, 0.7].flatMap((fx) =>
                    [0.3, 0.7].flatMap((fy) =>
                        circle(
                            b.x + b.width * fx,
                            b.y + b.depth * fy,
                            Math.min(b.width, b.depth) * 0.13,
                        ),
                    ),
                ),
            ];
        case "kitchen-base-600":
        case "kitchen-base-400":
            // The worktop edge along the front and the split between doors.
            return [
                ...box(b),
                ...line(`M ${b.x} ${b.y + b.depth - 40} H ${b.x + b.width}`),
                ...line(`M ${b.x + b.width / 2} ${b.y + b.depth - 40} V ${b.y + b.depth * 0.45}`),
            ];
        case "kitchen-dishwasher":
            return [...box(b), ...box(inset(b, 60), 10)];
        case "kitchen-washer":
            return [
                ...box(b),
                ...circle(
                    b.x + b.width / 2,
                    b.y + b.depth * 0.55,
                    Math.min(b.width, b.depth) * 0.3,
                ),
            ];
        case "kitchen-fridge":
        case "kitchen-fridge-wide":
        case "kitchen-tall":
        case "kitchen-upper-600":
        case "kitchen-upper-400":
            // Tall and upper units are crossed, as on a kitchen plan.
            return [
                ...box(b),
                ...line(
                    `M ${b.x} ${b.y} L ${b.x + b.width} ${b.y + b.depth} M ${b.x + b.width} ${b.y} L ${b.x} ${b.y + b.depth}`,
                ),
            ];
        case "kitchen-hood":
            return [
                ...box(b),
                ...circle(b.x + b.width / 2, b.y + b.depth / 2, Math.min(b.width, b.depth) * 0.3),
            ];
        case "kitchen-island":
            return [...box(b, 20), ...box(inset(b, 40), 10)];
        case "aquarium":
            return [
                ...box(b),
                ...box(inset(b, 40)),
                ...line(
                    `M ${b.x + 60} ${b.y + b.depth * 0.55} q ${b.width * 0.1} -60 ${b.width * 0.2} 0 t ${b.width * 0.2} 0 t ${b.width * 0.2} 0 t ${b.width * 0.2} 0`,
                ),
            ];
        case "pet-bed":
            return [
                ...box(b, Math.min(b.width, b.depth) * 0.3),
                <ellipse
                    cx={b.x + b.width / 2}
                    cy={b.y + b.depth / 2}
                    rx={b.width * 0.32}
                    ry={b.depth * 0.3}
                />,
            ];
        case "litter-box":
            return [...box(b, 30), ...box(inset(b, 50), 60)];
        default:
            return outline();
    }
};

export default function FurnitureSymbol({
    definitionId,
    rects,
    width,
    depth,
    variant = "plan",
}: {
    definitionId: string;
    rects: Rect[];
    width: number;
    depth: number;
    /** "drawing" keeps to lines even where a designer image exists, for the PDF sheets. */
    variant?: "plan" | "drawing";
}) {
    const image = variant === "plan" ? getFurniturePlanImage(definitionId, width, depth) : null;
    if (image) {
        // The picture's body fills the piece; doors or a seat may reach past it.
        const scaleX = width / image.body.width;
        const scaleY = depth / image.body.height;
        return (
            <g data-furniture-symbol={definitionId} data-furniture-image={image.id}>
                <image
                    href={image.src}
                    x={-image.body.x * scaleX}
                    y={-image.body.y * scaleY}
                    width={image.pixelSize.width * scaleX}
                    height={image.pixelSize.height * scaleY}
                    preserveAspectRatio="none"
                    pointerEvents="none"
                />
                {rects.map((rect, key) => (
                    <rect
                        key={key}
                        x={rect.x}
                        y={rect.y}
                        width={rect.width}
                        height={rect.depth}
                        data-symbol-hit=""
                    />
                ))}
            </g>
        );
    }
    return (
        <g data-furniture-symbol={definitionId}>
            {symbolShapes(definitionId, rects, width, depth).map((shape, key) =>
                React.cloneElement(shape, { key }),
            )}
        </g>
    );
}

/** A catalogue's small picture of a piece: its plan symbol at the default size. */
export function FurnitureThumbnail({ definition }: { definition: FurnitureDefinition }) {
    const geometry = getRotatedGeometry(definition, 0);
    const pad = Math.max(geometry.width, geometry.depth) * 0.06;
    return (
        <svg
            className={styles.thumbnail}
            viewBox={`${-pad} ${-pad} ${geometry.width + 2 * pad} ${geometry.depth + 2 * pad}`}
            aria-hidden="true"
            focusable="false"
        >
            <FurnitureSymbol
                definitionId={definition.id}
                rects={geometry.bodyRects}
                width={geometry.width}
                depth={geometry.depth}
            />
        </svg>
    );
}
