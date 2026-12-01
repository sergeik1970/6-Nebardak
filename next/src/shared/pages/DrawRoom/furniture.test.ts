import {
    getDoorFurnitureObstacles,
    type DoorOpening,
    type Room,
} from "@/shared/lib/furniture-planner";
import { describe, expect, it } from "vitest";
import {
    furnitureBelongsToRoom,
    furnitureEditableInRoom,
    furnitureError,
    furnitureConflicts,
    furnitureInsideRoom,
    snapFurnitureToWalls,
    furnitureWallDistances,
    furnitureWallGaps,
    furnitureGeometry,
    furniturePassages,
    placeFurniture,
    snapFurnitureToNeighbours,
    turnToNearestWall,
    passageBlocked,
    rotatedFurnitureCandidates,
    readFurniture,
    type DrawFurniture,
} from "./furniture";
const item: DrawFurniture = {
    id: "bed",
    definitionId: "single-bed",
    x: 1000,
    y: 1000,
    width: 900,
    depth: 2000,
    rotation: 0,
};
describe("furniture on the wall drawing", () => {
    it("preserves valid drafts while ignoring unknown, duplicate and malformed items", () => {
        expect(
            readFurniture([
                item,
                item,
                { ...item, id: "unknown", definitionId: "missing" },
                { ...item, id: "bad", width: -1 },
                { ...item, id: "angle", rotation: 45 },
            ]),
        ).toEqual([item]);
        expect(readFurniture(undefined)).toEqual([]);
    });
    it("scales body geometry and swaps extents when rotated", () => {
        const shape = furnitureGeometry({ ...item, width: 1200, depth: 2200, rotation: 90 });
        expect(shape.width).toBe(2200);
        expect(shape.depth).toBe(1200);
    });
    it("allows contact with a wall face but rejects intersection with its material", () => {
        const walls = [{ id: "wall", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } }];
        expect(furnitureError({ ...item, y: 50 }, [], walls, 100)).toBeNull();
        expect(furnitureError({ ...item, y: 40 }, [], walls, 100)).toContain("стену");
    });
    it("lets a TV hang over its stand but not over anything else", () => {
        const stand: DrawFurniture = {
            id: "stand",
            definitionId: "tv-console",
            x: 1000,
            y: 0,
            width: 1600,
            depth: 400,
            rotation: 0,
        };
        // Centred on the stand's wall, as the planner hangs it.
        const tv: DrawFurniture = {
            id: "tv",
            definitionId: "tv",
            x: 1425,
            y: 0,
            width: 750,
            depth: 100,
            rotation: 0,
        };
        expect(furnitureError(tv, [stand], [], 100)).toBeNull();
        expect(furnitureError(stand, [tv], [], 100)).toBeNull();
        expect(furnitureError({ ...tv, x: 1100 }, [stand], [], 100)).toContain("мебелью");
    });
    it("ignores the moved item itself and rejects overlap with another item", () => {
        expect(furnitureError(item, [item], [], 100)).toBeNull();
        expect(furnitureError({ ...item, id: "other", x: 1100 }, [item], [], 100)).toContain(
            "мебелью",
        );
        expect(furnitureError({ ...item, id: "other", x: 1900 }, [item], [], 100)).toBeNull();
    });
    it("lets a TV hang over its stand, as the solver places it, but not over a bed", () => {
        const stand: DrawFurniture = {
            id: "stand",
            definitionId: "tv-console",
            x: 1000,
            y: 0,
            width: 1400,
            depth: 450,
            rotation: 0,
        };
        const tv: DrawFurniture = {
            id: "tv",
            definitionId: "tv",
            x: 1140,
            y: 0,
            width: 1120,
            depth: 100,
            rotation: 0,
        };

        expect(furnitureError(tv, [stand, tv], [], 100)).toBeNull();
        expect(furnitureError(stand, [stand, tv], [], 100)).toBeNull();
        expect(furnitureError({ ...tv, x: 1000, y: 1200 }, [item], [], 100)).toContain("мебелью");
    });
});

