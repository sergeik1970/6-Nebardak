/**
 * The designer's placement rules, kept apart from the catalogue: the catalogue
 * says what a piece is (body, dashed zones), these rules say where the
 * automatic layout may put it and what it should stand by. Keyed by catalogue
 * definitionId; an id this file does not know takes its family's rule, found
 * from the id itself or, failing that, from its catalogue category.
 *
 * Source: «Нюансы мебели», the designer's notes of 2026-12.
 */
import { FURNITURE_BY_ID, getFurniture } from "./catalog";
import { getBounds, getWorldBodyRects, rectsIntersect } from "./geometry-shapes";
import type { SelectedPiece } from "./furniture-selection";
import type {
    FurnitureDefinition,
    FurnitureSize,
    Placement,
    Rect,
    RelationTemplate,
    RoomKind,
    Rotation,
} from "./types";

/** What a piece is for the rules; one family shares one rule. */
export type FurnitureFamily =
    | "bed"
    | "cot"
    | "bedside"
    | "wardrobe"
    | "dresser"
    | "bookcase"
    | "desk"
    | "dressing-table"
    | "sofa"
    | "armchair"
    | "pouf"
    | "coffee-table"
    | "tv"
    | "tv-stand"
    | "dining"
    | "kitchen"
    | "pet"
    | "other";

export interface PlacementRule {
    family: FurnitureFamily;
    /**
     * Rule 1. Only a desk, a bedside table, a coffee table and a bed (its head
     * to the wall) may stand at a window; everything else keeps away.
     */
    window: FurnitureDefinition["placement"]["windowPolicy"];
    /**
     * How far a piece that keeps away stays from the opening, along the wall
     * and into the room. 150 mm is the curtain allowance; a wardrobe never
     * stands at a window, so it keeps a whole working depth away.
     */
    windowExclusionDistance: number;
    /**
     * Rule 2. Free in the middle of the room, not against a wall, only: a
     * double bed, a desk, a sofa, a TV with its stand, a coffee table.
     */
    centerAllowed: boolean;
    /**
     * Rule 2 again: what may not stand free must touch a wall. `null` leaves
     * the catalogue's answer, e.g. for a bedside table that follows its bed.
     */
    requiredWallContact: boolean | null;
    /**
     * Rules 4 and 7. Free depth kept in front of the body to the next piece:
     * a wardrobe's doors 800 mm, a dresser's drawers 750 mm, a bedside table
     * 700 mm. Dashed zones may overlap as long as this much stays clear.
     */
    frontReach: number;
    /** Rule 4: what the doors or drawers would like, mm; scored, not required. */
    idealFrontReach?: number;
}

const CURTAIN_MM = 150;
/**
 * A tall piece must never cover a window. Beside the opening it keeps only the
 * curtain allowance; in front of it, this much of the room stays free, so a
 * wardrobe cannot stand with its back or side to the glass.
 */
export const WARDROBE_WINDOW_EXCLUSION_MM = 1500;
/** A dresser is low (under the sill), so only its drawers' working depth. */
export const DRESSER_WINDOW_EXCLUSION_MM = 600;
/** The passage the designer asks for everywhere, mm. */
export const PASSAGE_MM = 700;
/** The passage only when space is short, mm. */
export const NARROW_PASSAGE_MM = 600;
/** Rule 8: the band at a bed's head where other pieces may stand right beside it, mm. */
export const BED_HEAD_RED_ZONE_MM = 800;
/** Rule 6: a coffee table this far from the sofa's front, mm. */
export const COFFEE_TABLE_GAP_MM = { minimum: 350, maximum: 450 } as const;

const rule = (family: FurnitureFamily, overrides: Partial<PlacementRule>): PlacementRule => ({
    family,
    window: "forbidden",
    windowExclusionDistance: CURTAIN_MM,
    centerAllowed: false,
    requiredWallContact: true,
    frontReach: 0,
    ...overrides,
});

