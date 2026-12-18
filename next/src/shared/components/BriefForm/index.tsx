import clsx from "clsx";
import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
    STORAGE_LIMITS,
    WARDROBE_HEIGHT_MM,
    formatMetres,
    pluralWord,
    summarizeStorage,
    type ApartmentBrief,
    type StorageBrief,
} from "@/shared/lib/furniture-planner/apartment-brief";
import {
    ARMCHAIR_CHOICES,
    AUTO_CHOICE,
    BEDSIDE_CHOICES,
    BOOK_CHOICES,
    BULKY_CHOICES,
    COUNT_QUESTIONS,
    LONG_HANGER_CHOICES,
    PLUS_CHOICE,
    PRIORITY_LABEL,
    SHELF_CHOICES,
    SHOE_CHOICES,
    SOFA_CHOICES,
    TV_CHOICES,
    briefFromDraft,
    choiceForCount,
    countForChoice,
    moveRanking,
    plusLabel,
    rankingPosition,
    withStorageAnswer,
    type BriefAnswers,
    type BriefDraft,
    type Choice,
    type CountQuestion,
} from "./brief-form-model";
import styles from "./index.module.scss";

export * from "./brief-form-model";

/**
 * A number typed freely and saved only when it makes sense: half-typed text
 * («1» on the way to «12») is not clamped under the person's fingers.
 */
