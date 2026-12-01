import { describe, expect, it } from "vitest";
import {
    ARMCHAIR_CHOICES,
    COUNT_QUESTIONS,
    PLUS_CHOICE,
    PRIORITY_ORDER,
    briefFromDraft,
    choiceForCount,
    countForChoice,
    describeApartmentBrief,
    draftFromBrief,
    moveRanking,
    rankingPosition,
    withStorageAnswer,
} from "./brief-form-model";

describe("family test model", () => {
    describe("count chips", () => {
        it("shows a count on its chip, and anything from «3+» on the plus chip", () => {
            const adults = COUNT_QUESTIONS.adults;

            expect(choiceForCount(1, adults)).toBe("1");
            expect(choiceForCount(2, adults)).toBe("2");
            expect(choiceForCount(3, adults)).toBe(PLUS_CHOICE);
            expect(choiceForCount(7, adults)).toBe(PLUS_CHOICE);
            // Nobody offers «0 adults»: a saved 0 shows no chip rather than a wrong one.
            expect(choiceForCount(0, adults)).toBeNull();
            expect(choiceForCount(2, COUNT_QUESTIONS.babies)).toBe(PLUS_CHOICE);
        });

        it("turns a chip into the number the brief stores", () => {
            const children = COUNT_QUESTIONS.children;

            expect(countForChoice("0", children, 4)).toBe(0);
            expect(countForChoice("2", children, 4)).toBe(2);
            // «3+» starts at three and keeps an exact number typed before.
            expect(countForChoice(PLUS_CHOICE, children, 1)).toBe(3);
            expect(countForChoice(PLUS_CHOICE, children, 5)).toBe(5);
            expect(countForChoice(PLUS_CHOICE, children, 40)).toBe(children.maximum);
        });

        it("asks the team's ranges", () => {
            expect(COUNT_QUESTIONS.adults).toMatchObject({ chips: [1, 2], plusFrom: 3 });
            expect(COUNT_QUESTIONS.babies).toMatchObject({ chips: [0, 1], plusFrom: 2 });
            expect(COUNT_QUESTIONS.children).toMatchObject({ chips: [0, 1, 2], plusFrom: 3 });
            expect(ARMCHAIR_CHOICES.map((choice) => choice.value)).toEqual(["auto", "0", "1", "2"]);
        });
    });

    it("starts from the ordinary family and keeps an untouched ranking out of the brief", () => {
        const draft = draftFromBrief();

        expect(draft.ranking).toEqual(PRIORITY_ORDER);
        expect(briefFromDraft(draft)).toEqual({
            version: 1,
            adults: 2,
            babies: 0,
            children: 0,
            bedsideTables: "per-sleeper",
            tv: "compact",
            desks: 0,
            dressingTable: false,
        });
    });

    it("keeps the ranking once something moved", () => {
        const moved = moveRanking(draftFromBrief(), 1, -1);

        expect(moved.ranked).toBe(true);
        expect(briefFromDraft(moved).priorities?.slice(0, 2)).toEqual(["storage", "bed"]);
        // The top one cannot go higher.
        expect(moveRanking(moved, 0, -1)).toBe(moved);
        // Screen readers hear where the moved one now stands.
        expect(rankingPosition(moved, "storage")).toBe(
            "Больше мест хранения — теперь на 1-м месте из 6.",
        );
    });

    it("opens with the answers saved last time, ranking included", () => {
        const draft = draftFromBrief({
            version: 1,
            adults: 3,
            sofaSeats: 4,
            priorities: ["work", "tv"],
            storage: { shoePairs: "30+" },
        });

        expect(draft.answers).toMatchObject({ adults: 3, sofaSeats: 4, tv: "compact" });
        expect(draft.ranking.slice(0, 3)).toEqual(["work", "tv", "bed"]);
        expect(draft.ranking).toHaveLength(PRIORITY_ORDER.length);
        expect(briefFromDraft(draft)).toMatchObject({
            adults: 3,
            sofaSeats: 4,
            priorities: ["work", "tv", "bed", "storage", "living", "dressing"],
            storage: { shoePairs: "30+" },
        });
    });

    it("limits what it saves like a brief read back from a project", () => {
        const draft = draftFromBrief();
        draft.answers = { ...draft.answers, adults: 30, armchairs: 9 };

        expect(briefFromDraft(draft)).toMatchObject({ adults: 8, armchairs: 2 });
    });

    it("drops the storage block once its last answer is cleared", () => {
        const one = withStorageAnswer(undefined, "shoePairs", "10-20");
        expect(one).toEqual({ shoePairs: "10-20" });

        const two = withStorageAnswer(one, "shortHangers", 40);
        expect(two).toEqual({ shoePairs: "10-20", shortHangers: 40 });
        expect(withStorageAnswer(two, "shortHangers", undefined)).toEqual({
            shoePairs: "10-20",
        });
        expect(withStorageAnswer(one, "shoePairs", undefined)).toBeUndefined();
    });

    it("describes the brief in one line for the planner's panel", () => {
        expect(describeApartmentBrief()).toBe(
            "Анкета не заполнена: подберём мебель для двух взрослых.",
        );
        expect(
            describeApartmentBrief({
                version: 1,
                children: 1,
                tv: "large",
                desks: 2,
                storage: {},
            }),
        ).toBe("2 взрослых, 1 ребёнок, большой ТВ, 2 стола, шкафы по вещам");
        expect(
            describeApartmentBrief({ version: 1, adults: 1, desks: 1, dressingTable: true }),
        ).toBe("1 взрослый, ТВ до 50″, 1 стол, туалетный столик");
    });
});
