import {
    CEILING_HEIGHT_MM,
    getDoorHeight,
    getWindowHeight,
    getWindowSillHeight,
} from "./opening-heights";
import {
    getDoorOpeningDepth,
    getPartitionMaterial,
    getRadiatorBody,
    isHingedDoor,
} from "./geometry";
import { getDrawRoomWallFaceContours } from "./draw-room-wall-graph";
import { dwgFurnitureArt } from "./dwg-furniture-symbols";
import type { PlanSpecification, PlanSpecificationItem } from "./plan-export";
import { getRoomBoundarySegments, getRoomSegment, getRoomVertices } from "./room-geometry";
import { getDrawRoomRegions, type DrawRoomRegion, type RegionClearEdge } from "./room-regions";
import {
    faceMetrics,
    sheetFontStack,
    textUnits,
    type FaceMetrics,
    type PlanSheetFont,
} from "./sheet-font";
import type { DoorOpening, Rect, Room, WindowOpening } from "./types";

export type { PlanSheetFont } from "./sheet-font";

/**
 * The drawing set a designer hands over: A3 sheets with a frame and a title
 * block, built as vector SVG in paper millimetres. Plans are drawn at a
 * standard scale; tables follow them. Line weights follow GOST 2.303 and
 * letter heights GOST 2.304, so the set reads like a drafted one.
 */

type Point = { x: number; y: number };
type Segment = NonNullable<ReturnType<typeof getRoomSegment>>;
/** A rectangle on the paper, in sheet millimetres. */
interface PaperBox {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface PlanSheet {
    /** What goes into the title block, e.g. «Обмерный план». */
    name: string;
    width: number;
    height: number;
    svg: string;
}

export interface PlanSheetOptions {
    /** SVG of one piece in its own millimetre frame; a plain outline without it. */
    furnitureArt?: (item: PlanSpecificationItem) => string | null;
    /**
     * The drafting face to inline into every sheet. A sheet is rasterised as an
     * image, which cannot reach web fonts; without it installed fonts draw.
     */
    font?: PlanSheetFont;
}

export const A3_LONG_MM = 420;
export const A3_SHORT_MM = 297;
/** Binding margin on the left; the other three sides are narrow. */
export const FRAME_LEFT_MM = 20;
export const FRAME_MARGIN_MM = 5;
export const STAMP_WIDTH_MM = 185;
export const STAMP_HEIGHT_MM = 55;
/** A door leaf is taken this much smaller than its opening. */
export const DOOR_LEAF_CLEARANCE_MM = 100;
/** At this opening or narrower, bulky furniture only gets through taken apart. */
export const NARROW_DOOR_OPENING_MM = 700;
export const NARROW_DOOR_WARNING =
    "Габаритная мебель (диваны, кровати, шкафы) может пройти только в разобранном виде. Обратите внимание при закупке.";
/** With this few doors, doors and windows share one sheet. */
export const MAX_DOORS_ON_SHARED_SHEET = 6;
/**
 * Wall fills on both plans: load-bearing walls dark and partitions light, as
 * drawings usually show them (the team's choice, 2026-11-28). The planner's
 * canvas uses the same pair, so change both together.
 */
export const BEARING_FILL = "#6f6f6f";
export const NON_BEARING_FILL = "#d4d4d4";

const PLAN_SCALES = [20, 25, 50, 75, 100, 150, 200];
const INK = "#1a1a1a";
/** GOST 2.303 weights: thin for dimensions, rules and details; main for cut walls and frames. */
const THIN = 0.18;
const MAIN = 0.5;
/** Furniture is seen from above, not cut: a touch heavier than a dimension line. */
const FURNITURE_LINE = 0.2;
const RED = "#d0342c";
/** A radiator is a red rectangle, outlined a little heavier than thin so it reads at 1:100. */
const RADIATOR_LINE = 0.25;
const RADIATOR_FILL = "#f2a7a1";
/**
 * GOST 2.304 letter heights, mm: small notes and dimensions, body, headings,
 * titles. As in the standard, the height is the capitals' and figures': all
 * layout works in it, and only wrapSheet turns it into the face's em size.
 */
const SMALL = 2.5;
const TEXT = 3.5;
const HEADING = 5;
const TITLE = 7;
/** Baseline to baseline, in letter heights: GOST asks for at least 1.57 for type A. */
const LEADING = 1.6;
const DIMENSION_GAP = 7;
const DIMENSION_TIER = 6;
/**
 * The designer's dimension style «Арх» from Мебель набор.dwg, in paper mm:
 * oblique ticks DIMASZ 2.5 long across each axis (the _Oblique block), figures
 * DIMTXT 2.5 standing DIMGAP 0.625 above the line (DIMTAD 1), extension lines
 * starting DIMEXO 0.625 off the object and running DIMEXE 1.25 past the line.
 */
const DIM_TICK = 2.5;
const DIM_TEXT_GAP = 0.625;
const DIM_EXTENSION_OFFSET = 0.625;
const DIM_EXTENSION_OVERSHOOT = 1.25;
/** Inside a room: the opening tag first, then the room's own dimension line. */
const OPENING_TAG_INSET = 4;
const ROOM_DIMENSION_INSET = 10;
/** A room's dimension line steps further in by this much until it clears the furniture. */
const ROOM_DIMENSION_STEP = 4;
/** Room left around a plan for its two tiers of dimensions. */
const DIMENSION_MARGIN = DIMENSION_GAP + DIMENSION_TIER + 6;
/** Number tags: a circle for a room, a square for a piece, so the two are never confused. */
const ROOM_TAG_RADIUS = 5;
const FURNITURE_TAG = 6;
/** How far a tag that does not fit inside its piece stands off it, nearest first. */
const TAG_STANDOFFS = [2, 6];
/** The explication sits above the title block, this far in from the frame and up from the stamp. */
const EXPLICATION_INSET = 5;
const EXPLICATION_GAP = 3;
/** Between a plan's outermost dimension and the explication. */
const PLAN_CLEARANCE = 2;
/** Frame depth drawn for a window whose reveal is known: a common PVC profile. */
const WINDOW_FRAME_MM = 70;
/** Long red notes wrap at this width. */
const NOTE_WIDTH = 250;
const NOTE_LINE = TEXT * LEADING;

const n = (value: number) => Math.round(value * 100) / 100;

const escapeXml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

const line = (from: Point, to: Point, width = THIN, color = INK, dash?: string) =>
    `<line x1="${n(from.x)}" y1="${n(from.y)}" x2="${n(to.x)}" y2="${n(to.y)}" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;

const box = (x: number, y: number, width: number, height: number, attributes: string) =>
    `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" ${attributes}/>`;

const text = (
    x: number,
    y: number,
    value: string,
    {
        size = TEXT,
        anchor = "start",
        weight = 400,
        rotate,
        color,
        halo = false,
        squeeze,
    }: {
        size?: number;
        anchor?: "start" | "middle" | "end";
        weight?: number;
        rotate?: number;
        color?: string;
        /** A white edge under the letters, so a label stays legible over furniture lines. */
        halo?: boolean;
        /** Condenses the line to this width, keeping its letter height. */
        squeeze?: number;
    } = {},
) =>
    `<text x="${n(x)}" y="${n(y)}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}"${color ? ` fill="${color}"` : ""}${halo ? ` stroke="#fff" stroke-width="0.9" stroke-linejoin="round" paint-order="stroke"` : ""}${squeeze ? ` textLength="${n(squeeze)}" lengthAdjust="spacingAndGlyphs"` : ""}${rotate ? ` transform="rotate(${rotate} ${n(x)} ${n(y)})"` : ""}>${escapeXml(value)}</text>`;

/** The baseline that centres a line of capitals and figures on `y`. */
const baselineFor = (y: number, size: number) => y + size / 2;

/** Which face draws, and so how wide its letters run and how big its em must be. */
interface Lettering extends FaceMetrics {
    font?: PlanSheetFont;
}

/** How much wider a line runs at this weight than at the regular one. */
const weightWidth = (ink: Lettering, weight: number) => (weight >= 600 ? ink.bold : 1);

const estimateTextWidth = (value: string, size: number, ink: Lettering, weight = 400) =>
    (textUnits(value) * size * ink.advance * weightWidth(ink, weight)) / ink.cap;

const VOWELS = /[аеёиоуыэюяaeiouy]/i;

/**
 * Breaks a word too long for the width with a hyphen, as a draftsman would:
 * after a vowel and before a consonant where it can («поме-щения»), else
 * wherever it must.
 */
const hyphenate = (word: string, width: number, size: number, ink: Lettering) => {
    const pieces: string[] = [];
    let rest = word;
    while (rest.length > 3 && estimateTextWidth(rest, size, ink) > width) {
        let longest = rest.length - 2;
        while (longest > 2 && estimateTextWidth(`${rest.slice(0, longest)}-`, size, ink) > width)
            longest -= 1;
        // Of the syllable breaks that fit, the most even one.
        const breaks = Array.from({ length: longest - 1 }, (_, index) => index + 2).filter(
            (at) => VOWELS.test(rest[at - 1]) && !VOWELS.test(rest[at]),
        );
        const cut = breaks.length
            ? breaks.reduce((best, at) =>
                  Math.abs(2 * at - rest.length) < Math.abs(2 * best - rest.length) ? at : best,
              )
            : longest;
        pieces.push(`${rest.slice(0, cut)}-`);
        rest = rest.slice(cut);
    }
    return [...pieces, rest];
};

const wrapText = (value: string, width: number, size: number, ink: Lettering, split = false) => {
    const lines: string[] = [];
    let current = "";
    const words = value
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((word) => (split ? hyphenate(word, width, size, ink) : [word]));
    for (const word of words) {
        const next = current ? `${current} ${word}` : word;
        if (current && estimateTextWidth(next, size, ink) > width) {
            lines.push(current);
            current = word;
        } else current = next;
    }
    if (current) lines.push(current);
    return lines;
};

/** Shortens a line with an ellipsis until it fits the width. */
const ellipsize = (value: string, width: number, size: number, ink: Lettering) => {
    if (estimateTextWidth(value, size, ink) <= width) return value;
    let kept = value;
    while (kept.length > 1 && estimateTextWidth(`${kept}…`, size, ink) > width)
        kept = kept.slice(0, -1);
    return `${kept.trimEnd()}…`;
};

/** Square millimetres to the tenths of a square metre an explication row shows. */
const areaTenths = (squareMillimeters: number) => Math.round(squareMillimeters / 100_000);
const formatTenths = (tenths: number) => (tenths / 10).toFixed(1).replace(".", ",");

const overlaps = (a: PaperBox, b: PaperBox) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const overlapArea = (a: PaperBox, b: PaperBox) =>
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

const around = (point: Point, halfWidth: number, halfHeight = halfWidth): PaperBox => ({
    left: point.x - halfWidth,
    top: point.y - halfHeight,
    right: point.x + halfWidth,
    bottom: point.y + halfHeight,
});

const grow = (area: PaperBox, by: number): PaperBox => ({
    left: area.left - by,
    top: area.top - by,
    right: area.right + by,
    bottom: area.bottom + by,
});

const centreOf = (area: PaperBox): Point => ({
    x: (area.left + area.right) / 2,
    y: (area.top + area.bottom) / 2,
});

/** Whether a box lies within the union of areas, judged at its corners, edge midpoints and centre. */
const within = (area: PaperBox, areas: PaperBox[]) => {
    const xs = [area.left, (area.left + area.right) / 2, area.right];
    const ys = [area.top, (area.top + area.bottom) / 2, area.bottom];
    return xs.every((x) =>
        ys.every((y) =>
            areas.some(
                (candidate) =>
                    x >= candidate.left - 0.01 &&
                    x <= candidate.right + 0.01 &&
                    y >= candidate.top - 0.01 &&
                    y <= candidate.bottom + 0.01,
            ),
        ),
    );
};

/* Title block ------------------------------------------------------------ */

/** The designer's GOST form: the plan's name and, on plans, its scale are filled in. */
const drawStamp = (right: number, bottom: number, name: string, ink: Lettering, scale?: number) => {
    const x = right - STAMP_WIDTH_MM;
    const y = bottom - STAMP_HEIGHT_MM;
    const parts: string[] = [
        box(
            x,
            y,
            STAMP_WIDTH_MM,
            STAMP_HEIGHT_MM,
            `fill="#fff" stroke="${INK}" stroke-width="${MAIN}"`,
        ),
    ];
    const across = (at: number, from: number, to: number, width = THIN) =>
        parts.push(line({ x: x + from, y: y + at }, { x: x + to, y: y + at }, width));
    const down = (at: number, from: number, to: number, width = MAIN) =>
        parts.push(line({ x: x + at, y: y + from }, { x: x + at, y: y + to }, width));

    // Revision columns, eleven 5 mm rows.
    down(7, 0, 25);
    [17, 40, 55, 65].forEach((at) => down(at, 0, STAMP_HEIGHT_MM));
    for (let row = 1; row < 11; row += 1)
        across(row * 5, 0, 65, row === 4 || row === 5 ? MAIN : THIN);
    down(135, 0, STAMP_HEIGHT_MM);
    across(15, 65, 185, MAIN);
    across(40, 65, 185, MAIN);
    across(20, 135, 185);
    across(35, 135, 185);
    down(140, 20, 35, THIN);
    down(145, 20, 35, THIN);
    down(150, 15, 35, MAIN);
    down(167, 15, 35, MAIN);
    down(155, 35, 40, THIN);

    // Labels sit centred in their 5 mm rows, in the smallest GOST height; a wide
    // fallback face is condensed into the narrow columns rather than made smaller.
    const fitted = (value: string, width: number) =>
        estimateTextWidth(value, SMALL, ink) > width ? width : undefined;
    const label = (cx: number, row: number, value: string, cell: number) =>
        parts.push(
            text(x + cx, baselineFor(y + row, SMALL), value, {
                size: SMALL,
                anchor: "middle",
                squeeze: fitted(value, cell - 1),
            }),
        );
    label(3.5, 22.5, "Изм.", 7);
    label(12, 22.5, "Лист", 10);
    label(28.5, 22.5, "№ докум.", 23);
    label(47.5, 22.5, "Подп.", 15);
    label(60, 22.5, "Дата", 10);
    ["Разраб.", "Пров.", "Т.контр.", "", "Н.контр.", "Утв."].forEach((value, index) => {
        if (value)
            parts.push(
                text(x + 1, baselineFor(y + 27.5 + index * 5, SMALL), value, {
                    size: SMALL,
                    squeeze: fitted(value, 15.5),
                }),
            );
    });
    label(142.5, 17.5, "Лит.", 15);
    label(158.5, 17.5, "Масса", 17);
    label(176, 17.5, "Масштаб", 18);
    label(145, 37.5, "Лист", 20);
    label(170, 37.5, "Листов", 30);

    // Where the sample has the project's name, the plan's name goes, in title letters.
    const nameWidth = 66;
    const titleLines = wrapText(name, nameWidth, TITLE, ink);
    const nameSize =
        titleLines.length <= 2 &&
        titleLines.every((value) => estimateTextWidth(value, TITLE, ink) <= nameWidth)
            ? TITLE
            : HEADING;
    const nameLines = wrapText(name, nameWidth, nameSize, ink);
    const lead = nameSize * LEADING;
    const first = baselineFor(y + 27.5 - ((nameLines.length - 1) * lead) / 2, nameSize);
    nameLines.forEach((value, index) =>
        parts.push(
            text(x + 100, first + index * lead, value, { size: nameSize, anchor: "middle" }),
        ),
    );
    if (scale)
        parts.push(
            text(x + 176, baselineFor(y + 27.5, HEADING), `1:${scale}`, {
                size: HEADING,
                anchor: "middle",
            }),
        );
    return parts.join("");
};

const frameFor = (width: number, height: number) => ({
    left: FRAME_LEFT_MM,
    top: FRAME_MARGIN_MM,
    right: width - FRAME_MARGIN_MM,
    bottom: height - FRAME_MARGIN_MM,
});
type Frame = ReturnType<typeof frameFor>;

const wrapSheet = (
    name: string,
    width: number,
    height: number,
    content: string,
    ink: Lettering,
    scale?: number,
): PlanSheet => {
    const frame = frameFor(width, height);
    // Everything was laid out in GOST letter heights; the face decides the em that gives them.
    const lettered = (markup: string) =>
        markup.replace(
            / font-size="([\d.]+)"/g,
            (_, height: string) => ` font-size="${n(Number(height) / ink.cap)}"`,
        );
    const svg = [
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(sheetFontStack(ink.font))}" fill="${INK}">`,
        `<title>${escapeXml(name)}</title>`,
        ink.font
            ? `<defs><style><![CDATA[${ink.font.css.replace(/]]>/g, "")}]]></style></defs>`
            : "",
        `<rect width="${width}" height="${height}" fill="#fff"/>`,
        lettered(content),
        box(
            frame.left,
            frame.top,
            frame.right - frame.left,
            frame.bottom - frame.top,
            `fill="none" stroke="${INK}" stroke-width="${MAIN}"`,
        ),
        lettered(drawStamp(frame.right, frame.bottom, name, ink, scale)),
        `</svg>`,
    ].join("");
    return { name, width, height, svg };
};