const FAMILY_RULES: Record<FurnitureFamily, PlacementRule> = {
    // A single bed stands at a wall; only the double bed may stand free (rule 2).
    bed: rule("bed", { window: "allowed", requiredWallContact: true }),
    // A cot stands by the parents' bed (rule 3), so its wall is not forced.
    cot: rule("cot", { requiredWallContact: null }),
    bedside: rule("bedside", {
        window: "allowed",
        requiredWallContact: null,
        frontReach: PASSAGE_MM,
    }),
    wardrobe: rule("wardrobe", {
        windowExclusionDistance: WARDROBE_WINDOW_EXCLUSION_MM,
        frontReach: 800,
        idealFrontReach: 1000,
    }),
    dresser: rule("dresser", {
        windowExclusionDistance: DRESSER_WINDOW_EXCLUSION_MM,
        frontReach: 750,
        idealFrontReach: 1000,
    }),
    bookcase: rule("bookcase", { windowExclusionDistance: WARDROBE_WINDOW_EXCLUSION_MM }),
    desk: rule("desk", { window: "preferred", centerAllowed: true, requiredWallContact: false }),
    "dressing-table": rule("dressing-table", {}),
    sofa: rule("sofa", { centerAllowed: true, requiredWallContact: false }),
    // An armchair and a pouf belong to the sofa group at the coffee table.
    armchair: rule("armchair", { requiredWallContact: null }),
    pouf: rule("pouf", { requiredWallContact: null }),
    "coffee-table": rule("coffee-table", {
        window: "allowed",
        centerAllowed: true,
        requiredWallContact: false,
    }),
    // A TV hangs on a wall, or stands free on its stand (checked as a pair).
    tv: rule("tv", { requiredWallContact: false }),
    "tv-stand": rule("tv-stand", { requiredWallContact: false }),
    // A dining group stands free with its chairs all round: not the designer's list, ours.
    dining: rule("dining", { centerAllowed: true, requiredWallContact: null }),
    // Kitchen units are laid by the kitchen layout: the catalogue decides.
    kitchen: rule("kitchen", { requiredWallContact: null }),
    pet: rule("pet", {}),
    other: rule("other", { requiredWallContact: null }),
};

/** The families of the catalogue's ids; an id missing here is guessed. */
const FAMILY_BY_ID: Record<string, FurnitureFamily> = {
    "single-bed": "bed",
    "double-bed": "bed",
    "child-bed": "bed",
    "sofa-bed": "sofa",
    cradle: "cot",
    "baby-cot": "cot",
    "bedside-table": "bedside",
    "wardrobe-small": "wardrobe",
    "wardrobe-medium": "wardrobe",
    "wardrobe-large": "wardrobe",
    "wardrobe-corner": "wardrobe",
    dresser: "dresser",
    bookcase: "bookcase",
    desk: "desk",
    "dressing-table": "dressing-table",
    "sofa-two": "sofa",
    "sofa-three": "sofa",
    "sofa-four": "sofa",
    "sofa-four-left": "sofa",
    armchair: "armchair",
    pouf: "pouf",
    "coffee-table": "coffee-table",
    "coffee-table-rect": "coffee-table",
    tv: "tv",
    "tv-console": "tv-stand",
    aquarium: "other",
    "pet-bed": "pet",
    "litter-box": "pet",
};

/** The family of an id the table above does not list, from its name or its category. */
const guessFamily = (definition: FurnitureDefinition): FurnitureFamily => {
    const id = definition.id;
    if (id.startsWith("wardrobe") || id.startsWith("walk-in")) return "wardrobe";
    if (id.startsWith("sofa")) return "sofa";
    if (id.startsWith("desk")) return "desk";
    if (id.startsWith("dining")) return "dining";
    if (id.startsWith("coffee-table")) return "coffee-table";
    if (id.startsWith("dresser") || id.startsWith("chest")) return "dresser";
    if (id.startsWith("bedside")) return "bedside";
    if (id.startsWith("bookcase") || id.startsWith("shelf")) return "bookcase";
    if (id.startsWith("armchair")) return "armchair";
    if (id.startsWith("pouf")) return "pouf";
    if (id.startsWith("tv-")) return "tv-stand";
    if (id.endsWith("-bed") && !id.startsWith("pet")) return "bed";
    if (id.endsWith("-cot") || id.startsWith("cradle")) return "cot";
    switch (definition.category) {
        case "sleep":
            return "bed";
        case "children":
            return "cot";
        case "work":
            return "desk";
        case "media":
            return "tv";
        case "kitchen":
            return "kitchen";
        default:
            return "other";
    }
};

