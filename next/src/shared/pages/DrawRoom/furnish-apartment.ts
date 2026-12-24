import {
    DEFAULT_APARTMENT_BRIEF,
    getFurniture,
    isFurnishableRoomKind,
    roomKindLabel,
    roomShakeSeed,
    suggestRoomKinds,
    type DrawRoomRegion,
    type FurnishableRoomKind,
    type FurnishResult,
    type Placement,
    type Rect,
    type Room,
    allocateApartmentBrief,
    withExtraWardrobe,
    type ApartmentBrief,
    type FurnishOptions,
    type RoomKind,
    type SelectedPiece,
    type SelectionChange,
} from "@/shared/lib/furniture-planner";
import {
    buildRegionSolverRoom,
    solvedToDrawFurniture,
    solverFixedFurniture,
    withFixedFurniture,
} from "./auto-layout";
import { furnitureBelongsToRoom, type DrawFurniture, type FurnitureRoom } from "./furniture";

type Point = { x: number; y: number };

/** One room of the drawn apartment, as the planner already knows it. */
export interface ApartmentRoom {
    signature: string;
    name: string;
    /** Set by the person; missing means the system suggests one. */
    kind?: RoomKind;
    areaSquareMillimeters: number;
    region: Pick<DrawRoomRegion, "clearEdges" | "clearRects" | "bounds">;
    /** The building the room belongs to, and where it stands in the apartment. */
    building: Room;
    origin: Point;
    /** The room as furniture checks see it, in apartment coordinates. */
    furnitureRoom: FurnitureRoom;
}

/** Pieces of one kind a room goes without, e.g. the second of two wardrobes. */
export interface PieceCount {
    definitionId: string;
    count: number;
}

/**
 * What one plan of a room holds against the set the room asked for: a plan
 * from a later rung gives up more than the room's first plan, and says so.
 */
export interface PlanSet {
    status: FurnishResult["status"];
    /** What the plan gave way on, each with its reason: smaller pieces and left-out ones. */
    changes: SelectionChange[];
    /** Pieces that found no spot even on the last rung. */
    unplaced: PieceCount[];
}

/**
 * What a room's plans came from and which of them were shown: «Сгенерировать
 * ещё» asks the same rung of the ladder for plans past these.
 */
export interface RoomLayouts {
    /** The room's latest result: its rung, what it gave way on, its first plan. */
    result: FurnishResult;
    /** Every plan shown so far, in the cut-out room's own frame. */
    shown: Placement[][];
    /** What the first of `shown` holds: the room falls back on that plan. */
    first?: PlanSet;
    /** No other plan of this set is left: the room keeps its first one. */
    exhausted: boolean;
}

export interface FurnishApartmentInput {
    rooms: ApartmentRoom[];
    furniture: DrawFurniture[];
    /** Rooms that already hold unpinned furniture are left as they are. */
    keepFurnishedRooms: boolean;
    /** The family's answers; missing ones take an ordinary family's. */
    brief?: ApartmentBrief;
    /** Lays out one cut-out room; in the planner it runs in a worker. */
    furnish: (
        room: Room,
        kind: FurnishableRoomKind,
        options: FurnishOptions,
    ) => Promise<FurnishResult>;
    /** The apartment-wide check a hand-placed piece must pass as well. */
    fits: (piece: DrawFurniture, all: DrawFurniture[], room: FurnitureRoom) => boolean;
    onProgress?: (done: number, total: number, roomName: string) => void;
    signal?: AbortSignal;
    idPrefix?: string;
    /**
     * The plans shown so far, per room signature: every room looks for plans
     * past them, so the variants that come back are new ones.
     */
    previous?: ReadonlyMap<string, RoomLayouts>;
    /** Pieces the person chose to go without, per room signature. */
    leaveOut?: ReadonlyMap<string, readonly PieceCount[]>;
    /**
     * «Встряхнуть»: each room shakes with its own seed mixed from this one, so
     * the set takes other catalogue pieces and sizes. Same seed, same result.
     */
    shakeSeed?: number;
    /** Let a room's passage from the door narrow to 600 mm when 700 mm leaves no plan. */
    allowNarrowPassage?: boolean;
}

export interface RoomOutcome {
    signature: string;
    name: string;
    kind?: RoomKind;
    /** The kind came from the system's suggestion, not from the person. */
    suggested: boolean;
    /**
     * An unnamed room furnished as the bedroom because the family needed a
     * bed, keeping the living room's TV: a studio.
     */
    studio?: boolean;
    status: "furnished" | "partial" | "skipped";
    /** One line for the person: what happened and, if anything was given up, why. */
    message: string;
    /** A kitchen-living room's reserved kitchen run, in apartment coordinates. */
    kitchenZone?: { run: Rect; passage: Rect };
    /** What the room gave way on, each with its reason: smaller pieces and left-out ones. */
    changes: SelectionChange[];
    /** Pieces that found no spot even on the last rung. */
    unplaced: PieceCount[];
    /** The set the room started from, its main piece first: what may be given up. */
    requested: SelectedPiece[];
}

/** One way to furnish the whole apartment, ready to be shown and chosen. */
export interface ApartmentVariant {
    /**
     * Where the main room's main piece stands, e.g. «Кровать у левой стены»,
     * and what any room gives up beyond its first plan, e.g. «Гостиная (без:
     * письменный стол)».
     */
    label: string;
    /** The whole apartment's furniture: applied at once, so one undo takes it back. */
    furniture: DrawFurniture[];
    /**
     * Every room as this variant leaves it, in the planner's order: what a
     * room gave way on follows the plan on show, not the first variant's.
     */
    rooms: RoomOutcome[];
    /** What of the brief found no room, as this variant leaves it. */
    notes: string[];
}

export interface FurnishApartmentResult {
    /** What of the brief found no room, e.g. a second bedroom that is not there; the first variant's. */
    notes: string[];
    /** The first variant's furniture, or the furniture as it was. */
    furniture: DrawFurniture[];
    /** Up to three distinct variants, each passing the apartment-wide check. */
    variants: ApartmentVariant[];
    /** The first variant's rooms, or every room as the run left it when none came out. */
    rooms: RoomOutcome[];
    /** For the next «Сгенерировать ещё»: per room, every plan shown so far. */
    layouts: Map<string, RoomLayouts>;
    /** With `previous`: no room had a plan it had not shown already. */
    nothingNew: boolean;
    cancelled: boolean;
}