/* Plan geometry ---------------------------------------------------------- */

interface PlanView {
    /** Paper millimetres for a plan point. */
    at: (point: Point) => Point;
    /** Paper millimetres for a plan length. */
    size: (length: number) => number;
    thickness: number;
    /** Plan millimetres per paper millimetre: 50 at 1:50. */
    scale: number;
}

interface PlanLayout {
    width: number;
    height: number;
    scale: number;
    origin: Point;
}

interface Size {
    width: number;
    height: number;
}

const roomExtent = (room: Room) => {
    const thickness = room.wallThickness ?? 100;
    return {
        thickness,
        width: room.width + 2 * thickness,
        depth: room.depth + 2 * thickness,
    };
};

/** Where the explication goes: on the right, straight above the title block. */
const explicationBox = (frame: Frame, block: Size): PaperBox => {
    const right = frame.right - EXPLICATION_INSET;
    const bottom = frame.bottom - STAMP_HEIGHT_MM - EXPLICATION_GAP;
    return { left: right - block.width, top: bottom - block.height, right, bottom };
};

/**
 * The orientation, scale and place that show this plan largest. The plan and
 * its dimensions keep clear of the title block and of the explication above
 * it, standing either over the explication or beside it, whichever is bigger.
 */
const choosePlanLayout = (room: Room, block: Size): PlanLayout => {
    const { thickness, width, depth } = roomExtent(room);
    const candidates = [
        { width: A3_LONG_MM, height: A3_SHORT_MM },
        { width: A3_SHORT_MM, height: A3_LONG_MM },
    ].flatMap((sheet) => {
        const frame = frameFor(sheet.width, sheet.height);
        const table = explicationBox(frame, block);
        const areas: PaperBox[] = [
            {
                left: frame.left,
                top: frame.top,
                right: frame.right,
                bottom: table.top - PLAN_CLEARANCE,
            },
            {
                left: frame.left,
                top: frame.top,
                right: table.left - PLAN_CLEARANCE,
                bottom: frame.bottom - STAMP_HEIGHT_MM,
            },
        ];
        return areas.map((area) => {
            const inner = {
                left: area.left + DIMENSION_MARGIN,
                top: area.top + DIMENSION_MARGIN,
                right: area.right - DIMENSION_MARGIN,
                bottom: area.bottom - DIMENSION_MARGIN,
            };
            const across = inner.right - inner.left;
            const down = inner.bottom - inner.top;
            return {
                sheet,
                inner,
                scale: PLAN_SCALES.find(
                    (candidate) => width / candidate <= across && depth / candidate <= down,
                ),
                // Paper per plan millimetre at best: ranks places for a plan no scale fits.
                room: Math.min(across / width, down / depth),
            };
        });
    });
    const fitting = candidates.flatMap((candidate) =>
        candidate.scale === undefined ? [] : [{ ...candidate, scale: candidate.scale }],
    );
    const best = fitting.length
        ? fitting.reduce((winner, candidate) =>
              candidate.scale < winner.scale ? candidate : winner,
          )
        : candidates.reduce((winner, candidate) =>
              candidate.room > winner.room ? candidate : winner,
          );
    const scale = best.scale ?? PLAN_SCALES[PLAN_SCALES.length - 1];
    return {
        width: best.sheet.width,
        height: best.sheet.height,
        scale,
        origin: {
            x: (best.inner.left + best.inner.right - width / scale) / 2 + thickness / scale,
            y: (best.inner.top + best.inner.bottom - depth / scale) / 2 + thickness / scale,
        },
    };
};

const toView = (room: Room, layout: PlanLayout): PlanView => ({
    at: (point) => ({
        x: layout.origin.x + point.x / layout.scale,
        y: layout.origin.y + point.y / layout.scale,
    }),
    size: (length) => length / layout.scale,
    thickness: room.wallThickness ?? 100,
    scale: layout.scale,
});

const paperOfRect = (rect: Rect, view: PlanView): PaperBox => {
    const corner = view.at(rect);
    return {
        left: corner.x,
        top: corner.y,
        right: corner.x + view.size(rect.width),
        bottom: corner.y + view.size(rect.depth),
    };
};

const paperOfBounds = (bounds: PaperBox, view: PlanView): PaperBox => {
    const start = view.at({ x: bounds.left, y: bounds.top });
    const end = view.at({ x: bounds.right, y: bounds.bottom });
    return { left: start.x, top: start.y, right: end.x, bottom: end.y };
};

/** The outside of the wall: the clear contour pushed out by one wall thickness. */
const outerContour = (room: Room, thickness: number): Point[] =>
    getDrawRoomWallFaceContours(getRoomVertices(room), 2 * thickness)?.outerFaceContour ?? [];

const pathOf = (points: Point[]) =>
    `M${points.map((point) => `${n(point.x)} ${n(point.y)}`).join("L")}Z`;

const along = (segment: Segment, offset: number): Point => {
    const unitX = (segment.end.x - segment.start.x) / segment.length;
    const unitY = (segment.end.y - segment.start.y) / segment.length;
    return { x: segment.start.x + unitX * offset, y: segment.start.y + unitY * offset };
};

const shift = (point: Point, normal: Point, distance: number): Point => ({
    x: point.x + normal.x * distance,
    y: point.y + normal.y * distance,
});

/** How far an opening's aperture reaches to each side of its segment line. */
const apertureDepth = (room: Room, opening: DoorOpening | WindowOpening) => {
    const partitionId = "partitionId" in opening ? opening.partitionId : undefined;
    if (partitionId) {
        const thickness =
            room.partitions?.find((partition) => partition.id === partitionId)?.thickness ?? 100;
        return { inside: thickness / 2, outside: thickness / 2 };
    }
    return { inside: 0, outside: room.wallThickness ?? 100 };
};

const drawWalls = (room: Room, view: PlanView) => {
    const inner = getRoomVertices(room).map(view.at);
    const outer = outerContour(room, view.thickness).map(view.at);
    const parts = [
        `<path d="${pathOf(outer)}${pathOf(inner)}" fill="${BEARING_FILL}" fill-rule="evenodd" stroke="${INK}" stroke-width="${MAIN}"/>`,
    ];
    getRoomBoundarySegments(room)
        .filter((segment) => room.nonBearingWalls?.includes(segment.id))
        .forEach((segment) => {
            const outward = { x: -segment.inwardNormal.x, y: -segment.inwardNormal.y };
            const corners = [
                segment.start,
                segment.end,
                shift(segment.end, outward, view.thickness),
                shift(segment.start, outward, view.thickness),
            ].map(view.at);
            parts.push(
                `<path d="${pathOf(corners)}" fill="${NON_BEARING_FILL}" stroke="${INK}" stroke-width="${THIN}"/>`,
            );
        });
    getPartitionMaterial(room).forEach(({ rect, loadBearing }) => {
        const corner = view.at(rect);
        parts.push(
            box(
                corner.x,
                corner.y,
                view.size(rect.width),
                view.size(rect.depth),
                `fill="${loadBearing ? BEARING_FILL : NON_BEARING_FILL}" stroke="${INK}" stroke-width="${THIN}"`,
            ),
        );
    });
    return parts.join("");
};