describe("door clearance for drawing furniture", () => {
    const room: Room = { width: 6000, depth: 5000, doors: [], windows: [], wallThickness: 100 };
    const door: DoorOpening = {
        id: "door",
        wall: "top",
        offset: 2000,
        width: 900,
        clearanceDepth: 900,
        hinge: "start",
    };
    const box: DrawFurniture = {
        id: "box",
        definitionId: "bedside-table",
        x: 2200,
        y: 200,
        width: 300,
        depth: 300,
        rotation: 0,
    };
    it("blocks inward swing, accepts a destination clear of the door, and checks rotated furniture", () => {
        const obstacles = getDoorFurnitureObstacles(door, room);
        expect(furnitureError(box, [], [], 100, obstacles)).toContain("двер");
        expect(furnitureError({ ...box, x: 3100 }, [], [], 100, obstacles)).toBeNull();
        expect(
            furnitureError(
                { ...box, x: 1800, width: 100, depth: 600, rotation: 90 },
                [],
                [],
                100,
                obstacles,
            ),
        ).toContain("двер");
    });
    it("keeps access clear on both sides regardless of swing direction", () => {
        const obstacles = getDoorFurnitureObstacles({ ...door, swingDirection: "outward" }, room);
        expect(furnitureError({ ...box, y: -600 }, [], [], 100, obstacles)).toContain("двер");
        expect(furnitureError(box, [], [], 100, obstacles)).toContain("двер");
        expect(furnitureError({ ...box, y: 1000 }, [], [], 100, obstacles)).toBeNull();
    });
    it("blocks the sliding leaf travel next to the opening", () => {
        const obstacles = getDoorFurnitureObstacles(
            { ...door, doorKind: "sliding-single", slidingDirection: "end" },
            room,
        );
        expect(furnitureError({ ...box, x: 3100, y: 30 }, [], [], 100, obstacles)).toContain(
            "двер",
        );
    });
});

describe("door approach from either side of a partition", () => {
    it.each(["inward", "outward"] as const)(
        "protects both sides of a vertical doorway opening %s",
        (swingDirection) => {
            const room: Room = {
                width: 6000,
                depth: 5000,
                doors: [],
                windows: [],
                partitions: [
                    {
                        id: "partition",
                        start: { x: 3000, y: 0 },
                        end: { x: 3000, y: 5000 },
                        thickness: 100,
                    },
                ],
            };
            const door: DoorOpening = {
                id: "door",
                wall: "left",
                partitionId: "partition",
                offset: 1500,
                width: 900,
                clearanceDepth: 900,
                swingDirection,
            };
            const obstacles = getDoorFurnitureObstacles(door, room);
            const bed: DrawFurniture = {
                id: "bed",
                definitionId: "single-bed",
                x: 3200,
                y: 1400,
                width: 900,
                depth: 2000,
                rotation: 0,
            };
            expect(furnitureError(bed, [], [], 100, obstacles)).toContain("двер");
            expect(furnitureError({ ...bed, x: 1800 }, [], [], 100, obstacles)).toContain("двер");
            expect(furnitureError({ ...bed, x: 3900 }, [], [], 100, obstacles)).toBeNull();
            expect(furnitureError({ ...bed, x: 1200 }, [], [], 100, obstacles)).toBeNull();
        },
    );
});

describe("furniture rotation near obstacles", () => {
    it("turns around the centre when the old top-left pivot would hit a wall", () => {
        const bed: DrawFurniture = {
            id: "bed",
            definitionId: "single-bed",
            x: 3000,
            y: 3000,
            width: 900,
            depth: 2000,
            rotation: 0,
        };
        const walls = [{ id: "wall", start: { x: 4500, y: 0 }, end: { x: 4500, y: 8000 } }];
        expect(furnitureError({ ...bed, rotation: 90 }, [], walls, 100)).toBeTruthy();
        const rotated = rotatedFurnitureCandidates(bed).find(
            (candidate) => !furnitureError(candidate, [], walls, 100),
        );
        expect(rotated).toMatchObject({ x: 2450, y: 3550, rotation: 90 });
    });
    it("does not offer an accepted rotation into a doorway", () => {
        const blockers = [{ x: 0, y: 0, width: 10000, depth: 10000 }];
        expect(
            rotatedFurnitureCandidates(item).every((candidate) =>
                furnitureError(candidate, [], [], 100, blockers),
            ),
        ).toBe(true);
    });
});

