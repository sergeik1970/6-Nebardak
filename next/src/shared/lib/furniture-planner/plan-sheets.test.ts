import { describe, expect, it } from "vitest";
import { buildImagePdf } from "./plan-pdf";
import { buildDrawingPlanSpecification } from "./plan-export";
import {
    A3_LONG_MM,
    A3_SHORT_MM,
    BEARING_FILL,
    NON_BEARING_FILL,
    STAMP_HEIGHT_MM,
    STAMP_WIDTH_MM,
    buildPlanSheets,
    getDoorHandedness,
} from "./plan-sheets";
import { getDwgFurnitureSymbol } from "./dwg-furniture-symbols";
import { getDrawRoomRegions } from "./room-regions";
import {
    FALLBACK_FACE,
    SHEET_FONT_FAMILY,
    faceMetrics,
    sheetFontFace,
    textUnits,
    type PlanSheetFont,
} from "./sheet-font";
import type { DoorOpening, Room } from "./types";

const n = (value: number) => Math.round(value * 100) / 100;

const door = (overrides: Partial<DoorOpening> = {}): DoorOpening => ({
    id: "door",
    wall: "bottom",
    offset: 1000,
    width: 800,
    clearanceDepth: 800,
    hinge: "start",
    ...overrides,
});

const room: Room = {
    width: 6100,
    depth: 4200,
    wallThickness: 100,
    partitions: [
        { id: "wall", start: { x: 3000, y: 0 }, end: { x: 3000, y: 4200 }, thickness: 100 },
    ],
    doors: [
        door({ id: "entrance" }),
        door({ id: "inner", partitionId: "wall", wall: "left", offset: 2000 }),
    ],
    windows: [
        { id: "window", wall: "top", offset: 1000, width: 1500, sillHeight: 900, height: 1500 },
    ],
    radiators: [],
};

const specification = (items = 2) =>
    buildDrawingPlanSpecification({
        room,
        placements: Array.from({ length: items }, (_, index) => ({
            instanceId: `bed-${index}`,
            definitionId: "double-bed",
            x: 400,
            y: 400,
            rotation: 0 as const,
            roomName: "Спальня",
        })),
        conflictCount: 0,
        generatedAt: "2026-11-01T12:00:00.000Z",
    });