const drawAperture = (room: Room, view: PlanView, opening: DoorOpening | WindowOpening) => {
    const segment = getRoomSegment(room, opening);
    if (!segment) return { segment: null, svg: "" };
    const { inside, outside } = apertureDepth(room, opening);
    const from = along(segment, opening.offset);
    const to = along(segment, opening.offset + opening.width);
    const corners = [
        shift(from, segment.inwardNormal, inside),
        shift(to, segment.inwardNormal, inside),
        shift(to, segment.inwardNormal, -outside),
        shift(from, segment.inwardNormal, -outside),
    ].map(view.at);
    return {
        segment,
        svg: `<path d="${pathOf(corners)}" fill="#fff" stroke="none"/>${line(corners[0], corners[3], MAIN)}${line(corners[1], corners[2], MAIN)}`,
    };
};

/**
 * A window as GOST 21.201 draws it: both wall faces and the frame between.
 * With the reveal measured, the frame stands at that depth from the room's
 * face, since that is what the reveal is: the wall plane to the window.
 */
const drawWindow = (room: Room, view: PlanView, window: WindowOpening) => {
    const { segment, svg } = drawAperture(room, view, window);
    if (!segment) return "";
    const outside = apertureDepth(room, window).outside;
    const from = along(segment, window.offset);
    const to = along(segment, window.offset + window.width);
    const across = (depth: number, width: number) =>
        line(
            view.at(shift(from, segment.inwardNormal, -depth)),
            view.at(shift(to, segment.inwardNormal, -depth)),
            width,
        );
    if (window.revealDepth === undefined)
        return (
            svg +
            [0, 0.5, 1].map((part) => across(outside * part, part === 0.5 ? MAIN : THIN)).join("")
        );
    // The drawn wall may be thinner than the real one: the reveal wins, the frame narrows.
    const thinnest = Math.min(outside, Math.max(20, view.scale * 0.6));
    const at = Math.min(Math.max(window.revealDepth, 0), outside - thinnest);
    const frame = Math.min(WINDOW_FRAME_MM, outside - at);
    return (
        svg +
        across(0, THIN) +
        across(outside, THIN) +
        across(at, THIN) +
        across(at + frame / 2, MAIN) +
        across(at + frame, THIN)
    );
};

const drawLeaf = (view: PlanView, hinge: Point, free: Point, normal: Point, depth: number) => {
    const open = shift(hinge, normal, depth);
    const [start, end, tip] = [hinge, open, free].map(view.at);
    const radius = n(view.size(depth));
    const sweep = (end.x - start.x) * (tip.y - start.y) - (end.y - start.y) * (tip.x - start.x) > 0;
    return (
        line(start, end, MAIN) +
        `<path d="M${n(end.x)} ${n(end.y)}A${radius} ${radius} 0 0 ${sweep ? 1 : 0} ${n(tip.x)} ${n(tip.y)}" fill="none" stroke="${INK}" stroke-width="${THIN}"/>`
    );
};

const swingNormal = (door: DoorOpening, segment: Segment): Point =>
    door.swingDirection === "outward"
        ? { x: -segment.inwardNormal.x, y: -segment.inwardNormal.y }
        : segment.inwardNormal;

const drawDoor = (room: Room, view: PlanView, door: DoorOpening) => {
    const { segment, svg } = drawAperture(room, view, door);
    if (!segment) return "";
    const depth = apertureDepth(room, door);
    const reach = door.swingDirection === "outward" ? depth.outside : depth.inside;
    const normal = swingNormal(door, segment);
    const base = (offset: number) => shift(along(segment, offset), normal, reach);
    const start = base(door.offset);
    const end = base(door.offset + door.width);
    if (!isHingedDoor(door)) {
        const mid = apertureDepth(room, door);
        const centre = (mid.inside - mid.outside) / 2;
        return (
            svg +
            line(
                view.at(shift(along(segment, door.offset), segment.inwardNormal, centre)),
                view.at(
                    shift(along(segment, door.offset + door.width), segment.inwardNormal, centre),
                ),
                MAIN,
            )
        );
    }
    const leaf = getDoorOpeningDepth(door);
    if (door.doorKind === "swing-double") {
        // Each leaf is half the opening; a deeper saved clearance must not stretch it.
        const half = door.width / 2;
        const middle = base(door.offset + half);
        return (
            svg +
            drawLeaf(view, start, middle, normal, half) +
            drawLeaf(view, end, middle, normal, half)
        );
    }
    const [hinge, free] = door.hinge === "end" ? [end, start] : [start, end];
    return svg + drawLeaf(view, hinge, free, normal, leaf);
};

const radiatorAreas = (room: Room, view: PlanView) =>
    (room.radiators ?? []).map((radiator) => paperOfRect(getRadiatorBody(radiator, room), view));

const drawRadiators = (room: Room, view: PlanView) =>
    radiatorAreas(room, view)
        .map((area) =>
            box(
                area.left,
                area.top,
                area.right - area.left,
                area.bottom - area.top,
                `fill="${RADIATOR_FILL}" stroke="${RED}" stroke-width="${RADIATOR_LINE}"`,
            ),
        )
        .join("");

/** The square each hinged leaf sweeps, so labels keep out of door swings. */
const doorSwingAreas = (room: Room, view: PlanView) =>
    room.doors.filter(isHingedDoor).flatMap((door) => {
        const segment = getRoomSegment(room, door);
        if (!segment) return [];
        const depth = apertureDepth(room, door);
        const reach = door.swingDirection === "outward" ? depth.outside : depth.inside;
        const normal = swingNormal(door, segment);
        const corners = [door.offset, door.offset + door.width].flatMap((offset) => {
            const base = shift(along(segment, offset), normal, reach);
            return [base, shift(base, normal, getDoorOpeningDepth(door))].map(view.at);
        });
        const xs = corners.map((point) => point.x);
        const ys = corners.map((point) => point.y);
        return [
            {
                left: Math.min(...xs),
                top: Math.min(...ys),
                right: Math.max(...xs),
                bottom: Math.max(...ys),
            },
        ];
    });

/* Dimensions ------------------------------------------------------------- */

/** Where a dimension's figure stands on its line: the middle, moved `slide` along the line. */
const dimensionFigureAt = (a: Point, b: Point, slide: number): Point => {
    const horizontal = a.y === b.y;
    return {
        x: (a.x + b.x) / 2 + (horizontal ? slide : 0),
        y: (a.y + b.y) / 2 + (horizontal ? 0 : slide),
    };
};

/** Where a dimension's figure lands: on the paper's upper or left side of its line. */
const dimensionLabel = (a: Point, b: Point, value: string, ink: Lettering, slide = 0): PaperBox => {
    const middle = dimensionFigureAt(a, b, slide);
    const half = estimateTextWidth(value, SMALL, ink) / 2;
    const reach = DIM_TEXT_GAP + SMALL + 0.4;
    return a.y === b.y
        ? { left: middle.x - half, right: middle.x + half, top: middle.y - reach, bottom: middle.y }
        : {
              left: middle.x - reach,
              right: middle.x,
              top: middle.y - half,
              bottom: middle.y + half,
          };
};

const drawDimension = (
    from: Point,
    to: Point,
    normal: Point,
    distance: number,
    value: string,
    ink: Lettering,
    {
        extensionFrom = 0,
        raised = false,
        halo = false,
        slide = 0,
    }: {
        extensionFrom?: number;
        raised?: boolean;
        halo?: boolean;
        /** Moves the figure along the line from its middle, past whatever covers the middle. */
        slide?: number;
    } = {},
) => {
    const a = shift(from, normal, distance);
    const b = shift(to, normal, distance);
    const horizontal = from.y === to.y;
    const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    const half = DIM_TICK / 2;
    const tick = (point: Point) =>
        line(
            { x: point.x - half, y: point.y + half },
            { x: point.x + half, y: point.y - half },
            MAIN,
        );
    const parts = [
        line(a, b),
        tick(a),
        tick(b),
        line(shift(from, normal, extensionFrom), shift(a, normal, DIM_EXTENSION_OVERSHOOT)),
        line(shift(to, normal, extensionFrom), shift(b, normal, DIM_EXTENSION_OVERSHOOT)),
    ];
    const middle = dimensionFigureAt(a, b, slide);
    // A value wider than its span sits just beyond the line, clear of the next one.
    const narrow = estimateTextWidth(value, SMALL, ink) > length;
    const lift = (narrow && raised ? 3.2 : 0) + DIM_TEXT_GAP;
    parts.push(
        horizontal
            ? text(middle.x, middle.y - lift, value, { size: SMALL, anchor: "middle", halo })
            : text(middle.x - lift, middle.y, value, {
                  size: SMALL,
                  anchor: "middle",
                  rotate: -90,
                  halo,
              }),
    );
    return parts.join("");
};

/** Two tiers along each outer side: wall pieces and openings, then the side's clear length. */
const drawExteriorDimensions = (room: Room, view: PlanView, ink: Lettering) =>
    getRoomBoundarySegments(room)
        .map((segment) => {
            const openings = [...room.doors, ...room.windows]
                .filter((opening) => {
                    if ("partitionId" in opening && opening.partitionId) return false;
                    return getRoomSegment(room, opening)?.id === segment.id;
                })
                .sort((first, second) => first.offset - second.offset);
            const outward = { x: -segment.inwardNormal.x, y: -segment.inwardNormal.y };
            const stops = [
                0,
                ...openings.flatMap((opening) => [opening.offset, opening.offset + opening.width]),
                segment.length,
            ].filter((value, index, all) => index === 0 || value > all[index - 1]);
            const paperPoint = (offset: number) =>
                shift(view.at(along(segment, offset)), outward, view.size(view.thickness));
            const parts: string[] = [];
            const firstTier = DIMENSION_GAP;
            if (openings.length) {
                stops.slice(0, -1).forEach((stop, index) => {
                    parts.push(
                        drawDimension(
                            paperPoint(stop),
                            paperPoint(stops[index + 1]),
                            outward,
                            firstTier,
                            String(Math.round(stops[index + 1] - stop)),
                            ink,
                            { extensionFrom: DIM_EXTENSION_OFFSET, raised: index % 2 === 1 },
                        ),
                    );
                });
            }
            parts.push(
                drawDimension(
                    paperPoint(0),
                    paperPoint(segment.length),
                    outward,
                    openings.length ? firstTier + DIMENSION_TIER : firstTier,
                    String(Math.round(segment.length)),
                    ink,
                    { extensionFrom: DIM_EXTENSION_OFFSET },
                ),
            );
            return parts.join("");
        })
        .join("");

const edgeLength = (edge: RegionClearEdge) =>
    Math.abs(edge.end.x - edge.start.x) + Math.abs(edge.end.y - edge.start.y);

const longestEdge = (region: DrawRoomRegion, horizontal: boolean) =>
    region.clearEdges
        .filter((edge) => (edge.start.y === edge.end.y) === horizontal)
        .sort((first, second) => edgeLength(second) - edgeLength(first))[0];

/** Keeps a room's dimension line and figure this far off furniture and tags. */
const DIMENSION_CLEARANCE = 0.8;
/** What a figure hidden under something costs, against millimetres of line crossing it. */
const COVERED_LABEL = 100;

/**
 * Closer to a wall than the usual inset a room's line goes only to keep clear
 * of things: in a small room the tag and the door swings fill the middle.
 * Each millimetre nearer costs as much as this much line over something.
 */
