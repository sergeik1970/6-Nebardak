import { MAX_DRAWN_CONTOUR_MM } from "./draw-room-grid";
import { PROVISIONAL_CURTAIN_BUFFER_MM, getFurniture, relationTargetsDefinition } from "./catalog";
import {
    NARROW_PASSAGE_MM,
    getFurnitureFamily,
    isBedDefinition,
    resolvePlacement,
    tvViewingDistanceRange,
} from "./placement-rules";
import {
    DEFAULT_BODY_GAP,
    expandRect,
    getBounds,
    getRotatedGeometry,
    getWorldAlternativeClearanceRects,
    getWorldBodyRects,
    getWorldClearanceRects,
    getWorldHardClearanceRects,
    getWorldPreferredClearanceRects,
    rectInsideRoom,
    rectsIntersect,
    resolveRelationGapRange,
    toWorldRect,
} from "./geometry-shapes";
import {
    canonicalRoomGeometry,
    getRoomBoundarySegments,
    getRoomPartitionSegments,
    getRoomVertices,
    getRoomSegment,
    getSegmentSpanRect,
    pointInsideRoom,
    createRectInsideRoomGeometry,
    rectInsideRoomGeometry,
    rectTouchesRoomBoundary,
    validateOrthogonalRoomGeometry,
} from "./room-geometry";
export {
    DEFAULT_BODY_GAP,
    expandRect,
    getBounds,
    getRotatedGeometry,
    getWorldAlternativeClearanceRects,
    getWorldBodyRects,
    getWorldClearanceRects,
    getWorldHardClearanceRects,
    getWorldPreferredClearanceRects,
    rectInsideRoom,
    rectsIntersect,
    resolveRelationGapRange,
} from "./geometry-shapes";
import {
    ClearanceZone,
    DoorOpening,
    DoorKind,
    FurnitureBodyEdge,
    FurnitureDefinition,
    LayoutPreferences,
    Placement,
    RadiatorObstacle,
    Rect,
    RelationKind,
    RelationTemplate,
    Room,
    RoomBoundarySegment,
    RotatedGeometry,
    Rotation,
    ValidationIssue,
    ValidationResult,
    Wall,
    WindowOpening,
} from "./types";

export const GRID_SIZE = 50;
/** Keep the physical doorway clear even when the leaf opens outside the room. */
export const DOORWAY_KEEP_CLEAR_DEPTH = GRID_SIZE;
/** Designer clearances consistently use 700 mm as the minimum human passage. */
export const MIN_CONNECTED_PASSAGE_WIDTH = 700;
/**
 * The hard proof deliberately grants one 50 mm cell envelope of extra space.
 * A real 700 mm passage leaves a positive 50 mm configuration-space corridor
 * for the 650 mm proof agent, so the cell decomposition cannot erase it.
 * Therefore a rejection cannot be caused solely by discretising a real path.
 */
export const ACCESS_PATH_CELL_ENVELOPE = GRID_SIZE;
export const ACCESS_PATH_PROOF_WIDTH = MIN_CONNECTED_PASSAGE_WIDTH - ACCESS_PATH_CELL_ENVELOPE;

export const getTrustedAccessDoorError = (room: Room): string | null => {
    const undersizedDoor = room.doors.find(
        (door) => !door.partitionId && door.width < MIN_CONNECTED_PASSAGE_WIDTH,
    );
    if (!undersizedDoor) return null;

    return `Ширина двери ${undersizedDoor.width} мм допустима для описания комнаты, но она меньше целевого прохода ${MIN_CONNECTED_PASSAGE_WIDTH} мм. Доверенный проход ${MIN_CONNECTED_PASSAGE_WIDTH} мм не подтверждён; увеличьте проём для расчёта проверенного варианта.`;
};

const VALID_DOOR_KINDS = new Set<DoorKind>([
    "room",
    "balcony",
    "swing-double",
    "sliding-single",
    "sliding-double",
]);

/** Sliding apertures remain real cut-outs but have no hinge/swing reservation. */
export const isHingedDoor = (door: Pick<DoorOpening, "doorKind">): boolean =>
    (door.doorKind ?? "room") === "room" ||
    door.doorKind === "balcony" ||
    door.doorKind === "swing-double";

export const doorOpensIntoRoom = (door: DoorOpening): boolean =>
    isHingedDoor(door) && (door.swingDirection ?? "inward") === "inward";

/** Double doors have two half-width leaves, matching the drawn opening arcs. */
export const getDoorOpeningDepth = (door: DoorOpening): number =>
    Math.max(door.width, door.clearanceDepth) / (door.doorKind === "swing-double" ? 2 : 1);

export const getDoorObstacle = (door: DoorOpening, room: Room): Rect => {
    const clearanceDepth = doorOpensIntoRoom(door)
        ? getDoorOpeningDepth(door)
        : DOORWAY_KEEP_CLEAR_DEPTH;
    const segment = getRoomSegment(room, door);
    return segment
        ? getSegmentSpanRect(segment, door.offset, door.width, 0, clearanceDepth)
        : { x: 0, y: 0, width: 0, depth: 0 };
};

/**
 * The stretch of wall an opening or radiator stands on. A rectangular room's
 * starter window names only its wall («top»), while a radiator put beside it
 * names the room's segment `rect-top`; `getRoomSegment` reads both as the
 * same side, and so must every rule that compares them.
 */
const openingAnchorId = (opening: { wall: Wall; segmentId?: string; partitionId?: string }) =>
    opening.partitionId ??
    (opening.segmentId && opening.segmentId !== `rect-${opening.wall}`
        ? opening.segmentId
        : opening.wall);

const mergeIntervals = (intervals: Array<{ start: number; end: number }>) =>
    [...intervals]
        .sort((first, second) => first.start - second.start)
        .reduce<Array<{ start: number; end: number }>>((merged, interval) => {
            const previous = merged[merged.length - 1];
            if (previous && interval.start <= previous.end) {
                previous.end = Math.max(previous.end, interval.end);
                return merged;
            }
            merged.push({ ...interval });
            return merged;
        }, []);

/**
 * The drawn leaf is intentionally separate from the collision envelope: an
 * outward-opening door still keeps its doorway clear, but its leaf is outside
 * the room and must not consume interior furniture space.
 */
export const getDoorSwingObstacle = (door: DoorOpening, room: Room): Rect => {
    const segment = getRoomSegment(room, door);
    if (!segment) return { x: 0, y: 0, width: 0, depth: 0 };

    if (!isHingedDoor(door)) {
        return getSegmentSpanRect(segment, door.offset, door.width, 0, DOORWAY_KEEP_CLEAR_DEPTH);
    }

    const swingDepth = getDoorOpeningDepth(door);
    return getSegmentSpanRect(
        segment,
        door.offset,
        door.width,
        doorOpensIntoRoom(door) ? 0 : -swingDepth,
        swingDepth,
    );
};

const getSolidWallIntervals = (
    length: number,
    openings: Array<Pick<DoorOpening | WindowOpening, "offset" | "width">>,
) => {
    const cutouts = mergeIntervals(
        openings
            .map((opening) => ({
                start: Math.max(0, opening.offset),
                end: Math.min(length, opening.offset + opening.width),
            }))
            .filter((interval) => interval.end > interval.start),
    );

    return [...cutouts, { start: length, end: length }].reduce<
        Array<{ start: number; end: number }>
    >((solid, cutout, index) => {
        const start = index === 0 ? 0 : cutouts[index - 1].end;
        if (cutout.start > start) solid.push({ start, end: cutout.start });
        return solid;
    }, []);
};

/**
 * Physical exterior bands start at the clear room contour and run outward.
 * Missing `wallThickness` is a legacy 50 mm room, while DrawRoom scenes keep
 * their explicit 100 mm construction material.
 */
const getPerimeterMaterialObstacles = (room: Room): WallObstacle[] => {
    const wallThickness = room.wallThickness ?? GRID_SIZE;
    const exteriorOpenings = [...room.doors.filter((door) => !door.partitionId), ...room.windows];

    return getRoomBoundarySegments(room).flatMap((segment) => {
        const solidIntervals = getSolidWallIntervals(
            segment.length,
            exteriorOpenings.filter((opening) => getRoomSegment(room, opening)?.id === segment.id),
        );
        return solidIntervals.map((interval) => ({
            anchorId: `perimeter:${segment.id}`,
            rect: getSegmentSpanRect(
                segment,
                interval.start,
                interval.end - interval.start,
                -wallThickness,
                wallThickness,
            ),
        }));
    });
};

const getPartitionMaterialObstacles = (room: Room): WallObstacle[] =>
    (room.partitions ?? []).flatMap((partition) => {
        const segment = getRoomPartitionSegments(room).find(
            (candidate) => candidate.id === partition.id,
        );
        if (!segment) return [];
        const solidIntervals = getSolidWallIntervals(
            segment.length,
            room.doors.filter((door) => door.partitionId === partition.id),
        );

        return solidIntervals.map((interval) => ({
            anchorId: `partition:${partition.id}`,
            rect: getSegmentSpanRect(
                segment,
                interval.start,
                interval.end - interval.start,
                -partition.thickness / 2,
                partition.thickness,
            ),
        }));
    });

const pointsMatch = (
    first: Pick<RoomBoundarySegment, "start">["start"],
    second: Pick<RoomBoundarySegment, "start">["start"],
) => first.x === second.x && first.y === second.y;

/**
 * A legacy exterior aperture may begin at a perimeter corner. Its inward
 * envelope then only meets the adjoining perimeter band at its own jamb. Keep
 * that exact shared join legal, while retaining the contact tolerance for
 * every other non-host exterior/partition band.
 */
