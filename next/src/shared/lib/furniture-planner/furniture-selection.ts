import { buildFurnitureInstances, getFurniture } from "./catalog";
import {
    getDoorFurnitureObstacles,
    getPartitionObstacleRects,
    getRadiatorBody,
    getRadiatorServiceObstacle,
    getWindowCurtainObstacle,
    rectsIntersect,
} from "./geometry";
import {
    getRoomArea,
    getRoomBoundarySegments,
    getSegmentSpanRect,
    rectInsideRoomGeometry,
} from "./room-geometry";
import { getLayoutStructureSignature } from "./layout-identity";
import {
    solveFromMainPieceWithArmchairs,
    solveRoom,
    solveWithPreferredPlacementFallback,
} from "./solver";
import { seededUnit, shakeSelection } from "./placement-rules";
import type {
    FurnitureInstance,
    FurnitureSelection,
    FurnitureSize,
    LayoutPreferences,
    LayoutVariant,
    Placement,
    Rect,
    Room,
    RoomKind,
    Wall,
} from "./types";

/**
 * Bump when the rules below change: a saved choice can then say which rules
 * made it. The first draft is ours; the designer edits it.
 */
export const FURNITURE_RULES_VERSION = 1;

/** What the people living there need. Every answer is optional. */
export interface RoomBrief {
    /** Ages of the children who sleep in this room. */
    childrenAges?: number[];
    worksFromHome?: boolean;
    /** Missing means yes: most living rooms get a TV. */
    watchesTv?: boolean;
    pets?: ("cat" | "dog")[];
}

export type FurnishableRoomKind = Extract<
    RoomKind,
    "bedroom" | "living" | "kitchen-living" | "children" | "office" | "hallway" | "wardrobe-room"
>;

export const isFurnishableRoomKind = (kind: RoomKind | undefined): kind is FurnishableRoomKind =>
    kind === "bedroom" ||
    kind === "living" ||
    kind === "kitchen-living" ||
    kind === "children" ||
    kind === "office" ||
    kind === "hallway" ||
    kind === "wardrobe-room";

export interface SelectedPiece {
    definitionId: string;
    count: number;
    /** A size other than the catalogue's. */
    size?: FurnitureSize;
    /**
     * Smaller sizes this piece may take before anything else gives way, each
     * with its reason, e.g. a hallway wardrobe with its coats in two tiers.
     */
    smaller?: { size: FurnitureSize; reason: string }[];
}

export type SelectionChange =
    | { kind: "smaller"; definitionId: string; from: string; to: string; reason: string }
    | { kind: "left-out"; definitionId: string; count: number; reason: string };

/** One rung of the ladder: a set, and how it differs from the full one. */
export interface SelectionStep {
    pieces: SelectedPiece[];
    changes: SelectionChange[];
}

const piece = (definitionId: string, count = 1, size?: FurnitureSize): SelectedPiece => ({
    definitionId,
    count,
    ...(size ? { size } : {}),
});

const childBed = (age: number): string =>
    age < 3 ? "cradle" : age < 7 ? "child-bed" : "single-bed";

/**
 * The set a room of this kind and area gets when nothing is in the way. The
 * first piece is what the room is for; the ladder never takes it away.
 */
export const fullFurnitureSet = (
    kind: FurnishableRoomKind,
    areaM2: number,
    brief: RoomBrief = {},
): SelectedPiece[] => {
    switch (kind) {
        case "bedroom":
            return [
                piece("double-bed"),
                piece("bedside-table", 2),
                piece(
                    areaM2 < 11
                        ? "wardrobe-small"
                        : areaM2 < 14
                          ? "wardrobe-medium"
                          : "wardrobe-large",
                ),
                ...(areaM2 >= 14 ? [piece("dresser")] : []),
                ...(brief.worksFromHome && areaM2 >= 14 ? [piece("desk")] : []),
            ];
        case "living":
        case "kitchen-living": {
            const tv = brief.watchesTv !== false;
            return [
                piece(areaM2 >= 16 ? "sofa-three" : "sofa-two"),
                piece("coffee-table"),
                ...(tv ? [piece("tv"), piece("tv-console")] : []),
                piece("bookcase"),
                ...(areaM2 >= 20 ? [piece("armchair")] : []),
                ...(areaM2 >= 26 ? [piece("dining-square-four")] : []),
                ...(brief.worksFromHome && areaM2 >= 18 ? [piece("desk")] : []),
                ...(brief.pets?.includes("dog") ? [piece("pet-bed")] : []),
            ];
        }
        case "children": {
            const ages = brief.childrenAges?.length ? brief.childrenAges : [8];
            const beds = ages.slice(0, 2).map(childBed);
            // The catalogue holds one single bed; a second older child gets a child's bed.
            const counted = beds.reduce<Record<string, number>>((counts, id, index) => {
                const bed =
                    id === "single-bed" && index > 0 && beds[0] === "single-bed" ? "child-bed" : id;
                counts[bed] = (counts[bed] ?? 0) + 1;
                return counts;
            }, {});
            return [
                ...Object.entries(counted).map(([id, count]) => piece(id, count)),
                ...(ages.some((age) => age >= 6) ? [piece("desk")] : []),
                piece(areaM2 < 11 ? "wardrobe-small" : "wardrobe-medium"),
                ...(areaM2 >= 11 ? [piece("bookcase")] : []),
            ];
        }
        case "hallway":
            return [piece("wardrobe-medium")];
        case "wardrobe-room":
            return wardrobeRoomSet(areaM2);
        case "office":
            return [
                piece("desk"),
                piece("bookcase"),
                ...(areaM2 >= 12 ? [piece("wardrobe-small"), piece("sofa-two")] : []),
            ];
    }
};

