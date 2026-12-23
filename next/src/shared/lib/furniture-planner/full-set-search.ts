import { getFurniture, relationTargetsDefinition } from "./catalog";
import {
    connectedPassageWidth,
    hasFurnishingAccess,
    breaksSearchRules,
    DEFAULT_BODY_GAP,
    expandRect,
    getRotatedGeometry,
    getWorldBodyRects,
    getWorldHardClearanceRects,
    rectsIntersect,
    tvFacesTarget,
    tvPlacementOverStand,
    validateLayout,
    validatePlacement,
    wallForBack,
} from "./geometry";
import { getCanonicalRotation } from "./layout-identity";
import { resolvePlacement, seededUnit } from "./placement-rules";
import { getRoomBoundarySegments, rectTouchesRoomBoundary } from "./room-geometry";
import { getRequiredRelationCandidates } from "./solver";
import type { FurnitureInstance, LayoutPreferences, Placement, Rect, Room } from "./types";
import { withKitchenZone, type KitchenZone } from "./kitchen-zone";

type Position = {
    placements: Placement[];
    kitchen?: KitchenZone;
    bodies: Rect[];
    spacedBodies: Rect[];
    clearances: Array<Rect & { allows?: string[] }>;
    television?: Placement;
    sofa?: Placement;
    kind: string;
};

const position = (placements: Placement[], kitchen?: KitchenZone): Position => {
    const bodies = kitchen ? [kitchen.run] : placements.flatMap(getWorldBodyRects);
    return {
        placements,
        kitchen,
        bodies,
        spacedBodies: bodies.map((b) => expandRect(b, DEFAULT_BODY_GAP)),
        clearances: kitchen ? [kitchen.passage] : placements.flatMap(getWorldHardClearanceRects),
        television: placements.find((p) => p.definitionId === "tv"),
        sofa: placements.find((p) => p.definitionId.startsWith("sofa-")),
        kind: kitchen ? "kitchen-run" : placements[0].definitionId,
    };
};

const exemptions = new Map<string, boolean>();
function entersClearance(item: string, target: string) {
    if (item === "kitchen-run" || target === "kitchen-run") return false;
    const key = item + "|" + target;
    let allowed = exemptions.get(key);
    if (allowed === undefined) {
        allowed = getFurniture(item).relations.some(
            (r) =>
                r.clearanceOverlapException === "target-clearance" &&
                relationTargetsDefinition(r, getFurniture(target)),
        );
        exemptions.set(key, allowed);
    }
    return allowed;
}

function overlaps(first: Rect[], second: Rect[]) {
    return first.some((a) => second.some((b) => rectsIntersect(a, b)));
}
function clashes(a: Position, b: Position) {
    if (overlaps(a.kitchen || b.kitchen ? a.bodies : a.spacedBodies, b.bodies)) return true;
    for (const [owner, other] of [
        [a, b],
        [b, a],
    ]) {
        // Most pairs stand apart, so whether one may enter the other's zone is asked last.
        if (
            owner.clearances.some(
                (zone) =>
                    other.bodies.some((body) => rectsIntersect(zone, body)) &&
                    !zone.allows?.includes(other.kind),
            ) &&
            !entersClearance(other.kind, owner.kind)
        )
            return true;
    }
    const television = a.television ?? b.television;
    const sofa = a.sofa ?? b.sofa;
    return Boolean(television && sofa && !tvFacesTarget(television, sofa, "living"));
}

function axisPositions(limit: number, size: number, edges: number[], step: number) {
    const end = limit - size;
    const values = new Set<number>();
    const add = (n: number) => {
        if (n >= 0 && n <= end) values.add(n);
    };
    for (let n = 0; n <= end; n += step) add(n);
    for (const edge of edges) {
        add(edge);
        add(edge - size);
    }
    add(end);
    add(Math.round(end / 100) * 50);
    return Array.from(values);
}