/** Wardrobe length too small to speak of: sizes go in steps of 50 mm. */
const STORAGE_TOLERANCE_MM = 50;

/** Variants offered at once: the bar has room for three. */
export const APARTMENT_VARIANT_LIMIT = 3;

const shift = (rect: Rect, offset: Point): Rect => ({
    ...rect,
    x: rect.x + offset.x,
    y: rect.y + offset.y,
});

const metres = (millimetres: number) =>
    `${(Math.round(millimetres / 100) / 10).toLocaleString("ru-RU")} м`;

const pieceName = (definitionId: string) => getFurniture(definitionId).shortLabel.toLowerCase();

/**
 * A piece made smaller rung by rung, 2200 → 1500 → 900 mm, is one change for the
 * person: the last size instead of the first, with every reason met on the way.
 * A swap names the piece without its size: a bed made narrower and then swapped
 * for a single one is that single bed, not a narrower one as well.
 */
const joinShrinks = (changes: readonly SelectionChange[]): SelectionChange[] =>
    changes.reduce<SelectionChange[]>((joined, change) => {
        const at = joined.findIndex(
            (item) =>
                item.kind === "smaller" &&
                change.kind === "smaller" &&
                (item.to === change.from || item.to.startsWith(`${change.from} `)),
        );
        const before = joined[at];
        if (before?.kind !== "smaller" || change.kind !== "smaller") return [...joined, change];
        const reason = before.reason.split("; ").includes(change.reason)
            ? before.reason
            : `${before.reason}; ${change.reason}`;
        return joined.map((item, index) =>
            index === at ? { ...before, to: change.to, reason } : item,
        );
    }, []);

const changeText = (changes: readonly SelectionChange[]): string =>
    joinShrinks(changes)
        .map((change) =>
            change.kind === "smaller"
                ? `${change.to} вместо «${change.from}»: ${change.reason}`
                : `без предмета «${pieceName(change.definitionId)}»: ${change.reason}`,
        )
        .join("; ");

/** A piece as a short label names it: a wardrobe of any size is «шкаф», a TV stays «ТВ». */
const familyName = (definitionId: string) =>
    definitionId.startsWith("wardrobe-")
        ? "шкаф"
        : definitionId.endsWith("-bed") && definitionId !== "pet-bed"
          ? "кровать"
          : definitionId.startsWith("sofa-")
            ? "диван"
            : lowerFirst(GIVE_UP_NAMES[definitionId] ?? getFurniture(definitionId).shortLabel);

/** «Тумба под ТВ» → «тумба под ТВ», while «ТВ» keeps its capitals. */
const lowerFirst = (text: string) =>
    /^\p{Lu}\p{Ll}/u.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;

const listRu = (items: string[]) =>
    items.length > 1 ? `${items.slice(0, -1).join(", ")} и ${items[items.length - 1]}` : items[0];

/**
 * «без ТВ и тумбы под ТВ, шкаф меньше»: what a later rung gives up, briefly.
 * `wardrobe` says how wide the plan's wardrobe is, e.g. «шкаф 900 мм».
 */
const givenUpBriefly = (changes: readonly SelectionChange[], wardrobe = "") => {
    const unique = (kind: SelectionChange["kind"]) =>
        Array.from(
            new Set(
                changes
                    .filter((change) => change.kind === kind)
                    .map((change) => familyName(change.definitionId)),
            ),
        );
    const left = unique("left-out");
    const smaller = unique("smaller")
        .filter((name) => !left.includes(name))
        .map((name) => (name === "шкаф" && wardrobe ? wardrobe : name));
    return [
        ...(left.length ? [`без: ${listRu(left)}`] : []),
        ...(smaller.length ? [`меньше: ${listRu(smaller)}`] : []),
        ...(wardrobe && !smaller.includes(wardrobe) ? [wardrobe] : []),
    ].join("; ");
};

const upperFirst = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Pieces counted by kind, e.g. what the solver could not place. */
const countPieces = (instances: readonly { definitionId: string }[]): PieceCount[] =>
    Array.from(
        instances.reduce(
            (counts, instance) =>
                counts.set(instance.definitionId, (counts.get(instance.definitionId) ?? 0) + 1),
            new Map<string, number>(),
        ),
        ([definitionId, count]) => ({ definitionId, count }),
    );

/** What the plans of a result hold: its rung's set, and what found no spot. */
const setOf = (result: FurnishResult): PlanSet => ({
    status: result.status,
    changes: result.step.changes,
    unplaced: countPieces(result.unplaced),
});

/** What the plan a room showed first holds; older entries kept only the result. */
const firstSetOf = (entry: RoomLayouts): PlanSet => entry.first ?? setOf(entry.result);

const changeKey = (change: SelectionChange) =>
    change.kind === "smaller"
        ? `smaller|${change.definitionId}|${change.from}|${change.to}`
        : `left-out|${change.definitionId}|${change.count}`;

/**
 * What `changes` give way on that `base` does not. A later rung keeps the
 * changes of the earlier ones, but a plan without its armchairs adds one at
 * the end, so the two are matched change by change, not cut at a length.
 */
const changesBeyond = (
    changes: readonly SelectionChange[],
    base: readonly SelectionChange[],
): SelectionChange[] => {
    const pool = base.map(changeKey);
    return changes.filter((change) => {
        const at = pool.indexOf(changeKey(change));
        if (at === -1) return true;
        pool.splice(at, 1);
        return false;
    });
};

/** A plan that gives up wardrobe the room's own rung kept. */
const givesUpWardrobe = (set: PlanSet, base: PlanSet) =>
    changesBeyond(set.changes, base.changes).some((change) =>
        change.definitionId.startsWith("wardrobe-"),
    );

/** The wardrobe run a room's pieces hold, e.g. what the hallway took of the storage. */
const wardrobeLength = (pieces: readonly Pick<DrawFurniture, "definitionId" | "width">[]) =>
    pieces
        .filter((piece) => piece.definitionId.startsWith("wardrobe-"))
        .reduce((sum, piece) => sum + piece.width, 0);

/** «шкаф 900 мм», as a variant's name says it; nothing for a plan with no wardrobe. */
const wardrobeWidth = (pieces: readonly Pick<DrawFurniture, "definitionId" | "width">[]) => {
    const widths = Array.from(
        new Set(
            pieces
                .filter((piece) => piece.definitionId.startsWith("wardrobe-"))
                .map((piece) => String(piece.width)),
        ),
    );
    return widths.length ? `шкаф ${listRu(widths)} мм` : "";
};

