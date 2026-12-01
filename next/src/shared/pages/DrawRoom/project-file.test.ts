import { describe, expect, it } from "vitest";
import {
    parseDrawingProject,
    serializeDrawingProject,
    type DrawingProjectScene,
} from "./project-file";
const scene: DrawingProjectScene = {
    segments: [{ id: "wall", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }],
    doors: [
        {
            id: "door",
            wall: "top",
            offset: 1000,
            width: 900,
            clearanceDepth: 900,
            drawingHostId: "wall",
            height: 2000,
        },
    ],
    windows: [
        { id: "window", wall: "top", offset: 2500, width: 1000, height: 1400, sillHeight: 900 },
    ],
    radiators: [
        {
            id: "radiator-1",
            drawingHostId: "wall",
            wall: "top",
            offset: 2600,
            width: 800,
            depth: 100,
            clearanceDepth: 300,
        },
    ],
    wallThickness: 100,
    furniture: [
        {
            id: "bed",
            definitionId: "single-bed",
            x: 300,
            y: 1500,
            width: 900,
            depth: 2100,
            rotation: 90,
            locked: true,
        },
        {
            id: "table-and-four-chairs",
            definitionId: "dining-rect-four",
            x: 13050,
            y: 1600,
            width: 1600,
            depth: 1800,
            rotation: 0,
        },
    ],
    regions: { version: 1, items: [{ signature: "room", name: "Спальня", kind: "bedroom" }] },
};
describe("drawing project files", () => {
    it("round-trips furniture sizes, rotation, physical hosts and room names", () => {
        expect(parseDrawingProject(serializeDrawingProject(scene))).toEqual(scene);
    });
    it("keeps unfinished drawings valid", () => {
        expect(
            parseDrawingProject(
                serializeDrawingProject({ ...scene, segments: [], doors: [], windows: [] }),
            ).segments,
        ).toEqual([]);
    });
    it.each([50, 75, 150, 380, 600])(
        "opens any outer wall thickness the wall card can save: %i mm",
        (wallThickness) => {
            expect(
                parseDrawingProject(serializeDrawingProject({ ...scene, wallThickness }))
                    .wallThickness,
            ).toBe(wallThickness);
        },
    );
    it("keeps each wall's type and a partition's own thickness", () => {
        const segments = [
            { ...scene.segments[0], loadBearing: false },
            {
                id: "partition",
                start: { x: 2000, y: 0 },
                end: { x: 2000, y: 3000 },
                loadBearing: true,
                thickness: 250,
            },
        ];
        expect(
            parseDrawingProject(serializeDrawingProject({ ...scene, segments })).segments,
        ).toEqual(segments);
    });
    it.each([
        { doors: [null] },
        { windows: [{ id: "bad", wall: "top", offset: 0, width: -1 }] },
        { windows: [{ id: "bad", wall: "top", offset: 0, width: 900, sillHeight: -1 }] },
        { segments: [{ id: "bad", start: { x: "0", y: 0 }, end: { x: 100, y: 0 } }] },
        { furniture: [{ id: "unknown", definitionId: "no-such-item" }] },
        { regions: { version: 1, items: [null] } },
        { regions: { version: 1, items: [{ signature: "room", name: "Гараж", kind: "garage" }] } },
        { wallThickness: 40 },
        { wallThickness: 601 },
        { wallThickness: "100" },
        { segments: [{ ...scene.segments[0], thickness: 20 }] },
        { segments: [{ ...scene.segments[0], loadBearing: "yes" }] },
        {
            radiators: [
                { id: "r", wall: "top", offset: 0, width: 800, depth: -1, clearanceDepth: 300 },
            ],
        },
        { furniture: [{ ...scene.furniture![0], locked: "yes" }] },
        { segments: [scene.segments[0], scene.segments[0]] },
    ])("rejects damaged objects without dropping them: %j", (patch) => {
        expect(() =>
            parseDrawingProject(
                JSON.stringify({
                    format: "stylefinder-drawing",
                    version: 1,
                    scene: { ...scene, ...patch },
                }),
            ),
        ).toThrow();
    });
    it("renames a repeated door or window id instead of losing the drawing", () => {
        const window = { id: "window-2", wall: "top", offset: 100, width: 900 };
        const parsed = parseDrawingProject(
            JSON.stringify({
                format: "stylefinder-drawing",
                version: 1,
                scene: {
                    ...scene,
                    windows: [window, { ...window, offset: 1500 }],
                },
            }),
        );
        expect(parsed.windows.map((item) => item.id)).toEqual(["window-2", "window-3"]);
        expect(parsed.windows.map((item) => item.offset)).toEqual([100, 1500]);
        expect(parsed.segments).toEqual(scene.segments);
    });
    it("rejects foreign files and future schema versions", () => {
        for (const text of [
            "{",
            "null",
            JSON.stringify(scene),
            JSON.stringify({ format: "stylefinder-drawing", version: 2, scene }),
        ]) {
            expect(() => parseDrawingProject(text)).toThrow();
        }
    });
});