describe("double-door approach depth", () => {
    it("allows the bed above the 800 mm leaves of a 1600 mm door, while protecting both sides", () => {
        const room: Room = { width: 3450, depth: 2300, doors: [], windows: [] };
        const door: DoorOpening = {
            id: "double",
            wall: "bottom",
            offset: 950,
            width: 1600,
            clearanceDepth: 1600,
            doorKind: "swing-double",
        };
        const obstacles = getDoorFurnitureObstacles(door, room);
        const bed: DrawFurniture = {
            id: "bed",
            definitionId: "single-bed",
            x: 100,
            y: 50,
            width: 900,
            depth: 2000,
            rotation: 90,
        };
        expect(furnitureError(bed, [], [], 100, obstacles)).toBeNull();
        expect(furnitureError({ ...bed, y: 700 }, [], [], 100, obstacles)).toContain("двер");
        expect(furnitureError({ ...bed, y: 2400 }, [], [], 100, obstacles)).toContain("двер");
        expect(furnitureError({ ...bed, y: 3100 }, [], [], 100, obstacles)).toBeNull();
    });
});

describe("furniture editing feedback", () => {
    const walls = [
        { id: "left", start: { x: 0, y: 0 }, end: { x: 0, y: 5000 } },
        { id: "right", start: { x: 5000, y: 0 }, end: { x: 5000, y: 5000 } },
        { id: "top", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } },
        { id: "bottom", start: { x: 0, y: 5000 }, end: { x: 5000, y: 5000 } },
    ];
    it("measures rotated furniture to wall faces, not wall axes", () => {
        expect(furnitureWallDistances({ ...item, rotation: 90 }, walls, 100)).toEqual([
            { side: "left", distance: 950, axis: "x", direction: 1 },
            { side: "right", distance: 1950, axis: "x", direction: -1 },
            { side: "top", distance: 950, axis: "y", direction: 1 },
            { side: "bottom", distance: 3050, axis: "y", direction: -1 },
        ]);
    });
    it("draws each gap where the piece and the wall face each other", () => {
        const gaps = furnitureWallGaps(item, walls, 100);
        expect(gaps.find((gap) => gap.side === "left")).toMatchObject({
            distance: 950,
            at: 2000,
            from: 1000,
            to: 50,
        });
        expect(gaps.find((gap) => gap.side === "bottom")).toMatchObject({
            distance: 1950,
            at: 1450,
            from: 3000,
            to: 4950,
        });
        // A thinner partition is measured to its own face.
        const partition = [
            { id: "partition", start: { x: 3000, y: 0 }, end: { x: 3000, y: 5000 }, thickness: 50 },
        ];
        expect(
            furnitureWallGaps(item, [...walls, ...partition], 100).find(
                (gap) => gap.side === "right",
            ),
        ).toMatchObject({ distance: 1075, to: 2975 });
    });
    it("ignores walls beyond the object's span and chooses the closest face", () => {
        const extra = [
            { id: "short", start: { x: 800, y: 0 }, end: { x: 800, y: 500 } },
            { id: "near", start: { x: 500, y: 500 }, end: { x: 500, y: 4000 } },
        ];
        expect(furnitureWallDistances(item, [...walls, ...extra], 100)[0].distance).toBe(450);
    });
    it("returns intersecting obstacles for highlighting and removes repeated door zones", () => {
        const zone = { x: 1500, y: 1500, width: 1000, depth: 1000 };
        const conflicts = furnitureConflicts(item, [item], walls, 100, [zone, zone]);
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({ kind: "door", rect: zone });
        expect(furnitureConflicts({ ...item, x: 3000 }, [item], walls, 100, [zone])).toEqual([]);
    });
    it("identifies the actual occupied furniture and wall rectangles", () => {
        expect(furnitureConflicts({ ...item, x: 0 }, [item], walls, 100)[0]).toMatchObject({
            kind: "wall",
        });
        expect(furnitureConflicts({ ...item, id: "second" }, [item], walls, 100)[0]).toMatchObject({
            kind: "furniture",
            rect: { x: 1000, y: 1000, width: 900, depth: 2000 },
        });
    });
});

