import {
    KITCHEN_RUN_MIN_MM,
    kitchenZoneCandidates,
    withKitchenZone,
    type KitchenZone,
} from "./kitchen-zone";
export {
    kitchenZoneCandidates,
    withKitchenZone,
    KITCHEN_RUN_MIN_MM,
    KITCHEN_RUN_MAX_MM,
    KITCHEN_RUN_DEPTH_MM,
    KITCHEN_PASSAGE_DEPTH_MM,
    type KitchenZone,
} from "./kitchen-zone";
import { closeGapsBehind, searchFullSet } from "./full-set-search";
import { buildFurnitureInstances, getFurniture } from "./catalog";
import {
    breaksSearchRules,
    connectedPassageWidth,
    hasFurnishingAccess,
    getBounds,
    validateLayout,
} from "./geometry";
import {
    areLayoutsNoticeablyDifferent,
    areLayoutsStructurallyDifferent,
    getLayoutStructureSignature,
} from "./layout-identity";
import { getRoomArea } from "./room-geometry";
import {
    fullSetVariant,
    solveDiningCompositions,
    solveFromMainPieceWithArmchairs,
    solveRoom,
    solveRoomVariants,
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
} from "./types";

/**
 * Bump when the rules below change: a saved choice can then say which rules
 * made it. The first draft is ours; the designer edits it.
 */
export const FURNITURE_RULES_VERSION = 9;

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
    /** Added by the rules, not asked for in the brief: goes before a table that was. */
    unasked?: true;
}

export type SelectionChange =
    | { kind: "smaller"; definitionId: string; from: string; to: string; reason: string }
    | { kind: "left-out"; definitionId: string; count: number; reason: string };

/** One rung of the ladder: a set, and how it differs from the full one. */
export interface SelectionStep {
    pieces: SelectedPiece[];
    changes: SelectionChange[];
    /** Tried only so that a table asked for stays: not one of the ladder's own rungs. */
    forTables?: true;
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
                ...(kind === "kitchen-living" ? [piece("dining-rect-four")] : []),
                piece("coffee-table"),
                ...(tv ? [piece("tv"), piece("tv-console")] : []),
                piece("bookcase"),
                ...(areaM2 >= 20 ? [piece("armchair")] : []),
                ...(kind === "living" && areaM2 >= 26 ? [piece("dining-square-four")] : []),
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
    | { kind: "size"; definitionId: string; size: FurnitureSize; to?: string }
    | { kind: "swap"; definitionId: string; to: string }
    | { kind: "less"; definitionId: string }
);

/**
 * The order in which a room gives way when the person ranked nothing: what
 * people miss least goes first. The main piece is never left out.
 */