describe("drawing sheets", () => {
    it("follows the designer's order, sharing a sheet when doors are few", () => {
        expect(buildPlanSheets(specification()).map((sheet) => sheet.name)).toEqual([
            "Обмерный план",
            "План мебели",
            "Спецификация дверей и окон",
            "Спецификация мебели",
        ]);
    });

    it("gives doors and windows their own sheets when doors are many", () => {
        const many = Array.from({ length: 7 }, (_, index) =>
            door({ id: `door-${index}`, offset: 100 + index * 50 }),
        );
        const sheets = buildPlanSheets({ ...specification(), room: { ...room, doors: many } });
        expect(sheets.map((sheet) => sheet.name)).toEqual(
            expect.arrayContaining(["Спецификация дверей", "Спецификация окон"]),
        );
        expect(sheets).toHaveLength(5);
    });

    it("draws every sheet on A3 with the frame and title block", () => {
        for (const sheet of buildPlanSheets(specification())) {
            expect([sheet.width, sheet.height].sort((a, b) => a - b)).toEqual([
                A3_SHORT_MM,
                A3_LONG_MM,
            ]);
            // Binding margin 20 mm on the left, 5 mm elsewhere.
            expect(sheet.svg).toContain(
                `x="20" y="5" width="${sheet.width - 25}" height="${sheet.height - 10}"`,
            );
            expect(sheet.svg).toContain(`width="${STAMP_WIDTH_MM}" height="55"`);
            expect(sheet.svg).toContain(`>${sheet.name}<`);
        }
    });

    it("draws the walls of a plain rectangle as a closed right-angled ring", () => {
        const plan = buildPlanSheets(specification())[0].svg;
        const wall = /<path d="([^"]+)" fill="#6f6f6f"/.exec(plan)?.[1] ?? "";
        const rings = wall.split("Z").filter(Boolean);
        expect(rings).toHaveLength(2);
        for (const ring of rings) {
            const points = ring
                .slice(1)
                .split("L")
                .map((point) => point.split(" ").map(Number));
            expect(points).toHaveLength(4);
            points.forEach(([x, y], index) => {
                const [nextX, nextY] = points[(index + 1) % points.length];
                expect(x === nextX || y === nextY).toBe(true);
            });
        }
    });

    it("dimensions the walls in millimetres and lists the rooms", () => {
        const plan = buildPlanSheets(specification())[0].svg;
        expect(plan).toContain(">6100<");
        expect(plan).toContain(">4200<");
        expect(plan).toContain("Экспликация");
    });

    it("schedules doors and windows without the sample's last two window columns", () => {
        const schedule = buildPlanSheets(specification())[2].svg;
        expect(schedule).toContain(">800×2100<");
        expect(schedule).toContain(">700×2000<");
        expect(schedule).toContain(">1500×1500<");
        expect(schedule).toContain(">—<");
        expect(schedule).not.toContain("Створки");
        expect(schedule).not.toContain("Тип открывания");
    });

    it("warns in red under the door table only when an opening is narrow", () => {
        const schedule = (doors: DoorOpening[]) =>
            buildPlanSheets({ ...specification(), room: { ...room, doors } })[2].svg;
        expect(schedule(room.doors)).not.toContain("разобранном виде");
        const narrow = schedule([door({ id: "narrow", width: 650 }), ...room.doors]);
        expect(narrow).toContain(">650×2100<");
        expect(narrow).toContain(">550×2000<");
        expect(narrow).toContain("разобранном виде");
        expect(narrow).toContain('fill="#d0342c"');
        expect(narrow).toContain(">Проём Д1 700 мм или меньше (полотно 600 мм): габаритная мебель");
        // Exactly 700 still warns; the next step up does not.
        expect(schedule([door({ width: 700 })])).toContain("разобранном виде");
        expect(schedule([door({ width: 710 })])).not.toContain("разобранном виде");
        // Several narrow doorways share one note.
        expect(schedule([door({ width: 650 }), door({ id: "b", width: 600 })])).toContain(
            ">Проёмы Д1, Д2 700 мм",
        );
    });

    it("repeats the narrow-doorway warning in red under the furniture schedule", () => {
        const furniture = (doors: DoorOpening[]) => {
            const sheets = buildPlanSheets({ ...specification(), room: { ...room, doors } });
            return sheets
                .filter((sheet) => sheet.name === "Спецификация мебели")
                .map((sheet) => sheet.svg)
                .join("");
        };
        expect(furniture(room.doors)).not.toContain("разобранном виде");
        const narrow = furniture([door({ width: 700 })]);
        expect(narrow).toMatch(
            /fill="#d0342c">Проём Д1 700 мм или меньше \(полотно 600 мм\): габаритная мебель/,
        );
        // Long, so it wraps rather than running off the sheet.
        expect(narrow.match(/fill="#d0342c">/g)?.length).toBeGreaterThan(1);
        expect(narrow).toContain("Учтите при покупке.<");
        // Under the table, before the notes.
        expect(narrow.indexOf("Проём Д1")).toBeGreaterThan(narrow.indexOf("Кол-во"));
        expect(narrow.indexOf("Проём Д1")).toBeLessThan(narrow.indexOf("Ограничения"));
    });

    it("keeps the wall fills in named constants, dark for load-bearing", () => {
        expect(BEARING_FILL).toBe("#6f6f6f");
        expect(NON_BEARING_FILL).toBe("#d4d4d4");
    });

    it("fills walls by whether they bear load", () => {
        const plan = (changes: Partial<Room>) =>
            buildPlanSheets({ ...specification(), room: { ...room, ...changes } })[0].svg;
        const light = /<rect [^>]*fill="#d4d4d4"/;
        const dark = /<rect [^>]*fill="#6f6f6f"/;
        // A partition is non-load-bearing (light) until marked otherwise.
        expect(plan({})).toMatch(light);
        const bearing = plan({
            partitions: room.partitions?.map((partition) => ({ ...partition, loadBearing: true })),
        });
        expect(bearing).toMatch(dark);
        // The legend's light swatch is the only light rectangle left.
        expect(bearing.match(/<rect [^>]*fill="#d4d4d4"/g)).toHaveLength(1);
        expect(plan({ nonBearingWalls: ["rect-top"], partitions: [] })).toMatch(
            /<path d="[^"]+" fill="#d4d4d4"/,
        );
    });

    it("prints the reveal the person entered", () => {
        const windows = room.windows.map((window) => ({ ...window, revealDepth: 180 }));
        const schedule = buildPlanSheets({ ...specification(), room: { ...room, windows } })[2].svg;
        expect(schedule).toContain(">180<");
        expect(schedule).toContain("от плоскости стены до окна");
    });

    it("groups identical pieces and keeps the notes at the very end", () => {
        const sheets = buildPlanSheets(specification(2));
        const last = sheets[sheets.length - 1].svg;
        expect(last).toContain("Ограничения и допущения");
        expect(last).toContain("Проверено");
        expect(last).toContain(">2<");
    });

    it("carries long schedules onto further sheets", () => {
        const sheets = buildPlanSheets({
            ...specification(),
            items: Array.from({ length: 60 }, (_, index) => ({
                ...specification(1).items[0],
                instanceId: `piece-${index}`,
                width: 1000 + index,
            })),
        });
        expect(
            sheets.filter((sheet) => sheet.name === "Спецификация мебели").length,
        ).toBeGreaterThan(1);
    });

    it("escapes room and piece names", () => {
        const sheets = buildPlanSheets({
            ...specification(),
            items: [{ ...specification(1).items[0], roomName: "<Кабинет & Co>" }],
        });
        expect(sheets[sheets.length - 1].svg).toContain("&lt;Кабинет &amp; Co&gt;");
    });

    it("draws a plan at a standard scale that fits a whole flat", () => {
        const flat = {
            ...room,
            width: 16_000,
            depth: 9_000,
            partitions: [],
            doors: [],
            windows: [],
        };
        const [sheet] = buildPlanSheets({ ...specification(), room: flat, items: [] });
        expect(sheet.width).toBe(A3_LONG_MM);
    });
});

const PLAN_SCALES = [20, 25, 50, 75, 100, 150, 200];
const scaleOf = (svg: string) => Number(/>1:(\d+)</.exec(svg)?.[1]);

const withRadiator: Room = {
    ...room,
    radiators: [
        { id: "radiator", wall: "top", offset: 1325, width: 850, depth: 80, clearanceDepth: 100 },
    ],
};

/** Without an embedded face the fallback draws: its em is sized from its capital height. */
const emFor = (height: number) => n(height / FALLBACK_FACE.cap);
/** The GOST letter heights a sheet's font sizes stand for. */
const letterHeights = (svg: string) =>
    Array.from(
        svg.matchAll(/font-size="([\d.]+)"/g),
        (match) => Math.round(Number(match[1]) * FALLBACK_FACE.cap * 10) / 10,
    );

/** One plain room, so the only places a size can come from are the dimensions. */
const plain: Room = { ...room, partitions: [], doors: [], windows: [] };
/** The sheet without the pieces' own dimensions (from the DWG library). */
const withoutFurnitureDims = (svg: string) =>
    svg.replace(/<g data-furniture-dims="[^"]*">.*?<\/g>/g, "");