const isOwnPerimeterJambJoin = (
    door: DoorOpening,
    hostSegment: RoomBoundarySegment,
    obstacle: WallObstacle,
    room: Room,
) => {
    if (door.partitionId || !obstacle.anchorId.startsWith("perimeter:")) return false;
    const obstacleSegment = getRoomBoundarySegments(room).find(
        (segment) => obstacle.anchorId === `perimeter:${segment.id}`,
    );
    if (!obstacleSegment) return false;
    const atHostStart = door.offset <= DOOR_MATERIAL_CONTACT_TOLERANCE_MM;
    const atHostEnd =
        door.offset + door.width >= hostSegment.length - DOOR_MATERIAL_CONTACT_TOLERANCE_MM;
    return (
        (atHostStart &&
            (pointsMatch(hostSegment.start, obstacleSegment.start) ||
                pointsMatch(hostSegment.start, obstacleSegment.end))) ||
        (atHostEnd &&
            (pointsMatch(hostSegment.end, obstacleSegment.start) ||
                pointsMatch(hostSegment.end, obstacleSegment.end)))
    );
};

/** Bodies of pinned pieces: other furniture stays clear of them like a wall. */
export const getFixedFurnitureBodies = (room: Room): Rect[] => room.fixedFurniture?.bodies ?? [];

/** Solid portions of internal walls after subtracting their door cut-outs. */
export const getPartitionObstacleRects = (room: Room): Rect[] =>
    getPartitionMaterialObstacles(room).map((obstacle) => obstacle.rect);

/** The same material, each piece knowing whether its partition bears load. */
export const getPartitionMaterial = (room: Room): { rect: Rect; loadBearing: boolean }[] =>
    getPartitionMaterialObstacles(room).map(({ rect, anchorId }) => ({
        rect,
        loadBearing: Boolean(
            room.partitions?.find((partition) => `partition:${partition.id}` === anchorId)
                ?.loadBearing,
        ),
    }));

/** Full closed-to-open travel, using the same 35 mm leaf and 25 mm gap as the drawing. */
export const getSlidingDoorTravel = (door: DoorOpening, room: Room): Rect[] => {
    const host = getRoomSegment(room, door);
    if (!host || isHingedDoor(door)) return [];
    const thickness = door.partitionId
        ? room.partitions?.find((p) => p.id === door.partitionId)?.thickness ?? 50
        : room.wallThickness ?? GRID_SIZE;
    const inside = door.partitionId ? thickness / 2 : 0;
    const mount = door.slidingMount ?? "inward";
    const depthStart =
        mount === "pocket"
            ? inside - thickness / 2 - 17.5
            : mount === "outward"
              ? inside - thickness - 60
              : inside + 25;
    const leaf = door.doorKind === "sliding-double" ? door.width / 2 : door.width;
    const start =
        door.offset -
        (door.doorKind === "sliding-double" || door.slidingDirection !== "end" ? leaf : 0);
    const end =
        door.offset +
        door.width +
        (door.doorKind === "sliding-double" || door.slidingDirection === "end" ? leaf : 0);
    return [getSegmentSpanRect(host, start, end - start, depthStart, 35)];
};

const getSlidingDoorCollisionError = (door: DoorOpening, room: Room): string | null => {
    const host = getRoomSegment(room, door);
    if (!host || isHingedDoor(door)) return null;
    const leaf = door.doorKind === "sliding-double" ? door.width / 2 : door.width;
    const pockets = [
        ...(door.doorKind === "sliding-double" || door.slidingDirection !== "end"
            ? [{ start: door.offset - leaf, end: door.offset }]
            : []),
        ...(door.doorKind === "sliding-double" || door.slidingDirection === "end"
            ? [{ start: door.offset + door.width, end: door.offset + door.width + leaf }]
            : []),
    ];
    if (pockets.some((p) => p.start < 0 || p.end > host.length))
        return "Раздвижная дверь не сможет открыться полностью: вдоль стены не хватает места для полотна. Измените положение, ширину или направление сдвига.";
    if (door.slidingMount === "pocket") {
        const thickness = door.partitionId
            ? room.partitions?.find((p) => p.id === door.partitionId)?.thickness ?? 50
            : room.wallThickness ?? GRID_SIZE;
        if (thickness < 55)
            return "Для пенала недостаточно толщины стены: полотно 35 мм и зазоры требуют не менее 55 мм.";
        const openings = [...room.doors.filter((d) => d.id !== door.id), ...room.windows];
        if (
            openings.some(
                (o) =>
                    getRoomSegment(room, o)?.id === host.id &&
                    pockets.some((p) => p.start < o.offset + o.width && p.end > o.offset),
            )
        )
            return "Пенал раздвижной двери пересекает другой проём.";
    }
    const anchor = door.partitionId ? `partition:${door.partitionId}` : `perimeter:${host.id}`;
    const materials = [
        ...getPerimeterMaterialObstacles(room),
        ...getPartitionMaterialObstacles(room),
    ].filter((o) => o.anchorId !== anchor);
    if (
        getSlidingDoorTravel(door, room).some((travel) =>
            materials.some((o) => rectsIntersect(expandRect(travel, 1), o.rect)),
        )
    )
        return "Полотно раздвижной двери при открывании упирается в стену. Измените сторону монтажа, направление или положение двери.";
    return null;
};

/** One millimetre catches an endpoint or T-contact without widening a valid bay. */
const DOOR_MATERIAL_CONTACT_TOLERANCE_MM = 1;

/** Keep the doorway, swing and sliding-leaf travel free of furniture. */
export const getDoorFurnitureObstacles = (door: DoorOpening, room: Room): Rect[] => {
    const segment = getRoomSegment(room, door);
    const accessDepth = getDoorOpeningDepth(door);
    return [
        getDoorObstacle(door, room),
        getDoorSwingObstacle(door, room),
        ...getSlidingDoorTravel(door, room),
        ...(segment
            ? [getSegmentSpanRect(segment, door.offset, door.width, -accessDepth, accessDepth * 2)]
            : []),
    ];
};

/**
 * Returns a human-readable error when a door leaf or its mandatory clearance
 * would enter material that is not the door's own aperture host. Sliding
 * doors reserve the full lateral travel as well as doorway clearance; hinged
 * kinds also reserve the actual swing envelope. This is intentionally shared by the editor, draft
 * validation and Planner/solver validation via `validateRoomGeometry`.
 */
export const getDoorMaterialCollisionError = (door: DoorOpening, room: Room): string | null => {
    const hostSegment = getRoomSegment(room, door);
    if (!hostSegment) {
        return "Дверь должна быть привязана к существующей стене.";
    }
    // The material model includes every exterior and partition band, but each
    // actual opening is subtracted before comparison. Exclude its host band
    // as a whole so the normal jamb contact at the aperture edge is not a
    // false 1 mm collision; every non-host exterior or partition band remains
    // physical, including an exterior wall next to a partition.
    const hostAnchor = door.partitionId
        ? `partition:${door.partitionId}`
        : `perimeter:${hostSegment.id}`;
    const obstacles = [
        ...getPerimeterMaterialObstacles(room),
        ...getPartitionMaterialObstacles(room),
    ].filter((obstacle) => obstacle.anchorId !== hostAnchor);
    const envelopes = [getDoorObstacle(door, room)];
    if (isHingedDoor(door)) envelopes.push(getDoorSwingObstacle(door, room));

    const blocked = envelopes.some((envelope) =>
        obstacles.some((obstacle) => {
            // Only a host aperture's own perimeter jamb may share a corner
            // with a neighbouring exterior band. Every other material keeps
            // the 1 mm endpoint/T/corner-contact rule.
            const sharedExteriorJoin = isOwnPerimeterJambJoin(door, hostSegment, obstacle, room);
            return rectsIntersect(
                sharedExteriorJoin
                    ? envelope
                    : expandRect(envelope, DOOR_MATERIAL_CONTACT_TOLERANCE_MM),
                sharedExteriorJoin
                    ? obstacle.rect
                    : expandRect(obstacle.rect, DOOR_MATERIAL_CONTACT_TOLERANCE_MM),
            );
        }),
    );
    return blocked
        ? "Створка или обязательная зона двери пересекает другую стену. Переместите проём или измените сторону открывания."
        : getSlidingDoorCollisionError(door, room);
};

/**
 * Conservative provisional curtain envelope. The source gives 150 mm but not
 * its direction, so the MVP reserves that distance both along the wall at both
 * window ends and perpendicular into the room. This must be narrowed only
 * after designer confirmation.
 */
export const getWindowCurtainObstacle = (
    window: WindowOpening,
    room: Room,
    distance = PROVISIONAL_CURTAIN_BUFFER_MM,
    /** How far beside the opening along the wall; defaults to `distance`. */
    alongWall = distance,
): Rect => {
    const segment = getRoomSegment(room, window);
    if (!segment) return { x: 0, y: 0, width: 0, depth: 0 };
    const wallSpan = segment.length;
    const start = Math.max(0, window.offset - alongWall);
    const end = Math.min(wallSpan, window.offset + window.width + alongWall);
    return getSegmentSpanRect(segment, start, end - start, 0, distance);
};

/** Side pockets of the provisional curtain envelope. Window-approved objects
 * may project under the opening itself, but they still reserve these pockets. */
export const getWindowCurtainSideObstacles = (
    window: WindowOpening,
    room: Room,
    distance = PROVISIONAL_CURTAIN_BUFFER_MM,
): Rect[] => {
    const segment = getRoomSegment(room, window);
    if (!segment) return [];
    const start = Math.max(0, window.offset - distance);
    const end = Math.min(segment.length, window.offset + window.width + distance);
    const rightStart = window.offset + window.width;

    return [
        getSegmentSpanRect(segment, start, window.offset - start, 0, distance),
        getSegmentSpanRect(segment, rightStart, end - rightStart, 0, distance),
    ].filter((rect) => rect.width > 0 && rect.depth > 0);
};

export const getRadiatorBody = (radiator: RadiatorObstacle, room: Room): Rect => {
    const segment = getRoomSegment(room, radiator);
    return segment
        ? getSegmentSpanRect(segment, radiator.offset, radiator.width, 0, radiator.depth)
        : { x: 0, y: 0, width: 0, depth: 0 };
};

export const getRadiatorServiceObstacle = (radiator: RadiatorObstacle, room: Room): Rect => {
    const segment = getRoomSegment(room, radiator);
    return segment
        ? getSegmentSpanRect(
              segment,
              radiator.offset,
              radiator.width,
              radiator.depth,
              radiator.clearanceDepth,
          )
        : { x: 0, y: 0, width: 0, depth: 0 };
};

