import {
    getFurniture,
    livingAreaAfterKitchen,
    type KitchenZone,
    type Placement,
    isFurnishableRoomKind,
    roomKindLabel,
    suggestRoomKinds,
    type DrawRoomRegion,
    type FurnishableRoomKind,
    type FurnishResult,
    type Rect,
    type Room,
    allocateApartmentBrief,
    withExtraWardrobe,
    type ApartmentBrief,
    type FurnishOptions,
    type SelectedPiece,
    type RoomKind,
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
    /** The room's assigned purpose. A suggestion is shown until the person chooses. */
    kind?: RoomKind;
    areaSquareMillimeters: number;
    region: Pick<DrawRoomRegion, "clearEdges" | "clearRects" | "bounds">;
    /** The building the room belongs to, and where it stands in the apartment. */
    building: Room;
    origin: Point;
    /** The room as furniture checks see it, in apartment coordinates. */
    furnitureRoom: FurnitureRoom;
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
}

export interface RoomOutcome {
    signature: string;
    name: string;
    kind?: RoomKind;
    status: "furnished" | "partial" | "skipped";
    /** One line for the person: what happened and, if anything was given up, why. */
    message: string;
    choices?: {
        label: string;
        shortenedKitchen?: boolean;
        inventory?: string;
        pieces: DrawFurniture[];
        kitchenZone?: Pick<KitchenZone, "run" | "passage">;
        status?: "furnished" | "partial";
        message?: string;
    }[];
    selectedChoice?: number;
    /** A kitchen-living room's reserved kitchen run, in apartment coordinates. */
    kitchenZone?: { run: Rect; passage: Rect };
}

export interface FurnishApartmentResult {
    /** What of the brief found no room, e.g. a second bedroom that is not there. */
    notes: string[];
    /** The whole apartment's furniture: applied at once, so one undo takes it back. */
    furniture: DrawFurniture[];
    rooms: RoomOutcome[];
    cancelled: boolean;
}

const shift = (rect: Rect, offset: Point): Rect => ({
    ...rect,
    x: rect.x + offset.x,
    y: rect.y + offset.y,
});

const metres = (millimetres: number) =>
    `${(Math.round(millimetres / 100) / 10).toLocaleString("ru-RU")} м`;

const pieceName = (definitionId: string) => getFurniture(definitionId).shortLabel.toLowerCase();

const adultBedPlaces = (pieces: DrawFurniture[]) =>
    pieces.reduce(
        (sum, p) =>
            sum + (p.definitionId === "double-bed" ? 2 : Number(p.definitionId === "single-bed")),
        0,
    );

const bedroomInventory = (pieces: DrawFurniture[]): string => {
    const counts = new Map<string, number>();
    for (const piece of pieces) {
        const name =
            piece.definitionId === "single-bed"
                ? "Односпальная кровать"
                : getFurniture(piece.definitionId).label;
        const sized =
            piece.definitionId.endsWith("-bed") || piece.definitionId.startsWith("wardrobe-");
        const label = sized ? `${name} ${piece.width / 10} × ${piece.depth / 10} см` : name;
        counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts, ([label, count]) =>
        count > 1 ? `${label} (${count} шт.)` : label,
    ).join(" · ");
};

/** Keep every other piece, including the wardrobe sizes assigned by the family brief. */
const withSeparateBeds = (pieces: SelectedPiece[], count: number): SelectedPiece[] =>
    pieces.flatMap((piece) =>
        piece.definitionId !== "double-bed"
            ? [piece]
            : count > 0
              ? [{ definitionId: "single-bed", count }]
              : [],
    );

const furnishingMessage = (result: Pick<FurnishResult, "step" | "status" | "unplaced">): string => {
    const given = result.step.changes
        .map((change) =>
            change.kind === "smaller"
                ? `${change.to} вместо «${change.from}»: ${change.reason}`
                : `без предмета «${pieceName(change.definitionId)}»: ${change.reason}`,
        )
        .join("; ");
    if (result.status === "partial") {
        const missing = Array.from(
            new Set(result.unplaced.map((i) => pieceName(i.definitionId))),
        ).join(", ");
        return `Не поместилось: ${missing}.${given ? ` Уже уступили: ${given}.` : ""}`;
    }
    return given ? `Обставлена: ${given}.` : "Обставлена полным набором.";
};