describe("plan sheets as drawings", () => {
    it("letters every sheet in GOST heights only", () => {
        for (const sheet of buildPlanSheets(specification())) {
            new Set(letterHeights(sheet.svg)).forEach((height) =>
                expect([2.5, 3.5, 5, 7]).toContain(height),
            );
        }
    });

    it("sets the drafting stack and inlines an embedded face on every sheet", () => {
        const plainSheets = buildPlanSheets(specification());
        plainSheets.forEach((sheet) => {
            expect(sheet.svg).toContain(
                `font-family="osifont, 'GOST type B', ISOCPEUR, Arial, sans-serif"`,
            );
            expect(sheet.svg).not.toContain("@font-face");
        });
        const font = sheetFontFace("osifont", "data:font/ttf;base64,AAAA");
        buildPlanSheets(specification(), { font }).forEach((sheet) => {
            expect(sheet.svg).toContain(`<style><![CDATA[${font.css}]]></style>`);
            expect(sheet.svg).toContain(`font-family="osifont, 'GOST type B'`);
        });
    });

    it("writes the scale into the title block of both plans and only there", () => {
        const sheets = buildPlanSheets(specification());
        expect(PLAN_SCALES).toContain(scaleOf(sheets[0].svg));
        expect(scaleOf(sheets[1].svg)).toBe(scaleOf(sheets[0].svg));
        sheets.slice(2).forEach((sheet) => expect(sheet.svg).not.toMatch(/>1:\d+</));
    });

    it("dimensions the furniture plan like the measurement plan", () => {
        const [measurement, furniture] = buildPlanSheets(specification());
        expect(furniture.svg).toContain(">6100<");
        expect(furniture.svg).toContain(">4200<");
        // Window and door chains along the outside.
        expect(furniture.svg).toContain(">1500<");
        // The pieces' own dimensions aside, the same figures as the measurement plan.
        const figures = (svg: string) =>
            Array.from(
                withoutFurnitureDims(svg).matchAll(/>(\d{3,5})</g),
                (match) => match[1],
            ).sort();
        expect(figures(furniture.svg)).toEqual(figures(measurement.svg));
    });

    it("dimensions each piece as the DWG library does, figures upright and off the wall", () => {
        const spec = buildDrawingPlanSpecification({
            room: plain,
            placements: [
                { instanceId: "bed", definitionId: "double-bed", x: 1000, y: 0, rotation: 0 },
                {
                    instanceId: "wardrobe",
                    definitionId: "wardrobe-medium",
                    x: 0,
                    y: 2000,
                    rotation: 270,
                    width: 1500,
                    depth: 600,
                },
                { instanceId: "sofa", definitionId: "sofa-three", x: 3000, y: 3000, rotation: 180 },
            ],
            conflictCount: 0,
            generatedAt: "2026-12-05T12:00:00.000Z",
        });
        const sheet = buildPlanSheets(spec)[1];
        const group = (id: string) =>
            new RegExp(`<g data-furniture-dims="${id}">(.*?)</g>`).exec(sheet.svg)?.[1] ?? "";
        const shown = (id: string) =>
            Array.from(group(id).matchAll(/>(\d{3,5})</g), (match) => Number(match[1])).sort();
        expect(shown("bed")).toEqual([1800, 2000]);
        expect(shown("wardrobe")).toEqual([1500, 600]);
        expect(shown("sofa")).toEqual([2200, 950]);
        // Upright: never turned past a quarter, whatever the piece's rotation.
        for (const id of ["bed", "wardrobe", "sofa"])
            for (const [, angle] of Array.from(group(id).matchAll(/rotate\((-?[\d.]+)/g)))
                expect(Math.abs(Number(angle))).toBeLessThanOrEqual(90);
        // The wardrobe's 1500 stood on its wall side: it folds back into the room,
        // its figures clear of the wall.
        const rooms = roomsOnPaper(sheet, plain).flat();
        const left = Math.min(...rooms.map((rect) => rect.left));
        const xs = Array.from(group("wardrobe").matchAll(/<text x="([\d.]+)"/g), (m) =>
            Number(m[1]),
        );
        expect(xs.length).toBeGreaterThan(0);
        xs.forEach((x) => expect(x).toBeGreaterThan(left));
    });

    it("draws furniture with the designer's DWG symbols, line art only where they have none", () => {
        const spec = buildDrawingPlanSpecification({
            room,
            placements: [
                {
                    instanceId: "bed",
                    definitionId: "double-bed",
                    x: 400,
                    y: 400,
                    rotation: 0 as const,
                },
                {
                    instanceId: "sink",
                    definitionId: "kitchen-sink",
                    x: 3400,
                    y: 200,
                    rotation: 0 as const,
                },
            ],
            conflictCount: 0,
            generatedAt: "2026-11-01T12:00:00.000Z",
        });
        const bed = getDwgFurnitureSymbol("double-bed", 1800, 2000)!;
        const furniture = buildPlanSheets(spec, {
            furnitureArt: (item) => `<path d="M0 0" data-art="${item.definitionId}"/>`,
        })[1].svg;
        expect(furniture).toContain(`d="${bed.d}"`);
        expect(furniture).not.toContain('data-art="double-bed"');
        expect(furniture).toContain('data-art="kitchen-sink"');
    });

    it("dimensions in the DWG's «Арх» style: 2.5 mm ticks, 1.25 mm overshoot", () => {
        const furniture = withoutFurnitureDims(buildPlanSheets(specification())[1].svg);
        const ticks = Array.from(
            furniture.matchAll(
                /<line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)" stroke="#1a1a1a" stroke-width="0.5"\/>/g,
            ),
            ([, x1, y1, x2, y2]) => [Number(x2) - Number(x1), Number(y1) - Number(y2)],
        ).filter(([dx, dy]) => Math.abs(dx - dy) < 0.01 && dx > 0);
        expect(ticks.length).toBeGreaterThan(0);
        ticks.forEach(([dx]) => expect(dx).toBeCloseTo(2.5, 2));
    });

    it("gives every room its clear width and depth inside, a lone room too", () => {
        const sheets = buildPlanSheets({ ...specification(), room: plain });
        for (const sheet of sheets.slice(0, 2)) {
            // Two outer sides each, plus the one from wall to wall inside.
            expect(sheet.svg.match(/>6100</g)).toHaveLength(3);
            expect(sheet.svg.match(/>4200</g)).toHaveLength(3);
        }
        // Two rooms: each one's own width.
        const split = buildPlanSheets(specification())[1].svg;
        expect(split).toContain(">2950<");
        expect(split).toContain(">3050<");
    });

    it("explains the wall fills and the radiator on both plans, portrait sheets included", () => {
        const tall: Room = { ...withRadiator, width: 2400, depth: 11_000, partitions: [] };
        for (const changes of [room, tall]) {
            const sheets = buildPlanSheets({ ...specification(), room: changes });
            for (const sheet of sheets.slice(0, 2)) {
                expect(sheet.svg).toContain(">Несущие стены<");
                expect(sheet.svg).toContain(">Ненесущие стены<");
                expect(sheet.svg).toContain(">Радиатор<");
                expect(sheet.svg).toMatch(/<rect [^>]*fill="#6f6f6f"/);
                expect(sheet.svg).toMatch(/<rect [^>]*fill="#d4d4d4"/);
            }
        }
        expect(buildPlanSheets({ ...specification(), room: tall })[0].width).toBe(A3_SHORT_MM);
    });

    it("draws radiators as red rectangles on both plans", () => {
        const sheets = buildPlanSheets({ ...specification(), room: withRadiator });
        for (const sheet of sheets.slice(0, 2)) {
            const scale = scaleOf(sheet.svg);
            const radiator = new RegExp(
                `<rect [^>]*width="${n(850 / scale)}" height="${n(80 / scale)}" fill="[^"]+" stroke="#d0342c" stroke-width="0.25"`,
            );
            expect(sheet.svg).toMatch(radiator);
        }
    });

    it("rules the explication as GOST's 15/80/20/10 mm table above the title block", () => {
        const sheets = buildPlanSheets(specification());
        for (const sheet of sheets.slice(0, 2)) {
            const svg = sheet.svg;
            const match =
                /<rect x="([\d.]+)" y="([\d.]+)" width="125" height="([\d.]+)" fill="none" stroke="#1a1a1a" stroke-width="0.5"\/>/.exec(
                    svg,
                );
            expect(match).not.toBeNull();
            const [x, y, height] = match!.slice(1).map(Number);
            // Header 20 mm, then two rooms and the total at 8 mm each.
            expect(height).toBe(20 + 8 * 3);
            const across = (at: number, width: number) =>
                `<line x1="${n(x)}" y1="${n(at)}" x2="${n(x + 125)}" y2="${n(at)}" stroke="#1a1a1a" stroke-width="${width}"/>`;
            expect(svg).toContain(across(y + 20, 0.5));
            expect(svg).toContain(across(y + 28, 0.18));
            expect(svg).toContain(across(y + 36, 0.18));
            [15, 95, 115].forEach((offset) =>
                expect(svg).toContain(
                    `<line x1="${n(x + offset)}" y1="${n(y)}" x2="${n(x + offset)}" y2="${n(y + height)}" stroke="#1a1a1a" stroke-width="0.18"/>`,
                ),
            );
            // Number centred, area right-aligned with one decimal and a comma.
            expect(svg).toMatch(
                new RegExp(`<text x="${n(x + 7.5)}" [^>]*text-anchor="middle"[^>]*>1<`),
            );
            expect(svg).toMatch(
                new RegExp(`<text x="${n(x + 114)}" [^>]*text-anchor="end"[^>]*>12,4<`),
            );
            expect(svg).toMatch(/text-anchor="end" font-weight="600">25,2</);
            expect(svg).toContain(">Итого, м²<");
            // Headers wrap (and hyphenate) inside their narrow cells, as on the sample.
            expect(svg).toContain(">Номер<");
            expect(svg).toContain(">поме-<");
            expect(svg).toContain(">Кат.*<");
            expect(svg).toContain(">Наименование<");
            expect(svg).toContain(">Площадь<");
            expect(svg).toContain("* Категория помещения по взрывопожарной и пожарной опасности;");
            // On the right, standing on the title block.
            const frameRight = sheet.width - 5;
            const stampTop = sheet.height - 5 - STAMP_HEIGHT_MM;
            expect(x + 125).toBeLessThanOrEqual(frameRight);
            expect(x).toBeGreaterThanOrEqual(frameRight - STAMP_WIDTH_MM);
            expect(y + height).toBeLessThan(stampTop);
            // Clear of the plan: the walls end above it or beside it.
            const wall = /<path d="([^"]+)" fill="#6f6f6f"/.exec(svg)![1];
            const points = Array.from(wall.matchAll(/([\d.]+) ([\d.]+)/g), (point) => [
                Number(point[1]),
                Number(point[2]),
            ]);
            const right = Math.max(...points.map(([px]) => px));
            const bottom = Math.max(...points.map(([, py]) => py));
            expect(right < x || bottom < y - 7).toBe(true);
        }
    });

    it("keeps the explication's text at 2.5 mm or more however long the list", () => {
        const many = Array.from({ length: 29 }, (_, index) => ({
            id: `wall-${index}`,
            start: { x: 1000 * (index + 1), y: 0 },
            end: { x: 1000 * (index + 1), y: 4200 },
            thickness: 100,
        }));
        const svg = buildPlanSheets({
            ...specification(),
            room: { ...room, width: 30_000, partitions: many, doors: [], windows: [] },
        })[0].svg;
        expect(svg).toContain(">30<");
        letterHeights(svg).forEach((height) => expect(height).toBeGreaterThanOrEqual(2.5));
    });

    it("draws no numbered squares on the furniture, only the rooms' round tags", () => {
        const plan = buildPlanSheets(specification(1))[1].svg;
        expect(plan).not.toMatch(/<rect [^>]*width="6" height="6" fill="#fff"/);
        expect(plan).not.toContain("Позиция по спецификации мебели");
        // Rooms keep their round tags: 5 mm figures in a 10 mm circle.
        expect(plan).toMatch(
            new RegExp(`<circle [^>]*r="5"[^>]*/><text [^>]*font-size="${emFor(5)}"[^>]*>1<`),
        );
    });

    it("sizes the em so the face's capitals are the GOST height", () => {
        const font = sheetFontFace(SHEET_FONT_FAMILY, "data:font/ttf;base64,AAAA");
        const plan = buildPlanSheets(specification(1), { font })[1].svg;
        const { cap } = faceMetrics(font);
        expect(plan).toContain(
            `font-size="${n(3.5 / cap)}" text-anchor="middle" font-weight="400">1<`,
        );
    });

    it("leaves a small piece untagged: no leader, no square beside it", () => {
        const flat: Room = { ...plain, width: 16_000, depth: 9_000 };
        const table = buildDrawingPlanSpecification({
            room: flat,
            placements: [
                {
                    instanceId: "table",
                    definitionId: "bedside-table",
                    x: 3000,
                    y: 0,
                    rotation: 0,
                    roomName: "Спальня",
                },
            ],
            conflictCount: 0,
            generatedAt: "2026-11-01T12:00:00.000Z",
        });
        const plan = buildPlanSheets(table)[1].svg;
        expect(plan).not.toMatch(/<circle [^>]*r="0.45"/);
        expect(plan).not.toMatch(/<rect [^>]*width="6" height="6"/);
    });

    it("draws the window frame at the measured reveal from the room's face", () => {
        const offsets = (revealDepth?: number) => {
            const windows = [{ ...room.windows[0], revealDepth }];
            const svg = buildPlanSheets({
                ...specification(),
                room: { ...plain, windows },
            })[0].svg;
            const scale = scaleOf(svg);
            const span = n(1500 / scale);
            const ys = Array.from(
                svg.matchAll(
                    /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke/g,
                ),
            )
                .filter(
                    ([, x1, y1, x2, y2]) =>
                        y1 === y2 && Math.abs(n(Number(x2) - Number(x1)) - span) < 0.02,
                )
                .map(([, , y1]) => Number(y1));
            const face = Math.max(...ys);
            return {
                scale,
                offsets: ys
                    .map((y) => n(face - y))
                    .filter((offset) => offset <= n(100 / scale) + 0.01),
            };
        };
        const plainWindow = offsets();
        const measured = offsets(60);
        expect(plainWindow.offsets).not.toContain(n(60 / measured.scale));
        expect(measured.offsets).toContain(n(60 / measured.scale));
        // Both faces of the wall stay drawn.
        expect(measured.offsets).toContain(0);
        expect(measured.offsets).toContain(n(100 / measured.scale));
    });
});