export const getFurnitureFamily = (definitionId: string): FurnitureFamily => {
    const known = FAMILY_BY_ID[definitionId];
    if (known) return known;
    const definition = FURNITURE_BY_ID.get(definitionId);
    return definition ? guessFamily(definition) : "other";
};

/** Per-id exceptions to a family's rule. */
const RULE_OVERRIDES: Record<string, Partial<PlacementRule>> = {
    // The one bed that may stand free in the middle of the room (rule 2).
    "double-bed": { centerAllowed: true, requiredWallContact: false },
};

const ruleCache = new Map<string, PlacementRule>();

export const getPlacementRule = (definitionId: string): PlacementRule => {
    const cached = ruleCache.get(definitionId);
    if (cached) return cached;
    const family = getFurnitureFamily(definitionId);
    const resolved = { ...FAMILY_RULES[family], ...RULE_OVERRIDES[definitionId] };
    ruleCache.set(definitionId, resolved);
    return resolved;
};

/** A piece's placement with the designer's rules laid over the catalogue's. */
export interface ResolvedPlacement {
    centerAllowed: boolean;
    requiredWallContact: boolean;
    windowPolicy: FurnitureDefinition["placement"]["windowPolicy"];
    windowExclusionDistance: number;
}

const placementCache = new Map<string, ResolvedPlacement>();

export const resolvePlacement = (definition: FurnitureDefinition): ResolvedPlacement => {
    const cached = placementCache.get(definition.id);
    if (cached) return cached;
    const own = getPlacementRule(definition.id);
    const catalog = definition.placement;
    // Kitchen units and pieces of no known family keep what the catalogue says.
    const passthrough = own.family === "kitchen" || own.family === "other";
    const resolved: ResolvedPlacement = passthrough
        ? {
              centerAllowed: catalog.centerAllowed,
              requiredWallContact: catalog.requiredWallContact,
              windowPolicy: catalog.windowPolicy,
              windowExclusionDistance: catalog.windowExclusionDistance,
          }
        : {
              centerAllowed: own.centerAllowed,
              requiredWallContact: own.requiredWallContact ?? catalog.requiredWallContact,
              windowPolicy: own.window,
              windowExclusionDistance: Math.max(
                  own.windowExclusionDistance,
                  catalog.windowExclusionDistance,
              ),
          };
    placementCache.set(definition.id, resolved);
    return resolved;
};

export const isBedDefinition = (definitionId: string) => getFurnitureFamily(definitionId) === "bed";

export const isSofaDefinition = (definitionId: string) =>
    getFurnitureFamily(definitionId) === "sofa";

export const isCoffeeTableDefinition = (definitionId: string) =>
    getFurnitureFamily(definitionId) === "coffee-table";

export const isDeskDefinition = (definitionId: string) =>
    getFurnitureFamily(definitionId) === "desk";

// --- Rule 3: what stands by what ------------------------------------------------

const sofaIds = () =>
    Array.from(FURNITURE_BY_ID.keys()).filter((id) => getFurnitureFamily(id) === "sofa");

/**
 * Soft links the catalogue leaves out: any coffee table before a sofa at
 * 350–450 mm (rule 6), a baby's cot beside the double bed as the cradle is.
 * They guide the search and the score, never validity.
 */
export const designerRelations = (definition: FurnitureDefinition): RelationTemplate[] => {
    if (definition.relations.some((relation) => relation.kind !== "faces")) return [];
    switch (getFurnitureFamily(definition.id)) {
        case "coffee-table":
            return [
                {
                    kind: "front-gap",
                    targetCategory: "living",
                    targetDefinitionIds: sofaIds(),
                    required: false,
                    minGap: COFFEE_TABLE_GAP_MM.minimum,
                    maxGap: COFFEE_TABLE_GAP_MM.maximum,
                },
            ];
        case "cot":
            return [
                {
                    kind: "aligned-side",
                    targetCategory: "sleep",
                    targetDefinitionIds: ["double-bed"],
                    required: false,
                    minGap: 750,
                    maxGap: 800,
                },
            ];
        default:
            return [];
    }
};

