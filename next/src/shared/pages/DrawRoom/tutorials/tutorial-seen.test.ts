import { afterEach, describe, expect, it, vi } from "vitest";
import {
    HELP_TOUR_SEEN_KEY,
    TUTORIAL_HINT_DISMISSED_KEY,
    TUTORIAL_SEEN_KEY,
    dismissTutorialHint,
    hasSeenTutorial,
    markHelpTourSeen,
    markTutorialSeen,
    readSeenTutorials,
    shouldOfferHelpTour,
    shouldOfferTutorialHint,
} from "./tutorial-seen";

const memoryStorage = () => {
    const values = new Map<string, string>();
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        removeItem: (key: string) => void values.delete(key),
    };
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("tutorial seen flags", () => {
    it("remembers opened topics once each, in plain localStorage", () => {
        const storage = memoryStorage();
        vi.stubGlobal("localStorage", storage);

        expect(hasSeenTutorial("walls")).toBe(false);
        markTutorialSeen("walls");
        markTutorialSeen("measure");
        markTutorialSeen("walls");

        expect(readSeenTutorials()).toEqual(["walls", "measure"]);
        expect(hasSeenTutorial("walls")).toBe(true);
        expect(storage.getItem(TUTORIAL_SEEN_KEY)).toBe('["walls","measure"]');
    });

    it("ignores a hand-edited or foreign value", () => {
        const storage = memoryStorage();
        storage.setItem(TUTORIAL_SEEN_KEY, '["walls","nope",3]');
        vi.stubGlobal("localStorage", storage);
        expect(readSeenTutorials()).toEqual(["walls"]);

        storage.setItem(TUTORIAL_SEEN_KEY, "{broken");
        expect(readSeenTutorials()).toEqual([]);
    });

    it("never throws without storage", () => {
        vi.stubGlobal("localStorage", {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            },
        });
        expect(hasSeenTutorial("rooms")).toBe(false);
        expect(() => markTutorialSeen("rooms")).not.toThrow();
    });

    it("never throws during the server render, where localStorage does not exist", () => {
        expect(typeof globalThis.localStorage).toBe("undefined");
        expect(readSeenTutorials()).toEqual([]);
        expect(() => markTutorialSeen("rooms")).not.toThrow();
        expect(shouldOfferTutorialHint()).toBe(false);
        expect(() => dismissTutorialHint()).not.toThrow();
    });
});

describe("first-visit tutorial hint", () => {
    it("is offered until closed, and stays closed", () => {
        const storage = memoryStorage();
        vi.stubGlobal("localStorage", storage);

        expect(shouldOfferTutorialHint()).toBe(true);
        dismissTutorialHint();
        expect(shouldOfferTutorialHint()).toBe(false);
        expect(storage.getItem(TUTORIAL_HINT_DISMISSED_KEY)).toBe("1");
    });

    it("is not offered once any tutorial has been opened", () => {
        vi.stubGlobal("localStorage", memoryStorage());
        markTutorialSeen("openings");
        expect(shouldOfferTutorialHint()).toBe(false);
    });

    it("is not offered without storage, so a private window is not asked every time", () => {
        vi.stubGlobal("localStorage", {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            },
        });
        expect(shouldOfferTutorialHint()).toBe(false);
        expect(() => dismissTutorialHint()).not.toThrow();
    });
});

describe("help tour flag", () => {
    it("offers the tour of the «?» buttons once per browser", () => {
        const storage = memoryStorage();
        vi.stubGlobal("localStorage", storage);
        expect(shouldOfferHelpTour()).toBe(true);
        markHelpTourSeen();
        expect(storage.getItem(HELP_TOUR_SEEN_KEY)).toBe("1");
        expect(shouldOfferHelpTour()).toBe(false);
    });

    it("stays quiet without storage", () => {
        vi.stubGlobal("localStorage", {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            },
        });
        expect(shouldOfferHelpTour()).toBe(false);
        expect(() => markHelpTourSeen()).not.toThrow();
    });
});