/**
 * A walk-in wardrobe: its walls lined with wardrobes and a dresser, never a bed
 * or a sofa. The first wardrobe is the main piece.
 */
export const wardrobeRoomSet = (areaM2: number): SelectedPiece[] =>
    areaM2 < 5
        ? [piece("wardrobe-medium"), piece("wardrobe-small")]
        : areaM2 < 8
          ? [piece("wardrobe-large"), piece("wardrobe-medium"), piece("dresser")]
          : [
                piece("wardrobe-large"),
                piece("wardrobe-corner"),
                piece("wardrobe-medium"),
                piece("dresser"),
            ];

/**
 * What a person may rank in the brief: the rungs that touch what matters
 * least to them give way first.
 */
export type BriefPriority = "storage" | "bed" | "work" | "living" | "tv" | "dressing";

export const BRIEF_PRIORITIES: readonly BriefPriority[] = [
    "storage",
    "bed",
    "work",
    "living",
    "tv",
    "dressing",
];

/** One way to give way, tried only when the set holds the piece it names. */
type Move = { concern: BriefPriority; reason: string } & (
    | { kind: "size"; definitionId: string; size: FurnitureSize }
    | { kind: "swap"; definitionId: string; to: string }
    | { kind: "less"; definitionId: string }
);

/**
 * The order in which a room gives way when the person ranked nothing: what
 * people miss least goes first. The main piece is never left out.
 */