const ROOM_DIMENSION_MIN_INSET = 2;
const ROOM_DIMENSION_NEAR_WALL_COST = 0.5;
/** A figure slides along its line in these steps, keeping this far clear of the ticks. */
const DIMENSION_SLIDE_STEP = 1;
const DIMENSION_SLIDE_END = 1.5;
/** What a millimetre of sliding costs, against a millimetre of line over something. */
const DIMENSION_SLIDE_COST = 0.1;
/** A room's figure keeps this far inside the room's faces. */
const DIMENSION_WALL_CLEARANCE = 0.5;

/** A room's clear size, placed: the line `inset` in from the face it measures. */
interface RoomDimension {
    from: Point;
    to: Point;
    inward: Point;
    value: string;
    inset: number;
    /** How far the figure stands from the middle of its line, along it. */
    slide: number;
    cost: number;
    /** Whether something lies over the figure wherever it goes on this line. */
    covered: boolean;
}

/**
 * What a room's dimensions keep clear of, by drawing order. Furniture, door
 * swings and radiators lie beneath the figures, which stay legible over them
 * on their halo; tags and other figures lie above them and would hide them.
 */
interface DimensionObstacles {
    beneath: PaperBox[];
    above: PaperBox[];
}

/** The obstacles as a room's dimensions must keep clear of them. */
const dimensionObstacles = ({ beneath, above }: DimensionObstacles): DimensionObstacles => ({
    beneath: beneath.map((area) => grow(area, DIMENSION_CLEARANCE)),
    above: above.map((area) => grow(area, DIMENSION_CLEARANCE)),
});

/**
 * A room's clear width or depth, wall to wall, along its longest face. The
 * line keeps near its wall unless furniture, a door swing or a tag is in the
 * way; then it takes the free strip across the room nearest a wall, and its
 * figure slides along it past whatever covers the middle, so it stays
 * readable. Line and figure both stay inside the room: a room too small for
 * them gets no inner dimension rather than one drawn over its wall.
 */
const placeRoomDimension = (
    region: DrawRoomRegion,
    horizontal: boolean,
    view: PlanView,
    ink: Lettering,
    { beneath, above }: DimensionObstacles,
): RoomDimension | null => {
    const blocked = [...beneath, ...above];
    const edge = longestEdge(region, horizontal);
    if (!edge) return null;
    const value = String(Math.round(edgeLength(edge)));
    const from = view.at(edge.start);
    const to = view.at(edge.end);
    const clear = region.clearRects.map((rect) => paperOfBounds(rect, view));
    const reach = view.size(
        horizontal
            ? region.bounds.bottom - region.bounds.top
            : region.bounds.right - region.bounds.left,
    );
    const fromWall = (inset: number) => Math.min(inset, reach - inset);
    const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    const play = (length - estimateTextWidth(value, SMALL, ink)) / 2 - DIMENSION_SLIDE_END;
    // Nearest the middle first.
    const slides = [0];
    for (let step = DIMENSION_SLIDE_STEP; step <= play; step += DIMENSION_SLIDE_STEP)
        slides.push(step, -step);
    const evaluate = (inset: number) => {
        const a = shift(from, edge.inward, inset);
        const b = shift(to, edge.inward, inset);
        const span: PaperBox = {
            left: Math.min(a.x, b.x),
            top: Math.min(a.y, b.y),
            right: Math.max(a.x, b.x),
            bottom: Math.max(a.y, b.y),
        };
        // An L-shaped room: a line pushed past its notch would leave the room.
        if (!within(span, clear)) return null;
        // The figure nearest the middle that stays in the room and clear of things,
        // else the one hidden by the fewest of them, then lying over the fewest.
        let inside: number | undefined;
        let fewest = Number.POSITIVE_INFINITY;
        let free: number | undefined;
        for (const slide of slides) {
            const label = dimensionLabel(a, b, value, ink, slide);
            if (!within(grow(label, DIMENSION_WALL_CLEARANCE), clear)) continue;
            const hiding = above.filter((obstacle) => overlaps(obstacle, label)).length;
            const under = beneath.filter((obstacle) => overlaps(obstacle, label)).length;
            if (!hiding && !under) {
                free = slide;
                break;
            }
            const rank = hiding * (blocked.length + 1) + under;
            if (rank < fewest) {
                fewest = rank;
                inside = slide;
            }
        }
        // Hidden is worse than lying over furniture.
        const hidden = fewest > blocked.length;
        inside ??= free;
        if (inside === undefined) return null;
        // Paper millimetres of line over things, so clipping a bedside table's
        // corner beats running the length of a bed; a covered figure is worst.
        const crossed = blocked.reduce(
            (sum, obstacle) =>
                sum +
                (overlaps(obstacle, span)
                    ? horizontal
                        ? Math.min(span.right, obstacle.right) - Math.max(span.left, obstacle.left)
                        : Math.min(span.bottom, obstacle.bottom) - Math.max(span.top, obstacle.top)
                    : 0),
            0,
        );
        const nearWall =
            Math.max(0, ROOM_DIMENSION_INSET - fromWall(inset)) * ROOM_DIMENSION_NEAR_WALL_COST;
        return free === undefined
            ? {
                  inset,
                  slide: inside,
                  cost: crossed + nearWall + (hidden ? 2 : 1) * COVERED_LABEL,
                  covered: true,
              }
            : {
                  inset,
                  slide: free,
                  cost: crossed + nearWall + Math.abs(free) * DIMENSION_SLIDE_COST,
                  covered: false,
              };
    };
    // The usual places first, so a room with nothing in the way keeps its line there.
    const insets: number[] = [];
    for (
        let inset = ROOM_DIMENSION_INSET;
        inset <= Math.max(ROOM_DIMENSION_INSET, reach - ROOM_DIMENSION_INSET);
        inset += ROOM_DIMENSION_STEP
    )
        insets.push(inset);
    for (
        let inset = ROOM_DIMENSION_MIN_INSET;
        inset <= reach - ROOM_DIMENSION_MIN_INSET;
        inset += 1
    )
        if (fromWall(inset) < ROOM_DIMENSION_INSET) insets.push(inset);
    const best = insets.reduce<NonNullable<ReturnType<typeof evaluate>> | null>((winner, inset) => {
        const candidate = evaluate(inset);
        if (!candidate) return winner;
        return !winner ||
            candidate.cost < winner.cost - 0.01 ||
            (Math.abs(candidate.cost - winner.cost) <= 0.01 &&
                fromWall(candidate.inset) < fromWall(winner.inset))
            ? candidate
            : winner;
    }, null);
    return best && { from, to, inward: edge.inward, value, ...best };
};

/** What a placed dimension's line and figure take on the paper. */
const roomDimensionAreas = (
    { from, to, inward, inset, value, slide }: RoomDimension,
    ink: Lettering,
) => {
    const a = shift(from, inward, inset);
    const b = shift(to, inward, inset);
    return {
        line: grow(
            {
                left: Math.min(a.x, b.x),
                top: Math.min(a.y, b.y),
                right: Math.max(a.x, b.x),
                bottom: Math.max(a.y, b.y),
            },
            THIN,
        ),
        label: dimensionLabel(a, b, value, ink, slide),
    };
};

/**
 * Each room's clear width and depth. Every room gets them, a lone one too;
 * the depth keeps its figure off the width's line and figure.
 */
const placeRoomDimensions = (
    region: DrawRoomRegion,
    view: PlanView,
    ink: Lettering,
    { beneath, above }: DimensionObstacles,
) =>
    [true, false].reduce<RoomDimension[]>((placed, horizontal) => {
        const areas = placed.map((dimension) => roomDimensionAreas(dimension, ink));
        const taken = dimensionObstacles({
            beneath: areas.map((area) => area.line),
            above: areas.map((area) => area.label),
        });
        const dimension = placeRoomDimension(region, horizontal, view, ink, {
            beneath: [...beneath, ...taken.beneath],
            above: [...above, ...taken.above],
        });
        return dimension ? [...placed, dimension] : placed;
    }, []);

const drawRoomDimensions = (dimensions: RoomDimension[], ink: Lettering) =>
    dimensions
        .map(({ from, to, inward, inset, value, slide }) =>
            drawDimension(from, to, inward, inset, value, ink, {
                extensionFrom: Math.max(0, inset - 2),
                halo: true,
                slide,
            }),
        )
        .join("");

/* Tags ------------------------------------------------------------------- */

const regionCentre = (region: DrawRoomRegion): Point => ({
    x: (region.labelBounds.left + region.labelBounds.right) / 2,
    y: (region.labelBounds.top + region.labelBounds.bottom) / 2,
});

const roomTag = (centre: Point, number: number, radius = ROOM_TAG_RADIUS, size = HEADING) =>
    `<circle cx="${n(centre.x)}" cy="${n(centre.y)}" r="${radius}" fill="#fff" stroke="${INK}" stroke-width="${THIN}"/>` +
    text(centre.x, baselineFor(centre.y, size), String(number), { size, anchor: "middle" });

const areaLabel = (region: DrawRoomRegion) =>
    `S: ${formatTenths(areaTenths(region.areaSquareMillimeters))} м²`;
const heightLabel = () =>
    `H: ${(CEILING_HEIGHT_MM / 1000).toLocaleString("ru-RU", { minimumFractionDigits: 2 })} м`;

/** How a room's tag is drawn: its circle and, on the measurement plan, its area and height. */
interface RoomTagStyle {
    radius: number;
    /** The number's letter height. */
    size: number;
    /** The area and height lines: their letter height, and whether they stand beside the circle. */
    figures?: { size: number; beside: boolean };
    /**
     * What drawing the tag this way rather than in full costs, against
     * millimetres of the room's dimension lines run under it.
     */
    cost: number;
}

/** From the circle to the area line's capitals below it, and to the lines beside it. */
const ROOM_FIGURES_GAP = 2;
const ROOM_FIGURES_BESIDE = 1.5;

/**
 * The measurement plan's tags, from the full one down to what still fits a
 * small room: the area and height under the circle, then beside it, then in
 * small letters, then the number alone in ever smaller circles. Dropping the
 * area and height costs the most, though the explication lists every area
 * anyway. The smallest is the legend's.
 */
const MEASUREMENT_TAG_STYLES: RoomTagStyle[] = [
    { radius: ROOM_TAG_RADIUS, size: HEADING, figures: { size: TEXT, beside: false }, cost: 0 },
    { radius: ROOM_TAG_RADIUS, size: HEADING, figures: { size: TEXT, beside: true }, cost: 2 },
    { radius: ROOM_TAG_RADIUS, size: HEADING, figures: { size: SMALL, beside: false }, cost: 4 },
    { radius: ROOM_TAG_RADIUS, size: HEADING, figures: { size: SMALL, beside: true }, cost: 6 },
    { radius: ROOM_TAG_RADIUS, size: HEADING, cost: 15 },
    { radius: 3.5, size: TEXT, cost: 20 },
    { radius: 2.8, size: SMALL, cost: 25 },
];
/** The furniture plan's tags carry the number only. */
const FURNITURE_TAG_STYLES = MEASUREMENT_TAG_STYLES.filter((style) => !style.figures);

/** Where a tag's area and height lines go, by their baselines. */
const roomTagLines = (region: DrawRoomRegion, centre: Point, style: RoomTagStyle) => {
    if (!style.figures) return [];
    const { size, beside } = style.figures;
    const values = [areaLabel(region), heightLabel()];
    // Beside the circle the two lines are centred on it; under it they hang from it.
    const x = beside ? centre.x + style.radius + ROOM_FIGURES_BESIDE : centre.x;
    const first = beside
        ? baselineFor(centre.y, size) - (size * LEADING) / 2
        : centre.y + style.radius + ROOM_FIGURES_GAP + size;
    return values.map((value, index) => ({ value, x, y: first + index * size * LEADING }));
};