/**
 * Which building of a drawing an item stands in, from the wall it names as
 * its host. Each item names whichever of the building's walls came first
 * when it was placed, so two items of one building may name different walls;
 * the resolver gives both the same key.
 */
export type DrawingBuildingOf = (drawingHostId: string | undefined) => string | undefined;

/**
 * A radiator wholly below a window's aperture on the same wall. It is the
 * only place a radiator may meet the window's curtain buffer, and the one a
 * window takes along when it moves. Within one room that is the whole rule.
 * Across a drawing's scene, where two buildings can number their walls
 * alike, pass `buildingOf` so a window does not claim another building's
 * radiator.
 */
export const isRadiatorUnderWindow = (
    radiator: Pick<RadiatorObstacle, "wall" | "segmentId" | "offset" | "width" | "drawingHostId">,
    window: Pick<WindowOpening, "wall" | "segmentId" | "offset" | "width" | "drawingHostId">,
    buildingOf?: DrawingBuildingOf,
): boolean =>
    (!buildingOf || buildingOf(radiator.drawingHostId) === buildingOf(window.drawingHostId)) &&
    openingAnchorId(radiator) === openingAnchorId(window) &&
    radiator.offset >= window.offset &&
    radiator.offset + radiator.width <= window.offset + window.width;

/** Narrower than this a radiator section is not sold; such a window gets none. */
export const RADIATOR_MIN_WIDTH_MM = 300;

/**
 * Where a radiator goes under a window: the preferred width centred on it,
 * or the full aperture when the window is narrower. Null when even the
 * narrowest radiator would stick out past the aperture.
 */
export const getRadiatorSpanUnderWindow = (
    window: Pick<WindowOpening, "offset" | "width">,
    preferredWidth: number,
    snapMm = 1,
): { offset: number; width: number } | null => {
    const width = Math.min(preferredWidth, window.width);
    if (!(width >= RADIATOR_MIN_WIDTH_MM)) return null;
    const centred = Math.round((window.offset + (window.width - width) / 2) / snapMm) * snapMm;
    return {
        offset: Math.min(Math.max(centred, window.offset), window.offset + window.width - width),
        width,
    };
};

/**
 * Radiators under a window keep their place relative to its centre when the
 * window slides along the wall or changes width, narrowing with it if they
 * would stick out. Every other radiator stays where it is.
 */
export const followWindowRadiators = (
    radiators: RadiatorObstacle[],
    before: WindowOpening,
    after: WindowOpening,
    buildingOf?: DrawingBuildingOf,
): RadiatorObstacle[] =>
    radiators.map((radiator) => {
        if (!isRadiatorUnderWindow(radiator, before, buildingOf)) return radiator;
        const width = Math.min(radiator.width, after.width);
        const centre =
            after.offset +
            after.width / 2 +
            (radiator.offset + radiator.width / 2 - (before.offset + before.width / 2));
        const offset = Math.min(
            Math.max(centre - width / 2, after.offset),
            after.offset + after.width - width,
        );
        return width === radiator.width && offset === radiator.offset
            ? radiator
            : { ...radiator, offset, width };
    });

const wallLength = (room: Room, wall: Wall): number =>
    wall === "top" || wall === "bottom" ? room.width : room.depth;

const perpendicularRoomLength = (room: Room, wall: Wall): number =>
    wall === "top" || wall === "bottom" ? room.depth : room.width;

interface WallSegment {
    wall: Wall;
    segmentId?: string;
    partitionId?: string;
    offset: number;
    width: number;
}

const wallSegmentsOverlap = (first: WallSegment, second: WallSegment): boolean =>
    openingAnchorId(first) === openingAnchorId(second) &&
    first.offset < second.offset + second.width &&
    first.offset + first.width > second.offset;

const listHasWallOverlap = (segments: WallSegment[]): boolean =>
    segments.some((segment, index) =>
        segments.slice(index + 1).some((candidate) => wallSegmentsOverlap(segment, candidate)),
    );

const listsHaveWallOverlap = (first: WallSegment[], second: WallSegment[]): boolean =>
    first.some((segment) => second.some((candidate) => wallSegmentsOverlap(segment, candidate)));

interface WallObstacle {
    anchorId: string;
    rect: Rect;
}

const differentWallObstaclesOverlap = (
    first: WallObstacle[],
    second: WallObstacle[] = first,
): boolean =>
    first.some((obstacle, firstIndex) =>
        second.some((candidate, secondIndex) => {
            if (first === second && secondIndex <= firstIndex) return false;
            return (
                obstacle.anchorId !== candidate.anchorId &&
                rectsIntersect(obstacle.rect, candidate.rect)
            );
        }),
    );

const sameWallObstaclesOverlap = (first: WallObstacle[], second: WallObstacle[] = first): boolean =>
    first.some((obstacle, firstIndex) =>
        second.some((candidate, secondIndex) => {
            if (first === second && secondIndex <= firstIndex) return false;
            return (
                obstacle.anchorId === candidate.anchorId &&
                rectsIntersect(obstacle.rect, candidate.rect)
            );
        }),
    );

const getRadiatorEnvelope = (radiator: RadiatorObstacle, room: Room): Rect =>
    getBounds([getRadiatorBody(radiator, room), getRadiatorServiceObstacle(radiator, room)]);

/**
 * The narrowest room the planner takes: a 1.3 m hallway still fits a 600 mm
 * wardrobe and its 700 mm passage. It was 2.4 m, which shut out hallways.
 */
export const MIN_ROOM_SIDE_MM = 1000;

export const validateRoomGeometry = (room: Room): string | null => {
    if (
        !Number.isFinite(room.width) ||
        !Number.isFinite(room.depth) ||
        room.width < MIN_ROOM_SIDE_MM ||
        room.depth < MIN_ROOM_SIDE_MM ||
        room.width > MAX_DRAWN_CONTOUR_MM ||
        room.depth > MAX_DRAWN_CONTOUR_MM
    ) {
        return "Проверьте размеры комнаты: допустимый диапазон — от 1000 до 30 000 мм.";
    }

    const contourError = validateOrthogonalRoomGeometry(room);
    if (contourError) return contourError;

    const partitionIds = new Set<string>();
    const invalidPartition = (room.partitions ?? []).some((partition) => {
        const segment = getRoomPartitionSegments({ ...room, partitions: [partition] })[0];
        const validId =
            typeof partition.id === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(partition.id) &&
            !partitionIds.has(partition.id);
        if (validId) partitionIds.add(partition.id);
        return (
            !validId ||
            !segment ||
            !Number.isFinite(partition.thickness) ||
            partition.thickness <= 0 ||
            !pointInsideRoom(room, partition.start) ||
            !pointInsideRoom(room, partition.end)
        );
    });
    if (invalidPartition) {
        return "Проверьте перегородки: у каждой нужны уникальный идентификатор, ортогональная линия внутри комнаты и положительная толщина.";
    }

    const invalidDoor = room.doors.some((door) => {
        const segment = getRoomSegment(room, door);
        const obstacle = getDoorObstacle(door, room);
        return (
            !segment ||
            (!door.partitionId && segment.wall !== door.wall) ||
            (door.partitionId !== undefined && !partitionIds.has(door.partitionId)) ||
            !Number.isFinite(door.offset) ||
            !Number.isFinite(door.width) ||
            !Number.isFinite(door.clearanceDepth) ||
            door.offset < 0 ||
            door.width <= 0 ||
            door.offset + door.width > segment.length ||
            door.clearanceDepth <= 0 ||
            door.clearanceDepth >
                (door.partitionId
                    ? Math.max(room.width, room.depth)
                    : perpendicularRoomLength(room, door.wall)) ||
            (door.hinge !== undefined && door.hinge !== "start" && door.hinge !== "end") ||
            (door.swingDirection !== undefined &&
                door.swingDirection !== "inward" &&
                door.swingDirection !== "outward") ||
            (door.doorKind !== undefined && !VALID_DOOR_KINDS.has(door.doorKind)) ||
            (door.slidingMount !== undefined &&
                !["inward", "outward", "pocket"].includes(door.slidingMount)) ||
            (door.slidingDirection !== undefined &&
                !["start", "end"].includes(door.slidingDirection)) ||
            (!isHingedDoor(door) &&
                (door.hinge !== undefined || door.swingDirection !== undefined)) ||
            !rectInsideRoomGeometry(obstacle, room)
        );
    });

    if (invalidDoor) {
        return "Проверьте дверь: размеры, смещение и зона открывания должны находиться внутри комнаты.";
    }

    const doorMaterialCollision = room.doors
        .map((door) => getDoorMaterialCollisionError(door, room))
        .find((error): error is string => Boolean(error));
    if (doorMaterialCollision) return doorMaterialCollision;

    const invalidWindow = room.windows.some((window) => {
        const segment = getRoomSegment(room, window);
        return (
            !segment ||
            segment.wall !== window.wall ||
            !Number.isFinite(window.offset) ||
            !Number.isFinite(window.width) ||
            window.offset < 0 ||
            window.width <= 0 ||
            window.offset + window.width > segment.length ||
            (window.windowKind !== undefined &&
                window.windowKind !== "standard" &&
                window.windowKind !== "floor-to-ceiling") ||
            !rectInsideRoomGeometry(getWindowCurtainObstacle(window, room), room)
        );
    });

    if (invalidWindow) {
        return "Проверьте окно: ширина и смещение должны находиться в пределах выбранной стены.";
    }

    const invalidRadiator = (room.radiators ?? []).some((radiator) => {
        const segment = getRoomSegment(room, radiator);
        return (
            !segment ||
            segment.wall !== radiator.wall ||
            !Number.isFinite(radiator.offset) ||
            !Number.isFinite(radiator.width) ||
            !Number.isFinite(radiator.depth) ||
            !Number.isFinite(radiator.clearanceDepth) ||
            radiator.offset < 0 ||
            radiator.width <= 0 ||
            radiator.offset + radiator.width > segment.length ||
            radiator.depth <= 0 ||
            radiator.clearanceDepth < 0 ||
            !rectInsideRoomGeometry(getRadiatorBody(radiator, room), room) ||
            !rectInsideRoomGeometry(getRadiatorServiceObstacle(radiator, room), room)
        );
    });

    if (invalidRadiator) {
        return "Проверьте радиатор: корпус и сервисная зона должны находиться внутри комнаты.";
    }

    const radiators = room.radiators ?? [];

    if (listHasWallOverlap(room.doors)) {
        return "Двери на одной стене не должны пересекаться.";
    }

    if (listHasWallOverlap(radiators)) {
        return "Радиаторы на одной стене не должны пересекаться.";
    }

    if (listsHaveWallOverlap(room.doors, radiators)) {
        return "Дверь и радиатор не могут занимать один участок стены.";
    }

    const doorObstacles = room.doors.map((door) => ({
        anchorId: openingAnchorId(door),
        rect: getDoorObstacle(door, room),
    }));
    const windowObstacles = room.windows.map((window) => ({
        anchorId: openingAnchorId(window),
        rect: getWindowCurtainObstacle(window, room),
    }));
    const radiatorObstacles = radiators.map((radiator) => ({
        anchorId: openingAnchorId(radiator),
        rect: getRadiatorEnvelope(radiator, room),
    }));

    if (sameWallObstaclesOverlap(windowObstacles)) {
        return "Полные буферы окон на одной стене не должны пересекаться.";
    }

    if (sameWallObstaclesOverlap(doorObstacles, windowObstacles)) {
        return "Зона открывания двери не должна пересекать полный буфер окна.";
    }

    const hasInvalidWindowRadiatorOverlap = room.windows.some((window) =>
        radiators.some((radiator) => {
            if (openingAnchorId(window) !== openingAnchorId(radiator)) {
                return false;
            }

            const fullEnvelopesOverlap = rectsIntersect(
                getWindowCurtainObstacle(window, room),
                getRadiatorEnvelope(radiator, room),
            );
            if (!fullEnvelopesOverlap) return false;

            // The only approved exception is a radiator wholly below the
            // actual window opening. Merely touching the provisional 150 mm
            // curtain buffer beside a window is not this exception.
            return !isRadiatorUnderWindow(radiator, window);
        }),
    );

    if (hasInvalidWindowRadiatorOverlap) {
        return "Радиатор может пересекать буфер окна только когда полностью расположен под самим окном.";
    }

    if (differentWallObstaclesOverlap(doorObstacles)) {
        return "Зоны открывания дверей на соседних стенах не должны пересекаться в углу.";
    }

    if (differentWallObstaclesOverlap(windowObstacles)) {
        return "Буферы окон на соседних стенах не должны пересекаться в углу.";
    }

    if (differentWallObstaclesOverlap(radiatorObstacles)) {
        return "Радиаторы и их сервисные зоны на соседних стенах не должны пересекаться в углу.";
    }

    if (differentWallObstaclesOverlap(doorObstacles, windowObstacles)) {
        return "Зона двери и буфер окна на соседних стенах не должны пересекаться в углу.";
    }

    if (differentWallObstaclesOverlap(doorObstacles, radiatorObstacles)) {
        return "Зона двери и радиатор на соседних стенах не должны пересекаться в углу.";
    }

    if (differentWallObstaclesOverlap(windowObstacles, radiatorObstacles)) {
        return "Буфер окна и радиатор на соседних стенах не должны пересекаться в углу.";
    }

    return null;
};