function locations(
    room: Room,
    item: FurnitureInstance,
    step: number,
    tv?: FurnitureInstance,
): Position[] {
    const definition = getFurniture(item.definitionId);
    const segments = getRoomBoundarySegments(room);
    const edges = (axis: "x" | "y") =>
        Array.from(
            new Set(segments.flatMap((segment) => [segment.start[axis], segment.end[axis]])),
        );
    const xEdges = edges("x"),
        yEdges = edges("y");
    const candidates: Position[] = [];
    step = Math.max(step, Math.ceil(Math.max(room.width, room.depth) / 80 / 50) * 50);
    for (const rotation of definition.rotations) {
        if (getCanonicalRotation(item.definitionId, rotation) !== rotation) continue;
        // Four equivalent dining orientations reduce to the two different envelopes.
        if (item.definitionId.startsWith("dining-") && rotation >= 180) continue;
        const geometry = getRotatedGeometry(definition, rotation, item);
        const xs = axisPositions(room.width, geometry.width, xEdges, step);
        const ys = axisPositions(room.depth, geometry.depth, yEdges, step);
        const wallX = new Set(xEdges.flatMap((x) => [x, x - geometry.width]));
        const wallY = new Set(yEdges.flatMap((y) => [y, y - geometry.depth]));
        for (const x of xs)
            for (const y of ys) {
                if (definition.placement.requiredWallContact && !wallX.has(x) && !wallY.has(y))
                    continue;
                const p: Placement = {
                    instanceId: item.instanceId,
                    definitionId: item.definitionId,
                    x,
                    y,
                    rotation,
                    ...(item.width !== undefined && item.depth !== undefined
                        ? { width: item.width, depth: item.depth }
                        : {}),
                };
                if (!validatePlacement(p, room, []).valid) continue;
                const pair = tv ? tvPlacementOverStand(tv, p) : null;
                if (pair && !validatePlacement(pair, room, [p]).valid) continue;
                candidates.push(position(pair ? [p, pair] : [p]));
            }
    }
    return candidates;
}

// Bound work in the browser worker even when the original set is impossible.
const MAX_NODES = 20_000;
const MAX_RESTARTS = 160;
const BRANCH_WIDTH = 3;
const LAYOUTS_PER_RESTART = 6;

const passesChecks = (room: Room, placements: Placement[], preferences: LayoutPreferences) =>
    !breaksSearchRules(placements, { armchairsInSofaGroup: true }) &&
    validateLayout(room, placements, preferences).valid &&
    hasFurnishingAccess(room, placements, connectedPassageWidth(preferences));

/** A gap behind a wardrobe up to this is of no use: it only looks like a mistake. */
const USELESS_GAP_MM = 400;

/**
 * The search below asks a wardrobe to touch a wall with any side, so its back may
 * be left a little off the wall behind. Such a piece is moved back to that wall
 * where the whole plan still passes every check.
 */
export const closeGapsBehind = (
    room: Room,
    placements: Placement[],
    preferences: LayoutPreferences,
): Placement[] => {
    const segments = getRoomBoundarySegments(room);
    return placements.reduce((plan, item, index) => {
        const definition = getFurniture(item.definitionId);
        if (!resolvePlacement(definition).requiredWallContact) return plan;
        const { width, depth } = getRotatedGeometry(definition, item.rotation, item);
        const wall = wallForBack(item.rotation);
        const axis = wall === "left" || wall === "right" ? "x" : "y";
        const size = wall === "right" ? width : wall === "bottom" ? depth : 0;
        const gaps = segments
            .map((segment) => Math.abs(segment.start[axis] - size - item[axis]))
            .filter((gap) => gap <= USELESS_GAP_MM)
            .sort((a, b) => a - b);
        for (const gap of gaps) {
            const back = size ? gap : -gap;
            const moved = { ...item, [axis]: item[axis] + back };
            if (!rectTouchesRoomBoundary({ x: moved.x, y: moved.y, width, depth }, room, wall))
                continue;
            if (!gap) return plan;
            const closed = plan.map((other, at) => (at === index ? moved : other));
            return passesChecks(room, closed, preferences) ? closed : plan;
        }
        return plan;
    }, placements);
};

/** Try complete arrangements by choosing the item with the fewest remaining positions first.
 * Each choice removes incompatible positions from the remaining items, including the kitchen run.
 * Only the project geometry validator and connected-access check can accept a finished plan.
 * With `wideFirst`, a plan that needs a 600 mm passage is taken only when the whole
 * search meets none with 700 mm. Searches given one `budget` share its steps.
 */