const LADDERS: Record<FurnishableRoomKind, Move[]> = {
    bedroom: [
        {
            kind: "size",
            concern: "bed",
            definitionId: "double-bed",
            size: { width: 1600, depth: 2000 },
            reason: "кровать 1800 мм не помещается с проходами",
        },
        {
            kind: "less",
            concern: "work",
            definitionId: "desk",
            reason: "рабочему столу не хватает места",
        },
        {
            kind: "less",
            concern: "dressing",
            definitionId: "dressing-table",
            reason: "туалетному столику не хватает места",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "dresser",
            reason: "комоду не хватает места",
        },
        // A studio's living corner gives way before the bed or the wardrobe does;
        // an ordinary bedroom holds none of these, so the moves never apply there.
        {
            kind: "less",
            concern: "living",
            definitionId: "coffee-table",
            reason: "журнальному столику не хватает места",
        },
        {
            kind: "swap",
            concern: "living",
            definitionId: "sofa-four",
            to: "sofa-three",
            reason: "диван на 4 места не помещается",
        },
        {
            kind: "swap",
            concern: "living",
            definitionId: "sofa-three",
            to: "sofa-two",
            reason: "диван на 3 места не помещается",
        },
        {
            kind: "less",
            concern: "living",
            definitionId: "sofa-two",
            reason: "дивану не хватает места рядом с кроватью",
        },
        {
            kind: "less",
            concern: "tv",
            definitionId: "tv-console",
            reason: "тумбе под ТВ не хватает места, телевизор — на стену",
        },
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-large",
            to: "wardrobe-medium",
            reason: "большой шкаф не помещается",
        },
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-medium",
            to: "wardrobe-small",
            reason: "средний шкаф не помещается",
        },
        {
            kind: "less",
            concern: "tv",
            definitionId: "tv",
            reason: "телевизору не хватает стены напротив кровати",
        },
        {
            kind: "size",
            concern: "bed",
            definitionId: "double-bed",
            size: { width: 1400, depth: 2000 },
            reason: "кровать 1600 мм не помещается с проходами",
        },
        {
            kind: "size",
            concern: "bed",
            definitionId: "single-bed",
            size: { width: 1200, depth: 2000 },
            reason: "кровать 1400 мм не помещается с проходами",
        },
        {
            kind: "less",
            concern: "bed",
            definitionId: "bedside-table",
            reason: "с двух сторон тумбам тесно",
        },
        {
            kind: "size",
            concern: "bed",
            definitionId: "single-bed",
            size: { width: 900, depth: 2000 },
            reason: "полуторная кровать не помещается с проходами",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "wardrobe-small",
            reason: "шкафу не хватает места",
        },
        {
            kind: "less",
            concern: "bed",
            definitionId: "cradle",
            reason: "детской кроватке не хватает места",
        },
        // The apartment brief gives babies this cot; it gives way where the cradle did.
        {
            kind: "less",
            concern: "bed",
            definitionId: "baby-cot",
            reason: "детской кроватке не хватает места",
        },
        {
            kind: "swap",
            concern: "bed",
            definitionId: "double-bed",
            to: "single-bed",
            reason: "двуспальная кровать не помещается даже шириной 1400 мм",
        },
    ],
    living: [
        {
            kind: "less",
            concern: "living",
            definitionId: "pet-bed",
            reason: "лежанке не хватает места",
        },
        {
            kind: "less",
            concern: "work",
            definitionId: "desk",
            reason: "рабочему столу не хватает места",
        },
        {
            kind: "less",
            concern: "living",
            definitionId: "armchair",
            reason: "креслу не хватает места",
        },
        {
            kind: "less",
            concern: "living",
            definitionId: "dining-square-four",
            reason: "обеденной группе не хватает места",
        },
        {
            kind: "swap",
            concern: "living",
            definitionId: "sofa-four-left",
            to: "sofa-three",
            reason: "диван на 4 места не помещается",
        },
        // «4+» in the apartment brief asks for the straight sofa; it steps down the same way.
        {
            kind: "swap",
            concern: "living",
            definitionId: "sofa-four",
            to: "sofa-three",
            reason: "диван на 4 места не помещается",
        },
        {
            kind: "swap",
            concern: "living",
            definitionId: "sofa-three",
            to: "sofa-two",
            reason: "диван на 3 места не помещается",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "bookcase",
            reason: "стеллажу не хватает места",
        },
        {
            kind: "less",
            concern: "living",
            definitionId: "coffee-table",
            reason: "журнальному столику не хватает места",
        },
    ],
    "kitchen-living": [],
    hallway: [
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-medium",
            to: "wardrobe-small",
            reason: "средний шкаф не помещается",
        },
    ],
    children: [
        {
            kind: "less",
            concern: "storage",
            definitionId: "bookcase",
            reason: "стеллажу не хватает места",
        },
        {
            kind: "size",
            concern: "bed",
            definitionId: "single-bed",
            size: { width: 1200, depth: 2000 },
            reason: "кровать 1400 мм не помещается с проходами",
        },
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-medium",
            to: "wardrobe-small",
            reason: "средний шкаф не помещается",
        },
        {
            kind: "less",
            concern: "work",
            definitionId: "desk",
            reason: "рабочему столу не хватает места",
        },
        {
            kind: "size",
            concern: "bed",
            definitionId: "single-bed",
            size: { width: 900, depth: 2000 },
            reason: "полуторная кровать не помещается с проходами",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "wardrobe-small",
            reason: "шкафу не хватает места",
        },
    ],
    // Extra wardrobes go before the main one shrinks; only the main one never goes.
    "wardrobe-room": [
        {
            kind: "less",
            concern: "storage",
            definitionId: "dresser",
            reason: "комоду не хватает места",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "wardrobe-corner",
            reason: "угловому шкафу не хватает места",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "wardrobe-small",
            reason: "шкафу не хватает места",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "wardrobe-medium",
            reason: "шкафу не хватает места",
        },
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-large",
            to: "wardrobe-medium",
            reason: "большой шкаф не помещается",
        },
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-medium",
            to: "wardrobe-small",
            reason: "средний шкаф не помещается",
        },
    ],
    office: [
        {
            kind: "less",
            concern: "living",
            definitionId: "sofa-two",
            reason: "дивану не хватает места",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "wardrobe-small",
            reason: "шкафу не хватает места",
        },
        {
            kind: "less",
            concern: "storage",
            definitionId: "bookcase",
            reason: "стеллажу не хватает места",
        },
    ],
};

