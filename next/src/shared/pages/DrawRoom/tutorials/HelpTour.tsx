import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
    HELP_TOUR_ITEMS,
    isPointable,
    type HelpTourItem,
    tourArrow,
    tourCardPosition,
    type TourArrow,
    type TourRect,
} from "./help-tour";
import styles from "./tutorials.module.scss";

export interface HelpTourProps {
    open: boolean;
    /** «Понятно», Esc or the ×: the planner remembers the tour was seen. */
    onClose: () => void;
    /** «Открыть урок»: the tutorial on the drawings step. */
    onOpenLesson: () => void;
    /** What the tour says; the locked planner leaves out its closed tabs. */
    items?: readonly HelpTourItem[];
}

interface Measured {
    card: { left: number; top: number };
    targets: { item: number; rect: TourRect; arrow: TourArrow }[];
}

const CARD_WIDTH = 360;

const toRect = (element: Element): TourRect => {
    const box = element.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
};

/** The element is what a press at its centre would hit (the tour layer lets presses through). */
const onTop = (element: Element) => {
    const box = element.getBoundingClientRect();
    // Without layout (a test DOM) there is nothing to hide behind.
    if (typeof document.elementFromPoint !== "function") return true;
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return Boolean(hit && (hit === element || element.contains(hit)));
};

/**
 * A card that points with arrows at the planner's «?» buttons and says what
 * each one explains. Not modal: the plan behind stays usable, and the card
 * takes focus only so that Esc and Enter close it.
 */
export default function HelpTour({
    open,
    onClose,
    onOpenLesson,
    items = HELP_TOUR_ITEMS,
}: HelpTourProps) {
    const cardRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const [measured, setMeasured] = useState<Measured | null>(null);
    const headingId = useId();
    const markerId = `help-tour-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

    const measure = useCallback(() => {
        const card = cardRef.current;
        if (!card) return;
        const viewport = { width: window.innerWidth, height: window.innerHeight };
        const found = items.flatMap((item, index) =>
            Array.from(document.querySelectorAll(item.selector))
                // A «?» scrolled out of the step tabs is still inside the viewport
                // but hidden by the tabs' overflow: only one on top at its centre counts.
                .filter(onTop)
                .map(toRect)
                .filter((rect) => isPointable(rect, viewport))
                .map((rect) => ({ item: index, rect })),
        );
        const size = { width: CARD_WIDTH, height: card.offsetHeight };
        const position = tourCardPosition(
            found.map((target) => target.rect),
            size,
            viewport,
        );
        const cardRect = {
            ...position,
            width: Math.min(CARD_WIDTH, viewport.width - 32),
            height: size.height,
        };
        setMeasured({
            card: position,
            targets: found.map((target) => ({
                ...target,
                arrow: tourArrow(cardRect, target.rect),
            })),
        });
    }, [items]);

    useLayoutEffect(() => {
        if (!open) {
            setMeasured(null);
            return;
        }
        measure();
    }, [open, measure]);

    useEffect(() => {
        if (!open) return;
        const previous = document.activeElement as HTMLElement | null;
        closeRef.current?.focus({ preventScroll: true });
        window.addEventListener("resize", measure);
        window.addEventListener("scroll", measure, true);
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onClose();
        };
        window.addEventListener("keydown", onKey, true);
        return () => {
            window.removeEventListener("resize", measure);
            window.removeEventListener("scroll", measure, true);
            window.removeEventListener("keydown", onKey, true);
            if (previous?.isConnected) previous.focus({ preventScroll: true });
        };
    }, [open, measure, onClose]);

    if (!open || typeof document === "undefined") return null;
    return createPortal(
        <div className={styles.tour} data-help-tour="true">
            <svg className={styles.tourArrows} aria-hidden="true" focusable="false">
                <defs>
                    <marker
                        id={markerId}
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto-start-reverse"
                    >
                        <path d="M0 0L10 5L0 10z" />
                    </marker>
                </defs>
                {measured?.targets.map(({ item, rect, arrow }, index) => (
                    <g key={index} data-help-tour-arrow={items[item].id}>
                        <rect
                            className={styles.tourRing}
                            x={rect.left - 4}
                            y={rect.top - 4}
                            width={rect.width + 8}
                            height={rect.height + 8}
                            rx={(rect.height + 8) / 2}
                        />
                        <path
                            className={styles.tourArrow}
                            d={arrow.path}
                            markerEnd={`url(#${markerId})`}
                        />
                    </g>
                ))}
            </svg>
            {measured?.targets.map(({ item, rect }, index) => (
                <span
                    key={index}
                    className={styles.tourBadge}
                    aria-hidden="true"
                    style={{
                        left: Math.min(rect.left + rect.width - 4, window.innerWidth - 26),
                        top: Math.max(2, rect.top - 12),
                    }}
                >
                    {item + 1}
                </span>
            ))}
            <div
                ref={cardRef}
                className={styles.tourCard}
                role="dialog"
                aria-modal="false"
                aria-labelledby={headingId}
                style={
                    measured
                        ? { left: measured.card.left, top: measured.card.top, width: CARD_WIDTH }
                        : { visibility: "hidden", width: CARD_WIDTH }
                }
            >
                <h2 id={headingId}>Где найти подсказки</h2>
                <ol>
                    {items.map((item, index) => (
                        <li key={item.id} data-help-tour-item={item.id}>
                            <span className={styles.tourNumber} aria-hidden="true">
                                {index + 1}
                            </span>
                            <span className={styles.tourText}>
                                <b>{item.title}</b>
                                <span>{item.text}</span>
                            </span>
                        </li>
                    ))}
                </ol>
                <div className={styles.tourActions}>
                    <button
                        ref={closeRef}
                        type="button"
                        data-variant="primary"
                        data-help-tour-close="true"
                        onClick={onClose}
                    >
                        Понятно
                    </button>
                    <button type="button" data-help-tour-lesson="true" onClick={onOpenLesson}>
                        Открыть урок по «Итогу»
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