// --- Rule 5: the TV's width and its distance -----------------------------------

/** No TV narrower than this is offered, mm. */
export const TV_MIN_WIDTH_MM = 750;
/** From a sofa the TV is at least this far, mm. */
export const TV_SOFA_MIN_DISTANCE_MM = 1400;
/** From a bed's foot the TV is past its 700 mm passage, mm. */
export const TV_BED_MIN_DISTANCE_MM = PASSAGE_MM;
export const TV_MAX_DISTANCE_MM = 4500;
/**
 * The designer's formula: width = (distance + offset) / 3, distance from the
 * sofa's or bed's edge to the screen. A bed: (d + 1500) / 3, so 1200 mm gives
 * 900; a sofa: (d + 625) / 3.
 */
const TV_WIDTH_OFFSET_MM = { living: 625, sleep: 1500 } as const;

/** The widest screen the designer allows at this distance, mm; never under 750. */
export const maximumTvWidth = (distance: number, target: "sleep" | "living"): number =>
    Math.max(TV_MIN_WIDTH_MM, (distance + TV_WIDTH_OFFSET_MM[target]) / 3);

/** The screen to offer at this distance: the formula's width, down to 50 mm. */
export const recommendedTvWidth = (distance: number, target: "sleep" | "living"): number =>
    Math.max(TV_MIN_WIDTH_MM, Math.floor((distance + TV_WIDTH_OFFSET_MM[target]) / 3 / 50) * 50);

/** How far a screen this wide must be from the sofa or the bed, mm. */
export const tvViewingDistanceRange = (
    target: "sleep" | "living",
    tvWidth: number = TV_MIN_WIDTH_MM,
): { minimum: number; maximum: number } => {
    const floor = target === "living" ? TV_SOFA_MIN_DISTANCE_MM : TV_BED_MIN_DISTANCE_MM;
    const byWidth =
        tvWidth <= TV_MIN_WIDTH_MM ? 0 : Math.ceil(3 * tvWidth - TV_WIDTH_OFFSET_MM[target]);
    return { minimum: Math.max(floor, byWidth), maximum: TV_MAX_DISTANCE_MM };
};

// --- Rules 7 and 8: what may stand how close ------------------------------------