/** What a room tag covers, with its area and height lines when it carries them. */
const roomTagArea = (
    region: DrawRoomRegion,
    centre: Point,
    style: RoomTagStyle,
    ink: Lettering,
): PaperBox => {
    const circle = around(centre, style.radius + 0.5);
    if (!style.figures) return circle;
    const lines = roomTagLines(region, centre, style);
    const { size, beside } = style.figures;
    const widest = Math.max(...lines.map((entry) => estimateTextWidth(entry.value, size, ink)));
    const last = lines[lines.length - 1].y + 1;
    return beside
        ? {
              left: circle.left,
              top: Math.min(circle.top, lines[0].y - size - 0.5),
              right: lines[0].x + widest + 0.5,
              bottom: Math.max(circle.bottom, last),
          }
        : {
              left: Math.min(circle.left, centre.x - widest / 2 - 0.5),
              top: circle.top,
              right: Math.max(circle.right, centre.x + widest / 2 + 0.5),
              bottom: last,
          };
};

interface RoomTagPlacement {
    centre: Point;
    style: RoomTagStyle;
    area: PaperBox;
    /** For a tag standing outside a room too small for it: the point in the room it is tied to. */
    leader?: Point;
}

const drawRoomTag = (region: DrawRoomRegion, number: number, placement: RoomTagPlacement) => {
    const { centre, style, leader } = placement;
    const anchor = style.figures?.beside ? "start" : "middle";
    // The leader runs from a dot in the room to the circle's edge.
    const tie = (to: Point) => {
        const reach = Math.hypot(to.x - centre.x, to.y - centre.y) || 1;
        const edge = {
            x: centre.x + ((to.x - centre.x) * style.radius) / reach,
            y: centre.y + ((to.y - centre.y) * style.radius) / reach,
        };
        return line(to, edge) + `<circle cx="${n(to.x)}" cy="${n(to.y)}" r="0.45" fill="${INK}"/>`;
    };
    return (
        (leader ? tie(leader) : "") +
        roomTag(centre, number, style.radius, style.size) +
        roomTagLines(region, centre, style)
            .map((entry) =>
                text(entry.x, entry.y, entry.value, { size: style.figures?.size, anchor }),
            )
            .join("")
    );
};

/** Tag positions are tried on this grid, nearest the middle of the room first. */
const ROOM_TAG_STEP = 2;
/** A tag keeps this far off furniture, other tags and door swings, and off the walls' stroke. */
const ROOM_TAG_CLEARANCE = 0.5;
const ROOM_TAG_WALL_CLEARANCE = 0.25;
/**
 * What a tag may add to its room's dimensions and still count as out of
 * their way: a figure slid a few millimetres.
 */
const ROOM_TAG_FREE_COST = 1;
/** How far from a room too small for any tag its tag may stand, on a leader. */
const ROOM_TAG_LEADER_REACH = 15;

/**
 * Each room's tag: the fullest style that fits inside the room clear of the
 * obstacles and out of the way of the room's own dimensions, centred on the
 * room's largest clear cell or as near it as it goes. Where no place is out
 * of their way, the tag never hides a figure that could otherwise be read,
 * and it trades a line run under it against a smaller style. `walls` are
 * kept clear of but do not move the dimensions: a partition stub, say.
 */
const placeRoomTags = (
    regions: DrawRoomRegion[],
    view: PlanView,
    ink: Lettering,
    styles: RoomTagStyle[],
    obstacles: DimensionObstacles,
    walls: PaperBox[],
): RoomTagPlacement[] => {
    const everywhere = [...obstacles.beneath, ...obstacles.above, ...walls].map((area) =>
        grow(area, ROOM_TAG_CLEARANCE),
    );
    const anyRoom = regions.flatMap((region) =>
        region.clearRects.map((rect) => paperOfBounds(rect, view)),
    );
    const grown = dimensionObstacles(obstacles);
    // Tags placed so far: one standing outside its room must not meet a later one.
    const placed: PaperBox[] = [];
    const nearest = (target: Point, bounds: PaperBox) => {
        const points: Point[] = [target];
        for (let y = bounds.top; y <= bounds.bottom; y += ROOM_TAG_STEP)
            for (let x = bounds.left; x <= bounds.right; x += ROOM_TAG_STEP) points.push({ x, y });
        return points.sort(
            (first, second) =>
                Math.hypot(first.x - target.x, first.y - target.y) -
                Math.hypot(second.x - target.x, second.y - target.y),
        );
    };
    const place = (region: DrawRoomRegion): RoomTagPlacement => {
        const bounds = grow(paperOfBounds(region.bounds, view), 1);
        const near = (area: PaperBox) => overlaps(area, bounds);
        const avoid = [...everywhere, ...placed].filter(near);
        const local = { beneath: grown.beneath.filter(near), above: grown.above.filter(near) };
        const clear = region.clearRects.map((rect) => paperOfBounds(rect, view));
        const dimensions = (tag?: PaperBox) => {
            const laid = placeRoomDimensions(
                region,
                view,
                ink,
                tag
                    ? {
                          beneath: local.beneath,
                          above: [...local.above, grow(tag, DIMENSION_CLEARANCE)],
                      }
                    : local,
            );
            return {
                hidden: laid.filter((dimension) => dimension.covered).length,
                cost: laid.reduce((sum, dimension) => sum + dimension.cost, 0),
            };
        };
        // What furniture and door swings cost the dimensions whatever the tag does.
        const alone = dimensions();
        const target = view.at(regionCentre(region));
        const points = nearest(target, bounds);
        let fallback: { placement: RoomTagPlacement; score: number } | null = null;
        for (const style of styles) {
            // The styles cost more and more: none left can beat the best so far.
            if (fallback && style.cost >= fallback.score) break;
            // The point is where the tag's middle goes, its lines included.
            const middle = centreOf(roomTagArea(region, { x: 0, y: 0 }, style, ink));
            for (const point of points) {
                const centre = { x: point.x - middle.x, y: point.y - middle.y };
                const area = roomTagArea(region, centre, style, ink);
                if (
                    !within(grow(area, ROOM_TAG_WALL_CLEARANCE), clear) ||
                    avoid.some((other) => overlaps(other, area))
                )
                    continue;
                const placement = { centre, style, area };
                const { hidden, cost } = dimensions(area);
                const hides = Math.max(0, hidden - alone.hidden);
                const extra = Math.max(0, cost - alone.cost - hides * COVERED_LABEL);
                const score = hides * COVERED_LABEL + extra + style.cost;
                if (fallback && score >= fallback.score - 0.01) continue;
                // Out of the dimensions' way and better than any fuller style managed.
                if (!hides && extra <= ROOM_TAG_FREE_COST) return placement;
                fallback = { placement, score };
            }
        }
        if (fallback) return fallback.placement;
        const style = styles[styles.length - 1];
        // Room for the smallest tag but none of it free: where it covers least.
        let least: { placement: RoomTagPlacement; covered: number } | null = null;
        for (const centre of points) {
            const area = roomTagArea(region, centre, style, ink);
            if (!within(grow(area, ROOM_TAG_WALL_CLEARANCE), clear)) continue;
            const covered = avoid.reduce((sum, other) => sum + overlapArea(area, other), 0);
            if (!least || covered < least.covered - 0.01)
                least = { placement: { centre, style, area }, covered };
        }
        if (least) return least.placement;
        // A sliver too narrow for any tag: the smallest just outside, tied to it by a leader.
        const reach = grow(bounds, ROOM_TAG_LEADER_REACH);
        const outside = [...everywhere, ...placed].filter((area) => overlaps(area, reach));
        const spot = nearest(target, reach).find((centre) => {
            const area = roomTagArea(region, centre, style, ink);
            return (
                within(grow(area, ROOM_TAG_WALL_CLEARANCE), anyRoom) &&
                !outside.some((other) => overlaps(other, area))
            );
        });
        return spot
            ? { centre: spot, style, area: roomTagArea(region, spot, style, ink), leader: target }
            : { centre: target, style, area: roomTagArea(region, target, style, ink) };
    };
    return regions.map((region) => {
        const placement = place(region);
        placed.push(placement.area);
        return placement;
    });
};

/** Partition material on the paper, which a room tag must not stand on. */
const partitionAreas = (room: Room, view: PlanView) =>
    getPartitionMaterial(room).map(({ rect }) => paperOfRect(rect, view));

const openingLabel = (prefix: string, index: number) => `${prefix}${index + 1}`;

/** Д1, О1 just inside each opening, and the paper each takes. */
const openingTags = (room: Room, view: PlanView, ink: Lettering) => {
    // A radiator usually sits under the window: the tag steps in past it.
    const radiators = radiatorAreas(room, view);
    return [
        ...room.doors.map((door, index) => ({ opening: door, label: openingLabel("Д", index) })),
        ...room.windows.map((window, index) => ({
            opening: window as DoorOpening | WindowOpening,
            label: openingLabel("О", index),
        })),
    ].flatMap(({ opening, label }) => {
        const segment = getRoomSegment(room, opening);
        if (!segment) return [];
        const middle = view.at(along(segment, opening.offset + opening.width / 2));
        const half = estimateTextWidth(label, TEXT, ink, 600) / 2 + 0.5;
        const area = (inset: number) =>
            around(shift(middle, segment.inwardNormal, inset), half, TEXT / 2 + 0.5);
        let inset = OPENING_TAG_INSET;
        while (inset < OPENING_TAG_INSET + 15 && radiators.some((r) => overlaps(r, area(inset))))
            inset += 0.5;
        const point = shift(middle, segment.inwardNormal, inset);
        return [
            {
                svg: text(point.x, baselineFor(point.y, TEXT), label, {
                    anchor: "middle",
                    weight: 600,
                    halo: true,
                }),
                area: area(inset),
            },
        ];
    });
};

/* Legend and explication ------------------------------------------------- */

interface LegendItem {
    label: string;
    /** The symbol, drawn in a 12 × 4 mm slot from its top-left corner. */
    swatch: (x: number, y: number) => string;
}

const SWATCH_WIDTH = 12;
const SWATCH_HEIGHT = 4;
const fillSwatch =
    (fill: string) =>
    (x: number, y: number): string =>
        box(
            x,
            y,
            SWATCH_WIDTH,
            SWATCH_HEIGHT,
            `fill="${fill}" stroke="${INK}" stroke-width="${THIN}"`,
        );

const PLAN_LEGEND: LegendItem[] = [
    { label: "Несущие стены", swatch: fillSwatch(BEARING_FILL) },
    { label: "Ненесущие стены", swatch: fillSwatch(NON_BEARING_FILL) },
    {
        label: "Радиатор",
        swatch: (x, y) =>
            box(
                x,
                y + 1.1,
                SWATCH_WIDTH,
                1.8,
                `fill="${RADIATOR_FILL}" stroke="${RED}" stroke-width="${RADIATOR_LINE}"`,
            ),
    },
    {
        label: "Номер помещения",
        swatch: (x, y) =>
            roomTag({ x: x + SWATCH_WIDTH / 2, y: y + SWATCH_HEIGHT / 2 }, 1, 2.8, SMALL),
    },
];

const FURNITURE_LEGEND: LegendItem[] = [
    ...PLAN_LEGEND,
    {
        label: "Позиция по спецификации мебели",
        swatch: (x, y) => {
            const centre = { x: x + SWATCH_WIDTH / 2, y: y + SWATCH_HEIGHT / 2 };
            return (
                box(
                    centre.x - 2.6,
                    centre.y - 2.6,
                    5.2,
                    5.2,
                    `fill="#fff" stroke="${INK}" stroke-width="${THIN}"`,
                ) +
                text(centre.x, baselineFor(centre.y, SMALL), "1", { size: SMALL, anchor: "middle" })
            );
        },
    },
];