describe("furniture in the selected room", () => {
    // An L of two clear cells: 3 × 3 m with a 1 m wide leg below its left part.
    const room = {
        name: "Спальня",
        kind: "bedroom" as const,
        rects: [
            { left: 0, top: 0, right: 3000, bottom: 3000 },
            { left: 0, top: 3000, right: 1000, bottom: 4000 },
        ],
    };
    it("accepts a piece covered by the room cells and rejects one that leaves them", () => {
        expect(furnitureInsideRoom({ ...item, x: 0, y: 0 }, room)).toBe(true);
        // The bed reaches from the square into the narrow leg.
        expect(furnitureInsideRoom({ ...item, x: 0, y: 1900 }, room)).toBe(true);
        expect(furnitureInsideRoom({ ...item, x: 1500, y: 1900 }, room)).toBe(false);
        expect(furnitureError({ ...item, x: 2500, y: 0 }, [], [], 100, [], room)).toContain(
            "«Спальня»",
        );
        expect(furnitureError({ ...item, x: 0, y: 0 }, [], [], 100, [], room)).toBeNull();
    });
    it("assigns a piece to the room its centre stands in", () => {
        expect(furnitureBelongsToRoom({ ...item, x: 0, y: 0 }, room)).toBe(true);
        expect(furnitureBelongsToRoom({ ...item, x: 5000, y: 0 }, room)).toBe(false);
    });
    it("keeps a stray piece outside every room editable, but not another room's", () => {
        const kitchen = {
            name: "Кухня",
            kind: "kitchen" as const,
            rects: [{ left: 3100, top: 0, right: 6000, bottom: 3000 }],
        };
        const rooms = [room, kitchen];
        expect(furnitureEditableInRoom({ ...item, x: 0, y: 0 }, room, rooms)).toBe(true);
        // In the kitchen: a quiet layer while the bedroom is chosen.
        expect(furnitureEditableInRoom({ ...item, x: 4000, y: 0 }, room, rooms)).toBe(false);
        // Past the contour, as a bed left outside after a wall edit.
        expect(furnitureEditableInRoom({ ...item, x: 7000, y: 0 }, room, rooms)).toBe(true);
        // Centred in the wall between the two rooms.
        expect(furnitureEditableInRoom({ ...item, x: 2600, y: 0 }, room, rooms)).toBe(true);
        expect(furnitureEditableInRoom({ ...item, x: 7000, y: 0 }, null, rooms)).toBe(true);
    });
    it("pulls a piece flush to a near wall and leaves a far one alone", () => {
        const walls = [
            { id: "left", start: { x: -50, y: -50 }, end: { x: -50, y: 5000 } },
            { id: "top", start: { x: -50, y: -50 }, end: { x: 5000, y: -50 } },
        ];
        const snapped = snapFurnitureToWalls({ ...item, x: 120, y: 400 }, walls, 100);
        expect(snapped.x).toBe(0);
        expect(snapped.y).toBe(400);
    });
});

describe("kitchen tiers", () => {
    const base: DrawFurniture = {
        id: "base",
        definitionId: "kitchen-base-600",
        x: 0,
        y: 0,
        width: 600,
        depth: 600,
        rotation: 0,
    };
    const upper: DrawFurniture = {
        ...base,
        id: "upper",
        definitionId: "kitchen-upper-600",
        depth: 350,
    };
    const walls = [{ id: "back", start: { x: -1000, y: -50 }, end: { x: 3000, y: -50 } }];
    it("hangs an upper unit over a base unit without a conflict", () => {
        expect(furnitureError(upper, [base, upper], walls, 100)).toBeNull();
        expect(furnitureError(base, [base, upper], walls, 100)).toBeNull();
    });
    it("still keeps upper units apart from each other and out of the wall", () => {
        expect(furnitureError({ ...upper, id: "second", x: 300 }, [upper], walls, 100)).toContain(
            "мебелью",
        );
        expect(furnitureError({ ...upper, y: -40 }, [], walls, 100)).toContain("стену");
    });
    it("lets a door leaf pass under an upper unit", () => {
        const swing = [{ x: 0, y: 0, width: 900, depth: 900 }];
        expect(furnitureError(upper, [], [], 100, swing)).toBeNull();
        expect(furnitureError(base, [], [], 100, swing)).toContain("двер");
    });
});