const NumberInput = ({
    value,
    minimum,
    maximum,
    onChange,
    optional = false,
    ...rest
}: {
    value: number | undefined;
    minimum: number;
    maximum: number;
    onChange: (value: number | undefined) => void;
    optional?: boolean;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) => {
    const [text, setText] = useState(value === undefined ? "" : String(value));
    useEffect(() => setText(value === undefined ? "" : String(value)), [value]);
    const settle = (raw: string) => {
        if (raw.trim() === "") return optional ? undefined : minimum;
        const number = Number(raw);
        if (!Number.isFinite(number)) return value;
        return Math.min(maximum, Math.max(minimum, Math.round(number)));
    };
    return (
        <input
            {...rest}
            type="number"
            inputMode="numeric"
            min={minimum}
            max={maximum}
            value={text}
            onChange={(event) => {
                const raw = event.target.value;
                setText(raw);
                const number = Number(raw);
                if (raw.trim() === "") {
                    if (optional) onChange(undefined);
                } else if (
                    Number.isInteger(number) &&
                    number >= minimum &&
                    number <= maximum &&
                    number !== value
                ) {
                    onChange(number);
                }
            }}
            onBlur={() => {
                const settled = settle(text);
                setText(settled === undefined ? "" : String(settled));
                if (settled !== value) onChange(settled);
            }}
        />
    );
};

/** One question answered with chips: native radios, so arrows and screen readers just work. */
const ChoiceQuestion = ({
    question,
    legend,
    hint,
    choices,
    value,
    onChange,
    children,
}: {
    question: string;
    legend: string;
    hint?: ReactNode;
    choices: Choice[];
    value: string | null;
    onChange: (value: string) => void;
    children?: ReactNode;
}) => {
    const id = useId();
    return (
        <fieldset
            className={styles.question}
            data-brief-question={question}
            aria-describedby={hint ? `${id}-hint` : undefined}
        >
            <legend className={styles.questionTitle}>{legend}</legend>
            {hint ? (
                <p className={styles.hint} id={`${id}-hint`}>
                    {hint}
                </p>
            ) : null}
            <div className={styles.chips}>
                {choices.map((choice) => (
                    <label className={styles.chip} key={choice.value}>
                        <input
                            type="radio"
                            name={`${id}-${question}`}
                            value={choice.value}
                            checked={value === choice.value}
                            onChange={() => onChange(choice.value)}
                        />
                        <span>
                            {choice.label}
                            {choice.note ? <small>{choice.note}</small> : null}
                        </span>
                    </label>
                ))}
            </div>
            {children}
        </fieldset>
    );
};

/** «1 • 2 • 3+», and the exact number once «3+» is chosen. */
const CountChoice = ({
    question,
    model,
    legend,
    hint,
    exactLabel,
    value,
    onChange,
}: {
    question: string;
    model: CountQuestion;
    legend: string;
    hint?: ReactNode;
    /** The visible name of the exact-number field, e.g. «Сколько именно взрослых». */
    exactLabel: string;
    value: number;
    onChange: (value: number) => void;
}) => {
    const choice = choiceForCount(value, model);
    return (
        <ChoiceQuestion
            question={question}
            legend={legend}
            hint={hint}
            choices={[
                ...model.chips.map((count) => ({ value: String(count), label: String(count) })),
                { value: PLUS_CHOICE, label: plusLabel(model) },
            ]}
            value={choice}
            onChange={(next) => onChange(countForChoice(next, model, value))}
        >
            {choice === PLUS_CHOICE ? (
                <label className={styles.exact}>
                    <span>{exactLabel}</span>
                    <NumberInput
                        className={styles.numberInput}
                        value={value}
                        minimum={model.plusFrom}
                        maximum={model.maximum}
                        onChange={(next) => onChange(next ?? model.plusFrom)}
                    />
                </label>
            ) : null}
        </ChoiceQuestion>
    );
};

const BlockLegend = ({ number, title, level }: { number: number; title: string; level: 2 | 3 }) => {
    const Heading = level === 2 ? "h2" : "h3";
    return (
        <legend className={styles.blockLegend}>
            <Heading className={styles.blockTitle}>
                <span className={styles.blockNumber} aria-hidden="true">
                    {number}
                </span>
                {title}
            </Heading>
        </legend>
    );
};

/** Under block 3: the wardrobe length the answers add up to, line by line. */
const StorageSummaryPanel = ({
    storage,
    onReset,
}: {
    storage: StorageBrief | undefined;
    onReset: () => void;
}) => {
    const summary = storage ? summarizeStorage(storage) : null;
    const assumed = summary
        ? summary.lines.some((line) => !line.answered) || !summary.books.answered
        : false;
    // «Очистить» takes itself away with the answers: the keyboard lands on what they now add up to.
    const total = useRef<HTMLParagraphElement>(null);
    const refocus = useRef(false);
    const answered = Boolean(summary);
    useEffect(() => {
        if (answered || !refocus.current) return;
        refocus.current = false;
        total.current?.focus();
    }, [answered]);
    return (
        <section
            className={styles.summary}
            aria-label="Итого по хранению"
            data-brief-storage-summary
        >
            <p className={styles.summaryTotal} aria-live="polite" ref={total} tabIndex={-1}>
                {summary ? (
                    <>
                        Шкафы высотой {WARDROBE_HEIGHT_MM} мм:{" "}
                        <strong>{formatMetres(summary.totalMm)}</strong>
                        <span>
                            в прихожей {formatMetres(summary.hallwayMm)}, в спальнях{" "}
                            {formatMetres(summary.bedroomsMm)}
                        </span>
                    </>
                ) : (
                    "Ответьте хотя бы на один вопрос — посчитаем длину шкафов. Без ответов шкафы подберём по площади комнат."
                )}
            </p>
            {summary ? (
                <>
                    <ul className={styles.summaryLines}>
                        {summary.lines.map((line) => (
                            <li key={line.key} data-answered={line.answered}>
                                <span>{line.label}</span> {line.detail}
                                {line.answered ? null : <em> — как у обычной семьи</em>}
                            </li>
                        ))}
                    </ul>
                    <p className={styles.summaryBooks}>
                        <span>Книги отдельно:</span> {storage?.bookMeters === "5+" ? "около" : "до"}{" "}
                        {summary.books.meters} м полок, это около {summary.books.books} книг —{" "}
                        {summary.books.bookcases}{" "}
                        {pluralWord(summary.books.bookcases, "стеллаж", "стеллажа", "стеллажей")} по
                        80 см
                        {summary.books.answered ? null : <em> — как у обычной семьи</em>}
                    </p>
                    {assumed ? (
                        <p className={styles.hint}>
                            Где ответа нет, взяли обычную семью: её можно поправить в любой момент.
                        </p>
                    ) : null}
                    <button
                        className={styles.textButton}
                        type="button"
                        onClick={() => {
                            refocus.current = true;
                            onReset();
                        }}
                    >
                        Очистить ответы о хранении
                    </button>
                </>
            ) : null}
        </section>
    );
};

export interface BriefFormProps {
    /** The form's id, for submit buttons outside it (a dialog's actions). */
    id: string;
    value: BriefDraft;
    onChange: (next: BriefDraft) => void;
    onSubmit: (brief: ApartmentBrief) => void;
    /** Heading level of the block titles: 3 inside a dialog (its title is h2), 2 on a page. */
    headingLevel?: 2 | 3;
    /** «page» lays the blocks out as cards; «dialog» keeps them compact. */
    variant?: "page" | "dialog";
    intro?: ReactNode;
    /** Rendered at the end of the form, e.g. the page's own submit buttons. */
    children?: ReactNode;
}

/**
 * The family test: sleep and rest, work and screens, storage, and what gives
 * way first. Every answer has a default or may stay blank, so a person may
 * change only what matters to them.
 */
export default function BriefForm({
    id,
    value,
    onChange,
    onSubmit,
    headingLevel = 3,
    variant = "dialog",
    intro,
    children,
}: BriefFormProps) {
    const formId = useId();
    const { answers, ranking } = value;
    /** Where the last moved priority now stands, for screen readers. */
    const [rankingNews, setRankingNews] = useState("");
    const set = <Key extends keyof BriefAnswers>(key: Key, next: BriefAnswers[Key]) =>
        onChange({ ...value, answers: { ...answers, [key]: next } });
    const setStorage = <Key extends keyof StorageBrief>(
        key: Key,
        next: StorageBrief[Key] | undefined,
    ) =>
        onChange({
            ...value,
            answers: { ...answers, storage: withStorageAnswer(answers.storage, key, next) },
        });
    const storage = answers.storage;

    return (
        <form
            id={id}
            className={clsx(styles.form, variant === "page" && styles.page)}
            data-apartment-brief="true"
            onSubmit={(event) => {
                event.preventDefault();
                onSubmit(briefFromDraft(value));
            }}
        >
            {intro}
            <fieldset className={styles.block} data-brief-block="sleep">
                <BlockLegend number={1} title="Сон и отдых" level={headingLevel} />
                <CountChoice
                    question="adults"
                    model={COUNT_QUESTIONS.adults}
                    legend="Сколько взрослых спит в квартире постоянно?"
                    hint="Двуспальные кровати: одна на двоих"
                    exactLabel="Сколько именно взрослых"
                    value={answers.adults}
                    onChange={(next) => set("adults", next)}
                />
                <CountChoice
                    question="babies"
                    model={COUNT_QUESTIONS.babies}
                    legend="Сколько детей до 3 лет?"
                    hint="Каждому — детская кроватка"
                    exactLabel="Сколько именно детей до 3 лет"
                    value={answers.babies}
                    onChange={(next) => set("babies", next)}
                />
                <CountChoice
                    question="children"
                    model={COUNT_QUESTIONS.children}
                    legend="Сколько детей от 3 лет и старше?"
                    hint="Односпальные и полуторные кровати"
                    exactLabel="Сколько именно детей от 3 лет"
                    value={answers.children}
                    onChange={(next) => set("children", next)}
                />
                <ChoiceQuestion
                    question="sofaSeats"
                    legend="Диван: на сколько человек?"
                    hint="Не выбрали — подберём по размеру гостиной"
                    choices={SOFA_CHOICES}
                    value={answers.sofaSeats ? String(answers.sofaSeats) : AUTO_CHOICE}
                    onChange={(next) =>
                        set(
                            "sofaSeats",
                            next === AUTO_CHOICE ? undefined : (Number(next) as 2 | 3 | 4),
                        )
                    }
                />
                <ChoiceQuestion
                    question="armchairs"
                    legend="Сколько кресел?"
                    choices={ARMCHAIR_CHOICES}
                    value={
                        answers.armchairs === undefined ? AUTO_CHOICE : String(answers.armchairs)
                    }
                    onChange={(next) =>
                        set("armchairs", next === AUTO_CHOICE ? undefined : Number(next))
                    }
                />
                <ChoiceQuestion
                    question="bedsideTables"
                    legend="Прикроватные тумбочки: сколько нужно?"
                    choices={BEDSIDE_CHOICES}
                    value={answers.bedsideTables}
                    onChange={(next) => set("bedsideTables", next as BriefAnswers["bedsideTables"])}
                />
            </fieldset>

            <fieldset className={styles.block} data-brief-block="work">
                <BlockLegend number={2} title="Работа и экраны" level={headingLevel} />
                <ChoiceQuestion
                    question="tv"
                    legend="Телевизор в гостиной"
                    choices={TV_CHOICES}
                    value={answers.tv}
                    onChange={(next) => set("tv", next as BriefAnswers["tv"])}
                />
                <CountChoice
                    question="desks"
                    model={COUNT_QUESTIONS.desks}
                    legend="Письменные столы для работы или учёбы: сколько?"
                    exactLabel="Сколько именно столов"
                    value={answers.desks}
                    onChange={(next) => set("desks", next)}
                />
                <label className={styles.check} data-brief-question="dressingTable">
                    <input
                        type="checkbox"
                        checked={answers.dressingTable}
                        onChange={(event) => set("dressingTable", event.target.checked)}
                    />
                    <span>
                        Нужен туалетный столик
                        <small>С зеркалом и местом для косметики</small>
                    </span>
                </label>
            </fieldset>

            <fieldset className={styles.block} data-brief-block="storage">
                <BlockLegend number={3} title="Хранение" level={headingLevel} />
                <p className={styles.hint}>
                    Все вопросы необязательные. Верхняя одежда, обувь и крупные вещи — в прихожую,
                    остальное — в шкафы спален. Высота шкафа — стандартные {WARDROBE_HEIGHT_MM} мм.
                </p>
                <ChoiceQuestion
                    question="longHangers"
                    legend="Вешалки для верхней и объёмной одежды"
                    hint="Пальто, куртки, пиджаки. 1 вешалка ≈ 12 см штанги: 20 вешалок = 2,4 м штанги = шкаф 1,2 м в два яруса или шкаф 2,4 м"
                    choices={LONG_HANGER_CHOICES}
                    value={storage?.longHangers ?? null}
                    onChange={(next) =>
                        setStorage("longHangers", next as StorageBrief["longHangers"])
                    }
                />
                <div className={styles.question} data-brief-question="shortHangers">
                    <label className={styles.questionTitle} htmlFor={`${formId}-short`}>
                        Вешалки для необъёмной одежды
                    </label>
                    <p className={styles.hint} id={`${formId}-short-hint`}>
                        Рубашки, платья, брюки. 1 вешалка ≈ 4 см штанги, вешаем в два яруса
                    </p>
                    <NumberInput
                        id={`${formId}-short`}
                        className={styles.numberInput}
                        aria-describedby={`${formId}-short-hint`}
                        optional
                        placeholder="Штук"
                        value={storage?.shortHangers}
                        minimum={0}
                        maximum={STORAGE_LIMITS.shortHangers}
                        onChange={(next) => setStorage("shortHangers", next)}
                    />
                </div>
                <ChoiceQuestion
                    question="shelfBlocks"
                    legend="Полки под одежду"
                    hint="Блок полок шириной 40 см на всю высоту шкафа: 6 полок = 1 блок"
                    choices={SHELF_CHOICES}
                    value={storage?.shelfBlocks === undefined ? null : String(storage.shelfBlocks)}
                    onChange={(next) => setStorage("shelfBlocks", Number(next))}
                />
                <ChoiceQuestion
                    question="shoePairs"
                    legend="Сколько пар обуви хранится в шкафу?"
                    hint="1 пара ≈ 25 см полки: 20 пар = 5 полок по 1 м"
                    choices={SHOE_CHOICES}
                    value={storage?.shoePairs ?? null}
                    onChange={(next) => setStorage("shoePairs", next as StorageBrief["shoePairs"])}
                />
                <ChoiceQuestion
                    question="bulkyItems"
                    legend="Крупные вещи: чемодан, лыжи, коляска, пылесос, гладильная доска — сколько?"
                    hint="Каждая — минимум 0,5 м² пола или антресоль 40 см высотой"
                    choices={BULKY_CHOICES}
                    value={storage?.bulkyItems ?? null}
                    onChange={(next) =>
                        setStorage("bulkyItems", next as StorageBrief["bulkyItems"])
                    }
                />
                <ChoiceQuestion
                    question="bookMeters"
                    legend="Книги и документы: сколько метров полок?"
                    hint="1 м полки ≈ 30 книг: прикиньте, сколько книг у вас дома"
                    choices={BOOK_CHOICES}
                    value={storage?.bookMeters ?? null}
                    onChange={(next) =>
                        setStorage("bookMeters", next as StorageBrief["bookMeters"])
                    }
                />
                <StorageSummaryPanel
                    storage={storage}
                    onReset={() =>
                        onChange({ ...value, answers: { ...answers, storage: undefined } })
                    }
                />
            </fieldset>

            <fieldset className={styles.block} data-brief-block="priorities">
                <BlockLegend
                    number={4}
                    title="Что важнее, если места не хватит"
                    level={headingLevel}
                />
                <p className={styles.hint}>Сверху — самое важное. То, что ниже, уступит первым.</p>
                <ol className={styles.ranking} aria-label="Порядок важности">
                    {ranking.map((item, index) => {
                        const move = (by: -1 | 1) => {
                            const next = moveRanking(value, index, by);
                            if (next === value) return;
                            onChange(next);
                            setRankingNews(rankingPosition(next, item));
                        };
                        // aria-disabled, not disabled: a button that becomes disabled under
                        // the keyboard drops focus to the page, and the item just moved to
                        // the top or the bottom would lose its place.
                        return (
                            <li key={item} data-brief-priority={item}>
                                <span>{PRIORITY_LABEL[item]}</span>
                                <button
                                    type="button"
                                    aria-label={`Выше: ${PRIORITY_LABEL[item]}`}
                                    aria-disabled={index === 0}
                                    onClick={() => move(-1)}
                                >
                                    ↑
                                </button>
                                <button
                                    type="button"
                                    aria-label={`Ниже: ${PRIORITY_LABEL[item]}`}
                                    aria-disabled={index === ranking.length - 1}
                                    onClick={() => move(1)}
                                >
                                    ↓
                                </button>
                            </li>
                        );
                    })}
                </ol>
                <p className={styles.srOnly} role="status" data-brief-ranking-status>
                    {rankingNews}
                </p>
            </fieldset>
            {children}
        </form>
    );
}