/** A new radiator: the common 850 mm panel standing 80 mm off the wall. */
export const RADIATOR_DEFAULT_WIDTH_MM = 850;
export const RADIATOR_DEFAULT_DEPTH_MM = 80;
/** Free air in front of a radiator; furniture must not stand in it. */
export const RADIATOR_CLEARANCE_MM = 300;

export const nextRadiatorId = (radiators: readonly RadiatorObstacle[] = []) =>
    `radiator-${
        Math.max(0, ...radiators.map((radiator) => Number(radiator.id.split("-")[1]) || 0)) + 1
    }`;

/**
 * The radiator a window gets under it: 850 × 80 mm centred, or as wide as a
 * narrower window. It is checked against the room with the window in place,
 * so one that would break a room rule is never added. Every way a window
 * comes by its radiator goes through here: the «Окно» tool, the card's
 * «Добавить радиатор», the «Привязки» magnet and the rectangle template.
 */
export const planRadiatorUnderWindow = (
    window: WindowOpening,
    room: Room,
    sceneRadiators: readonly RadiatorObstacle[] | undefined,
    snapMm: number,
): { radiator: RadiatorObstacle } | { problem: string } => {
    const span = getRadiatorSpanUnderWindow(window, RADIATOR_DEFAULT_WIDTH_MM, snapMm);
    if (!span) return { problem: "окно уже самого узкого радиатора (300 мм)." };
    const radiator: RadiatorObstacle = {
        id: nextRadiatorId(sceneRadiators),
        ...(window.drawingHostId ? { drawingHostId: window.drawingHostId } : {}),
        wall: window.wall,
        ...(window.segmentId ? { segmentId: window.segmentId } : {}),
        ...span,
        depth: RADIATOR_DEFAULT_DEPTH_MM,
        clearanceDepth: RADIATOR_CLEARANCE_MM,
    };
    const problem = validateRoomGeometry({
        ...room,
        windows: [...room.windows.filter((item) => item.id !== window.id), window],
        radiators: [...(room.radiators ?? []), radiator],
    });
    return problem ? { problem } : { radiator };
};

export const wallForBack = (rotation: Rotation): Wall => {
    switch (rotation) {
        case 90:
            return "right";
        case 180:
            return "bottom";
        case 270:
            return "left";
        default:
            return "top";
    }
};

const EDGE_ROTATION_OFFSET: Record<FurnitureBodyEdge, Rotation> = {
    back: 0,
    right: 90,
    front: 180,
    left: 270,
};

export const wallForBodyEdge = (rotation: Rotation, edge: FurnitureBodyEdge): Wall =>
    wallForBack(((rotation + EDGE_ROTATION_OFFSET[edge]) % 360) as Rotation);

const placementTouchesWall = (
    placement: Placement,
    geometry: RotatedGeometry,
    room: Room,
    wall: Wall,
): boolean => {
    return rectTouchesRoomBoundary(
        { x: placement.x, y: placement.y, width: geometry.width, depth: geometry.depth },
        room,
        wall,
    );
};

export const placementTouchesAllowedWall = (placement: Placement, room: Room): boolean => {
    const definition = getFurniture(placement.definitionId);
    const geometry = getRotatedGeometry(definition, placement.rotation, placement);

    return definition.placement.allowedWallContactEdges.some((edge) =>
        placementTouchesWall(placement, geometry, room, wallForBodyEdge(placement.rotation, edge)),
    );
};

/**
 * What the room itself puts in the way: the same for every piece and position,
 * and asked for tens of thousands of times per search. A room is never changed
 * in place, so it is worked out once per room object.
 */
const roomObstacles = (room: Room) => {
    let obstacles = roomObstaclesCache.get(room);
    if (!obstacles) {
        const radiators = room.radiators ?? [];
        obstacles = {
            doors: room.doors.flatMap((door) => getDoorFurnitureObstacles(door, room)),
            doorways: room.doors.map((door) => getDoorObstacle(door, room)),
            partitions: getPartitionObstacleRects(room),
            fixedBodies: getFixedFurnitureBodies(room),
            radiatorBodies: radiators.map((radiator) => getRadiatorBody(radiator, room)),
            radiatorZones: radiators.map((radiator) => getRadiatorServiceObstacle(radiator, room)),
            windows: new Map(),
        };
        roomObstaclesCache.set(room, obstacles);
    }
    return obstacles;
};

/** A window's zones for pieces that keep `distance` from it; no segment, no wall to hold it. */
const windowObstacles = (room: Room, distance: number): WindowObstacles[] => {
    const { windows } = roomObstacles(room);
    let obstacles = windows.get(distance);
    if (!obstacles) {
        obstacles = room.windows.map((window) => {
            const segment = getRoomSegment(room, window);
            return segment
                ? {
                      wall: segment.wall,
                      fullHeight: window.windowKind === "floor-to-ceiling",
                      opening: getSegmentSpanRect(
                          segment,
                          window.offset,
                          window.width,
                          0,
                          distance,
                      ),
                      curtain: getWindowCurtainObstacle(
                          window,
                          room,
                          distance,
                          PROVISIONAL_CURTAIN_BUFFER_MM,
                      ),
                      curtainSides: getWindowCurtainSideObstacles(window, room, distance),
                  }
                : null;
        });
        windows.set(distance, obstacles);
    }
    return obstacles;
};

type WindowObstacles = {
    wall: Wall;
    fullHeight: boolean;
    opening: Rect;
    curtain: Rect;
    curtainSides: Rect[];
} | null;

const roomObstaclesCache = new WeakMap<
    Room,
    {
        doors: Rect[];
        doorways: Rect[];
        partitions: Rect[];
        fixedBodies: Rect[];
        radiatorBodies: Rect[];
        radiatorZones: Rect[];
        windows: Map<number, WindowObstacles[]>;
    }
>();

const placementBlocksWindow = (
    placement: Placement,
    geometry: RotatedGeometry,
    room: Room,
): boolean => {
    const definition = getFurniture(placement.definitionId);
    const rules = resolvePlacement(definition);
    const bodyRects = geometry.bodyRects.map((rect) => toWorldRect(rect, placement));

    return windowObstacles(room, rules.windowExclusionDistance).some((window) => {
        if (!window) return true;
        if (window.fullHeight) {
            return bodyRects.some((body) => rectsIntersect(body, window.curtain));
        }
        const bedProjectsUnderOpening =
            isBedDefinition(definition.id) &&
            bodyRects.some((body) => rectsIntersect(body, window.opening));

        // A bed may project under an opening only with its head/back edge
        // facing that wall. Feet-to-window layouts are rejected explicitly.
        if (
            bedProjectsUnderOpening &&
            wallForBodyEdge(placement.rotation, "back") !== window.wall
        ) {
            return true;
        }

        const obstacles =
            rules.windowPolicy === "forbidden"
                ? // Keeps `distance` clear in front of the opening, but only the curtain
                  // allowance beside it: a wardrobe may stand next to a window, never before it.
                  [window.curtain]
                : window.curtainSides;

        return bodyRects.some((body) =>
            obstacles.some((obstacle) => rectsIntersect(body, obstacle)),
        );
    });
};