/**
 * The room's moves with what the person ranked lowest first. Unranked
 * concerns sit in the middle; ties keep the default order.
 */
const orderedMoves = (
    kind: FurnishableRoomKind,
    priorities?: readonly BriefPriority[],
    own: Move[] = [],
): Move[] => {
    const moves = [...own, ...(kind === "kitchen-living" ? LADDERS.living : LADDERS[kind])];
    if (!priorities?.length) return moves;
    const rank = (concern: BriefPriority) => {
        const index = priorities.indexOf(concern);
        return index === -1 ? (priorities.length - 1) / 2 : index;
    };
    return moves
        .map((move, index) => ({ move, index }))
        .sort(
            (first, second) =>
                rank(second.move.concern) - rank(first.move.concern) || first.index - second.index,
        )
        .map(({ move }) => move);
};

const sizeLabel = (definitionId: string, size?: FurnitureSize): string => {
    const definition = getFurniture(definitionId);
    const width =
        size?.width ?? Math.max(...definition.body.rects.map((rect) => rect.x + rect.width));
    const depth =
        size?.depth ?? Math.max(...definition.body.rects.map((rect) => rect.y + rect.depth));
    return `${definition.shortLabel} ${width} × ${depth} мм`;
};

const applyMove = (pieces: SelectedPiece[], move: Move): SelectionStep | null => {
    const index = pieces.findIndex((item) => item.definitionId === move.definitionId);
    if (index === -1) return null;
    const current = pieces[index];
    // The first piece is what the room is for: it may shrink but never goes.
    if (move.kind === "less" && index === 0) return null;

    switch (move.kind) {
        case "size": {
            // A rung only ever shrinks: a 900 mm bed is not «reduced» to 1200.
            const definition = getFurniture(current.definitionId);
            const width =
                current.size?.width ??
                Math.max(...definition.body.rects.map((rect) => rect.x + rect.width));
            if (move.size.width >= width) return null;
            const next = [...pieces];
            next[index] = { ...current, size: move.size };
            return {
                pieces: next,
                changes: [
                    {
                        kind: "smaller",
                        definitionId: move.definitionId,
                        from: sizeLabel(current.definitionId, current.size),
                        to: sizeLabel(current.definitionId, move.size),
                        reason: move.reason,
                    },
                ],
            };
        }
        case "swap": {
            const next = [...pieces];
            next[index] = { definitionId: move.to, count: current.count };
            return {
                pieces: next,
                changes: [
                    {
                        kind: "smaller",
                        definitionId: move.definitionId,
                        from: getFurniture(move.definitionId).shortLabel,
                        to: getFurniture(move.to).shortLabel,
                        reason: move.reason,
                    },
                ],
            };
        }
        case "less": {
            const next =
                current.count > 1
                    ? pieces.map((item, at) =>
                          at === index ? { ...item, count: item.count - 1 } : item,
                      )
                    : pieces.filter((_, at) => at !== index);
            return {
                pieces: next,
                changes: [
                    {
                        kind: "left-out",
                        definitionId: move.definitionId,
                        count: 1,
                        reason: move.reason,
                    },
                ],
            };
        }
    }
};

/**
 * The full set first, then each move that applies, one after another. Every
 * rung keeps the changes made so far, so a result can explain itself.
 */
export const selectionLadder = (
    kind: FurnishableRoomKind,
    areaM2: number,
    brief: RoomBrief = {},
): SelectionStep[] => selectionLadderFrom(kind, fullFurnitureSet(kind, areaM2, brief));

/** The ladder from a given set, e.g. one the apartment brief chose for this room. */
export const selectionLadderFrom = (
    kind: FurnishableRoomKind,
    pieces: SelectedPiece[],
    priorities?: readonly BriefPriority[],
): SelectionStep[] => {
    const steps: SelectionStep[] = [{ pieces, changes: [] }];
    // A piece's own smaller sizes come first among what touches storage.
    const own: Move[] = pieces.flatMap((item) =>
        (item.smaller ?? []).map(
            (rung): Move => ({
                kind: "size",
                concern: "storage",
                definitionId: item.definitionId,
                size: rung.size,
                reason: rung.reason,
            }),
        ),
    );
    for (const move of orderedMoves(kind, priorities, own)) {
        // A piece left out one at a time may take several rungs, e.g. two bedside tables.
        for (;;) {
            const previous = steps[steps.length - 1];
            const next = applyMove(previous.pieces, move);
            if (!next) break;
            steps.push({ pieces: next.pieces, changes: [...previous.changes, ...next.changes] });
            if (move.kind !== "less") break;
            if (!next.pieces.some((item) => item.definitionId === move.definitionId)) break;
        }
    }
    return steps;
};

