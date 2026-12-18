import { isTutorialTopicId, type TutorialTopicId } from "./tutorials";

/**
 * Which tutorial topics this browser has opened. Plain localStorage on
 * purpose: it is a per-person convenience, so it must not be namespaced per
 * project or synced with the cloud document.
 */
export const TUTORIAL_SEEN_KEY = "stylefinder:tutorial-seen:v1";

export const readSeenTutorials = (): TutorialTopicId[] => {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(TUTORIAL_SEEN_KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter(isTutorialTopicId) : [];
    } catch {
        // No storage (server render, private window) or a hand-edited value.
        return [];
    }
};

export const hasSeenTutorial = (topic: TutorialTopicId): boolean =>
    readSeenTutorials().includes(topic);

/** «Впервые здесь?» in the status line was closed with its ×. */
export const TUTORIAL_HINT_DISMISSED_KEY = "stylefinder:tutorial-hint-dismissed:v1";

/**
 * Whether to offer the first-visit hint: never closed, and no tutorial opened
 * yet — someone who has found the «?» needs no pointer to it. False without
 * storage, so a private window is not nagged on every visit.
 */
export const shouldOfferTutorialHint = (): boolean => {
    try {
        if (localStorage.getItem(TUTORIAL_HINT_DISMISSED_KEY)) return false;
    } catch {
        return false;
    }
    return readSeenTutorials().length === 0;
};

export const dismissTutorialHint = (): void => {
    try {
        localStorage.setItem(TUTORIAL_HINT_DISMISSED_KEY, "1");
    } catch {
        // Without storage the hint is closed for this visit only.
    }
};

export const markTutorialSeen = (topic: TutorialTopicId): void => {
    const seen = readSeenTutorials();
    if (seen.includes(topic)) return;
    try {
        localStorage.setItem(TUTORIAL_SEEN_KEY, JSON.stringify([...seen, topic]));
    } catch {
        // Without storage the flag is simply not kept; nothing opens on its own anyway.
    }
};

/** The «where the help is» tour on the drawings step was closed. */
export const HELP_TOUR_SEEN_KEY = "stylefinder:help-tour-seen:v1";

/**
 * Whether to show the tour of the «?» buttons when the drawings step opens:
 * once per browser. False without storage, so a private window is not shown
 * the same tour on every visit.
 */
export const shouldOfferHelpTour = (): boolean => {
    try {
        return !localStorage.getItem(HELP_TOUR_SEEN_KEY);
    } catch {
        return false;
    }
};

export const markHelpTourSeen = (): void => {
    try {
        localStorage.setItem(HELP_TOUR_SEEN_KEY, "1");
    } catch {
        // Without storage the tour simply shows again next visit.
    }
};
