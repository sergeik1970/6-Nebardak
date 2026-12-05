import type { DrawWallSegment } from "../../lib/furniture-planner/draw-room-wall-graph";

type Point = DrawWallSegment["start"];
type Axis = "x" | "y";
export const diagonal = ({ start, end }: { start: Point; end: Point }) =>
    start.x !== end.x && start.y !== end.y;

export function wallAim(start: Point, point: Point, step: number, magnet: boolean): Point {
    const dx = point.x - start.x,
        dy = point.y - start.y;
    const angle = Math.atan2(dy, dx);
    const nearest = (Math.round(angle / (Math.PI / 4)) * Math.PI) / 4;
    const snap = (value: number) => Math.round(value / step) * step;
    if (magnet && Math.abs(angle - nearest) <= Math.PI / 36) {
        const unitX = Math.cos(nearest),
            unitY = Math.sin(nearest);
        const length = dx * unitX + dy * unitY;
        const diagonalAim = Math.abs(unitX) > 0.5 && Math.abs(unitY) > 0.5;
        const stride = snap(length / Math.SQRT2);
        return diagonalAim
            ? { x: start.x + Math.sign(unitX) * stride, y: start.y + Math.sign(unitY) * stride }
            : { x: start.x + snap(length * unitX), y: start.y + snap(length * unitY) };
    }
    return { x: snap(point.x), y: snap(point.y) };
}
export interface WallAlignment {
    point: Point;
    guideEnd: Point;
}

/** Project a stationary wall onto the drafting axis. At the same coordinate,
 * prefer the nearest visible reference (a real junction before a distant end). */
export function findWallAlignment(
    segments: readonly DrawWallSegment[],
    aim: Point,
    axis: Axis,
    radius: number,
    excludedCoordinate?: number,
): WallAlignment | null {
    const cross = axis === "x" ? "y" : "x";
    let best: WallAlignment | null = null;
    let bestDistance = Infinity;
    let bestGap = Infinity;
    for (const { start, end } of segments) {
        const across = start[axis] === end[axis];
        for (const reference of across ? [start] : [start, end]) {
            const coordinate = reference[axis];
            const distance = Math.abs(aim[axis] - coordinate);
            if (coordinate === excludedCoordinate || distance > radius || distance > bestDistance)
                continue;
            const projected = across
                ? Math.min(
                      Math.max(start[cross], end[cross]),
                      Math.max(Math.min(start[cross], end[cross]), aim[cross]),
                  )
                : reference[cross];
            const gap = Math.abs(projected - aim[cross]);
            if (distance === bestDistance && gap >= bestGap) continue;
            const point = { ...aim, [axis]: coordinate };
            best = { point, guideEnd: { ...point, [cross]: projected } };
            bestDistance = distance;
            bestGap = gap;
        }
    }
    return best;
}