/** Solver input: the first piece is required, the rest may give way. */
export const selectionInstances = (pieces: SelectedPiece[]): FurnitureInstance[] => {
    const selection: FurnitureSelection = Object.fromEntries(
        pieces.map((item, index) => [
            item.definitionId,
            {
                count: item.count,
                required: index === 0,
                priority: index === 0 ? "required" : "preferred",
            },
        ]),
    );
    const sizes = new Map(pieces.map((item) => [item.definitionId, item.size]));
    return buildFurnitureInstances(selection).map((instance) => {
        const size = sizes.get(instance.definitionId);
        return size ? { ...instance, ...size } : instance;
    });
};

export interface FurnishResult {
    /** Furnished: some rung fits in full. Partial: even the last rung does not. */
    status: "furnished" | "partial";
    step: SelectionStep;
    /** Index of the rung used; 0 is the full set. */
    rung: number;
    variants: LayoutVariant[];
    /** The plan shown first. */
    placements: Placement[];
    /** Pieces of the last rung that found no spot, for a partial result. */
    unplaced: FurnitureInstance[];
    /** A kitchen-living room's reserved kitchen, or null when no wall can take it. */
    kitchenZone?: KitchenZone | null;
    /**
     * With {@link FurnishOptions.alternatives}: plans from the next rungs, each
     * giving up a little more, where the main piece stands elsewhere.
     */
    alternatives?: FurnishAlternative[];
}

/** A plan from a later rung: its set says what it gives up beyond the result's own. */
export interface FurnishAlternative {
    step: SelectionStep;
    rung: number;
    variant: LayoutVariant;
}

/** Later rungs searched for alternatives, so a crowded room stays fast. */
const ALTERNATIVE_RUNGS = 4;

/** The kitchen of a kitchen-living room: a run of units and the space to work at it. */
export interface KitchenZone {
    segmentId: string;
    wall: Wall;
    /** The units: 600 mm deep along the wall. */
    run: Rect;
    /** Kept clear in front of the units. */
    passage: Rect;
}

export const KITCHEN_RUN_DEPTH_MM = 600;
export const KITCHEN_PASSAGE_DEPTH_MM = 1200;
export const KITCHEN_RUN_MIN_MM = 1800;
export const KITCHEN_RUN_MAX_MM = 3000;
/**
 * Kitchen walls tried with the full set. Chosen on the benchmark: six let all
 * 49 kitchen-living rooms keep the full set, four leave one to give way.
 */
const KITCHEN_ZONE_TRIALS = 6;

const rectArea = (rect: Rect) => rect.width * rect.depth;

/**
 * Where a straight kitchen run can stand: along a wall, clear of doors,
 * windows, radiators and partitions, with its working space inside the room.
 * Corners come first, then walls without a window.
 */
export const kitchenZoneCandidates = (room: Room): KitchenZone[] => {
    const obstacles = [
        ...room.doors.flatMap((door) => getDoorFurnitureObstacles(door, room)),
        ...room.windows.map((window) => getWindowCurtainObstacle(window, room)),
        ...(room.radiators ?? []).flatMap((radiator) => [
            getRadiatorBody(radiator, room),
            getRadiatorServiceObstacle(radiator, room),
        ]),
        ...getPartitionObstacleRects(room),
        ...(room.fixedFurniture?.bodies ?? []),
    ];
    const zones: { zone: KitchenZone; corner: boolean; length: number }[] = [];
    for (const segment of getRoomBoundarySegments(room)) {
        if (segment.length < KITCHEN_RUN_MIN_MM) continue;
        const length = Math.min(KITCHEN_RUN_MAX_MM, segment.length);
        const offsets = Array.from(
            new Set([
                0,
                segment.length - length,
                ...[1, 2, 3].map(
                    (part) => Math.round(((segment.length - length) * part) / 4 / 50) * 50,
                ),
            ]),
        );
        for (const offset of offsets) {
            const run = getSegmentSpanRect(segment, offset, length, 0, KITCHEN_RUN_DEPTH_MM);
            const passage = getSegmentSpanRect(
                segment,
                offset,
                length,
                KITCHEN_RUN_DEPTH_MM,
                KITCHEN_PASSAGE_DEPTH_MM,
            );
            if (!rectInsideRoomGeometry(run, room) || !rectInsideRoomGeometry(passage, room))
                continue;
            if (
                obstacles.some(
                    (obstacle) =>
                        rectsIntersect(obstacle, run) || rectsIntersect(obstacle, passage),
                )
            )
                continue;
            zones.push({
                zone: { segmentId: segment.id, wall: segment.wall, run, passage },
                corner: offset === 0 || offset === segment.length - length,
                length: segment.length,
            });
        }
    }
    // Corners keep the rest of the room in one piece; a short wall leaves the
    // long ones for the sofa and the TV.
    return zones
        .sort(
            (first, second) =>
                Number(second.corner) - Number(first.corner) || first.length - second.length,
        )
        .map(({ zone }) => zone);
};