/**
 * The plans of a result to offer: its own variants, then the alternatives of
 * later rungs, each with where its main piece stands and the set it holds.
 */
const plansOf = (result: FurnishResult) => {
    const alternatives = result.alternatives ?? [];
    // «Кровать 2-местная у левой стены» reads as «Кровать у левой стены»: the size is on the plan.
    const main = result.step.pieces[0]?.definitionId;
    // «…, вариант 2» counts the plans of one search; the variants are numbered when all are named.
    const tidy = (numbered: string) => {
        const label = numbered.replace(/, вариант \d+$/, "");
        if (!main) return label;
        const long = getFurniture(main).shortLabel;
        return label.startsWith(long)
            ? `${upperFirst(familyName(main))}${label.slice(long.length)}`
            : label;
    };
    return {
        layouts: [
            ...result.variants.map((variant) => variant.placements),
            ...alternatives.map((alternative) => alternative.variant.placements),
        ],
        labels: [
            ...result.variants.map((variant) => tidy(variant.profile.label)),
            ...alternatives.map((alternative) => tidy(alternative.variant.profile.label)),
        ],
        sets: [
            ...result.variants.map(() => setOf(result)),
            ...alternatives.map(
                (alternative): PlanSet => ({
                    status: "furnished",
                    changes: alternative.step.changes,
                    unplaced: [],
                }),
            ),
        ],
    };
};

/** The set without what the person gave up; the main piece always stays. */
export const withoutPieces = (
    pieces: readonly SelectedPiece[],
    leaveOut: readonly PieceCount[] = [],
): SelectedPiece[] =>
    pieces.flatMap((item, index) => {
        if (index === 0) return [item];
        const dropped = leaveOut
            .filter((left) => left.definitionId === item.definitionId)
            .reduce((sum, left) => sum + left.count, 0);
        const count = item.count - dropped;
        return count > 0 ? [{ ...item, count }] : [];
    });

/**
 * The kind of piece a person thinks in: a pinned single bed is the room's bed,
 * a pinned sofa bed its sofa, and a two-seater the sofa that was asked for. A
 * cradle from a plan saved before the baby cot is the baby's cot.
 */
const pieceFamily = (definitionId: string) =>
    definitionId.startsWith("sofa-")
        ? "sofa"
        : definitionId.startsWith("wardrobe-")
          ? "wardrobe"
          : definitionId === "baby-cot" || definitionId === "cradle"
            ? "cot"
            : definitionId.endsWith("-bed") && definitionId !== "pet-bed"
              ? "bed"
              : definitionId;

/**
 * The set without what the room's pinned pieces already give it: a pinned
 * wardrobe is one of the room's wardrobes, not a reason to add another. The
 * main piece stays, as in {@link withoutPieces}: the rest of the set is laid
 * out around it, and a pinned main piece is handled by {@link pinnedMain}.
 */
export const lessPinned = (
    pieces: readonly SelectedPiece[],
    pinned: readonly Pick<DrawFurniture, "definitionId">[],
): SelectedPiece[] => {
    const counts = pieces.map((item) => item.count);
    for (const piece of pinned) {
        const family = pieceFamily(piece.definitionId);
        // The main piece stays in the set: one of two beds may be pinned, never the last one.
        const matches = (exact: boolean) =>
            pieces.findIndex(
                (item, index) =>
                    counts[index] > (index === 0 ? 1 : 0) &&
                    (exact
                        ? item.definitionId === piece.definitionId
                        : family !== piece.definitionId &&
                          pieceFamily(item.definitionId) === family),
            );
        const exact = matches(true);
        const index = exact !== -1 ? exact : matches(false);
        if (index !== -1) counts[index] -= 1;
    }
    return pieces.flatMap((item, index) =>
        counts[index] > 0
            ? [counts[index] === item.count ? item : { ...item, count: counts[index] }]
            : [],
    );
};

/**
 * The room's pinned piece that is its only main piece, e.g. the bed the
 * person placed and pinned: the room is then laid out around it.
 */
export const pinnedMain = <Piece extends Pick<DrawFurniture, "definitionId">>(
    pieces: readonly SelectedPiece[],
    pinned: readonly Piece[],
): Piece | undefined => {
    const main = pieces[0]?.count === 1 ? pieces[0].definitionId : undefined;
    if (!main) return undefined;
    return (
        pinned.find((item) => item.definitionId === main) ??
        pinned.find(
            (item) =>
                pieceFamily(main) !== main && pieceFamily(item.definitionId) === pieceFamily(main),
        )
    );
};

/** A plan without the pinned main piece it was built around: that piece stays as the person put it. */
const withoutSeed = (layout: Placement[], seed: Placement | undefined) =>
    seed
        ? layout.filter(
              (item) =>
                  !(
                      item.definitionId === seed.definitionId &&
                      item.x === seed.x &&
                      item.y === seed.y &&
                      item.rotation === seed.rotation
                  ),
          )
        : layout;

/** Kinds for rooms the person has not named: a first guess, shown as such. */
const kindsFor = (rooms: ApartmentRoom[], cut: Map<string, Room | null>) => {
    const suggestions = suggestRoomKinds(
        rooms.map((room) => {
            const width = room.region.bounds.right - room.region.bounds.left;
            const depth = room.region.bounds.bottom - room.region.bounds.top;
            return {
                signature: room.signature,
                areaM2: room.areaSquareMillimeters / 1_000_000,
                windowCount: cut.get(room.signature)?.windows.length ?? 0,
                shortSideMm: Math.min(width, depth),
                longSideMm: Math.max(width, depth),
                kind: room.kind,
            };
        }),
    );
    return new Map(suggestions.map((item) => [item.signature, item.kind]));
};

const LIVING_KINDS = new Set<RoomKind>(["living", "kitchen-living"]);

/** A room as {@link sleepersFirst} sees it: the person's kind, or the system's guess. */
export interface RoomForFamily {
    signature: string;
    /** Set by the person: never changed. */
    kind?: RoomKind;
    /** The system's guess for a room the person has not named. */
    suggested?: RoomKind;
    areaM2: number;
}

export interface FamilyRoomKind {
    kind?: RoomKind;
    /** A bedroom that is also the only living room. */
    studio: boolean;
    /** The guess was a living room; the family's beds made it a bedroom. */
    converted: boolean;
}