const roomIssues = (placement: Placement, room: Room): ValidationIssue[] => {
    const definition = getFurniture(placement.definitionId);
    const geometry = getRotatedGeometry(definition, placement.rotation, placement);
    const bodyRects = geometry.bodyRects.map((rect) => toWorldRect(rect, placement));
    const clearanceRects = geometry.hardClearanceRects.map((rect) => toWorldRect(rect, placement));
    const issues: ValidationIssue[] = [];

    if (bodyRects.some((rect) => !rectInsideRoom(rect, room))) {
        issues.push({
            code: "outside-room",
            message: `${definition.shortLabel}: корпус выходит за границы комнаты.`,
            instanceIds: [placement.instanceId],
        });
    }

    if (clearanceRects.some((rect) => !rectInsideRoom(rect, room))) {
        issues.push({
            code: "clearance-outside-room",
            message: `${definition.shortLabel}: не хватает места для прохода или использования.`,
            instanceIds: [placement.instanceId],
        });
    }

    const {
        doors: doorObstacles,
        partitions: partitionObstacles,
        fixedBodies,
        radiatorBodies,
        radiatorZones,
    } = roomObstacles(room);

    // A pinned piece stays put: nothing may stand on it or in its passages,
    // and a new piece's own passage may not run into it.
    const fixedPassages = room.fixedFurniture?.passages ?? [];
    if (
        bodyRects.some((rect) =>
            [...fixedBodies, ...fixedPassages].some((obstacle) => rectsIntersect(rect, obstacle)),
        ) ||
        clearanceRects.some((rect) => fixedBodies.some((body) => rectsIntersect(rect, body)))
    ) {
        issues.push({
            code: "fixed-furniture-blocked",
            message: `${definition.shortLabel}: мешает закреплённой мебели или её проходу.`,
            instanceIds: [placement.instanceId],
        });
    }

    if (
        [...bodyRects, ...clearanceRects].some((rect) =>
            partitionObstacles.some((obstacle) => rectsIntersect(rect, obstacle)),
        )
    ) {
        issues.push({
            code: "partition-blocked",
            message: `${definition.shortLabel}: предмет или его зона пересекает перегородку.`,
            instanceIds: [placement.instanceId],
        });
    }

    if (
        [...bodyRects, ...clearanceRects].some((rect) =>
            doorObstacles.some((obstacle) => rectsIntersect(rect, obstacle)),
        )
    ) {
        issues.push({
            code: "door-blocked",
            message: `${definition.shortLabel}: предмет или его зона перекрывает дверь.`,
            instanceIds: [placement.instanceId],
        });
    }

    const bodyBlocksRadiator = bodyRects.some((rect) =>
        [...radiatorBodies, ...radiatorZones].some((obstacle) => rectsIntersect(rect, obstacle)),
    );
    const clearanceBlocksRadiatorBody = clearanceRects.some((rect) =>
        radiatorBodies.some((body) => rectsIntersect(rect, body)),
    );

    if (bodyBlocksRadiator || clearanceBlocksRadiatorBody) {
        issues.push({
            code: "radiator-blocked",
            message: `${definition.shortLabel}: корпус или рабочая зона перекрывает радиатор.`,
            instanceIds: [placement.instanceId],
        });
    }

    if (
        resolvePlacement(definition).requiredWallContact &&
        !placementTouchesAllowedWall(placement, room)
    ) {
        issues.push({
            code: "wall-contact",
            message: `${definition.shortLabel}: одна из разрешённых сторон без служебной зоны должна прилегать к стене.`,
            instanceIds: [placement.instanceId],
        });
    }

    if (placementBlocksWindow(placement, geometry, room)) {
        issues.push({
            code: "window-blocked",
            message: `${definition.shortLabel}: эта мебель не должна перекрывать окно.`,
            instanceIds: [placement.instanceId],
        });
    }

    return issues;
};

/**
 * Some furniture can be used from either of two sides. In this case the
 * designer requirement is an OR: blocking one side is fine as long as the
 * other alternative remains free of room obstacles and other furniture.
 */
const alternativeClearanceIssues = (
    placement: Placement,
    room: Room,
    allPlacements: Placement[],
): ValidationIssue[] => {
    const alternatives = getWorldAlternativeClearanceRects(placement);
    if (alternatives.length === 0) return [];

    const { doorways, partitions, fixedBodies, radiatorBodies } = roomObstacles(room);
    const fixedObstacles = [...doorways, ...partitions, ...fixedBodies, ...radiatorBodies];
    const otherBodies = allPlacements
        .filter((candidate) => candidate.instanceId !== placement.instanceId)
        .flatMap(getWorldBodyRects);
    const hasFreeAlternative = alternatives.some(
        (alternative) =>
            rectInsideRoom(alternative, room) &&
            !fixedObstacles.some((obstacle) => rectsIntersect(alternative, obstacle)) &&
            !otherBodies.some((body) => rectsIntersect(alternative, body)),
    );

    if (hasFreeAlternative) return [];

    const definition = getFurniture(placement.definitionId);
    return [
        {
            code: "alternative-clearance-blocked",
            message: `${definition.shortLabel}: освободите хотя бы один боковой проход 700 мм.`,
            instanceIds: [placement.instanceId],
        },
    ];
};

export const TV_STAND_ID = "tv-console";

const isTelevision = (placement: Placement) =>
    getFurniture(placement.definitionId).category === "media";

/** The coordinate of a piece's back edge, which lies on its wall. */
const backEdge = (bounds: Rect, rotation: Rotation): number => {
    switch (rotation) {
        case 90:
            return bounds.x + bounds.width;
        case 180:
            return bounds.y + bounds.depth;
        case 270:
            return bounds.x;
        default:
            return bounds.y;
    }
};

const alongCenter = (bounds: Rect, rotation: Rotation): number =>
    rotation === 90 || rotation === 270 ? bounds.y + bounds.depth / 2 : bounds.x + bounds.width / 2;

/**
 * Places `piece` against the same wall as `anchor`, centred on it: a TV over
 * its stand, or a stand under its TV.
 */
type PairPiece = Pick<Placement, "instanceId" | "definitionId" | "width" | "depth">;

const centredOnWallWith = (piece: PairPiece, anchor: Placement): Placement => {
    const anchorBounds = getBounds(getWorldBodyRects(anchor));
    const size =
        piece.width !== undefined && piece.depth !== undefined
            ? { width: piece.width, depth: piece.depth }
            : {};
    const { width, depth } = getRotatedGeometry(
        getFurniture(piece.definitionId),
        anchor.rotation,
        size,
    );
    const centreX = Math.round(anchorBounds.x + anchorBounds.width / 2 - width / 2);
    const centreY = Math.round(anchorBounds.y + anchorBounds.depth / 2 - depth / 2);
    const back = backEdge(anchorBounds, anchor.rotation);
    const position = (() => {
        switch (anchor.rotation) {
            case 90:
                return { x: back - width, y: centreY };
            case 180:
                return { x: centreX, y: back - depth };
            case 270:
                return { x: back, y: centreY };
            default:
                return { x: centreX, y: back };
        }
    })();
    return {
        instanceId: piece.instanceId,
        definitionId: piece.definitionId,
        rotation: anchor.rotation,
        ...size,
        ...position,
    };
};

export const tvPlacementOverStand = (tv: PairPiece, stand: Placement): Placement =>
    centredOnWallWith(tv, stand);

export const standPlacementUnderTv = (stand: PairPiece, tv: Placement): Placement =>
    centredOnWallWith(stand, tv);

/** The TV hangs on the stand's wall, centred over it. */
export const isTvOverStand = (tv: Placement, stand: Placement): boolean => {
    if (tv.rotation !== stand.rotation) return false;
    const tvBounds = getBounds(getWorldBodyRects(tv));
    const standBounds = getBounds(getWorldBodyRects(stand));
    return (
        Math.abs(backEdge(tvBounds, tv.rotation) - backEdge(standBounds, stand.rotation)) <= 1 &&
        Math.abs(alongCenter(tvBounds, tv.rotation) - alongCenter(standBounds, stand.rotation)) <= 1
    );
};

/**
 * Beside the target's head and level with it: for a bed with its head at the
 * top, to its left or right with the same top edge, whichever way it turns.
 */
export const isBesideTargetHead = (placement: Placement, target: Placement): boolean => {
    const piece = getBounds(getWorldBodyRects(placement));
    const bed = getBounds(getWorldBodyRects(target));
    const beside = (from: number, size: number, start: number, length: number) =>
        from + size <= start || from >= start + length;
    switch (wallForBack(target.rotation)) {
        case "right":
            return (
                Math.abs(piece.x + piece.width - (bed.x + bed.width)) <= 1 &&
                beside(piece.y, piece.depth, bed.y, bed.depth)
            );
        case "bottom":
            return (
                Math.abs(piece.y + piece.depth - (bed.y + bed.depth)) <= 1 &&
                beside(piece.x, piece.width, bed.x, bed.width)
            );
        case "left":
            return Math.abs(piece.x - bed.x) <= 1 && beside(piece.y, piece.depth, bed.y, bed.depth);
        default:
            return Math.abs(piece.y - bed.y) <= 1 && beside(piece.x, piece.width, bed.x, bed.width);
    }
};

/** A piece that belongs beside its target's head stands elsewhere, e.g. at a bed's foot. */
export const isAwayFromTargetHead = (placements: Placement[]): boolean =>
    placements.some((placement) =>
        getFurniture(placement.definitionId).relations.some((relation) => {
            if (!relation.besideTargetHead) return false;
            const targets = placements.filter(
                (candidate) =>
                    candidate.instanceId !== placement.instanceId &&
                    relationTargetsDefinition(relation, getFurniture(candidate.definitionId)),
            );
            return (
                targets.length > 0 &&
                !targets.some((target) => isBesideTargetHead(placement, target))
            );
        }),
    );