/** The legend, in the band left of the title block; it fits a portrait sheet's 87 mm too. */
const drawLegend = (width: number, height: number, items: LegendItem[], ink: Lettering) => {
    const frame = frameFor(width, height);
    const top = frame.bottom - STAMP_HEIGHT_MM;
    const left = frame.left + 4;
    const labelX = left + SWATCH_WIDTH + 3;
    const labelWidth = frame.right - STAMP_WIDTH_MM - 3 - labelX;
    const parts = [
        line({ x: frame.left, y: top }, { x: frame.right - STAMP_WIDTH_MM, y: top }),
        text(left, top + 4 + HEADING, "Условные обозначения", {
            size: HEADING,
            weight: 600,
        }),
    ];
    let y = top + 13;
    items.forEach((item) => {
        const lines = wrapText(item.label, labelWidth, TEXT, ink);
        parts.push(item.swatch(left, y));
        lines.forEach((value, index) =>
            parts.push(
                text(
                    labelX,
                    baselineFor(y + SWATCH_HEIGHT / 2, TEXT) + index * TEXT * LEADING,
                    value,
                ),
            ),
        );
        y += Math.max(7, lines.length * TEXT * LEADING + 1.5);
    });
    return parts.join("");
};

interface ExplicationColumn {
    title: string;
    width: number;
    align: "start" | "middle" | "end";
}

/**
 * GOST 21.501 explication: 15 + 80 + 20 + 10 = 125 mm, a 20 mm header and
 * 8 mm rows. Narrow headers wrap and hyphenate as on the standard's sample.
 */
const EXPLICATION_COLUMNS: ExplicationColumn[] = [
    { title: "Номер помещения", width: 15, align: "middle" },
    { title: "Наименование", width: 80, align: "start" },
    { title: "Площадь помещения, м²", width: 20, align: "end" },
    { title: "Кат.* помещения", width: 10, align: "middle" },
];
const EXPLICATION_WIDTH = EXPLICATION_COLUMNS.reduce((sum, column) => sum + column.width, 0);
const EXPLICATION_HEADER = 20;
const EXPLICATION_ROW = 8;
/** With many rooms the rows close up to this before the table outgrows the sheet. */
const EXPLICATION_MIN_ROW = 5;
const EXPLICATION_TITLE_BAND = 8;
const EXPLICATION_FOOTNOTE =
    "* Категория помещения по взрывопожарной и пожарной опасности; для жилых помещений не устанавливается.";
const FOOTNOTE_GAP = 1.5;
const FOOTNOTE_LINE = SMALL * LEADING;
const CELL_PAD = 1;
/** Headers may run closer to the rules: «Кат.*» has to fit 10 mm at 2.5 mm. */
const HEADER_PAD = 0.5;

/** A block of lines centred on a point: its height from the first capital to the last baseline. */
const blockHeight = (lines: number, size: number) => (lines - 1) * size * LEADING + size;

/** The largest GOST height at which a header fits its cell, hyphenated at 2.5 mm if it must. */
/** A header's lines at the largest GOST height that fits, hyphenated only if `split`. */
const fitHeader = (title: string, across: number, down: number, ink: Lettering, split: boolean) => {
    const fits = (lines: string[], size: number) =>
        lines.every((value) => estimateTextWidth(value, size, ink) <= across) &&
        blockHeight(lines.length, size) <= down;
    for (const size of split ? [SMALL] : [TEXT, SMALL]) {
        const lines = wrapText(title, across, size, ink, split);
        // One hyphen a word, as on the sample («поме-щения»), never «по-ме-ще-ния».
        const breaks = Math.max(
            ...title.split(/\s+/).map((word) => hyphenate(word, across, size, ink).length),
        );
        if (fits(lines, size) && (!split || breaks <= 2)) return { size, lines };
    }
    return null;
};

/**
 * A header across its cell, wrapped and hyphenated as on the standard's
 * sample. A wide fallback face that cannot fit the 10 mm column that way
 * turns its title up the cell instead, which GOST allows.
 */
const headerCell = (column: ExplicationColumn, left: number, top: number, ink: Lettering) => {
    const width = column.width - 2 * HEADER_PAD;
    const height = EXPLICATION_HEADER - 2 * HEADER_PAD;
    const flat =
        fitHeader(column.title, width, height, ink, false) ??
        fitHeader(column.title, width, height, ink, true);
    const turned = flat ? null : fitHeader(column.title, height, width, ink, false);
    const { size, lines } = flat ??
        turned ?? { size: SMALL, lines: wrapText(column.title, width, SMALL, ink, true) };
    const offset = (index: number) =>
        -blockHeight(lines.length, size) / 2 + size + index * size * LEADING;
    const centre = { x: left + column.width / 2, y: top + EXPLICATION_HEADER / 2 };
    return lines
        .map((value, index) =>
            turned
                ? text(centre.x + offset(index), centre.y, value, {
                      size,
                      anchor: "middle",
                      rotate: -90,
                  })
                : text(centre.x, centre.y + offset(index), value, { size, anchor: "middle" }),
        )
        .join("");
};

/**
 * A cell's lines in `room` millimetres: 3.5 mm when the value fits, else
 * 2.5 mm over up to `most` lines, never smaller; past that the last line is
 * shortened. Bold runs wider, so it gets less room per letter.
 */
const cellLines = (
    value: string,
    room: number,
    ink: Lettering,
    { most, weight = 400, small = false }: { most: number; weight?: number; small?: boolean },
) => {
    const width = room / weightWidth(ink, weight);
    if (!small && estimateTextWidth(value, TEXT, ink) <= width)
        return { size: TEXT, lines: [value] };
    const wrapped = wrapText(value, width, SMALL, ink, true);
    const lines = wrapped.slice(0, most);
    if (wrapped.length > most) lines[most - 1] = wrapped.slice(most - 1).join(" ");
    return { size: SMALL, lines: lines.map((part) => ellipsize(part, width, SMALL, ink)) };
};

/** One body cell: 3.5 mm when it fits, else 2.5 mm over up to two lines, never smaller. */
const bodyCell = (
    value: string,
    column: ExplicationColumn,
    left: number,
    top: number,
    rowHeight: number,
    ink: Lettering,
    weight: number,
) => {
    const { size, lines } = cellLines(value, column.width - 2 * CELL_PAD, ink, {
        most: blockHeight(2, SMALL) <= rowHeight - 1.5 ? 2 : 1,
        weight,
        small: rowHeight < 6,
    });
    const x =
        column.align === "start"
            ? left + CELL_PAD
            : column.align === "end"
              ? left + column.width - CELL_PAD
              : left + column.width / 2;
    const first = top + rowHeight / 2 - blockHeight(lines.length, size) / 2 + size;
    return lines
        .map((part, index) =>
            text(x, first + index * size * LEADING, part, {
                size,
                anchor: column.align,
                weight,
            }),
        )
        .join("");
};

/**
 * The room schedule as a ruled GOST table, with its footnote underneath. It
 * stands above the title block, so a long list never runs into the plan.
 */
const buildExplication = (regions: DrawRoomRegion[], ink: Lettering) => {
    const footnote = wrapText(EXPLICATION_FOOTNOTE, EXPLICATION_WIDTH, SMALL, ink);
    const below = FOOTNOTE_GAP + footnote.length * FOOTNOTE_LINE;
    // The tallest it may grow: up to the frame of a landscape sheet, the tighter of the two.
    const tallest =
        A3_SHORT_MM - 2 * FRAME_MARGIN_MM - STAMP_HEIGHT_MM - EXPLICATION_GAP - PLAN_CLEARANCE;
    const rows = regions.length + 1;
    const fit = (tallest - EXPLICATION_TITLE_BAND - EXPLICATION_HEADER - below) / rows;
    const rowHeight = Math.max(
        EXPLICATION_MIN_ROW,
        Math.min(EXPLICATION_ROW, Math.floor(fit * 2) / 2),
    );
    const tableHeight = EXPLICATION_HEADER + rowHeight * rows;
    const tenths = regions.map((region) => areaTenths(region.areaSquareMillimeters));
    // The total adds up the rounded figures, so the column sums as printed.
    const total = tenths.reduce((sum, value) => sum + value, 0);
    const cells = [
        ...regions.map((region, index) => [
            String(index + 1),
            region.name,
            formatTenths(tenths[index]),
            "",
        ]),
        ["", "Итого, м²", formatTenths(total), ""],
    ];
    return {
        width: EXPLICATION_WIDTH,
        height: EXPLICATION_TITLE_BAND + tableHeight + below,
        draw: (x: number, top: number) => {
            const y = top + EXPLICATION_TITLE_BAND;
            const parts = [
                text(x, top + HEADING, "Экспликация помещений", {
                    size: HEADING,
                    weight: 600,
                }),
                box(
                    x,
                    y,
                    EXPLICATION_WIDTH,
                    tableHeight,
                    `fill="none" stroke="${INK}" stroke-width="${MAIN}"`,
                ),
                line(
                    { x, y: y + EXPLICATION_HEADER },
                    { x: x + EXPLICATION_WIDTH, y: y + EXPLICATION_HEADER },
                    MAIN,
                ),
            ];
            for (let row = 1; row < rows; row += 1) {
                const at = y + EXPLICATION_HEADER + row * rowHeight;
                parts.push(line({ x, y: at }, { x: x + EXPLICATION_WIDTH, y: at }));
            }
            let left = x;
            EXPLICATION_COLUMNS.forEach((column, index) => {
                if (index) parts.push(line({ x: left, y }, { x: left, y: y + tableHeight }));
                parts.push(headerCell(column, left, y, ink));
                cells.forEach((row, rowIndex) => {
                    if (!row[index]) return;
                    parts.push(
                        bodyCell(
                            row[index],
                            column,
                            left,
                            y + EXPLICATION_HEADER + rowIndex * rowHeight,
                            rowHeight,
                            ink,
                            rowIndex === regions.length ? 600 : 400,
                        ),
                    );
                });
                left += column.width;
            });
            footnote.forEach((value, index) =>
                parts.push(
                    text(x, y + tableHeight + FOOTNOTE_GAP + SMALL + index * FOOTNOTE_LINE, value, {
                        size: SMALL,
                    }),
                ),
            );
            return parts.join("");
        },
    };
};
type Explication = ReturnType<typeof buildExplication>;

const drawPlanNotes = (
    layout: PlanLayout,
    explication: Explication,
    legend: LegendItem[],
    ink: Lettering,
) => {
    const table = explicationBox(frameFor(layout.width, layout.height), explication);
    return (
        drawLegend(layout.width, layout.height, legend, ink) +
        explication.draw(table.left, table.top)
    );
};

/* Sheets ----------------------------------------------------------------- */

const measurementSheet = (
    specification: PlanSpecification,
    regions: DrawRoomRegion[],
    layout: PlanLayout,
    explication: Explication,
    ink: Lettering,
) => {
    const { room } = specification;
    const view = toView(room, layout);
    const tags = openingTags(room, view, ink);
    const fixed: DimensionObstacles = {
        beneath: [...doorSwingAreas(room, view), ...radiatorAreas(room, view)],
        above: tags.map((tag) => tag.area),
    };
    const roomTags = placeRoomTags(
        regions,
        view,
        ink,
        MEASUREMENT_TAG_STYLES,
        fixed,
        partitionAreas(room, view),
    );
    const blocked = dimensionObstacles({
        beneath: fixed.beneath,
        above: [...fixed.above, ...roomTags.map((tag) => tag.area)],
    });
    return wrapSheet(
        "Обмерный план",
        layout.width,
        layout.height,
        [
            drawWalls(room, view),
            ...room.windows.map((window) => drawWindow(room, view, window)),
            ...room.doors.map((door) => drawDoor(room, view, door)),
            drawRadiators(room, view),
            drawExteriorDimensions(room, view, ink),
            drawRoomDimensions(
                regions.flatMap((region) => placeRoomDimensions(region, view, ink, blocked)),
                ink,
            ),
            ...tags.map((tag) => tag.svg),
            ...regions.map((region, index) => drawRoomTag(region, index + 1, roomTags[index])),
            drawPlanNotes(layout, explication, PLAN_LEGEND, ink),
        ].join(""),
        ink,
        layout.scale,
    );
};