/**
 * Beds before a sofa: when the family needs more bedrooms than the plan has,
 * rooms the person has not named become bedrooms first, the smallest living
 * room first. A room that leaves the apartment with no living room at all is
 * a studio: the bed and the living room's TV share it. What the person named
 * stays as it is.
 */
export const sleepersFirst = (
    rooms: readonly RoomForFamily[],
    brief: ApartmentBrief = { version: 1 },
): Map<string, FamilyRoomKind> => {
    const kinds = new Map<string, FamilyRoomKind>(
        rooms.map((room) => [
            room.signature,
            { kind: room.kind ?? room.suggested, studio: false, converted: false },
        ]),
    );
    const adults = Math.max(0, brief.adults ?? DEFAULT_APARTMENT_BRIEF.adults);
    const children = Math.max(0, brief.children ?? 0) + Math.max(0, brief.babies ?? 0);
    const kindOf = (room: RoomForFamily) => kinds.get(room.signature)?.kind;
    const bedrooms = rooms.filter((room) => kindOf(room) === "bedroom").length;
    const childrenRooms = rooms.filter((room) => kindOf(room) === "children").length;
    // Two adults to a bedroom; children with no room of their own still need somewhere to sleep.
    const needed =
        Math.ceil(adults / 2) + (adults === 0 && children > 0 && childrenRooms === 0 ? 1 : 0);
    let missing = needed - bedrooms;
    const candidates = rooms
        .filter((room) => !room.kind && room.suggested && LIVING_KINDS.has(room.suggested))
        .sort((first, second) => first.areaM2 - second.areaM2);
    const converted: string[] = [];
    for (const room of candidates) {
        if (missing <= 0) break;
        kinds.set(room.signature, { kind: "bedroom", studio: false, converted: true });
        converted.push(room.signature);
        missing -= 1;
    }
    const livingLeft = rooms.some((room) => {
        const kind = kindOf(room);
        return kind !== undefined && LIVING_KINDS.has(kind);
    });
    if (!livingLeft && converted.length)
        kinds.set(converted[converted.length - 1], {
            kind: "bedroom",
            studio: true,
            converted: true,
        });
    return kinds;
};

/** One plan a room may show: where its main piece stands and what it holds. */
interface RoomPlan {
    /** In the cut-out room's frame. */
    layout: Placement[];
    /** Where the main piece stands, e.g. «Кровать у левой стены»; may be empty. */
    label: string;
    set: PlanSet;
}

/** A room the solver worked on, with every plan it may show. */
interface SolvedRoom {
    room: ApartmentRoom;
    /** A plan of this room as the planner's pieces, a pinned main piece left as it stands. */
    toDraw: (layout: Placement[]) => DrawFurniture[];
    movable: DrawFurniture[];
    result: FurnishResult;
    /** What the room's own rung gives up: a plan giving up more says so in the variant's name. */
    base: PlanSet;
    /** Plans to assemble variants from, each passing the check beside the rooms done before. */
    plans: RoomPlan[];
    /** New plans the solver gave this time, those the check turned down included. */
    tried: Placement[][];
    /** At least one of `plans` was not shown before. */
    fresh: boolean;
    exhausted: boolean;
    /** The room asked for its pinned main piece only: a plan adds nothing and is still a plan. */
    pinnedOnly: boolean;
    /** Where the room's outcome stands among the run's outcomes. */
    position: number;
    /** The room's outcome when the variant shows a plan holding `set`. */
    outcome: (set: PlanSet) => RoomOutcome;
    /** The room's outcome when no plan of it fits beside the variant's other rooms. */
    unfit: RoomOutcome;
}

const UNFIT_MESSAGE = "План не прошёл проверку по всей квартире, мебель оставлена как была.";

/**
 * Furnishes every room it can, one after another, and offers up to three
 * whole-apartment variants. Pinned pieces stay where they are and the rest of
 * a room is laid out around them; with `keepFurnishedRooms`, a room that
 * already holds furniture is left alone. Every plan must pass the same
 * apartment check as a hand-placed piece, or the room keeps what it had.
 * Rooms it cannot do say why.
 */