/* What lands where on a plan --------------------------------------------- */

interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

const gost = sheetFontFace(SHEET_FONT_FAMILY, "data:font/ttf;base64,AAAA");
const FONTS: [string, PlanSheetFont | undefined][] = [
    ["the fallback face", undefined],
    ["the GOST face", gost],
];

const unescape = (value: string) =>
    value
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&");

/** A sheet's texts with the paper each covers, measured as the sheet measures them. */
const sheetTexts = (svg: string, font?: PlanSheetFont) => {
    const { advance, cap, bold } = faceMetrics(font);
    return Array.from(
        svg.matchAll(
            /<text x="([\d.-]+)" y="([\d.-]+)" font-size="([\d.]+)" text-anchor="(\w+)" font-weight="(\d+)"([^>]*)>([^<]*)<\/text>/g,
        ),
        ([, x, y, em, anchor, weight, rest, raw]) => {
            const value = unescape(raw);
            const height = Number(em) * cap;
            const width =
                textUnits(value) * Number(em) * advance * (Number(weight) >= 600 ? bold : 1);
            const start = anchor === "middle" ? -width / 2 : anchor === "end" ? -width : 0;
            const [px, py] = [Number(x), Number(y)];
            // Turned up the page: the line runs bottom to top, its letters left of x.
            const box: Box = rest.includes("rotate(-90")
                ? { left: px - height, right: px, top: py - start - width, bottom: py - start }
                : { left: px + start, right: px + start + width, top: py - height, bottom: py };
            return {
                value,
                x: px,
                size: Math.round(height * 10) / 10,
                halo: rest.includes('stroke="#fff"'),
                box,
            };
        },
    );
};
type SheetText = ReturnType<typeof sheetTexts>[number];