describe("passages around placed furniture", () => {
    // A bed along the right wall, its face at x = 2950, like the owner's sketch.
    const walls = [{ id: "right", start: { x: 3000, y: -1000 }, end: { x: 3000, y: 5000 } }];
    const bed: DrawFurniture = { ...item, x: 2050, y: 0 };
    const dresser = (x: number): DrawFurniture => ({
        id: "dresser",
        definitionId: "dresser",
        x,
        y: 600,
        width: 600,
        depth: 400,
        rotation: 0,
    });
    const bedPassages = (items: DrawFurniture[]) =>
        furniturePassages(items, walls, 100).filter((passage) => passage.itemId === "bed");

    it("flags a bed whose only free side is 10 cm from a dresser", () => {
        const passages = bedPassages([bed, dresser(2050 - 100 - 600)]);
        // The wall side has nothing to free; the dresser side is the one shown.
        expect(passages.map((passage) => [passage.label, passage.free, passage.need])).toEqual([
            ["Левый проход", 100, 700],
        ]);
        expect(passageBlocked(passages[0])).toBe(true);
    });

    it("keeps one open side of a bed and drops the side against the wall", () => {
        const passages = bedPassages([bed, dresser(500)]);
        expect(passages).toHaveLength(1);
        expect(passages[0]).toMatchObject({ label: "Левый проход", free: 700, need: 700 });
    });

    it("lets only a coffee table or a pouf into a sofa's front passage", () => {
        const sofa: DrawFurniture = {
            id: "sofa",
            definitionId: "sofa-two",
            x: 0,
            y: 0,
            width: 1600,
            depth: 950,
            rotation: 0,
        };
        const before = (definitionId: string, width: number, depth: number) =>
            furniturePassages(
                [sofa, { id: "piece", definitionId, x: 550, y: 1350, width, depth, rotation: 0 }],
                [],
                100,
            ).find((passage) => passage.itemId === "sofa")!;
        expect(before("coffee-table-rect", 1000, 550)).toMatchObject({ free: 700, need: 700 });
        expect(before("pouf", 500, 500)).toMatchObject({ free: 700 });
        // The owner's case: a wardrobe pushed into the gap between the sofa's passages.
        expect(before("wardrobe-small", 700, 500)).toMatchObject({
            label: "Проход перед диваном",
            free: 400,
            need: 700,
        });
    });

    it("measures a wardrobe front up to the nearest piece; upper units hang above", () => {
        const wardrobe: DrawFurniture = {
            id: "wardrobe",
            definitionId: "wardrobe-small",
            x: 0,
            y: 0,
            width: 700,
            depth: 500,
            rotation: 0,
        };
        const front = (items: DrawFurniture[]) =>
            furniturePassages(items, [], 100).find(
                (passage) => passage.itemId === "wardrobe" && passage.label === "Зона доступа",
            )!;
        const upper: DrawFurniture = {
            id: "upper",
            definitionId: "kitchen-upper-600",
            x: 0,
            y: 600,
            width: 600,
            depth: 350,
            rotation: 0,
        };
        expect(front([wardrobe, upper])).toMatchObject({ free: 800, need: 800 });
        const pouf: DrawFurniture = {
            ...upper,
            id: "pouf",
            definitionId: "pouf",
            width: 500,
            depth: 500,
            y: 800,
        };
        expect(front([wardrobe, pouf])).toMatchObject({ free: 300, need: 800 });
    });
});