export async function furnishApartment(
    input: FurnishApartmentInput,
): Promise<FurnishApartmentResult> {
    const { rooms, keepFurnishedRooms, brief, furnish, fits, onProgress, signal } = input;
    const idPrefix = input.idPrefix ?? `furniture-auto-${Date.now()}`;
    const cancelled = (): FurnishApartmentResult => ({
        furniture: input.furniture,
        variants: [],
        rooms: [],
        notes: [],
        layouts: new Map(input.previous ?? []),
        nothingNew: false,
        cancelled: true,
    });
    const cuts = new Map(
        rooms.map((room) => [room.signature, buildRegionSolverRoom(room.building, room.region)]),
    );
    const suggested = kindsFor(
        rooms,
        new Map(
            Array.from(cuts, ([signature, cut]) => [
                signature,
                cut.status === "ready" ? cut.room : null,
            ]),
        ),
    );
    const family = sleepersFirst(
        rooms.map((room) => ({
            signature: room.signature,
            kind: room.kind,
            suggested: suggested.get(room.signature),
            areaM2: room.areaSquareMillimeters / 1_000_000,
        })),
        brief,
    );
    const kindOf = (room: ApartmentRoom) => family.get(room.signature)?.kind;
    // The family is spread over every room that can be furnished, kept ones included,
    // so people already sleeping in a furnished bedroom are not given a second bed.
    const allocation = allocateApartmentBrief(
        rooms.flatMap((room) => {
            const kind = kindOf(room);
            return isFurnishableRoomKind(kind)
                ? [
                      {
                          signature: room.signature,
                          kind,
                          areaM2: room.areaSquareMillimeters / 1_000_000,
                          ...(family.get(room.signature)?.studio ? { studio: true } : {}),
                      },
                  ]
                : [];
        }),
        brief,
    );
    let furniture = [...input.furniture];
    const outcomes: RoomOutcome[] = [];
    const solved: SolvedRoom[] = [];

    // Hallways first: what their wardrobe cannot hold moves to the main bedroom.
    const order = rooms
        .map((_, index) => index)
        .sort(
            (first, second) =>
                Number(kindOf(rooms[second]) === "hallway") -
                    Number(kindOf(rooms[first]) === "hallway") || first - second,
        );
    const piecesFor = new Map(allocation.pieces);
    const notes = [
        ...rooms.flatMap((room) => {
            const decided = family.get(room.signature);
            return decided?.converted
                ? [
                      decided.studio
                          ? `«${room.name}»: тип не указан — обставим как спальню с гостиной зоной, чтобы было где спать.`
                          : `«${room.name}»: тип не указан — обставим как спальню, чтобы было где спать.`,
                  ]
                : [];
        }),
        ...allocation.notes,
    ];
    const hallwayStorage = allocation.hallwayStorage;
    const placedOrder: number[] = [];
    /** What the hallway cannot hold is asked of the main bedroom's wardrobe. */
    const settleHallway = (placedMm: number) => {
        const target = hallwayStorage?.overflowTo;
        if (!hallwayStorage || !target) return;
        const shortfall = hallwayStorage.lengthMm - placedMm;
        if (shortfall > STORAGE_TOLERANCE_MM)
            piecesFor.set(target, withExtraWardrobe(piecesFor.get(target) ?? [], shortfall));
    };
    /**
     * Where the hallway's storage went, told from the wardrobes a plan really
     * holds: the bedroom's may have given way to a table since it was asked for.
     */
    const storageNotes = (placed: readonly DrawFurniture[]): string[] => {
        const heldIn = (signature: string) => {
            const room = rooms.find((item) => item.signature === signature);
            return room
                ? wardrobeLength(
                      placed.filter((item) => furnitureBelongsToRoom(item, room.furnitureRoom)),
                  )
                : 0;
        };
        const { coatsIn } = allocation;
        if (coatsIn !== undefined)
            return [
                coatsIn && heldIn(coatsIn) > 0
                    ? "В квартире нет прихожей: верхняя одежда и обувь — в шкафу спальни."
                    : "В квартире нет прихожей: для верхней одежды и обуви места не нашлось.",
            ];
        if (!hallwayStorage) return [];
        const { signature, lengthMm, twoTiersMm, overflowTo } = hallwayStorage;
        const held = heldIn(signature);
        // Said in tenths of a metre, so the three lengths add up to the first.
        const tenths = (length: number) => Math.round(length / 100) * 100;
        const holds = (length: number, needed: number) =>
            needed - length <= STORAGE_TOLERANCE_MM || tenths(length) >= tenths(needed);
        if (holds(held, lengthMm)) return [];
        const inHallway = `В прихожей поместилось ${metres(held)} шкафа из ${metres(lengthMm)}`;
        // The bedroom's own clothes come first; the rest of its wardrobe takes the hallway's.
        const ownClothes = ((overflowTo && allocation.pieces.get(overflowTo)) || [])
            .filter((item) => item.definitionId.startsWith("wardrobe-"))
            .reduce((sum, item) => sum + (item.size?.width ?? 0) * item.count, 0);
        const spare = overflowTo ? Math.max(0, heldIn(overflowTo) - ownClothes) : 0;
        const movedOf = (needed: number) => Math.min(spare, Math.max(0, needed - held));
        // Two lengths rounded up may leave nothing to name: «для 0 м места не нашлось» says nothing.
        const homelessOf = (needed: number) =>
            tenths(needed) - tenths(held) - tenths(movedOf(needed));
        const settled = (needed: number) =>
            needed - held - movedOf(needed) <= STORAGE_TOLERANCE_MM || homelessOf(needed) <= 0;
        if (settled(lengthMm)) return [`${inHallway}: остальное — в шкафу спальни.`];
        // The hallway's first concession: with coats in two tiers the same things need less.
        if (holds(held, twoTiersMm)) return [`${inHallway}: верхняя одежда — в два яруса.`];
        const inTwoTiers = `В прихожей поместилось ${metres(held)} шкафа из ${metres(twoTiersMm)}${
            tenths(twoTiersMm) < tenths(lengthMm) ? " (верхняя одежда в два яруса)" : ""
        }`;
        if (settled(twoTiersMm)) return [`${inTwoTiers}: остальное — в шкафу спальни.`];
        const moved = movedOf(twoTiersMm);
        const homeless = metres(homelessOf(twoTiersMm));
        return [
            tenths(moved) > 0
                ? `${inTwoTiers}, в шкафу спальни — ещё ${metres(moved)}: для ${homeless} места не нашлось.`
                : `${inTwoTiers}: для остальных ${homeless} места не нашлось.`,
        ];
    };

    for (let step = 0; step < order.length; step += 1) {
        const index = order[step];
        const room = rooms[index];
        if (signal?.aborted) return cancelled();
        onProgress?.(step, rooms.length, room.name);
        placedOrder.push(index);
        const isHallwayStore = room.signature === hallwayStorage?.signature;
        const kind = kindOf(room);
        const decided = family.get(room.signature);
        const own = furniture.filter((item) => furnitureBelongsToRoom(item, room.furnitureRoom));
        const pinned = own.filter((item) => item.locked);
        const movable = own.filter((item) => !item.locked);
        const allotted = withoutPieces(
            piecesFor.get(room.signature) ?? [],
            input.leaveOut?.get(room.signature),
        );
        // A pinned bed is the room's bed: the rest is laid out around it, not beside a second one.
        const main = pinnedMain(allotted, pinned);
        const otherPinned = pinned.filter((item) => item !== main);
        const requested = main
            ? [
                  {
                      definitionId: main.definitionId,
                      count: 1,
                      size: { width: main.width, depth: main.depth },
                  },
                  ...lessPinned(allotted, otherPinned).slice(1),
              ]
            : lessPinned(allotted, pinned);
        const base = {
            signature: room.signature,
            name: room.name,
            kind,
            suggested: !room.kind && kind !== undefined,
            ...(decided?.studio ? { studio: true } : {}),
            changes: [],
            unplaced: [],
            requested,
        };
        const skip = (message: string) => {
            outcomes.push({ ...base, status: "skipped", message });
            // A hallway left as it is holds only the wardrobes already standing there.
            if (isHallwayStore) settleHallway(wardrobeLength(own));
        };

        if (!kind) {
            skip("Укажите тип комнаты, чтобы подобрать мебель.");
            continue;
        }
        if (!isFurnishableRoomKind(kind)) {
            skip(`${roomKindLabel(kind)}: обставляется вручную.`);
            continue;
        }
        if (keepFurnishedRooms && movable.length > 0) {
            skip("Уже обставлена, оставлена как есть.");
            continue;
        }
        const cut = cuts.get(room.signature);
        if (!cut || cut.status !== "ready") {
            skip(cut?.message ?? "Эту комнату не удалось подготовить к подбору.");
            continue;
        }

        const offset = { x: room.origin.x + cut.origin.x, y: room.origin.y + cut.origin.y };
        const solverRoom = withFixedFurniture(cut.room, solverFixedFurniture(otherPinned, offset));
        // In the cut-out room's frame; plans hold it there, and it goes back as the pinned piece itself.
        const seed: Placement | undefined = main
            ? {
                  instanceId: "pinned-main",
                  definitionId: main.definitionId,
                  x: main.x - offset.x,
                  y: main.y - offset.y,
                  rotation: main.rotation,
                  width: main.width,
                  depth: main.depth,
              }
            : undefined;
        const toDraw = (layout: Placement[]) =>
            solvedToDrawFurniture(withoutSeed(layout, seed), offset, `${idPrefix}-${index + 1}`);
        // The set is the pinned main piece alone, e.g. a hallway wardrobe the person pinned:
        // the room already has what it asked for, and no solver run would add anything.
        const pinnedOnly = Boolean(seed) && requested.length === 1;
        const previous = input.previous?.get(room.signature);
        const tuning: FurnishOptions = {
            ...(input.shakeSeed !== undefined
                ? { shakeSeed: roomShakeSeed(input.shakeSeed, room.signature) }
                : {}),
            ...(input.allowNarrowPassage ? { allowNarrowPassage: true } : {}),
        };
        let result: FurnishResult;
        let layouts: Placement[][];
        let labels: string[];
        let sets: PlanSet[];
        let tried: Placement[][] = [];
        let fresh = true;
        let exhausted = false;
        // The bedroom's wardrobe was asked to take what the hallway's first plan could not
        // hold: another hallway plan must hold as much.
        const offered = (all: ReturnType<typeof plansOf>, own: PlanSet) => {
            const keep = all.sets.map((set) => !isHallwayStore || !givesUpWardrobe(set, own));
            return {
                layouts: all.layouts.filter((_, at) => keep[at]),
                labels: all.labels.filter((_, at) => keep[at]),
                sets: all.sets.filter((_, at) => keep[at]),
            };
        };
        if (previous && (previous.exhausted || previous.result.status !== "furnished")) {
            // Nothing else exists for this room: it keeps the plan shown first.
            result = previous.result;
            layouts = previous.shown.slice(0, 1);
            labels = [];
            sets = [firstSetOf(previous)];
            fresh = false;
            exhausted = true;
        } else if (previous) {
            const more = await furnish(solverRoom, kind, {
                pieces: requested,
                priorities: brief?.priorities,
                excludedLayouts: previous.shown,
                rung: previous.result.rung,
                alternatives: true,
                ...(seed ? { mainAt: seed } : {}),
                ...tuning,
            });
            if (signal?.aborted) return cancelled();
            // Only plans from later rungs: the room still reads as the rung it fitted on,
            // and each of those plans says what more it gives up.
            result = more.variants.length ? more : previous.result;
            const all = plansOf(more);
            // Every plan the solver gave counts as shown, even one left out here or
            // turned down by the check: asking again would only bring it back.
            tried = all.layouts;
            ({ layouts, labels, sets } = offered(all, setOf(result)));
            if (!layouts.length) {
                layouts = previous.shown.slice(0, 1);
                labels = [];
                sets = [firstSetOf(previous)];
                tried = [];
                fresh = false;
                exhausted = true;
            }
        } else if (pinnedOnly && seed) {
            result = {
                status: "furnished",
                step: { pieces: requested, changes: [] },
                rung: 0,
                variants: [],
                placements: [seed],
                unplaced: [],
            };
            layouts = [[seed]];
            labels = [""];
            sets = [setOf(result)];
            tried = layouts;
            exhausted = true;
        } else {
            result = await furnish(solverRoom, kind, {
                pieces: requested,
                priorities: brief?.priorities,
                alternatives: true,
                ...(seed ? { mainAt: seed } : {}),
                ...tuning,
            });
            if (signal?.aborted) return cancelled();
            const all = plansOf(result);
            if (!all.layouts.length) {
                all.layouts = [result.placements];
                all.labels = [""];
                all.sets = [setOf(result)];
            }
            tried = all.layouts;
            // The result's own plans always stay: only later rungs may give up wardrobe.
            ({ layouts, labels, sets } = offered(all, setOf(result)));
            // A partial plan is the most the room holds: there is no other to offer.
            exhausted = result.status !== "furnished";
        }

        const others = furniture.filter((item) => !movable.includes(item));
        const fitting = (candidates: Placement[][]) =>
            candidates.flatMap((layout, at) => {
                const pieces = toDraw(layout);
                const all = [...others, ...pieces];
                // A room that asked only for its pinned piece adds nothing, and that is its plan.
                return (pieces.length || pinnedOnly) &&
                    pieces.every((piece) => fits(piece, all, room.furnitureRoom))
                    ? [{ layout, label: labels[at] ?? "", set: sets[at] ?? setOf(result), all }]
                    : [];
            });
        let passed = fitting(layouts);
        if (!passed.length && previous && fresh) {
            // The new plans fail beside the other rooms: the room keeps its first one.
            result = previous.result;
            layouts = previous.shown.slice(0, 1);
            labels = [];
            sets = [firstSetOf(previous)];
            fresh = false;
            exhausted = true;
            passed = fitting(layouts);
        }
        if (!fresh) tried = [];
        if (!passed.length) {
            skip(
                layouts.some((layout) => withoutSeed(layout, seed).length)
                    ? UNFIT_MESSAGE
                    : main
                      ? `Вокруг закреплённого предмета «${pieceName(main.definitionId)}» остальное не встало. Открепите его — и мы подберём место сами.`
                      : "Ни один предмет не нашёл места, мебель оставлена как была.",
            );
            continue;
        }
        furniture = passed[0].all;
        if (isHallwayStore)
            // What the hallway holds: its new wardrobes and the ones pinned there.
            settleHallway(
                wardrobeLength([...pinned, ...furniture.filter((item) => !others.includes(item))]),
            );

        const kitchenZone = result.kitchenZone
            ? {
                  run: shift(result.kitchenZone.run, offset),
                  passage: shift(result.kitchenZone.passage, offset),
              }
            : undefined;
        const outcome = (set: PlanSet): RoomOutcome => {
            const given = changeText(set.changes);
            const structured = {
                ...base,
                changes: set.changes,
                unplaced: set.unplaced,
                ...(kitchenZone ? { kitchenZone } : {}),
            };
            if (set.status === "furnished")
                return {
                    ...structured,
                    status: "furnished",
                    message:
                        pinnedOnly && main
                            ? `Обставлена: закреплённый «${pieceName(main.definitionId)}» остаётся на месте, больше ничего не нужно.`
                            : given
                              ? `Обставлена: ${given}.`
                              : "Обставлена полным набором.",
                };
            const missing = set.unplaced.map((item) => pieceName(item.definitionId)).join(", ");
            return {
                ...structured,
                status: "partial",
                message: `Не поместилось: ${missing}.${given ? ` Уже уступили: ${given}.` : ""}`,
            };
        };
        solved.push({
            room,
            toDraw,
            movable,
            result,
            base: setOf(result),
            plans: passed.map(({ layout, label, set }) => ({ layout, label, set })),
            tried,
            fresh,
            exhausted,
            pinnedOnly,
            position: outcomes.length,
            outcome,
            unfit: { ...base, status: "skipped", message: UNFIT_MESSAGE },
        });
        outcomes.push(outcome(passed[0].set));
    }

    onProgress?.(rooms.length, rooms.length, "");
    // Back in the planner's own order of rooms.
    const inPlannerOrder = (list: RoomOutcome[]) =>
        placedOrder
            .map((index, position) => ({ index, outcome: list[position] }))
            .sort((first, second) => first.index - second.index)
            .map(({ outcome }) => outcome);
    const notesFor = (placed: readonly DrawFurniture[]) => [...notes, ...storageNotes(placed)];
    const variants = assembleVariants(input.furniture, solved, fits, outcomes, inPlannerOrder).map(
        (variant): ApartmentVariant => ({ ...variant, notes: notesFor(variant.furniture) }),
    );
    const layoutsOut = new Map(input.previous ?? []);
    for (const entry of solved) {
        const previous = input.previous?.get(entry.room.signature);
        const before = previous?.shown ?? [];
        // The plan a room shows first leads its list: a room with nothing new keeps it.
        const first = before.length ? [] : entry.plans.slice(0, 1).map((plan) => plan.layout);
        layoutsOut.set(entry.room.signature, {
            result: entry.result,
            shown: [
                ...before,
                ...first,
                ...entry.tried.filter((layout) => !first.includes(layout)),
            ],
            first: previous && before.length ? firstSetOf(previous) : entry.plans[0].set,
            exhausted: entry.exhausted,
        });
    }
    return {
        furniture: variants[0]?.furniture ?? furniture,
        variants,
        rooms: variants[0]?.rooms ?? inPlannerOrder(outcomes),
        notes: variants[0]?.notes ?? notesFor(furniture),
        layouts: layoutsOut,
        nothingNew: Boolean(input.previous) && solved.every((entry) => !entry.fresh),
        cancelled: false,
    };
}