const LADDERS: Record<FurnishableRoomKind, (Move | "wardrobe-sizes")[]> = {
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
        "wardrobe-sizes",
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
    hallway: ["wardrobe-sizes"],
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
        "wardrobe-sizes",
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
        "wardrobe-sizes",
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
const orderedMoves = (moves: Move[], priorities?: readonly BriefPriority[]): Move[] => {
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

const catalogueSize = (definitionId: string): FurnitureSize => {
    const { width, depth } = getBounds(getFurniture(definitionId).body.rects);
    return { width, depth };
};

const sizeLabel = (definitionId: string, size = catalogueSize(definitionId)): string =>
    `${getFurniture(definitionId).shortLabel} ${size.width} × ${size.depth} мм`;

const wardrobeSizes = ["wardrobe-large", "wardrobe-medium", "wardrobe-small"].flatMap(
    (definitionId) =>
        (getFurniture(definitionId).sizes ?? [catalogueSize(definitionId)]).map((size) => ({
            definitionId,
            size,
        })),
);

// Include the brief's made-to-measure lengths between catalogue sizes. At equal width
// a shallower cabinet can still free the passage, so try it before losing more storage.
const wardrobeSizeMoves = (item: SelectedPiece): Move[] => {
    const requested = item.size ?? catalogueSize(item.definitionId);
    const options = [
        ...(item.smaller ?? []).map(({ size, reason }) => ({
            size,
            reason,
            definitionId: wardrobeSizes.find(
                (preset) => preset.size.width === size.width && preset.size.depth === size.depth,
            )?.definitionId,
        })),
        ...wardrobeSizes.map((preset) => ({
            ...preset,
            reason: "для большего шкафа не хватает места",
        })),
    ].sort((a, b) => b.size.width - a.size.width || b.size.depth - a.size.depth);
    const moves: Move[] = [];
    let previous = requested;
    let definitionId = item.definitionId;
    for (const { size, reason, definitionId: target } of options) {
        if (size.width > previous.width || size.depth > requested.depth) continue;
        if (size.width === previous.width && size.depth >= previous.depth) continue;
        const to = target ?? definitionId;
        moves.push({ kind: "size", concern: "storage", definitionId, to, size, reason });
        previous = size;
        definitionId = to;
    }
    return moves;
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
            const { width, depth } = current.size ?? catalogueSize(current.definitionId);
            if (move.size.width > width || (move.size.width === width && move.size.depth >= depth))
                return null;
            const next = [...pieces];
            const to = move.to ?? current.definitionId;
            next[index] = { ...current, definitionId: to, size: move.size };
            return {
                pieces: next,
                changes: [
                    {
                        kind: "smaller",
                        definitionId: move.definitionId,
                        from: sizeLabel(current.definitionId, current.size),
                        to: sizeLabel(to, move.size),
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
    const dining = pieces.find((item) => item.definitionId === "dining-rect-four");
    if (kind === "kitchen-living" && dining) {
        // Try every concession with the dining area first. If it cannot fit,
        // retry the original living furniture, including the coffee table.
        const withDining = buildSelectionLadder(kind, pieces, priorities);
        const withoutDining = buildSelectionLadder(
            kind,
            pieces.filter((item) => item !== dining),
            priorities,
        );
        const omission: SelectionChange = {
            kind: "left-out",
            definitionId: dining.definitionId,
            count: dining.count,
            reason: "обеденной группе не хватает места",
        };
        return [
            ...withDining,
            ...withoutDining.map((step) => ({
                ...step,
                changes: [omission, ...step.changes],
            })),
        ];
    }
    return withTablesKept(kind, pieces, priorities);
};

/** The tables a person asks for in the brief; a bedroom holds them only then. */
const ASKED_TABLES = new Set(["desk", "dressing-table"]);
const isAskedTable = ({ definitionId }: { definitionId: string }) => ASKED_TABLES.has(definitionId);
const isSofa = ({ definitionId }: { definitionId: string }) => definitionId.startsWith("sofa-");
const askedTables = (step: SelectionStep) => step.pieces.filter(isAskedTable).length;
/** A wardrobe gives way for a table down to this width: a narrower one holds too little. */
const WARDROBE_BESIDE_TABLES_MM = 900;

/**
 * Before a table asked for goes, the same set is tried with less of the rest:
 * no dresser, no sofa nobody asked for, then smaller wardrobes. When that does
 * not help, the table goes and the ladder resumes with the rest in full, so
 * nobody ends up with small wardrobes and no table either. A studio's sofa the
 * person did ask for goes after the tables; once it has gone, they are tried
 * again. A person's own ranking is followed as it is.
 */
const withTablesKept = (
    kind: FurnishableRoomKind,
    pieces: SelectedPiece[],
    priorities?: readonly BriefPriority[],
    /** The main piece the person pinned: distinct cabinet models, and nothing changes that piece. */
    pinnedId?: string,
): SelectionStep[] => {
    const ladderKeeping = (kept: ReadonlySet<string>) =>
        buildSelectionLadder(kind, pieces, priorities, Boolean(pinnedId), kept);
    const pinned = pinnedId ? [pinnedId] : [];
    const ladder = ladderKeeping(new Set(pinned));
    if (kind !== "bedroom" || priorities?.length || !pieces.some(isAskedTable)) return ladder;
    const all = askedTables(ladder[0]);
    const firstLoss = ladder.findIndex((step) => askedTables(step) < all);
    const without = ladder.findIndex((step) => askedTables(step) === 0);
    if (without === -1) return ladder;
    const kept = [...ladder.slice(0, firstLoss - 1), ...keepingTables(ladder[firstLoss - 1])];
    const sofaGone = ladder.findIndex((step) => !step.pieces.some(isSofa));
    const again = pieces.some((item) => isSofa(item) && !item.unasked)
        ? ladderKeeping(new Set([...pinned, ...Array.from(ASKED_TABLES)])).find(
              (step) => !step.pieces.some(isSofa),
          )
        : undefined;
    if (!again) return [...kept, ...ladder.slice(without)];
    return [
        ...kept,
        ...ladder.slice(without, sofaGone),
        ...keepingTables(again).map((step): SelectionStep => ({ ...step, forTables: true })),
        ...ladder.slice(sofaGone),
    ];
};

const isBedroomMove = (rule: Move | "wardrobe-sizes"): rule is Move => rule !== "wardrobe-sizes";

/** The set with its tables, then with one fewer: each with less and less of the rest beside it. */
const keepingTables = (from: SelectionStep): SelectionStep[] => {
    const steps = [from, ...withLessBesideTables(from)];
    let current = from;
    for (const move of LADDERS.bedroom.filter(isBedroomMove).filter(isAskedTable)) {
        const next = applyMove(current.pieces, move);
        if (!next) continue;
        current = { pieces: next.pieces, changes: [...current.changes, ...next.changes] };
        if (current.pieces.some(isAskedTable))
            steps.push(current, ...withLessBesideTables(current));
    }
    return steps;
};

const withLessBesideTables = (from: SelectionStep): SelectionStep[] => {
    const unaskedSofa = from.pieces.some((item) => isSofa(item) && item.unasked);
    const moves: Move[] = [
        ...LADDERS.bedroom
            .filter(isBedroomMove)
            .filter(
                (move) =>
                    move.definitionId === "dresser" || (unaskedSofa && move.concern === "living"),
            ),
        ...from.pieces
            .filter((item) => item.definitionId.startsWith("wardrobe-"))
            .flatMap(wardrobeSizeMoves)
            .filter((move) => move.kind === "size" && move.size.width >= WARDROBE_BESIDE_TABLES_MM),
    ];
    const steps: SelectionStep[] = [];
    let current = from;
    for (const move of moves) {
        const next = applyMove(current.pieces, move);
        if (!next) continue;
        current = {
            pieces: next.pieces,
            changes: [...current.changes, ...next.changes],
            forTables: true,
        };
        steps.push(current);
    }
    return steps;
};

const buildSelectionLadder = (
    kind: FurnishableRoomKind,
    pieces: SelectedPiece[],
    priorities?: readonly BriefPriority[],
    forVariants = false,
    /** Pieces no rung may change. */
    kept: ReadonlySet<string> = new Set(),
): SelectionStep[] => {
    const steps: SelectionStep[] = [{ pieces, changes: [] }];
    // A piece's own smaller sizes come first among what touches storage.
    const rules = kind === "kitchen-living" ? LADDERS.living : LADDERS[kind];
    const isWardrobe = (item: SelectedPiece) => item.definitionId.startsWith("wardrobe-");
    const own = pieces.flatMap((item) =>
        !forVariants && isWardrobe(item) && item.smaller?.length
            ? wardrobeSizeMoves(item)
            : (item.smaller ?? []).map(
                  (rung): Move => ({
                      kind: "size",
                      concern: "storage",
                      definitionId: item.definitionId,
                      size: rung.size,
                      reason: rung.reason,
                  }),
              ),
    );
    // Variants compare distinct cabinet models. Between-model widths remain available in the full-set search.
    const variantCabinets: Move[] = [
        ...(kind === "bedroom"
            ? [
                  {
                      kind: "swap" as const,
                      concern: "storage" as const,
                      definitionId: "wardrobe-large",
                      to: "wardrobe-medium",
                      reason: "большой шкаф не помещается",
                  },
              ]
            : []),
        {
            kind: "swap",
            concern: "storage",
            definitionId: "wardrobe-medium",
            to: "wardrobe-small",
            reason: "средний шкаф не помещается",
        },
    ];
    const moves = rules.flatMap((rule) =>
        rule === "wardrobe-sizes"
            ? forVariants
                ? variantCabinets
                : pieces
                      .filter((item) => isWardrobe(item) && !item.smaller?.length)
                      .flatMap(wardrobeSizeMoves)
            : [rule],
    );
    for (const move of orderedMoves([...own, ...moves], priorities)) {
        if (kept.has(move.definitionId)) continue;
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
    /** Optional full set; the original run stays selected until the user chooses. */
    shorterKitchen?: { kitchenZone: KitchenZone; placements: Placement[] };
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

/** Plans one search may bring, one for each spot of the main piece: some have no way through, and three are shown. */
const CANDIDATE_PLANS = 16;
/** Later rungs searched for alternatives, so a crowded room stays fast. */
const ALTERNATIVE_RUNGS = 4;
/** Sizes above the smallest that the wider search tries when the largest does not fit. */
const WIDER_SIZES = 2;
/** Steps those searches share each time a table would go. */
const WIDER_NODES = 32_000;
/**
 * Steps after which later rungs that only keep a table are no longer searched for
 * alternatives: each may take 32 000, and a room with two tables has eight of them.
 */
const TABLE_RUNG_NODES = 64_000;

/** How near the room's own step a bare room has to be to stand beside its plan as a choice. */
const BARE_RUNGS = 3;
const BARE_WITHOUT = [
    (id: string) => id.startsWith("wardrobe-"),
    (id: string) => id === "baby-cot" || id === "cradle",
    (id: string) => id === "double-bed",
];
/** Without the last wardrobe, the cot or the bed for two that `own` holds. */
const isBarer = (step: SelectionStep, own: SelectionStep) =>
    BARE_WITHOUT.some(
        (matches) =>
            own.pieces.some((item) => matches(item.definitionId)) &&
            !step.pieces.some((item) => matches(item.definitionId)),
    );

/** Floor under a step's pieces, the tables asked for aside: how much of the rest it holds. */
const restArea = (step: SelectionStep) =>
    step.pieces
        .filter((item) => !isAskedTable(item))
        .reduce((sum, item) => {
            const { width, depth } = item.size ?? catalogueSize(item.definitionId);
            return sum + item.count * width * depth;
        }, 0);

const KITCHEN_ZONE_TRIALS = 6;
const rectArea = (rect: Rect) => rect.width * rect.depth;
export const livingAreaAfterKitchen = (room: Room, zone = kitchenZoneCandidates(room)[0]) =>
    getRoomArea(room) - (zone ? rectArea(zone.run) + rectArea(zone.passage) : 0);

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
const furnishWithOriginalRun = (
    room: Room,
    kind: FurnishableRoomKind,
    brief: RoomBrief = {},
    options: FurnishOptions = {},
): FurnishResult => {
    const zones = kind === "kitchen-living" ? kitchenZoneCandidates(room) : [];
    const original = zones[0];
    const area = original ? livingAreaAfterKitchen(room, original) : getRoomArea(room);
    const pieces = options.pieces ?? fullFurnitureSet(kind, area / 1_000_000, brief);
    const initialOptions = { ...options, pieces };
    const furnishings = (zone?: KitchenZone, lastRung?: number): FurnishResult => {
        const actual = zone ? withKitchenZone(room, zone) : room;
        const result = furnishWithin(actual, kind, area, brief, initialOptions, lastRung);
        return kind === "kitchen-living" ? { ...result, kitchenZone: zone ?? null } : result;
    };
    const full = (result: FurnishResult) =>
        result.status === "furnished" && !result.step.changes.length;
    // Keep one initial furniture list and one run length while trying other kitchen walls.
    const runLength = original ? Math.max(original.run.width, original.run.depth) : undefined;
    for (const zone of zones.slice(0, KITCHEN_ZONE_TRIALS)) {
        if (Math.max(zone.run.width, zone.run.depth) !== runLength) continue;
        const result = furnishings(zone, 0);
        if (full(result)) return result;
    }
    const baseline = original ? undefined : furnishings();
    if (baseline && full(baseline)) return baseline;
    const instances = selectionInstances(pieces);
    const preferences = preferencesFor(kind, options);
    const found = searchFullSet(
        room,
        instances,
        preferences,
        original ? kitchenZoneCandidates(room, runLength) : [],
    );
    if (!found) return baseline ?? furnishings(original);
    const actual = found.kitchen ? withKitchenZone(room, found.kitchen) : room;
    return {
        status: "furnished",
        rung: 0,
        step: { pieces, changes: [] },
        unplaced: [],
        placements: found.placements,
        variants: [fullSetVariant(actual, found.placements, found.exploredNodes)],
        ...(kind === "kitchen-living" ? { kitchenZone: found.kitchen ?? null } : {}),
    };
};

/** Keep the original layout as the default. Shortening is a separate, reversible choice. */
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

/**
 * One set, as given: the original kitchen run first, then a shorter one. A
 * constrained request, or a trial of the full set only, goes straight to the
 * ladder.
 */
const furnishRoomOnce = (
    room: Room,
    kind: FurnishableRoomKind,
    brief: RoomBrief,
    options: FurnishOptions,
    /** Only the first rungs, up to this one, with no partial fallback. */
    lastRung?: number,
): FurnishResult => {
    if (
        lastRung !== undefined ||
        options.alternatives ||
        options.rung !== undefined ||
        options.mainAt ||
        options.excludedLayouts?.length
    )
        return furnishConstrained(room, kind, brief, options, lastRung);
    const kept = furnishWithOriginalRun(room, kind, brief, options);
    const original = kept.kitchenZone;
    if (!original || !kept.placements.length) return kept;
    const full = kept.status === "furnished" && !kept.step.changes.length;
    const initial =
        options.pieces ??
        fullFurnitureSet(kind, livingAreaAfterKitchen(room, original) / 1_000_000, brief);
    const instances = selectionInstances(initial);
    const preferences = preferencesFor(kind, options);
    for (
        let length = Math.max(original.run.width, original.run.depth);
        length > KITCHEN_RUN_MIN_MM;

    ) {
        length = Math.max(KITCHEN_RUN_MIN_MM, length - 200);
        const zones = kitchenZoneCandidates(room, length);
        if (full) {
            // Keep an already complete layout in place and trim the units along the same wall.
            for (const zone of zones) {
                if (
                    zone.segmentId !== original.segmentId ||
                    zone.run.x < original.run.x ||
                    zone.run.y < original.run.y ||
                    zone.run.x + zone.run.width > original.run.x + original.run.width ||
                    zone.run.y + zone.run.depth > original.run.y + original.run.depth
                )
                    continue;
                const actual = withKitchenZone(room, zone);
                if (
                    validateLayout(actual, kept.placements, preferences).valid &&
                    hasFurnishingAccess(actual, kept.placements, connectedPassageWidth(preferences))
                )
                    return {
                        ...kept,
                        shorterKitchen: { kitchenZone: zone, placements: kept.placements },
                    };
            }
        } else if (zones.length) {
            for (const sampling of ["standard", "alternate", "fine"] as const) {
                const alternative = searchFullSet(room, instances, preferences, zones, sampling);
                if (alternative?.kitchen)
                    return {
                        ...kept,
                        shorterKitchen: {
                            kitchenZone: alternative.kitchen,
                            placements: alternative.placements,
                        },
                    };
            }
        }
    }
    return kept;
};

/**
 * A way from the door to every piece, 700 mm wide or as narrow as allowed. A plan may
 * have the first and not the second: a corner only a 600 mm way enters counts there too.
 */
const hasWayIn = (room: Room, placements: Placement[], preferences: LayoutPreferences): boolean =>
    hasFurnishingAccess(room, placements) ||
    (preferences.allowNarrowPassage === true &&
        hasFurnishingAccess(room, placements, connectedPassageWidth(preferences)));

/** Whether a plan leaves 700 mm passages, though 600 mm ones are allowed. */
const keepsWidePassage = (
    room: Room,
    placements: Placement[],
    preferences: LayoutPreferences,
): boolean =>
    !preferences.allowNarrowPassage ||
    (hasFurnishingAccess(room, placements) &&
        validateLayout(room, placements, { ...preferences, allowNarrowPassage: false }).valid);

const furnishConstrained = (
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
    const furnishAround = (
        zone: KitchenZone,
        lastRung?: number,
        given: FurnishOptions = options,
    ): FurnishResult => ({
        ...furnishWithin(
            withKitchenZone(room, zone),
            kind,
            getRoomArea(room) - rectArea(zone.run) - rectArea(zone.passage),
            brief,
            given,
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
    const preferences = preferencesFor(kind, options);
    let first: FurnishResult | undefined;
    for (const [at, zone] of Array.from(zones.entries())) {
        const full = furnishAround(zone, 0);
        if (full.status === "furnished") {
            const around = withKitchenZone(room, zone);
            if (keepsWidePassage(around, full.placements, preferences)) return full;
            // A 600 mm passage is for a set no wall holds with 700 mm: this wall and the rest say.
            const wide = {
                ...options,
                allowNarrowPassage: false,
                preferences: { ...options.preferences, allowNarrowPassage: false },
            };
            for (const other of zones.slice(at)) {
                const result = furnishAround(other, 0, wide);
                // Nor may a wide passage cost a piece, e.g. the armchairs, that the narrow one keeps.
                if (
                    result.status !== "furnished" ||
                    result.step.changes.length > full.step.changes.length
                )
                    continue;
                if (other !== zone) return result;
                // The same wall: its 600 mm plans are still a choice, after these.
                const more = full.variants.filter(({ placements }) =>
                    result.variants.every(
                        (variant) =>
                            areLayoutsNoticeablyDifferent(variant.placements, placements) &&
                            areLayoutsStructurallyDifferent(around, variant.placements, placements),
                    ),
                );
                return { ...result, variants: [...result.variants, ...more].slice(0, 3) };
            }
            return full;
        }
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
    // More plans of a shown rung, and alternatives beside a plain result, walk
    // the same ladder as the plain call: rung n must be the set already on
    // screen. Only a pinned main piece compares distinct cabinet models.
    const variantSearch = Boolean(mainAt);
    // A pinned main piece keeps its size and its kind: rungs that would change it are not offered.
    const pieces = options.pieces ?? fullFurnitureSet(kind, areaMm2 / 1_000_000, brief);
    const fullLadder = mainAt
        ? pieces[0]?.definitionId === mainAt.definitionId
            ? withTablesKept(kind, pieces, options.priorities, mainAt.definitionId)
            : []
        : selectionLadderFrom(kind, pieces, options.priorities);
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
            // Whether it can, not where it stands best: the first spot found is enough.
            const alone = solveRoom(room, [main], preferences, { maxNodesAfterSolution: 0 });
            mainFits.set(key, alone.status === "success");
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
    /** Rungs this run has searched from the main piece and found no plan on. */
    const hopeless = new Set<number>();
    const alternativesAfter = (from: number, have: Placement[][]): FurnishAlternative[] => {
        if (!options.alternatives || lastRung !== undefined) return [];
        const mainId = fullLadder[from].pieces[0]?.definitionId ?? "";
        const excluded = [...(options.excludedLayouts ?? []), ...have];
        const spots = new Set(excluded.map((layout) => mainSpot(layout, mainId)));
        const found: FurnishAlternative[] = [];
        // New in structure but with the main piece where it stood: used only
        // when no plan moves the main piece, the room then still offers a choice.
        const spare: FurnishAlternative[] = [];
        // Rungs that keep a table, and those that start over in full after it, are extra:
        // they must not use up the rungs a room was always searched for. A plan with a
        // table stands before the rung the room fits on without it: that one comes first.
        const own = restArea(fullLadder[from]);
        const tables = askedTables(fullLadder[from]);
        // The walk ends before the steps that leave the room bare, unless its own plan is near them.
        let last = fullLadder.length - 1;
        while (last - from > BARE_RUNGS && isBarer(fullLadder[last], fullLadder[from])) last -= 1;
        let searched = 0;
        let still = 0;
        let tableNodes = 0;
        for (
            let rung = from + 1;
            rung <= last && searched < ALTERNATIVE_RUNGS && have.length + found.length < 3;
            rung += 1
        ) {
            const step = fullLadder[rung];
            if (
                !step.forTables &&
                restArea(step) <= own &&
                (!tables || found.length + spare.length > 0)
            )
                searched += 1;
            if (hopeless.has(rung)) continue;
            if (step.forTables && tableNodes >= TABLE_RUNG_NODES) continue;
            const instances = selectionInstances(step.pieces);
            if (!mainCanStand(instances)) continue;
            const { result } = solveFromMainPieceWithArmchairs(
                room,
                instances,
                preferences,
                CANDIDATE_PLANS,
                excluded,
                mainAt,
                step.pieces[0]?.definitionId,
            );
            if (step.forTables) tableNodes += result.exploredNodes;
            if (result.status !== "success") continue;
            for (const variant of result.variants) {
                // Like the room's own plans: a way from the door to every piece, or no plan.
                if (!mainAt && !hasWayIn(room, variant.placements, preferences)) continue;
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
            // Without the table the room fits, yet only as shown: smaller wardrobes seldom
            // change that one by one, and each such search is a long one. The last may.
            if (tables && !askedTables(step) && !found.length && !spare.length) {
                still += 1;
                if (still === ALTERNATIVE_RUNGS) rung = Math.max(rung, last - 1);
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

    /**
     * The search from the main piece is a quick one. Before a table asked for
     * goes, the wider search tries the set that keeps it: with the smallest
     * wardrobes first, as most rooms fail there at once, then with the largest,
     * then with those a size or two above the smallest.
     */
    const widerBeforeTableGoes = (rung: number): FurnishResult | undefined => {
        const tables = askedTables(fullLadder[rung]);
        const goes = rung + 1 < endRung && askedTables(fullLadder[rung + 1]) < tables;
        if (kind !== "bedroom" || options.priorities?.length || mainAt || !goes) return undefined;
        let full = rung;
        while (fullLadder[full].forTables && askedTables(fullLadder[full - 1]) === tables)
            full -= 1;
        // A table lost here must not leave the next one, or its wardrobes, without a search.
        const budget = { left: WIDER_NODES };
        const search = (at: number) => {
            const instances = selectionInstances(fullLadder[at].pieces);
            const within = (wishes: LayoutPreferences) =>
                searchFullSet(room, instances, wishes, [], "standard", {
                    budget,
                    // Allowing 600 mm must not cost a plan that needs no narrow passage.
                    wideFirst: true,
                });
            // «Встряхнуть» must not cost the table that the room keeps without it.
            const unshaken = at === rung && preferences.shakeSeed !== undefined;
            const plan =
                within(preferences) ??
                (unshaken ? within({ ...preferences, shakeSeed: undefined }) : null);
            return plan ? { at, plan } : undefined;
        };
        let kept = search(rung);
        if (!kept) return undefined;
        const largest = full < rung ? search(full) : undefined;
        if (largest) kept = largest;
        else
            for (let at = rung - 1; at > full && at >= rung - WIDER_SIZES; at -= 1) {
                const larger = search(at);
                if (!larger) break;
                kept = larger;
            }
        const step = fullLadder[kept.at];
        const placements = closeGapsBehind(room, kept.plan.placements, {
            ...preferences,
            allowNarrowPassage: !keepsWidePassage(room, kept.plan.placements, preferences),
        });
        return {
            status: "furnished",
            step,
            rung: kept.at,
            variants: [
                fullSetVariant(
                    room,
                    placements,
                    kept.plan.exploredNodes,
                    step.pieces[0].definitionId,
                ),
            ],
            placements,
            unplaced: [],
        };
    };

    /** The whole set searched from any piece, with 700 mm passages first: they share one limit. */
    const wholeSetPlans = (instances: FurnitureInstance[]): LayoutVariant[] => {
        const plans = (wishes: LayoutPreferences) =>
            solveRoomVariants(room, instances, wishes, 3).variants.filter(
                (v) => !breaksSearchRules(v.placements, { armchairsInSofaGroup: true }),
            );
        if (!preferences.allowNarrowPassage) return plans(preferences);
        const wide = plans({ ...preferences, allowNarrowPassage: false });
        return wide.some((v) => hasWayIn(room, v.placements, preferences))
            ? wide
            : [...plans(preferences), ...wide];
    };
    /** Not among the plans the room has shown: the searches of the whole set do not know them. */
    const isNew = ({ placements }: { placements: Placement[] }) =>
        (options.excludedLayouts ?? []).every(
            (shown) =>
                areLayoutsNoticeablyDifferent(shown, placements) &&
                areLayoutsStructurallyDifferent(room, shown, placements),
        );

    for (let rung = firstRung; rung < endRung; rung += 1) {
        const step = ladder[rung];
        const instances = selectionInstances(step.pieces);
        if (!mainCanStand(instances)) continue;
        const { result: initialResult, withoutArmchairs } = solveFromMainPieceWithArmchairs(
            room,
            instances,
            preferences,
            mainAt ? 3 : CANDIDATE_PLANS,
            options.excludedLayouts,
            mainAt,
            step.pieces[0]?.definitionId,
        );
        let result = initialResult;
        if (result.status !== "success") hopeless.add(rung);
        // Before omitting the dining area, try a search that can move the sofa
        // away from the main-piece solver's preferred positions.
        if (
            !variantSearch &&
            result.status !== "success" &&
            fullLadder[rung + 1]?.changes[0]?.definitionId === "dining-rect-four" &&
            instances.some((item) => item.definitionId === "dining-rect-four") &&
            !instances.some((item) => item.definitionId === "armchair")
        ) {
            result = solveRoomVariants(room, instances, preferences, 1);
        }
        let complete = result.variants;
        if (!variantSearch && result.status !== "success" && rung === 0 && instances.length > 1) {
            complete = (
                kind === "kitchen-living" &&
                instances.some((item) => item.definitionId.startsWith("dining-"))
                    ? solveDiningCompositions(room, instances, preferences)
                    : wholeSetPlans(instances)
            ).filter(isNew);
        }
        let variants = variantSearch
            ? result.status === "success"
                ? result.variants
                : []
            : complete.filter((v) => hasWayIn(room, v.placements, preferences));
        if (!variantSearch && complete.length && !variants.length) {
            const rerouted = searchFullSet(room, instances, preferences, [], "standard", {
                wideFirst: true,
            });
            if (rerouted && isNew(rerouted))
                variants.push(
                    fullSetVariant(
                        room,
                        rerouted.placements,
                        rerouted.exploredNodes,
                        // «Уместить всё» would be untrue once something gave way.
                        step.changes.length ? step.pieces[0].definitionId : undefined,
                    ),
                );
        }
        if (variants.length) {
            // Plans that need no 600 mm passage come first, whatever else ranks them.
            const wide = variants.map((variant) =>
                keepsWidePassage(room, variant.placements, preferences),
            );
            variants = [
                ...variants.filter((_, at) => wide[at]),
                ...variants.filter((_, at) => !wide[at]),
            ].slice(0, 3);
            return withAlternatives({
                status: "furnished",
                step,
                rung,
                variants,
                placements: variants[0].placements,
                unplaced: [],
            });
        }
        // No room for the armchairs at the coffee table: the plan goes without them, said so.
        const seated = variantSearch
            ? withoutArmchairs?.status === "success"
                ? withoutArmchairs.variants
                : []
            : withoutArmchairs?.variants.filter((v) => hasWayIn(room, v.placements, preferences));
        if (seated?.length) {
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
                variants: seated.slice(0, 3),
                placements: seated[0].placements,
                unplaced: [],
            });
        }
        const kept = widerBeforeTableGoes(rung);
        if (kept) return withAlternatives(kept);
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
    const placements = hasWayIn(room, fallback.result.placements, preferences)
        ? fallback.result.placements
        : [];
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