describe("placing like Remplanner", () => {
    // A 4 × 3 m room, walls on the centre lines with 100 mm thickness.
    const walls = [
        { id: "top", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
        { id: "right", start: { x: 4000, y: 0 }, end: { x: 4000, y: 3000 } },
        { id: "bottom", start: { x: 4000, y: 3000 }, end: { x: 0, y: 3000 } },
        { id: "left", start: { x: 0, y: 3000 }, end: { x: 0, y: 0 } },
    ];
    const sofa: DrawFurniture = {
        id: "sofa",
        definitionId: "sofa-three",
        x: 900,
        y: 1000,
        width: 2200,
        depth: 950,
        rotation: 0,
    };

    it("turns a sofa's back to the wall it is carried to", () => {
        // Its centre 300 mm from the right wall's face, facing up.
        const near = { ...sofa, x: 3650 - 1100, y: 1500 - 475 };
        const turned = turnToNearestWall(near, walls, 100);
        expect(turned).toMatchObject({ rotation: 90, x: 3950 - 950, y: 1500 - 1100 });
        const flush = placeFurniture(near, [], walls, 100, { magnets: true, turn: true });
        expect(flush).toMatchObject({ rotation: 90, x: 3950 - 950 });
    });

    it("keeps a bed's long side along the wall", () => {
        const bed: DrawFurniture = {
            id: "bed",
            definitionId: "single-bed",
            x: 3950 - 900,
            y: 500,
            width: 900,
            depth: 2000,
            rotation: 0,
        };
        expect(turnToNearestWall(bed, walls, 100)).toEqual(bed);
        // Its foot towards the top wall, it turns to stand head to the wall.
        expect(
            turnToNearestWall({ ...bed, x: 1500, y: 150, rotation: 180 }, walls, 100).rotation,
        ).toBe(0);
    });

    it("sets a piece flush to a partition thinner than the walls and accepts it there", () => {
        // A 60 mm partition in a drawing of 100 mm walls, as one pinned when the
        // outer walls were thickened: its face is 30 mm off its centre line.
        const room = [
            ...walls,
            { id: "partition", start: { x: 2000, y: 0 }, end: { x: 2000, y: 3000 }, thickness: 60 },
        ];
        const placed = placeFurniture({ ...item, x: 2100, y: 500 }, [], room, 100, {
            magnets: true,
            turn: false,
        });
        expect(placed.x).toBe(2030);
        expect(furnitureError(placed, [], room, 100)).toBeNull();
        expect(furnitureError({ ...placed, x: 2020 }, [], room, 100)).toContain("стену");
        // Turned to it, a sofa's back lands on the same face.
        expect(turnToNearestWall({ ...sofa, x: 1230, y: 1000 }, room, 100)).toMatchObject({
            rotation: 270,
            x: 2030,
        });
        // A 700 mm passage beside the bed is open right up to that face.
        const passage = furniturePassages([{ ...placed, x: 2730 }], room, 100).find(
            (entry) => entry.label === "Левый проход",
        );
        expect(passage).toMatchObject({ need: 700, free: 700 });
        expect(passageBlocked(passage!)).toBe(false);
    });

    it("keeps the turn of a coffee table and of a piece in the middle", () => {
        const table = { ...sofa, definitionId: "coffee-table", width: 900, depth: 600 };
        expect(turnToNearestWall({ ...table, x: 3000, y: 100 }, walls, 100).rotation).toBe(0);
        expect(turnToNearestWall({ ...sofa, x: 900, y: 1000 }, walls, 100).rotation).toBe(0);
    });

    it("pulls a piece against its neighbour and lines up their fronts", () => {
        const armchair: DrawFurniture = {
            id: "armchair",
            definitionId: "armchair",
            x: 3170,
            y: 1010,
            width: 900,
            depth: 900,
            rotation: 0,
        };
        // 70 mm right of the sofa and 10 mm lower: pulled flush and lined up at the back.
        expect(snapFurnitureToNeighbours(armchair, [sofa, armchair])).toMatchObject({
            x: 3100,
            y: 1000,
        });
        // Alt carries it with no magnets.
        expect(
            placeFurniture(armchair, [sofa], walls, 100, { magnets: false, turn: true }),
        ).toEqual(armchair);
    });

    it("mirrors a corner sofa's chaise and its passage to the other side", () => {
        const corner: DrawFurniture = {
            id: "corner",
            definitionId: "sofa-four-left",
            x: 0,
            y: 0,
            width: 2200,
            depth: 1500,
            rotation: 0,
        };
        const chaise = (item: DrawFurniture) =>
            furnitureGeometry(item).bodyRects.find((rect) => rect.depth === 550)!;
        expect(chaise(corner).x).toBe(0);
        expect(chaise({ ...corner, mirrored: true }).x).toBe(2200 - 730);
        const passage = (item: DrawFurniture) =>
            furniturePassages([item], [], 100).find((entry) => entry.itemId === "corner")!;
        expect(passage(corner).rect.x).toBe(730);
        expect(passage({ ...corner, mirrored: true }).rect.x).toBe(0);
    });
});