/**
 * Variant k takes each room's k-th plan, or another of its plans when that one
 * fails the apartment check beside the rooms done before it. Variants that
 * pick the same plans everywhere are one variant. Each variant carries every
 * room's outcome for the plan it picked, and its name says what any room gives
 * up beyond its own first plan, not only the room the variants differ in most.
 */
const assembleVariants = (
    start: DrawFurniture[],
    solved: SolvedRoom[],
    fits: FurnishApartmentInput["fits"],
    outcomes: readonly RoomOutcome[],
    inPlannerOrder: (list: RoomOutcome[]) => RoomOutcome[],
): Omit<ApartmentVariant, "notes">[] => {
    if (!solved.length) return [];
    const count = Math.min(
        APARTMENT_VARIANT_LIMIT,
        Math.max(...solved.map((entry) => entry.plans.length)),
    );
    // The room with the most plans is the one the variants differ in most;
    // of rooms with as many, one whose plans say where its main piece stands.
    const named = (entry: SolvedRoom) => Number(Boolean(entry.plans[0]?.label));
    const main = solved.reduce((best, entry) =>
        entry.plans.length > best.plans.length ||
        (entry.plans.length === best.plans.length && named(entry) > named(best))
            ? entry
            : best,
    );
    const placedRooms = solved.filter((entry) => entry.plans.some((plan) => plan.layout.length));
    const seen = new Set<string>();
    const variants: { picks: number[]; furniture: DrawFurniture[]; rooms: RoomOutcome[] }[] = [];
    for (let k = 0; k < count; k += 1) {
        let furniture = [...start];
        const picks: number[] = [];
        for (const entry of solved) {
            const n = entry.plans.length;
            const tries = Array.from({ length: n }, (_, at) => (k + at) % n);
            let picked = -1;
            for (const at of tries) {
                const pieces = entry.toDraw(entry.plans[at].layout);
                const others = furniture.filter((item) => !entry.movable.includes(item));
                const all = [...others, ...pieces];
                if (
                    (pieces.length || entry.pinnedOnly) &&
                    pieces.every((piece) => fits(piece, all, entry.room.furnitureRoom))
                ) {
                    furniture = all;
                    picked = at;
                    break;
                }
            }
            picks.push(picked);
        }
        if (picks.every((pick) => pick === -1)) continue;
        const key = picks.join(",");
        if (seen.has(key)) continue;
        seen.add(key);
        const rooms = [...outcomes];
        solved.forEach((entry, at) => {
            const plan = entry.plans[picks[at]];
            // No plan of this room fits beside the others here: it stays as it was.
            rooms[entry.position] = plan ? entry.outcome(plan.set) : entry.unfit;
        });
        variants.push({ picks, furniture, rooms: inPlannerOrder(rooms) });
    }
    /**
     * What a plan gives up beyond the room's own rung. The steps to it may have
     * shrunk a wardrobe another way and left it no shorter: that is not «меньше».
     */
    const givenUpBy = (entry: SolvedRoom, plan: RoomPlan) => {
        const wardrobe = (layout: Placement[]) => wardrobeLength(entry.toDraw(layout));
        const shorter = wardrobe(plan.layout) < wardrobe(entry.result.placements);
        return changesBeyond(plan.set.changes, entry.base.changes).filter(
            (change) =>
                shorter ||
                change.kind !== "smaller" ||
                !change.definitionId.startsWith("wardrobe-"),
        );
    };
    /** The wardrobe of the plan a variant picked for one room. */
    const wardrobeOf = (picks: number[], at: number) => {
        const plan = solved[at].plans[picks[at]];
        return plan ? wardrobeWidth(solved[at].toDraw(plan.layout)) : "";
    };
    const nameOf = (picks: number[], twins: number[][] = []) => {
        const parts: string[] = [];
        solved.forEach((entry, at) => {
            const plan = entry.plans[picks[at]];
            if (!plan) return;
            const position = entry === main ? plan.label : "";
            const wardrobe = wardrobeOf(picks, at);
            const extra = givenUpBriefly(
                givenUpBy(entry, plan),
                twins.some((other) => wardrobeOf(other, at) !== wardrobe) ? wardrobe : "",
            );
            if (!position && !extra) return;
            const text = position && extra ? `${position} (${extra})` : position || extra;
            const part =
                placedRooms.length < 2
                    ? upperFirst(text)
                    : position
                      ? `${entry.room.name}: ${lowerFirst(text)}`
                      : `${entry.room.name} (${extra})`;
            // Where the main piece stands leads the name, whatever room comes first.
            if (entry === main) parts.unshift(part);
            else parts.push(part);
        });
        return parts.join(" · ");
    };
    const names = variants.map(({ picks }) => nameOf(picks));
    // Variants of one name whose wardrobes differ say how wide theirs are.
    const labels = variants.map(({ picks }, at) =>
        nameOf(
            picks,
            variants.filter((_, other) => names[other] === names[at]).map((twin) => twin.picks),
        ),
    );
    // Those that still share a name say which variant they are.
    return variants.map(({ furniture, rooms }, at) => ({
        label: labels.indexOf(labels[at]) === at ? labels[at] : `${labels[at]}, вариант ${at + 1}`,
        furniture,
        rooms,
    }));
};