const boxesOverlap = (a: Box, b: Box) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Whether a box lies in the union of rectangles, judged at its corners, edge middles and centre. */
const inside = (box: Box, rects: Box[], slack = 0.05) =>
    [box.left, (box.left + box.right) / 2, box.right].every((x) =>
        [box.top, (box.top + box.bottom) / 2, box.bottom].every((y) =>
            rects.some(
                (rect) =>
                    x >= rect.left - slack &&
                    x <= rect.right + slack &&
                    y >= rect.top - slack &&
                    y <= rect.bottom + slack,
            ),
        ),
    );

/** Each room's clear area on a plan sheet, found from where the walls' inner contour lands. */
const roomsOnPaper = (sheet: { svg: string }, plan: Room) => {
    const scale = scaleOf(sheet.svg);
    const wall = /<path d="([^"]+)" fill="#6f6f6f" fill-rule="evenodd"/.exec(sheet.svg)![1];
    const contour = Array.from(wall.split("Z")[1].matchAll(/([\d.]+) ([\d.]+)/g), (point) => [
        Number(point[1]),
        Number(point[2]),
    ]);
    const left = Math.min(...contour.map(([x]) => x));
    const top = Math.min(...contour.map(([, y]) => y));
    return getDrawRoomRegions(plan).map((region) =>
        region.clearRects.map((rect) => ({
            left: left + rect.left / scale,
            top: top + rect.top / scale,
            right: left + rect.right / scale,
            bottom: top + rect.bottom / scale,
        })),
    );
};