/**
 * Composition the solver keeps although a validity check would not: the TV
 * over its stand, bedside tables at the bed's head. Saved and hand-made
 * layouts that break them still load, so they are never validity issues.
 */
export const breaksSearchRules = (
    placements: Placement[],
    /** Automatic selection also keeps armchairs at the coffee table; rearranging a person's own pieces does not. */
    options: { armchairsInSofaGroup?: boolean } = {},
): boolean =>
    isTvApartFromStand(placements) ||
    isAwayFromTargetHead(placements) ||
    (options.armchairsInSofaGroup === true && isArmchairAwayFromSofaGroup(placements));

/** How far an armchair may stand from the coffee table it faces, mm. */
export const ARMCHAIR_TABLE_GAP_MAX = 700;
/** Or from the end of the sofa, the other place it belongs, mm. */
export const ARMCHAIR_SOFA_GAP_MAX = 400;

const centre = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.depth / 2 });

/** The way a seat looks: away from its back. */
export const frontDirection = (rotation: Rotation): { x: number; y: number } => {
    switch (wallForBack(rotation)) {
        case "right":
            return { x: -1, y: 0 };
        case "bottom":
            return { x: 0, y: -1 };
        case "left":
            return { x: 1, y: 0 };
        default:
            return { x: 0, y: 1 };
    }
};

const rectGap = (first: Rect, second: Rect) =>
    Math.max(
        first.x - (second.x + second.width),
        second.x - (first.x + first.width),
        first.y - (second.y + second.depth),
        second.y - (first.y + first.depth),
        0,
    );

/**
 * An armchair belongs to the sofa group: beside the coffee table, across the
 * sofa's axis so it never blocks the TV, close to it and turned to it.
 */
export const isArmchairAwayFromSofaGroup = (placements: Placement[]): boolean => {
    const table = placements.find((placement) => placement.definitionId === "coffee-table");
    const sofa = placements.find((placement) => placement.definitionId.startsWith("sofa-"));
    if (!table || !sofa) return false;
    const tableBox = getBounds(getWorldBodyRects(table));
    const tableCentre = centre(tableBox);
    const sofaBox = getBounds(getWorldBodyRects(sofa));
    const sofaFront = frontDirection(sofa.rotation);
    return placements
        .filter((placement) => placement.definitionId === "armchair")
        .some((armchair) => {
            const box = getBounds(getWorldBodyRects(armchair));
            const seat = centre(box);
            const front = frontDirection(armchair.rotation);
            const toTable = { x: tableCentre.x - seat.x, y: tableCentre.y - seat.y };
            const facesTable = front.x * toTable.x + front.y * toTable.y > 0;
            // Across the sofa's axis: it looks along neither the sofa's front nor its back.
            const across = front.x * sofaFront.x + front.y * sofaFront.y === 0;
            const near =
                rectGap(box, tableBox) <= ARMCHAIR_TABLE_GAP_MAX ||
                rectGap(box, sofaBox) <= ARMCHAIR_SOFA_GAP_MAX;
            return !(facesTable && across && near);
        });
};

/**
 * A TV and a stand placed apart. The solver never proposes it; a person's own
 * layout may still have it, so this is not a validity issue.
 */
export const isTvApartFromStand = (placements: Placement[]): boolean => {
    const stands = placements.filter((placement) => placement.definitionId === TV_STAND_ID);
    const televisions = placements.filter(isTelevision);
    if (stands.length === 0 || televisions.length === 0) return false;
    return !televisions.some((tv) => stands.some((stand) => isTvOverStand(tv, stand)));
};

const pairIssues = (first: Placement, second: Placement): ValidationIssue[] => {
    const firstDefinition = getFurniture(first.definitionId);
    const secondDefinition = getFurniture(second.definitionId);
    const firstBodies = getWorldBodyRects(first);
    const secondBodies = getWorldBodyRects(second);
    const issues: ValidationIssue[] = [];
    // A wall-mounted TV over its stand shares its footprint on the plan.
    const tvOverStand =
        (first.definitionId === TV_STAND_ID &&
            isTelevision(second) &&
            isTvOverStand(second, first)) ||
        (second.definitionId === TV_STAND_ID &&
            isTelevision(first) &&
            isTvOverStand(first, second));

    if (
        !tvOverStand &&
        firstBodies.some((firstRect) =>
            secondBodies.some((secondRect) =>
                rectsIntersect(expandRect(firstRect, DEFAULT_BODY_GAP), secondRect),
            ),
        )
    ) {
        issues.push({
            code: "body-overlap",
            message: `${firstDefinition.shortLabel} и ${secondDefinition.shortLabel}: нужен зазор не менее 50 мм.`,
            instanceIds: [first.instanceId, second.instanceId],
        });
        return issues;
    }

    const firstClearances = getWorldHardClearanceRects(first);
    const secondClearances = getWorldHardClearanceRects(second);
    const firstMayEnterSecondClearance = firstDefinition.relations.some(
        (relation) =>
            relation.clearanceOverlapException === "target-clearance" &&
            relationTargetsDefinition(relation, secondDefinition),
    );
    const secondMayEnterFirstClearance = secondDefinition.relations.some(
        (relation) =>
            relation.clearanceOverlapException === "target-clearance" &&
            relationTargetsDefinition(relation, firstDefinition),
    );
    // A zone may name the pieces that belong in it, e.g. a coffee table before a sofa.
    const blocks = (bodies: Rect[], definitionId: string, clearances: ClearanceZone[]) =>
        bodies.some((body) =>
            clearances.some(
                (clearance) =>
                    !clearance.allows?.includes(definitionId) && rectsIntersect(body, clearance),
            ),
        );
    const accessBlocked =
        (!firstMayEnterSecondClearance &&
            blocks(firstBodies, first.definitionId, secondClearances)) ||
        (!secondMayEnterFirstClearance &&
            blocks(secondBodies, second.definitionId, firstClearances));

    if (accessBlocked) {
        issues.push({
            code: "clearance-blocked",
            message: `${firstDefinition.shortLabel} и ${secondDefinition.shortLabel}: один предмет перекрывает рабочую зону другого.`,
            instanceIds: [first.instanceId, second.instanceId],
        });
    }

    return issues;
};

interface AxisCell {
    start: number;
    end: number;
}

interface AccessCell {
    rect: Rect;
    xIndex: number;
    yIndex: number;
    navigable: boolean;
    usableAtRequiredWidth: boolean;
}

export interface ConnectedAccessAnalysis {
    applicable: boolean;
    connected: boolean;
    minimumPassageWidth: number;
    proofWidth: number;
    cellEnvelope: number;
    usableCellCount: number;
    reachableUsableCellCount: number;
}

const rectContainsRect = (container: Rect, candidate: Rect): boolean =>
    candidate.x >= container.x &&
    candidate.y >= container.y &&
    candidate.x + candidate.width <= container.x + container.width &&
    candidate.y + candidate.depth <= container.y + container.depth;

const axisCells = (coordinates: number[]): AxisCell[] =>
    coordinates
        .slice(0, -1)
        .map((start, index) => ({ start, end: coordinates[index + 1] }))
        .filter((cell) => cell.end > cell.start);

const configurationDomain = (room: Room, passageWidth: number): Rect => {
    const radius = passageWidth / 2;

    return {
        x: radius,
        y: radius,
        width: Math.max(0, room.width - passageWidth),
        depth: Math.max(0, room.depth - passageWidth),
    };
};

const accessObstacleRects = (room: Room, placements: Placement[]): Rect[] => [
    ...placements.flatMap(getWorldBodyRects),
    ...getPartitionObstacleRects(room),
    ...getFixedFurnitureBodies(room),
    ...(room.radiators ?? []).map((radiator) => getRadiatorBody(radiator, room)),
];

const expandedAccessObstacles = (obstacles: Rect[], passageWidth: number): Rect[] =>
    obstacles.map((obstacle) => expandRect(obstacle, passageWidth / 2));

const ACCESS_SEED_THICKNESS = 1;

const getDoorAccessSeed = (door: DoorOpening, room: Room, passageWidth: number): Rect | null => {
    const radius = passageWidth / 2;
    const parallelLength = door.width - passageWidth;
    if (parallelLength <= 0) return null;
    const segment = getRoomSegment(room, door);
    if (!segment) return null;
    return getSegmentSpanRect(
        segment,
        door.offset + radius,
        parallelLength,
        radius,
        ACCESS_SEED_THICKNESS,
    );
};

const accessSeedRects = (room: Room, passageWidth: number): Rect[] =>
    room.doors
        .filter((door) => !door.partitionId)
        .map((door) => getDoorAccessSeed(door, room, passageWidth))
        .filter((seed): seed is Rect => seed !== null);

const compressedAxisCoordinates = (
    domainStart: number,
    domainEnd: number,
    requiredDomainStart: number,
    requiredDomainEnd: number,
    rects: Rect[],
    axis: "x" | "y",
): number[] => {
    const values = [domainStart, domainEnd, requiredDomainStart, requiredDomainEnd];

    rects.forEach((rect) => {
        values.push(
            axis === "x" ? rect.x : rect.y,
            axis === "x" ? rect.x + rect.width : rect.y + rect.depth,
        );
    });

    return Array.from(
        new Set(values.filter((value) => value >= domainStart && value <= domainEnd)),
    ).sort((first, second) => first - second);
};

/**
 * Conservative, deterministic connected-access proof.
 *
 * The room is converted to square-agent configuration space. Furniture and
 * radiator bodies are expanded by 325 mm (a 650 mm proof agent), then
 * decomposed exactly at every obstacle edge. The door seed is constrained to
 * centre positions that physically fit through its opening, and the opening
 * itself must be at least the full 700 mm target. Eight-neighbour cell
 * traversal remains an over-approximation that permits corner transitions.
 * Targets are only cells wholly usable by the full 700 mm agent.
 * Consequently this check can miss a passage wider than 650 but narrower than
 * 700 mm, while a real 700 mm path always retains a positive-width proof cell.
 */
