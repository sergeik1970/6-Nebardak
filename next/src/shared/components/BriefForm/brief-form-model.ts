import {
    BOOKS_PER_METER,
    BRIEF_LIMITS,
    DEFAULT_APARTMENT_BRIEF,
    normalizeApartmentBrief,
    pluralWord,
    type ApartmentBrief,
    type StorageBrief,
} from "@/shared/lib/furniture-planner/apartment-brief";
import type { BriefPriority } from "@/shared/lib/furniture-planner/furniture-selection";

/**
 * The family test as data, apart from its markup: one model behind both the
 * /questionnaire page and the planner's «Расскажите о семье» dialog.
 */

export const PRIORITY_LABEL: Record<BriefPriority, string> = {
    bed: "Больше спальное место",
    storage: "Больше мест хранения",
    living: "Больше диванная зона",
    work: "Больше рабочая зона",
    tv: "Больше экран, ТВ-зона",
    dressing: "Больше туалетный столик",
};
export const PRIORITY_ORDER: BriefPriority[] = [
    "bed",
    "storage",
    "living",
    "work",
    "tv",
    "dressing",
];

/** Every answer with the ordinary family's default filled in, as the form shows it. */
export type BriefAnswers = typeof DEFAULT_APARTMENT_BRIEF;

export interface BriefDraft {
    answers: BriefAnswers;
    /** The «что важнее» list, most important first. */
    ranking: BriefPriority[];
    /** Kept only once the person moved something: an untouched list says nothing. */
    ranked: boolean;
}

export const draftFromBrief = (initial?: ApartmentBrief | null): BriefDraft => {
    const priorities = initial?.priorities ?? [];
    return {
        answers: { ...DEFAULT_APARTMENT_BRIEF, ...initial },
        ranking: priorities.length
            ? [...priorities, ...PRIORITY_ORDER.filter((item) => !priorities.includes(item))]
            : PRIORITY_ORDER,
        ranked: priorities.length > 0,
    };
};

/** What is saved: the answers, normalised and limited like a brief read back from a project. */
export const briefFromDraft = (draft: BriefDraft): ApartmentBrief => {
    const { priorities: _priorities, ...answers } = draft.answers;
    return (
        normalizeApartmentBrief({
            ...answers,
            version: 1,
            ...(draft.ranked ? { priorities: draft.ranking } : {}),
        }) ?? { version: 1 }
    );
};

export const moveRanking = (draft: BriefDraft, index: number, by: -1 | 1): BriefDraft => {
    const target = index + by;
    if (target < 0 || target >= draft.ranking.length) return draft;
    const ranking = [...draft.ranking];
    [ranking[index], ranking[target]] = [ranking[target], ranking[index]];
    return { ...draft, ranking, ranked: true };
};

/** Where a priority stands after a move, said aloud: the list itself only reorders. */
export const rankingPosition = (draft: BriefDraft, item: BriefPriority): string =>
    `${PRIORITY_LABEL[item]} — теперь на ${draft.ranking.indexOf(item) + 1}-м месте из ${draft.ranking.length}.`;

/**
 * A count asked with chips, the team's «1 • 2 • 3+»: the last chip opens a
 * number field for the exact count.
 */
export interface CountQuestion {
    chips: readonly number[];
    plusFrom: number;
    maximum: number;
}

export const COUNT_QUESTIONS = {
    adults: { chips: [1, 2], plusFrom: 3, maximum: BRIEF_LIMITS.adults },
    babies: { chips: [0, 1], plusFrom: 2, maximum: BRIEF_LIMITS.babies },
    children: { chips: [0, 1, 2], plusFrom: 3, maximum: BRIEF_LIMITS.children },
    desks: { chips: [0, 1, 2], plusFrom: 3, maximum: BRIEF_LIMITS.desks },
} as const satisfies Record<string, CountQuestion>;

export const PLUS_CHOICE = "plus";

/** The chip that shows a count; `null` for a count no chip stands for (e.g. 0 adults). */
export const choiceForCount = (value: number, question: CountQuestion): string | null =>
    value >= question.plusFrom
        ? PLUS_CHOICE
        : question.chips.includes(value)
          ? String(value)
          : null;

/** The count a chip sets; «3+» keeps an exact number already typed, or starts from 3. */
export const countForChoice = (choice: string, question: CountQuestion, current: number): number =>
    choice === PLUS_CHOICE
        ? Math.min(question.maximum, Math.max(question.plusFrom, current))
        : Number(choice);

export const plusLabel = (question: CountQuestion) => `${question.plusFrom}+`;

export interface Choice<Value extends string = string> {
    value: Value;
    label: string;
    /** A second line on the chip, e.g. «до 90 книг». */
    note?: string;
}

