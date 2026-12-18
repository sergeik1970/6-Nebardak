import { expect, it } from "vitest";
import { wallAim } from "./wall-alignment";
import {
    addDrawWallSegment,
    angledDrawingFaces,
    type DrawWallSegment,
} from "../../lib/furniture-planner/draw-room-wall-graph";
import { parseDrawingProject, serializeDrawingProject } from "./project-file";

it("holds nearby axes and diagonals, but releases to a free direction", () => {
    const start = { x: 100, y: 100 };
    for (const dx of [-1000, 1000]) {
        for (const dy of [-960, 960]) {
            const end = wallAim(start, { x: start.x + dx, y: start.y + dy }, 10, true);
            expect(end.x - start.x).toBe(Math.sign(dx) * 980);
            expect(end.y - start.y).toBe(Math.sign(dy) * 980);
        }
    }
    expect(wallAim(start, { x: 105, y: 2100 }, 10, true)).toEqual({ x: 100, y: 2100 });
    expect(wallAim(start, { x: 2100, y: 1100 }, 10, true)).toEqual({ x: 2100, y: 1100 });
    expect(wallAim(start, { x: 1100, y: 1060 }, 10, false)).toEqual({ x: 1100, y: 1060 });
});

it("reopens a closed bevel without changing any of its vertices", () => {
    const corners = [
        [0, 0],
        [3000, 0],
        [4000, 1000],
        [4000, 3000],
        [0, 3000],
    ].map(([x, y]) => ({ x, y }));
    let walls: DrawWallSegment[] = [];
    for (let index = 0; index < corners.length; index++) {
        const start = corners[index];
        expect(angledDrawingFaces(walls)).toHaveLength(0);
        const result = addDrawWallSegment(walls, start, corners[(index + 1) % corners.length]);
        if (result.status !== "success") throw Error(result.message);
        walls = result.segments;
    }
    expect(angledDrawingFaces(walls)).toHaveLength(1);
    const restored = parseDrawingProject(
        serializeDrawingProject({ segments: walls, doors: [], windows: [] }),
    );
    expect(restored.segments).toEqual(walls);
    expect(angledDrawingFaces(restored.segments)).toEqual(angledDrawingFaces(walls));
});