/** Room tags in drawing order: the circle, its number, and the area and height lines after it. */
const roomTagsOn = (sheet: { svg: string; height: number }, font?: PlanSheetFont) => {
    const circles = Array.from(
        sheet.svg.matchAll(
            /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="#fff" stroke="#1a1a1a"/g,
        ),
    ).filter(([, , cy]) => Number(cy) < sheet.height - 5 - STAMP_HEIGHT_MM);
    return circles.map((circle, index) => {
        const [cx, cy, r] = circle.slice(1, 4).map(Number);
        const texts = sheetTexts(
            sheet.svg.slice(circle.index, circles[index + 1]?.index ?? sheet.svg.length),
            font,
        );
        // A tag standing outside a room too small for it is tied to a dot in the room.
        const dot = /<circle cx="([\d.]+)" cy="([\d.]+)" r="0.45" fill="#1a1a1a"\/>$/.exec(
            sheet.svg.slice(0, circle.index),
        );
        return {
            number: Number(texts[0].value),
            circle: { left: cx - r, top: cy - r, right: cx + r, bottom: cy + r },
            lines: texts.slice(1).filter((entry) => /^[SH]: /.test(entry.value)),
            leader: dot ? { x: Number(dot[1]), y: Number(dot[2]) } : null,
        };
    });
};

const openingTagsOn = (texts: SheetText[]) =>
    texts.filter((entry) => entry.halo && /^[ДО]\d+$/.test(entry.value));
/** A room's own clear size: haloed figures, the only ones drawn inside a plan. */
const roomFiguresOn = (texts: SheetText[]) =>
    texts.filter((entry) => entry.halo && /^\d+$/.test(entry.value));

/** The reviewer's flat at 1:50: a hall, two narrow WCs and a door into each. */
const smallFlat: Room = {
    width: 10000,
    depth: 6000,
    wallThickness: 300,
    partitions: [
        { id: "a", start: { x: 4000, y: 0 }, end: { x: 4000, y: 6000 }, thickness: 100 },
        { id: "b", start: { x: 4000, y: 3000 }, end: { x: 10000, y: 3000 }, thickness: 100 },
        { id: "c", start: { x: 4000, y: 4600 }, end: { x: 5800, y: 4600 }, thickness: 80 },
        { id: "d", start: { x: 5800, y: 3000 }, end: { x: 5800, y: 6000 }, thickness: 80 },
        { id: "e", start: { x: 4900, y: 4600 }, end: { x: 4900, y: 6000 }, thickness: 80 },
    ],
    doors: [
        door({ id: "d1", offset: 7000, width: 900, swingDirection: "outward" }),
        door({ id: "d2", wall: "top", partitionId: "c", offset: 100, width: 600 }),
        door({ id: "d3", wall: "left", partitionId: "d", offset: 300, width: 700 }),
    ],
    windows: [{ id: "w1", wall: "top", offset: 1500, width: 1500, sillHeight: 900, height: 1500 }],
    radiators: [],
};

/** A 2900 × 850 pantry, 8.5 mm deep at 1:100, and a sliver too narrow for any figure. */
const pantryFlat: Room = {
    width: 20000,
    depth: 10000,
    wallThickness: 300,
    partitions: [
        { id: "a", start: { x: 6000, y: 0 }, end: { x: 6000, y: 10000 }, thickness: 100 },
        { id: "b", start: { x: 6000, y: 900 }, end: { x: 9000, y: 900 }, thickness: 100 },
        { id: "c", start: { x: 9000, y: 0 }, end: { x: 9000, y: 10000 }, thickness: 100 },
        { id: "d", start: { x: 6000, y: 6000 }, end: { x: 9000, y: 6000 }, thickness: 100 },
        { id: "e", start: { x: 9000, y: 5000 }, end: { x: 20000, y: 5000 }, thickness: 100 },
        { id: "f", start: { x: 9400, y: 5000 }, end: { x: 9400, y: 10000 }, thickness: 100 },
    ],
    doors: [
        door({ id: "d1", offset: 7000, width: 900 }),
        door({ id: "d2", wall: "top", partitionId: "b", offset: 700, width: 700 }),
    ],
    windows: [{ id: "w1", wall: "top", offset: 1500, width: 1500, sillHeight: 900, height: 1500 }],
    radiators: [],
};

const plansOf = (plan: Room, font?: PlanSheetFont, items = specification(0).items) =>
    buildPlanSheets({ ...specification(), room: plan, items }, { font }).slice(0, 2);