export const analyzeConnectedAccess = (
    room: Room,
    placements: Placement[],
    /** 700 mm; 600 only where the person allowed a narrow passage. */
    passageWidth: number = MIN_CONNECTED_PASSAGE_WIDTH,
    /** "full-width": the whole width along a 4-neighbour route, for automatic furnishing. */
    mode: "conservative" | "full-width" = "conservative",
): ConnectedAccessAnalysis => {
    const strict = mode === "full-width";
    const requiredWidth = passageWidth;
    // For integral millimetre drawings a tiny tolerance retains a passage exactly that wide.
    const proofWidth = strict ? passageWidth - 0.01 : passageWidth - ACCESS_PATH_CELL_ENVELOPE;
    const base = {
        minimumPassageWidth: requiredWidth,
        proofWidth,
        cellEnvelope: requiredWidth - proofWidth,
    };

    if (room.doors.every((door) => door.partitionId) || validateRoomGeometry(room) !== null) {
        return {
            ...base,
            applicable: false,
            connected: true,
            usableCellCount: 0,
            reachableUsableCellCount: 0,
        };
    }

    if (getTrustedAccessDoorError(room) !== null) {
        return {
            ...base,
            applicable: false,
            connected: false,
            usableCellCount: 0,
            reachableUsableCellCount: 0,
        };
    }

    const proofDomain = configurationDomain(room, proofWidth);
    const requiredDomain = configurationDomain(room, requiredWidth);
    if (proofDomain.width <= 0 || proofDomain.depth <= 0) {
        return {
            ...base,
            applicable: true,
            connected: true,
            usableCellCount: 0,
            reachableUsableCellCount: 0,
        };
    }

    const obstacles = accessObstacleRects(room, placements);
    const proofObstacles = expandedAccessObstacles(obstacles, proofWidth);
    const requiredObstacles = expandedAccessObstacles(obstacles, requiredWidth);
    const seeds = accessSeedRects(room, proofWidth);
    const contourCoordinates =
        canonicalRoomGeometry(room).kind === "orthogonal"
            ? getRoomVertices(room).flatMap((vertex) =>
                  [proofWidth / 2, requiredWidth / 2].flatMap((radius) =>
                      [-radius, radius].map((direction) => ({
                          x: vertex.x + direction,
                          y: vertex.y + direction,
                          width: 0,
                          depth: 0,
                      })),
                  ),
              )
            : [];
    const coordinateRects = [
        ...proofObstacles,
        ...requiredObstacles,
        ...seeds,
        ...contourCoordinates,
    ];
    const xCoordinates = compressedAxisCoordinates(
        proofDomain.x,
        proofDomain.x + proofDomain.width,
        requiredDomain.x,
        requiredDomain.x + requiredDomain.width,
        coordinateRects,
        "x",
    );
    const yCoordinates = compressedAxisCoordinates(
        proofDomain.y,
        proofDomain.y + proofDomain.depth,
        requiredDomain.y,
        requiredDomain.y + requiredDomain.depth,
        coordinateRects,
        "y",
    );
    const xCells = axisCells(xCoordinates);
    const yCells = axisCells(yCoordinates);
    const isRectRoom = canonicalRoomGeometry(room).kind === "rect";
    const insideRoom = createRectInsideRoomGeometry(room);
    const cells: AccessCell[][] = yCells.map((yCell, yIndex) =>
        xCells.map((xCell, xIndex) => {
            const rect: Rect = {
                x: xCell.start,
                y: yCell.start,
                width: xCell.end - xCell.start,
                depth: yCell.end - yCell.start,
            };

            return {
                rect,
                xIndex,
                yIndex,
                navigable:
                    (isRectRoom || insideRoom(expandRect(rect, proofWidth / 2))) &&
                    !proofObstacles.some((obstacle) => rectContainsRect(obstacle, rect)),
                usableAtRequiredWidth:
                    rectContainsRect(requiredDomain, rect) &&
                    (isRectRoom || insideRoom(expandRect(rect, requiredWidth / 2))) &&
                    !requiredObstacles.some((obstacle) => rectsIntersect(obstacle, rect)),
            };
        }),
    );
    const seedCells = cells
        .flat()
        .filter((cell) => cell.navigable && seeds.some((seed) => rectsIntersect(cell.rect, seed)));

    // A missing aperture-constrained seed means the proof cannot start at the
    // physical door safely. It remains inconclusive rather than rejecting a plan.
    if (seedCells.length === 0) {
        return {
            ...base,
            applicable: false,
            connected: true,
            usableCellCount: cells.flat().filter((cell) => cell.usableAtRequiredWidth).length,
            reachableUsableCellCount: 0,
        };
    }

    const visited = new Set<string>();
    const queue = [...seedCells];
    seedCells.forEach((cell) => visited.add(`${cell.xIndex}:${cell.yIndex}`));
    const neighbours = [-1, 0, 1];

    for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const cell = queue[cursor];
        neighbours.forEach((xOffset) =>
            neighbours.forEach((yOffset) => {
                if (xOffset === 0 && yOffset === 0) return;
                if (strict && xOffset !== 0 && yOffset !== 0) return;
                const candidate = cells[cell.yIndex + yOffset]?.[cell.xIndex + xOffset];
                if (!candidate?.navigable) return;
                const key = `${candidate.xIndex}:${candidate.yIndex}`;
                if (visited.has(key)) return;
                visited.add(key);
                queue.push(candidate);
            }),
        );
    }

    const usableCells = cells.flat().filter((cell) => cell.usableAtRequiredWidth);
    const reachableUsableCellCount = usableCells.filter((cell) =>
        visited.has(`${cell.xIndex}:${cell.yIndex}`),
    ).length;

    return {
        ...base,
        applicable: true,
        connected: reachableUsableCellCount === usableCells.length,
        usableCellCount: usableCells.length,
        reachableUsableCellCount,
    };
};

/** The door passage a plan must keep: 700 mm, or 600 where the person allowed it. */
export const connectedPassageWidth = (preferences: LayoutPreferences = {}): number =>
    preferences.allowNarrowPassage ? NARROW_PASSAGE_MM : MIN_CONNECTED_PASSAGE_WIDTH;

/** Automatic furnishing only offers plans with a continuous full-width route from the door. */
export const hasFurnishingAccess = (
    room: Room,
    placements: Placement[],
    passageWidth: number = MIN_CONNECTED_PASSAGE_WIDTH,
): boolean => {
    if (!room.doors.some((door) => !door.partitionId)) return true;
    const access = analyzeConnectedAccess(room, placements, passageWidth, "full-width");
    return access.applicable && access.connected && access.usableCellCount > 0;
};

const connectedAccessIssues = (
    room: Room,
    placements: Placement[],
    passageWidth: number = MIN_CONNECTED_PASSAGE_WIDTH,
): ValidationIssue[] => {
    const doorError = getTrustedAccessDoorError(room);
    if (doorError) {
        return [
            {
                code: "access-door-too-narrow",
                message: doorError,
                instanceIds: [],
            },
        ];
    }

    const analysis = analyzeConnectedAccess(room, placements, passageWidth);
    if (!analysis.applicable || analysis.connected) return [];

    return [
        {
            code: "access-path-blocked",
            message: `Мебель разрывает связный проход от двери шириной ${passageWidth} мм (консервативная проверка с допуском ${ACCESS_PATH_CELL_ENVELOPE} мм).`,
            instanceIds: placements.map((placement) => placement.instanceId),
        },
    ];
};

const intervalOverlapLength = (
    firstStart: number,
    firstEnd: number,
    secondStart: number,
    secondEnd: number,
) => Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart);

const gapBetweenIntervals = (
    firstStart: number,
    firstEnd: number,
    secondStart: number,
    secondEnd: number,
) => Math.max(secondStart - firstEnd, firstStart - secondEnd, 0);

export const relationSatisfied = (
    placement: Placement,
    target: Placement,
    kind: "front-gap" | "adjacent" | "aligned-side",
    minGap = 0,
    maxGap = 100,
): boolean => {
    const placementBounds = getBounds(getWorldBodyRects(placement));
    const targetBounds = getBounds(getWorldBodyRects(target));
    const horizontalGap = gapBetweenIntervals(
        placementBounds.x,
        placementBounds.x + placementBounds.width,
        targetBounds.x,
        targetBounds.x + targetBounds.width,
    );
    const verticalGap = gapBetweenIntervals(
        placementBounds.y,
        placementBounds.y + placementBounds.depth,
        targetBounds.y,
        targetBounds.y + targetBounds.depth,
    );
    const horizontalOverlap = intervalOverlapLength(
        placementBounds.x,
        placementBounds.x + placementBounds.width,
        targetBounds.x,
        targetBounds.x + targetBounds.width,
    );
    const verticalOverlap = intervalOverlapLength(
        placementBounds.y,
        placementBounds.y + placementBounds.depth,
        targetBounds.y,
        targetBounds.y + targetBounds.depth,
    );

    if (kind === "adjacent" || kind === "aligned-side") {
        const horizontalSide =
            verticalOverlap > 0 && horizontalGap >= minGap && horizontalGap <= maxGap;
        const verticalSide =
            horizontalOverlap > 0 && verticalGap >= minGap && verticalGap <= maxGap;

        if (kind === "adjacent") return horizontalSide || verticalSide;

        const horizontallyAligned =
            horizontalSide &&
            (Math.abs(placementBounds.y - targetBounds.y) <= GRID_SIZE ||
                Math.abs(
                    placementBounds.y +
                        placementBounds.depth -
                        (targetBounds.y + targetBounds.depth),
                ) <= GRID_SIZE);
        const verticallyAligned =
            verticalSide &&
            (Math.abs(placementBounds.x - targetBounds.x) <= GRID_SIZE ||
                Math.abs(
                    placementBounds.x +
                        placementBounds.width -
                        (targetBounds.x + targetBounds.width),
                ) <= GRID_SIZE);

        return horizontallyAligned || verticallyAligned;
    }

    switch (target.rotation) {
        case 90:
            return (
                verticalOverlap > 0 &&
                targetBounds.x - (placementBounds.x + placementBounds.width) >= minGap &&
                targetBounds.x - (placementBounds.x + placementBounds.width) <= maxGap
            );
        case 180:
            return (
                horizontalOverlap > 0 &&
                targetBounds.y - (placementBounds.y + placementBounds.depth) >= minGap &&
                targetBounds.y - (placementBounds.y + placementBounds.depth) <= maxGap
            );
        case 270:
            return (
                verticalOverlap > 0 &&
                placementBounds.x - (targetBounds.x + targetBounds.width) >= minGap &&
                placementBounds.x - (targetBounds.x + targetBounds.width) <= maxGap
            );
        default:
            return (
                horizontalOverlap > 0 &&
                placementBounds.y - (targetBounds.y + targetBounds.depth) >= minGap &&
                placementBounds.y - (targetBounds.y + targetBounds.depth) <= maxGap
            );
    }
};

