/**
 * The «where is the help» tour shown once, when the drawings step («Итог»)
 * opens for the first time: a card with numbered lines and an arrow from the
 * card to every «?» each line is about. This file holds what the tour says
 * and where its arrows go; HelpTour.tsx only measures and draws.
 */

export interface TourRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface HelpTourItem {
    id: "this-tab" | "other-tabs" | "planner-help";
    /** What the person clicks, as it reads on screen. */
    title: string;
    text: string;
    /** The «?» buttons this line points at. */
    selector: string;
}

export const HELP_TOUR_ITEMS: readonly HelpTourItem[] = [
    {
        id: "this-tab",
        title: "«?» у вкладки «Итог»",
        text: "Как скачать чертежи в PDF и распечатать их в верном масштабе.",
        selector: "[data-help-tour-steps] [data-tutorial-button='result']",
    },
    {
        id: "other-tabs",
        title: "«?» у каждой вкладки",
        text: "Короткий урок по ней: стены, двери и окна, помещения, расстановка мебели.",
        selector:
            "[data-help-tour-steps] [data-tutorial-button]:not([data-tutorial-button='result'])",
    },
    {
        id: "planner-help",
        title: "«Помощь»",
        text: "Урок по открытой вкладке и список всех тем — там же «Как измерить стены» и «Как определить материал стены».",
        selector: "[data-planner-help]",
    },
];

/**
 * The locked planner (no «Своя комната» subscription) hides the walls and
 * openings tabs with their «?», so the tour speaks of the tabs it still has.
 */
const LOCKED_HELP_TOUR_ITEMS: readonly HelpTourItem[] = HELP_TOUR_ITEMS.map((item) =>
    item.id === "other-tabs"
        ? { ...item, text: "Короткий урок по ней: помещения и расстановка мебели." }
        : item,
);

/** The tour's lines for the planner as it is; the same array each time. */
export const helpTourItems = (locked: boolean): readonly HelpTourItem[] =>
    locked ? LOCKED_HELP_TOUR_ITEMS : HELP_TOUR_ITEMS;

export interface TourArrow {
    /** On the card's edge facing the target. */
    from: { x: number; y: number };
    /** Just short of the target, so the arrowhead does not cover the «?». */
    to: { x: number; y: number };
    /** Cubic Bézier path from `from` to `to`, for an SVG `d`. */
    path: string;
}

/** A rect is worth pointing at when it has a size and shows in the viewport. */
export const isPointable = (rect: TourRect, viewport: { width: number; height: number }) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left + rect.width > 0 &&
    rect.top + rect.height > 0 &&
    rect.left < viewport.width &&
    rect.top < viewport.height;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Gap between an arrowhead and the button it points at. */
export const ARROW_GAP_PX = 6;

/**
 * An arrow from the card to a target: it leaves the card's top edge when the
 * target is above the card (the planner's help buttons are in its header),
 * the bottom edge when it is below, and bends so neighbouring arrows fan out.
 */
export const tourArrow = (card: TourRect, target: TourRect): TourArrow => {
    const targetX = target.left + target.width / 2;
    const above = target.top + target.height <= card.top;
    const inset = Math.min(24, card.width / 4);
    const fromX = clamp(targetX, card.left + inset, card.left + card.width - inset);
    const from = { x: fromX, y: above ? card.top : card.top + card.height };
    const to = {
        x: targetX,
        y: above ? target.top + target.height + ARROW_GAP_PX : target.top - ARROW_GAP_PX,
    };
    const rise = (to.y - from.y) / 2;
    const path = `M ${from.x} ${from.y} C ${from.x} ${from.y + rise} ${to.x} ${to.y - rise} ${to.x} ${to.y}`;
    return { from, to, path };
};

/**
 * Where the card stands: under the lowest target, centred on the targets it
 * points at, inside the viewport with a margin. Without targets it sits near
 * the top centre.
 */
export const tourCardPosition = (
    targets: readonly TourRect[],
    card: { width: number; height: number },
    viewport: { width: number; height: number },
    margin = 16,
    drop = 72,
): { left: number; top: number } => {
    const width = Math.min(card.width, viewport.width - margin * 2);
    if (!targets.length)
        return { left: Math.max(margin, (viewport.width - width) / 2), top: margin * 6 };
    const left = Math.min(...targets.map((rect) => rect.left));
    const right = Math.max(...targets.map((rect) => rect.left + rect.width));
    const bottom = Math.max(...targets.map((rect) => rect.top + rect.height));
    return {
        left: clamp((left + right) / 2 - width / 2, margin, viewport.width - width - margin),
        top: clamp(bottom + drop, margin, Math.max(margin, viewport.height - card.height - margin)),
    };
};