/** How «Не всё поместилось» names a piece: «Тумба» alone says little. */
const GIVE_UP_NAMES: Record<string, string> = {
    "bedside-table": "Прикроватная тумба",
    tv: "Телевизор",
    "tv-console": "Тумба под ТВ",
    "wardrobe-small": "Шкаф",
    "wardrobe-medium": "Шкаф",
    "wardrobe-large": "Шкаф",
    desk: "Письменный стол",
    "sofa-two": "Диван",
    "sofa-three": "Диван",
    "sofa-four": "Диван",
    "sofa-four-left": "Угловой диван",
};

/** The second of two, which is what giving one up takes away. */
const SECOND_NAMES: Record<string, string> = {
    "wardrobe-small": "Второй шкаф",
    "wardrobe-medium": "Второй шкаф",
    "wardrobe-large": "Второй шкаф",
    "bedside-table": "Вторая тумба",
    armchair: "Второе кресло",
    "baby-cot": "Вторая детская кроватка",
};

export const giveUpName = (definitionId: string) =>
    GIVE_UP_NAMES[definitionId] ?? getFurniture(definitionId).shortLabel;

/** Something in the room did not fit as asked: a piece left out, made smaller or with no spot. */
export const hasShortfall = (outcome: RoomOutcome) =>
    outcome.status !== "skipped" && (outcome.changes.length > 0 || outcome.unplaced.length > 0);