/** Kinds for rooms the person has not named: a first guess, shown as such. */
export const suggestApartmentRoomKinds = (rooms: ApartmentRoom[]): Map<string, RoomKind> => {
    const suggestions = suggestRoomKinds(
        rooms.map((room) => {
            const cut = buildRegionSolverRoom(room.building, room.region);
            const width = room.region.bounds.right - room.region.bounds.left;
            const depth = room.region.bounds.bottom - room.region.bounds.top;
            return {
                signature: room.signature,
                areaM2: room.areaSquareMillimeters / 1_000_000,
                windowCount: cut.status === "ready" ? cut.room.windows.length : 0,
                shortSideMm: Math.min(width, depth),
                longSideMm: Math.max(width, depth),
                kind: room.kind,
            };
        }),
    );
    return new Map(suggestions.map((item) => [item.signature, item.kind]));
};

/**
 * Furnishes every room it can, one after another. Pinned pieces stay where
 * they are and the rest of a room is laid out around them; with
 * `keepFurnishedRooms`, a room that already holds furniture is left alone.
 * Each new plan must pass the same apartment check as a hand-placed piece,
 * or the room keeps what it had. Rooms it cannot do say why.
 */
export async function furnishApartment(
    input: FurnishApartmentInput,
): Promise<FurnishApartmentResult> {
    const { rooms, keepFurnishedRooms, brief, furnish, fits, onProgress, signal } = input;
    const idPrefix = input.idPrefix ?? `furniture-auto-${Date.now()}`;
    // The family is spread over every room that can be furnished, kept ones included,
    // so people already sleeping in a furnished bedroom are not given a second bed.
    const cutRooms = new Map(
        rooms.map((room) => [room.signature, buildRegionSolverRoom(room.building, room.region)]),
    );
    const allocation = allocateApartmentBrief(
        rooms.flatMap((room) => {
            const kind = room.kind;
            if (!isFurnishableRoomKind(kind)) return [];
            const cut = cutRooms.get(room.signature);
            let area = room.areaSquareMillimeters;
            if (kind === "kitchen-living" && cut?.status === "ready") {
                const pinned = input.furniture.filter(
                    (p) => p.locked && furnitureBelongsToRoom(p, room.furnitureRoom),
                );
                const offset = { x: room.origin.x + cut.origin.x, y: room.origin.y + cut.origin.y };
                area = livingAreaAfterKitchen(
                    withFixedFurniture(cut.room, solverFixedFurniture(pinned, offset)),
                );
            }
            return [
                {
                    signature: room.signature,
                    kind,
                    areaM2: room.areaSquareMillimeters / 1_000_000,
                    livingAreaM2: area / 1_000_000,
                },
            ];
        }),
        brief,
    );
    let furniture = [...input.furniture];
    const outcomes: RoomOutcome[] = [];

    // Hallways first: what their wardrobe cannot hold moves to the main bedroom.
    const order = rooms
        .map((_, index) => index)
        .sort(
            (first, second) =>
                Number(rooms[second].kind === "hallway") -
                    Number(rooms[first].kind === "hallway") || first - second,
        );
    const piecesFor = new Map(allocation.pieces);
    const notes = [...allocation.notes];
    const hallwayStorage = allocation.hallwayStorage;
    const placedOrder: number[] = [];
    const settleHallway = (placedMm: number) => {
        if (!hallwayStorage) return;
        const shortfall = hallwayStorage.lengthMm - placedMm;
        if (shortfall <= 50) return;
        const target = hallwayStorage.overflowTo;
        if (target)
            piecesFor.set(target, withExtraWardrobe(piecesFor.get(target) ?? [], shortfall));
        notes.push(
            target
                ? `В прихожей поместилось ${metres(placedMm)} шкафа из ${metres(hallwayStorage.lengthMm)}: остальное — в шкафу спальни.`
                : `В прихожей поместилось ${metres(placedMm)} шкафа из ${metres(hallwayStorage.lengthMm)}.`,
        );
    };

    for (let step = 0; step < order.length; step += 1) {
        const index = order[step];
        const room = rooms[index];
        if (signal?.aborted)
            return { furniture: input.furniture, rooms: outcomes, notes: [], cancelled: true };
        onProgress?.(step, rooms.length, room.name);
        placedOrder.push(index);
        const isHallwayStore = room.signature === hallwayStorage?.signature;
        const kind = room.kind;
        const base = {
            signature: room.signature,
            name: room.name,
            kind,
        };
        const skip = (message: string) => {
            outcomes.push({ ...base, status: "skipped", message });
            // A hallway left as it is holds none of the planned storage.
            if (isHallwayStore) settleHallway(0);
        };

        const own = furniture.filter((item) => furnitureBelongsToRoom(item, room.furnitureRoom));
        const pinned = own.filter((item) => item.locked);
        const movable = own.filter((item) => !item.locked);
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
        const cut = cutRooms.get(room.signature)!;
        if (cut.status !== "ready") {
            skip(cut.message);
            continue;
        }

        const offset = { x: room.origin.x + cut.origin.x, y: room.origin.y + cut.origin.y };
        const solverRoom = withFixedFurniture(cut.room, solverFixedFurniture(pinned, offset));
        const assigned = piecesFor.get(room.signature);
        const alreadyHasDining =
            kind === "kitchen-living" &&
            pinned.some((item) => item.definitionId.startsWith("dining-"));
        const forTwo = allocation.adultPairs.has(room.signature);
        const pinnedPlaces = adultBedPlaces(pinned);
        const initialPieces =
            forTwo && pinnedPlaces && assigned
                ? withSeparateBeds(assigned, Math.max(0, 2 - pinnedPlaces))
                : assigned;
        const result = await furnish(solverRoom, kind, {
            pieces: alreadyHasDining
                ? assigned?.filter((item) => item.definitionId !== "dining-rect-four")
                : initialPieces,
            priorities: brief?.priorities,
        });
        if (signal?.aborted)
            return { furniture: input.furniture, rooms: outcomes, notes: [], cancelled: true };

        const others = furniture.filter((item) => !movable.includes(item));
        const candidates = result.variants.length
            ? result.variants.map((v) => ({ label: v.profile.label, placements: v.placements }))
            : [{ label: "", placements: result.placements }];
        const checkedChoice = (
            label: string,
            placements: Placement[],
            zone?: KitchenZone | null,
        ) => {
            const pieces = solvedToDrawFurniture(placements, offset, `${idPrefix}-${index + 1}`);
            const all = [...others, ...pieces];
            const kitchenZone = zone
                ? { run: shift(zone.run, offset), passage: shift(zone.passage, offset) }
                : undefined;
            const target = { ...room.furnitureRoom, kitchenZone };
            return pieces.length && pieces.every((piece) => fits(piece, all, target))
                ? [{ label, pieces, ...(kitchenZone ? { kitchenZone } : {}) }]
                : [];
        };
        const choices: NonNullable<RoomOutcome["choices"]> = candidates.flatMap(
            ({ label, placements }) => checkedChoice(label, placements, result.kitchenZone),
        );
        if (forTwo && assigned) {
            let twinChoice: (typeof choices)[number] | undefined;
            if (!pinnedPlaces) {
                const twins = await furnish(solverRoom, kind, {
                    pieces: withSeparateBeds(assigned, 2),
                    priorities: brief?.priorities,
                });
                if (signal?.aborted)
                    return {
                        furniture: input.furniture,
                        rooms: outcomes,
                        notes: [],
                        cancelled: true,
                    };
                const plans = twins.variants.length
                    ? twins.variants.map((v) => v.placements)
                    : [twins.placements];
                for (const plan of plans) {
                    const [candidate] = checkedChoice("Две отдельные кровати", plan);
                    if (!candidate) continue;
                    const singles = candidate.pieces.filter(
                        (p) => p.definitionId === "single-bed",
                    ).length;
                    if (singles === 2) {
                        twinChoice = { ...candidate, status: twins.status };
                        break;
                    }
                    if (singles === 1 && !choices.some((c) => adultBedPlaces(c.pieces))) {
                        twinChoice ??= { ...candidate, label: "Одна кровать", status: "partial" };
                    }
                }
            }
            if (twinChoice) {
                if (choices.some((c) => adultBedPlaces(c.pieces) >= 2)) choices.push(twinChoice);
                else choices.unshift(twinChoice);
            }
            const twoPlacesFound = choices.some(
                (c) => pinnedPlaces + adultBedPlaces(c.pieces) >= 2,
            );
            for (const choice of choices) {
                const all = [...pinned, ...choice.pieces];
                const places = adultBedPlaces(all);
                choice.inventory = bedroomInventory(all);
                if (places < 2) {
                    const shortage =
                        places === 1
                            ? twoPlacesFound
                                ? "В этом варианте 1 спальное место из 2"
                                : "Нашлось 1 спальное место из 2"
                            : "В этом варианте нет спальных мест для взрослых";
                    choice.status = "partial";
                    choice.message = `${shortage}. ${choice.inventory}.`;
                    if (choices.length === 2 && twinChoice && choice !== twinChoice)
                        choice.label = places === 1 ? "Одна кровать" : "Без кроватей";
                } else {
                    choice.status ??= result.status;
                    choice.message ??=
                        choice === twinChoice || pinnedPlaces
                            ? `В комнате два спальных места. ${choice.inventory}.`
                            : furnishingMessage(result);
                }
            }
        }
        if (!choices.length) {
            skip(
                forTwo && adultBedPlaces(own) === 1
                    ? "Нашлось 1 спальное место из 2. Сохранена прежняя расстановка."
                    : result.placements.length
                      ? "План не прошёл проверку по всей квартире, мебель оставлена как была."
                      : "Ни один предмет не нашёл места, мебель оставлена как была.",
            );
            continue;
        }
        const pieces = choices[0].pieces;
        furniture = [...others, ...pieces];
        if (isHallwayStore)
            settleHallway(
                pieces
                    .filter((piece) => piece.definitionId.startsWith("wardrobe-"))
                    .reduce((sum, piece) => sum + piece.width, 0),
            );

        const kitchenZone = choices[0].kitchenZone;
        const passage = kitchenZone
            ? ` Проход вдоль кухни ${Math.min(kitchenZone.passage.width, kitchenZone.passage.depth)} мм.`
            : "";
        const message = (choices[0].message ?? furnishingMessage(result)) + passage;
        if (result.shorterKitchen && kitchenZone) {
            const short = result.shorterKitchen;
            const length = (run: Rect) => Math.max(run.width, run.depth);
            const [alternative] = checkedChoice(
                `Укоротить до ${length(short.kitchenZone.run)} мм · вся мебель`,
                short.placements,
                short.kitchenZone,
            );
            if (alternative) {
                for (const choice of choices) {
                    choice.message = message;
                    choice.status = result.status;
                }
                choices.push({
                    ...alternative,
                    shortenedKitchen: true,
                    status: "furnished",
                    message: "Обставлена полным набором." + passage,
                });
            }
        }
        outcomes.push({
            ...base,
            status: choices[0].status ?? result.status,
            message,
            ...(choices.length > 1 ? { choices } : {}),
            ...(kitchenZone ? { kitchenZone } : {}),
        });
    }

    onProgress?.(rooms.length, rooms.length, "");
    // Back in the planner's own order of rooms.
    const ordered = placedOrder
        .map((index, position) => ({ index, outcome: outcomes[position] }))
        .sort((first, second) => first.index - second.index)
        .map(({ outcome }) => outcome);
    return { furniture, rooms: ordered, notes, cancelled: false };
}