const frontRect = (placement: Placement, reach: number): Rect => {
    const body = getBounds(getWorldBodyRects(placement));
    switch (placement.rotation as Rotation) {
        case 90:
            return { x: body.x - reach, y: body.y, width: reach, depth: body.depth };
        case 180:
            return { x: body.x, y: body.y - reach, width: body.width, depth: reach };
        case 270:
            return { x: body.x + body.width, y: body.y, width: reach, depth: body.depth };
        default:
            return { x: body.x, y: body.y + body.depth, width: body.width, depth: reach };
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
 * Everything level with a bed's first `depth` mm from its head, and behind the
 * headboard: the band where other pieces may stand right beside it.
 */
const headBand = (bed: Rect, rotation: Rotation, depth: number): Rect => {
    const far = 100_000;
    switch (rotation) {
        case 90:
            return { x: bed.x + bed.width - depth, y: -far, width: depth + far, depth: 2 * far };
        case 180:
            return { x: -far, y: bed.y + bed.depth - depth, width: 2 * far, depth: depth + far };
        case 270:
            return { x: bed.x - far, y: -far, width: depth + far, depth: 2 * far };
        default:
            return { x: -far, y: bed.y - far, width: 2 * far, depth: depth + far };
    }
};

/**
 * Low pieces that may stand close to a bed's foot: the designer puts a TV
 * right at the foot («0 мм — ширина ТВ 750»), and a dresser or a pouf is no
 * taller. The passages along the bed's sides stay 700 mm.
 */
const LOW_AT_BED_FOOT: ReadonlySet<FurnitureFamily> = new Set<FurnitureFamily>([
    "dresser",
    "tv-stand",
    "tv",
    "pouf",
]);

/** Everything wholly beyond a bed's foot end, across its whole width and more. */
const footZone = (bed: Rect, rotation: Rotation): Rect => {
    const far = 100_000;
    switch (rotation) {
        case 90:
            return { x: bed.x - far, y: -far, width: far, depth: 2 * far };
        case 180:
            return { x: -far, y: bed.y - far, width: 2 * far, depth: far };
        case 270:
            return { x: bed.x + bed.width, y: -far, width: far, depth: 2 * far };
        default:
            return { x: -far, y: bed.y + bed.depth, width: 2 * far, depth: far };
    }
};

const insideRect = (inner: Rect, outer: Rect) =>
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.depth <= outer.y + outer.depth;

/**
 * Rule 8: within 700 mm of a bed only what stands in the 800 mm band at its
 * head, e.g. bedside tables or a wardrobe beside the headboard. The band is
 * a search rule, never drawn on the plan.
 */
const crowdsBed = (bed: Placement, other: Placement): boolean => {
    const bedBox = getBounds(getWorldBodyRects(bed));
    const band = headBand(bedBox, bed.rotation, BED_HEAD_RED_ZONE_MM);
    const foot = LOW_AT_BED_FOOT.has(getFurnitureFamily(other.definitionId))
        ? footZone(bedBox, bed.rotation)
        : null;
    return getWorldBodyRects(other).some(
        (body) =>
            rectGap(body, bedBox) < PASSAGE_MM &&
            !insideRect(body, band) &&
            !(foot && insideRect(body, foot)),
    );
};

/** Rule 7: a wardrobe's doors, a dresser's drawers keep their reach to the next body. */
const blocksFrontReach = (piece: Placement, other: Placement): boolean => {
    const reach = getPlacementRule(piece.definitionId).frontReach;
    if (reach <= 0) return false;
    const front = frontRect(piece, reach);
    return getWorldBodyRects(other).some((body) => rectsIntersect(body, front));
};

/**
 * A pair the automatic layout never proposes, though a person may still draw
 * it: a piece crowding a bed outside its head band, or one standing in the
 * reach of a wardrobe's doors or a dresser's drawers.
 */
export const breaksDesignerPairRules = (first: Placement, second: Placement): boolean => {
    // The TV hangs over its stand: they share a footprint.
    const pair = new Set([
        getFurnitureFamily(first.definitionId),
        getFurnitureFamily(second.definitionId),
    ]);
    if (pair.has("tv") && pair.has("tv-stand")) return false;
    if (isBedDefinition(first.definitionId) && crowdsBed(first, second)) return true;
    if (isBedDefinition(second.definitionId) && crowdsBed(second, first)) return true;
    return blocksFrontReach(first, second) || blocksFrontReach(second, first);
};

/** Whether a new piece breaks a designer pair rule with any piece already placed. */
export const breaksDesignerRulesWith = (candidate: Placement, placements: Placement[]): boolean =>
    placements.some(
        (placement) =>
            placement.instanceId !== candidate.instanceId &&
            breaksDesignerPairRules(candidate, placement),
    );

export const breaksDesignerRules = (placements: Placement[]): boolean =>
    placements.some((placement, index) =>
        placements.slice(index + 1).some((other) => breaksDesignerPairRules(placement, other)),
    );

// --- Rule 9: «встряхнуть» -------------------------------------------------------

/** A deterministic number in [0, 1) from a seed and a key: no Math.random. */
export const seededUnit = (seed: number, key: string): number => {
    let hash = (seed ^ 0x9e3779b9) >>> 0;
    for (let index = 0; index < key.length; index += 1) {
        hash = Math.imul(hash ^ key.charCodeAt(index), 0x85ebca6b) >>> 0;
        hash = (hash ^ (hash >>> 13)) >>> 0;
    }
    hash = Math.imul(hash ^ (hash >>> 16), 0xc2b2ae35) >>> 0;
    hash = (hash ^ (hash >>> 16)) >>> 0;
    return hash / 0x1_0000_0000;
};

/** The same list in an order the seed decides; the same seed, the same order. */
export const seededShuffle = <T>(items: readonly T[], seed: number, key: (item: T) => string) =>
    items
        .map((item, index) => ({ item, rank: seededUnit(seed, `${key(item)}#${index}`) }))
        .sort((first, second) => first.rank - second.rank)
        .map(({ item }) => item);

/**
 * Pieces of the same role a shake may use instead, the catalogue's own first:
 * most of the catalogue never appeared in an automatic plan before.
 */
const SHAKE_ALTERNATIVES: Record<string, string[]> = {
    "coffee-table": ["coffee-table", "coffee-table-rect"],
    "sofa-two": ["sofa-two", "sofa-bed"],
    "sofa-three": ["sofa-three", "sofa-four-left", "sofa-bed"],
    "wardrobe-medium": ["wardrobe-medium", "wardrobe-corner"],
    desk: ["desk", "desk-pedestal", "desk-corner-1200", "desk-corner-1600"],
    "dining-square-four": ["dining-square-four", "dining-round-four"],
};

/** Pieces a shake may add to a room of this kind, each optional and first to give way. */
const SHAKE_EXTRAS: Partial<Record<RoomKind, string[]>> = {
    bedroom: ["dressing-table", "armchair", "bookcase", "pouf"],
    living: ["pouf", "armchair", "aquarium", "dresser"],
    "kitchen-living": ["pouf", "armchair", "dresser"],
    children: ["dresser", "pouf", "bookcase"],
    office: ["armchair", "dresser", "pouf"],
    hallway: ["pouf"],
    "wardrobe-room": ["pouf", "dresser"],
};

export interface ShakenSet {
    pieces: SelectedPiece[];
    /** Added by the shake: the set gives them up first, and says nothing of it. */
    extras: string[];
}

const catalogueSize = (definitionId: string): FurnitureSize => {
    const rects = getFurniture(definitionId).body.rects;
    return {
        width: Math.max(...rects.map((rect) => rect.x + rect.width)),
        depth: Math.max(...rects.map((rect) => rect.y + rect.depth)),
    };
};

/**
 * Another set of the same room for a shake: other pieces of the same role,
 * other standard sizes and an optional extra or two. The main piece keeps its
 * role and is never made larger; a size the brief chose is kept.
 */
export const shakeSelection = (
    kind: RoomKind,
    pieces: readonly SelectedPiece[],
    seed: number,
): ShakenSet => {
    const present = new Set(pieces.map((item) => item.definitionId));
    const shaken = pieces.map((item, index): SelectedPiece => {
        const roll = (salt: string) => seededUnit(seed, `${kind}:${item.definitionId}:${salt}`);
        const options = (SHAKE_ALTERNATIVES[item.definitionId] ?? []).filter(
            (id) => FURNITURE_BY_ID.has(id) && (id === item.definitionId || !present.has(id)),
        );
        const swapTo =
            index > 0 && options.length > 1 && !item.size
                ? options[Math.floor(roll("swap") * options.length)]
                : item.definitionId;
        if (swapTo !== item.definitionId) {
            present.add(swapTo);
            return { definitionId: swapTo, count: item.count };
        }
        if (item.size || item.smaller?.length) return item;
        const own = catalogueSize(item.definitionId);
        const sizes = (getFurniture(item.definitionId).sizes ?? []).filter(
            (size) => index > 0 || size.width <= own.width,
        );
        if (sizes.length < 2) return item;
        const size = sizes[Math.floor(roll("size") * sizes.length)];
        return size.width === own.width && size.depth === own.depth ? item : { ...item, size };
    });
    const extras = (SHAKE_EXTRAS[kind] ?? []).filter(
        (id) => FURNITURE_BY_ID.has(id) && !present.has(id),
    );
    const picked = seededShuffle(extras, seed, (id) => `${kind}:extra:${id}`).slice(
        0,
        Math.floor(seededUnit(seed, `${kind}:extras`) * 3),
    );
    return {
        pieces: [...shaken, ...picked.map((definitionId) => ({ definitionId, count: 1 }))],
        extras: picked,
    };
};