const relationIssues = (placements: Placement[]): ValidationIssue[] => {
    const issues: ValidationIssue[] = [];

    placements.forEach((placement) => {
        const definition = getFurniture(placement.definitionId);

        definition.relations.forEach((relation) => {
            if (!relation.required || relation.kind === "faces") return;

            const targets = placements.filter(
                (candidate) =>
                    candidate.instanceId !== placement.instanceId &&
                    relationTargetsDefinition(relation, getFurniture(candidate.definitionId)),
            );
            const supportedKind = relation.kind as "front-gap" | "adjacent" | "aligned-side";
            const { minimumGap, maximumGap } = resolveRelationGapRange({
                ...relation,
                kind: supportedKind,
            });
            const matched = targets.some((target) =>
                relationSatisfied(placement, target, supportedKind, minimumGap, maximumGap),
            );

            if (!matched) {
                issues.push({
                    code: "relation-broken",
                    message: `${definition.shortLabel}: положение не соответствует связанному предмету.`,
                    instanceIds: [placement.instanceId],
                });
            }
        });
    });

    return issues;
};

const oppositeRotation = (rotation: Rotation): Rotation => ((rotation + 180) % 360) as Rotation;

const tvTargetCategory = (
    placements: Placement[],
    preferences: LayoutPreferences,
): "sleep" | "living" | null => {
    if (preferences.tvTargetCategory) return preferences.tvTargetCategory;

    if (
        placements.some((placement) => {
            const definition = getFurniture(placement.definitionId);
            return definition.category === "living" && definition.id !== "coffee-table";
        })
    ) {
        return "living";
    }

    return placements.some((placement) => getFurniture(placement.definitionId).category === "sleep")
        ? "sleep"
        : null;
};

/** A screen's width, mm: the placement's own or the catalogue's. */
const tvWidth = (tv: Placement): number =>
    tv.width ??
    Math.max(...getFurniture(tv.definitionId).body.rects.map((rect) => rect.x + rect.width));

/**
 * A TV stands free in the room only on its stand, and a stand only under its
 * TV (the designer's rule 2): otherwise the screen hangs on a wall and the
 * stand stands at one.
 */
const freeStandingMediaIssues = (room: Room, placements: Placement[]): ValidationIssue[] => {
    const stands = placements.filter(
        (placement) => getFurnitureFamily(placement.definitionId) === "tv-stand",
    );
    const televisions = placements.filter(isTelevision);
    const issues: ValidationIssue[] = [];
    televisions.forEach((tv) => {
        if (placementTouchesAllowedWall(tv, room)) return;
        if (stands.some((stand) => isTvOverStand(tv, stand))) return;
        issues.push({
            code: "wall-contact",
            message: "ТВ: без тумбы телевизор вешается на стену.",
            instanceIds: [tv.instanceId],
        });
    });
    stands.forEach((stand) => {
        if (placementTouchesAllowedWall(stand, room)) return;
        if (televisions.some((tv) => isTvOverStand(tv, stand))) return;
        issues.push({
            code: "wall-contact",
            message: `${getFurniture(stand.definitionId).shortLabel}: посреди комнаты тумба стоит только с телевизором.`,
            instanceIds: [stand.instanceId],
        });
    });
    return issues;
};

export const tvFacesTarget = (
    tv: Placement,
    target: Placement,
    targetCategory: "sleep" | "living",
): boolean => {
    if (tv.rotation !== oppositeRotation(target.rotation)) return false;

    const tvBounds = getBounds(getWorldBodyRects(tv));
    const targetBounds = getBounds(getWorldBodyRects(target));
    const horizontalOverlap = intervalOverlapLength(
        tvBounds.x,
        tvBounds.x + tvBounds.width,
        targetBounds.x,
        targetBounds.x + targetBounds.width,
    );
    const verticalOverlap = intervalOverlapLength(
        tvBounds.y,
        tvBounds.y + tvBounds.depth,
        targetBounds.y,
        targetBounds.y + targetBounds.depth,
    );
    let aligned = false;
    let gap = 0;

    switch (tv.rotation) {
        case 90:
            aligned = verticalOverlap > 0;
            gap = tvBounds.x - (targetBounds.x + targetBounds.width);
            break;
        case 180:
            aligned = horizontalOverlap > 0;
            gap = tvBounds.y - (targetBounds.y + targetBounds.depth);
            break;
        case 270:
            aligned = verticalOverlap > 0;
            gap = targetBounds.x - (tvBounds.x + tvBounds.width);
            break;
        default:
            aligned = horizontalOverlap > 0;
            gap = targetBounds.y - (tvBounds.y + tvBounds.depth);
    }

    if (!aligned || gap < 0) return false;
    // The designer's rule: from the sofa or the bed's edge, and no wider than the distance allows.
    const viewingDistance = tvViewingDistanceRange(targetCategory, tvWidth(tv));

    return gap >= viewingDistance.minimum && gap <= viewingDistance.maximum;
};

const tvRelationIssues = (
    placements: Placement[],
    preferences: LayoutPreferences,
): ValidationIssue[] => {
    const televisions = placements.filter(
        (placement) => getFurniture(placement.definitionId).category === "media",
    );
    if (televisions.length === 0) return [];

    const category = tvTargetCategory(placements, preferences);

    return televisions.flatMap((television): ValidationIssue[] => {
        const targets = category
            ? placements.filter((placement) => {
                  const definition = getFurniture(placement.definitionId);
                  return (
                      placement.instanceId !== television.instanceId &&
                      definition.category === category &&
                      (category !== "living" || definition.id !== "coffee-table")
                  );
              })
            : [];

        if (!category || targets.length === 0) {
            return [
                {
                    code: "relation-broken",
                    message:
                        "ТВ: не найден выбранный диван или кровать, напротив которого его нужно поставить.",
                    instanceIds: [television.instanceId],
                },
            ];
        }

        if (targets.some((target) => tvFacesTarget(television, target, category))) return [];

        const viewingDistance = category
            ? tvViewingDistanceRange(category, tvWidth(television))
            : null;

        return [
            {
                code: "relation-broken",
                message:
                    category && viewingDistance
                        ? `ТВ должен стоять напротив выбранной зоны просмотра на расстоянии от ${viewingDistance.minimum} до ${viewingDistance.maximum} мм.`
                        : "ТВ должен стоять напротив выбранной зоны просмотра.",
                instanceIds: [television.instanceId, ...targets.map((target) => target.instanceId)],
            },
        ];
    });
};

export const validatePlacement = (
    placement: Placement,
    room: Room,
    existingPlacements: Placement[],
): ValidationResult => {
    const issues = [
        ...roomIssues(placement, room),
        ...existingPlacements.flatMap((existing) => pairIssues(placement, existing)),
        ...alternativeClearanceIssues(placement, room, [placement, ...existingPlacements]),
    ];

    return { valid: issues.length === 0, issues };
};

export const validateLayout = (
    room: Room,
    placements: Placement[],
    preferences: LayoutPreferences = {},
): ValidationResult => {
    const issues: ValidationIssue[] = placements.flatMap((placement) =>
        roomIssues(placement, room),
    );

    issues.push(
        ...placements.flatMap((placement) =>
            alternativeClearanceIssues(placement, room, placements),
        ),
    );

    for (let firstIndex = 0; firstIndex < placements.length; firstIndex += 1) {
        for (let secondIndex = firstIndex + 1; secondIndex < placements.length; secondIndex += 1) {
            issues.push(...pairIssues(placements[firstIndex], placements[secondIndex]));
        }
    }

    issues.push(...relationIssues(placements));
    issues.push(...tvRelationIssues(placements, preferences));
    issues.push(...freeStandingMediaIssues(room, placements));
    issues.push(...connectedAccessIssues(room, placements, connectedPassageWidth(preferences)));

    return { valid: issues.length === 0, issues };
};

export interface PreferredClearanceSummary {
    totalZones: number;
    satisfiedZones: number;
}

/**
 * Measures designer-recommended extra space independently from validity.
 * A compromised preferred zone lowers ranking and is disclosed in notes, but
 * can never produce `proven-impossible`.
 */
export const getPreferredClearanceSummary = (
    room: Room,
    placements: Placement[],
): PreferredClearanceSummary => {
    const fixedObstacles = [
        ...room.doors.map((door) => getDoorObstacle(door, room)),
        ...getPartitionObstacleRects(room),
        ...getFixedFurnitureBodies(room),
        ...room.windows.map((window) => getWindowCurtainObstacle(window, room)),
        ...(room.radiators ?? []).flatMap((radiator) => [
            getRadiatorBody(radiator, room),
            getRadiatorServiceObstacle(radiator, room),
        ]),
    ];
    let totalZones = 0;
    let satisfiedZones = 0;

    placements.forEach((placement) => {
        const otherBodies = placements
            .filter((candidate) => candidate.instanceId !== placement.instanceId)
            .flatMap(getWorldBodyRects);

        getWorldPreferredClearanceRects(placement).forEach((zone) => {
            totalZones += 1;
            if (
                rectInsideRoom(zone, room) &&
                !fixedObstacles.some((obstacle) => rectsIntersect(zone, obstacle)) &&
                !otherBodies.some((body) => rectsIntersect(zone, body))
            ) {
                satisfiedZones += 1;
            }
        });
    });

    return { totalZones, satisfiedZones };
};

export const snapToGrid = (value: number): number => Math.round(value / GRID_SIZE) * GRID_SIZE;