const furnitureGroupKey = (item: PlanSpecificationItem) =>
    [
        item.definitionId,
        Math.min(item.width, item.depth),
        Math.max(item.width, item.depth),
        item.roomName,
    ].join("|");

/** Same piece, size and room: one line of the schedule and one number on the plan. */
const groupFurniture = (items: PlanSpecificationItem[]) => {
    const groups = new Map<
        string,
        { item: PlanSpecificationItem; count: number; number: number }
    >();
    items.forEach((item) => {
        const key = furnitureGroupKey(item);
        const group = groups.get(key);
        if (group) group.count += 1;
        else groups.set(key, { item, count: 1, number: groups.size + 1 });
    });
    return groups;
};

const drawFurniturePiece = (
    item: PlanSpecificationItem,
    view: PlanView,
    fallbackArt: string | null,
) => {
    const corner = view.at(item);
    const centre = {
        x: corner.x + view.size(item.width) / 2,
        y: corner.y + view.size(item.depth) / 2,
    };
    const turned = item.rotation === 90 || item.rotation === 270;
    const ownWidth = turned ? item.depth : item.width;
    const ownDepth = turned ? item.width : item.depth;
    // The designer's own symbol from the DWG library first; the planner's line art
    // only for what the library does not draw (kitchen units, a pouf).
    const art =
        dwgFurnitureArt(item.definitionId, ownWidth, ownDepth, FURNITURE_LINE * view.scale) ??
        fallbackArt;
    return art
        ? `<g transform="translate(${n(centre.x)} ${n(centre.y)}) rotate(${item.rotation}) scale(${1 / view.scale}) translate(${-ownWidth / 2} ${-ownDepth / 2})${item.mirrored ? ` translate(${ownWidth} 0) scale(-1 1)` : ""}" fill="none" stroke="${INK}" stroke-width="${n(FURNITURE_LINE * view.scale)}">${art}</g>`
        : item.bodyRects
              .map((rect) => {
                  const start = view.at(rect);
                  return box(
                      start.x,
                      start.y,
                      view.size(rect.width),
                      view.size(rect.depth),
                      `fill="#fff" stroke="${INK}" stroke-width="${FURNITURE_LINE}"`,
                  );
              })
              .join("");
};

// Square, so a piece's number is not read as a room's round one.
const furnitureTag = (area: PaperBox, number: number) =>
    box(
        area.left,
        area.top,
        area.right - area.left,
        area.bottom - area.top,
        `fill="#fff" stroke="${INK}" stroke-width="${THIN}"`,
    ) +
    text(
        (area.left + area.right) / 2,
        baselineFor((area.top + area.bottom) / 2, TEXT),
        String(number),
        {
            anchor: "middle",
        },
    );

const DIRECTIONS: Point[] = [
    { x: 0, y: 1 },
    { x: 0, y: -1 },
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 1, y: 1 },
    { x: -1, y: 1 },
    { x: 1, y: -1 },
    { x: -1, y: -1 },
];

/**
 * Each group's number in a square tag with 3.5 mm figures. A piece too small
 * on paper for its tag gets it just outside, on the side facing into the room
 * where nothing else stands, tied back to the piece by a thin leader.
 */
const drawFurnitureTags = (
    groups: { item: PlanSpecificationItem; number: number }[],
    view: PlanView,
    regions: DrawRoomRegion[],
    taken: PaperBox[],
    ink: Lettering,
) => {
    const clear = regions.flatMap((region) =>
        region.clearRects.map((rect) => paperOfBounds(rect, view)),
    );
    const bodies = groups.flatMap(({ item }) =>
        item.bodyRects.map((rect) => paperOfRect(rect, view)),
    );
    const placed = [...taken];
    const tags = groups.map(({ item, number }) => {
        const largest = [...item.bodyRects].sort(
            (first, second) => second.width * second.depth - first.width * first.depth,
        )[0] ?? { x: item.x, y: item.y, width: item.width, depth: item.depth };
        const anchor = paperOfRect(largest, view);
        const width = Math.max(FURNITURE_TAG, estimateTextWidth(String(number), TEXT, ink) + 2);
        const inside =
            anchor.right - anchor.left >= width + 1.5 &&
            anchor.bottom - anchor.top >= FURNITURE_TAG + 1.5;
        return { number, anchor, width, inside };
    });
    const parts: string[] = [];
    // Inside the piece: its middle, else further along its length if a label is in the way.
    const outside = tags.filter((tag) => {
        if (!tag.inside) return true;
        const { anchor } = tag;
        const centre = centreOf(anchor);
        const lengthwise = anchor.right - anchor.left >= anchor.bottom - anchor.top;
        const room = lengthwise
            ? anchor.right - anchor.left - tag.width - 1.5
            : anchor.bottom - anchor.top - FURNITURE_TAG - 1.5;
        const area = [0, -0.25, 0.25, -0.5, 0.5]
            .map((share) =>
                around(
                    {
                        x: centre.x + (lengthwise ? share * room : 0),
                        y: centre.y + (lengthwise ? 0 : share * room),
                    },
                    tag.width / 2,
                    FURNITURE_TAG / 2,
                ),
            )
            .find((candidate) => !placed.some((other) => overlaps(other, candidate)));
        if (!area) return true;
        placed.push(area);
        parts.push(furnitureTag(area, tag.number));
        return false;
    });
    outside.forEach((tag) => {
        const centre = centreOf(tag.anchor);
        const home = regions.find((region) =>
            within(
                around(centre, 0),
                region.clearRects.map((rect) => paperOfBounds(rect, view)),
            ),
        );
        const target = home ? view.at(regionCentre(home)) : centre;
        const toward = (direction: Point) =>
            (direction.x * (target.x - centre.x) + direction.y * (target.y - centre.y)) /
            Math.hypot(direction.x, direction.y);
        const order = [...DIRECTIONS].sort((first, second) => toward(second) - toward(first));
        const halfWidth = (tag.anchor.right - tag.anchor.left) / 2;
        const halfDepth = (tag.anchor.bottom - tag.anchor.top) / 2;
        let best: { area: PaperBox; clashes: number } | null = null;
        search: for (const standoff of TAG_STANDOFFS) {
            for (const direction of order) {
                const area = around(
                    {
                        x: centre.x + direction.x * (halfWidth + standoff + tag.width / 2),
                        y: centre.y + direction.y * (halfDepth + standoff + FURNITURE_TAG / 2),
                    },
                    tag.width / 2,
                    FURNITURE_TAG / 2,
                );
                const clashes =
                    (within(area, clear) ? 0 : 10) +
                    bodies.filter((body) => overlaps(body, area)).length +
                    placed.filter((other) => overlaps(other, area)).length;
                if (!best || clashes < best.clashes) best = { area, clashes };
                if (!clashes) break search;
            }
        }
        if (!best) return;
        placed.push(best.area);
        const end = {
            x: Math.min(Math.max(centre.x, best.area.left), best.area.right),
            y: Math.min(Math.max(centre.y, best.area.top), best.area.bottom),
        };
        parts.push(
            line(centre, end) +
                `<circle cx="${n(centre.x)}" cy="${n(centre.y)}" r="0.45" fill="${INK}"/>` +
                furnitureTag(best.area, tag.number),
        );
    });
    return parts.join("");
};

const furnitureSheet = (
    specification: PlanSpecification,
    regions: DrawRoomRegion[],
    layout: PlanLayout,
    explication: Explication,
    ink: Lettering,
    options: PlanSheetOptions,
) => {
    const { room, items } = specification;
    const view = toView(room, layout);
    const groups = groupFurniture(items);
    const bodies = items.flatMap((item) => item.bodyRects.map((rect) => paperOfRect(rect, view)));
    const tags = openingTags(room, view, ink);
    const fixed: DimensionObstacles = {
        beneath: [...bodies, ...doorSwingAreas(room, view), ...radiatorAreas(room, view)],
        above: tags.map((tag) => tag.area),
    };
    const roomTags = placeRoomTags(
        regions,
        view,
        ink,
        FURNITURE_TAG_STYLES,
        fixed,
        partitionAreas(room, view),
    );
    const blocked = dimensionObstacles({
        beneath: fixed.beneath,
        above: [...fixed.above, ...roomTags.map((tag) => tag.area)],
    });
    const dimensions = regions.flatMap((region) => placeRoomDimensions(region, view, ink, blocked));
    // A piece's number is drawn last, so it keeps off every figure drawn before it.
    const taken = [
        ...roomTags.map((tag) => tag.area),
        ...tags.map((tag) => tag.area),
        ...dimensions.map((dimension) => roomDimensionAreas(dimension, ink).label),
    ];
    const numbered = items.map((item) => ({
        item,
        number: groups.get(furnitureGroupKey(item))?.number ?? 0,
    }));
    return wrapSheet(
        "План мебели",
        layout.width,
        layout.height,
        [
            drawWalls(room, view),
            ...room.windows.map((window) => drawWindow(room, view, window)),
            ...room.doors.map((door) => drawDoor(room, view, door)),
            drawRadiators(room, view),
            ...items.map((item) =>
                drawFurniturePiece(item, view, options.furnitureArt?.(item) ?? null),
            ),
            drawExteriorDimensions(room, view, ink),
            drawRoomDimensions(dimensions, ink),
            ...tags.map((tag) => tag.svg),
            ...regions.map((region, index) => drawRoomTag(region, index + 1, roomTags[index])),
            drawFurnitureTags(numbered, view, regions, taken, ink),
            drawPlanNotes(layout, explication, FURNITURE_LEGEND, ink),
        ].join(""),
        ink,
        layout.scale,
    );
};

/* Schedules -------------------------------------------------------------- */

/**
 * Right or left as the designer defines it: standing facing the door on the
 * side it opens towards, the door opened by that hand has its hinges on the
 * opposite side.
 */
export const getDoorHandedness = (door: DoorOpening, room: Room): string => {
    if (!isHingedDoor(door)) return "раздвижная";
    if (door.doorKind === "swing-double") return "двустворчатая";
    const segment = getRoomSegment(room, door);
    if (!segment) return "—";
    const normal = swingNormal(door, segment);
    const facing = { x: -normal.x, y: -normal.y };
    const viewerRight = { x: -facing.y, y: facing.x };
    const towardsHinge =
        door.hinge === "end"
            ? { x: segment.end.x - segment.start.x, y: segment.end.y - segment.start.y }
            : { x: segment.start.x - segment.end.x, y: segment.start.y - segment.end.y };
    return towardsHinge.x * viewerRight.x + towardsHinge.y * viewerRight.y > 0 ? "левое" : "правое";
};

const doorRows = (room: Room) =>
    room.doors.map((door, index) => {
        const height = getDoorHeight(door);
        return [
            openingLabel("Д", index),
            `${door.width}×${height}`,
            `${door.width - DOOR_LEAF_CLEARANCE_MM}×${height - DOOR_LEAF_CLEARANCE_MM}`,
            getDoorHandedness(door, room),
        ];
    });

const roomOfWindow = (window: WindowOpening, room: Room, regions: DrawRoomRegion[]) => {
    const segment = getRoomSegment(room, window);
    if (!segment) return "—";
    const point = shift(
        along(segment, window.offset + window.width / 2),
        segment.inwardNormal,
        200,
    );
    return (
        regions.find((region) =>
            region.clearRects.some(
                (rect) =>
                    point.x >= rect.left &&
                    point.x <= rect.right &&
                    point.y >= rect.top &&
                    point.y <= rect.bottom,
            ),
        )?.name ?? "—"
    );
};