describe("room tags and room dimensions on small rooms", () => {
    it.each(FONTS)("keeps each tag, area and height inside its room in %s", (_, font) => {
        for (const plan of [smallFlat, pantryFlat]) {
            for (const sheet of plansOf(plan, font)) {
                const rooms = roomsOnPaper(sheet, plan);
                const tags = roomTagsOn(sheet, font);
                const openings = openingTagsOn(sheetTexts(sheet.svg, font));
                expect(tags.map((tag) => tag.number)).toEqual(rooms.map((_, index) => index + 1));
                tags.forEach((tag) => {
                    const home = rooms[tag.number - 1];
                    const covers = [tag.circle, ...tag.lines.map((entry) => entry.box)];
                    covers.forEach((box) => {
                        // In its room, or for a room too small for it, beside it on a leader
                        // and still off every wall.
                        if (tag.leader) {
                            const { x, y } = tag.leader;
                            const dot = { left: x, top: y, right: x, bottom: y };
                            expect(inside(dot, home)).toBe(true);
                            expect(inside(box, rooms.flat())).toBe(true);
                        } else expect(inside(box, home)).toBe(true);
                        // Д1, О1 stay readable beside it.
                        openings.forEach((opening) =>
                            expect(boxesOverlap(box, opening.box)).toBe(false),
                        );
                    });
                });
            }
        }
        // Only the 300 mm sliver needs a leader.
        const leaders = plansOf(pantryFlat, font).flatMap((sheet) =>
            roomTagsOn(sheet, font).filter((tag) => tag.leader),
        );
        expect(leaders.map((tag) => tag.number)).toEqual([6, 6]);
    });

    it("draws a roomy room's tag in full and a small room's smaller", () => {
        const [measurement] = plansOf(smallFlat);
        const tags = roomTagsOn(measurement);
        // The 23.7 m² room: a 10 mm circle, area and height in 3.5 mm letters.
        expect(tags[0].circle.right - tags[0].circle.left).toBe(10);
        expect(tags[0].lines.map((entry) => [entry.value.slice(0, 2), entry.size])).toEqual([
            ["S:", 3.5],
            ["H:", 3.5],
        ]);
        // The 810 mm WC behind its door: the number alone, in a smaller circle.
        expect(tags[4].lines).toEqual([]);
        expect(tags[4].circle.right - tags[4].circle.left).toBeLessThan(10);
        // The 850 mm pantry at 1:100 still gets its number, inside it.
        const pantry = roomTagsOn(plansOf(pantryFlat)[0]).find((tag) => tag.number === 1)!;
        expect(pantry.circle.bottom - pantry.circle.top).toBeLessThan(8.5);
    });

    it.each(FONTS)("never hides a room's dimension figure under a tag in %s", (_, font) => {
        for (const plan of [smallFlat, pantryFlat, room]) {
            for (const sheet of plansOf(plan, font)) {
                const texts = sheetTexts(sheet.svg, font);
                const tags = roomTagsOn(sheet, font).flatMap((tag) => [
                    tag.circle,
                    ...tag.lines.map((entry) => entry.box),
                ]);
                const covers = [...tags, ...openingTagsOn(texts).map((entry) => entry.box)];
                const figures = roomFiguresOn(texts);
                figures.forEach((figure) =>
                    covers.forEach((cover) => expect(boxesOverlap(figure.box, cover)).toBe(false)),
                );
                // Nor do a room's two figures sit on each other.
                figures.forEach((figure, index) =>
                    figures
                        .slice(index + 1)
                        .forEach((other) =>
                            expect(boxesOverlap(figure.box, other.box)).toBe(false),
                        ),
                );
            }
        }
        // Every room of the small flat keeps both its sizes, the WCs' 810 and 820 too.
        const figures = roomFiguresOn(sheetTexts(plansOf(smallFlat, font)[0].svg, font));
        expect(figures).toHaveLength(2 * getDrawRoomRegions(smallFlat).length);
        expect(figures.map((figure) => figure.value)).toEqual(
            expect.arrayContaining(["810", "820", "1360", "1710", "1510"]),
        );
    });

    it.each(FONTS)(
        "keeps a room's dimension inside the room, or leaves it out, in %s",
        (_, font) => {
            const regions = getDrawRoomRegions(pantryFlat);
            const sliver = regions.findIndex(
                (region) => region.bounds.right - region.bounds.left <= 300,
            );
            expect(sliver).toBeGreaterThanOrEqual(0);
            for (const sheet of plansOf(pantryFlat, font)) {
                expect(scaleOf(sheet.svg)).toBe(100);
                const rooms = roomsOnPaper(sheet, pantryFlat);
                const figures = roomFiguresOn(sheetTexts(sheet.svg, font));
                figures.forEach((figure) =>
                    expect(rooms.some((clear) => inside(figure.box, clear))).toBe(true),
                );
                // The pantry's 2900, line and figure, within its 8.5 mm.
                const [pantry] = rooms[0];
                expect(rooms[0]).toHaveLength(1);
                expect(pantry.bottom - pantry.top).toBeCloseTo(8.5, 1);
                expect(
                    figures.some(
                        (figure) => figure.value === "2900" && inside(figure.box, [pantry]),
                    ),
                ).toBe(true);
                const lines = Array.from(
                    sheet.svg.matchAll(
                        /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#1a1a1a" stroke-width="0.18"\/>/g,
                    ),
                    (match) => match.slice(1).map(Number),
                ).filter(([x1, y1, x2, y2]) => y1 === y2 && Math.abs(x2 - x1 - 29) < 0.02);
                expect(lines.some(([, y]) => y > pantry.top && y < pantry.bottom)).toBe(true);
                // A 300 mm sliver is 3 mm on paper: too narrow for a figure, so it gets none.
                expect(figures.some((figure) => inside(figure.box, rooms[sliver]))).toBe(false);
            }
        },
    );
});