/** The room with its kitchen held in place: the living part is furnished around it. */
export const withKitchenZone = (room: Room, zone: KitchenZone): Room => ({
    ...room,
    fixedFurniture: {
        bodies: [...(room.fixedFurniture?.bodies ?? []), zone.run],
        passages: [...(room.fixedFurniture?.passages ?? []), zone.passage],
    },
});

const preferencesFor = (
    kind: FurnishableRoomKind,
    options: FurnishOptions = {},
): LayoutPreferences => ({
    ...(kind === "living" || kind === "kitchen-living"
        ? { tvTargetCategory: "living" as const }
        : {}),
    ...(options.allowNarrowPassage ? { allowNarrowPassage: true } : {}),
    ...(options.shakeSeed !== undefined ? { shakeSeed: options.shakeSeed } : {}),
    ...options.preferences,
});

/** A set chosen elsewhere, e.g. by the apartment brief, and the person's ranking. */
export interface FurnishOptions {
    pieces?: SelectedPiece[];
    priorities?: readonly BriefPriority[];
    /**
     * Plans already shown for this room, in the room's own frame: the search
     * looks past them, so «Сгенерировать ещё» brings something new.
     */
    excludedLayouts?: Placement[][];
    /**
     * Only this rung of the ladder, e.g. the one the shown plans came from: a
     * new plan of the same set, never a poorer set passed off as a new one.
     * When nothing new fits, the result has no variants and no fallback plan.
     */
    rung?: number;
    /**
     * Fewer than three plans on the rung that fits: look a few rungs further
     * for plans with the main piece elsewhere, so a crowded room still offers
     * a choice, each plan saying what more it gives up.
     */
    alternatives?: boolean;
    /**
     * The main piece already stands here, pinned by the person, in the room's
     * own frame: every plan is built around it, and it is never made smaller
     * or swapped. Plans include it at this spot.
     */
    mainAt?: Placement;
    /**
     * «Встряхнуть»: a deterministic seed that varies which catalogue pieces and
     * sizes the set takes, adds a few optional pieces and reorders the search,
     * so each seed gives another plan. The same seed gives the same plan.
     * When the shaken set does not fit in full, the room is furnished as without it.
     */
    shakeSeed?: number;
    /** Let the passage from the door narrow to 600 mm when 700 mm leaves no plan. */
    allowNarrowPassage?: boolean;
    /**
     * Layout preferences laid over the room kind's own, e.g. from the planner's
     * «проходы 600 мм» checkbox. Its `shakeSeed` also shakes the set, as {@link shakeSeed} does.
     */
    preferences?: Partial<LayoutPreferences>;
}

/**
 * Picks the set for an empty room and lays it out: the first rung that fits in
 * full wins. A rung whose main piece cannot stand alone is skipped without a
 * full search, so hopeless rungs cost milliseconds. A kitchen-living room first
 * reserves its kitchen, trying a few walls and keeping the one that leaves the
 * living part best furnished.
 */
export const furnishRoom = (
    room: Room,
    kind: FurnishableRoomKind,
    brief: RoomBrief = {},
    options: FurnishOptions = {},
): FurnishResult => {
    const seed = options.shakeSeed ?? options.preferences?.shakeSeed;
    // A pinned main piece or more plans of a shown rung keep the set as it was.
    if (seed === undefined || options.rung !== undefined || options.mainAt)
        return furnishRoomOnce(room, kind, brief, options);
    const base = options.pieces ?? fullFurnitureSet(kind, getRoomArea(room) / 1_000_000, brief);
    const shaken = shakeSelection(kind, base, seed);
    const tries = [
        [...shaken.pieces, ...shaken.extras.map((id) => piece(id))],
        ...(shaken.extras.length ? [shaken.pieces] : []),
    ];
    for (const pieces of tries) {
        const result = furnishRoomOnce(room, kind, brief, { ...options, pieces }, 0);
        if (result.status === "furnished") return result;
    }
    return furnishRoomOnce(room, kind, brief, options);
};