/**
 * One line per thing the room gave way on, in the person's words. Two bedside
 * tables left out one rung at a time are one line, «(2 шт.)». A piece made
 * smaller and then left out altogether, e.g. a three-seater swapped for a
 * two-seater that went too, is said once: it is not on the plan at all. Sizes
 * tried on the way down are one line too.
 */
export const shortfallLines = (outcome: RoomOutcome): string[] => {
    const merged: SelectionChange[] = [];
    for (const change of joinShrinks(outcome.changes)) {
        const same = merged.find(
            (item) =>
                item.kind === change.kind &&
                item.definitionId === change.definitionId &&
                item.reason === change.reason &&
                (item.kind === "left-out" ||
                    (change.kind === "smaller" &&
                        item.from === change.from &&
                        item.to === change.to)),
        );
        if (!same) merged.push({ ...change });
        else if (same.kind === "left-out" && change.kind === "left-out") same.count += change.count;
    }
    // Pieces of each kind still on the plan: asked for, less what went or found no spot.
    const left = new Map<string, number>();
    const missing = new Set<string>();
    const add = (definitionId: string, count: number) => {
        const family = pieceFamily(definitionId);
        left.set(family, (left.get(family) ?? 0) + count);
        if (count < 0) missing.add(family);
    };
    for (const item of outcome.requested) add(item.definitionId, item.count);
    for (const change of merged)
        if (change.kind === "left-out") add(change.definitionId, -change.count);
    for (const item of outcome.unplaced) add(item.definitionId, -item.count);
    const gone = (definitionId: string) => {
        const family = pieceFamily(definitionId);
        return missing.has(family) && (left.get(family) ?? 0) <= 0;
    };
    return [
        ...merged.flatMap((change) =>
            change.kind === "smaller"
                ? gone(change.definitionId)
                    ? []
                    : [`${change.to} вместо «${change.from}»: ${change.reason}.`]
                : [
                      `Без предмета «${giveUpName(change.definitionId)}»${change.count > 1 ? ` (${change.count} шт.)` : ""}: ${change.reason}.`,
                  ],
        ),
        ...outcome.unplaced.map(
            (item) =>
                `Не нашлось места: ${giveUpName(item.definitionId)}${item.count > 1 ? ` (${item.count} шт.)` : ""}.`,
        ),
    ];
};

/** A piece the person may give up so the rest of the room gets more space. */
export interface GiveUpOption {
    definitionId: string;
    label: string;
    /** It did not fit or was left out already: giving it up lets the rest keep more. */
    missing: boolean;
}

/**
 * What a room may go without, one of each kind: the pieces that did not fit
 * first, then the set's other pieces. The main piece is what the room is for
 * and is never offered.
 */
export const giveUpOptions = (outcome: RoomOutcome): GiveUpOption[] => {
    // By kind: a three-seater swapped for a two-seater that then went is the sofa asked for.
    const missing = new Set(
        [
            ...outcome.changes
                .filter((change) => change.kind === "left-out")
                .map((change) => change.definitionId),
            ...outcome.unplaced.map((item) => item.definitionId),
        ].map(pieceFamily),
    );
    const options = outcome.requested.slice(1).map((item) => ({
        definitionId: item.definitionId,
        label:
            item.count > 1
                ? SECOND_NAMES[item.definitionId] ??
                  `${giveUpName(item.definitionId)}, один из ${item.count}`
                : giveUpName(item.definitionId),
        missing: missing.has(pieceFamily(item.definitionId)),
    }));
    return [
        ...options.filter((option) => option.missing),
        ...options.filter((option) => !option.missing),
    ];
};