/** «Подберите сами»: the answer left to the planner, stored as no answer at all. */
export const AUTO_CHOICE = "auto";

export const SOFA_CHOICES: Choice[] = [
    { value: AUTO_CHOICE, label: "Подберите сами" },
    { value: "2", label: "2" },
    { value: "3", label: "3" },
    { value: "4", label: "4 и больше" },
];

export const ARMCHAIR_CHOICES: Choice[] = [
    { value: AUTO_CHOICE, label: "Подберите сами" },
    ...Array.from({ length: BRIEF_LIMITS.armchairs + 1 }, (_, count) => ({
        value: String(count),
        label: count === 0 ? "Не нужны" : String(count),
    })),
];

export const BEDSIDE_CHOICES: Choice<NonNullable<ApartmentBrief["bedsideTables"]>>[] = [
    { value: "none", label: "Не нужны" },
    { value: "one", label: "1" },
    { value: "two", label: "2" },
    { value: "per-sleeper", label: "По числу спальных мест" },
];

export const TV_CHOICES: Choice<NonNullable<ApartmentBrief["tv"]>>[] = [
    { value: "large", label: "Большой, от 65″" },
    { value: "compact", label: "Компактный, до 50″" },
    { value: "none", label: "Не нужен" },
];

export const LONG_HANGER_CHOICES: Choice<NonNullable<StorageBrief["longHangers"]>>[] = [
    { value: "up-to-10", label: "До 10" },
    { value: "10-20", label: "10–20" },
    { value: "20-40", label: "20–40" },
    { value: "40+", label: "Больше 40" },
    { value: "none", label: "Не храню" },
];

export const SHELF_CHOICES: Choice[] = [
    { value: "0", label: "Не нужны" },
    { value: "1", label: "6 полок", note: "1 блок" },
    { value: "2", label: "12 полок", note: "2 блока" },
    { value: "3", label: "18 полок", note: "3 блока" },
    { value: "4", label: "24 полки", note: "4 блока" },
];

export const SHOE_CHOICES: Choice<NonNullable<StorageBrief["shoePairs"]>>[] = [
    { value: "up-to-10", label: "До 10 пар" },
    { value: "10-20", label: "10–20 пар" },
    { value: "20-30", label: "20–30 пар" },
    { value: "30+", label: "Больше 30" },
];

export const BULKY_CHOICES: Choice<NonNullable<StorageBrief["bulkyItems"]>>[] = [
    { value: "0-2", label: "0–2" },
    { value: "3-5", label: "3–5" },
    { value: "6+", label: "6 и больше" },
];

export const BOOK_CHOICES: Choice<NonNullable<StorageBrief["bookMeters"]>>[] = [
    { value: "up-to-1", label: "До 1 м", note: `до ${BOOKS_PER_METER} книг` },
    { value: "1-3", label: "1–3 м", note: `до ${3 * BOOKS_PER_METER} книг` },
    { value: "3-5", label: "3–5 м", note: `до ${5 * BOOKS_PER_METER} книг` },
    { value: "5+", label: "Больше 5 м", note: `больше ${5 * BOOKS_PER_METER} книг` },
];

/**
 * One storage answer set or cleared. A block left with no answers is no
 * block at all: the wardrobes are then chosen by room area, as before.
 */
export const withStorageAnswer = <Key extends keyof StorageBrief>(
    storage: StorageBrief | undefined,
    key: Key,
    value: StorageBrief[Key] | undefined,
): StorageBrief | undefined => {
    const next: StorageBrief = { ...storage };
    if (value === undefined) delete next[key];
    else next[key] = value;
    return Object.keys(next).length ? next : undefined;
};

const plural = (count: number, one: string, few: string, many: string) =>
    `${count} ${pluralWord(count, one, few, many)}`;

/** One line for the planner's panel: who the furniture is chosen for. */
export const describeApartmentBrief = (brief?: ApartmentBrief): string => {
    if (!brief) return "Анкета не заполнена: подберём мебель для двух взрослых.";
    const answers = { ...DEFAULT_APARTMENT_BRIEF, ...brief };
    const children = answers.children + answers.babies;
    return [
        plural(answers.adults, "взрослый", "взрослых", "взрослых"),
        ...(children ? [plural(children, "ребёнок", "ребёнка", "детей")] : []),
        answers.tv === "none" ? "без ТВ" : answers.tv === "large" ? "большой ТВ" : "ТВ до 50″",
        ...(answers.desks ? [plural(answers.desks, "стол", "стола", "столов")] : []),
        ...(answers.dressingTable ? ["туалетный столик"] : []),
        ...(brief.storage ? ["шкафы по вещам"] : []),
    ].join(", ");
};
