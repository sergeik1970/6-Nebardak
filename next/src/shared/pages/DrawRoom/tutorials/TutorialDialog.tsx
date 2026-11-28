import React, { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Dialog from "@/shared/components/Dialog";
import { TutorialIllustration } from "./illustrations";
import { markTutorialSeen } from "./tutorial-seen";
import {
    formatStepCount,
    getTutorialTopics,
    type TutorialTopic,
    type TutorialTopicId,
} from "./tutorials";
import styles from "./tutorials.module.scss";

export interface TutorialDialogProps {
    open: boolean;
    /** The topic to show when the dialog opens. */
    topic: TutorialTopicId;
    /** Escape, the × button, «Готово», or the browser closing the dialog itself. */
    onClose: () => void;
    /**
     * Told when the person switches topic inside the dialog (the index or a
     * «Подробнее» link). Optional: the dialog keeps its own topic either way.
     */
    onTopicChange?: (topic: TutorialTopicId) => void;
    /**
     * Zero-based step to open at, for a link straight to one answer — for
     * example the reveal-depth step from the window card. Applies on opening.
     */
    initialStep?: number;
}

type View = "steps" | "index";

const KIND_HEADINGS: Record<TutorialTopic["kind"], string> = {
    tab: "Вкладки планировщика",
    guide: "Перед тем как рисовать",
};

/** Every topic, grouped into planner tabs and field guides. */
export function TutorialTopicIndex({
    topics,
    current,
    onPick,
}: {
    topics: readonly TutorialTopic[];
    current: TutorialTopicId;
    onPick: (topic: TutorialTopicId) => void;
}) {
    return (
        <div className={styles.index}>
            {(["tab", "guide"] as const).map((kind) => (
                <section key={kind} aria-label={KIND_HEADINGS[kind]}>
                    <p className={styles.indexHeading} aria-hidden="true">
                        {KIND_HEADINGS[kind]}
                    </p>
                    <ul className={styles.topicList}>
                        {topics
                            .filter((item) => item.kind === kind)
                            .map((item) => (
                                <li key={item.id}>
                                    <button
                                        type="button"
                                        className={styles.topicButton}
                                        aria-current={item.id === current ? "true" : undefined}
                                        data-tutorial-topic-option={item.id}
                                        onClick={() => onPick(item.id)}
                                    >
                                        <b>{item.title}</b>
                                        <span>{item.summary}</span>
                                        <small>{formatStepCount(item.steps.length)}</small>
                                    </button>
                                </li>
                            ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}

/**
 * A step-by-step tutorial on one planner topic, with an index of every topic.
 * It renders nothing inside the dialog until first opened, so the planner's
 * server render and first paint stay light.
 */
export default function TutorialDialog({
    open,
    topic,
    onClose,
    onTopicChange,
    initialStep = 0,
}: TutorialDialogProps) {
    const [current, setCurrent] = useState<TutorialTopicId>(topic);
    const [stepIndex, setStepIndex] = useState(initialStep);
    const [view, setView] = useState<View>("steps");
    // Wording depends on the pointer, which is only known in the browser, so
    // it is read when the dialog opens rather than during the server render.
    // Kept after closing: the native dialog closes one effect later, and an
    // emptied dialog would flash for that frame.
    const [topics, setTopics] = useState<readonly TutorialTopic[] | null>(() =>
        open ? getTutorialTopics() : null,
    );
    const rootRef = useRef<HTMLDivElement>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);
    const headingId = useId();

    // Opening starts at the requested step of the caller's topic; a new topic
    // from the caller while open starts at its first step. Adjusted during
    // render rather than in an effect, so the first frame of an opening never
    // shows the topic left over from last time.
    const [wasOpen, setWasOpen] = useState(open);
    const [shownTopic, setShownTopic] = useState(topic);
    if (open !== wasOpen || (open && topic !== shownTopic)) {
        const opening = open && !wasOpen;
        setWasOpen(open);
        setShownTopic(topic);
        if (open) {
            if (opening) setTopics(getTutorialTopics());
            setCurrent(topic);
            setStepIndex(opening ? initialStep : 0);
            setView("steps");
        }
    }

    const active = topics?.find((item) => item.id === current) ?? null;
    const steps = active?.steps ?? [];
    const index = Math.max(0, Math.min(stepIndex, steps.length - 1));
    const step = steps[index];
    const lastStep = index >= steps.length - 1;
    const related = step?.related ? topics?.find((item) => item.id === step.related) : undefined;

    useEffect(() => {
        if (open) markTutorialSeen(current);
    }, [open, current]);

    // A new step starts at the top and moves focus to its heading, so a screen
    // reader reads the new text instead of staying on «Далее»; the index puts
    // focus on the current topic. The native dialog has already placed focus
    // by the time this runs (the Dialog's own effect runs first).
    useEffect(() => {
        if (!open) return;
        for (
            let element: HTMLElement | null = rootRef.current;
            element;
            element = element.parentElement
        ) {
            element.scrollTop = 0;
            if (element.tagName === "DIALOG") break;
        }
        const target =
            view === "index"
                ? rootRef.current?.querySelector<HTMLElement>('[aria-current="true"]')
                : headingRef.current;
        target?.focus({ preventScroll: true });
    }, [open, current, index, view]);

    const showTopic = (next: TutorialTopicId) => {
        setCurrent(next);
        setStepIndex(0);
        setView("steps");
        onTopicChange?.(next);
    };

    const goTo = (next: number) => setStepIndex(Math.max(0, Math.min(next, steps.length - 1)));

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (view !== "steps" || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowRight" && !lastStep) {
            event.preventDefault();
            goTo(index + 1);
        } else if (event.key === "ArrowLeft" && index > 0) {
            event.preventDefault();
            goTo(index - 1);
        }
    };

    const title = !active ? "Обучение" : view === "index" ? "Все темы обучения" : active.title;

    let actions: React.ReactNode = null;
    if (active && view === "index") {
        actions = (
            <div className={styles.pager}>
                <button type="button" onClick={() => setView("steps")}>
                    {`Вернуться к теме «${active.title}»`}
                </button>
            </div>
        );
    } else if (active) {
        actions = (
            <div className={styles.pager} data-tutorial-pager="true">
                {index > 0 ? (
                    <button type="button" onClick={() => goTo(index - 1)}>
                        Назад
                    </button>
                ) : null}
                {lastStep ? (
                    <button type="button" data-variant="primary" onClick={onClose}>
                        Готово
                    </button>
                ) : (
                    <button type="button" data-variant="primary" onClick={() => goTo(index + 1)}>
                        Далее
                    </button>
                )}
            </div>
        );
    }

    return (
        <Dialog
            open={open}
            title={title}
            size="wide"
            closeLabel="Закрыть обучение"
            onCancel={onClose}
            onClose={onClose}
            isolateKeys
            actions={actions}
        >
            {active && topics && step ? (
                <div
                    ref={rootRef}
                    className={styles.tutorial}
                    data-tutorial-topic={active.id}
                    data-tutorial-view={view}
                    onKeyDown={handleKeyDown}
                >
                    {view === "index" ? (
                        <TutorialTopicIndex
                            topics={topics}
                            current={active.id}
                            onPick={showTopic}
                        />
                    ) : (
                        <>
                            <div className={styles.toolbar}>
                                <button
                                    type="button"
                                    className={styles.indexButton}
                                    onClick={() => setView("index")}
                                    data-tutorial-index="true"
                                >
                                    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                                        <path d="M3 5h14M3 10h14M3 15h14" />
                                    </svg>
                                    Все темы
                                </button>
                                <p className={styles.counter} data-tutorial-counter="true">
                                    {`Шаг ${index + 1} из ${steps.length}`}
                                </p>
                            </div>
                            <ol className={styles.progress} aria-label="Шаги">
                                {steps.map((item, position) => (
                                    <li key={item.title}>
                                        <button
                                            type="button"
                                            aria-label={`Шаг ${position + 1}: ${item.title}`}
                                            aria-current={position === index ? "step" : undefined}
                                            data-done={position < index ? "true" : undefined}
                                            onClick={() => goTo(position)}
                                        />
                                    </li>
                                ))}
                            </ol>
                            <section
                                className={step.illustration ? styles.step : styles.stepPlain}
                                aria-labelledby={headingId}
                                data-tutorial-step={index + 1}
                            >
                                <div className={styles.copy}>
                                    <h3
                                        ref={headingRef}
                                        id={headingId}
                                        className={styles.stepTitle}
                                        tabIndex={-1}
                                    >
                                        {step.title}
                                    </h3>
                                    <p className={styles.stepText}>{step.text}</p>
                                    {step.note ? (
                                        <p
                                            className={styles.note}
                                            data-tone={step.note.tone}
                                            data-tutorial-note={step.note.tone}
                                        >
                                            <b>
                                                {step.note.tone === "warning"
                                                    ? "Важно. "
                                                    : "Совет. "}
                                            </b>
                                            {step.note.text}
                                        </p>
                                    ) : null}
                                    {related ? (
                                        <button
                                            type="button"
                                            className={styles.related}
                                            data-tutorial-related={related.id}
                                            onClick={() => showTopic(related.id)}
                                        >
                                            {`Подробнее: «${related.title}»`}
                                        </button>
                                    ) : null}
                                </div>
                                {step.illustration ? (
                                    <figure className={styles.figure}>
                                        <TutorialIllustration id={step.illustration} />
                                    </figure>
                                ) : null}
                            </section>
                        </>
                    )}
                </div>
            ) : null}
        </Dialog>
    );
}