export function searchFullSet(
    room: Room,
    instances: FurnitureInstance[],
    preferences: LayoutPreferences,
    zones: KitchenZone[] = [],
    sampling: "standard" | "alternate" | "fine" = "standard",
    { budget, wideFirst = false }: { budget?: { left: number }; wideFirst?: boolean } = {},
) {
    const bed = instances.find((i) => i.definitionId === "double-bed");
    const sofa = instances.find((i) => i.definitionId.startsWith("sofa-"));
    const table = instances.find((i) => i.definitionId.startsWith("dining-"));
    const armchair = instances.some((item) => item.definitionId === "armchair");
    if (instances.length > 12 || (!bed && !(sofa && (table || armchair)))) return null;
    const tv = instances.find((i) => i.definitionId === "tv");
    const stand = instances.find((i) => i.definitionId === "tv-console");
    const nightstands = bed ? instances.filter((i) => i.definitionId === "bedside-table") : [];
    const loose = instances.filter((i) => !(i === tv && stand) && !nightstands.includes(i));
    const domains = loose.map((i) =>
        locations(
            room,
            i,
            sampling === "fine" ||
                getFurniture(i.definitionId).placement.requiredWallContact ||
                i === bed
                ? 100
                : 200,
            i === stand ? tv : undefined,
        ),
    );
    if (zones.length) domains.push(zones.map((z) => position([], z)));
    if (domains.some((d) => !d.length)) return null;
    // Repeatable sampling across the whole floor prevents one crowded corner from using the search budget.
    let state = sampling === "fine" ? 29 : sampling === "alternate" ? 1 : 763;
    // «Встряхнуть»: each seed samples the floor in an order of its own.
    if (preferences.shakeSeed !== undefined)
        state = Math.floor(seededUnit(preferences.shakeSeed, `full-set:${sampling}`) * 2 ** 32);
    const random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
    const maxNodes = Math.min(MAX_NODES, budget?.left ?? MAX_NODES);
    let nodes = 0;
    let checks = 0;
    let stopAt = 0;
    const widePassage = { ...preferences, allowNarrowPassage: false };
    const narrow: { placements: Placement[]; kitchen?: KitchenZone }[] = [];
    const accepts = (actual: Room, placements: Placement[], kitchen?: KitchenZone) => {
        if (!wideFirst || !preferences.allowNarrowPassage)
            return passesChecks(actual, placements, preferences);
        // Neither check covers the other: a corner only a 600 mm way enters may cut that way off.
        if (passesChecks(actual, placements, widePassage)) return true;
        if (!narrow.length && passesChecks(actual, placements, preferences))
            narrow.push({ placements, kitchen });
        return false;
    };
    const finish = (chosen: Position[]) => {
        const kitchen = chosen.find((p) => p.kitchen)?.kitchen;
        const actual = kitchen ? withKitchenZone(room, kitchen) : room;
        const chosenPlacements = chosen.flatMap((candidate) => candidate.placements);
        const tryComplete = (placements: Placement[], index: number): Placement[] | null => {
            if (checks >= stopAt) return null;
            if (index < nightstands.length) {
                const candidates = getRequiredRelationCandidates(
                    nightstands[index],
                    actual,
                    placements,
                );
                for (const p of Array.from(candidates ?? [])) {
                    if (validatePlacement(p, actual, placements).valid) {
                        const result = tryComplete([...placements, p], index + 1);
                        if (result) return result;
                    }
                }
                return null;
            }
            checks++;
            return accepts(actual, placements, kitchen) ? placements : null;
        };
        const placements = tryComplete(chosenPlacements, 0);
        return placements ? { placements, kitchen, exploredNodes: nodes } : null;
    };
    const search = (chosen: Position[], remaining: Position[][]): ReturnType<typeof finish> => {
        if (!remaining.length) return finish(chosen);
        const ordered = [...remaining].sort((a, b) => a.length - b.length);
        const [next, ...rest] = ordered;
        const first = Math.floor(random() * next.length);
        for (let k = 0; k < Math.min(next.length, BRANCH_WIDTH); k++) {
            if (nodes++ >= maxNodes || checks >= stopAt) return null;
            const candidate =
                next[
                    (first + k * Math.max(1, Math.floor(next.length / BRANCH_WIDTH))) % next.length
                ];
            const narrowed = rest.map((domain) =>
                domain.filter((other) => !clashes(candidate, other)),
            );
            if (narrowed.some((d) => !d.length)) continue;
            const found = search([...chosen, candidate], narrowed);
            if (found) return found;
        }
        return null;
    };
    for (let attempt = 0; attempt < MAX_RESTARTS && nodes < maxNodes; attempt++) {
        stopAt = checks + LAYOUTS_PER_RESTART;
        const before = nodes;
        const found = search([], domains);
        if (budget) budget.left -= nodes - before;
        if (found) return found;
    }
    return narrow.length ? { ...narrow[0], exploredNodes: nodes } : null;
}