describe("schedule cells", () => {
    // The longest name the planner keeps for a room.
    const LONG = "Кухня-гостиная с выходом на лоджию, рабочим местом у окна и большим шкафом-купе";
    const named = (plan: Room, names: string[]): Room => ({
        ...plan,
        regions: {
            version: 1,
            items: getDrawRoomRegions(plan).map((region, index) => ({
                signature: region.signature,
                name: names[index] ?? region.name,
            })),
        },
    });
    const longNames = (pieces: number, font?: PlanSheetFont) => {
        const plan = named(room, [LONG, LONG]);
        const base = buildDrawingPlanSpecification({
            room: plan,
            placements: Array.from({ length: pieces }, (_, index) => ({
                instanceId: `bed-${index}`,
                definitionId: "double-bed",
                x: 400,
                y: 400,
                rotation: 0 as const,
                roomName: LONG,
            })),
            conflictCount: 0,
            generatedAt: "2026-11-01T12:00:00.000Z",
        });
        // Each a size of its own, so each takes a row of the schedule.
        const items = base.items.map((item, index) => ({ ...item, width: item.width + index }));
        return buildPlanSheets({ ...base, items }, { font }).slice(2);
    };

    /** Each ruled table on a sheet: its outline and the rules between its columns. */
    const tablesOn = (svg: string) =>
        Array.from(
            svg.matchAll(
                /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="none" stroke="#1a1a1a" stroke-width="0.5"\/>/g,
            ),
            (match) => match.slice(1).map(Number),
        )
            // Not the sheet's frame.
            .filter(([x, y]) => x !== 20 || y !== 5)
            .map(([x, y, width, height]) => {
                const rules = Array.from(
                    svg.matchAll(
                        /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#1a1a1a" stroke-width="0.18"\/>/g,
                    ),
                    (match) => match.slice(1).map(Number),
                )
                    .filter(([x1, y1, x2, y2]) => x1 === x2 && y1 === n(y) && y2 === n(y + height))
                    .map(([x1]) => x1);
                const edges = [x, ...rules.sort((a, b) => a - b), n(x + width)];
                return { box: { left: x, top: y, right: x + width, bottom: y + height }, edges };
            });

    it.each(FONTS)("keeps every value and header inside its column in %s", (_, font) => {
        const sheets = longNames(3, font);
        let checked = 0;
        sheets.forEach((sheet) => {
            const texts = sheetTexts(sheet.svg, font);
            tablesOn(sheet.svg).forEach((table) => {
                texts
                    .filter((entry) => inside(entry.box, [table.box], 0))
                    .forEach((entry) => {
                        const column = table.edges.findIndex(
                            (edge, index) => entry.x >= edge && entry.x < table.edges[index + 1],
                        );
                        expect(entry.box.right).toBeLessThanOrEqual(table.edges[column + 1] - 1);
                        checked += 1;
                    });
            });
        });
        // Both schedules' headers and rows were looked at, the window table's long name too.
        expect(checked).toBeGreaterThan(30);
        const words = sheets
            .map((sheet) =>
                sheetTexts(sheet.svg, font)
                    .map((entry) => entry.value)
                    .join(" "),
            )
            .join(" ");
        // Wrapped, not cut: every word of the name is there, in the window table and the schedule.
        LONG.split(" ").forEach((word) => expect(words).toContain(word));
        expect(words).not.toContain("…");
    });

    it("keeps a long schedule of tall rows above the title block", () => {
        const sheets = longNames(60).filter((sheet) => sheet.name === "Спецификация мебели");
        expect(sheets.length).toBeGreaterThan(1);
        sheets.forEach((sheet) =>
            tablesOn(sheet.svg).forEach((table) =>
                expect(table.box.bottom).toBeLessThanOrEqual(
                    sheet.height - 5 - STAMP_HEIGHT_MM - 6 + 0.01,
                ),
            ),
        );
    });
});

describe("door handedness", () => {
    // A door in the bottom wall, seen on a plan with y growing downwards.
    const wall: Room = { ...room, partitions: [], doors: [] };

    it("flips with the hinge side", () => {
        expect(getDoorHandedness(door({ hinge: "start" }), wall)).not.toBe(
            getDoorHandedness(door({ hinge: "end" }), wall),
        );
    });

    it("flips with the swing direction", () => {
        expect(getDoorHandedness(door({ swingDirection: "inward" }), wall)).not.toBe(
            getDoorHandedness(door({ swingDirection: "outward" }), wall),
        );
    });

    it("names a door without one hand plainly", () => {
        expect(getDoorHandedness(door({ doorKind: "sliding-single" }), wall)).toBe("раздвижная");
        expect(getDoorHandedness(door({ doorKind: "swing-double" }), wall)).toBe("двустворчатая");
    });
});

describe("image PDF", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = buildImagePdf([
        { width: 420, height: 297, pixelWidth: 10, pixelHeight: 7, jpeg },
        { width: 297, height: 420, pixelWidth: 7, pixelHeight: 10, jpeg },
    ]);
    const body = new TextDecoder("latin1").decode(pdf);

    it("has one A3 page per sheet in its own orientation", () => {
        expect(body.startsWith("%PDF-1.4")).toBe(true);
        expect(body).toContain("/Count 2");
        expect(body).toContain("/MediaBox [0 0 1190.55 841.89]");
        expect(body).toContain("/MediaBox [0 0 841.89 1190.55]");
    });

    it("points its cross-reference table at the real objects", () => {
        const start = Number(/startxref\n(\d+)/.exec(body)?.[1]);
        expect(body.slice(start, start + 4)).toBe("xref");
        const offsets = Array.from(body.matchAll(/^(\d{10}) 00000 n $/gm), (match) =>
            Number(match[1]),
        );
        expect(offsets).toHaveLength(8);
        offsets.forEach((offset, index) =>
            expect(body.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true),
        );
    });
});
