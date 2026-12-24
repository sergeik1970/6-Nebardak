import { describe, expect, it } from "vitest";
import {
    BOOK_METERS,
    BULKY_ITEMS,
    DEFAULT_STORAGE_ANSWERS,
    LONG_HANGERS,
    SHOE_PAIRS,
    allocateApartmentBrief,
    normalizeApartmentBrief,
    storageNeeds,
    summarizeStorage,
    wardrobesFor,
    type BriefRoom,
} from "./apartment-brief";
import { selectionLadderFrom } from "./furniture-selection";

const room = (signature: string, kind: BriefRoom["kind"], areaM2: number): BriefRoom => ({
    signature,
    kind,
    areaM2,
});

const ids = (pieces: { definitionId: string; count: number }[] = []) =>
    pieces.flatMap((item) => Array(item.count).fill(item.definitionId));

describe("apartment brief", () => {
    const flat = [
        room("big", "bedroom", 15),
        room("small", "bedroom", 11),
        room("kids", "children", 12),
        room("living", "living", 19),
    ];

    it("gives an ordinary family a double bed, bedside tables and a TV by default", () => {
        const { pieces, notes } = allocateApartmentBrief(flat);

        expect(ids(pieces.get("big"))).toEqual(
            expect.arrayContaining(["double-bed", "bedside-table", "bedside-table"]),
        );
        expect(ids(pieces.get("living"))).toEqual(expect.arrayContaining(["tv", "tv-console"]));
        expect(notes).toEqual([]);
    });

    it("puts two adults per bedroom, the largest first, and children two to a room", () => {
        const { pieces, adultPairs } = allocateApartmentBrief(flat, {
            version: 1,
            adults: 3,
            children: 3,
        });

        expect(Array.from(adultPairs)).toEqual(["big"]);
        expect(ids(pieces.get("big"))[0]).toBe("double-bed");
        expect(ids(pieces.get("small"))[0]).toBe("double-bed");
        expect(ids(pieces.get("kids")).filter((id) => id === "single-bed")).toHaveLength(2);
        expect(pieces.get("kids")?.[0].size).toEqual({ width: 1400, depth: 2000 });
    });

    it("gives an adult who sleeps alone a 1400 mm bed, a couple and guests the full one", () => {
        const alone = { width: 1400, depth: 2000 };
        const bedOf = (adults: number, signature: string) =>
            allocateApartmentBrief(flat, { version: 1, adults }).pieces.get(signature)?.[0];

        expect(bedOf(1, "big")).toEqual({ definitionId: "double-bed", count: 1, size: alone });
        expect(bedOf(2, "big")).toEqual({ definitionId: "double-bed", count: 1 });
        // Three adults: the couple first, then the one who sleeps alone.
        expect(bedOf(3, "big")).toEqual({ definitionId: "double-bed", count: 1 });
        expect(bedOf(3, "small")).toEqual({ definitionId: "double-bed", count: 1, size: alone });
        // Nobody lives in the second bedroom: guests may be two.
        expect(bedOf(1, "small")).toEqual({ definitionId: "double-bed", count: 1 });
    });

    it("names the people who found no bed", () => {
        const { notes } = allocateApartmentBrief(flat, { version: 1, adults: 2, children: 4 });

        expect(notes).toEqual(["Не хватило комнат: 1 ребёнку нужно ещё место для сна."]);
    });

    it("puts a baby cot in the children's room, then with the parents", () => {
        const { pieces } = allocateApartmentBrief(flat, { version: 1, babies: 2 });

        expect(ids(pieces.get("kids"))).toContain("baby-cot");
        expect(ids(pieces.get("big"))).toContain("baby-cot");
        expect(ids(pieces.get("big"))).not.toContain("cradle");
        // A baby's cot needs no bedside table; the parents' bed keeps its two.
        expect(ids(pieces.get("kids"))).not.toContain("bedside-table");
        expect(ids(pieces.get("big")).filter((id) => id === "bedside-table")).toHaveLength(2);
    });

    it("lets the baby cot give way like the cradle did", () => {
        const pieces = allocateApartmentBrief([room("big", "bedroom", 15)], {
            version: 1,
            babies: 1,
        }).pieces.get("big")!;
        const ladder = selectionLadderFrom("bedroom", pieces);

        expect(ladder.flatMap((step) => step.changes)).toContainEqual(
            expect.objectContaining({ kind: "left-out", definitionId: "baby-cot" }),
        );
    });

    it("follows the sofa, armchair, TV, desk, dressing table and bedside answers", () => {
        const { pieces } = allocateApartmentBrief(flat, {
            version: 1,
            sofaSeats: 4,
            armchairs: 2,
            tv: "none",
            desks: 2,
            dressingTable: true,
            bedsideTables: "one",
        });

        // «4+» is the straight four-seat sofa; it steps down to three seats if it must.
        expect(pieces.get("living")?.[0].definitionId).toBe("sofa-four");
        expect(
            selectionLadderFrom("living", pieces.get("living")!)
                .flatMap((step) => step.changes)
                .find((change) => change.definitionId === "sofa-four"),
        ).toMatchObject({ kind: "smaller", to: "Диван на 3 места" });
        expect(ids(pieces.get("living")).filter((id) => id === "armchair")).toHaveLength(2);
        expect(ids(pieces.get("living"))).not.toContain("tv");
        // Desks: the children's room first, then the main bedroom.
        expect(ids(pieces.get("kids"))).toContain("desk");
        expect(ids(pieces.get("big"))).toEqual(expect.arrayContaining(["desk", "dressing-table"]));
        expect(ids(pieces.get("big")).filter((id) => id === "bedside-table")).toHaveLength(1);
    });

    it("gives a studio the bed and the living room's TV, and from 20 m² a sofa too", () => {
        const studio = (areaM2: number) =>
            allocateApartmentBrief([{ ...room("one", "bedroom", areaM2), studio: true }], {
                version: 1,
                adults: 1,
                tv: "compact",
                desks: 1,
                dressingTable: true,
            });

        const { pieces, notes } = studio(15.8);
        expect(notes).toEqual([]);
        expect(pieces.get("one")?.[0].definitionId).toBe("double-bed");
        expect(ids(pieces.get("one"))).toEqual(
            expect.arrayContaining(["tv", "tv-console", "desk", "dressing-table"]),
        );
        // The TV stand takes the dresser's wall.
        expect(ids(pieces.get("one"))).not.toContain("dresser");
        expect(ids(pieces.get("one"))).not.toContain("sofa-two");
        expect(ids(studio(24).pieces.get("one"))).toEqual(
            expect.arrayContaining(["sofa-three", "coffee-table"]),
        );
        // In a crowded studio the living corner gives way before the bed does.
        const changes = selectionLadderFrom("bedroom", studio(24).pieces.get("one")!).flatMap(
            (step) => step.changes,
        );
        const at = (definitionId: string) =>
            changes.findIndex((change) => change.definitionId === definitionId);
        expect(at("coffee-table")).toBeGreaterThan(-1);
        expect(at("tv")).toBeGreaterThan(at("tv-console"));
        expect(
            changes.find(
                (change) => change.kind === "left-out" && change.definitionId === "double-bed",
            ),
        ).toBeUndefined();
    });

    it("gives way first in what the person ranked lowest", () => {
        const pieces = allocateApartmentBrief([room("big", "bedroom", 15)]).pieces.get("big")!;
        const firstChange = (priorities: Parameters<typeof selectionLadderFrom>[2]) =>
            selectionLadderFrom("bedroom", pieces, priorities)[1].changes[0];

        // By default the bed shrinks first; a person who ranks the bed first keeps it.
        expect(firstChange(undefined)).toMatchObject({ definitionId: "double-bed" });
        expect(firstChange(["bed", "storage"])).toMatchObject({
            kind: "left-out",
            definitionId: "dresser",
        });
        expect(firstChange(["storage", "bed"])).toMatchObject({ definitionId: "double-bed" });
    });

    it("reads saved answers back safely", () => {
        expect(normalizeApartmentBrief(undefined)).toBeUndefined();
        expect(normalizeApartmentBrief({ version: 2, adults: 2 })).toBeUndefined();
        expect(
            normalizeApartmentBrief({
                version: 1,
                adults: 99,
                children: -3,
                babies: "two",
                sofaSeats: 5,
                tv: "large",
                bedsideTables: "per-sleeper",
                dressingTable: true,
                priorities: ["bed", "bed", "sleep", "tv"],
                storage: { longHangers: "20-40", shoePairs: "lots", shortHangers: 999 },
                extra: "ignored",
            }),
        ).toEqual({
            version: 1,
            adults: 8,
            children: 0,
            tv: "large",
            bedsideTables: "per-sleeper",
            dressingTable: true,
            priorities: ["bed", "tv"],
            storage: { longHangers: "20-40", shortHangers: 300 },
        });
    });

    it("keeps reading briefs saved by the first, shorter questionnaire", () => {
        // «Посчитать шкафы по вещам» with nothing changed was saved as an empty block.
        expect(normalizeApartmentBrief({ version: 1, storage: {} })).toEqual({
            version: 1,
            storage: {},
        });
        expect(
            normalizeApartmentBrief({
                version: 1,
                adults: 2,
                babies: 1,
                sofaSeats: 4,
                armchairs: 5,
                desks: 1.4,
                storage: { bulkyItems: "6+", shelfBlocks: 9, bookMeters: "5+" },
            }),
        ).toEqual({
            version: 1,
            adults: 2,
            babies: 1,
            sofaSeats: 4,
            armchairs: 2,
            desks: 1,
            storage: { bulkyItems: "6+", shelfBlocks: 4, bookMeters: "5+" },
        });
    });

    describe("storage", () => {
        it("follows the team's numbers", () => {
            // 20 coats × 12 cm = 2.4 m of rail in one tier, 1.2 m in two; 20 pairs × 25 cm =
            // five 1 m shelves = a 1 m section; two bulky things (1 m²) sit on the mezzanine.
            expect(
                storageNeeds({ longHangers: "10-20", shoePairs: "10-20", bulkyItems: "0-2" }),
            ).toMatchObject({ hallway: 2400 + 1000, hallwayTwoTiers: 1200 + 1000 });
            // 30 shirts × 4 cm in two tiers = 0.6 m, one shelf block = 0.4 m; 5+ m of books = 2 bookcases.
            expect(
                storageNeeds({ shortHangers: 30, shelfBlocks: 1, bookMeters: "5+" }),
            ).toMatchObject({ clothes: 600 + 400, bookcases: 2 });
        });

        it("stands the bulky things the mezzanine cannot hold on the floor", () => {
            // No coats, 10 pairs: a 0.5 m run whose mezzanine holds 0.3 m²; 7 × 0.5 m² = 3.5 m²,
            // so 3.2 m² stand on the floor: 3.2 / 0.6 m deep = 5.34 m, rounded up to 5.35 m.
            expect(
                storageNeeds({ longHangers: "none", shoePairs: "up-to-10", bulkyItems: "6+" }),
            ).toMatchObject({ hallway: 500 + 5350 });
        });

        it("maps every answer range to the number it is counted with", () => {
            expect(LONG_HANGERS).toEqual({
                none: 0,
                "up-to-10": 10,
                "10-20": 20,
                "20-40": 40,
                "40+": 50,
            });
            expect(SHOE_PAIRS).toEqual({ "up-to-10": 10, "10-20": 20, "20-30": 30, "30+": 40 });
            expect(BULKY_ITEMS).toEqual({ "0-2": 2, "3-5": 5, "6+": 7 });
            expect(BOOK_METERS).toEqual({ "up-to-1": 1, "1-3": 3, "3-5": 5, "5+": 7 });
            // A blank question counts as an ordinary family.
            expect(storageNeeds({})).toEqual(storageNeeds(DEFAULT_STORAGE_ANSWERS));
        });

        it("explains the wardrobe length in the team's own terms", () => {
            const summary = summarizeStorage({ longHangers: "10-20", bookMeters: "3-5" });

            expect(
                summary.lines.map(({ key, detail, lengthMm, answered }) => [
                    key,
                    detail,
                    lengthMm,
                    answered,
                ]),
            ).toEqual([
                [
                    "longHangers",
                    "до 20 вешалок × 12 см = 2,4 м штанги: шкаф 2,4 м или 1,2 м в два яруса",
                    2400,
                    true,
                ],
                [
                    "shortHangers",
                    "30 вешалок × 4 см = 1,2 м штанги: 0,6 м шкафа в два яруса",
                    600,
                    false,
                ],
                ["shelfBlocks", "6 полок: 1 блок по 40 см = 0,4 м", 400, false],
                ["shoePairs", "до 20 пар × 25 см = 5 м полки: секция 1 м на 5 полок", 1000, false],
                [
                    "bulkyItems",
                    "до 2 вещей × 0,5 м² = 1 м²: на антресоли 40 см над шкафом в прихожей",
                    0,
                    false,
                ],
            ]);
            expect(summary).toMatchObject({ totalMm: 4400, hallwayMm: 3400, bedroomsMm: 1000 });
            // Books apart: 5 m ≈ 150 books, two bookcases.
            expect(summary.books).toEqual({ meters: 5, books: 150, bookcases: 2, answered: true });
        });

        it("says when bulky things need their own section and when nothing hangs", () => {
            const summary = summarizeStorage({
                longHangers: "none",
                shortHangers: 0,
                shelfBlocks: 0,
                shoePairs: "up-to-10",
                bulkyItems: "6+",
            });
            const detail = (key: string) => summary.lines.find((line) => line.key === key)?.detail;

            expect(detail("longHangers")).toBe("не храните в шкафу");
            expect(detail("shortHangers")).toBe("не нужна штанга");
            expect(detail("shelfBlocks")).toBe("не нужны");
            expect(detail("bulkyItems")).toBe(
                "около 7 вещей × 0,5 м² = 3,5 м²: антресоль 40 см над шкафом в прихожей и секция 5,35 м в полный рост",
            );
            expect(summary.totalMm).toBe(500 + 5350);
        });

        it("turns a length into wardrobes of that length", () => {
            expect(wardrobesFor(1000)).toEqual([
                { definitionId: "wardrobe-medium", count: 1, size: { width: 1000, depth: 600 } },
            ]);
            expect(wardrobesFor(620)[0]).toMatchObject({
                definitionId: "wardrobe-small",
                size: { width: 650, depth: 500 },
            });
            expect(wardrobesFor(3800)[0]).toMatchObject({
                definitionId: "wardrobe-large",
                count: 2,
                size: { width: 1900 },
            });
            expect(wardrobesFor(0)).toEqual([]);
        });

        const withHall = [...flat, room("hall", "hallway", 6)];

        it("sizes the hallway wardrobe and gives way to two tiers first", () => {
            const { pieces, hallwayStorage } = allocateApartmentBrief(withHall, {
                version: 1,
                storage: { longHangers: "10-20", shoePairs: "10-20", bulkyItems: "0-2" },
            });

            // 2.4 m of coats and a 1 m shoe section: two 1.7 m wardrobes, then 2.2 m in two tiers.
            const [wardrobe] = pieces.get("hall")!;
            expect(wardrobe).toMatchObject({
                definitionId: "wardrobe-large",
                count: 2,
                size: { width: 1700 },
            });
            expect(wardrobe.smaller?.[0]).toMatchObject({
                reason: "верхняя одежда в два яруса",
                size: { width: 1100 },
            });
            expect(hallwayStorage).toEqual({
                signature: "hall",
                lengthMm: 3400,
                twoTiersMm: 2200,
                overflowTo: "big",
            });
        });

        it("shares clothes by who sleeps where, and sends coats to a bedroom without a hallway", () => {
            const { pieces, coatsIn } = allocateApartmentBrief(flat, {
                version: 1,
                adults: 2,
                children: 2,
                storage: { shortHangers: 60, shelfBlocks: 2, longHangers: "none" },
            });
            const length = (signature: string) =>
                pieces
                    .get(signature)!
                    .filter((item) => item.definitionId.startsWith("wardrobe-"))
                    .reduce((sum, item) => sum + (item.size?.width ?? 0) * item.count, 0);

            // 60 × 4 cm in two tiers + 2 × 40 cm = 2 m, half for the parents, half for the children.
            // Without a hallway the parents also take 20 pairs of shoes (1 m); the mezzanine over
            // that 1 m holds 0.6 m² of the two bulky things' 1 m², the rest needs 0.7 m of floor.
            expect(length("big")).toBe(1000 + 1000 + 700);
            expect(length("kids")).toBe(1000);
            expect(coatsIn).toBe("big");
        });

        it("puts bookcases where the books need them", () => {
            const { pieces } = allocateApartmentBrief([...flat, room("study", "office", 9)], {
                version: 1,
                storage: { bookMeters: "5+" },
            });
            const has = (signature: string) => ids(pieces.get(signature)).includes("bookcase");

            expect(has("living")).toBe(true);
            expect(has("study")).toBe(true);
            expect(has("kids")).toBe(false);
        });
    });
});