/** The seed a room gets from the apartment's: each room shakes its own way. */
export const roomShakeSeed = (seed: number, signature: string): number =>
    Math.floor(seededUnit(seed, signature) * 2 ** 31);

const furnishRoomOnce = (
    room: Room,
    kind: FurnishableRoomKind,
    brief: RoomBrief,
    options: FurnishOptions,
    /** Only the first rungs, up to this one, with no partial fallback. */
    lastRung?: number,
): FurnishResult => {
    if (kind !== "kitchen-living")
        return furnishWithin(room, kind, getRoomArea(room), brief, options, lastRung);

    const zones = kitchenZoneCandidates(room).slice(0, KITCHEN_ZONE_TRIALS);
    if (zones.length === 0)
        return {
            ...furnishWithin(room, kind, getRoomArea(room), brief, options, lastRung),
            kitchenZone: null,
        };
    const furnishAround = (zone: KitchenZone, lastRung?: number): FurnishResult => ({
        ...furnishWithin(
            withKitchenZone(room, zone),
            kind,
            getRoomArea(room) - rectArea(zone.run) - rectArea(zone.passage),
            brief,
            options,
            lastRung,
        ),
        kitchenZone: zone,
    });
    // More plans of a set that already fits: any kitchen wall may give them.
    if (options.rung !== undefined) {
        let last = furnishAround(zones[0]);
        for (const zone of zones.slice(1)) {
            if (last.status === "furnished" || last.alternatives?.length) break;
            last = furnishAround(zone);
        }
        return last;
    }
    // Each wall gets one try with the full set; only if none holds it does the
    // first wall walk the whole ladder. Walking it on every wall is what is slow.
    let first: FurnishResult | undefined;
    for (const zone of zones) {
        const full = furnishAround(zone, 0);
        if (full.status === "furnished") return full;
        first ??= full;
    }
    // A trial of the full set only: the first wall says what found no room.
    if (lastRung === 0 && first) return first;
    return furnishAround(zones[0], lastRung);
};