const windowRows = (room: Room, regions: DrawRoomRegion[]) =>
    room.windows.map((window, index) => [
        openingLabel("О", index),
        roomOfWindow(window, room, regions),
        `${window.width}×${getWindowHeight(window)}`,
        String(window.windowKind === "floor-to-ceiling" ? 0 : getWindowSillHeight(window)),
        window.revealDepth === undefined ? "—" : String(window.revealDepth),
    ]);

interface TableColumn {
    title: string;
    width: number;
}

const DOOR_COLUMNS: TableColumn[] = [
    { title: "№", width: 16 },
    { title: "Проём, мм", width: 40 },
    { title: "Полотно, мм", width: 40 },
    { title: "Открывание", width: 40 },
];

const WINDOW_COLUMNS: TableColumn[] = [
    { title: "№", width: 16 },
    { title: "Помещение", width: 70 },
    { title: "Проём, мм", width: 40 },
    { title: "Низ от пола, мм", width: 42 },
    { title: "Глубина откоса, мм", width: 48 },
];

const FURNITURE_COLUMNS: TableColumn[] = [
    { title: "№", width: 16 },
    { title: "Наименование", width: 150 },
    { title: "Размер, мм", width: 50 },
    { title: "Помещение", width: 90 },
    { title: "Кол-во", width: 24 },
];

/**
 * A schedule's rows are this tall, taller where a cell wraps, with this much
 * room above and below its lines. Three lines hold the longest room name
 * the planner allows, 80 letters, in the narrowest name column.
 */
const TABLE_ROW = 7;
const TABLE_ROW_AIR = 2.5;
const TABLE_PAD = 1.5;
const TABLE_CELL_LINES = 3;

/** Every cell of a schedule row fitted to its column, and the height the row needs. */
const tableRow = (columns: TableColumn[], values: string[], ink: Lettering, weight: number) => {
    const cells = columns.map((column, index) =>
        cellLines(values[index] ?? "", column.width - 2 * TABLE_PAD, ink, {
            most: TABLE_CELL_LINES,
            weight,
        }),
    );
    const height = Math.max(
        TABLE_ROW,
        ...cells.map(({ size, lines }) => blockHeight(lines.length, size) + TABLE_ROW_AIR),
    );
    return { cells, height };
};

const tableHeader = (columns: TableColumn[], ink: Lettering) =>
    tableRow(
        columns,
        columns.map((column) => column.title),
        ink,
        600,
    );

/**
 * A ruled schedule. Each value keeps to its column: 3.5 mm when it fits, else
 * 2.5 mm over up to three lines in a taller row, so a long room name never
 * runs into the next column.
 */
const drawTable = (
    x: number,
    y: number,
    columns: TableColumn[],
    rows: string[][],
    ink: Lettering,
) => {
    const width = columns.reduce((sum, column) => sum + column.width, 0);
    const laid = [
        { ...tableHeader(columns, ink), weight: 600 },
        ...rows.map((row) => ({ ...tableRow(columns, row, ink, 400), weight: 400 })),
    ];
    const height = laid.reduce((sum, row) => sum + row.height, 0);
    const parts = [box(x, y, width, height, `fill="none" stroke="${INK}" stroke-width="${MAIN}"`)];
    let top = y;
    laid.forEach((row, rowIndex) => {
        if (rowIndex)
            parts.push(line({ x, y: top }, { x: x + width, y: top }, rowIndex === 1 ? MAIN : THIN));
        let left = x;
        row.cells.forEach(({ size, lines }, index) => {
            const first = top + row.height / 2 - blockHeight(lines.length, size) / 2 + size;
            lines.forEach((value, lineIndex) => {
                if (value)
                    parts.push(
                        text(left + TABLE_PAD, first + lineIndex * size * LEADING, value, {
                            size,
                            weight: row.weight,
                        }),
                    );
            });
            left += columns[index].width;
        });
        top += row.height;
    });
    let left = x;
    columns.slice(0, -1).forEach((column) => {
        left += column.width;
        parts.push(line({ x: left, y }, { x: left, y: y + height }));
    });
    return { svg: parts.join(""), height, width };
};

const drawNotes = (
    x: number,
    y: number,
    width: number,
    title: string,
    notes: string[],
    ink: Lettering,
) => {
    const parts = [text(x, y, title, { size: HEADING, weight: 600 })];
    let cursor = y + 7;
    notes.forEach((note) => {
        wrapText(`• ${note}`, width, TEXT, ink).forEach((value) => {
            parts.push(text(x, cursor, value));
            cursor += NOTE_LINE;
        });
        cursor += 1;
    });
    return { svg: parts.join(""), bottom: cursor };
};

const heading = (x: number, y: number, value: string) =>
    text(x, y, value, { size: HEADING, weight: 600 });

const narrowDoorLabels = (room: Room) =>
    room.doors.flatMap((door, index) =>
        door.width <= NARROW_DOOR_OPENING_MM ? [openingLabel("Д", index)] : [],
    );

/** The warning printed under both the door table and the furniture schedule. */
const narrowOpeningNote = (labels: string[]) =>
    `${labels.length > 1 ? "Проёмы" : "Проём"} ${labels.join(", ")} ${NARROW_DOOR_OPENING_MM} мм или меньше (полотно ${NARROW_DOOR_OPENING_MM - DOOR_LEAF_CLEARANCE_MM} мм): габаритная мебель (диваны, кровати, шкафы) пройдёт только в разобранном виде. Учтите при покупке.`;

/** Red and bold, wrapped: the first baseline at `y`, the last one returned. */
const drawRedNote = (x: number, y: number, value: string, ink: Lettering) => {
    const lines = wrapText(value, NOTE_WIDTH, TEXT, ink);
    return {
        svg: lines
            .map((part, index) => text(x, y + index * NOTE_LINE, part, { weight: 600, color: RED }))
            .join(""),
        bottom: y + (lines.length - 1) * NOTE_LINE,
    };
};

const scheduleSheets = (
    specification: PlanSpecification,
    regions: DrawRoomRegion[],
    ink: Lettering,
) => {
    const { room } = specification;
    const width = A3_LONG_MM;
    const height = A3_SHORT_MM;
    const frame = frameFor(width, height);
    const left = frame.left + 12;
    const top = frame.top + 14;
    const doors = doorRows(room);
    const windows = windowRows(room, regions);
    const narrow = narrowDoorLabels(room);
    const windowNote = "Глубина откоса — расстояние от плоскости стены до окна.";
    const doorBlock = (y: number) => {
        const table = drawTable(left, y + 5, DOOR_COLUMNS, doors, ink);
        const tableBottom = y + 5 + table.height;
        const note = narrow.length
            ? drawRedNote(left, tableBottom + 6, narrowOpeningNote(narrow), ink)
            : null;
        return {
            svg: heading(left, y, "Спецификация дверей") + table.svg + (note?.svg ?? ""),
            bottom: note?.bottom ?? tableBottom + 6,
        };
    };
    const windowBlock = (y: number) => {
        const table = drawTable(left, y + 5, WINDOW_COLUMNS, windows, ink);
        return {
            svg:
                heading(left, y, "Спецификация окон") +
                table.svg +
                text(left, y + 11 + table.height, windowNote, { size: SMALL }),
            bottom: y + 11 + table.height,
        };
    };
    if (doors.length <= MAX_DOORS_ON_SHARED_SHEET) {
        const first = doorBlock(top);
        const second = windowBlock(first.bottom + 14);
        return [
            wrapSheet("Спецификация дверей и окон", width, height, first.svg + second.svg, ink),
        ];
    }
    return [
        wrapSheet("Спецификация дверей", width, height, doorBlock(top).svg, ink),
        wrapSheet("Спецификация окон", width, height, windowBlock(top).svg, ink),
    ];
};

const furnitureRowText = ({
    item,
    count,
    number,
}: {
    item: PlanSpecificationItem;
    count: number;
    number: number;
}) => [
    String(number),
    item.name,
    `${item.width}×${item.depth}`,
    item.roomName ?? "—",
    String(count),
];

const furnitureScheduleSheets = (specification: PlanSpecification, ink: Lettering) => {
    const width = A3_LONG_MM;
    const height = A3_SHORT_MM;
    const frame = frameFor(width, height);
    const left = frame.left + 12;
    const top = frame.top + 14;
    const rows = Array.from(groupFurniture(specification.items).values()).map(furnitureRowText);
    const limit = frame.bottom - STAMP_HEIGHT_MM - 3;
    const tableBottom = frame.bottom - STAMP_HEIGHT_MM - 6;
    // Rows with a two-line name are taller, so a sheet takes as many as fit by height.
    const room = tableBottom - top - 5 - tableHeader(FURNITURE_COLUMNS, ink).height;
    const pages: string[][][] = [];
    let page: string[][] = [];
    let used = 0;
    rows.forEach((row) => {
        const height = tableRow(FURNITURE_COLUMNS, row, ink, 400).height;
        if (page.length && used + height > room) {
            pages.push(page);
            page = [];
            used = 0;
        }
        page.push(row);
        used += height;
    });
    if (page.length || !pages.length) pages.push(page);

    const notes = specification.checks.map((check) => check.label);
    const noteWidth = frame.right - left - 12;
    const sheets: { content: string; bottom: number }[] = pages.map((page, index) => {
        const y = top;
        const table = drawTable(left, y + 5, FURNITURE_COLUMNS, page, ink);
        return {
            content:
                (index === 0 ? heading(left, y, "Спецификация мебели") : "") +
                (page.length ? table.svg : text(left, y + 10, "Мебели на плане нет.")),
            bottom: y + 5 + (page.length ? table.height : 10),
        };
    });

    // Bulky pieces bought for a flat with a narrow doorway: the warning goes under the table.
    const narrow = narrowDoorLabels(specification.room);
    if (narrow.length) {
        const value = narrowOpeningNote(narrow);
        const lines = wrapText(value, NOTE_WIDTH, TEXT, ink).length;
        if (sheets[sheets.length - 1].bottom + 6 + lines * NOTE_LINE > limit) {
            sheets.push({ content: "", bottom: top - 6 });
        }
        const target = sheets[sheets.length - 1];
        const note = drawRedNote(left, target.bottom + 6, value, ink);
        target.content += note.svg;
        target.bottom = note.bottom;
    }

    const blocks = [
        ...(notes.length ? [{ title: "Проверено", notes }] : []),
        {
            title: "Ограничения и допущения",
            notes: [
                ...(specification.caveats.length
                    ? specification.caveats
                    : ["Дополнительных оговорок для этого варианта нет."]),
            ],
        },
    ];
    blocks.forEach((block) => {
        const lines = block.notes.reduce(
            (sum, note) => sum + wrapText(`• ${note}`, noteWidth, TEXT, ink).length,
            0,
        );
        const needed = 7 + lines * NOTE_LINE + block.notes.length;
        const last = sheets[sheets.length - 1];
        // Notes run down the free left part, beside the title block when they must.
        if (last.bottom + 12 + needed > limit) {
            sheets.push({ content: "", bottom: top - 12 });
        }
        const target = sheets[sheets.length - 1];
        const drawn = drawNotes(left, target.bottom + 12, noteWidth, block.title, block.notes, ink);
        target.content += drawn.svg;
        target.bottom = drawn.bottom;
    });

    return sheets.map((sheet) =>
        wrapSheet("Спецификация мебели", width, height, sheet.content, ink),
    );
};

/** All sheets in the designer's order. */
export const buildPlanSheets = (
    specification: PlanSpecification,
    options: PlanSheetOptions = {},
): PlanSheet[] => {
    const regions = getDrawRoomRegions(specification.room);
    const ink: Lettering = { ...faceMetrics(options.font), font: options.font };
    const explication = buildExplication(regions, ink);
    // Both plans share one layout, so the two sheets lie over each other exactly.
    const layout = choosePlanLayout(specification.room, explication);
    return [
        measurementSheet(specification, regions, layout, explication, ink),
        furnitureSheet(specification, regions, layout, explication, ink, options),
        ...scheduleSheets(specification, regions, ink),
        ...furnitureScheduleSheets(specification, ink),
    ];
};