const furnishWithin = (
    room: Room,
    kind: FurnishableRoomKind,
    areaMm2: number,
    brief: RoomBrief,
    options: FurnishOptions,
    /** Stop after this rung, without the partial fallback. */
    lastRung?: number,
): FurnishResult => {
    const { mainAt } = options;
    // A pinned main piece keeps its size and its kind: rungs that would change it are not offered.
    const fullLadder = selectionLadderFrom(
        kind,
        options.pieces ?? fullFurnitureSet(kind, areaMm2 / 1_000_000, brief),
        options.priorities,
    ).filter(
        (step) =>
            !mainAt ||
            (step.pieces[0]?.definitionId === mainAt.definitionId &&
                !step.changes.some((change) => change.definitionId === mainAt.definitionId)),
    );
    if (!fullLadder.length)
        return {
            status: "partial",
            step: { pieces: [], changes: [] },
            rung: 0,
            variants: [],
            placements: [],
            unplaced: [],
        };
    const ladder = lastRung === undefined ? fullLadder : fullLadder.slice(0, lastRung + 1);
    const preferences = preferencesFor(kind, options);
    const mainFits = new Map<string, boolean>();
    const exactRung =
        options.rung === undefined
            ? undefined
            : Math.max(0, Math.min(options.rung, fullLadder.length - 1));
    const firstRung = exactRung ?? 0;
    const endRung =
        exactRung === undefined ? ladder.length : Math.min(ladder.length, exactRung + 1);
    const mainCanStand = (instances: FurnitureInstance[]) => {
        const main = instances.find((instance) => instance.priority === "required");
        // A pinned main piece already stands: the person put it there.
        if (!main || mainAt) return true;
        const key = `${main.definitionId}:${main.width ?? ""}x${main.depth ?? ""}`;
        if (!mainFits.has(key)) {
            mainFits.set(key, solveRoom(room, [main], preferences).status === "success");
        }
        return mainFits.get(key) === true;
    };
    // Where the main piece stands is what tells one plan from another for the person.
    const mainSpot = (placements: Placement[], definitionId: string) => {
        const main = placements.find((placement) => placement.definitionId === definitionId);
        return main ? getLayoutStructureSignature(room, [main]) : "";
    };
    // Two plans of different rungs compared on the pieces both hold.
    const differsOnCommon = (first: Placement[], second: Placement[]) => {
        const common = (layout: Placement[], other: Placement[]) =>
            layout.filter((item) =>
                other.some((piece) => piece.definitionId === item.definitionId),
            );
        return (
            getLayoutStructureSignature(room, common(first, second)) !==
            getLayoutStructureSignature(room, common(second, first))
        );
    };
    const alternativesAfter = (from: number, have: Placement[][]): FurnishAlternative[] => {
        if (!options.alternatives || lastRung !== undefined) return [];
        const mainId = fullLadder[from].pieces[0]?.definitionId ?? "";
        const excluded = [...(options.excludedLayouts ?? []), ...have];
        const spots = new Set(excluded.map((layout) => mainSpot(layout, mainId)));
        const found: FurnishAlternative[] = [];
        // New in structure but with the main piece where it stood: used only
        // when no plan moves the main piece, the room then still offers a choice.
        const spare: FurnishAlternative[] = [];
        const end = Math.min(fullLadder.length, from + 1 + ALTERNATIVE_RUNGS);
        for (let rung = from + 1; rung < end && have.length + found.length < 3; rung += 1) {
            const step = fullLadder[rung];
            const instances = selectionInstances(step.pieces);
            if (!mainCanStand(instances)) continue;
            const { result } = solveFromMainPieceWithArmchairs(
                room,
                instances,
                preferences,
                3,
                excluded,
                mainAt,
            );
            if (result.status !== "success") continue;
            for (const variant of result.variants) {
                const spot = mainSpot(variant.placements, step.pieces[0]?.definitionId ?? "");
                if (spots.has(spot)) {
                    // A plan that only lacks a piece of one shown is no choice at all.
                    const kept = [...excluded, ...spare.map((item) => item.variant.placements)];
                    if (kept.every((layout) => differsOnCommon(layout, variant.placements)))
                        spare.push({ step, rung, variant });
                    continue;
                }
                spots.add(spot);
                excluded.push(variant.placements);
                found.push({ step, rung, variant });
                if (have.length + found.length >= 3) break;
            }
        }
        return [...found, ...spare].slice(0, Math.max(0, 3 - have.length));
    };
    const withAlternatives = (result: FurnishResult): FurnishResult => {
        if (result.variants.length >= 3) return result;
        const alternatives = alternativesAfter(
            result.rung,
            result.variants.map((variant) => variant.placements),
        );
        return alternatives.length ? { ...result, alternatives } : result;
    };

    for (let rung = firstRung; rung < endRung; rung += 1) {
        const step = ladder[rung];
        const instances = selectionInstances(step.pieces);
        if (!mainCanStand(instances)) continue;
        const { result, withoutArmchairs } = solveFromMainPieceWithArmchairs(
            room,
            instances,
            preferences,
            3,
            options.excludedLayouts,
            mainAt,
        );
        if (result.status === "success") {
            return withAlternatives({
                status: "furnished",
                step,
                rung,
                variants: result.variants,
                placements: result.variants[0].placements,
                unplaced: [],
            });
        }
        // No room for the armchairs at the coffee table: the plan goes without them, said so.
        if (withoutArmchairs?.status === "success") {
            const armchairs = instances.filter((instance) => instance.definitionId === "armchair");
            return withAlternatives({
                status: "furnished",
                step: {
                    pieces: step.pieces.filter((item) => item.definitionId !== "armchair"),
                    changes: [
                        ...step.changes,
                        {
                            kind: "left-out",
                            definitionId: "armchair",
                            count: armchairs.length,
                            reason: "креслу не хватает места у журнального столика",
                        },
                    ],
                },
                rung,
                variants: withoutArmchairs.variants,
                placements: withoutArmchairs.variants[0].placements,
                unplaced: [],
            });
        }
    }

    // Nothing fits in full: show what the most modest rung can place, and name the rest.
    const rung = exactRung ?? ladder.length - 1;
    const step = fullLadder[rung];
    const instances = selectionInstances(step.pieces);
    // A trial of a few rungs only, or of one rung for more plans: the caller decides.
    // The partial fallback knows nothing of a pinned main piece and would add a second one.
    if (lastRung !== undefined || exactRung !== undefined || mainAt) {
        const alternatives = exactRung === undefined ? [] : alternativesAfter(exactRung, []);
        return {
            status: "partial",
            step,
            rung,
            variants: [],
            placements: [],
            unplaced: instances,
            ...(alternatives.length ? { alternatives } : {}),
        };
    }
    const fallback = solveWithPreferredPlacementFallback(room, instances, preferences);
    const placements = fallback.result.placements;
    return {
        status: "partial",
        step,
        rung,
        variants: [],
        placements,
        // The fallback names nothing when it places nothing: every piece is then left.
        unplaced: instances.filter(
            (instance) =>
                !placements.some((placement) => placement.instanceId === instance.instanceId),
        ),
    };
};
